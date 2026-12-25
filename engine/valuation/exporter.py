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
        # Also include players already stamped team == 'FA' and years_control == 0 on CURRENT_YEAR
        # (e.g., Restricted List players like Emmanuel Clase / Luis Ortiz) so orphaned future
        # Team Option / Arb rows and annual_surplus values are cleanly zeroed/reset.
        if "years_control" in export_df.columns:
            zero_ctrl_fa = set(
                cur_rows.loc[
                    (cur_rows["team"].astype(str) == "FA")
                    & (pd.to_numeric(cur_rows["years_control"], errors="coerce").fillna(0) <= 0),
                    "mlbam_id",
                ]
            )
            all_fa_ids |= zero_ctrl_fa
        if all_fa_ids:
            fa_mask = (export_df["mlbam_id"].isin(all_fa_ids)) & (export_df["year"] >= _CUR_YR)
            fa_fut_mask = (export_df["mlbam_id"].isin(all_fa_ids)) & (export_df["year"] > _CUR_YR)
            export_df.loc[fa_mask, "team"] = "FA"
            if "years_control" in export_df.columns:
                export_df.loc[fa_mask, "years_control"] = 0
            if "control_through" in export_df.columns:
                export_df.loc[fa_mask, "control_through"] = np.nan
            export_df.loc[fa_fut_mask, "status"] = "Free Agent"
            for _scol in ("annual_surplus", "salary_cost", "raw_salary_cost"):
                if _scol in export_df.columns:
                    export_df.loc[fa_fut_mask, _scol] = np.nan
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

    # ── Backfill missing age / position / player_role for Spotrac-only players ──
    # Players who entered via Spotrac with no prediction rows can arrive with NaN age
    # and NaN position. Backfill from current_rosters.csv, mlb_salary_data.csv, and
    # prospect_values.csv so every active player has valid bio & role alignment.
    _active_cur = export_df["year"] >= _CUR_YR
    _needs_bio = _active_cur & (
        export_df["age"].isna()
        | export_df["position"].isna()
        | (export_df["position"].astype(str).str.strip().isin(["", "nan", "None"]))
    )
    if _needs_bio.any():
        from engine.paths import CURRENT_ROSTERS_CSV, MLB_SALARY_CSV, PROSPECT_VALUES_CSV

        _POS_NAME_MAP = {
            "Pitcher": "RP",
            "Catcher": "C",
            "First Base": "1B",
            "First Baseman": "1B",
            "Second Base": "2B",
            "Second Baseman": "2B",
            "Third Base": "3B",
            "Third Baseman": "3B",
            "Shortstop": "SS",
            "Outfielder": "OF",
            "Outfield": "OF",
            "Left Field": "LF",
            "Center Field": "CF",
            "Right Field": "RF",
            "Designated Hitter": "DH",
            "Two-Way Player": "SP/DH",
        }
        _roster_pos: dict[int, tuple[str, str]] = {}
        if CURRENT_ROSTERS_CSV.exists():
            try:
                _rdf = pd.read_csv(CURRENT_ROSTERS_CSV, low_memory=False)
                for _, _rr in _rdf.dropna(subset=["mlbam_id"]).iterrows():
                    _mid = int(float(_rr["mlbam_id"]))
                    _pname = str(_rr.get("position_name", "") or "").strip()
                    _ptype = str(_rr.get("position_type", "") or "").strip()
                    _pos_code = _POS_NAME_MAP.get(_pname) or _POS_NAME_MAP.get(_ptype)
                    if _pos_code:
                        _role = "RP" if _pos_code in ("SP", "RP") else ("SP" if _pos_code == "SP/DH" else "Batter")
                        _roster_pos[_mid] = (_pos_code, _role)
            except Exception as _exc:
                logger.warning("Could not load current_rosters.csv for bio backfill: %s", _exc)

        _prosp_bio: dict[int, tuple[Optional[float], Optional[str], Optional[str]]] = {}
        if PROSPECT_VALUES_CSV.exists():
            try:
                _pdf = pd.read_csv(PROSPECT_VALUES_CSV, low_memory=False)
                _pdf = _pdf.sort_values("year", ascending=False).drop_duplicates("mlbam_id")
                for _, _pr in _pdf.dropna(subset=["mlbam_id"]).iterrows():
                    _mid = int(float(_pr["mlbam_id"]))
                    _pa = float(_pr["age"]) if pd.notna(_pr.get("age")) else None
                    _ppos = str(_pr.get("position", "") or "").strip() or None
                    _prole = str(_pr.get("player_role", "") or "").strip() or None
                    _prosp_bio[_mid] = (_pa, _ppos, _prole)
            except Exception as _exc:
                logger.warning("Could not load prospect_values.csv for bio backfill: %s", _exc)

        _sal_age_by_name: dict[str, tuple[int, float]] = {}
        if MLB_SALARY_CSV.exists():
            try:
                _sdf = pd.read_csv(MLB_SALARY_CSV, usecols=["player_name", "year", "age"], low_memory=False)
                _sdf = _sdf.dropna(subset=["player_name", "year", "age"]).sort_values("year", ascending=False)
                for _, _sr in _sdf.drop_duplicates("player_name").iterrows():
                    _sal_age_by_name[str(_sr["player_name"]).strip().lower()] = (
                        int(float(_sr["year"])),
                        float(_sr["age"]),
                    )
            except Exception as _exc:
                logger.warning("Could not load mlb_salary_data.csv for age backfill: %s", _exc)

        _miss_ids = export_df.loc[_needs_bio, "mlbam_id"].unique()
        for _mid in _miss_ids:
            _pmask = export_df["mlbam_id"] == _mid
            # 1. Backfill Position & player_role from current_rosters / prospect_values
            _pos_missing = export_df.loc[_pmask, "position"].isna() | (
                export_df.loc[_pmask, "position"].astype(str).str.strip().isin(["", "nan", "None"])
            )
            if _pos_missing.any():
                _new_pos, _new_role = None, None
                if _mid in _roster_pos:
                    _new_pos, _new_role = _roster_pos[_mid]
                    if _new_pos == "RP" and _mid in _prosp_bio and _prosp_bio[_mid][2] == "SP":
                        _new_pos, _new_role = "SP", "SP"
                elif _mid in _prosp_bio and _prosp_bio[_mid][1]:
                    _new_pos = _prosp_bio[_mid][1]
                    _new_role = _prosp_bio[_mid][2] or ("RP" if _new_pos in ("SP", "RP", "RHP", "LHP", "P") else "Batter")
                if _new_pos:
                    export_df.loc[_pmask, "position"] = _new_pos
                    export_df.loc[_pmask, "player_role"] = _new_role

            # 2. Backfill Age from mlb_salary_data / prospect_values
            _age_missing = export_df.loc[_pmask, "age"].isna()
            if _age_missing.any():
                _pname_l = str(export_df.loc[_pmask, "player_name"].dropna().iloc[0]).strip().lower() if export_df.loc[_pmask, "player_name"].notna().any() else ""
                _base_yr, _base_age = None, None
                if _pname_l in _sal_age_by_name:
                    _base_yr, _base_age = _sal_age_by_name[_pname_l]
                elif _mid in _prosp_bio and _prosp_bio[_mid][0] is not None:
                    _base_yr, _base_age = _CUR_YR, float(int(_prosp_bio[_mid][0]))
                if _base_age is not None and _base_yr is not None:
                    export_df.loc[_pmask & export_df["age"].isna(), "age"] = (
                        _base_age + (export_df.loc[_pmask & export_df["age"].isna(), "year"] - _base_yr)
                    )

    # ── Enforce canonical display status = "Signed" on guaranteed contracts ──
    # Strictly post-Monte Carlo (zero valuation drift): mirrors monte_carlo.py's
    # internal _ST_SIGNED promotion so newly signed FAs (e.g. Skubal, Peralta, Sale)
    # and extended young stars (e.g. Witt, Merrill, McGonigle, PCA, Griffin) never
    # display misleading "Pre-Arb" / "Arb-*" badges in the UI.
    _PREARB_ARB = {"Pre-Arb", "Arb-1", "Arb-2", "Arb-3", "Arb-4", "Arb-1 (Super 2)"}
    if {"year", "status", "spotrac_salary"}.issubset(export_df.columns):
        _fut_sal = export_df[export_df["year"] > _CUR_YR]
        _guar_counts = (
            _fut_sal[_fut_sal["spotrac_salary"].fillna(0) > 0]
            .groupby("mlbam_id")["year"]
            .nunique()
            .to_dict()
        )
        # 1. Promote future Pre-Arb/Arb-* rows with explicit guaranteed Spotrac salary
        _fut_promote = (
            (export_df["year"] > _CUR_YR)
            & export_df["status"].isin(_PREARB_ARB)
            & (export_df["spotrac_salary"].fillna(0) > 0)
            & (
                export_df["mlbam_id"].map(lambda m: _guar_counts.get(m, 0) >= 2)
                | (export_df["spotrac_salary"].fillna(0) >= 3_000_000)
            )
        )
        if _fut_promote.any():
            export_df.loc[_fut_promote, "status"] = "Signed"

        # 2. Promote CURRENT_YEAR Pre-Arb/Arb-* rows whenever CURRENT_YEAR + 1 is Signed
        _next_signed_ids = set(
            export_df.loc[
                (export_df["year"] == _CUR_YR + 1) & (export_df["status"] == "Signed"),
                "mlbam_id",
            ]
        )
        if _next_signed_ids:
            _cur_promote = (
                (export_df["year"] == _CUR_YR)
                & export_df["status"].isin(_PREARB_ARB)
                & export_df["mlbam_id"].isin(_next_signed_ids)
            )
            if _cur_promote.any():
                export_df.loc[_cur_promote, "status"] = "Signed"

    # ── Enforce 0-years-control zero-value invariant ──
    # If a player has 0 playable years of control on CURRENT_YEAR, clear any residual
    # buyout-only salary/trade_value so 0y / 0.0 WAR never pairs with non-zero dollars.
    if {"year", "years_control", "trade_value"}.issubset(export_df.columns):
        _zero_ctrl = (
            (export_df["year"] >= _CUR_YR)
            & (export_df["years_control"].fillna(0) <= 0)
            & (
                (export_df["trade_value"].fillna(0).abs() > 0)
                | (export_df["control_salary_cost"].fillna(0).abs() > 0)
            )
        )
        if _zero_ctrl.any():
            for _zc in ("trade_value", "trade_value_p10", "trade_value_p50", "trade_value_p90"):
                if _zc in export_df.columns:
                    export_df.loc[_zero_ctrl, _zc] = np.nan
            for _sc in ("control_salary_cost", "control_production_value", "control_surplus"):
                if _sc in export_df.columns:
                    export_df.loc[_zero_ctrl, _sc] = 0.0

    # ── Zero-projection 40-man pre-debut prospects & pre-arb floor ──
    # Players who entered via Spotrac 40-man with 0 MLB history and 0 WAR projections:
    #   1. If they have an active CURRENT_YEAR row in prospect_values.csv, drop them
    #      from player_values_complete.csv so `prospects` owns their canonical FV value
    #      (no negative-TV shadowing or TeamHub double-counting).
    #   2. Otherwise, if Pre-Arb, floor non-guaranteed trade_value/quantiles at $0.0
    #      (clubs can option/DFA a pre-arb depth player for free).
    if {"year", "mlbam_id", "war", "trade_value"}.issubset(export_df.columns):
        _hist_mlb_ids = set(
            export_df.loc[
                (export_df["year"] < _CUR_YR) & (export_df["war"].notna()),
                "mlbam_id",
            ]
        )
        _fut_rows = export_df[export_df["year"] >= _CUR_YR]
        _has_proj_ids = set(
            _fut_rows.loc[_fut_rows["war"].notna() & (_fut_rows["war"].abs() > 1e-6), "mlbam_id"]
        )
        _zero_proj_ids = set(_fut_rows["mlbam_id"].unique()) - _has_proj_ids - _hist_mlb_ids
        if _zero_proj_ids:
            from engine.paths import PROSPECT_VALUES_CSV
            _cur_prospect_ids: set[int] = set()
            if PROSPECT_VALUES_CSV.exists():
                try:
                    _pv_df = pd.read_csv(PROSPECT_VALUES_CSV, usecols=["mlbam_id", "year"], low_memory=False)
                    _cur_prospect_ids = set(
                        _pv_df.loc[_pv_df["year"] == _CUR_YR, "mlbam_id"].dropna().astype(int)
                    )
                except Exception as _exc:
                    logger.warning("Could not load prospect_values.csv for zero-proj filter: %s", _exc)

            _drop_prosp_ids = _zero_proj_ids & _cur_prospect_ids
            if _drop_prosp_ids:
                export_df = export_df[~export_df["mlbam_id"].isin(_drop_prosp_ids)].copy()
                logger.info(
                    "Excluded %d zero-projection pre-debut 40-man prospects from players export (canonical FV owned by prospects table)",
                    len(_drop_prosp_ids),
                )

            _depth_ids = _zero_proj_ids - _drop_prosp_ids
            if _depth_ids:
                _depth_prearb = (
                    export_df["mlbam_id"].isin(_depth_ids)
                    & (export_df["year"] >= _CUR_YR)
                    & (export_df["status"].astype(str) == "Pre-Arb")
                )
                for _zc in ("trade_value", "trade_value_p10", "trade_value_p50", "trade_value_p90"):
                    if _zc in export_df.columns:
                        export_df.loc[_depth_prearb & (export_df[_zc] < 0), _zc] = 0.0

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
