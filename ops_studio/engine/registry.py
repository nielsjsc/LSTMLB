"""
Unified Pipeline Task Registry
==============================

Single source of truth for every backend scraper, merge, model prediction,
valuation, database reload, quality gate, and deployment step in LSTMLB.
Consumed by both `manage.py` (CLI) and BaseballValues Data Ops Studio (Web UI).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional
import sys

from engine.paths import BACKEND_DIR, DATA_DIR, ENGINE_DIR, PROJECT_ROOT, SCRAPERS_DIR, SCRIPTS_DIR

PYTHON = sys.executable


@dataclass(frozen=True)
class TaskSpec:
    id: str
    label: str
    stage: str
    stage_order: int
    description: str
    dependencies: List[str] = field(default_factory=list)
    est_seconds: int = 15
    parallel_safe: bool = False
    requires_selenium: bool = False
    touches_values: bool = False
    outputs: List[str] = field(default_factory=list)
    category: str = "daily"  # daily | full | utility | deploy

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "label": self.label,
            "stage": self.stage,
            "stage_order": self.stage_order,
            "description": self.description,
            "dependencies": self.dependencies,
            "est_seconds": self.est_seconds,
            "parallel_safe": self.parallel_safe,
            "requires_selenium": self.requires_selenium,
            "touches_values": self.touches_values,
            "outputs": self.outputs,
            "category": self.category,
        }


STAGES: List[Dict[str, Any]] = [
    {"id": "ingest", "label": "1. Ingest & Scrapers", "order": 1, "color": "sky"},
    {"id": "merge", "label": "2. Merge & Identity", "order": 2, "color": "indigo"},
    {"id": "models", "label": "3. Projection Models", "order": 3, "color": "violet"},
    {"id": "valuation", "label": "4. Valuation & History", "order": 4, "color": "amber"},
    {"id": "database", "label": "5. Database & Quality Gate", "order": 5, "color": "emerald"},
    {"id": "deploy", "label": "6. Production Deploy", "order": 6, "color": "rose"},
]


TASKS: List[TaskSpec] = [
    # ── Stage 1: Ingest & Scrapers ─────────────────────────────────────────
    TaskSpec(
        id="scrape_rosters",
        label="MLB 40-Man & Active Rosters",
        stage="ingest",
        stage_order=1,
        description="Fetch 40-man, active, and IL rosters from MLB Stats API.",
        est_seconds=12,
        parallel_safe=True,
        outputs=["data/active_roster/current_rosters.csv"],
    ),
    TaskSpec(
        id="scrape_stats",
        label="MLB + Statcast + MiLB Stats",
        stage="ingest",
        stage_order=1,
        description="Scrape current-year MLB standard, Baseball Savant Statcast, and MiLB (AAA/AA/A+) stats.",
        est_seconds=45,
        parallel_safe=True,
        outputs=[
            "data/current_season/mlb_batting_data_2026_2026.csv",
            "data/current_season/mlb_pitching_data_2026_2026.csv",
            "data/current_season/mlb_fielding_data_2026_2026.csv",
        ],
    ),
    TaskSpec(
        id="scrape_milb_stats",
        label="MiLB Stats Only (API)",
        stage="ingest",
        stage_order=1,
        description="Fast MLB Stats API refresh of AAA, AA, A+, A, and CPX hitting & pitching stats for the selected season.",
        est_seconds=18,
        parallel_safe=True,
        category="full",
        outputs=[
            "data/MiLB/MiLB_Hitters.csv",
            "data/MiLB/MiLB_Pitchers.csv",
        ],
    ),
    TaskSpec(
        id="scrape_spotrac_incremental",
        label="Spotrac Incremental",
        stage="ingest",
        stage_order=1,
        description="Fast Spotrac refresh for players with MLB transactions in the last N days.",
        est_seconds=60,
        parallel_safe=True,
        outputs=["data/salary/mlb_salary_data.csv", "data/salary/spotrac_transactions.csv"],
    ),
    TaskSpec(
        id="scrape_spotrac_full",
        label="Spotrac Full 30-Team Salaries",
        stage="ingest",
        stage_order=1,
        description="Fast 30-team Spotrac /yearly salary matrix refresh (~75s, 30 requests; safely merges into mlb_salary_data.csv).",
        est_seconds=75,
        parallel_safe=False,
        category="full",
        outputs=["data/salary/mlb_salary_data.csv"],
    ),
    TaskSpec(
        id="scrape_spotrac_transactions",
        label="Spotrac Full Transactions",
        stage="ingest",
        stage_order=1,
        description="Full 1,194-player Spotrac transaction history scrape (~65 min; run rarely).",
        est_seconds=3600,
        parallel_safe=False,
        category="full",
        outputs=["data/salary/spotrac_transactions.csv"],
    ),
    TaskSpec(
        id="scrape_trades",
        label="MLB Trades & Trade JSON",
        stage="ingest",
        stage_order=1,
        description="Fetch recent MLB trades from Stats API and rebuild past trades JSON.",
        est_seconds=15,
        parallel_safe=True,
        outputs=["data/transactions/trades.csv", "data/transactions/trade_players.csv"],
    ),
    TaskSpec(
        id="scrape_player_bios",
        label="Player Bios & Awards",
        stage="ingest",
        stage_order=1,
        description="Refresh MLB Stats API player metadata, draft history, and awards.",
        est_seconds=20,
        parallel_safe=True,
        outputs=["data/player_info/player_bios.csv"],
    ),
    TaskSpec(
        id="scrape_injuries",
        label="MLB Stats API IL Stints",
        stage="ingest",
        stage_order=1,
        description="Fast MLB Stats API refresh of IL/DL placements, 60-day transfers, and body-part taxonomy for the selected season (upserted into mlb_api_il_stints.csv).",
        est_seconds=8,
        parallel_safe=True,
        requires_selenium=False,
        category="daily",
        outputs=["data/injury/mlb_api_il_stints.csv"],
    ),
    TaskSpec(
        id="scrape_prospects",
        label="MLB.com Prospects (Top-30 + Top-100)",
        stage="ingest",
        stage_order=1,
        description="Fast parallel HTTP scrape of all 30 team Top-30 lists + Top-100 (~5s, Selenium fallback), backs up master CSV, and upserts target year.",
        est_seconds=8,
        parallel_safe=True,
        requires_selenium=False,
        category="full",
        outputs=["data/prospect_data/prospects_with_top100.csv"],
    ),
    TaskSpec(
        id="scrape_cots",
        label="Cot's Historical Salaries",
        stage="ingest",
        stage_order=1,
        description="Scrape Cot's historical payrolls and rebuild per-year salary snapshots.",
        est_seconds=90,
        parallel_safe=False,
        category="utility",
    ),
    TaskSpec(
        id="download_headshots",
        label="MLB Headshots CDN",
        stage="ingest",
        stage_order=1,
        description="Download missing player headshots from MLB static CDN.",
        est_seconds=30,
        parallel_safe=True,
        category="utility",
    ),

    # ── Stage 2: Merge & Identity ──────────────────────────────────────────
    TaskSpec(
        id="build_universal_salary",
        label="Build Universal Salary",
        stage="merge",
        stage_order=2,
        description="Unify Spotrac & Cot's salary sources into universal_salary.csv.",
        dependencies=["scrape_spotrac_incremental", "scrape_spotrac_full"],
        est_seconds=8,
        outputs=["data/salary/universal_salary.csv"],
    ),
    TaskSpec(
        id="merge_current_season",
        label="Guarded Season Merge + Statcast",
        stage="merge",
        stage_order=2,
        description="Merge current-season stats with >10% shrinkage guardrails, rejoin Statcast, and update positions.",
        dependencies=["scrape_stats", "scrape_rosters"],
        est_seconds=45,
        outputs=[
            "data/historic_mlb/mlb_batting_with_statcast.csv",
            "data/historic_mlb/mlb_pitching_with_statcast.csv",
            "data/historic_mlb/mlb_fielding_with_statcast.csv",
        ],
    ),

    # ── Stage 3: Projection Models ─────────────────────────────────────────
    TaskSpec(
        id="predict_batters",
        label="Batter Projections (V3 Kalman + QR/HGBR)",
        stage="models",
        stage_order=3,
        description="Generate V3 injury-adjusted Causal Kalman + MiLB + Full-Grid QuantileRegressor/HGBR distributional batter projections.",
        dependencies=["merge_current_season", "scrape_injuries"],
        est_seconds=150,
        outputs=[
            "data/generated/pipeline/batter_predictions.csv",
            "data/generated/pipeline/batter_v3_distributions.csv",
        ],
    ),
    TaskSpec(
        id="predict_pitchers",
        label="Pitcher Projections (Kalman + MiLB)",
        stage="models",
        stage_order=3,
        description="Generate Causal Kalman + MiLB ensemble pitcher projections.",
        dependencies=["merge_current_season"],
        est_seconds=35,
        outputs=["data/generated/pipeline/pitcher_predictions.csv"],
    ),
    TaskSpec(
        id="predict_fielding",
        label="Fielding Projections (Marcel)",
        stage="models",
        stage_order=3,
        description="Generate fielding projections with smooth aging & corner-OF pooling.",
        dependencies=["merge_current_season"],
        est_seconds=20,
        outputs=["data/generated/pipeline/fielding_predictions.csv"],
    ),
    TaskSpec(
        id="predict_baserunning",
        label="Baserunning Projections (Marcel)",
        stage="models",
        stage_order=3,
        description="Generate Statcast baserunning projections.",
        dependencies=["merge_current_season"],
        est_seconds=10,
        outputs=["data/generated/pipeline/baserunning_predictions.csv"],
    ),

    # ── Stage 4: Valuation & History ───────────────────────────────────────
    TaskSpec(
        id="value_daily_ros",
        label="Daily ROS Valuation & Monte Carlo",
        stage="valuation",
        stage_order=4,
        description="Apply contract_overrides.yaml, compute WAR, surplus, Monte Carlo trade values & monthly snapshot.",
        dependencies=["predict_batters", "predict_pitchers", "predict_fielding", "predict_baserunning", "build_universal_salary"],
        est_seconds=110,
        touches_values=True,
        outputs=["data/generated/value_by_year/player_values_complete.csv"],
    ),
    TaskSpec(
        id="value_preseason",
        label="Preseason Value Determination",
        stage="valuation",
        stage_order=4,
        description="Run full preseason valuation baseline (non-ROS).",
        dependencies=["predict_batters", "predict_pitchers", "predict_fielding", "predict_baserunning"],
        est_seconds=110,
        touches_values=True,
        category="full",
    ),
    TaskSpec(
        id="value_historical_backfill",
        label="Historical Trade Value Backfill",
        stage="valuation",
        stage_order=4,
        description="Run historical_values.main (2014–2025 surplus snapshots) + rebuild trade_value_history.csv.",
        est_seconds=120,
        category="full",
        outputs=["data/generated/value_by_year/trade_value_history.csv"],
    ),
    TaskSpec(
        id="value_historical_timeline",
        label="Timeline Rollup Only",
        stage="valuation",
        stage_order=4,
        description="Fast rebuild of trade_value_history.csv from existing surplus files & monthly snapshots.",
        est_seconds=15,
        category="utility",
        outputs=["data/generated/value_by_year/trade_value_history.csv"],
    ),

    # ── Stage 5: Database & Quality Gate ───────────────────────────────────
    TaskSpec(
        id="reload_local_db",
        label="Reload Local SQLite DB",
        stage="database",
        stage_order=5,
        description="Ingest all generated CSVs, snapshots, fielding, MiLB & Statcast into baseballvalues.db.",
        dependencies=["value_daily_ros", "value_preseason", "value_historical_timeline"],
        est_seconds=24,
        touches_values=True,
        outputs=["web-app/backend/baseballvalues.db"],
    ),
    TaskSpec(
        id="quality_gate",
        label="Quality Gate + 9 Unit Tests",
        stage="database",
        stage_order=5,
        description="Run strict DB data-quality invariants + TestV2ValuationSuite (9 tests).",
        dependencies=["reload_local_db"],
        est_seconds=8,
    ),

    # ── Stage 6: Production Deploy ─────────────────────────────────────────
    TaskSpec(
        id="push_remote_db",
        label="Push DB to Production Server",
        stage="deploy",
        stage_order=6,
        description="Atomic .db.tmp copy + rename (or HTTPS chunked deploy) to production baseballvalues.db.",
        dependencies=["quality_gate"],
        est_seconds=12,
        category="deploy",
    ),
]

TASK_MAP: Dict[str, TaskSpec] = {t.id: t for t in TASKS}


PRESETS: List[Dict[str, Any]] = [
    {
        "id": "daily_full",
        "label": "Daily Full Refresh",
        "description": "Parallel scrape -> guarded merge -> refresh all 4 models -> ROS valuation -> DB -> quality gate.",
        "tasks": [
            "scrape_rosters",
            "scrape_stats",
            "scrape_injuries",
            "scrape_spotrac_incremental",
            "scrape_trades",
            "scrape_player_bios",
            "build_universal_salary",
            "merge_current_season",
            "predict_batters",
            "predict_pitchers",
            "predict_fielding",
            "predict_baserunning",
            "value_daily_ros",
            "reload_local_db",
            "quality_gate",
        ],
    },
    {
        "id": "apply_overrides",
        "label": "Apply Overrides & Reload",
        "description": "Re-run ROS valuation (with contract_overrides.yaml) -> reload DB -> quality gate.",
        "tasks": ["value_daily_ros", "reload_local_db", "quality_gate"],
    },
    {
        "id": "reproject_all",
        "label": "Re-Project All Models + Value",
        "description": "Re-run Batter, Pitcher, Fielding & Baserunning models -> ROS valuation -> DB -> quality gate.",
        "tasks": [
            "predict_batters",
            "predict_pitchers",
            "predict_fielding",
            "predict_baserunning",
            "value_daily_ros",
            "reload_local_db",
            "quality_gate",
        ],
    },
    {
        "id": "reproject_batters",
        "label": "Re-Project Batters (V3) + Value",
        "description": "Re-run V3 Batter Kalman + QR/HGBR distributional model -> ROS valuation -> DB -> quality gate.",
        "tasks": ["predict_batters", "value_daily_ros", "reload_local_db", "quality_gate"],
    },
    {
        "id": "reproject_pitchers",
        "label": "Re-Project Pitchers + Value",
        "description": "Re-run Pitcher Kalman+MiLB model -> ROS valuation -> DB -> quality gate.",
        "tasks": ["predict_pitchers", "value_daily_ros", "reload_local_db", "quality_gate"],
    },
    {
        "id": "prospect_milb_refresh",
        "label": "Prospect & MiLB Refresh",
        "description": "Refresh MiLB stats (API) + MLB.com Top-30/Top-100 prospects -> rebuild crosswalk -> valuation -> DB -> quality gate.",
        "tasks": [
            "scrape_milb_stats",
            "scrape_prospects",
            "build_crosswalk",
            "value_daily_ros",
            "reload_local_db",
            "quality_gate",
        ],
    },
    {
        "id": "historical_backfill",
        "label": "Historical Backfill (2014–2025)",
        "description": "Rebuild historical surplus snapshots + trade value timeline -> reload local DB -> quality gate.",
        "tasks": ["value_historical_backfill", "reload_local_db", "quality_gate"],
    },
    {
        "id": "quality_and_push",
        "label": "Verify & Push to Prod",
        "description": "Run strict quality gate + 9 unit tests, then push baseballvalues.db to production server.",
        "tasks": ["quality_gate", "push_remote_db"],
    },
]


def resolve_execution_order(task_ids: List[str]) -> List[TaskSpec]:
    """Order selected tasks by stage_order and declaration order, deduplicating."""
    selected = set(task_ids)
    unknown = [tid for tid in task_ids if tid not in TASK_MAP]
    if unknown:
        raise ValueError(f"Unknown task IDs: {unknown}")
    ordered = [t for t in TASKS if t.id in selected]
    ordered.sort(key=lambda t: (t.stage_order, TASKS.index(t)))
    return ordered


def build_task_command(task_id: str, params: Dict[str, Any]) -> tuple[List[str], Path, Dict[str, str]]:
    """Build `(argv, cwd, extra_env)` for executing a single TaskSpec."""
    cutoff_year = int(params.get("cutoff_year") or datetime.now().year)
    inc_days = int(params.get("incremental_days") or 3)
    force_merge = bool(params.get("force_merge", False))
    strict_gate = bool(params.get("strict_quality_gate", True))
    hist_start = int(params.get("hist_start_year") or 2014)
    hist_end = int(params.get("hist_end_year") or datetime.now().year)
    prospect_start = int(params.get("prospect_start_year") or params.get("prospect_year") or cutoff_year)
    prospect_end = int(params.get("prospect_end_year") or prospect_start)

    base_env: Dict[str, str] = {
        "PYTHONUNBUFFERED": "1",
        "PYTHONIOENCODING": "utf-8",
    }

    def _py_inline(code: str, cwd: Path = PROJECT_ROOT, env_extra: Optional[Dict[str, str]] = None):
        env = dict(base_env)
        if env_extra:
            env.update(env_extra)
        return [PYTHON, "-c", code], cwd, env

    if task_id == "scrape_rosters":
        return _py_inline(
            "import logging, sys; sys.path.insert(0, 'scrapers'); "
            "logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            "from mlb_roster_scraper import update_roster_data; df = update_roster_data(); "
            "print(f'Rosters updated: {len(df)} entries')"
        )

    if task_id == "scrape_stats":
        return _py_inline(
            f"import logging, sys; sys.path.insert(0, '.'); "
            f"logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            f"from scrapers.daily import ingest; "
            f"y = {cutoff_year}; "
            f"sc = ingest.scrape_statcast(y); std = ingest.scrape_standard_stats(y); milb = ingest.scrape_milb_stats(y); "
            f"print(f'Stats {cutoff_year}: {{len(std)}} MLB + {{len(sc)}} Statcast + {{len(milb)}} MiLB')"
        )

    if task_id == "scrape_milb_stats":
        return _py_inline(
            f"import logging, sys; sys.path.insert(0, '.'); "
            f"logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            f"from scrapers.daily import ingest; "
            f"res = ingest.scrape_milb_stats({cutoff_year}); "
            f"print(f'MiLB Stats {cutoff_year} updated:', {{k: str(v) for k, v in res.items()}}); "
            f"sys.exit(0 if res else 1)"
        )

    if task_id == "scrape_spotrac_incremental":
        return _py_inline(
            f"import logging, sys; sys.path.insert(0, 'scrapers/salary'); "
            f"logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            f"from incremental_scrape import run_incremental; "
            f"res = run_incremental(days={inc_days}, logger_=logging.getLogger('spotrac')); "
            f"print('Incremental Spotrac:', res); sys.exit(0 if all(res.values()) else 1)"
        )

    if task_id == "scrape_spotrac_full":
        return _py_inline(
            "import logging, sys; sys.path.insert(0, 'scrapers'); "
            "logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            "import daily_pipeline as dp; lg = logging.getLogger('spotrac'); "
            "ok = dp._run_salary_scrape(lg); "
            "sys.exit(0 if ok else 1)"
        )

    if task_id == "scrape_spotrac_transactions":
        return _py_inline(
            "import logging, sys; sys.path.insert(0, 'scrapers'); "
            "logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            "import daily_pipeline as dp; lg = logging.getLogger('spotrac'); "
            "ok = dp._run_transaction_scrape(lg); "
            "sys.exit(0 if ok else 1)"
        )

    if task_id == "scrape_trades":
        return _py_inline(
            "import logging, sys; sys.path.insert(0, 'scrapers'); "
            "logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            "import daily_pipeline as dp; ok = dp._run_trade_scrape(logging.getLogger('trades')); "
            "sys.exit(0 if ok else 1)"
        )

    if task_id == "scrape_player_bios":
        return _py_inline(
            "import logging, sys; sys.path.insert(0, 'scrapers'); "
            "logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            "import daily_pipeline as dp; ok = dp._run_player_info_scrape(logging.getLogger('bios')); "
            "sys.exit(0 if ok else 1)"
        )

    if task_id == "scrape_injuries":
        return (
            [PYTHON, str(SCRIPTS_DIR / "scrape_mlb_injuries.py"), "--year", str(cutoff_year)],
            PROJECT_ROOT,
            base_env,
        )

    if task_id == "scrape_prospects":
        return _py_inline(
            f"import logging, sys; sys.path.insert(0, 'scrapers'); "
            f"logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            f"import daily_pipeline as dp; ok = dp._run_prospect_scrape(logging.getLogger('prospects'), year={prospect_start}, end_year={prospect_end}); "
            f"sys.exit(0 if ok else 1)"
        )

    if task_id == "scrape_cots":
        return _py_inline(
            "import logging, sys; sys.path.insert(0, 'scrapers'); "
            "logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            "import daily_pipeline as dp; lg = logging.getLogger('cots'); "
            "ok = dp._run_cots_scrape(lg) and dp._run_salary_snapshots(lg); sys.exit(0 if ok else 1)"
        )

    if task_id == "download_headshots":
        return _py_inline(
            "import logging, sys; sys.path.insert(0, 'scrapers'); "
            "logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            "import daily_pipeline as dp; ok = dp._run_headshot_download(logging.getLogger('headshots')); "
            "sys.exit(0 if ok else 1)"
        )

    if task_id == "build_universal_salary":
        return _py_inline(
            "import logging, sys; sys.path.insert(0, 'scrapers'); "
            "logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            "import daily_pipeline as dp; ok = dp._run_universal_salary_build(logging.getLogger('salary')); "
            "sys.exit(0 if ok else 1)"
        )

    if task_id == "merge_current_season":
        return _py_inline(
            f"import logging, sys; sys.path.insert(0, '.'); "
            f"logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            f"from scrapers.daily.merge import merge_standard_stats, merge_statcast, rejoin_statcast; "
            f"from scrapers.daily.update_positions import export_position_snapshot; "
            f"std = merge_standard_stats({cutoff_year}, backup=True, force_overwrite={force_merge!r}); "
            f"sc = merge_statcast({cutoff_year}, backup=True); "
            f"ok = rejoin_statcast(); "
            f"snap = export_position_snapshot(); "
            f"print('Merge results:', std, sc, 'rejoin:', ok, 'pos:', snap); "
            f"sys.exit(0 if ok else 1)"
        )

    if task_id == "build_crosswalk":
        return _py_inline(
            "import logging, sys; sys.path.insert(0, 'scrapers'); "
            "logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s'); "
            "import daily_pipeline as dp; lg = logging.getLogger('crosswalk'); "
            "ok = dp._run_crosswalk_build(lg) and dp._run_crosswalk_enrich(lg); sys.exit(0 if ok else 1)"
        )

    if task_id in ("predict_batters", "predict_pitchers", "predict_fielding", "predict_baserunning"):
        model_map = {
            "predict_batters": "batter",
            "predict_pitchers": "pitcher",
            "predict_fielding": "fielding",
            "predict_baserunning": "baserunning",
        }
        return (
            [PYTHON, "-m", "engine.cli.predict", "--model-type", model_map[task_id], "--cutoff-year", str(cutoff_year)],
            PROJECT_ROOT,
            base_env,
        )

    if task_id == "value_daily_ros":
        return ([PYTHON, "-m", "engine.cli.run_daily_values"], PROJECT_ROOT, base_env)

    if task_id == "value_preseason":
        return ([PYTHON, "-m", "engine.cli.run_valuation"], PROJECT_ROOT, base_env)

    if task_id == "value_historical_backfill":
        hist_repredict = bool(params.get("hist_repredict", False))
        skip_flag = "" if hist_repredict else ", '--skip-predictions'"
        return _py_inline(
            f"import subprocess, sys\n"
            f"cmd = [sys.executable, '-m', 'engine.valuation.pipelines.trade_history', '--start', '{hist_start}', '--end', '{hist_end}'{skip_flag}]\n"
            f"print('Running:', ' '.join(cmd))\n"
            f"r = subprocess.run(cmd, cwd=r'{PROJECT_ROOT}')\n"
            f"if r.returncode != 0:\n"
            f"    sys.exit(r.returncode)\n"
            f"from engine.valuation.pipelines.history_timeline import generate_timeline\n"
            f"df = generate_timeline()\n"
            f"print(f'Timeline rebuilt: {{len(df):,}} rows ({hist_start}-{hist_end})')\n"
        )

    if task_id == "value_historical_timeline":
        return _py_inline(
            f"import logging\n"
            f"logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')\n"
            f"from engine.valuation.pipelines.history_timeline import generate_timeline\n"
            f"df = generate_timeline()\n"
            f"print(f'Timeline rebuilt: {{len(df):,}} rows ({hist_start}-{hist_end})')\n"
        )

    if task_id == "reload_local_db":
        return ([PYTHON, "-m", "app.services.data_loader"], BACKEND_DIR, base_env)

    if task_id == "quality_gate":
        strict_flag = ", '--strict'" if strict_gate else ""
        return _py_inline(
            f"import subprocess, sys\n"
            f"cmd1 = [sys.executable, '-m', 'engine.valuation.validate_data_quality'{strict_flag}]\n"
            f"r1 = subprocess.run(cmd1)\n"
            f"if r1.returncode != 0:\n"
            f"    sys.exit(r1.returncode)\n"
            f"r2 = subprocess.run([sys.executable, r'{PROJECT_ROOT / 'tests' / 'test_valuation.py'}'])\n"
            f"sys.exit(r2.returncode)\n"
        )

    if task_id == "push_remote_db":
        return ([PYTHON, str(SCRAPERS_DIR / "daily_pipeline.py"), "--push"], PROJECT_ROOT, base_env)

    raise ValueError(f"No command builder for task '{task_id}'")
