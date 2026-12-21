"""
Canonical Value Data Exporter
=============================

Exports player valuation timelines in a single, self-documenting `snake_case`
CSV schema shared identically across CSV outputs, SQLAlchemy models, FastAPI
responses, and TypeScript interfaces — eliminating mixed-case rename churn.
"""

from __future__ import annotations

from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd

from engine.projections.player_utils import normalize_team_code, normalize_team_display
from .config import logger

# Map internal upstream stat/metadata columns to canonical snake_case CSV columns
_EXPORT_RENAME_MAP = {
    "Name": "player_name",
    "Player_Name": "player_name",
    "Player Name": "player_name",
    "Team": "team",
    "Position": "position",
    "Status": "status",
    "Age": "age",
    "Year": "year",
    "Years_of_Service": "years_of_service",
    "Spotrac_Salary": "spotrac_salary",
    "WAR": "war",
    "FA_Year": "fa_year",
    "Probable_FA_Year": "probable_fa_year",
    "Earliest_FA_Year": "earliest_fa_year",
    # Hitting
    "G_bat": "g_bat",
    "PA": "pa",
    "BB%_bat": "bb_pct_bat",
    "K%_bat": "k_pct_bat",
    "BB_bat": "bb_bat",
    "K_bat": "k_bat",
    "AVG": "avg",
    "OBP": "obp",
    "SLG": "slg",
    "OPS": "ops",
    "wOBA": "woba",
    "wRC+": "wrc_plus",
    "Bat": "bat",
    "BsR": "bsr",
    "Def": "def_value",
    "WAR_batter": "war_bat",
    "HR": "hr",
    "2B": "doubles",
    "3B": "triples",
    "R": "r",
    "RBI": "rbi",
    "SB": "sb",
    "CS": "cs",
    "xBA": "xba",
    "xSLG": "xslg",
    "xwOBA": "xwoba",
    "sc_est_ba": "xba",
    "sc_est_slg": "xslg",
    "sc_est_woba": "xwoba",
    # Pitching
    "G_pit": "g_pit",
    "GS": "gs",
    "IP": "ip",
    "ERA": "era",
    "FIP": "fip",
    "SIERA": "siera",
    "K%_pit": "k_pct_pit",
    "BB%_pit": "bb_pct_pit",
    "HR/FB_pit": "hr_fb",
    "FB%_pit": "fb_pct",
    "GB%_pit": "gb_pct",
    "K/9": "k_9",
    "BB/9": "bb_9",
    "HR/9": "hr_9",
    "K_pit": "k_pit",
    "BB_pit": "bb_pit",
    "ER_pit": "er_pit",
    "WAR_pitcher": "war_pit",
}

CANONICAL_COLUMN_ORDER = [
    # Identity & Contract
    "mlbam_id", "player_name", "team", "position", "player_role",
    "year", "age", "status", "years_of_service", "spotrac_salary",
    # Control & FA Horizon
    "fa_year", "probable_fa_year", "earliest_fa_year", "years_control", "control_through",
    # Single-Season Production & Surplus (Effective PV matching Trade Value + Nominal Breakdown)
    "war", "war_p10", "war_p90", "proj_accuracy_prob",
    "production_value", "salary_cost", "annual_surplus",
    "raw_production_value", "raw_salary_cost",
    "tv_durability_adj", "tv_variance_opt_adj", "tv_discount_adj",
    "tv_risk_adj", "tv_prospect_adj", "control_alive_prob",
    # Monte Carlo Trade Valuation & Horizon Aggregates
    "trade_value", "trade_value_p10", "trade_value_p50", "trade_value_p90",
    "control_war", "avg_war",
    "control_production_value", "control_salary_cost", "avg_salary_cost", "control_surplus",
    "projected_15yr_war", "projected_15yr_value",
    "career_war", "career_production_value",
    "past_career_war", "past_career_value",
    # Hitting Stats
    "g_bat", "pa", "bb_pct_bat", "k_pct_bat", "bb_bat", "k_bat",
    "avg", "obp", "slg", "ops", "woba", "wrc_plus",
    "bat", "bsr", "def_value", "war_bat",
    "hr", "doubles", "triples", "r", "rbi", "sb", "cs",
    "xba", "xslg", "xwoba", "sc_ba", "sc_slg", "sc_woba",
    # Pitching Stats
    "g_pit", "gs", "ip", "era", "fip", "siera",
    "k_pct_pit", "bb_pct_pit", "hr_fb", "fb_pct", "gb_pct",
    "k_9", "bb_9", "hr_9", "k_pit", "bb_pit", "er_pit", "war_pit",
]


def _collapse_duplicate_columns(df: pd.DataFrame) -> pd.DataFrame:
    if not df.columns.duplicated().any():
        return df
    collapsed = pd.DataFrame(index=df.index)
    for col in df.columns:
        if col in collapsed.columns:
            continue
        cols = df.columns[df.columns == col]
        if len(cols) == 1:
            collapsed[col] = df[col]
        else:
            collapsed[col] = df.loc[:, cols].bfill(axis=1).iloc[:, 0]
    return collapsed


def export_value_data(
    df: pd.DataFrame,
    output_dir: Path,
    filename: Optional[str] = None,
) -> pd.DataFrame:
    """
    Format and export player valuation data to `output_dir / filename` using
    canonical `snake_case` columns.
    """
    output_dir.mkdir(parents=True, exist_ok=True)
    output_filename = filename or "player_values_complete.csv"

    export_df = df.copy().rename(columns=_EXPORT_RENAME_MAP)
    export_df = _collapse_duplicate_columns(export_df)

    # Ensure mlbam_id is a clean integer column
    export_df["mlbam_id"] = pd.to_numeric(export_df["mlbam_id"], errors="coerce")
    export_df = export_df.dropna(subset=["mlbam_id"]).copy()
    export_df["mlbam_id"] = export_df["mlbam_id"].astype(int)

    export_df["team"] = export_df["team"].map(normalize_team_display)

    # Strict Free-Agent & single-club invariants for current/future years:
    # 1. Any player whose (CURRENT_YEAR + 1) row has status == 'Free Agent' gets
    #    team = 'FA', years_control = 0, and NaN trade_value/quantiles on current+future rows.
    # 2. Any slash-separated multi-team string (e.g. 'LAA/TOR') on current+future rows
    #    resolves to the player's latest single club (next-year team or last slash segment).
    from .config import CURRENT_YEAR as _CUR_YR
    if {"year", "status", "team"}.issubset(export_df.columns):
        next_rows = export_df[export_df["year"] == _CUR_YR + 1]
        fa_next_ids = set(
            next_rows.loc[next_rows["status"].astype(str) == "Free Agent", "mlbam_id"]
        )
        # Also catch players whose current-year status is already Free Agent and have no next-year option
        cur_rows = export_df[export_df["year"] == _CUR_YR]
        fa_cur_ids = set(
            cur_rows.loc[cur_rows["status"].astype(str) == "Free Agent", "mlbam_id"]
        ) - set(
            next_rows.loc[next_rows["status"].astype(str) != "Free Agent", "mlbam_id"]
        )
        all_fa_ids = fa_next_ids | fa_cur_ids
        if all_fa_ids:
            fa_mask = (export_df["mlbam_id"].isin(all_fa_ids)) & (export_df["year"] >= _CUR_YR)
            export_df.loc[fa_mask, "team"] = "FA"
            if "years_control" in export_df.columns:
                export_df.loc[fa_mask, "years_control"] = 0
            for _tvc in ("trade_value", "trade_value_p10", "trade_value_p50", "trade_value_p90"):
                if _tvc in export_df.columns:
                    export_df.loc[fa_mask, _tvc] = np.nan

        # Resolve any slash-separated team strings on year >= CURRENT_YEAR to latest single club
        fut_slash = (export_df["year"] >= _CUR_YR) & (export_df["team"].astype(str).str.contains("/", na=False))
        if fut_slash.any():
            next_team_map = (
                next_rows[~next_rows["team"].astype(str).str.contains("/", na=False)]
                .set_index("mlbam_id")["team"]
                .to_dict()
            )
            def _single_club(row):
                t = str(row["team"])
                nxt = next_team_map.get(row["mlbam_id"])
                if nxt and nxt != "FA":
                    return nxt
                return normalize_team_display(t.split("/")[-1].strip())
            export_df.loc[fut_slash, "team"] = export_df.loc[fut_slash].apply(_single_club, axis=1)

    if "player_role" not in export_df.columns:
        export_df["player_role"] = export_df.get("position_group", "Batter")
    export_df["player_role"] = export_df["player_role"].replace(
        {"POS": "Batter", "batter": "Batter", "hitter": "Batter"}
    )

    for col in ("production_value", "salary_cost", "annual_surplus"):
        if col in export_df.columns:
            export_df[col] = pd.to_numeric(export_df[col], errors="coerce").round(2)
    if "war" in export_df.columns:
        export_df["war"] = pd.to_numeric(export_df["war"], errors="coerce").round(2)

    ordered_cols = [c for c in CANONICAL_COLUMN_ORDER if c in export_df.columns]
    export_df = export_df[ordered_cols].sort_values(
        ["year", "team", "war"],
        ascending=[True, True, False],
    )

    output_file = output_dir / output_filename
    export_df.to_csv(output_file, index=False, na_rep="", encoding="utf-8")
    logger.info(
        "Exported %d canonical player-year records (%d unique players, %d with mlbam_id) to %s",
        len(export_df),
        export_df["mlbam_id"].nunique(),
        int(export_df["mlbam_id"].notna().sum()),
        output_file,
    )
    return export_df
