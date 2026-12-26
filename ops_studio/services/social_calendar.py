"""
Data Ops Studio — Featured Trade Calendar, Overrides & Buffer Scheduling Service
================================================================================
Shares `web-app/backend/baseballvalues.db` with the public backend so pinned dates
in `featured_trade_overrides` take effect immediately on `GET /api/past-trades/featured-daily`.
"""

from __future__ import annotations

import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..social.buffer_client import FREE_QUEUE_LIMIT, BufferAPIError, BufferClient
from ..social.card_renderer import render_trade_card_png
from ..social.copy_generator import generate_social_copy

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "web-app" / "backend"
DEFAULT_DB_PATH = BACKEND_DIR / "baseballvalues.db"


def _ensure_backend_on_path() -> None:
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))


def _pacific_today() -> datetime:
    try:
        from zoneinfo import ZoneInfo

        return datetime.now(ZoneInfo("America/Los_Angeles"))
    except Exception:
        return datetime.now()


def _pacific_to_utc_iso(date_str: str, time_hhmm: str = "09:00") -> str:
    """Convert YYYY-MM-DD + HH:MM in America/Los_Angeles to ISO-8601 UTC (`...Z`)."""
    hh, mm = (int(x) for x in time_hhmm.split(":", 1))
    try:
        from zoneinfo import ZoneInfo

        dt_local = datetime.strptime(date_str, "%Y-%m-%d").replace(
            hour=hh, minute=mm, second=0, tzinfo=ZoneInfo("America/Los_Angeles")
        )
        return dt_local.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except Exception:
        # Fallback: PST = UTC-8
        dt_utc = datetime.strptime(date_str, "%Y-%m-%d").replace(hour=hh, minute=mm) + timedelta(hours=8)
        return dt_utc.strftime("%Y-%m-%dT%H:%M:%SZ")


def normalize_channels(channels: List[str]) -> List[str]:
    """Normalize channel aliases (`twitter`/`x` -> `x`, `bluesky` -> `bluesky`, `threads` -> `threads`)."""
    out: List[str] = []
    for raw in channels:
        c = (raw or "").strip().lower()
        if c in ("twitter", "x"):
            c = "x"
        if c in ("x", "bluesky", "threads") and c not in out:
            out.append(c)
    return out


def ensure_social_tables(db_path: Path = DEFAULT_DB_PATH) -> None:
    """Create `featured_trade_overrides` and `social_post_queue` (with Threads columns) if missing."""
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS featured_trade_overrides (
                trade_date TEXT PRIMARY KEY,
                trade_id INTEGER NOT NULL,
                note TEXT,
                updated_at TEXT
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS social_post_queue (
                trade_date TEXT PRIMARY KEY,
                trade_id INTEGER NOT NULL,
                x_text TEXT,
                bsky_text TEXT,
                threads_text TEXT,
                status TEXT NOT NULL DEFAULT 'draft',
                scheduled_at_utc TEXT,
                buffer_x_post_id TEXT,
                buffer_bsky_post_id TEXT,
                buffer_threads_post_id TEXT,
                updated_at TEXT
            )
            """
        )
        # Safe additive migration for existing DBs created before Threads support
        cols = {r[1] for r in conn.execute("PRAGMA table_info(social_post_queue)").fetchall()}
        if "threads_text" not in cols:
            conn.execute("ALTER TABLE social_post_queue ADD COLUMN threads_text TEXT")
        if "buffer_threads_post_id" not in cols:
            conn.execute("ALTER TABLE social_post_queue ADD COLUMN buffer_threads_post_id TEXT")
        conn.commit()
    finally:
        conn.close()


def _open_backend_session(db_path: Path = DEFAULT_DB_PATH):
    """Return a SQLAlchemy Session bound to `db_path` + PastTrade model & resolver."""
    _ensure_backend_on_path()
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.models.past_trade import PastTrade
    from app.routes.trades import _format_featured_trade_payload, resolve_featured_trade_for_date

    eng = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    SessionCls = sessionmaker(bind=eng)
    return SessionCls(), eng, PastTrade, resolve_featured_trade_for_date, _format_featured_trade_payload


def _load_queue_map(db_path: Path = DEFAULT_DB_PATH) -> Dict[str, Dict[str, Any]]:
    ensure_social_tables(db_path)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute("SELECT * FROM social_post_queue").fetchall()
        return {r["trade_date"]: dict(r) for r in rows}
    finally:
        conn.close()


def get_featured_calendar(
    days: int = 30,
    include_buffer: bool = True,
    db_path: Path = DEFAULT_DB_PATH,
    client: Optional[BufferClient] = None,
) -> Dict[str, Any]:
    """Return the next `days` calendar days with resolved trades, draft copy & Buffer state."""
    ensure_social_tables(db_path)
    queue_map = _load_queue_map(db_path)

    buffer_status: Dict[str, Any]
    if include_buffer:
        bc = client or BufferClient()
        try:
            buffer_status = bc.get_queue_status()
        except Exception as exc:
            buffer_status = {
                "connected": False,
                "reason": str(exc),
                "organization_id": None,
                "channels": {"x": None, "bluesky": None},
                "scheduled_by_date": {},
                "free_limit": FREE_QUEUE_LIMIT,
            }
    else:
        buffer_status = {
            "connected": False,
            "reason": "Skipped",
            "organization_id": None,
            "channels": {"x": None, "bluesky": None},
            "scheduled_by_date": {},
            "free_limit": FREE_QUEUE_LIMIT,
        }

    sched_map = buffer_status.get("scheduled_by_date") or {}
    today = _pacific_today().date()

    session, eng, PastTrade, resolve_fn, _ = _open_backend_session(db_path)
    try:
        all_trades = session.query(PastTrade).order_by(PastTrade.trade_id.asc()).all()
        items: List[Dict[str, Any]] = []
        for offset in range(max(1, min(days, 60))):
            d_str = (today + timedelta(days=offset)).strftime("%Y-%m-%d")
            trade = resolve_fn(session, d_str, all_trades=all_trades)
            defaults = generate_social_copy(trade)
            saved = queue_map.get(d_str)
            # Only reuse saved captions if they match the currently resolved trade_id
            use_saved = saved is not None and int(saved["trade_id"]) == int(trade["trade_id"])

            buf_day = sched_map.get(d_str) or {}
            buf_x = buf_day.get("x")
            buf_bsky = buf_day.get("bluesky")
            buf_threads = buf_day.get("threads")

            if buf_x or buf_bsky or buf_threads:
                st_set = {x.get("status") for x in (buf_x, buf_bsky, buf_threads) if x}
                if st_set == {"sent"}:
                    eff_status = "sent"
                else:
                    eff_status = "scheduled"
            elif use_saved and saved.get("status") in ("scheduled", "sent", "draft"):
                eff_status = saved["status"]
            else:
                eff_status = "not_queued"

            items.append({
                "calendar_date": d_str,
                "match_type": trade["match_type"],
                "is_overridden": bool(trade.get("is_overridden")),
                "override_note": trade.get("override_note"),
                "trade_id": trade["trade_id"],
                "trade_date": trade["date"],
                "year": trade["year"],
                "winner": trade["winner"],
                "winner_name": trade["winner_name"],
                "loser": trade["loser"],
                "loser_name": trade["loser_name"],
                "surplus_diff": trade["surplus_diff"],
                "total_trade_war": trade["total_trade_war"],
                "has_cash": bool(trade.get("has_cash")),
                "has_unquantified_cash": bool(trade.get("has_unquantified_cash")),
                "has_unquantified_big_cash": bool(trade.get("has_unquantified_big_cash")),
                "cash_transfers": trade.get("cash_transfers") or [],
                "sides": trade["sides"],
                "x_text": (saved["x_text"] if use_saved and saved.get("x_text") else defaults["x_text"]),
                "bsky_text": (saved["bsky_text"] if use_saved and saved.get("bsky_text") else defaults["bsky_text"]),
                "threads_text": (saved["threads_text"] if use_saved and saved.get("threads_text") else defaults["threads_text"]),
                "default_x_text": defaults["x_text"],
                "default_bsky_text": defaults["bsky_text"],
                "default_threads_text": defaults["threads_text"],
                "queue_status": eff_status,
                "buffer_x": buf_x,
                "buffer_bsky": buf_bsky,
                "buffer_threads": buf_threads,
                "scheduled_at_utc": saved.get("scheduled_at_utc") if use_saved else (
                    (buf_x or buf_bsky or buf_threads or {}).get("due_at")
                ),
            })
        return {"days": items, "buffer": buffer_status}
    finally:
        session.close()
        eng.dispose()


def search_past_trades(query: str, limit: int = 25, db_path: Path = DEFAULT_DB_PATH) -> List[Dict[str, Any]]:
    """Fast autocomplete search across `past_trades` by trade_id, team, or player name."""
    q = (query or "").strip()
    if not q:
        return []
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        if q.isdigit():
            rows = conn.execute(
                """
                SELECT trade_id, date, year, teams_csv, description, winner, winner_name,
                       surplus_diff, total_trade_war, evaluation_type, projected_winner,
                       projected_surplus_diff, projected_total_war
                FROM past_trades
                WHERE trade_id = ?
                LIMIT ?
                """,
                (int(q), limit),
            ).fetchall()
        else:
            like = f"%{q}%"
            rows = conn.execute(
                """
                SELECT trade_id, date, year, teams_csv, description, winner, winner_name,
                       surplus_diff, total_trade_war, evaluation_type, projected_winner,
                       projected_surplus_diff, projected_total_war
                FROM past_trades
                WHERE description LIKE ? OR teams_csv LIKE ? OR search_players LIKE ?
                ORDER BY ABS(COALESCE(surplus_diff, projected_surplus_diff, 0)) DESC,
                         COALESCE(total_trade_war, projected_total_war, 0) DESC
                LIMIT ?
                """,
                (like, like, like, limit),
            ).fetchall()
        out = []
        for r in rows:
            is_proj = r["evaluation_type"] == "projected"
            out.append({
                "trade_id": r["trade_id"],
                "date": r["date"],
                "year": r["year"],
                "teams_csv": r["teams_csv"],
                "description": r["description"],
                "winner": r["projected_winner"] if is_proj else r["winner"],
                "winner_name": r["winner_name"],
                "surplus_diff": float((r["projected_surplus_diff"] if is_proj else r["surplus_diff"]) or 0.0),
                "total_trade_war": round(float((r["projected_total_war"] if is_proj else r["total_trade_war"]) or 0.0), 1),
            })
        return out
    finally:
        conn.close()


def pin_featured_trade(
    date_str: str,
    trade_id: int,
    note: Optional[str] = None,
    db_path: Path = DEFAULT_DB_PATH,
) -> Dict[str, Any]:
    """Pin a specific `trade_id` to `date_str` in `featured_trade_overrides`."""
    ensure_social_tables(db_path)
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn = sqlite3.connect(str(db_path))
    try:
        exists = conn.execute("SELECT 1 FROM past_trades WHERE trade_id = ?", (int(trade_id),)).fetchone()
        if not exists:
            raise ValueError(f"Trade ID {trade_id} not found in past_trades")
        conn.execute(
            """
            INSERT INTO featured_trade_overrides (trade_date, trade_id, note, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(trade_date) DO UPDATE SET
                trade_id = excluded.trade_id,
                note = excluded.note,
                updated_at = excluded.updated_at
            """,
            (date_str, int(trade_id), note, now_iso),
        )
        conn.commit()
    finally:
        conn.close()

    session, eng, _, resolve_fn, _ = _open_backend_session(db_path)
    try:
        trade = resolve_fn(session, date_str)
        defaults = generate_social_copy(trade)
        return {**trade, "x_text": defaults["x_text"], "bsky_text": defaults["bsky_text"]}
    finally:
        session.close()
        eng.dispose()


def unpin_featured_trade(date_str: str, db_path: Path = DEFAULT_DB_PATH) -> Dict[str, Any]:
    """Remove a manual pin for `date_str`, reverting to automatic selection."""
    ensure_social_tables(db_path)
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("DELETE FROM featured_trade_overrides WHERE trade_date = ?", (date_str,))
        conn.commit()
    finally:
        conn.close()

    session, eng, _, resolve_fn, _ = _open_backend_session(db_path)
    try:
        trade = resolve_fn(session, date_str)
        defaults = generate_social_copy(trade)
        return {**trade, "x_text": defaults["x_text"], "bsky_text": defaults["bsky_text"]}
    finally:
        session.close()
        eng.dispose()


def save_social_draft(
    date_str: str,
    trade_id: int,
    x_text: str,
    bsky_text: str,
    threads_text: Optional[str] = None,
    db_path: Path = DEFAULT_DB_PATH,
) -> Dict[str, Any]:
    """Persist edited X / Bluesky / Threads captions locally in `social_post_queue`."""
    ensure_social_tables(db_path)
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            """
            INSERT INTO social_post_queue (trade_date, trade_id, x_text, bsky_text, threads_text, status, updated_at)
            VALUES (?, ?, ?, ?, ?, 'draft', ?)
            ON CONFLICT(trade_date) DO UPDATE SET
                trade_id = excluded.trade_id,
                x_text = excluded.x_text,
                bsky_text = excluded.bsky_text,
                threads_text = COALESCE(excluded.threads_text, social_post_queue.threads_text),
                updated_at = excluded.updated_at
            """,
            (date_str, int(trade_id), x_text, bsky_text, threads_text, now_iso),
        )
        conn.commit()
    finally:
        conn.close()
    return {
        "trade_date": date_str,
        "trade_id": int(trade_id),
        "x_text": x_text,
        "bsky_text": bsky_text,
        "threads_text": threads_text,
    }


def get_trade_card_png(
    trade_id: int,
    match_type: str = "featured",
    date_str: Optional[str] = None,
    db_path: Path = DEFAULT_DB_PATH,
) -> bytes:
    """Render a 1200x675 editorial PNG card for any `trade_id`."""
    session, eng, PastTrade, _, fmt_fn = _open_backend_session(db_path)
    try:
        row = session.query(PastTrade).filter(PastTrade.trade_id == int(trade_id)).first()
        if not row:
            raise KeyError(f"Trade ID {trade_id} not found")
        payload = fmt_fn(row, match_type=match_type, date_str=date_str or row.date or "")
        return render_trade_card_png(payload)
    finally:
        session.close()
        eng.dispose()


def schedule_day_to_buffer(
    *,
    date_str: str,
    channels: List[str],
    publish_time_pt: str = "09:00",
    save_to_draft: bool = False,
    x_text: Optional[str] = None,
    bsky_text: Optional[str] = None,
    threads_text: Optional[str] = None,
    dry_run: bool = False,
    db_path: Path = DEFAULT_DB_PATH,
    client: Optional[BufferClient] = None,
    png_renderer=None,
) -> Dict[str, Any]:
    """
    Render the 1200x675 trade card, upload once via TUS, and schedule (or draft)
    posts on the requested channels (`x`, `bluesky`, `threads`), enforcing duplicate-date
    protection and Buffer Free's 10-post/channel queue cap.
    """
    ensure_social_tables(db_path)
    wanted = normalize_channels(channels)
    if not wanted:
        raise ValueError("Select at least one channel (x, bluesky, or threads).")

    session, eng, _, resolve_fn, _ = _open_backend_session(db_path)
    try:
        trade = resolve_fn(session, date_str)
    finally:
        session.close()
        eng.dispose()

    defaults = generate_social_copy(trade)
    final_x = (x_text or "").strip() or defaults["x_text"]
    final_bsky = (bsky_text or "").strip() or defaults["bsky_text"]
    final_threads = (threads_text or "").strip() or defaults["threads_text"]
    due_at_utc = _pacific_to_utc_iso(date_str, publish_time_pt)

    bc = client or BufferClient()
    if dry_run or not bc.is_configured:
        return {
            "dry_run": True,
            "date": date_str,
            "trade_id": trade["trade_id"],
            "due_at_utc": due_at_utc,
            "channels": wanted,
            "save_to_draft": save_to_draft,
            "x_text": final_x,
            "bsky_text": final_bsky,
            "threads_text": final_threads,
            "message": "Dry-run preview (BUFFER_API_KEY not configured)." if not bc.is_configured else "Dry-run preview.",
        }

    q_status = bc.get_queue_status()
    org_id = q_status["organization_id"]
    sched_day = (q_status.get("scheduled_by_date") or {}).get(date_str) or {}

    # Duplicate-date & 10-post Free tier cap checks
    target_channels: Dict[str, str] = {}
    for svc in wanted:
        ch_info = (q_status.get("channels") or {}).get(svc)
        if not ch_info:
            raise BufferAPIError(f"Channel '{svc}' is not connected in your Buffer account.")
        if sched_day.get(svc):
            raise BufferAPIError(
                f"Date {date_str} already has a {svc.upper()} post in Buffer "
                f"(status={sched_day[svc].get('status')}). Skipping to prevent duplicates."
            )
        if not save_to_draft and int(ch_info.get("queued", 0)) >= FREE_QUEUE_LIMIT:
            raise BufferAPIError(
                f"Buffer Free queue cap reached on {svc.upper()} "
                f"({ch_info['queued']}/{FREE_QUEUE_LIMIT} queued)."
            )
        target_channels[svc] = ch_info["id"]

    # Render PNG once and upload once via TUS, reusing asset.id across all selected channels
    renderer = png_renderer or render_trade_card_png
    png_bytes = renderer(trade)
    asset_id = bc.upload_image(
        png_bytes,
        filename=f"baseballvalues_trade_{trade['trade_id']}_{date_str}.png",
        organization_id=org_id,
    )

    text_by_svc = {"x": final_x, "bluesky": final_bsky, "threads": final_threads}
    created: Dict[str, Any] = {}
    for svc, ch_id in target_channels.items():
        created[svc] = bc.create_post(
            text=text_by_svc[svc],
            channel_id=ch_id,
            due_at_utc=due_at_utc,
            asset_id=asset_id,
            save_to_draft=save_to_draft,
        )

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    new_status = "draft" if save_to_draft else "scheduled"
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            """
            INSERT INTO social_post_queue (
                trade_date, trade_id, x_text, bsky_text, threads_text, status,
                scheduled_at_utc, buffer_x_post_id, buffer_bsky_post_id, buffer_threads_post_id, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(trade_date) DO UPDATE SET
                trade_id = excluded.trade_id,
                x_text = excluded.x_text,
                bsky_text = excluded.bsky_text,
                threads_text = excluded.threads_text,
                status = excluded.status,
                scheduled_at_utc = excluded.scheduled_at_utc,
                buffer_x_post_id = COALESCE(excluded.buffer_x_post_id, social_post_queue.buffer_x_post_id),
                buffer_bsky_post_id = COALESCE(excluded.buffer_bsky_post_id, social_post_queue.buffer_bsky_post_id),
                buffer_threads_post_id = COALESCE(excluded.buffer_threads_post_id, social_post_queue.buffer_threads_post_id),
                updated_at = excluded.updated_at
            """,
            (
                date_str,
                int(trade["trade_id"]),
                final_x,
                final_bsky,
                final_threads,
                new_status,
                due_at_utc,
                (created.get("x") or {}).get("id"),
                (created.get("bluesky") or {}).get("id"),
                (created.get("threads") or {}).get("id"),
                now_iso,
            ),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "dry_run": False,
        "date": date_str,
        "trade_id": trade["trade_id"],
        "asset_id": asset_id,
        "due_at_utc": due_at_utc,
        "status": new_status,
        "posts": created,
    }


def schedule_batch_to_buffer(
    *,
    count: int = 7,
    channels: List[str],
    publish_time_pt: str = "09:00",
    save_to_draft: bool = False,
    dry_run: bool = False,
    db_path: Path = DEFAULT_DB_PATH,
    client: Optional[BufferClient] = None,
    png_renderer=None,
) -> Dict[str, Any]:
    """Schedule the next `count` unqueued days, capped to Buffer Free's 10-post/channel limit."""
    wanted = normalize_channels(channels)
    if not wanted:
        raise ValueError("Select at least one channel (x, bluesky, or threads).")

    bc = client or BufferClient()
    cal = get_featured_calendar(days=30, include_buffer=bc.is_configured and not dry_run, db_path=db_path, client=bc)
    buf = cal["buffer"]

    active_channels = list(wanted)
    max_slots = max(1, min(count, 10))
    if bc.is_configured and not dry_run:
        connected = [svc for svc in wanted if (buf.get("channels") or {}).get(svc)]
        if not connected:
            raise BufferAPIError(f"None of the selected channels ({', '.join(wanted)}) are connected in Buffer.")
        active_channels = connected
        if not save_to_draft:
            remaining_list = [int((buf["channels"][svc] or {}).get("remaining", 0)) for svc in active_channels]
            cap = min(remaining_list) if remaining_list else 0
            if cap <= 0:
                raise BufferAPIError("Buffer Free queue is full (10/10) on one or more selected channels.")
            max_slots = min(max_slots, cap)

    _buf_key = {"x": "buffer_x", "bluesky": "buffer_bsky", "threads": "buffer_threads"}
    now_utc_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    candidates = [
        d for d in cal["days"]
        if d["queue_status"] in ("not_queued", "draft")
        and (d.get("is_overridden") or not d.get("has_unquantified_cash"))
        and not any(d.get(_buf_key[svc]) for svc in active_channels)
        and _pacific_to_utc_iso(d["calendar_date"], publish_time_pt) > now_utc_iso
    ][:max_slots]

    results = []
    for day in candidates:
        res = schedule_day_to_buffer(
            date_str=day["calendar_date"],
            channels=active_channels,
            publish_time_pt=publish_time_pt,
            save_to_draft=save_to_draft,
            x_text=day["x_text"],
            bsky_text=day["bsky_text"],
            threads_text=day.get("threads_text"),
            dry_run=dry_run,
            db_path=db_path,
            client=bc,
            png_renderer=png_renderer,
        )
        results.append(res)

    return {
        "scheduled_count": len(results),
        "capped_to": max_slots,
        "channels": active_channels,
        "dry_run": dry_run or not bc.is_configured,
        "results": results,
    }
