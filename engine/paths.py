"""Centralized filesystem paths for the BaseballValues repository.

Single source of truth for locating repository roots, data directories,
configuration files, and the local SQLite database without fragile
``Path(__file__).parents[N]`` depth assumptions.
"""

from __future__ import annotations

from pathlib import Path


def _find_project_root() -> Path:
    """Locate the repository root containing ``pyproject.toml``."""
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "pyproject.toml").exists():
            return parent
    # Fallback: engine/paths.py -> repo root is 2 levels up
    return here.parent.parent


PROJECT_ROOT: Path = _find_project_root()
ENGINE_DIR: Path = PROJECT_ROOT / "engine"
CONFIG_DIR: Path = PROJECT_ROOT / "config"
DATA_DIR: Path = PROJECT_ROOT / "data"
SCRIPTS_DIR: Path = PROJECT_ROOT / "scripts"
SCRAPERS_DIR: Path = PROJECT_ROOT / "scrapers"
OPS_STUDIO_DIR: Path = PROJECT_ROOT / "ops_studio"
WEB_APP_DIR: Path = PROJECT_ROOT / "web-app"
BACKEND_DIR: Path = WEB_APP_DIR / "backend"
FRONTEND_DIR: Path = WEB_APP_DIR / "frontend"

# Canonical SQLite database path
DB_PATH: Path = BACKEND_DIR / "baseballvalues.db"

# Canonical data subdirectories
HISTORIC_MLB_DIR: Path = DATA_DIR / "historic_mlb"
HISTORIC_MILB_DIR: Path = DATA_DIR / "historic_milb"
STATCAST_DIR: Path = DATA_DIR / "statcast"
SALARY_DIR: Path = DATA_DIR / "salary"
PROSPECT_DATA_DIR: Path = DATA_DIR / "prospect_data"
PLAYER_INFO_DIR: Path = DATA_DIR / "player_info"
INJURY_DIR: Path = DATA_DIR / "injury"
GENERATED_DIR: Path = DATA_DIR / "generated"
PIPELINE_DIR: Path = GENERATED_DIR / "pipeline"
VALUE_DETERMINATION_DIR: Path = GENERATED_DIR / "value_by_year"
DAILY_ROS_DIR: Path = ENGINE_DIR / "daily_ros"
DAILY_ROS_SNAPSHOTS_DIR: Path = DAILY_ROS_DIR / "snapshots"
ANALYSIS_DIR: Path = ENGINE_DIR / "analysis"

# Key canonical files
PLAYER_VALUES_COMPLETE_CSV: Path = VALUE_DETERMINATION_DIR / "player_values_complete.csv"
PROSPECT_VALUES_CSV: Path = VALUE_DETERMINATION_DIR / "prospect_values.csv"
MLB_SALARY_CSV: Path = SALARY_DIR / "mlb_salary_data.csv"
MLB_API_IL_STINTS_CSV: Path = INJURY_DIR / "mlb_api_il_stints_2015_2026.csv"
WS_CHAMPIONS_JSON: Path = HISTORIC_MLB_DIR / "ws_champions_2015_2026.json"
TRADE_PLAYER_BIOS_JSON: Path = PLAYER_INFO_DIR / "trade_player_bios.json"
