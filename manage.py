#!/usr/bin/env python3
"""
BaseballValues — Self-Serve Pipeline Manager
============================================

One simple entrypoint for running daily updates, applying manual contract
overrides, checking data quality, and pushing the database to production.

Settings live in:
  - config/pipeline.yaml            (pipeline speed & behavior toggles)
  - config/contract_overrides.yaml  (permanent player team/contract overrides)

Usage:
  python manage.py daily            # Fast daily update (scrape -> ROS -> DB -> check)
  python manage.py daily --push     # Same, then push DB to production if checks pass
  python manage.py apply-overrides  # Re-run ROS valuation + DB + check (no scrape)
  python manage.py rebuild-all      # Full preseason + ROS + DB + check (no scrape)
  python manage.py check            # Run data-quality gate + 9 valuation unit tests
  python manage.py push             # Push local DB to production server
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, List

import yaml

PROJECT_ROOT = Path(__file__).resolve().parent
CONFIG_FILE = PROJECT_ROOT / "config" / "pipeline.yaml"
OVERRIDES_FILE = PROJECT_ROOT / "config" / "contract_overrides.yaml"
PYTHON = sys.executable


def load_config() -> Dict[str, Any]:
    if not CONFIG_FILE.exists():
        return {}
    with open(CONFIG_FILE, "r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def run_step(label: str, cmd: List[str], cwd: Path = PROJECT_ROOT, extra_env: Dict[str, str] | None = None) -> None:
    print(f"\n==> {label}")
    t0 = time.perf_counter()
    env = os.environ.copy()
    if extra_env:
        env.update(extra_env)
    proc = subprocess.run(cmd, cwd=str(cwd), env=env)
    elapsed = time.perf_counter() - t0
    if proc.returncode != 0:
        print(f"✗ FAILED: {label} (exit {proc.returncode}, {elapsed:.1f}s)")
        sys.exit(proc.returncode)
    print(f"✓ Done: {label} ({elapsed:.1f}s)")


def cmd_check(strict: bool = True) -> None:
    env = {"PYTHONPATH": str(PROJECT_ROOT / "auto_train_models")}
    gate_cmd = [PYTHON, "-m", "value_determination.validate_data_quality"]
    if strict:
        gate_cmd.append("--strict")
    run_step("Data-quality validation gate", gate_cmd, extra_env=env)
    run_step("V2 valuation unit tests (9 tests)", [PYTHON, str(PROJECT_ROOT / "tests" / "test_v2_valuation.py")], extra_env=env)


def cmd_db_reload() -> None:
    run_step(
        "Reload local SQLite database",
        [PYTHON, "-m", "app.services.data_loader"],
        cwd=PROJECT_ROOT / "web-app" / "backend",
    )


def cmd_ros_value() -> None:
    run_step(
        "Daily ROS valuation (applies config/contract_overrides.yaml)",
        [PYTHON, "run_daily_values.py"],
        cwd=PROJECT_ROOT / "auto_train_models",
    )


def cmd_push() -> None:
    run_step(
        "Push longball_local.db to production server",
        [PYTHON, str(PROJECT_ROOT / "scrapers" / "daily_pipeline.py"), "--push"],
    )


def cmd_daily(args: argparse.Namespace, cfg: Dict[str, Any]) -> None:
    daily_cfg = cfg.get("daily", {})
    scrape_cmd = [PYTHON, str(PROJECT_ROOT / "scrapers" / "daily_pipeline.py"), "--scrape", "--merge"]

    if daily_cfg.get("incremental_spotrac", True) and not args.full_spotrac:
        days = int(daily_cfg.get("incremental_days", 3))
        scrape_cmd.extend(["--incremental-spotrac", "--incremental-days", str(days)])
    if daily_cfg.get("skip_selenium_injuries", True):
        scrape_cmd.append("--no-selenium")

    run_step("Phase 1: Parallel scrape & merge", scrape_cmd)

    if daily_cfg.get("refresh_projections", True):
        cutoff = int(cfg.get("season", {}).get("current_year", 2026))
        run_step(
            f"Phase 2: Refresh all projection models (cutoff={cutoff})",
            [PYTHON, "scripts/predict_models.py", "--model-type", "all", "--cutoff-year", str(cutoff)],
            cwd=PROJECT_ROOT / "auto_train_models",
        )

    if daily_cfg.get("run_preseason_on_daily", False):
        run_step(
            "Phase 2b & 3b: Preseason predictions & valuation",
            [PYTHON, str(PROJECT_ROOT / "scrapers" / "daily_pipeline.py"), "--predict", "--value"],
        )

    cmd_ros_value()
    cmd_db_reload()

    strict = bool(daily_cfg.get("strict_quality_gate", True))
    cmd_check(strict=strict)

    if args.push:
        cmd_push()


def cmd_apply_overrides(args: argparse.Namespace, cfg: Dict[str, Any]) -> None:
    cmd_ros_value()
    cmd_db_reload()
    cmd_check(strict=bool(cfg.get("daily", {}).get("strict_quality_gate", True)))
    if args.push:
        cmd_push()


def cmd_rebuild_all(args: argparse.Namespace, cfg: Dict[str, Any]) -> None:
    run_step(
        "Preseason value determination",
        [PYTHON, "run_value_determination.py"],
        cwd=PROJECT_ROOT / "auto_train_models",
    )
    cmd_ros_value()
    cmd_db_reload()
    cmd_check(strict=bool(cfg.get("daily", {}).get("strict_quality_gate", True)))
    if args.push:
        cmd_push()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="BaseballValues self-serve pipeline CLI (configured via config/pipeline.yaml)"
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_daily = sub.add_parser("daily", help="Fast daily update (parallel scrape -> ROS -> DB -> check)")
    p_daily.add_argument("--push", action="store_true", help="Push DB to production if checks pass")
    p_daily.add_argument("--full-spotrac", action="store_true", help="Force full 30-team Spotrac scrape")

    p_ovr = sub.add_parser("apply-overrides", help="Re-run ROS + DB + check after editing contract_overrides.yaml")
    p_ovr.add_argument("--push", action="store_true", help="Push DB to production if checks pass")

    p_reb = sub.add_parser("rebuild-all", help="Full preseason + ROS + DB + check (no scraping)")
    p_reb.add_argument("--push", action="store_true", help="Push DB to production if checks pass")

    sub.add_parser("check", help="Run strict data-quality gate + 9 valuation unit tests")
    sub.add_parser("push", help="Push local DB to production server")

    p_studio = sub.add_parser("studio", help="Launch local BaseballValues Data Ops Studio web app (127.0.0.1)")
    p_studio.add_argument("--port", type=int, default=8787, help="Local port (default: 8787)")
    p_studio.add_argument("--no-open", action="store_true", help="Do not auto-open the browser")

    args = parser.parse_args()
    cfg = load_config()
    t_start = time.perf_counter()

    if args.command == "studio":
        _launch_studio(port=args.port, open_browser=not args.no_open)
        return
    elif args.command == "daily":
        cmd_daily(args, cfg)
    elif args.command == "apply-overrides":
        cmd_apply_overrides(args, cfg)
    elif args.command == "rebuild-all":
        cmd_rebuild_all(args, cfg)
    elif args.command == "check":
        cmd_check(strict=True)
    elif args.command == "push":
        cmd_push()

    print(f"\nAll done in {time.perf_counter() - t_start:.1f}s.")


def _launch_studio(port: int = 8787, open_browser: bool = True) -> None:
    """Ensure the Studio SPA is built, start FastAPI on 127.0.0.1:<port>, and open browser."""
    import threading
    import webbrowser

    frontend_dir = PROJECT_ROOT / "ops_studio" / "frontend"
    dist_index = frontend_dir / "dist" / "index.html"
    src_dir = frontend_dir / "src"

    needs_build = not dist_index.exists()
    if not needs_build and src_dir.exists():
        dist_mtime = dist_index.stat().st_mtime
        newest_src = max((p.stat().st_mtime for p in src_dir.rglob("*") if p.is_file()), default=0.0)
        needs_build = newest_src > dist_mtime

    if needs_build and (frontend_dir / "package.json").exists():
        npm_cmd = "npm.cmd" if os.name == "nt" else "npm"
        if not (frontend_dir / "node_modules").exists():
            run_step("Install Data Ops Studio frontend dependencies", [npm_cmd, "install"], cwd=frontend_dir)
        run_step("Build Data Ops Studio frontend", [npm_cmd, "run", "build"], cwd=frontend_dir)

    url = f"http://127.0.0.1:{port}"
    print(f"\n🚀 BaseballValues Data Ops Studio running at {url} (local-only, Ctrl+C to stop)\n")

    if open_browser:
        def _open():
            time.sleep(1.2)
            webbrowser.open(url)
        threading.Thread(target=_open, daemon=True).start()

    import uvicorn
    sys.path.insert(0, str(PROJECT_ROOT))
    uvicorn.run("ops_studio.backend.app:app", host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
