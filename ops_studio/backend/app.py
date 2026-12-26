"""
BaseballValues Data Ops Studio — Local FastAPI Control Server
=============================================================

Runs strictly on 127.0.0.1:8787 via `python manage.py studio`.
Completely isolated from `web-app/backend` (public production API).
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from ..engine.registry import PRESETS, PROJECT_ROOT, STAGES, TASKS
from ..engine.runner import runner
from ..services.health import (
    get_season_completeness_matrix,
    get_system_overview,
    list_backups_with_diff,
    run_quality_suite,
)
from ..services.overrides import (
    get_overrides,
    get_pipeline_config,
    get_player_contract_template,
    save_overrides,
    save_pipeline_config,
)
from ..services.xray import get_player_xray, search_players
from ..services.social_calendar import (
    get_featured_calendar,
    get_trade_card_png,
    pin_featured_trade,
    save_social_draft,
    schedule_batch_to_buffer,
    schedule_day_to_buffer,
    search_past_trades,
    unpin_featured_trade,
)
from ..social.buffer_client import BufferAPIError, BufferClient

app = FastAPI(
    title="BaseballValues Data Ops Studio",
    description="Local interactive pipeline, scraper, data-health & override control center",
    version="1.0.0",
)

# Local dev Vite server CORS support (strictly localhost/127.0.0.1)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:8787",
        "http://localhost:8787",
        "http://127.0.0.1:5174",
        "http://localhost:5174",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class StartRunRequest(BaseModel):
    tasks: List[str]
    params: Dict[str, Any] = {}
    label: str = "Custom Run"


class RestoreBackupRequest(BaseModel):
    dataset: str  # batting | pitching | fielding
    season: int
    backup_path: str
    rejoin: bool = True


class SaveOverridesRequest(BaseModel):
    players: List[Dict[str, Any]]


class SaveConfigRequest(BaseModel):
    config: Dict[str, Any]


class PinTradeRequest(BaseModel):
    trade_id: int
    note: Optional[str] = None


class SaveSocialDraftRequest(BaseModel):
    trade_id: int
    x_text: str
    bsky_text: str
    threads_text: Optional[str] = None


class ScheduleBufferRequest(BaseModel):
    date: str
    channels: List[str] = ["x", "bluesky", "threads"]
    publish_time_pt: str = "09:00"
    save_to_draft: bool = False
    x_text: Optional[str] = None
    bsky_text: Optional[str] = None
    threads_text: Optional[str] = None
    dry_run: bool = False


class ScheduleBufferBatchRequest(BaseModel):
    count: int = 7
    channels: List[str] = ["x", "bluesky", "threads"]
    publish_time_pt: str = "09:00"
    save_to_draft: bool = False
    dry_run: bool = False


# ── Overview & Task Registry ───────────────────────────────────────────────

@app.get("/api/overview")
async def api_overview():
    data = await asyncio.to_thread(get_system_overview)
    active = runner.get_active_run()
    data["active_run"] = active.to_summary() if active else None
    return data


@app.get("/api/tasks")
async def api_tasks():
    return {
        "stages": STAGES,
        "tasks": [t.to_dict() for t in TASKS],
        "presets": PRESETS,
    }


# ── Pipeline Runs & Live SSE Streaming ─────────────────────────────────────

@app.post("/api/runs")
async def api_start_run(req: StartRunRequest):
    if not req.tasks:
        raise HTTPException(status_code=400, detail="At least one task must be selected.")
    try:
        run = await runner.start_run(req.tasks, req.params, label=req.label)
        return run.to_summary()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/runs/history")
async def api_run_history(limit: int = Query(20, ge=1, le=100)):
    return {"runs": runner.list_history(limit=limit)}


@app.get("/api/runs/{run_id}")
async def api_get_run(run_id: str):
    run = runner.runs.get(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Run not found in memory")
    return {"run": run.to_summary(), "logs": run.logs}


@app.post("/api/runs/{run_id}/cancel")
async def api_cancel_run(run_id: str):
    ok = runner.cancel_run(run_id)
    if not ok:
        raise HTTPException(status_code=400, detail="Run is not active or not found")
    return {"cancelled": True, "run_id": run_id}


@app.get("/api/runs/{run_id}/stream")
async def api_stream_run(run_id: str):
    return StreamingResponse(
        runner.stream_events(run_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ── Data Health, Completeness Matrix & Backup Time-Machine ─────────────────

@app.get("/api/health/matrix")
async def api_health_matrix(start_year: int = 2016):
    return await asyncio.to_thread(get_season_completeness_matrix, start_year)


@app.get("/api/health/backups")
async def api_health_backups(dataset: str, season: int):
    return await asyncio.to_thread(list_backups_with_diff, dataset, season)


@app.post("/api/health/restore")
async def api_health_restore(req: RestoreBackupRequest):
    if str(PROJECT_ROOT) not in sys.path:
        sys.path.insert(0, str(PROJECT_ROOT))
    from scrapers.daily.merge import restore_season_from_backup

    try:
        res = await asyncio.to_thread(
            restore_season_from_backup,
            req.dataset,
            req.season,
            Path(req.backup_path),
            req.rejoin,
        )
        return res
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/quality/run")
async def api_run_quality():
    return await asyncio.to_thread(run_quality_suite)


# ── 6-Layer Player X-Ray Inspector ─────────────────────────────────────────

@app.get("/api/xray/search")
async def api_xray_search(q: str = Query(..., min_length=1), limit: int = 15):
    return {"results": await asyncio.to_thread(search_players, q, limit)}


@app.get("/api/xray/player/{mlbam_id}")
async def api_xray_player(mlbam_id: int):
    try:
        return await asyncio.to_thread(get_player_xray, mlbam_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


# ── Visual Contract Override & Pipeline Config Studio ──────────────────────

@app.get("/api/overrides")
async def api_get_overrides():
    return get_overrides()


@app.put("/api/overrides")
async def api_put_overrides(req: SaveOverridesRequest):
    return save_overrides(req.players)


@app.get("/api/overrides/template")
async def api_override_template(name: str = Query(..., min_length=1)):
    return await asyncio.to_thread(get_player_contract_template, name)


@app.get("/api/config")
async def api_get_config():
    return {"config": get_pipeline_config()}


@app.put("/api/config")
async def api_put_config(req: SaveConfigRequest):
    return {"config": save_pipeline_config(req.config)}


# ── Social & Featured Trade Calendar + Buffer GraphQL Scheduling ───────────

@app.get("/api/ops/featured-calendar")
async def api_featured_calendar(
    days: int = Query(30, ge=1, le=60),
    include_buffer: bool = True,
):
    return await asyncio.to_thread(get_featured_calendar, days, include_buffer)


@app.get("/api/ops/past-trades/search")
async def api_ops_search_trades(q: str = Query(..., min_length=1), limit: int = 25):
    return {"results": await asyncio.to_thread(search_past_trades, q, limit)}


@app.put("/api/ops/featured-calendar/{date_str}")
async def api_pin_featured_trade(date_str: str, req: PinTradeRequest):
    try:
        return await asyncio.to_thread(pin_featured_trade, date_str, req.trade_id, req.note)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.delete("/api/ops/featured-calendar/{date_str}")
async def api_unpin_featured_trade(date_str: str):
    return await asyncio.to_thread(unpin_featured_trade, date_str)


@app.put("/api/ops/social/draft/{date_str}")
async def api_save_social_draft(date_str: str, req: SaveSocialDraftRequest):
    return await asyncio.to_thread(
        save_social_draft, date_str, req.trade_id, req.x_text, req.bsky_text, req.threads_text
    )


@app.get("/api/ops/social/card/{trade_id}.png")
async def api_social_card_png(
    trade_id: int,
    match_type: str = "featured",
    date: Optional[str] = None,
):
    try:
        png = await asyncio.to_thread(get_trade_card_png, trade_id, match_type, date)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return Response(
        content=png,
        media_type="image/png",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/api/ops/social/buffer/status")
async def api_buffer_status():
    return await asyncio.to_thread(lambda: BufferClient().get_queue_status())


@app.post("/api/ops/social/buffer/schedule")
async def api_buffer_schedule(req: ScheduleBufferRequest):
    try:
        return await asyncio.to_thread(
            schedule_day_to_buffer,
            date_str=req.date,
            channels=req.channels,
            publish_time_pt=req.publish_time_pt,
            save_to_draft=req.save_to_draft,
            x_text=req.x_text,
            bsky_text=req.bsky_text,
            threads_text=req.threads_text,
            dry_run=req.dry_run,
        )
    except (BufferAPIError, ValueError) as exc:
        code = getattr(exc, "status_code", None) or 400
        raise HTTPException(status_code=code, detail=str(exc))


@app.post("/api/ops/social/buffer/schedule-batch")
async def api_buffer_schedule_batch(req: ScheduleBufferBatchRequest):
    try:
        return await asyncio.to_thread(
            schedule_batch_to_buffer,
            count=req.count,
            channels=req.channels,
            publish_time_pt=req.publish_time_pt,
            save_to_draft=req.save_to_draft,
            dry_run=req.dry_run,
        )
    except (BufferAPIError, ValueError) as exc:
        code = getattr(exc, "status_code", None) or 400
        raise HTTPException(status_code=code, detail=str(exc))


# ── Static Frontend SPA Serving ────────────────────────────────────────────

DIST_DIR = Path(__file__).resolve().parents[1] / "frontend" / "dist"
if (DIST_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(DIST_DIR / "assets")), name="assets")


@app.get("/{full_path:path}")
async def serve_spa(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API endpoint not found")
    index_file = DIST_DIR / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return {"message": "Data Ops Studio frontend is not built yet. Run `npm run build` in ops_studio/frontend."}
