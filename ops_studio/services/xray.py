"""
6-Layer Player X-Ray Diagnostic Inspector
=========================================

Pulls a player's full lineage across every layer of LSTMLB on one screen:
  1. Identity & Crosswalk (mlbam_id, mlbam_id, roster, control window, trade value)
  2. Raw Historic CSVs (batting, pitching, fielding + missing-year gap detection)
  3. MiLB & Statcast Feeds (milb_hitting_stats, milb_pitching_stats, statcast_expected)
  4. Contract & Override Layer (raw Spotrac vs. contract_overrides.yaml)
  5. Raw Model Predictions (batter, pitcher, fielding CSVs)
  6. Final SQLite DB Valuation Rows (ROS 2026-2034)
"""

from __future__ import annotations

import math
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

import pandas as pd

from ..engine.registry import DATA_DIR, PROJECT_ROOT
from .overrides import get_overrides

DB_PATH = PROJECT_ROOT / "web-app" / "backend" / "longball_local.db"
HISTORIC_DIR = DATA_DIR / "historic_mlb"
PIPELINE_DIR = DATA_DIR / "generated" / "pipeline"
SALARY_FILE = DATA_DIR / "salary" / "mlb_salary_data.csv"


def _clean_records(df: pd.DataFrame) -> List[Dict[str, Any]]:
    if df is None or df.empty:
        return []
    out: List[Dict[str, Any]] = []
    for rec in df.to_dict(orient="records"):
        clean: Dict[str, Any] = {}
        for k, v in rec.items():
            if pd.isna(v):
                clean[k] = None
            elif isinstance(v, float):
                clean[k] = None if (math.isnan(v) or math.isinf(v)) else round(v, 3)
            else:
                clean[k] = v
        out.append(clean)
    return out


def search_players(query: str, limit: int = 15) -> List[Dict[str, Any]]:
    """Fast autocomplete search across SQLite players & prospects."""
    q = (query or "").strip()
    if not q or not DB_PATH.exists():
        return []
    con = sqlite3.connect(str(DB_PATH))
    try:
        cur_year = datetime.now().year
        df = pd.read_sql_query(
            """
            SELECT mlbam_id, mlbam_id, name, team, position, age, trade_value, years_control
            FROM players
            WHERE projection_type = 'ros' AND year = ? AND LOWER(name) LIKE LOWER(?)
            ORDER BY COALESCE(ABS(trade_value), 0) DESC
            LIMIT ?
            """,
            con,
            params=(cur_year, f"%{q}%", limit),
        )
        if len(df) < limit:
            # Also match historical-only or prospect-only players
            existing_ids = set(df["mlbam_id"].dropna().astype(int).tolist())
            df2 = pd.read_sql_query(
                """
                SELECT DISTINCT mlbam_id, mlbam_id, name, team, position, age, NULL AS trade_value, NULL AS years_control
                FROM players
                WHERE LOWER(name) LIKE LOWER(?)
                LIMIT ?
                """,
                con,
                params=(f"%{q}%", limit),
            )
            df2 = df2[~df2["mlbam_id"].isin(existing_ids)]
            df = pd.concat([df, df2], ignore_index=True).head(limit)
        return _clean_records(df)
    finally:
        con.close()


def _load_csv_for_player(path: Path, mlbam_id: Optional[int], cols: List[str], sort_col: str = "Season") -> List[Dict[str, Any]]:
    if not mlbam_id or not path.exists():
        return []
    try:
        hdr = pd.read_csv(path, nrows=0).columns.tolist()
        valid = [c for c in cols if c in hdr]
        if "mlbam_id" not in valid:
            return []
        df = pd.read_csv(path, usecols=valid, low_memory=False)
        sub = df[df["mlbam_id"] == mlbam_id]
        if sub.empty:
            return []
        if sort_col in sub.columns:
            sub = sub.sort_values(sort_col)
        return _clean_records(sub)
    except Exception:
        return []


def get_player_xray(mlbam_id: int) -> Dict[str, Any]:
    """Assemble the complete 6-layer X-Ray diagnostic payload for one player."""
    if not DB_PATH.exists():
        raise FileNotFoundError("Local SQLite DB not found")

    con = sqlite3.connect(str(DB_PATH))
    try:
        cur_year = datetime.now().year
        db_ros = pd.read_sql_query(
            """
            SELECT year, age, team, position, status, years_control, control_through, fa_year, probable_fa_year,
                   g_bat, wrc_plus, woba, hr, sb, bat, bsr, def_value, war_bat,
                   gs, ip, era, fip, k_pct_pit, bb_pct_pit, war_pit,
                   salary_cost, trade_value, mlbam_id, mlbam_id, name
            FROM players
            WHERE mlbam_id = ? AND projection_type = 'ros'
            ORDER BY year
            """,
            con,
            params=(mlbam_id,),
        )
        if db_ros.empty:
            raise KeyError(f"Player mlbam_id={mlbam_id} not found in local DB")

        row_cur = db_ros[db_ros["year"] == cur_year]
        head = row_cur.iloc[0] if not row_cur.empty else db_ros.iloc[0]
        mlbam_id = int(head["mlbam_id"]) if pd.notna(head["mlbam_id"]) else None
        name = str(head["name"])

        # Crosswalk
        cw = pd.read_sql_query(
            "SELECT * FROM player_id_crosswalk WHERE mlbam_id = ? LIMIT 3",
            con,
            params=(mlbam_id,),
        )

        # Layer 3: MiLB & Statcast from DB
        milb_hit = pd.DataFrame()
        milb_pit = pd.DataFrame()
        if mlbam_id is not None:
            milb_hit = pd.read_sql_query(
                """
                SELECT season, level, team, age, pa, avg, obp, slg, ops, iso, bb_pct, k_pct, woba, wrc_plus
                FROM milb_hitting_stats
                WHERE mlbam_id = ?
                ORDER BY season DESC, pa DESC
                LIMIT 12
                """,
                con,
                params=(str(mlbam_id),),
            )
            milb_pit = pd.read_sql_query(
                """
                SELECT season, level, team, age, ip, era, fip, xfip, whip, k_pct, bb_pct
                FROM milb_pitching_stats
                WHERE mlbam_id = ?
                ORDER BY season DESC, ip DESC
                LIMIT 12
                """,
                con,
                params=(str(mlbam_id),),
            )
        sc_exp = pd.read_sql_query(
            """
            SELECT year, xba, xslg, xwoba, xera
            FROM statcast_expected
            WHERE player_id = ?
            ORDER BY year DESC
            """,
            con,
            params=(mlbam_id,),
        )
    finally:
        con.close()

    # Layer 2: Raw Historic CSVs
    hist_bat = _load_csv_for_player(
        HISTORIC_DIR / "mlb_batting_data_1950_2025_with_statcast.csv",
        mlbam_id,
        ["mlbam_id", "Season", "Team", "Age", "G", "PA", "HR", "SB", "BB%", "K%", "wOBA", "wRC+", "WAR"],
    )
    hist_pit = _load_csv_for_player(
        HISTORIC_DIR / "mlb_pitching_data_1950_2025_with_statcast.csv",
        mlbam_id,
        ["mlbam_id", "Season", "Team", "Age", "G", "GS", "IP", "ERA", "FIP", "K%", "BB%", "WAR", "sc_ff_avg_speed"],
    )
    hist_fld = _load_csv_for_player(
        HISTORIC_DIR / "mlb_fielding_data_2000_2025_with_statcast.csv",
        mlbam_id,
        ["mlbam_id", "Season", "Team", "Pos", "G", "Inn", "OAA", "Def", "sc_total_runs", "sc_range_runs", "sc_arm_runs"],
    )

    # Layer 5: Raw Model Predictions
    pred_bat = _load_csv_for_player(
        PIPELINE_DIR / "batter_predictions.csv",
        mlbam_id,
        ["mlbam_id", "Year", "Age", "wOBA", "BB%", "K%", "AVG", "OBP", "SLG", "wRC+"],
        sort_col="Year",
    )
    pred_pit = _load_csv_for_player(
        PIPELINE_DIR / "pitcher_predictions.csv",
        mlbam_id,
        ["mlbam_id", "Year", "Age", "Role", "FIP", "ERA", "K%", "BB%", "SIERA"],
        sort_col="Year",
    )
    pred_fld = _load_csv_for_player(
        PIPELINE_DIR / "fielding_predictions.csv",
        mlbam_id,
        ["mlbam_id", "Year", "Age", "Pos", "sc_total_runs/150", "sc_range_runs/150", "sc_arm_runs/150"],
        sort_col="Year",
    )

    # Layer 4: Raw Spotrac + Overrides
    spotrac_rows: List[Dict[str, Any]] = []
    if SALARY_FILE.exists():
        try:
            sdf = pd.read_csv(SALARY_FILE, low_memory=False)
            name_col = "Player Name" if "Player Name" in sdf.columns else ("player_name" if "player_name" in sdf.columns else None)
            if name_col:
                sub = sdf[sdf[name_col].astype(str).str.strip().str.lower() == name.strip().lower()]
                keep = [c for c in ["Year", "Team", "Payroll", "Status", "Years_of_Service", "spotrac_id", "payroll_annual", "status"] if c in sub.columns]
                if not sub.empty:
                    if "Year" in sub.columns:
                        sub = sub.sort_values("Year")
                    spotrac_rows = _clean_records(sub[keep])
        except Exception:
            pass

    all_overrides = get_overrides().get("players", [])
    active_override = next(
        (o for o in all_overrides if str(o.get("name", "")).strip().lower() == name.strip().lower()),
        None,
    )

    # Automatic Missing Season Gap Detection
    gap_warnings: List[str] = []
    sc_years = {int(r["year"]) for r in _clean_records(sc_exp) if r.get("year") is not None}
    bat_years = {int(r["Season"]) for r in hist_bat if r.get("Season") is not None}
    pit_years = {int(r["Season"]) for r in hist_pit if r.get("Season") is not None}
    for y in sorted(sc_years):
        if y not in bat_years and y not in pit_years:
            gap_warnings.append(
                f"Season {y} exists in Statcast Expected Stats but is MISSING from historic MLB Batting & Pitching CSVs!"
            )

    return {
        "identity": {
            "mlbam_id": mlbam_id,
            "mlbam_id": mlbam_id,
            "name": name,
            "team": str(head["team"] or ""),
            "position": str(head["position"] or ""),
            "age": int(head["age"]) if pd.notna(head["age"]) else None,
            "status": str(head["status"] or ""),
            "years_control": int(head["years_control"]) if pd.notna(head["years_control"]) else None,
            "control_through": int(head["control_through"]) if pd.notna(head["control_through"]) else None,
            "trade_value": float(head["trade_value"]) if pd.notna(head["trade_value"]) else None,
            "crosswalk": _clean_records(cw),
        },
        "gap_warnings": gap_warnings,
        "historic": {
            "batting": hist_bat,
            "pitching": hist_pit,
            "fielding": hist_fld,
        },
        "feeds": {
            "milb_hitting": _clean_records(milb_hit),
            "milb_pitching": _clean_records(milb_pit),
            "statcast_expected": _clean_records(sc_exp),
        },
        "contracts": {
            "spotrac": spotrac_rows,
            "override": active_override,
        },
        "predictions": {
            "batting": pred_bat[:10],
            "pitching": pred_pit[:10],
            "fielding": pred_fld[:12],
        },
        "db_ros": _clean_records(db_ros),
    }
