"""
Admin Database Deployment Routes
================================
Authenticated, fail-closed endpoints for zero-downtime Blue-Green SQLite
deployment over HTTPS (works behind Cloudflare Tunnel's 100 MB request cap
via 20 MB chunked gzipped uploads).

Security:
  - Requires ``DB_DEPLOY_TOKEN`` environment variable to be set on the server.
  - If ``DB_DEPLOY_TOKEN`` is unset or empty, all endpoints return **503**
    (fail-closed — never open by default).
  - Clients must send ``X-Deploy-Token: <token>`` (constant-time comparison).
"""

from __future__ import annotations

import gzip
import hashlib
import logging
import os
import re
import secrets
import sqlite3
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status

from app.database import (
    BACKEND_DIR,
    ACTIVE_DB_POINTER,
    _cleanup_old_versioned_dbs,
    check_and_reload_sqlite,
    get_active_db_version,
)

logger = logging.getLogger(__name__)
router = APIRouter()

_UPLOAD_DIR = BACKEND_DIR / "_db_uploads"
_UPLOAD_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_MAX_COMPRESSED_BYTES = 250 * 1024 * 1024  # 250 MB safety cap
_STALE_UPLOAD_SEC = 3600  # prune abandoned uploads after 1 hour
_DEFAULT_MIN_PLAYERS = 1000


def _get_deploy_token() -> Optional[str]:
    val = os.getenv("DB_DEPLOY_TOKEN", "").strip()
    return val if val else None


async def require_deploy_token(
    x_deploy_token: Optional[str] = Header(default=None, alias="X-Deploy-Token"),
) -> str:
    configured = _get_deploy_token()
    if not configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Remote DB deployment is disabled (DB_DEPLOY_TOKEN not configured on server).",
        )
    if not x_deploy_token or not secrets.compare_digest(x_deploy_token.strip(), configured):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing X-Deploy-Token.",
        )
    return x_deploy_token


def _validate_upload_id(upload_id: str) -> Path:
    if not _UPLOAD_ID_RE.match(upload_id):
        raise HTTPException(status_code=400, detail="Invalid upload_id format.")
    return _UPLOAD_DIR / f"{upload_id}.gz.part"


def _prune_stale_uploads() -> None:
    if not _UPLOAD_DIR.exists():
        return
    now = time.time()
    for p in _UPLOAD_DIR.glob("*.part"):
        try:
            if now - p.stat().st_mtime > _STALE_UPLOAD_SEC:
                p.unlink(missing_ok=True)
        except OSError:
            pass


def _inspect_sqlite_db(db_path: Path, min_players: int) -> int:
    """Verify SQLite integrity and minimum player row count before hot-swap."""
    with open(db_path, "rb") as fh:
        magic = fh.read(16)
    if magic != b"SQLite format 3\x00":
        raise ValueError("Decompressed file is not a valid SQLite 3 database.")

    conn = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        cur = conn.cursor()
        check = cur.execute("PRAGMA quick_check").fetchone()
        if not check or str(check[0]).lower() != "ok":
            raise ValueError(f"SQLite PRAGMA quick_check failed: {check}")
        row = cur.execute("SELECT COUNT(*) FROM players").fetchone()
        player_count = int(row[0]) if row else 0
        if player_count < min_players:
            raise ValueError(
                f"Sanity check failed: players table has {player_count} rows (min required: {min_players})."
            )
        return player_count
    finally:
        conn.close()


@router.get("/db-status")
async def get_db_status(_: str = Depends(require_deploy_token)):
    """Return active SQLite snapshot metadata."""
    db_ver = get_active_db_version()
    active_name = db_ver.split(":", 1)[0]
    active_path = BACKEND_DIR / active_name
    size_mb = round(active_path.stat().st_size / (1024 * 1024), 2) if active_path.exists() else None

    player_count = None
    if active_path.exists():
        try:
            conn = sqlite3.connect(f"file:{active_path.as_posix()}?mode=ro", uri=True)
            try:
                row = conn.execute("SELECT COUNT(*) FROM players").fetchone()
                player_count = int(row[0]) if row else 0
            finally:
                conn.close()
        except Exception:
            pass

    return {
        "active_db": active_name,
        "db_version": db_ver,
        "size_mb": size_mb,
        "players_count": player_count,
    }


@router.post("/db-upload/init")
async def init_db_upload(_: str = Depends(require_deploy_token)):
    """Initialize a new chunked gzipped SQLite upload session."""
    _UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    _prune_stale_uploads()

    upload_id = secrets.token_hex(16)
    part_path = _validate_upload_id(upload_id)
    part_path.write_bytes(b"")
    logger.info(f"[admin] Initialized DB upload session {upload_id}")
    return {"upload_id": upload_id}


@router.post("/db-upload/chunk")
async def upload_db_chunk(
    request: Request,
    upload_id: str = Query(...),
    chunk_index: int = Query(..., ge=0),
    _: str = Depends(require_deploy_token),
):
    """Append a raw binary chunk to an initialized gzipped DB upload."""
    part_path = _validate_upload_id(upload_id)
    if not part_path.exists():
        raise HTTPException(status_code=404, detail="Upload session not found or expired.")

    current_size = part_path.stat().st_size
    bytes_written = 0
    try:
        with open(part_path, "ab") as out:
            async for chunk in request.stream():
                if not chunk:
                    continue
                current_size += len(chunk)
                if current_size > _MAX_COMPRESSED_BYTES:
                    out.close()
                    part_path.unlink(missing_ok=True)
                    raise HTTPException(
                        status_code=413,
                        detail=f"Upload exceeds max compressed limit ({_MAX_COMPRESSED_BYTES // (1024*1024)} MB).",
                    )
                out.write(chunk)
                bytes_written += len(chunk)
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"[admin] Failed writing chunk {chunk_index} for {upload_id}: {exc}")
        raise HTTPException(status_code=500, detail=f"Chunk write failed: {exc}")

    return {
        "upload_id": upload_id,
        "chunk_index": chunk_index,
        "bytes_received": bytes_written,
        "total_bytes": current_size,
    }


@router.post("/db-upload/commit")
async def commit_db_upload(
    upload_id: str = Query(...),
    min_players: int = Query(default=_DEFAULT_MIN_PLAYERS, ge=0),
    x_db_sha256: str = Header(..., alias="X-DB-SHA256"),
    _: str = Depends(require_deploy_token),
):
    """Decompress, verify SHA-256 & SQLite integrity, and perform Blue-Green hot-swap."""
    part_path = _validate_upload_id(upload_id)
    if not part_path.exists():
        raise HTTPException(status_code=404, detail="Upload session not found or expired.")

    expected_sha = x_db_sha256.strip().lower()
    if not re.match(r"^[0-9a-f]{64}$", expected_sha):
        raise HTTPException(status_code=400, detail="Invalid X-DB-SHA256 header (expected 64-char hex).")

    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    versioned_name = f"baseballvalues_{ts}.db"
    tmp_db_path = BACKEND_DIR / f"{versioned_name}.tmp"
    final_db_path = BACKEND_DIR / versioned_name

    # Avoid filename collision if two deploys happen in the same second
    if final_db_path.exists():
        versioned_name = f"baseballvalues_{ts}_{secrets.token_hex(2)}.db"
        tmp_db_path = BACKEND_DIR / f"{versioned_name}.tmp"
        final_db_path = BACKEND_DIR / versioned_name

    try:
        # 1. Stream-decompress gzip -> tmp_db_path while computing SHA-256
        hasher = hashlib.sha256()
        total_raw = 0
        with gzip.open(part_path, "rb") as gz_in, open(tmp_db_path, "wb") as db_out:
            while True:
                buf = gz_in.read(1024 * 1024)
                if not buf:
                    break
                hasher.update(buf)
                db_out.write(buf)
                total_raw += len(buf)

        actual_sha = hasher.hexdigest()
        if not secrets.compare_digest(actual_sha, expected_sha):
            raise ValueError(f"SHA-256 mismatch: expected {expected_sha}, got {actual_sha}")

        # 2. Verify SQLite magic, PRAGMA quick_check, and minimum player count
        player_count = _inspect_sqlite_db(tmp_db_path, min_players=min_players)

        # 3. Atomic rename + Blue-Green pointer swap + immediate engine reload
        tmp_db_path.replace(final_db_path)
        ACTIVE_DB_POINTER.write_text(f"{versioned_name}\n", encoding="utf-8")
        swapped = check_and_reload_sqlite(force=True)
        _cleanup_old_versioned_dbs(keep_names={versioned_name})

        size_mb = round(total_raw / (1024 * 1024), 2)
        logger.info(
            f"[admin] Deployed {versioned_name} ({size_mb} MB, {player_count} players, swapped={swapped})"
        )
        return {
            "status": "deployed",
            "active_db": versioned_name,
            "db_version": get_active_db_version(),
            "size_mb": size_mb,
            "players_count": player_count,
            "sha256": actual_sha,
            "hot_swapped": swapped,
        }
    except Exception as exc:
        logger.error(f"[admin] DB commit failed for {upload_id}: {exc}")
        tmp_db_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"DB deploy verification failed: {exc}")
    finally:
        part_path.unlink(missing_ok=True)
