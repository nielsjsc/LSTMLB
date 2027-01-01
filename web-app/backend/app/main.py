from collections import OrderedDict, deque
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
import logging
import threading
import time
import sys
import os
from sqlalchemy import text
from pathlib import Path
from datetime import datetime
from typing import Dict, Any
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response, JSONResponse, FileResponse

# Add backend to path
backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.append(str(backend_dir))

# Change relative imports to absolute
from app.routes import players, trades, projections, prospects, historical, admin
from app.database import SessionLocal, engine, get_active_db_version
from app.auth import require_api_key

# Import models so Base.metadata includes them for create_all
import app.models.historical  # noqa: F401
import app.models.past_trade  # noqa: F401
import app.models.milb_stats  # noqa: F401
import app.models.trade_value_history  # noqa: F401
import app.models.statcast_expected  # noqa: F401
import app.models.spotrac_transaction  # noqa: F401
import app.models.featured_trade_override  # noqa: F401
import app.models.player_valuation_input  # noqa: F401
# Add security headers middleware
class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        return response

# Configure logging with more detailed formatting
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s - %(pathname)s:%(lineno)d'
)
logger = logging.getLogger(__name__)

# ── Startup ───────────────────────────────────────────────────────────────────
# Historical + trade data now lives in the DB (loaded via data_loader.init_db).
# No heavy JSON preload needed.
@asynccontextmanager
async def lifespan(app: FastAPI):
    from app.database import Base
    t0 = time.time()
    logger.info("Creating DB tables (if necessary)...")
    Base.metadata.create_all(bind=engine)
    logger.info(f"Startup complete in {time.time() - t0:.1f}s")
    yield

# ── Edge Caching, DB-Versioned In-Memory LRU Cache & Lightweight Rate Limiting ─
_CACHEABLE_PREFIXES = ("/players", "/prospects", "/projections", "/trades", "/historical", "/api/past-trades")
_CACHE_CONTROL_HEADER = "public, max-age=300, must-revalidate"
_RESPONSE_CACHE_MAX_ENTRIES = 512
_RESPONSE_CACHE_TTL_SEC = 300.0
_RESPONSE_CACHE_MAX_BYTES = 2 * 1024 * 1024  # 2 MB cap per cached response

_cache_lock = threading.Lock()
_response_cache: OrderedDict[tuple, tuple[float, str, bytes]] = OrderedDict()
_cache_db_version: str = ""

_RATE_LIMIT_REQUESTS = int(os.getenv("RATE_LIMIT_RPM", "180"))
_RATE_LIMIT_WINDOW_SEC = 60.0
_rate_lock = threading.Lock()
_rate_buckets: dict[str, deque[float]] = {}
_rate_last_prune: float = 0.0


def _get_client_ip(request: Request) -> str:
    cf_ip = request.headers.get("cf-connecting-ip")
    if cf_ip:
        return cf_ip.strip()
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _is_rate_limited(ip: str) -> bool:
    global _rate_last_prune
    if ip in ("127.0.0.1", "::1", "localhost", "testclient"):
        return False
    now = time.monotonic()
    cutoff = now - _RATE_LIMIT_WINDOW_SEC
    with _rate_lock:
        if now - _rate_last_prune > 300.0:
            stale = [k for k, dq in _rate_buckets.items() if not dq or dq[-1] < cutoff]
            for k in stale:
                del _rate_buckets[k]
            _rate_last_prune = now
        bucket = _rate_buckets.get(ip)
        if bucket is None:
            bucket = deque()
            _rate_buckets[ip] = bucket
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= _RATE_LIMIT_REQUESTS:
            return True
        bucket.append(now)
        return False


class CacheAndRateLimitMiddleware(BaseHTTPMiddleware):
    """
    1. Sliding-window per-IP rate limiting (protects origin against scrapers/bots).
    2. DB-versioned in-memory LRU cache for read-only GET API endpoints
       (automatically invalidated when `active_db.txt` hot-swaps).
    3. `Cache-Control` headers for browser & Cloudflare edge caching.
    """

    async def dispatch(self, request: Request, call_next):
        global _cache_db_version

        if request.method != "OPTIONS" and _is_rate_limited(_get_client_ip(request)):
            return JSONResponse(
                status_code=429,
                content={"detail": "Too many requests. Please slow down and try again shortly."},
                headers={"Retry-After": "60"},
            )

        path = request.url.path
        is_csv = (request.query_params.get("format") or "").lower() == "csv"
        is_cacheable = request.method == "GET" and path.startswith(_CACHEABLE_PREFIXES) and not is_csv
        if not is_cacheable:
            return await call_next(request)

        db_ver = get_active_db_version()
        cache_key = (path, tuple(sorted(request.query_params.multi_items())))
        etag = f'W/"{db_ver}"'
        if request.headers.get("if-none-match") == etag:
            return Response(
                status_code=304,
                headers={
                    "ETag": etag,
                    "Cache-Control": _CACHE_CONTROL_HEADER,
                    "X-Cache": "304",
                },
            )
        now = time.monotonic()

        with _cache_lock:
            if db_ver != _cache_db_version:
                _response_cache.clear()
                _cache_db_version = db_ver
            entry = _response_cache.get(cache_key)
            if entry is not None:
                exp, media_type, body = entry
                if now < exp:
                    _response_cache.move_to_end(cache_key)
                    return Response(
                        content=body,
                        status_code=200,
                        media_type=media_type,
                        headers={
                            "ETag": etag,
                            "Cache-Control": _CACHE_CONTROL_HEADER,
                            "X-Cache": "HIT",
                        },
                    )
                del _response_cache[cache_key]

        response = await call_next(request)
        if response.status_code == 200:
            chunks = []
            total = 0
            async for chunk in response.body_iterator:
                chunks.append(chunk)
                total += len(chunk)
            body = b"".join(chunks)
            media_type = response.headers.get("content-type", "application/json")

            if total <= _RESPONSE_CACHE_MAX_BYTES:
                with _cache_lock:
                    if db_ver == _cache_db_version:
                        _response_cache[cache_key] = (now + _RESPONSE_CACHE_TTL_SEC, media_type, body)
                        _response_cache.move_to_end(cache_key)
                        while len(_response_cache) > _RESPONSE_CACHE_MAX_ENTRIES:
                            _response_cache.popitem(last=False)

            headers = dict(response.headers)
            headers.pop("content-length", None)
            headers["ETag"] = etag
            headers["Cache-Control"] = _CACHE_CONTROL_HEADER
            headers["X-Cache"] = "MISS"
            return Response(
                content=body,
                status_code=response.status_code,
                media_type=media_type,
                headers=headers,
            )

        return response


# Environment variables
ENVIRONMENT = os.getenv("ENVIRONMENT", "development")
PORT = int(os.getenv("PORT", 8000))
WORKERS = int(os.getenv("WEB_CONCURRENCY", 4))
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173")

app = FastAPI(
    title="BaseballValues API",
    description="API for baseball projections and trade analysis",
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None if ENVIRONMENT == "production" else "/docs",
    redoc_url=None if ENVIRONMENT == "production" else "/redoc",
)

# CORS configuration
origins = [
    FRONTEND_URL,
    "https://baseballvalues.com",
    "https://longball-analytics.netlify.app",  # Add your Netlify URL
    "https://www.baseballvalues.com",
]

# Add middlewares (last added runs outermost: CORS -> GZip -> Security -> Cache/RateLimit)
app.add_middleware(CacheAndRateLimitMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["*"],
)


@app.middleware("http")
async def performance_middleware(request: Request, call_next):
    try:
        start_time = datetime.utcnow()
        response = await call_next(request)
        end_time = datetime.utcnow()
        
        # Calculate duration
        duration = (end_time - start_time).total_seconds()
        response.headers["X-Process-Time"] = str(duration)
        
        return response
        
    except Exception as e:
        logger.error(f"Error in middleware: {str(e)}")
        raise HTTPException(
            status_code=500, 
            detail=f"Internal server error: {str(e)}"
        )

app.include_router(players.router, prefix="/players", tags=["players"], dependencies=[Depends(require_api_key)])
app.include_router(prospects.router, prefix="/prospects", tags=["prospects"], dependencies=[Depends(require_api_key)])
app.include_router(trades.router, prefix="/trades", tags=["trades"], dependencies=[Depends(require_api_key)])
app.include_router(projections.router, prefix="/projections", tags=["projections"], dependencies=[Depends(require_api_key)])
app.include_router(historical.router, prefix="/historical", tags=["historical"], dependencies=[Depends(require_api_key)])
app.include_router(admin.router, prefix="/admin", tags=["admin"])

HEADSHOTS_DIR = backend_dir / "data" / "headshots"


@app.get("/headshots/{mlbam_id}.webp", tags=["players"])
def get_player_headshot(mlbam_id: int):
    """Serve locally cached 180x270 WebP player headshot (strict int ID, zero path traversal)."""
    photo_path = HEADSHOTS_DIR / f"{mlbam_id}.webp"
    if not photo_path.is_file():
        raise HTTPException(status_code=404, detail="Headshot not found")
    return FileResponse(
        path=str(photo_path),
        media_type="image/webp",
        headers={
            "Cache-Control": "public, max-age=300, must-revalidate",
            "Access-Control-Allow-Origin": "*",
        },
    )


@app.get("/api/past-trades/featured-daily", tags=["trades"])
def featured_daily_trade_alias(date: str | None = None):
    """Public alias for `/trades/past-trades/featured-daily`."""
    db = SessionLocal()
    try:
        return trades.get_featured_daily_trade(date=date, db=db)
    finally:
        db.close()


@app.get("/")
async def root():
    return {
        "message": "BaseballValues API",
        "version": "1.0.0",
        "status": "active",
        "timestamp": datetime.now().isoformat()
    }

# Enhanced error handling
@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"Global error: {exc}", exc_info=True)
    return JSONResponse(
        status_code=500,
        content={
            "detail": "Internal server error",
            "path": request.url.path,
            "method": request.method,
            "timestamp": datetime.now().isoformat()
        }
    )

# Enhanced health check
@app.get("/health")
async def health_check():
    """Health check endpoint for monitoring"""
    health_status = {
        "status": "healthy",
        "timestamp": datetime.now().isoformat(),
        "version": "1.0.0",
        "environment": os.getenv("ENVIRONMENT", "development"),
        "cors_origins": origins,
    }
    
    try:
        # Test database connection with text() wrapper
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
            health_status["database"] = "connected"
    except Exception as e:
        logger.error(f"Database health check failed: {e}")
        health_status["database"] = "disconnected"
        health_status["status"] = "unhealthy"
        health_status["error"] = str(e)
    
    return health_status


if __name__ == "__main__":
    import uvicorn
    
    logger.info(f"Starting server in {ENVIRONMENT} mode")
    logger.info(f"CORS origins: {origins}")
    
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=PORT,
        workers=WORKERS,
        proxy_headers=True,
        forwarded_allow_ips="*",
        log_level="info"
    )