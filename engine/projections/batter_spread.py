"""
V3 Continuous Distributional Batter Module (Model A — Park-Neutral wRC+)
========================================================================

Strictly causal residual quantile ensemble (50/50 QuantileRegressor(alpha=0.008)
+ HistGradientBoostingRegressor(max_depth=4, min_samples_leaf=22, l2=10.0))
predicting conditional 3-year and Year-1 park-neutral FanGraphs wRC+ quantiles
(q05, q10, q25, q50, q75, q90, q95) and coherent Inverse-CDF Mean over unified
MLB Kalman (nu=15, q^2=[0.06,0.12], phi=0.5 IL noise) + Statcast physical traits
+ permanent upper-MiLB + continuous scouting + availability-normalized usage +
Stage-1 MLB Stats API injury features.

Exports:
- `generate_batter_v3_distributions()` -> saves `batter_v3_distributions.csv`
- `load_batter_v3_distributions()` -> loads `{mlbam_id: q_vec}` for Monte Carlo
- `sample_v3_wrc_deviations()` -> PCHIP [0.05, 0.95] + monotone linear tail sampler
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Dict, Optional

import numpy as np
import pandas as pd
from scipy.interpolate import PchipInterpolator
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import QuantileRegressor
from sklearn.preprocessing import StandardScaler

from engine.projections.causal_kalman import (
    BATTER_GOOD_SIGN,
    _BATTER_FIT_CACHE,
    _build_aging_step_table,
    _center_by_season_env,
    _compute_season_env_means,
    _estimate_kalman_hyperparams,
    _load_batter_il_phi_map,
    _prepare_batter_df,
    causal_kalman_batter_projections,
)
from engine.projections.projection_engine import _load_aging_curves
from engine.projections.player_utils import load_recent_prospect_info
from engine.projections.stat_composition import LG_WOBA as V2_LG_WOBA

logger = logging.getLogger(__name__)

QUANTILES = [0.05, 0.10, 0.25, 0.50, 0.75, 0.90, 0.95]
QUANTILE_COLS = [f"wrc_q{int(q * 100):02d}" for q in QUANTILES]
KALMAN_COLS = ["K%", "BB%", "ISO", "BABIP", "HR/FB", "GB%", "LD%", "xwOBA", "wRC+"]
STATCAST_TRAITS = [
    "maxEV", "sc_ev50", "sc_ev95percent", "Barrel%", "HardHit%",
    "O-Swing%", "Z-Contact%", "Contact% (sc)", "SwStr%", "sc_sprint_speed",
]
QR_COLS = [
    "y_base_wrc_3yr", "y_base_war_3yr", "Age", "log_career_pa", "k_P_xwOBA",
    "has_scouting", "has_milb", "sc_fv", "sc_hit", "sc_power",
    "milb_d_wOBA", "milb_age_vs_lvl", "sc_Contact% (sc)", "career_woba_minus_xwoba_shrunk",
    "career_peak_xwoba", "career_peak_war", "pa_per_avail_g_2yr", "pa_per_mlb_g",
    "il_days_L0", "n_target_years",
]

_ROOT_DIR = Path(__file__).resolve().parents[2]
DEFAULT_V3_DIST_PATH = _ROOT_DIR / "data" / "generated" / "pipeline" / "batter_v3_distributions.csv"


def coherent_icdf_mean(q_mat: np.ndarray, quantiles=QUANTILES) -> np.ndarray:
    """
    Compute exact coherent E[Y] by integrating the monotone non-crossing quantile CDF:
    - PchipInterpolator(..., extrapolate=False) strictly inside [0.05, 0.95]
    - Monotone linear tail extension on [0.01, 0.05) and (0.95, 0.99] using boundary slopes.
    q_mat has shape (len(quantiles), N).
    """
    q_arr = np.asarray(quantiles, dtype=float)
    u_mid = np.linspace(0.05, 0.95, 91)
    u_lo = np.linspace(0.01, 0.05, 9)[:-1]
    u_hi = np.linspace(0.95, 0.99, 9)[1:]
    u_all = np.concatenate([u_lo, u_mid, u_hi])
    n_players = q_mat.shape[1]
    means = np.empty(n_players, dtype=float)
    for i in range(n_players):
        y_q = np.sort(q_mat[:, i])
        pchip = PchipInterpolator(q_arr, y_q, extrapolate=False)
        y_mid = pchip(u_mid)
        s_lo = max(0.0, (y_q[1] - y_q[0]) / (q_arr[1] - q_arr[0]))
        s_hi = max(0.0, (y_q[-1] - y_q[-2]) / (q_arr[-1] - q_arr[-2]))
        y_lo = y_q[0] - s_lo * (0.05 - u_lo)
        y_hi = y_q[-1] + s_hi * (u_hi - 0.95)
        y_all = np.concatenate([y_lo, y_mid, y_hi])
        means[i] = float(np.trapezoid(y_all, u_all) / (u_all[-1] - u_all[0]))
    return means


def sample_v3_wrc_deviations(q_mat: np.ndarray, u_draws: np.ndarray) -> np.ndarray:
    """
    Vectorized inverse-CDF sampler for V3 batter offensive talent shocks.

    Parameters
    ----------
    q_mat : np.ndarray, shape (N, 7)
        Monotone non-crossing wRC+ quantiles [q05, q10, q25, q50, q75, q90, q95] per batter.
    u_draws : np.ndarray, shape (N, M)
        Uniform(0.01, 0.99) draws per batter path.

    Returns
    -------
    delta_wrc : np.ndarray, shape (N, M)
        Zero-mean centered permanent wRC+ deviations (`sampled_wrc - mean(sampled_wrc)`).
    """
    q_arr = np.asarray(QUANTILES, dtype=float)
    n_players, n_sims = u_draws.shape
    out = np.empty((n_players, n_sims), dtype=float)
    u_clipped = np.clip(u_draws, 0.01, 0.99)
    for i in range(n_players):
        y_q = np.sort(np.asarray(q_mat[i], dtype=float))
        u_i = u_clipped[i]
        pchip = PchipInterpolator(q_arr, y_q, extrapolate=False)
        s_lo = max(0.0, (y_q[1] - y_q[0]) / (q_arr[1] - q_arr[0]))
        s_hi = max(0.0, (y_q[-1] - y_q[-2]) / (q_arr[-1] - q_arr[-2]))
        sampled = np.empty(n_sims, dtype=float)
        m_lo = u_i < 0.05
        m_hi = u_i > 0.95
        m_mid = (~m_lo) & (~m_hi)
        if m_mid.any():
            sampled[m_mid] = pchip(u_i[m_mid])
        if m_lo.any():
            sampled[m_lo] = y_q[0] - s_lo * (0.05 - u_i[m_lo])
        if m_hi.any():
            sampled[m_hi] = y_q[-1] + s_hi * (u_i[m_hi] - 0.95)
        out[i] = sampled - float(np.mean(sampled))
    return out


def load_batter_v3_distributions(path: Optional[Path] = None) -> Dict[int, np.ndarray]:
    """Load `batter_v3_distributions.csv` into `{mlbam_id: np.array([q05..q95])}`."""
    p = Path(path) if path is not None else DEFAULT_V3_DIST_PATH
    if not p.exists():
        return {}
    try:
        df = pd.read_csv(p)
        if "mlbam_id" not in df.columns or not all(c in df.columns for c in QUANTILE_COLS):
            return {}
        out: Dict[int, np.ndarray] = {}
        for _, r in df.iterrows():
            pid = r["mlbam_id"]
            if pd.isna(pid):
                continue
            vals = np.array([float(r[c]) for c in QUANTILE_COLS], dtype=float)
            if np.all(np.isfinite(vals)):
                out[int(pid)] = np.sort(vals)
        return out
    except Exception as exc:
        logger.warning("Could not load V3 batter distributions from %s (%s)", p, exc)
        return {}


def generate_batter_v3_distributions(
    raw_df: pd.DataFrame,
    player_names: pd.DataFrame,
    cutoff_year: int = 2026,
    output_path: Optional[Path] = None,
) -> pd.DataFrame:
    """
    Train strictly causal V3 Model A (Full-Grid 50/50 QR + HGBR) on all historical
    cutoffs `2015..cutoff_year-1` (targets strictly `<= cutoff_year`), predict live
    `cutoff_year` park-neutral wRC+ quantiles + coherent ICDF Mean, and save CSV.
    """
    df = raw_df.copy()
    df["Season"] = pd.to_numeric(df["Season"], errors="coerce")
    df["PA"] = pd.to_numeric(df["PA"], errors="coerce").fillna(0.0)
    df["G"] = pd.to_numeric(df.get("G", 0.0), errors="coerce").fillna(0.0)
    df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce")
    df = df.dropna(subset=["mlbam_id", "Season"]).copy()
    df["mlbam_id"] = df["mlbam_id"].astype(int)
    df["Season"] = df["Season"].astype(int)
    df = df[df["Season"] <= cutoff_year].copy()

    if player_names is not None and "mlbam_id" in player_names.columns and "Name" in player_names.columns:
        nm_map = (
            player_names.dropna(subset=["mlbam_id"])
            .drop_duplicates("mlbam_id", keep="last")
            .assign(mlbam_id=lambda d: pd.to_numeric(d["mlbam_id"], errors="coerce").astype(int))
            .set_index("mlbam_id")["Name"]
            .to_dict()
        )
    else:
        nm_map = df.drop_duplicates("mlbam_id", keep="last").set_index("mlbam_id")["Name"].to_dict()

    bat_dedup = df.sort_values("PA", ascending=False).drop_duplicates(["mlbam_id", "Season"]).copy()
    for c in ["WAR", "wOBA", "ISO", "xwOBA", "wRC+", "Age", "BsR", "Def", "Fld", "Pos", "Pull%", "FB%"] + STATCAST_TRAITS:
        if c in bat_dedup.columns:
            bat_dedup[c] = pd.to_numeric(bat_dedup[c], errors="coerce")
    bat_dedup["Pull_FB"] = bat_dedup.get("Pull%", np.nan) * bat_dedup.get("FB%", np.nan)
    pre2015_pa = bat_dedup[bat_dedup["Season"] < 2015].groupby("mlbam_id")["PA"].sum().to_dict()

    # Stage-1 IL records (strictly <= cutoff_year)
    from engine.paths import MLB_IL_STINTS_CSV as il_path
    il_map = {}
    if il_path.exists():
        il_df = pd.read_csv(il_path)
        il_df = il_df[pd.to_numeric(il_df["Season"], errors="coerce") <= cutoff_year]
        for _, r in il_df.iterrows():
            il_map[(int(r["mlbam_id"]), int(r["Season"]))] = {
                "il_days": int(r["il_days_total"]),
                "had_60": int(bool(r["had_60day_il"])),
                "hp_days": int(r["hitting_power_il_days"]),
                "lb_days": int(r["lower_body_il_days"]),
                "ret_mid": int(bool(r["returned_midseason"])),
            }
    il_phi_map = _load_batter_il_phi_map()

    # Permanent upper-MiLB history (strictly <= cutoff_year)
    milb_path = _ROOT_DIR / "data" / "MiLB" / "MiLB_Hitters.csv"
    milb_raw = pd.read_csv(milb_path, low_memory=False) if milb_path.exists() else pd.DataFrame()
    if not milb_raw.empty:
        milb_raw["mlbam_id"] = pd.to_numeric(milb_raw["mlbam_id"], errors="coerce")
        milb_raw["Season"] = pd.to_numeric(milb_raw["Season"], errors="coerce")
        milb_raw["PA"] = pd.to_numeric(milb_raw["PA"], errors="coerce").fillna(0.0)
        milb_raw["G"] = pd.to_numeric(milb_raw["G"], errors="coerce").fillna(0.0)
        for c in ["Age", "wOBA", "ISO", "BB%", "K%"]:
            milb_raw[c] = pd.to_numeric(milb_raw[c], errors="coerce")
        milb_raw = milb_raw.dropna(subset=["mlbam_id", "Season"]).copy()
        milb_raw["mlbam_id"] = milb_raw["mlbam_id"].astype(int)
        milb_raw["Season"] = milb_raw["Season"].astype(int)
        milb_raw = milb_raw[milb_raw["Season"] <= cutoff_year]
        lvl_map = {"A+": 1.0, "AA": 2.0, "AAA": 3.0}
        milb_up = milb_raw[milb_raw["Level"].isin(lvl_map.keys()) & (milb_raw["PA"] >= 20)].copy()
        milb_up["lvl_num"] = milb_up["Level"].map(lvl_map)
        milb_g_by_yr = milb_raw.groupby(["mlbam_id", "Season"])["G"].sum().to_dict()
        milb_up_pa_by_yr = milb_up.groupby(["mlbam_id", "Season"])["PA"].sum().to_dict()
    else:
        milb_up = pd.DataFrame(columns=["mlbam_id", "Season", "Level", "Age", "PA", "wOBA", "ISO", "BB%", "K%", "lvl_num"])
        milb_g_by_yr, milb_up_pa_by_yr = {}, {}

    act_lookup = {}
    for _, r in bat_dedup[bat_dedup["Season"] >= 2015].iterrows():
        act_lookup[(int(r["mlbam_id"]), int(r["Season"]))] = {
            "PA": float(r["PA"]),
            "wRC+": float(r["wRC+"]) if pd.notna(r.get("wRC+")) else np.nan,
        }

    bat_prep = _prepare_batter_df(df)
    bat_prep = bat_prep[bat_prep["Season"] >= 2015].copy()
    wrc_map = bat_dedup.set_index(["mlbam_id", "Season"])["wRC+"].to_dict()
    bat_prep["wRC+"] = [wrc_map.get((int(p), int(s)), np.nan) for p, s in zip(bat_prep["mlbam_id"], bat_prep["Season"])]
    bat_env = _compute_season_env_means(bat_prep, KALMAN_COLS, "PA")
    centered_all = _center_by_season_env(bat_prep, KALMAN_COLS, bat_env)

    curves = _load_aging_curves()
    batting_curves = curves.get("batting", {})
    age_table_base = _build_aging_step_table(KALMAN_COLS[:-1], batting_curves, BATTER_GOOD_SIGN)
    woba_age_tbl = _build_aging_step_table(["wOBA"], batting_curves, BATTER_GOOD_SIGN)
    age_table = {
        ag: np.append(vec, float(woba_age_tbl.get(ag, np.array([0.0]))[0]) / 1.232 / 0.118 * 100.0)
        for ag, vec in age_table_base.items()
    }
    zero_age = np.zeros(len(KALMAN_COLS), dtype=float)

    cutoffs_all = [y for y in range(2015, cutoff_year + 1) if y != 2020]
    v2_wrc_map, v2_wrc_y1_map = {}, {}
    for C in cutoffs_all:
        if C < 2016:
            v2_wrc_map[C], v2_wrc_y1_map[C] = {}, {}
            continue
        _BATTER_FIT_CACHE.clear()
        v2p = causal_kalman_batter_projections(df, player_names=player_names, cutoff_year=C, future_years=4)
        if v2p is not None and not v2p.empty:
            v2p["mlbam_id"] = pd.to_numeric(v2p["mlbam_id"], errors="coerce").astype(int)
            v2p["Year"] = pd.to_numeric(v2p["Year"], errors="coerce").astype(int)
            v2p["wrc_imp"] = 100.0 + ((v2p["wOBA"] - float(V2_LG_WOBA)) / 1.232 / 0.118) * 100.0
            target_yrs = [y for y in range(C + 1, C + 5) if y != 2020][:3]
            v2_wrc_map[C] = v2p[v2p["Year"].isin(target_yrs)].groupby("mlbam_id")["wrc_imp"].mean().to_dict()
            v2_wrc_y1_map[C] = v2p[v2p["Year"] == C + 1].groupby("mlbam_id")["wrc_imp"].mean().to_dict()
        else:
            v2_wrc_map[C], v2_wrc_y1_map[C] = {}, {}

    def avail_pa_per_game(pid: int, yr: int, pa_yr: float) -> float:
        season_g = 60.0 if yr == 2020 else 162.0
        season_days = 66.0 if yr == 2020 else 183.0
        il_r = il_map.get((pid, yr))
        il_d = float(il_r["il_days"]) if il_r else 0.0
        milb_g = float(milb_g_by_yr.get((pid, yr), 0.0))
        if il_d >= 15.0 and milb_g < 15.0:
            milb_g = 0.0
        avail_g = max(20.0, season_g - il_d * (season_g / season_days) - milb_g)
        return float(np.clip(pa_yr / avail_g, 0.0, 4.7))

    def build_cutoff_features(C: int) -> pd.DataFrame:
        hyp = _estimate_kalman_hyperparams(
            centered_all, KALMAN_COLS, "PA",
            min_season=2015 if C <= 2015 else 2016,
            max_season=max(2016, min(C, cutoff_year - 1)),
            min_vol=80.0,
        )
        tau2 = np.array([hyp[c]["tau2"] for c in KALMAN_COLS])
        q2 = np.array([hyp[c]["q2"] for c in KALMAN_COLS])
        sig2 = np.array([hyp[c]["n0"] * hyp[c]["tau2"] for c in KALMAN_COLS])
        svar = np.array([hyp[c].get("season_var", 0.0) for c in KALMAN_COLS])

        m_c = milb_up[milb_up["Season"] <= C].copy()
        milb_agg = {}
        if not m_c.empty:
            lvl_env = m_c.groupby(["Season", "Level"]).agg(
                lg_wOBA=("wOBA", "mean"), lg_ISO=("ISO", "mean"),
                lg_BB=("BB%", "mean"), lg_K=("K%", "mean"), lg_Age=("Age", "mean")
            ).reset_index()
            m_c = m_c.merge(lvl_env, on=["Season", "Level"], how="left")
            m_c["d_wOBA"] = m_c["wOBA"] - m_c["lg_wOBA"]
            m_c["d_ISO"] = m_c["ISO"] - m_c["lg_ISO"]
            m_c["d_BB"] = m_c["BB%"] - m_c["lg_BB"]
            m_c["d_K"] = m_c["K%"] - m_c["lg_K"]
            m_c["age_vs_lvl"] = m_c["Age"] - m_c["lg_Age"]
            for pid, g in m_c.groupby("mlbam_id", sort=False):
                w = g["PA"].to_numpy(dtype=float)
                tot = float(w.sum())
                if tot <= 0:
                    continue
                milb_agg[int(pid)] = {
                    "milb_upper_pa": tot,
                    "milb_max_lvl": float(g["lvl_num"].max()),
                    "milb_d_wOBA": float(np.average(g["d_wOBA"].fillna(0.0), weights=w)),
                    "milb_d_ISO": float(np.average(g["d_ISO"].fillna(0.0), weights=w)),
                    "milb_d_BB": float(np.average(g["d_BB"].fillna(0.0), weights=w)),
                    "milb_d_K": float(np.average(g["d_K"].fillna(0.0), weights=w)),
                    "milb_age_vs_lvl": float(np.average(g["age_vs_lvl"].fillna(0.0), weights=w)),
                }

        pros = load_recent_prospect_info(C, recency_years=3)
        sub_cent = centered_all[centered_all["Season"] <= C].sort_values(["mlbam_id", "Season"])
        sub_raw = bat_dedup[(bat_dedup["Season"] <= C) & (bat_dedup["Season"] >= 2015)].sort_values(["mlbam_id", "Season"])
        raw_by_pid = {int(pid): g for pid, g in sub_raw.groupby("mlbam_id", sort=False)}
        v2_map_c = v2_wrc_map.get(C, {})
        v2_y1_c = v2_wrc_y1_map.get(C, {})
        idx_wrc = KALMAN_COLS.index("wRC+")
        idx_xwoba = KALMAN_COLS.index("xwOBA")

        rows = []
        for pid, grp in sub_cent.groupby("mlbam_id", sort=False):
            pid = int(pid)
            last_yr = int(grp["Season"].iloc[-1])
            if C - last_yr > 1:
                continue
            g_raw = raw_by_pid.get(pid)
            if g_raw is None or g_raw.empty:
                continue
            rec2_pa = float(g_raw[g_raw["Season"] >= C - 1]["PA"].sum())
            pa_c = float(g_raw[g_raw["Season"] == C]["PA"].sum())
            g_c = float(g_raw[g_raw["Season"] == C]["G"].sum())
            pa_cm1 = float(g_raw[g_raw["Season"] == C - 1]["PA"].sum())
            g_cm1 = float(g_raw[g_raw["Season"] == C - 1]["G"].sum())
            if C < cutoff_year and rec2_pa < 80.0 and pa_c < 50.0:
                continue

            m_inj = np.zeros(len(KALMAN_COLS), dtype=float)
            P_inj = tau2.copy()
            c_vol = float(pre2015_pa.get(pid, 0.0))
            prev_yr, prev_age = None, None
            n_seas = 0
            for _, row in grp.iterrows():
                yr = int(row["Season"])
                age = float(row["Age"]) if pd.notna(row["Age"]) else 27.0
                n_k = max(float(row["PA"]), 1.0)
                if prev_yr is not None:
                    dt = max(1, yr - prev_yr)
                    P_inj = P_inj + dt * q2
                    for step in range(1, dt + 1):
                        m_inj = m_inj + age_table.get(int(round(prev_age + step)), zero_age)
                obs = np.array([row[c] for c in KALMAN_COLS], dtype=float)
                valid = ~np.isnan(obs)
                if valid.any():
                    R_base = svar[valid] + sig2[valid] / n_k
                    phi = il_phi_map.get((pid, yr), 1.0)
                    if phi > 1.0:
                        R_base = R_base * phi
                    if c_vol >= 400.0:
                        # Validated nu = 15.0 on established MLB batter seasons
                        z2 = ((obs[valid] - m_inj[valid]) ** 2) / np.maximum(P_inj[valid] + R_base, 1e-12)
                        R = R_base * np.maximum(1.0, (15.0 + z2) / 16.0)
                    else:
                        z2 = ((obs[valid] - m_inj[valid]) ** 2) / np.maximum(P_inj[valid] + R_base, 1e-12)
                        R = R_base * np.maximum(1.55, (7.0 + z2) / 8.0)
                    K = P_inj[valid] / (P_inj[valid] + R)
                    m_inj[valid] = m_inj[valid] + K * (obs[valid] - m_inj[valid])
                    P_inj[valid] = (1.0 - K) * P_inj[valid]
                c_vol += n_k
                n_seas += 1
                prev_yr, prev_age = yr, age

            gap = max(0, C - prev_yr)
            if gap > 0:
                P_inj = P_inj + gap * q2
                for step in range(1, gap + 1):
                    m_inj = m_inj + age_table.get(int(round(prev_age + step)), zero_age)
                m_inj = (0.90 ** gap) * m_inj
            cur_age = prev_age + gap

            m_s = m_inj.copy()
            wrc_h = []
            for h in (1, 2, 3):
                m_s = m_s + age_table.get(int(round(cur_age + h)), zero_age)
                wrc_h.append(100.0 + 0.60 * m_s[idx_wrc] + 0.40 * (m_s[idx_xwoba] / 1.232 / 0.118 * 100.0))
            k_wrc_y1 = float(wrc_h[0])
            k_wrc_3yr = float(np.mean(wrc_h))

            w_v2_blend = float(np.clip((1000.0 - c_vol) / 1000.0, 0.0, 0.70))
            if pid in v2_map_c and pd.notna(v2_map_c[pid]):
                y_base_wrc_3yr = (1.0 - w_v2_blend) * k_wrc_3yr + w_v2_blend * float(v2_map_c[pid])
                y_base_wrc_y1 = (1.0 - w_v2_blend) * k_wrc_y1 + w_v2_blend * float(v2_y1_c.get(pid, v2_map_c[pid]))
            else:
                y_base_wrc_3yr = k_wrc_3yr
                y_base_wrc_y1 = k_wrc_y1

            pa_per_avail_c = avail_pa_per_game(pid, C, pa_c) if pa_c > 0 else np.nan
            pa_per_avail_cm1 = avail_pa_per_game(pid, C - 1, pa_cm1) if pa_cm1 > 0 else np.nan
            if pd.notna(pa_per_avail_c) and pd.notna(pa_per_avail_cm1):
                pa_per_avail_2yr = 0.60 * pa_per_avail_c + 0.40 * pa_per_avail_cm1
            elif pd.notna(pa_per_avail_c):
                pa_per_avail_2yr = pa_per_avail_c
            else:
                pa_per_avail_2yr = pa_per_avail_cm1 if pd.notna(pa_per_avail_cm1) else 2.5

            pa_per_mlb_g_c = float(np.clip(pa_c / max(g_c, 1.0), 0.0, 5.0)) if g_c >= 10 else (
                float(np.clip(pa_cm1 / max(g_cm1, 1.0), 0.0, 5.0)) if g_cm1 >= 10 else np.nan
            )
            milb_2yr_pa = float(milb_up_pa_by_yr.get((pid, C), 0.0) + milb_up_pa_by_yr.get((pid, C - 1), 0.0))
            total_2yr_pro_pa = rec2_pa + milb_2yr_pa

            rec3 = g_raw[g_raw["Season"] >= C - 2]
            w_rec3 = np.array([max(1.0, (5.0 - (C - int(y))) * max(float(p), 10.0)) for y, p in zip(rec3["Season"], rec3["PA"])])
            def_frv = float(np.average(rec3["Fld"].fillna(0.0), weights=w_rec3)) if "Fld" in rec3.columns else 0.0
            pos_adj = float(np.average(rec3["Pos"].fillna(0.0), weights=w_rec3)) if "Pos" in rec3.columns else 0.0
            bsr_m = float(np.average(rec3["BsR"].fillna(0.0), weights=w_rec3)) if "BsR" in rec3.columns else 0.0
            pa_rec3 = float(rec3["PA"].sum())
            def_frv *= pa_rec3 / (pa_rec3 + 900.0)
            bsr_m *= pa_rec3 / (pa_rec3 + 600.0)
            pos_adj *= pa_rec3 / (pa_rec3 + 200.0)

            avail_implied_pa = float(np.clip(pa_per_avail_2yr * 140.0, 220.0, 645.0))
            base_pa = 0.65 * avail_implied_pa + 0.35 * 460.0
            if cur_age >= 32:
                base_pa *= max(0.65, 1.0 - 0.05 * (cur_age - 31))
            bat_runs_3yr = ((y_base_wrc_3yr - 100.0) / 100.0) * 0.118 * base_pa
            rep_runs = 20.0 * (base_pa / 600.0)
            y_base_war_3yr = float((bat_runs_3yr + bsr_m + def_frv + pos_adj + rep_runs) / 9.8)

            ma = milb_agg.get(pid)
            pinfo = pros.get(pid) or {}
            rec_dict = {
                "cutoff": C,
                "mlbam_id": pid,
                "Name": nm_map.get(pid, str(pid)),
                "Age": cur_age,
                "log_career_pa": float(np.log1p(c_vol)),
                "n_mlb_seasons": n_seas,
                "pa_per_available_game": pa_per_avail_c if pd.notna(pa_per_avail_c) else pa_per_avail_2yr,
                "pa_per_avail_g_2yr": pa_per_avail_2yr,
                "pa_per_mlb_g": pa_per_mlb_g_c,
                "total_2yr_pro_pa": total_2yr_pro_pa,
                "primary_pos_adj": pos_adj,
                "def_marcel_frv": def_frv,
                "bsr_marcel": bsr_m,
                "y_base_wrc_3yr": y_base_wrc_3yr,
                "y_base_wrc_y1": y_base_wrc_y1,
                "y_base_war_3yr": y_base_war_3yr,
                "has_scouting": 1.0 if pd.notna(pinfo.get("fv")) else 0.0,
                "has_milb": 1.0 if ma is not None else 0.0,
            }
            for j, col in enumerate(KALMAN_COLS):
                rec_dict[f"k_m_{col}"] = float(m_inj[j])
                rec_dict[f"k_P_{col}"] = float(P_inj[j])

            for tr_col in STATCAST_TRAITS + ["Pull_FB"]:
                if tr_col in rec3.columns and rec3[tr_col].notna().any():
                    valid_m = rec3[tr_col].notna()
                    rec_dict[f"sc_{tr_col}"] = float(np.average(rec3.loc[valid_m, tr_col], weights=w_rec3[valid_m]))
                else:
                    rec_dict[f"sc_{tr_col}"] = np.nan

            if "xwOBA" in g_raw.columns and g_raw["xwOBA"].notna().any():
                shrunk_xw = (g_raw["xwOBA"] * g_raw["PA"] + 0.315 * 200.0) / (g_raw["PA"] + 200.0)
                rec_dict["career_peak_xwoba"] = float(shrunk_xw.max())
            else:
                rec_dict["career_peak_xwoba"] = np.nan
            if "wOBA" in g_raw.columns and "xwOBA" in g_raw.columns:
                _gv = g_raw[g_raw["wOBA"].notna() & g_raw["xwOBA"].notna() & (g_raw["PA"] > 0)]
                if not _gv.empty:
                    _gpa = float(_gv["PA"].sum())
                    _raw_gap = float(np.clip(((_gv["wOBA"] - _gv["xwOBA"]) * _gv["PA"]).sum() / _gpa, -0.025, 0.025))
                    rec_dict["career_woba_minus_xwoba_shrunk"] = (_gpa / (_gpa + 1000.0)) * _raw_gap
                else:
                    rec_dict["career_woba_minus_xwoba_shrunk"] = 0.0
            else:
                rec_dict["career_woba_minus_xwoba_shrunk"] = 0.0
            if "WAR" in g_raw.columns and g_raw["WAR"].notna().any():
                shrunk_war = (g_raw["WAR"] * g_raw["PA"] + 1.0 * 150.0) / (g_raw["PA"] + 150.0)
                rec_dict["career_peak_war"] = float(shrunk_war.max())
            else:
                rec_dict["career_peak_war"] = np.nan

            if ma:
                rec_dict["log_milb_pa"] = float(np.log1p(ma["milb_upper_pa"]))
                rec_dict["milb_max_lvl"] = ma["milb_max_lvl"]
                rec_dict["milb_d_wOBA"] = ma["milb_d_wOBA"]
                rec_dict["milb_d_ISO"] = ma["milb_d_ISO"]
                rec_dict["milb_d_BB"] = ma["milb_d_BB"]
                rec_dict["milb_d_K"] = ma["milb_d_K"]
                rec_dict["milb_age_vs_lvl"] = ma["milb_age_vs_lvl"]
            else:
                for k in ["log_milb_pa", "milb_max_lvl", "milb_d_wOBA", "milb_d_ISO", "milb_d_BB", "milb_d_K", "milb_age_vs_lvl"]:
                    rec_dict[k] = np.nan

            rec_dict["sc_fv"] = float(pinfo["fv"]) if pd.notna(pinfo.get("fv")) else np.nan
            rec_dict["sc_hit"] = float(pinfo["hit"]) if pd.notna(pinfo.get("hit")) else np.nan
            rec_dict["sc_power"] = float(pinfo["power"]) if pd.notna(pinfo.get("power")) else np.nan
            rec_dict["sc_run"] = float(pinfo["run"]) if pd.notna(pinfo.get("run")) else np.nan
            rec_dict["sc_field"] = float(pinfo["field"]) if pd.notna(pinfo.get("field")) else np.nan
            rec_dict["sc_top100"] = float(pinfo["top_100"]) if pd.notna(pinfo.get("top_100")) else np.nan

            for lag, yr_l in [("0", C), ("1", C - 1)]:
                il_l = il_map.get((pid, yr_l))
                rec_dict[f"il_days_L{lag}"] = il_l["il_days"] if il_l else 0
                rec_dict[f"il_60d_L{lag}"] = il_l["had_60"] if il_l else 0
                rec_dict[f"il_hp_L{lag}"] = il_l["hp_days"] if il_l else 0
                rec_dict[f"il_lb_L{lag}"] = il_l["lb_days"] if il_l else 0
                rec_dict[f"il_ret_L{lag}"] = il_l["ret_mid"] if il_l else 0

            rows.append(rec_dict)
        return pd.DataFrame(rows)

    feat_by_cutoff = {C: build_cutoff_features(C) for C in cutoffs_all}

    tr_parts = []
    for C_tr in cutoffs_all:
        if C_tr >= cutoff_year:
            continue
        target_yrs = [y for y in range(C_tr + 1, min(C_tr + 4, cutoff_year + 1)) if y != 2020]
        if not target_yrs:
            continue
        part = feat_by_cutoff[C_tr].copy()
        part["n_target_years"] = float(len(target_yrs))
        fut_pas, fut_wrcs = [], []
        for pid in part["mlbam_id"].values:
            tot_pa, wrc_num = 0.0, 0.0
            for ty in target_yrs:
                a = act_lookup.get((int(pid), ty))
                if a is not None:
                    pa_y = a["PA"]
                    tot_pa += pa_y
                    if pd.notna(a["wRC+"]) and pa_y > 0:
                        wrc_num += a["wRC+"] * pa_y
            fut_pas.append(tot_pa)
            fut_wrcs.append(wrc_num / tot_pa if tot_pa > 0 else np.nan)
        part["fut_pa"] = fut_pas
        part["act_wrc_3yr"] = fut_wrcs
        tr_parts.append(part)

    tr_all = pd.concat(tr_parts, ignore_index=True)
    train_df = tr_all[(tr_all["fut_pa"] >= 150) & tr_all["act_wrc_3yr"].notna()].copy()
    eval_df = feat_by_cutoff[cutoff_year].copy()
    eval_df["n_target_years"] = 3.0

    exclude_cols = {"cutoff", "mlbam_id", "Name", "y_base_wrc_y1"}
    feature_cols = [c for c in eval_df.columns if c not in exclude_cols]

    X_tr, X_ev = train_df[feature_cols], eval_df[feature_cols]
    y_res = (train_df["act_wrc_3yr"] - train_df["y_base_wrc_3yr"]).to_numpy(dtype=float)
    sw = np.sqrt(train_df["fut_pa"].to_numpy(dtype=float)) * (train_df["n_target_years"].to_numpy(dtype=float) / 3.0)
    base_ev = eval_df["y_base_wrc_3yr"].to_numpy(dtype=float)

    X_qr_tr = train_df[QR_COLS].copy()
    X_qr_ev = eval_df[QR_COLS].copy()
    meds = X_qr_tr.median()
    scaler = StandardScaler()
    X_qr_tr_s = scaler.fit_transform(X_qr_tr.fillna(meds).fillna(0.0))
    X_qr_ev_s = scaler.transform(X_qr_ev.fillna(meds).fillna(0.0))
    y_std = max(float(np.std(y_res)), 1e-6)
    y_res_s = y_res / y_std

    preds = {}
    for q in QUANTILES:
        hgbr = HistGradientBoostingRegressor(
            loss="quantile", quantile=q,
            max_depth=4, min_samples_leaf=22, l2_regularization=10.0,
            learning_rate=0.05, max_iter=200, random_state=42,
        )
        hgbr.fit(X_tr, y_res, sample_weight=sw)
        qr = QuantileRegressor(quantile=q, alpha=0.008, solver="highs")
        qr.fit(X_qr_tr_s, y_res_s, sample_weight=sw)
        preds[q] = 0.50 * (base_ev + hgbr.predict(X_ev)) + 0.50 * (base_ev + qr.predict(X_qr_ev_s) * y_std)

    q_mat = np.sort(np.vstack([preds[q] for q in QUANTILES]), axis=0)
    wrc_mean = coherent_icdf_mean(q_mat, QUANTILES)
    y1_shift = (eval_df["y_base_wrc_y1"] - eval_df["y_base_wrc_3yr"]).to_numpy(dtype=float)

    out_df = pd.DataFrame({
        "mlbam_id": eval_df["mlbam_id"].astype(int).values,
        "Name": eval_df["Name"].values,
        "cutoff_year": int(cutoff_year),
    })
    for j, q in enumerate(QUANTILES):
        out_df[f"wrc_q{int(q * 100):02d}"] = np.round(q_mat[j], 2)
    out_df["wrc_mean"] = np.round(wrc_mean, 2)
    for j, q in enumerate(QUANTILES):
        out_df[f"wrc_y1_q{int(q * 100):02d}"] = np.round(q_mat[j] + y1_shift, 2)
    out_df["wrc_y1_mean"] = np.round(wrc_mean + y1_shift, 2)

    out_path = Path(output_path) if output_path is not None else DEFAULT_V3_DIST_PATH
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_df.to_csv(out_path, index=False)
    logger.info(
        "Generated V3 batter distributions (Model A QR+HGBR, cutoff=%d): %d batters -> %s",
        cutoff_year, len(out_df), out_path,
    )
    return out_df
