"""
Data Health, Season Completeness Matrix & Backup Diff/Restore Service
=====================================================================
"""

from __future__ import annotations

import os
import sqlite3
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

import pandas as pd

from ..engine.registry import AUTO_TRAIN_DIR, DATA_DIR, PROJECT_ROOT

HISTORIC_DIR = DATA_DIR / "historic_mlb"
STATCAST_DIR = DATA_DIR / "statcast"
MILB_DIR = DATA_DIR / "MiLB"
DB_PATH = PROJECT_ROOT / "web-app" / "backend" / "longball_local.db"
REMOTE_DB = Path(r"\\Nielsthinkpad\lstmlb\web-app\backend\longball_local.db")

DATASET_CONFIGS: Dict[str, Dict[str, Any]] = {
    "mlb_batting": {
        "label": "MLB Batting (with Statcast)",
        "path": HISTORIC_DIR / "mlb_batting_data_1950_2025_with_statcast.csv",
        "base_path": HISTORIC_DIR / "mlb_batting_data_1950_2025.csv",
        "backup_dataset": "batting",
        "backup_glob": "mlb_batting_data_1950_2025.backup_*.csv",
        "season_col": "Season",
        "id_col": "mlbam_id",
        "vol_col": "PA",
        "min_rows": 700,
        "min_vol": 160000.0,
    },
    "mlb_pitching": {
        "label": "MLB Pitching (with Statcast)",
        "path": HISTORIC_DIR / "mlb_pitching_data_1950_2025_with_statcast.csv",
        "base_path": HISTORIC_DIR / "mlb_pitching_data_1950_2025.csv",
        "backup_dataset": "pitching",
        "backup_glob": "mlb_pitching_data_1950_2025.backup_*.csv",
        "season_col": "Season",
        "id_col": "mlbam_id",
        "vol_col": "IP",
        "min_rows": 700,
        "min_vol": 38000.0,
    },
    "mlb_fielding": {
        "label": "MLB Fielding (with Statcast)",
        "path": HISTORIC_DIR / "mlb_fielding_data_2000_2025_with_statcast.csv",
        "base_path": HISTORIC_DIR / "mlb_fielding_data_2000_2025.csv",
        "backup_dataset": "fielding",
        "backup_glob": "mlb_fielding_data_2000_2025.backup_*.csv",
        "season_col": "Season",
        "id_col": "mlbam_id",
        "vol_col": "Inn",
        "min_rows": 1800,
        "min_vol": 340000.0,
    },
    "sc_batter_expected": {
        "label": "Statcast Batter Expected",
        "path": STATCAST_DIR / "statcast_batter_expected_stats_2015_2025.csv",
        "season_col": "year",
        "id_col": "player_id",
        "vol_col": "pa",
        "min_rows": 400,
        "min_vol": 0.0,
    },
    "sc_pitcher_expected": {
        "label": "Statcast Pitcher Expected",
        "path": STATCAST_DIR / "statcast_pitcher_expected_stats_2015_2025.csv",
        "season_col": "year",
        "id_col": "player_id",
        "vol_col": "pa",
        "min_rows": 450,
        "min_vol": 0.0,
    },
    "sc_fielding_frv": {
        "label": "Statcast Fielding FRV",
        "path": STATCAST_DIR / "statcast_fielding_run_value_2015_2025.csv",
        "season_col": "year",
        "id_col": "player_id",
        "vol_col": None,
        "min_rows": 350,
        "min_vol": 0.0,
    },
    "milb_hitters": {
        "label": "MiLB Hitters",
        "path": MILB_DIR / "MiLB_Hitters.csv",
        "season_col": "Season",
        "id_col": "mlbam_id",
        "vol_col": "PA",
        "min_rows": 3500,
        "min_vol": 600000.0,
        "covid_cancelled": True,
    },
    "milb_pitchers": {
        "label": "MiLB Pitchers",
        "path": MILB_DIR / "MiLB_Pitchers.csv",
        "season_col": "Season",
        "id_col": "mlbam_id",
        "vol_col": "IP",
        "min_rows": 3500,
        "min_vol": 130000.0,
        "covid_cancelled": True,
    },
    "mlb_il_stints": {
        "label": "MLB Stats API IL Stints",
        "path": DATA_DIR / "injury" / "mlb_api_il_stints_2015_2026.csv",
        "season_col": "Season",
        "id_col": "mlbam_id",
        "vol_col": "il_days_total",
        "min_rows": 350,
        "min_vol": 0.0,
    },
    "mlb_prospects": {
        "label": "MLB.com Prospects (Top-30 + Top-100)",
        "path": DATA_DIR / "prospect_data" / "prospects_2014_2026_with_top100.csv",
        "base_path": DATA_DIR / "prospect_data" / "prospects_2014_2026_with_top100.csv",
        "backup_glob": "prospects_2014_2026_with_top100.backup_*.csv",
        "season_col": "year",
        "id_col": "name",
        "vol_col": None,
        "count_nonnull_col": "top_100",
        "count_nonnull_label": "Top-100",
        "min_rows": 850,
        "min_vol": 0.0,
    },
}


def _file_meta(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return {"exists": False, "size_mb": 0.0, "updated_at": None, "age_hours": None}
    st = path.stat()
    dt = datetime.fromtimestamp(st.st_mtime)
    age_h = (datetime.now() - dt).total_seconds() / 3600.0
    return {
        "exists": True,
        "size_mb": round(st.st_size / (1024 * 1024), 2),
        "updated_at": dt.strftime("%Y-%m-%d %H:%M"),
        "age_hours": round(age_h, 1),
    }


def get_mlb_calendar_context(now: Optional[datetime] = None) -> Dict[str, Any]:
    """Infer MLB season phase, target projection season, and cutoff year from the system clock.

    - Nov 1 – Dec 31 of year Y: Offseason -> Y is complete, projecting (Y+1) Preseason (cutoff=Y).
    - Jan 1 – Mar 26 of year Y: Offseason / Spring Training -> projecting Y Preseason (cutoff=Y-1).
    - Mar 27 – Oct 31 of year Y: In-Season -> projecting Y ROS + (Y+1)+ (cutoff=Y).
    """
    dt = now or datetime.now()
    y, m, d = dt.year, dt.month, dt.day

    if m >= 11:
        phase = "offseason"
        phase_label = f"Offseason · {dt.strftime('%b %Y')}"
        completed_season = y
        target_season = y + 1
        primary = {
            "id": "primary",
            "label": f"{target_season} Preseason ({target_season}–{target_season + 14})",
            "short_tag": f"{target_season}–{target_season + 14}",
            "cutoff_year": completed_season,
            "summary": f"Uses full {completed_season} actuals -> {target_season}–{target_season + 14} projections",
        }
        secondary = {
            "id": "secondary",
            "label": f"{y} Archive ({y}–{y + 14})",
            "short_tag": f"{y}–{y + 14}",
            "cutoff_year": y - 1,
            "summary": f"Uses stats through {y - 1} -> static {y} Opening Day archive",
        }
    elif m < 3 or (m == 3 and d < 27):
        phase = "spring_training" if m == 3 else "offseason"
        phase_label = f"{'Spring Training' if m == 3 else 'Offseason'} · {dt.strftime('%b %Y')}"
        completed_season = y - 1
        target_season = y
        primary = {
            "id": "primary",
            "label": f"{target_season} Preseason ({target_season}–{target_season + 14})",
            "short_tag": f"{target_season}–{target_season + 14}",
            "cutoff_year": completed_season,
            "summary": f"Uses full {completed_season} actuals -> {target_season}–{target_season + 14} projections",
        }
        secondary = {
            "id": "secondary",
            "label": f"{y - 1} Archive ({y - 1}–{y + 13})",
            "short_tag": f"{y - 1}–{y + 13}",
            "cutoff_year": y - 2,
            "summary": f"Uses stats through {y - 2} -> static {y - 1} archive",
        }
    else:
        phase = "in_season"
        phase_label = f"In-Season · {dt.strftime('%b %Y')}"
        completed_season = y - 1
        target_season = y
        primary = {
            "id": "primary",
            "label": f"{y} In-Season ROS ({y}–{y + 15})",
            "short_tag": f"{y}–{y + 15} ROS",
            "cutoff_year": y,
            "summary": f"Uses live {y} actuals -> {y} ROS & {y + 1}–{y + 15} projections",
        }
        secondary = {
            "id": "secondary",
            "label": f"{y} Preseason ({y}–{y + 14})",
            "short_tag": f"{y}–{y + 14} Pre",
            "cutoff_year": y - 1,
            "summary": f"Uses stats through {y - 1} -> static {y} Opening Day baseline",
        }

    return {
        "date": dt.strftime("%Y-%m-%d"),
        "phase": phase,
        "phase_label": phase_label,
        "completed_season": completed_season,
        "target_season": target_season,
        "default_cutoff_year": primary["cutoff_year"],
        "modes": [primary, secondary],
    }


def get_system_overview() -> Dict[str, Any]:
    """High-level status cards for the Data Ops Studio header & home."""
    db_info = _file_meta(DB_PATH)
    db_counts: Dict[str, int] = {}
    if DB_PATH.exists():
        try:
            con = sqlite3.connect(str(DB_PATH))
            for tbl in ("players", "historical_players", "prospects", "fielding_stats", "milb_hitting_stats", "milb_pitching_stats", "trade_value_history"):
                try:
                    db_counts[tbl] = int(con.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
                except Exception:
                    db_counts[tbl] = 0
            con.close()
        except Exception:
            pass

    key_files = {
        "rosters": _file_meta(DATA_DIR / "active_roster" / "current_rosters.csv"),
        "salary": _file_meta(DATA_DIR / "salary" / "mlb_salary_data.csv"),
        "il_stints": _file_meta(DATA_DIR / "injury" / "mlb_api_il_stints_2015_2026.csv"),
        "batter_preds": _file_meta(DATA_DIR / "generated" / "pipeline" / "batter_predictions.csv"),
        "batter_v3_dist": _file_meta(DATA_DIR / "generated" / "pipeline" / "batter_v3_distributions.csv"),
        "pitcher_preds": _file_meta(DATA_DIR / "generated" / "pipeline" / "pitcher_predictions.csv"),
        "fielding_preds": _file_meta(DATA_DIR / "generated" / "pipeline" / "fielding_predictions.csv"),
        "player_values": _file_meta(DATA_DIR / "generated" / "value_by_year" / "player_values_complete.csv"),
        "local_db": db_info,
    }

    # Quick non-blocking remote SMB check (check parent directory existence)
    remote_online = False
    remote_size_mb = None
    try:
        if REMOTE_DB.exists():
            remote_online = True
            remote_size_mb = round(REMOTE_DB.stat().st_size / (1024 * 1024), 2)
    except Exception:
        remote_online = False

    return {
        "current_year": datetime.now().year,
        "calendar": get_mlb_calendar_context(),
        "db_counts": db_counts,
        "files": key_files,
        "remote": {
            "path": str(REMOTE_DB),
            "online": remote_online,
            "size_mb": remote_size_mb,
        },
    }


def get_season_completeness_matrix(start_year: int = 2016, end_year: Optional[int] = None) -> Dict[str, Any]:
    """Build Season x Dataset completeness matrix with anomaly flags."""
    cal = get_mlb_calendar_context()
    cur_year = datetime.now().year
    is_in_season = cal["phase"] == "in_season"
    end_year = end_year or cur_year
    years = list(range(start_year, end_year + 1))

    rows_out: List[Dict[str, Any]] = []
    anomalies: List[Dict[str, Any]] = []

    for key, cfg in DATASET_CONFIGS.items():
        path: Path = cfg["path"]
        season_col: str = cfg["season_col"]
        id_col: str = cfg["id_col"]
        vol_col: Optional[str] = cfg["vol_col"]
        cells: Dict[str, Any] = {}

        if path.exists():
            cnt_col: Optional[str] = cfg.get("count_nonnull_col")
            usecols = [c for c in [season_col, id_col, vol_col, cnt_col] if c]
            try:
                hdr = pd.read_csv(path, nrows=0).columns.tolist()
                valid_cols = [c for c in usecols if c in hdr]
                df = pd.read_csv(path, usecols=valid_cols, low_memory=False)
                df[season_col] = pd.to_numeric(df[season_col], errors="coerce")
                for y in years:
                    sub = df[df[season_col] == y]
                    n_rows = int(len(sub))
                    n_uniq = int(sub[id_col].nunique()) if id_col in sub.columns else n_rows
                    if cnt_col and cnt_col in sub.columns:
                        vol = float(sub[cnt_col].notna().sum())
                        eff_vol_col = cfg.get("count_nonnull_label", cnt_col)
                    elif vol_col and vol_col in sub.columns:
                        vol = float(pd.to_numeric(sub[vol_col], errors="coerce").sum())
                        eff_vol_col = vol_col
                    else:
                        vol = None
                        eff_vol_col = vol_col

                    if y == 2020 and cfg.get("covid_cancelled"):
                        status = "na"
                    elif n_rows == 0:
                        status = "missing"
                    elif y == cur_year and is_in_season:
                        status = "in_season"
                    elif y == 2020:
                        status = "healthy" if n_rows >= cfg["min_rows"] * 0.6 else "anomaly"
                    else:
                        bad_rows = n_rows < cfg["min_rows"]
                        bad_vol = (vol is not None and cfg["min_vol"] > 0 and vol < cfg["min_vol"])
                        status = "anomaly" if (bad_rows or bad_vol) else "healthy"

                    if status in ("anomaly", "missing") and y >= 2018:
                        anomalies.append({
                            "dataset": key,
                            "label": cfg["label"],
                            "season": y,
                            "status": status,
                            "rows": n_rows,
                            "vol": round(vol, 1) if vol is not None else None,
                            "vol_col": vol_col,
                            "min_rows": cfg["min_rows"],
                            "min_vol": cfg["min_vol"],
                            "can_restore": bool(cfg.get("backup_dataset")),
                        })

                    cells[str(y)] = {
                        "rows": n_rows,
                        "uniq": n_uniq,
                        "vol": round(vol, 1) if vol is not None else None,
                        "vol_col": eff_vol_col,
                        "status": status,
                    }
            except Exception as exc:
                for y in years:
                    cells[str(y)] = {"rows": 0, "uniq": 0, "vol": None, "status": "error", "error": str(exc)}
        else:
            for y in years:
                cells[str(y)] = {"rows": 0, "uniq": 0, "vol": None, "status": "missing"}

        rows_out.append({
            "key": key,
            "label": cfg["label"],
            "vol_col": vol_col,
            "can_restore": bool(cfg.get("backup_dataset")),
            "backup_dataset": cfg.get("backup_dataset"),
            "meta": _file_meta(path),
            "cells": cells,
        })

    return {
        "years": years,
        "datasets": rows_out,
        "anomalies": anomalies,
    }


def list_backups_with_diff(dataset_key: str, season: int, limit: int = 12) -> Dict[str, Any]:
    """List timestamped backups for a historic dataset and diff a specific season."""
    cfg = DATASET_CONFIGS.get(dataset_key)
    if not cfg or not cfg.get("backup_glob"):
        return {"dataset": dataset_key, "season": season, "supported": False, "backups": []}

    base_path: Path = cfg["base_path"]
    season_col: str = cfg["season_col"]
    id_col: str = cfg["id_col"]
    vol_col: Optional[str] = cfg["vol_col"]
    backup_dir = HISTORIC_DIR / "backups"

    cur_cols = [c for c in [season_col, id_col, "Name", "Team", vol_col, "WAR"] if c]
    cur_hdr = pd.read_csv(base_path, nrows=0).columns.tolist()
    cur_df = pd.read_csv(base_path, usecols=[c for c in cur_cols if c in cur_hdr], low_memory=False)
    cur_season = cur_df[cur_df[season_col] == season]
    cur_ids = set(cur_season[id_col].dropna().astype(int))
    cur_vol = float(pd.to_numeric(cur_season[vol_col], errors="coerce").sum()) if (vol_col and vol_col in cur_season.columns) else 0.0

    # Team distribution in current season
    team_counts = (
        cur_season["Team"].value_counts().sort_values().to_dict()
        if "Team" in cur_season.columns
        else {}
    )

    # Scan backups (include oldest + newest so pre-corruption snapshots always show)
    all_backups = sorted(backup_dir.glob(cfg["backup_glob"]))
    if len(all_backups) > limit:
        head_n = max(3, limit // 3)
        tail_n = limit - head_n
        chosen = all_backups[:head_n] + all_backups[-tail_n:]
    else:
        chosen = all_backups

    backups_out: List[Dict[str, Any]] = []
    for bp in reversed(chosen):
        try:
            bhdr = pd.read_csv(bp, nrows=0).columns.tolist()
            bdf = pd.read_csv(bp, usecols=[c for c in cur_cols if c in bhdr], low_memory=False)
            bs = bdf[bdf[season_col] == season]
            b_ids = set(bs[id_col].dropna().astype(int))
            b_vol = float(pd.to_numeric(bs[vol_col], errors="coerce").sum()) if (vol_col and vol_col in bs.columns) else 0.0

            missing_in_cur = b_ids - cur_ids
            sample_missing: List[str] = []
            if missing_in_cur and "Name" in bs.columns:
                sub_m = bs[bs[id_col].isin(missing_in_cur)]
                if vol_col and vol_col in sub_m.columns:
                    sub_m = sub_m.sort_values(vol_col, ascending=False)
                sample_missing = [str(n) for n in sub_m["Name"].head(8).tolist()]

            st = bp.stat()
            backups_out.append({
                "filename": bp.name,
                "path": str(bp),
                "size_mb": round(st.st_size / (1024 * 1024), 2),
                "timestamp": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
                "rows": int(len(bs)),
                "row_delta": int(len(bs) - len(cur_season)),
                "vol": round(b_vol, 1),
                "vol_delta": round(b_vol - cur_vol, 1),
                "missing_players_count": len(missing_in_cur),
                "sample_missing_players": sample_missing,
            })
        except Exception:
            continue

    return {
        "dataset": dataset_key,
        "backup_dataset": cfg["backup_dataset"],
        "label": cfg["label"],
        "season": season,
        "supported": True,
        "current_rows": int(len(cur_season)),
        "current_vol": round(cur_vol, 1),
        "vol_col": vol_col,
        "team_counts": team_counts,
        "backups": backups_out,
    }


def run_quality_suite() -> Dict[str, Any]:
    """Execute validate_data_quality + test_v2_valuation.py and return structured results."""
    sys.path.insert(0, str(AUTO_TRAIN_DIR))
    from value_determination.validate_data_quality import validate_database

    errors, warnings = validate_database(DB_PATH)

    # Run the 9 unit tests via subprocess to keep memory clean
    env = os.environ.copy()
    env["PYTHONPATH"] = str(AUTO_TRAIN_DIR)
    proc = subprocess.run(
        [sys.executable, str(PROJECT_ROOT / "tests" / "test_v2_valuation.py"), "-v"],
        cwd=str(PROJECT_ROOT),
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    output = (proc.stdout or "") + "\n" + (proc.stderr or "")
    test_cases: List[Dict[str, Any]] = []
    for ln in output.splitlines():
        if " ... ok" in ln or " ... FAIL" in ln or " ... ERROR" in ln:
            parts = ln.split(" ... ")
            name = parts[0].strip()
            status = "pass" if "ok" in parts[-1] else "fail"
            test_cases.append({"name": name, "status": status})

    return {
        "passed": len(errors) == 0 and proc.returncode == 0,
        "gate_errors": errors,
        "gate_warnings": warnings,
        "unit_tests_passed": proc.returncode == 0,
        "unit_tests_count": len(test_cases),
        "unit_tests": test_cases,
        "raw_output": output[-3000:],
    }
