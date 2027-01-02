"""
Empirical MiLB-to-MLB Pitching Projection Model (Ridge + Monotonic GBDT)
========================================================================

Strictly causal MiLB -> MLB pitching model trained on historical MiLB-to-MLB
transitions (`Season <= cutoff_year - 1` -> next 1-2 MLB seasons `<= cutoff_year`),
validated out-of-sample on 2023–2025 MLB outcomes (`n = 490`):

  - `K%`:   50/50 Ensemble of Age+Level+FV Ridge + Monotonic HistGradientBoostingRegressor
            (OOS r = 0.515, RMSE = 0.0384 vs. FV-only r = 0.034)
  - `BB%`:  50/50 Ensemble of Age+Level+FV Ridge + Monotonic HistGradientBoostingRegressor
            (OOS r = 0.383, RMSE = 0.0230 vs. FV-only r = 0.030)
  - `HR/9`: Empirical Level-Linear MLE (OOS winner: r = 0.286, RMSE = 0.4310)

Used by:
  1. `causal_kalman.py` — output-level Bayesian blend for low-sample
     MLB pitchers (< 200 career MLB IP), preventing un-updated Statcast columns
     from drowning out MiLB performance.
  2. `playing_time.py` — credits trailing-season upper-minors IP toward a young
     starter's healthy workload base.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Dict, Tuple

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import RidgeCV
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

logger = logging.getLogger(__name__)

_ROOT = Path(__file__).resolve().parents[2]
_MILB_PITCHERS_PATH = _ROOT / "data" / "MiLB" / "MiLB_Pitchers.csv"
_MILB_HITTERS_PATH = _ROOT / "data" / "MiLB" / "MiLB_Hitters.csv"
_MLB_PITCHING_PATH = _ROOT / "data" / "historic_mlb" / "mlb_pitching.csv"
_MLB_BATTING_PATH = _ROOT / "data" / "historic_mlb" / "mlb_batting.csv"
_PROSPECTS_PATH = _ROOT / "data" / "generated" / "MiLB" / "prospect_values.csv"

_LEVEL_MAP = {"A": 1.0, "A+": 2.0, "AA": 3.0, "AAA": 4.0}
_LEVEL_WEIGHT = {"A": 0.25, "A+": 0.45, "AA": 0.70, "AAA": 0.85}

# Empirical Level-Linear MLE for HR/9 (out-of-sample winner on HR/9)
_HR9_MLE_PARAMS: Dict[str, Tuple[float, float]] = {
    "AAA": (0.9789, 0.192),
    "AA":  (1.0253, 0.318),
    "A+":  (1.2631, 0.264),
    "A":   (1.2800, 0.200),
}

_RIDGE_COLS = [
    "w_lvl", "max_lvl", "age_vs_level", "log_ip",
    "d_K%", "d_BB%", "d_K-BB%", "d_HR/9", "d_FIP",
    "fv", "has_fv", "top100_score",
    "age_x_kbb", "lvl_x_kbb", "lvl_x_age", "ip_x_kbb",
]

_GBDT_COLS = [
    "w_lvl", "max_lvl", "age_vs_level", "log_ip",
    "d_K%", "d_BB%", "d_K-BB%", "d_HR/9", "d_FIP",
    "fv", "has_fv", "top100_score",
]

# Monotonic constraints: [w_lvl, max_lvl, age_vs_level, log_ip, d_K%, d_BB%, d_K-BB%, d_HR/9, d_FIP, fv, has_fv, top100_score]
_MONO_CST = {
    "y_K%":  [0, 0, -1, 0,  1,  0,  1,  0, -1,  1, 0,  1],
    "y_BB%": [0, 0,  0, 0,  0,  1, -1,  0,  1, -1, 0, -1],
}

_MAX_EQUIV_IP = 100.0

_feat_table_cache: pd.DataFrame | None = None
_mlb_outcomes_cache: pd.DataFrame | None = None
_model_cache: Dict[int, Dict[str, Tuple[Any, Any]]] = {}
_priors_cache: Dict[Tuple[int, int], Dict[int, Dict[str, Any]]] = {}


def _load_feature_table() -> pd.DataFrame:
    global _feat_table_cache
    if _feat_table_cache is not None:
        return _feat_table_cache
    if not _MILB_PITCHERS_PATH.exists():
        _feat_table_cache = pd.DataFrame()
        return _feat_table_cache

    milb = pd.read_csv(_MILB_PITCHERS_PATH, low_memory=False)
    milb["mlbam_id"] = pd.to_numeric(milb.get("mlbam_id"), errors="coerce")
    milb["Season"] = pd.to_numeric(milb.get("Season"), errors="coerce")
    milb["IP"] = pd.to_numeric(milb.get("IP"), errors="coerce").fillna(0.0)
    milb["Age"] = pd.to_numeric(milb.get("Age"), errors="coerce")
    for c in ("K%", "BB%", "K-BB%"):
        if c in milb.columns:
            v = milb[c].astype(str).str.rstrip("%").apply(pd.to_numeric, errors="coerce")
            milb[c] = np.where(v > 1.0, v / 100.0, v)
    for c in ("HR/9", "FIP"):
        if c in milb.columns:
            milb[c] = pd.to_numeric(milb[c], errors="coerce")

    milb = milb[
        milb["mlbam_id"].notna()
        & milb["Season"].notna()
        & milb["Level"].isin(list(_LEVEL_MAP.keys()))
        & (milb["IP"] >= 5.0)
    ].copy()
    if milb.empty:
        _feat_table_cache = pd.DataFrame()
        return _feat_table_cache

    milb["mlbam_id"] = milb["mlbam_id"].astype(int)
    milb["Season"] = milb["Season"].astype(int)
    milb["level_num"] = milb["Level"].map(_LEVEL_MAP)

    # IP-weighted level-season average age and rate baselines
    lvl_age = (
        milb.dropna(subset=["Age"])
        .groupby(["Season", "Level"])
        .apply(lambda g: np.average(g["Age"], weights=g["IP"]), include_groups=False)
        .rename("lvl_avg_age")
    )
    milb = milb.merge(lvl_age, on=["Season", "Level"], how="left")
    milb["age_vs_level"] = (milb["Age"] - milb["lvl_avg_age"]).clip(-4.5, 4.5)

    for stat in ("K%", "BB%", "K-BB%", "HR/9", "FIP"):
        if stat not in milb.columns:
            milb[stat] = np.nan
            milb[f"d_{stat}"] = 0.0
            continue
        s_avg = (
            milb.dropna(subset=[stat])
            .groupby(["Season", "Level"])
            .apply(lambda g: np.average(g[stat], weights=g["IP"]), include_groups=False)
            .rename(f"lvl_{stat}")
        )
        milb = milb.merge(s_avg, on=["Season", "Level"], how="left")
        milb[f"d_{stat}"] = milb[stat] - milb[f"lvl_{stat}"]

    # Prospect FV / Top-100 lookup
    pros_lookup: Dict[Tuple[int, int], Dict[str, Any]] = {}
    if _PROSPECTS_PATH.exists():
        pros = pd.read_csv(_PROSPECTS_PATH, usecols=["mlbam_id", "year", "fv", "top_100"], low_memory=False)
        pros["mlbam_id"] = pd.to_numeric(pros["mlbam_id"], errors="coerce")
        pros["year"] = pd.to_numeric(pros["year"], errors="coerce")
        pros = pros[pros["mlbam_id"].notna() & pros["year"].notna()].copy()
        pros["mlbam_id"] = pros["mlbam_id"].astype(int)
        pros["year"] = pros["year"].astype(int)
        pros_lookup = (
            pros.sort_values("fv", ascending=False)
            .drop_duplicates(["mlbam_id", "year"])
            .set_index(["mlbam_id", "year"])[["fv", "top_100"]]
            .to_dict("index")
        )

    recs = []
    for (pid, yr), g in milb.groupby(["mlbam_id", "Season"], sort=False):
        ip_arr = g["IP"].values
        lvl_w = g["Level"].map(_LEVEL_WEIGHT).values
        w = ip_arr * lvl_w
        tot_w = float(w.sum())
        if tot_w <= 0:
            continue

        tot_ip = float(ip_arr.sum())
        upper_ip = float(g.loc[g["Level"].isin(["AAA", "AA", "A+"]), "IP"].sum())
        max_lvl = float(g["level_num"].max())
        w_lvl = float(np.average(g["level_num"].values, weights=w))
        age_rel = float(np.clip(np.average(g["age_vs_level"].fillna(0.0).values, weights=w), -4.5, 4.5))

        def wavg(col: str, default: float = 0.0) -> float:
            vals = g[col].values
            m = np.isfinite(vals)
            return float(np.average(vals[m], weights=w[m])) if m.any() else default

        # Empirical HR/9 MLE weighted across levels
        hr9_num, hr9_den = 0.0, 0.0
        for _, row in g.iterrows():
            v_hr = row.get("HR/9")
            if pd.notna(v_hr) and np.isfinite(float(v_hr)):
                ic, sl = _HR9_MLE_PARAMS[str(row["Level"])]
                rw = float(row["IP"]) * _LEVEL_WEIGHT[str(row["Level"])]
                hr9_num += float(np.clip(ic + sl * float(v_hr), 0.70, 1.85)) * rw
                hr9_den += rw
        mle_hr9 = (hr9_num / hr9_den) if hr9_den > 0 else 1.20

        pinfo = pros_lookup.get((pid, yr + 1)) or pros_lookup.get((pid, yr)) or pros_lookup.get((pid, yr - 1))
        fv = float(pinfo["fv"]) if (pinfo and pd.notna(pinfo.get("fv"))) else 37.5
        has_fv = 1.0 if (pinfo and pd.notna(pinfo.get("fv"))) else 0.0
        t100 = float(pinfo["top_100"]) if (pinfo and pd.notna(pinfo.get("top_100"))) else 150.0
        top100_score = max(0.0, (101.0 - t100) / 100.0) if t100 <= 100 else 0.0

        d_k = wavg("d_K%", 0.0)
        d_bb = wavg("d_BB%", 0.0)
        d_kbb = d_k - d_bb
        d_hr9 = wavg("d_HR/9", 0.0)
        d_fip = wavg("d_FIP", 0.0)

        recs.append({
            "mlbam_id": pid,
            "Season": yr,
            "tot_ip": tot_ip,
            "upper_ip": upper_ip,
            "equiv_ip_szn": tot_w,
            "log_ip": float(np.log1p(tot_ip)),
            "max_lvl": max_lvl,
            "w_lvl": w_lvl,
            "age_vs_level": age_rel,
            "d_K%": d_k,
            "d_BB%": d_bb,
            "d_K-BB%": d_kbb,
            "d_HR/9": d_hr9,
            "d_FIP": d_fip,
            "mle_hr9": mle_hr9,
            "fv": fv,
            "has_fv": has_fv,
            "top100_score": top100_score,
            "age_x_kbb": -age_rel * d_kbb,
            "lvl_x_kbb": w_lvl * d_kbb,
            "lvl_x_age": -age_rel * w_lvl,
            "ip_x_kbb": float(np.log1p(tot_ip)) * d_kbb,
        })

    _feat_table_cache = pd.DataFrame(recs)
    return _feat_table_cache


def _load_mlb_outcomes() -> pd.DataFrame:
    global _mlb_outcomes_cache
    if _mlb_outcomes_cache is not None:
        return _mlb_outcomes_cache
    if not _MLB_PITCHING_PATH.exists():
        _mlb_outcomes_cache = pd.DataFrame()
        return _mlb_outcomes_cache
    mlb = pd.read_csv(
        _MLB_PITCHING_PATH,
        usecols=["mlbam_id", "Season", "IP", "K%", "BB%"],
        low_memory=False,
    )
    mlb = mlb[(mlb["Season"] >= 2016) & (mlb["IP"] > 0)].copy()
    mlb["mlbam_id"] = pd.to_numeric(mlb["mlbam_id"], errors="coerce")
    mlb = mlb[mlb["mlbam_id"].notna()].copy()
    mlb["mlbam_id"] = mlb["mlbam_id"].astype(int)
    _mlb_outcomes_cache = mlb
    return _mlb_outcomes_cache


def _get_trained_models(max_outcome_year: int) -> Dict[str, Tuple[Any, Any]]:
    """Train & cache strictly causal Ridge + Monotonic HGBR models (outcomes <= max_outcome_year)."""
    cap_yr = min(int(max_outcome_year), 2025)
    if cap_yr in _model_cache:
        return _model_cache[cap_yr]

    feat = _load_feature_table()
    mlb = _load_mlb_outcomes()
    if feat.empty or mlb.empty:
        return {}

    sub = feat[(feat["Season"] >= 2015) & (feat["Season"] <= cap_yr - 1) & (feat["tot_ip"] >= 25.0)].copy()
    mlb_by_id = {int(pid): g for pid, g in mlb[mlb["Season"] <= cap_yr].groupby("mlbam_id")}

    targets = []
    for _, r in sub.iterrows():
        pid = int(r["mlbam_id"])
        yr = int(r["Season"])
        g_mlb = mlb_by_id.get(pid)
        if g_mlb is None:
            continue
        hi_yr = min(yr + 2, cap_yr)
        fut = g_mlb[(g_mlb["Season"] >= yr + 1) & (g_mlb["Season"] <= hi_yr)]
        ip_sum = float(fut["IP"].sum())
        if ip_sum < 25.0:
            continue
        w = fut["IP"].values
        targets.append({
            "mlbam_id": pid,
            "Season": yr,
            "mlb_ip": ip_sum,
            "y_K%": float(np.average(fut["K%"], weights=w)),
            "y_BB%": float(np.average(fut["BB%"], weights=w)),
        })

    if len(targets) < 100:
        return {}

    train_df = sub.merge(pd.DataFrame(targets), on=["mlbam_id", "Season"])
    w_tr = np.sqrt(train_df["mlb_ip"].values)

    models: Dict[str, Tuple[Any, Any]] = {}
    for target in ("y_K%", "y_BB%"):
        y_tr = train_df[target].values
        m_ridge = Pipeline([
            ("sc", StandardScaler()),
            ("rg", RidgeCV(alphas=np.logspace(-1, 4, 25))),
        ])
        m_ridge.fit(train_df[_RIDGE_COLS], y_tr, rg__sample_weight=w_tr)

        m_gbdt = HistGradientBoostingRegressor(
            max_iter=150,
            learning_rate=0.04,
            max_depth=3,
            min_samples_leaf=30,
            l2_regularization=5.0,
            monotonic_cst=_MONO_CST[target],
            random_state=42,
        )
        m_gbdt.fit(train_df[_GBDT_COLS], y_tr, sample_weight=w_tr)
        models[target] = (m_ridge, m_gbdt)

    logger.info(
        "Trained causal MiLB->MLB pitching ensemble (outcomes <= %d, n=%d pairs)",
        cap_yr, len(train_df),
    )
    _model_cache[cap_yr] = models
    return models


def load_milb_pitcher_priors(
    cutoff_year: int,
    lookback_years: int = 2,
) -> Dict[int, Dict[str, Any]]:
    """
    Return `{mlbam_id: {"K%": float, "BB%": float, "HR/9": float, "equiv_ip": float,
    "recent_milb_ip": float}}` predicted by the Ridge + Monotonic GBDT ensemble
    for pitchers with MiLB innings in `[cutoff_year - lookback_years + 1, cutoff_year]`.
    """
    key = (int(cutoff_year), int(lookback_years))
    if key in _priors_cache:
        return _priors_cache[key]

    feat = _load_feature_table()
    if feat.empty:
        _priors_cache[key] = {}
        return {}

    lo_yr = int(cutoff_year) - int(lookback_years) + 1
    sub = feat[(feat["Season"] >= lo_yr) & (feat["Season"] <= int(cutoff_year))].copy()
    if sub.empty:
        _priors_cache[key] = {}
        return {}

    models = _get_trained_models(int(cutoff_year))
    if not models:
        _priors_cache[key] = {}
        return {}

    mr_k, mg_k = models["y_K%"]
    mr_bb, mg_bb = models["y_BB%"]
    sub["pred_K%"] = np.clip(0.5 * mr_k.predict(sub[_RIDGE_COLS]) + 0.5 * mg_k.predict(sub[_GBDT_COLS]), 0.13, 0.36)
    sub["pred_BB%"] = np.clip(0.5 * mr_bb.predict(sub[_RIDGE_COLS]) + 0.5 * mg_bb.predict(sub[_GBDT_COLS]), 0.04, 0.15)

    priors: Dict[int, Dict[str, Any]] = {}
    for mlbam_id, grp in sub.groupby("mlbam_id", sort=False):
        rec_w = np.where(grp["Season"].values == int(cutoff_year), 1.0, 0.45)
        w = grp["equiv_ip_szn"].values * rec_w
        tot_w = float(w.sum())
        if tot_w < 6.0:
            continue

        cutoff_rows = grp[grp["Season"] == int(cutoff_year)]
        recent_upper_ip = float(cutoff_rows["upper_ip"].sum()) if not cutoff_rows.empty else 0.0

        priors[int(mlbam_id)] = {
            "K%": float(np.average(grp["pred_K%"].values, weights=w)),
            "BB%": float(np.average(grp["pred_BB%"].values, weights=w)),
            "HR/9": float(np.average(grp["mle_hr9"].values, weights=w)),
            "equiv_ip": float(min(_MAX_EQUIV_IP, tot_w)),
            "recent_milb_ip": recent_upper_ip,
        }

    _priors_cache[key] = priors
    return priors


# ═══════════════════════════════════════════════════════════════════════════════
#  Empirical MiLB-to-MLB Batting Projection Model (Ridge + Monotonic GBDT)
#  Validated OOS (2023–2025, n=757):
#    - K%:   r = 0.687, RMSE = 0.0433 (vs. FV-only r = 0.025)
#    - BB%:  r = 0.493, RMSE = 0.0212 (vs. FV-only r = 0.003)
#    - ISO:  r = 0.497, RMSE = 0.0413 (vs. FV-only r = 0.223)
# ═══════════════════════════════════════════════════════════════════════════════

_BAT_RIDGE_COLS = [
    "w_lvl", "max_lvl", "age_vs_level", "log_pa",
    "d_BB%", "d_K%", "d_ISO", "d_wOBA", "d_BABIP",
    "hit_tool", "power_tool", "has_tools",
    "age_x_woba", "lvl_x_woba", "lvl_x_age", "pa_x_woba",
    "milb_wrc_c", "d_yoy_iso", "d_yoy_k", "d_yoy_wrc",
]

_BAT_GBDT_COLS = [
    "w_lvl", "max_lvl", "age_vs_level", "log_pa",
    "d_BB%", "d_K%", "d_ISO", "d_wOBA", "d_BABIP",
    "hit_tool", "power_tool", "has_tools",
    "milb_wrc_c",
]

# For y_ISO only, decay scouting power_tool toward 45 after 300–700+ cumulative AA/AAA PA
# so upper-level repeaters lean on actual MiLB ISO/wRC+ rather than stale draft pedigree.
_BAT_RIDGE_COLS_ISO = ["power_tool_iso" if c == "power_tool" else c for c in _BAT_RIDGE_COLS]
_BAT_GBDT_COLS_ISO = ["power_tool_iso" if c == "power_tool" else c for c in _BAT_GBDT_COLS]

_BAT_MONO_CST = {
    "y_BB%": [0, 0, -1, 0,  1,  0,  0,  0,  0,  1,  1, 0,  1],
    "y_K%":  [0, 0,  0, 0,  0,  1,  0,  0,  0, -1,  0, 0, -1],
    "y_ISO": [0, 0, -1, 0,  0,  0,  1,  1,  0,  0,  1, 0,  1],
}

_MAX_EQUIV_PA = 450.0

_bat_feat_cache: pd.DataFrame | None = None
_mlb_bat_outcomes_cache: pd.DataFrame | None = None
_bat_model_cache: Dict[int, Dict[str, Tuple[Any, Any]]] = {}
_bat_priors_cache: Dict[Tuple[int, int], Dict[int, Dict[str, Any]]] = {}


def _load_batter_feature_table() -> pd.DataFrame:
    global _bat_feat_cache
    if _bat_feat_cache is not None:
        return _bat_feat_cache
    if not _MILB_HITTERS_PATH.exists():
        _bat_feat_cache = pd.DataFrame()
        return _bat_feat_cache

    milb = pd.read_csv(_MILB_HITTERS_PATH, low_memory=False)
    milb["mlbam_id"] = pd.to_numeric(milb.get("mlbam_id"), errors="coerce")
    milb["Season"] = pd.to_numeric(milb.get("Season"), errors="coerce")
    milb["PA"] = pd.to_numeric(milb.get("PA"), errors="coerce").fillna(0.0)
    milb["Age"] = pd.to_numeric(milb.get("Age"), errors="coerce")
    for c in ("BB%", "K%"):
        if c in milb.columns:
            v = milb[c].astype(str).str.rstrip("%").apply(pd.to_numeric, errors="coerce")
            milb[c] = np.where(v > 1.0, v / 100.0, v)
    for c in ("ISO", "wOBA", "BABIP", "wRC+"):
        if c in milb.columns:
            milb[c] = pd.to_numeric(milb[c], errors="coerce")

    milb = milb[
        milb["mlbam_id"].notna()
        & milb["Season"].notna()
        & milb["Level"].isin(list(_LEVEL_MAP.keys()))
        & (milb["PA"] >= 20.0)
    ].copy()
    if milb.empty:
        _bat_feat_cache = pd.DataFrame()
        return _bat_feat_cache

    milb["mlbam_id"] = milb["mlbam_id"].astype(int)
    milb["Season"] = milb["Season"].astype(int)
    milb["level_num"] = milb["Level"].map(_LEVEL_MAP)

    lvl_age = (
        milb.dropna(subset=["Age"])
        .groupby(["Season", "Level"])
        .apply(lambda g: np.average(g["Age"], weights=g["PA"]), include_groups=False)
        .rename("lvl_avg_age")
    )
    milb = milb.merge(lvl_age, on=["Season", "Level"], how="left")
    milb["age_vs_level"] = (milb["Age"] - milb["lvl_avg_age"]).clip(-4.5, 4.5)

    for stat in ("BB%", "K%", "ISO", "wOBA", "BABIP"):
        if stat not in milb.columns:
            milb[stat] = np.nan
            milb[f"d_{stat}"] = 0.0
            continue
        s_avg = (
            milb.dropna(subset=[stat])
            .groupby(["Season", "Level"])
            .apply(lambda g: np.average(g[stat], weights=g["PA"]), include_groups=False)
            .rename(f"lvl_{stat}")
        )
        milb = milb.merge(s_avg, on=["Season", "Level"], how="left")
        milb[f"d_{stat}"] = milb[stat] - milb[f"lvl_{stat}"]

    pros_lookup: Dict[Tuple[int, int], Dict[str, Any]] = {}
    if _PROSPECTS_PATH.exists():
        pros_hdr = pd.read_csv(_PROSPECTS_PATH, nrows=0).columns.tolist()
        want_cols = [c for c in ["mlbam_id", "year", "fv", "position", "hit", "game_power", "raw_power"] if c in pros_hdr]
        pros = pd.read_csv(_PROSPECTS_PATH, usecols=want_cols, low_memory=False)
        pros["mlbam_id"] = pd.to_numeric(pros["mlbam_id"], errors="coerce")
        pros["year"] = pd.to_numeric(pros["year"], errors="coerce")
        pros = pros[pros["mlbam_id"].notna() & pros["year"].notna()].copy()
        pros["mlbam_id"] = pros["mlbam_id"].astype(int)
        pros["year"] = pros["year"].astype(int)
        keep_cols = [c for c in ["fv", "position", "hit", "game_power", "raw_power"] if c in pros.columns]
        pros_lookup = (
            pros.sort_values("fv", ascending=False)
            .drop_duplicates(["mlbam_id", "year"])
            .set_index(["mlbam_id", "year"])[keep_cols]
            .to_dict("index")
        )

    recs = []
    for (pid, yr), g in milb.groupby(["mlbam_id", "Season"], sort=False):
        pa_arr = g["PA"].values
        lvl_w = g["Level"].map(_LEVEL_WEIGHT).values
        w = pa_arr * lvl_w
        tot_w = float(w.sum())
        if tot_w <= 0:
            continue

        tot_pa = float(pa_arr.sum())
        upper_pa = float(g.loc[g["Level"].isin(["AAA", "AA", "A+"]), "PA"].sum())
        aa_aaa_pa = float(g.loc[g["Level"].isin(["AAA", "AA"]), "PA"].sum())
        max_lvl = float(g["level_num"].max())
        w_lvl = float(np.average(g["level_num"].values, weights=w))
        age_rel = float(np.clip(np.average(g["age_vs_level"].fillna(0.0).values, weights=w), -4.5, 4.5))

        def wavg(col: str, default: float = 0.0) -> float:
            vals = g[col].values
            m = np.isfinite(vals)
            return float(np.average(vals[m], weights=w[m])) if m.any() else default

        pinfo = pros_lookup.get((pid, yr + 1)) or pros_lookup.get((pid, yr)) or pros_lookup.get((pid, yr - 1))
        fv_raw = float(pinfo["fv"]) if (pinfo and pd.notna(pinfo.get("fv"))) else np.nan
        pos_str = str(pinfo.get("position", "") or "").upper() if pinfo else ""
        # Position-adjusted FV fallback when explicit hit/power tool grades are absent
        pos_def_pen = 3.5 if any(tok in pos_str for tok in ("SS", "CF", "C")) else (1.5 if any(tok in pos_str for tok in ("2B", "3B")) else 0.0)
        fv_bat_fallback = (fv_raw - pos_def_pen) if np.isfinite(fv_raw) else 40.0
        hit_raw = float(pinfo["hit"]) if (pinfo and pd.notna(pinfo.get("hit"))) else np.nan
        gpow_raw = float(pinfo["game_power"]) if (pinfo and pd.notna(pinfo.get("game_power"))) else np.nan
        rpow_raw = float(pinfo["raw_power"]) if (pinfo and pd.notna(pinfo.get("raw_power"))) else np.nan
        pow_raw = gpow_raw if np.isfinite(gpow_raw) else rpow_raw
        hit_tool = hit_raw if np.isfinite(hit_raw) else fv_bat_fallback
        power_tool = pow_raw if np.isfinite(pow_raw) else fv_bat_fallback
        has_tools = 1.0 if (np.isfinite(hit_raw) or np.isfinite(pow_raw) or np.isfinite(fv_raw)) else 0.0

        d_bb = wavg("d_BB%", 0.0)
        d_k = wavg("d_K%", 0.0)
        d_iso = wavg("d_ISO", 0.0)
        d_woba = wavg("d_wOBA", 0.0)
        d_babip = wavg("d_BABIP", 0.0)
        milb_wrc = wavg("wRC+", 100.0) if "wRC+" in g.columns else 100.0
        milb_wrc_c = float(np.clip(milb_wrc - 100.0, -60.0, 90.0))

        recs.append({
            "mlbam_id": pid,
            "Season": yr,
            "tot_pa": tot_pa,
            "upper_pa": upper_pa,
            "aa_aaa_pa": aa_aaa_pa,
            "equiv_pa_szn": tot_w,
            "log_pa": float(np.log1p(tot_pa)),
            "max_lvl": max_lvl,
            "w_lvl": w_lvl,
            "age_vs_level": age_rel,
            "d_BB%": d_bb,
            "d_K%": d_k,
            "d_ISO": d_iso,
            "d_wOBA": d_woba,
            "d_BABIP": d_babip,
            "milb_wrc": float(milb_wrc),
            "milb_wrc_c": milb_wrc_c,
            "hit_tool": hit_tool,
            "power_tool": power_tool,
            "has_tools": has_tools,
            "age_x_woba": -age_rel * d_woba,
            "lvl_x_woba": w_lvl * d_woba,
            "lvl_x_age": -age_rel * w_lvl,
            "pa_x_woba": float(np.log1p(tot_pa)) * d_woba,
        })

    feat_df = pd.DataFrame(recs)
    if not feat_df.empty:
        feat_df = feat_df.sort_values(["mlbam_id", "Season"]).reset_index(drop=True)
        prev_szn = feat_df.groupby("mlbam_id")["Season"].shift(1)
        prev_lvl = feat_df.groupby("mlbam_id")["max_lvl"].shift(1)
        is_consec = (feat_df["Season"] - prev_szn) == 1
        # Upper-level repeater: played AA/AAA (level_num >= 3) in consecutive seasons without advancing
        feat_df["is_upper_repeater"] = (
            is_consec & (feat_df["max_lvl"] >= 3.0) & (prev_lvl >= 3.0) & (feat_df["max_lvl"] <= prev_lvl)
        )
        feat_df["d_yoy_iso"] = np.where(is_consec, feat_df["d_ISO"] - feat_df.groupby("mlbam_id")["d_ISO"].shift(1), 0.0)
        feat_df["d_yoy_k"] = np.where(is_consec, feat_df["d_K%"] - feat_df.groupby("mlbam_id")["d_K%"].shift(1), 0.0)
        feat_df["d_yoy_wrc"] = np.where(is_consec, feat_df["milb_wrc"] - feat_df.groupby("mlbam_id")["milb_wrc"].shift(1), 0.0)
        for _dc in ("d_yoy_iso", "d_yoy_k", "d_yoy_wrc"):
            feat_df[_dc] = pd.to_numeric(feat_df[_dc], errors="coerce").fillna(0.0)
        feat_df["cum_aa_aaa_pa"] = feat_df.groupby("mlbam_id")["aa_aaa_pa"].cumsum()
        _fade_iso = np.clip((700.0 - feat_df["cum_aa_aaa_pa"]) / 400.0, 0.25, 1.0)
        feat_df["power_tool_iso"] = 45.0 + _fade_iso * (feat_df["power_tool"] - 45.0)
    _bat_feat_cache = feat_df
    return _bat_feat_cache


def _load_mlb_bat_outcomes() -> pd.DataFrame:
    global _mlb_bat_outcomes_cache
    if _mlb_bat_outcomes_cache is not None:
        return _mlb_bat_outcomes_cache
    if not _MLB_BATTING_PATH.exists():
        _mlb_bat_outcomes_cache = pd.DataFrame()
        return _mlb_bat_outcomes_cache
    mlb = pd.read_csv(
        _MLB_BATTING_PATH,
        usecols=["mlbam_id", "Season", "PA", "BB%", "K%", "ISO"],
        low_memory=False,
    )
    mlb = mlb[(mlb["Season"] >= 2016) & (mlb["PA"] > 0)].copy()
    mlb["mlbam_id"] = pd.to_numeric(mlb["mlbam_id"], errors="coerce")
    mlb = mlb[mlb["mlbam_id"].notna()].copy()
    mlb["mlbam_id"] = mlb["mlbam_id"].astype(int)
    _mlb_bat_outcomes_cache = mlb
    return _mlb_bat_outcomes_cache


def _get_trained_batter_models(max_outcome_year: int) -> Dict[str, Tuple[Any, Any]]:
    cap_yr = min(int(max_outcome_year), 2025)
    if cap_yr in _bat_model_cache:
        return _bat_model_cache[cap_yr]

    feat = _load_batter_feature_table()
    mlb = _load_mlb_bat_outcomes()
    if feat.empty or mlb.empty:
        return {}

    sub = feat[(feat["Season"] >= 2015) & (feat["Season"] <= cap_yr - 1) & (feat["tot_pa"] >= 80.0)].copy()
    mlb_by_id = {int(pid): g for pid, g in mlb[mlb["Season"] <= cap_yr].groupby("mlbam_id")}

    targets = []
    for _, r in sub.iterrows():
        pid = int(r["mlbam_id"])
        yr = int(r["Season"])
        g_m = mlb_by_id.get(pid)
        if g_m is None:
            continue
        hi_yr = min(yr + 2, cap_yr)
        fut = g_m[(g_m["Season"] >= yr + 1) & (g_m["Season"] <= hi_yr)]
        pa_sum = float(fut["PA"].sum())
        if pa_sum < 80.0:
            continue
        w = fut["PA"].values
        targets.append({
            "mlbam_id": pid,
            "Season": yr,
            "mlb_pa": pa_sum,
            "y_BB%": float(np.average(fut["BB%"], weights=w)),
            "y_K%": float(np.average(fut["K%"], weights=w)),
            "y_ISO": float(np.average(fut["ISO"], weights=w)),
        })

    if len(targets) < 100:
        return {}

    train_df = sub.merge(pd.DataFrame(targets), on=["mlbam_id", "Season"])
    w_tr = np.sqrt(train_df["mlb_pa"].values)

    models: Dict[str, Tuple[Any, Any]] = {}
    for target in ("y_BB%", "y_K%", "y_ISO"):
        r_cols = _BAT_RIDGE_COLS_ISO if target == "y_ISO" else _BAT_RIDGE_COLS
        g_cols = _BAT_GBDT_COLS_ISO if target == "y_ISO" else _BAT_GBDT_COLS
        y_tr = train_df[target].values
        m_ridge = Pipeline([
            ("sc", StandardScaler()),
            ("rg", RidgeCV(alphas=np.logspace(-1, 4, 25))),
        ])
        m_ridge.fit(train_df[r_cols], y_tr, rg__sample_weight=w_tr)

        m_gbdt = HistGradientBoostingRegressor(
            max_iter=150,
            learning_rate=0.04,
            max_depth=3,
            min_samples_leaf=30,
            l2_regularization=5.0,
            monotonic_cst=_BAT_MONO_CST[target],
            random_state=42,
        )
        m_gbdt.fit(train_df[g_cols], y_tr, sample_weight=w_tr)
        models[target] = (m_ridge, m_gbdt)

    logger.info(
        "Trained causal MiLB->MLB batting ensemble (outcomes <= %d, n=%d pairs)",
        cap_yr, len(train_df),
    )
    _bat_model_cache[cap_yr] = models
    return models


def load_milb_batter_priors(
    cutoff_year: int,
    lookback_years: int = 2,
) -> Dict[int, Dict[str, Any]]:
    """
    Return `{mlbam_id: {"BB%": float, "K%": float, "ISO": float, "equiv_pa": float,
    "recent_milb_pa": float}}` predicted by the Ridge + Monotonic GBDT ensemble
    for batters with MiLB PA in `[cutoff_year - lookback_years + 1, cutoff_year]`.
    """
    key = (int(cutoff_year), int(lookback_years))
    if key in _bat_priors_cache:
        return _bat_priors_cache[key]

    feat = _load_batter_feature_table()
    if feat.empty:
        _bat_priors_cache[key] = {}
        return {}

    lo_yr = int(cutoff_year) - int(lookback_years) + 1
    sub = feat[(feat["Season"] >= lo_yr) & (feat["Season"] <= int(cutoff_year))].copy()
    if sub.empty:
        _bat_priors_cache[key] = {}
        return {}

    models = _get_trained_batter_models(int(cutoff_year))
    if not models:
        _bat_priors_cache[key] = {}
        return {}

    mr_bb, mg_bb = models["y_BB%"]
    mr_k, mg_k = models["y_K%"]
    mr_iso, mg_iso = models["y_ISO"]
    sub["pred_BB%"] = np.clip(0.5 * mr_bb.predict(sub[_BAT_RIDGE_COLS]) + 0.5 * mg_bb.predict(sub[_BAT_GBDT_COLS]), 0.03, 0.19)
    sub["pred_K%"] = np.clip(0.5 * mr_k.predict(sub[_BAT_RIDGE_COLS]) + 0.5 * mg_k.predict(sub[_BAT_GBDT_COLS]), 0.07, 0.38)
    sub["pred_ISO"] = np.clip(0.5 * mr_iso.predict(sub[_BAT_RIDGE_COLS_ISO]) + 0.5 * mg_iso.predict(sub[_BAT_GBDT_COLS_ISO]), 0.06, 0.29)

    priors: Dict[int, Dict[str, Any]] = {}
    for mlbam_id, grp in sub.groupby("mlbam_id", sort=False):
        rec_w = np.where(grp["Season"].values == int(cutoff_year), 1.0, 0.45)
        w = grp["equiv_pa_szn"].values * rec_w
        tot_w = float(w.sum())
        if tot_w < 25.0:
            continue

        cutoff_rows = grp[grp["Season"] == int(cutoff_year)]
        recent_upper_pa = float(cutoff_rows["upper_pa"].sum()) if not cutoff_rows.empty else 0.0

        priors[int(mlbam_id)] = {
            "BB%": float(np.average(grp["pred_BB%"].values, weights=w)),
            "K%": float(np.average(grp["pred_K%"].values, weights=w)),
            "ISO": float(np.average(grp["pred_ISO"].values, weights=w)),
            "equiv_pa": float(min(_MAX_EQUIV_PA, tot_w)),
            "recent_milb_pa": recent_upper_pa,
        }

    _bat_priors_cache[key] = priors
    return priors


_upper_pa_lookup_cache: Dict[Tuple[int, int], float] | None = None
_milb_szn_summary_cache: Dict[Tuple[int, int], Dict[str, Any]] | None = None


def get_milb_upper_pa(mlbam_id: int, season: int) -> float:
    """Fast O(1) lookup of AAA/AA/A+ MiLB PA for `(mlbam_id, season)` without training models."""
    global _upper_pa_lookup_cache
    if _upper_pa_lookup_cache is None:
        feat = _load_batter_feature_table()
        if feat.empty:
            _upper_pa_lookup_cache = {}
        else:
            _upper_pa_lookup_cache = {
                (int(r["mlbam_id"]), int(r["Season"])): float(r["upper_pa"])
                for _, r in feat[["mlbam_id", "Season", "upper_pa"]].iterrows()
            }
    return _upper_pa_lookup_cache.get((int(mlbam_id), int(season)), 0.0)


def get_milb_season_summary(mlbam_id: int, season: int) -> Optional[Dict[str, Any]]:
    """Fast O(1) lookup of upper-level MiLB PA, league-adjusted wRC+, and YoY trajectory."""
    global _milb_szn_summary_cache
    if _milb_szn_summary_cache is None:
        feat = _load_batter_feature_table()
        if feat.empty:
            _milb_szn_summary_cache = {}
        else:
            cols = ["mlbam_id", "Season", "upper_pa", "milb_wrc", "d_yoy_iso", "d_yoy_wrc", "is_upper_repeater"]
            _milb_szn_summary_cache = {
                (int(r["mlbam_id"]), int(r["Season"])): {
                    "upper_pa": float(r["upper_pa"]),
                    "milb_wrc": float(r["milb_wrc"]),
                    "d_yoy_iso": float(r["d_yoy_iso"]),
                    "d_yoy_wrc": float(r["d_yoy_wrc"]),
                    "is_upper_repeater": bool(r["is_upper_repeater"]),
                }
                for _, r in feat[cols].iterrows()
            }
    return _milb_szn_summary_cache.get((int(mlbam_id), int(season)))


_upper_ip_lookup_cache: Dict[Tuple[int, int], float] | None = None


def get_milb_upper_ip(mlbam_id: int, season: int) -> float:
    """Fast O(1) lookup of AAA/AA/A+ MiLB IP for `(mlbam_id, season)` without training models."""
    global _upper_ip_lookup_cache
    if _upper_ip_lookup_cache is None:
        feat = _load_feature_table()
        if feat.empty:
            _upper_ip_lookup_cache = {}
        else:
            _upper_ip_lookup_cache = {
                (int(r["mlbam_id"]), int(r["Season"])): float(r["upper_ip"])
                for _, r in feat[["mlbam_id", "Season", "upper_ip"]].iterrows()
            }
    return _upper_ip_lookup_cache.get((int(mlbam_id), int(season)), 0.0)
