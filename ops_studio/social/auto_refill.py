"""
Hands-Off Rolling Buffer Queue Auto-Refill CLI
==============================================
Usage:
    python -m ops_studio.social.auto_refill --horizon-days 7 --publish-time 09:00 --channels twitter,bluesky,threads
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..services.social_calendar import (
    DEFAULT_DB_PATH,
    get_featured_calendar,
    normalize_channels,
    schedule_day_to_buffer,
)
from .buffer_client import FREE_QUEUE_LIMIT, BufferAPIError, BufferClient


def run_auto_refill(
    *,
    horizon_days: int = 7,
    publish_time_pt: str = "09:00",
    channels: Optional[List[str]] = None,
    dry_run: bool = False,
    save_to_draft: bool = False,
    db_path: Path = DEFAULT_DB_PATH,
    client: Optional[BufferClient] = None,
    png_renderer=None,
) -> Dict[str, Any]:
    """
    Inspect live Buffer queue across X, Bluesky, and Threads and refill missing
    calendar dates over the next `horizon_days` (default 7, preserving 3 of
    Buffer's 10 Free slots for manual posts).
    """
    wanted = normalize_channels(channels or ["twitter", "bluesky", "threads"])
    if not wanted:
        raise ValueError("No valid channels requested (choose from twitter/x, bluesky, threads).")

    horizon = max(1, min(int(horizon_days), FREE_QUEUE_LIMIT))
    bc = client or BufferClient()
    is_live = bc.is_configured and not dry_run

    cal = get_featured_calendar(days=horizon, include_buffer=is_live, db_path=db_path, client=bc)
    buf = cal["buffer"]

    if is_live and not buf.get("connected"):
        raise BufferAPIError(buf.get("reason") or "Unable to connect to Buffer API.")

    active_channels = list(wanted)
    remaining_by_svc: Dict[str, int] = {svc: FREE_QUEUE_LIMIT for svc in active_channels}
    if is_live:
        active_channels = [svc for svc in wanted if (buf.get("channels") or {}).get(svc)]
        if not active_channels:
            raise BufferAPIError(f"None of requested channels ({', '.join(wanted)}) are connected in Buffer.")
        for svc in active_channels:
            ch = buf["channels"][svc]
            # Keep total scheduled posts <= FREE_QUEUE_LIMIT (10)
            remaining_by_svc[svc] = int(ch.get("remaining", 0))

    rows: List[Dict[str, Any]] = []
    errors = 0
    from datetime import datetime, timezone
    from ..services.social_calendar import _pacific_to_utc_iso

    now_utc_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    for day in cal["days"]:
        d_str = day["calendar_date"]
        tid = day["trade_id"]

        if _pacific_to_utc_iso(d_str, publish_time_pt) <= now_utc_iso:
            rows.append({
                "date": d_str,
                "trade_id": tid,
                "status": "Skipped - Past Publish Time",
                "channels": [],
                "detail": f"{publish_time_pt} PT already passed",
            })
            continue

        if day.get("has_unquantified_big_cash") and not day.get("is_overridden"):
            rows.append({
                "date": d_str,
                "trade_id": tid,
                "status": "Skipped - Unquantified Cash",
                "channels": [],
                "detail": "Has unquantified cash without manual pin",
            })
            continue

        _buf_key = {"x": "buffer_x", "bluesky": "buffer_bsky", "threads": "buffer_threads"}
        missing = [svc for svc in active_channels if not day.get(_buf_key[svc])]
        if not missing:
            rows.append({
                "date": d_str,
                "trade_id": tid,
                "status": "Already Queued",
                "channels": [],
                "detail": ", ".join(s.upper() for s in active_channels),
            })
            continue

        if is_live and not save_to_draft:
            eligible = [svc for svc in missing if remaining_by_svc.get(svc, 0) > 0]
            if not eligible:
                rows.append({
                    "date": d_str,
                    "trade_id": tid,
                    "status": "Skipped - Cap Reached",
                    "channels": [],
                    "detail": f"Buffer {FREE_QUEUE_LIMIT}/{FREE_QUEUE_LIMIT} cap reached",
                })
                continue
        else:
            eligible = missing

        try:
            schedule_day_to_buffer(
                date_str=d_str,
                channels=eligible,
                publish_time_pt=publish_time_pt,
                save_to_draft=save_to_draft,
                x_text=day["x_text"],
                bsky_text=day["bsky_text"],
                threads_text=day.get("threads_text"),
                dry_run=dry_run or not bc.is_configured,
                db_path=db_path,
                client=bc,
                png_renderer=png_renderer,
            )
            if is_live and not save_to_draft:
                for svc in eligible:
                    remaining_by_svc[svc] = max(0, remaining_by_svc[svc] - 1)
            rows.append({
                "date": d_str,
                "trade_id": tid,
                "status": "Dry-Run" if (dry_run or not bc.is_configured) else ("Drafted" if save_to_draft else "Scheduled"),
                "channels": eligible,
                "detail": f"{', '.join(s.upper() for s in eligible)} @ {publish_time_pt} PT",
            })
        except Exception as exc:
            errors += 1
            rows.append({
                "date": d_str,
                "trade_id": tid,
                "status": "Error",
                "channels": eligible,
                "detail": str(exc),
            })

    return {
        "horizon_days": horizon,
        "publish_time_pt": publish_time_pt,
        "channels": active_channels,
        "dry_run": dry_run or not bc.is_configured,
        "save_to_draft": save_to_draft,
        "errors": errors,
        "rows": rows,
    }


def _print_summary(report: Dict[str, Any]) -> None:
    mode = "DRY-RUN" if report["dry_run"] else ("DRAFT" if report["save_to_draft"] else "LIVE")
    print(f"=== BaseballValues Buffer Auto-Refill ({mode} | horizon={report['horizon_days']}d | {report['publish_time_pt']} PT) ===")
    print(f"{'Date':<12} {'Trade':<8} {'Status':<28} {'Detail'}")
    print("-" * 82)
    for r in report["rows"]:
        print(f"{r['date']:<12} #{r['trade_id']:<7} {r['status']:<28} {r['detail']}")
    print("-" * 82)
    counts: Dict[str, int] = {}
    for r in report["rows"]:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    summary = ", ".join(f"{k}: {v}" for k, v in counts.items())
    print(f"Summary: {summary or 'None'}")


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Rolling Buffer queue auto-refill for BaseballValues Daily Featured Trades.")
    parser.add_argument("--horizon-days", type=int, default=7, help="Rolling lookahead days (default: 7, leaving 3 of 10 Buffer Free slots open).")
    parser.add_argument("--publish-time", type=str, default="09:00", help="Daily publish time in America/Los_Angeles HH:MM (default: 09:00).")
    parser.add_argument("--channels", type=str, default="twitter,bluesky,threads", help="Comma-separated channels (default: twitter,bluesky,threads).")
    parser.add_argument("--dry-run", action="store_true", help="Preview what would be scheduled without calling Buffer.")
    parser.add_argument("--draft", action="store_true", help="Send posts as Buffer drafts (saveToDraft: true).")
    args = parser.parse_args(argv)

    ch_list = [c.strip() for c in args.channels.split(",") if c.strip()]
    try:
        report = run_auto_refill(
            horizon_days=args.horizon_days,
            publish_time_pt=args.publish_time,
            channels=ch_list,
            dry_run=args.dry_run,
            save_to_draft=args.draft,
        )
        _print_summary(report)
        return 1 if report["errors"] > 0 else 0
    except Exception as exc:
        print(f"[ERROR] Auto-refill failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
