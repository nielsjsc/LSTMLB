"""Centralized filesystem paths for the BaseballValues repository.

Single source of truth for locating repository roots, data directories,
configuration files, rolling master CSV/JSON datasets, and the local
SQLite database without fragile ``Path(__file__).parents[N]`` depth assumptions.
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

# Rolling master MLB datasets (yearless evergreen filenames)
MLB_BATTING_CSV: Path = HISTORIC_MLB_DIR / "mlb_batting.csv"
MLB_BATTING_STATCAST_CSV: Path = HISTORIC_MLB_DIR / "mlb_batting_with_statcast.csv"
MLB_PITCHING_CSV: Path = HISTORIC_MLB_DIR / "mlb_pitching.csv"
MLB_PITCHING_STATCAST_CSV: Path = HISTORIC_MLB_DIR / "mlb_pitching_with_statcast.csv"
MLB_FIELDING_CSV: Path = HISTORIC_MLB_DIR / "mlb_fielding.csv"
MLB_FIELDING_STATCAST_CSV: Path = HISTORIC_MLB_DIR / "mlb_fielding_with_statcast.csv"
WS_CHAMPIONS_JSON: Path = HISTORIC_MLB_DIR / "ws_champions.json"

# Rolling master Statcast datasets (yearless evergreen filenames)
STATCAST_FILES: dict[str, Path] = {
    "batter_exitvelo": STATCAST_DIR / "statcast_batter_exitvelo_barrels.csv",
    "batter_expected": STATCAST_DIR / "statcast_batter_expected_stats.csv",
    "batter_bat_tracking": STATCAST_DIR / "statcast_batter_bat_tracking.csv",
    "batter_percentile": STATCAST_DIR / "statcast_batter_percentile_ranks.csv",
    "sprint_speed": STATCAST_DIR / "statcast_sprint_speed.csv",
    "baserunning": STATCAST_DIR / "statcast_baserunning_run_value.csv",
    "pitcher_exitvelo": STATCAST_DIR / "statcast_pitcher_exitvelo_barrels.csv",
    "pitcher_expected": STATCAST_DIR / "statcast_pitcher_expected_stats.csv",
    "pitcher_percentile": STATCAST_DIR / "statcast_pitcher_percentile_ranks.csv",
    "pitcher_arsenal_speed": STATCAST_DIR / "statcast_pitcher_arsenal_speed.csv",
    "pitcher_arsenal_spin": STATCAST_DIR / "statcast_pitcher_arsenal_spin.csv",
    "fielding_run_value": STATCAST_DIR / "statcast_fielding_run_value.csv",
}

# Rolling master Prospect, Injury, Salary & Generated datasets
PROSPECTS_CSV: Path = PROSPECT_DATA_DIR / "prospects_with_top100.csv"
MLB_IL_STINTS_CSV: Path = INJURY_DIR / "mlb_api_il_stints.csv"
MLB_API_IL_STINTS_CSV: Path = MLB_IL_STINTS_CSV  # Backwards-compatible alias
MLB_SALARY_CSV: Path = SALARY_DIR / "mlb_salary_data.csv"
CURRENT_ROSTERS_CSV: Path = DATA_DIR / "active_roster" / "current_rosters.csv"
PLAYER_VALUES_COMPLETE_CSV: Path = VALUE_DETERMINATION_DIR / "player_values_complete.csv"
PROSPECT_VALUES_CSV: Path = GENERATED_DIR / "MiLB" / "prospect_values.csv"
TRADE_PLAYER_BIOS_JSON: Path = PLAYER_INFO_DIR / "trade_player_bios.json"
