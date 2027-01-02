"""
Causal Hierarchical Bayesian Network + Era-Neutral Kalman Projection Engine
===========================================================================

Replaces flat 3-year box-score Marcel averages and single-season (`iloc[-1]`)
multivariate overrides with a 3-layer State-Space Causal DAG:

  [Pedigree / Waiver Prior P_0(FV, Role)]
               |
               v
  [Layer 1: Physical Primitives (Kalman-filtered, N_0 ~ 12-95 PA/IP)]
    Batters : maxEV, sc_ev50, Barrel%, HardHit%, Pull_FB, sc_sprint_speed
    Pitchers: Stuff+, Location+, Pitching+, botStf, botCmd, botERA, vFA, GB%
               |
               v
  [Layer 2: Plate-Discipline & Contact Process (Kalman-filtered, N_0 ~ 25-130)]
    Batters : Contact%, Z-Contact%, SwStr%, O-Swing%, Z-Swing%, xISO, xBABIP
    Pitchers: SwStr%, CSW%, Contact%, F-Strike%, Zone%, Swing%, SIERA, xERA
               |
               v
  [Layer 3: Composed MLB Rate & Counting Projections (Years 0 .. future_years)]

Key Properties:
- **Era-Neutral Filtering**: Subtracts contemporaneous PA/IP-weighted MLB season
  means before Kalman filtering so ball-drag, sticky-stuff, and sensor shifts
  cancel identically, re-anchoring to the current run environment at `cutoff_year`.
- **Survivorship-Corrected Aging**: Applies empirical aging deltas during both
  historical state propagation and future projection while damping survivorship-biased
  pre-27 positive growth by 85%.
- **Epistemic Horizon Reversion**: Multi-year future projections revert gently toward
  the player's prior at a rate inversely proportional to career MLB volume (~1.5%/yr
  for proven veterans vs ~5.5%/yr for unproven call-ups).
"""

from __future__ import annotations

from pathlib import Path
import logging
import math
from typing import Dict, List, Optional, Set, Tuple

import numpy as np
import pandas as pd
from scipy.optimize import lsq_linear

from engine.projections.player_utils import load_recent_prospect_info
from engine.projections.projection_engine import (
    BATTER_BOUNDS,
    PITCHER_BOUNDS,
    DEFAULT_TRIPLE_SHARE,
    _BF_PER_IP_FALLBACK,
    _build_batter_career_profile,
    _compute_career_era_fip_gap_marcel,
    _derive_bf_per_ip,
    _get_primary_batter_ids,
    _get_smoothed_aging_delta,
    _load_aging_curves,
    _normalize_batted_ball,
    _project_reliever_gmli,
    _reconstruct_fip,
    _reconstruct_siera,
    _safe_resolve_player_name,
)
from engine.projections.park_factors import get_park_factor, get_woba_residual_factor
from engine.projections.stat_composition import compose_all, WOBA_SCALE, LG_RUNS_PER_PA

logger = logging.getLogger(__name__)

# =============================================================================
# Causal DAG Specifications & Sign Priors
# =============================================================================

BATTER_COMPONENTS = ["K%", "BB%", "HBP%", "ISO", "BABIP", "HR/FB", "GB%", "LD%"]
PITCHER_COMPONENTS = ["K%", "BB%", "HBP%", "BABIP", "HR/FB", "GB%", "FB%", "LD%"]

BATTER_JOINT_DAG: Dict[str, List[str]] = {
    "K%":    ["K%", "Contact% (sc)", "Z-Contact% (sc)", "SwStr%", "O-Swing% (sc)"],
    "BB%":   ["BB%", "O-Swing% (sc)", "Z-Swing% (sc)", "xwOBA"],
    "HBP%":  ["HBP%", "O-Swing% (sc)", "Pull%"],
    "ISO":   ["ISO", "xISO", "xwOBA", "Barrel%", "sc_ev50_imp", "HardHit%", "Pull_FB", "GB%"],
    "HR/FB": ["HR/FB", "Barrel%", "xISO", "sc_ev50_imp", "maxEV", "Pull_FB", "HardHit%"],
    "BABIP": ["BABIP", "xBABIP_imp", "xwOBA", "LD%", "FB%", "GB%", "sc_sprint_speed", "Pull%"],
    "GB%":   ["GB%", "O-Swing% (sc)"],
    "LD%":   ["LD%", "HardHit%", "Contact% (sc)"],
}

# Physical sign constraints on the batter ISO Joint Causal DAG (prevents collinearity
# from assigning negative weights to Barrel% / HardHit% / EV50).
BATTER_DAG_SIGN_CONSTRAINTS: Dict[str, Dict[str, Tuple[float, float]]] = {
    "ISO": {
        "ISO":         (0.0, np.inf),
        "xISO":        (0.0, np.inf),
        "xwOBA":       (0.0, np.inf),
        "Barrel%":     (0.0, np.inf),
        "sc_ev50_imp": (0.0, np.inf),
        "HardHit%":    (0.0, np.inf),
        "Pull_FB":     (0.0, np.inf),
        "GB%":         (-np.inf, 0.0),
    },
}

PITCHER_JOINT_DAG: Dict[str, List[str]] = {
    "K%":    ["K%", "SwStr%", "CSW%", "Contact% (sc)", "Z-Contact% (sc)", "Stuff+", "vFA_eff", "GB%"],
    "BB%":   ["BB%", "F-Strike%", "Zone% (sc)", "Swing% (sc)", "Location+", "botCmd"],
    "HBP%":  ["HBP%", "Zone% (sc)", "Location+"],
    "HR/FB": ["HR/FB", "Barrel%", "Stuff+", "GB%"],
    "BABIP": ["BABIP", "GB%", "HardHit%", "SIERA"],
    "GB%":   ["GB%", "SIERA"],
    "FB%":   ["FB%", "GB%"],
    "LD%":   ["LD%"],
}

BATTER_GOOD_SIGN: Dict[str, float] = {
    "K%": -1.0, "SwStr%": -1.0, "O-Swing% (sc)": -1.0, "GB%": -0.25,
    "BB%": +1.0, "Z-Contact% (sc)": +1.0, "Contact% (sc)": +1.0,
    "ISO": +1.0, "xISO": +1.0, "xwOBA": +1.0,
    "BABIP": +0.5, "xBABIP_imp": +0.6, "HR/FB": +1.0,
    "Barrel%": +1.0, "HardHit%": +1.0, "maxEV": +1.0,
    "sc_ev50_imp": +1.0, "Pull_FB": +0.6, "sc_sprint_speed": +0.4,
}

PITCHER_GOOD_SIGN: Dict[str, float] = {
    "K%": +1.0, "SwStr%": +1.0, "CSW%": +1.0,
    "Stuff+": +1.0, "Location+": +1.0, "Pitching+": +1.0,
    "botCmd": +1.0, "vFA_eff": +0.8,
    "Zone% (sc)": +0.6, "F-Strike%": +0.6, "Swing% (sc)": +0.4,
    "Contact% (sc)": -0.8, "Z-Contact% (sc)": -0.8,
    "BB%": -1.0, "HBP%": -0.4, "HR/FB": -0.8,
    "BABIP": -0.4, "Barrel%": -1.0, "HardHit%": -1.0,
    "FIP": -1.0, "xERA": -1.0, "SIERA": -1.0, "botERA": -1.0,
}

_BATTER_FIT_CACHE: Dict[int, tuple] = {}
_BATTER_BT_STAGE2_CACHE: Dict[int, Tuple[float, float]] = {}
_PITCHER_FIT_CACHE: Dict[int, tuple] = {}


# =============================================================================
# Feature Preparation & Era-Neutralization Helpers
# =============================================================================

def _prepare_batter_df(raw_df: pd.DataFrame) -> pd.DataFrame:
    out = raw_df.copy()
    pa = pd.to_numeric(out["PA"], errors="coerce").fillna(0.0)
    if "HBP%" not in out.columns:
        out["HBP%"] = pd.to_numeric(out.get("HBP", 0.0), errors="coerce") / pa.replace(0, np.nan)

    # Neutralize park-distorted surface outcomes (e.g. Coors / Sutter Health / T-Mobile) onto neutral scale.
    # `get_woba_residual_factor` is already a season-level (half-weighted) factor, so apply it directly
    # (no second 0.5x halving) and use a dampened 0.35x BABIP-specific adjustment rather than full wOBA PF on BABIP.
    if "Team" in out.columns:
        pf = out["Team"].astype(str).map(get_woba_residual_factor).fillna(1.0)
        pf_babip = 1.0 + 0.35 * (pf - 1.0)
        for pcol in ("ISO", "HR/FB"):
            if pcol in out.columns:
                out[pcol] = pd.to_numeric(out[pcol], errors="coerce") / pf
        if "BABIP" in out.columns:
            out["BABIP"] = pd.to_numeric(out["BABIP"], errors="coerce") / pf_babip

    xba = pd.to_numeric(out.get("xBA"), errors="coerce")
    xslg = pd.to_numeric(out.get("xSLG"), errors="coerce")
    iso_num = pd.to_numeric(out.get("ISO"), errors="coerce")
    out["xISO"] = (xslg - xba).clip(lower=0.01, upper=0.45).fillna(iso_num)

    ab = pd.to_numeric(out.get("AB"), errors="coerce")
    hr = pd.to_numeric(out.get("HR"), errors="coerce")
    so = pd.to_numeric(out.get("SO"), errors="coerce")
    sf = pd.to_numeric(out.get("SF", 0.0), errors="coerce").fillna(0.0)
    denom = (ab - so - hr + sf).clip(lower=1.0)
    babip_num = pd.to_numeric(out.get("BABIP"), errors="coerce")
    out["xBABIP_imp"] = ((xba * ab - hr) / denom).clip(lower=0.18, upper=0.40).fillna(babip_num)

    ev50 = pd.to_numeric(out.get("sc_ev50"), errors="coerce")
    ev_fb = pd.to_numeric(out.get("EV"), errors="coerce") * 0.85 + 24.15
    out["sc_ev50_imp"] = ev50.fillna(ev_fb)
    out["Pull_FB"] = pd.to_numeric(out.get("Pull%"), errors="coerce") * pd.to_numeric(out.get("FB%"), errors="coerce")
    return out


def _prepare_pitcher_df(raw_df: pd.DataFrame) -> pd.DataFrame:
    out = raw_df.copy()
    ip = pd.to_numeric(out["IP"], errors="coerce").fillna(0.0)
    if "HBP%" not in out.columns:
        tbf = pd.to_numeric(out.get("TBF"), errors="coerce").fillna(ip * _BF_PER_IP_FALLBACK)
        out["HBP%"] = pd.to_numeric(out.get("HBP", 0.0), errors="coerce") / tbf.replace(0, np.nan)
    vfa = pd.to_numeric(out.get("vFA (sc)"), errors="coerce")
    for alt in ("vSI (sc)", "vFT (sc)", "vFC (sc)", "FBv"):
        if alt in out.columns:
            vfa = vfa.fillna(pd.to_numeric(out[alt], errors="coerce"))
    out["vFA_eff"] = vfa
    return out


def _compute_season_env_means(df: pd.DataFrame, cols: List[str], vol_col: str) -> Dict[int, Dict[str, float]]:
    env: Dict[int, Dict[str, float]] = {}
    valid_df = df[pd.to_numeric(df[vol_col], errors="coerce").fillna(0.0) > 0]
    for yr, grp in valid_df.groupby("Season"):
        w = pd.to_numeric(grp[vol_col], errors="coerce").fillna(0.0).to_numpy(dtype=float)
        if w.sum() <= 0:
            continue
        yr_means: Dict[str, float] = {}
        for c in cols:
            if c not in grp.columns:
                continue
            vals = pd.to_numeric(grp[c], errors="coerce").to_numpy(dtype=float)
            m = ~np.isnan(vals) & (w > 0)
            if m.sum() >= 15:
                yr_means[c] = float(np.average(vals[m], weights=w[m]))
        env[int(yr)] = yr_means
    return env


def _center_by_season_env(df: pd.DataFrame, cols: List[str], env: Dict[int, Dict[str, float]]) -> pd.DataFrame:
    out = df.copy()
    seasons = out["Season"].astype(int)
    for c in cols:
        if c not in out.columns:
            continue
        yr_map = {yr: m.get(c, np.nan) for yr, m in env.items()}
        out[c] = pd.to_numeric(out[c], errors="coerce") - seasons.map(yr_map)
    return out


def _get_target_env_anchor(env: Dict[int, Dict[str, float]], cols: List[str], cutoff_year: int) -> Dict[str, float]:
    e0 = env.get(cutoff_year, {})
    e1 = env.get(cutoff_year - 1, e0)
    anchor: Dict[str, float] = {}
    for c in cols:
        v0 = e0.get(c, np.nan)
        v1 = e1.get(c, v0)
        if not pd.isna(v0) and not pd.isna(v1):
            anchor[c] = float(0.65 * v0 + 0.35 * v1)
        elif not pd.isna(v0):
            anchor[c] = float(v0)
        elif not pd.isna(v1):
            anchor[c] = float(v1)
        else:
            avail = [env[y][c] for y in sorted(env) if y <= cutoff_year and c in env[y]]
            anchor[c] = float(avail[-1]) if avail else 0.0
    return anchor


# =============================================================================
# Empirical-Bayes Kalman Hyperparameter & Causal Ridge Fitter
# =============================================================================

def _estimate_kalman_hyperparams(
    centered_df: pd.DataFrame,
    cols: List[str],
    vol_col: str,
    min_season: int,
    max_season: int,
    min_vol: float,
) -> Dict[str, dict]:
    sub = centered_df[
        (centered_df["Season"] >= min_season)
        & (centered_df["Season"] <= max_season)
        & (pd.to_numeric(centered_df[vol_col], errors="coerce").fillna(0.0) >= min_vol)
    ].sort_values(["mlbam_id", "Season"]).copy()

    params: Dict[str, dict] = {}
    for col in cols:
        if col not in sub.columns:
            continue
        s = sub[["mlbam_id", "Season", vol_col, col]].dropna().copy()
        if len(s) < 80:
            params[col] = {"mu": 0.0, "std": 0.03, "tau2": 9e-4, "q2": 1.8e-4, "n0": 200.0}
            continue

        w = s[vol_col].to_numpy(dtype=float)
        v = s[col].to_numpy(dtype=float)
        mu = float(np.average(v, weights=w))
        tot_var = max(float(np.average((v - mu) ** 2, weights=w)), 1e-10)

        s_next = s.rename(columns={"Season": "Season_prev", vol_col: "vol_next", col: "val_next"})
        s_next["Season_prev"] -= 1
        p1 = s.merge(s_next, left_on=["mlbam_id", "Season"], right_on=["mlbam_id", "Season_prev"])

        s_next2 = s.rename(columns={"Season": "Season_prev", vol_col: "vol_next", col: "val_next"})
        s_next2["Season_prev"] -= 2
        p2 = s.merge(s_next2, left_on=["mlbam_id", "Season"], right_on=["mlbam_id", "Season_prev"])

        if len(p1) < 40:
            tau2 = tot_var * 0.50
            q2 = tau2 * 0.18
            n0 = float(np.median(w))
            season_var = 0.0
        else:
            w1 = 2.0 * p1[vol_col] * p1["vol_next"] / (p1[vol_col] + p1["vol_next"])
            cov1 = max(float(np.average((p1[col] - mu) * (p1["val_next"] - mu), weights=w1)), tot_var * 0.08)
            if len(p2) >= 35:
                w2 = 2.0 * p2[vol_col] * p2["vol_next"] / (p2[vol_col] + p2["vol_next"])
                cov2 = float(np.average((p2[col] - mu) * (p2["val_next"] - mu), weights=w2))
                if vol_col == "PA":
                    # Stage 3 validated batter q^2 bounds [0.06, 0.12] * cov1 (no 1.5x inflation)
                    q2 = float(np.clip(max(0.0, cov1 - cov2), cov1 * 0.06, cov1 * 0.12))
                else:
                    q2 = float(np.clip(max(0.0, cov1 - cov2) * 1.5, cov1 * 0.14, cov1 * 0.25))
            else:
                q2 = float(cov1 * (0.09 if vol_col == "PA" else 0.18))

            tau2 = float(cov1 + 0.35 * q2)
            mean_inv_n = float(np.average(1.0 / s[vol_col], weights=w))
            noise_var = max(tot_var - cov1, cov1 * 0.08)

            # Empirical permanent vs. transitory season-noise decomposition:
            # E[(y_{t+1} - y_t)^2] = (2 * sigma_season^2 + q^2) + sigma_bin^2 * (1/n_t + 1/n_{t+1})
            diff2 = (p1["val_next"].to_numpy(dtype=float) - p1[col].to_numpy(dtype=float)) ** 2
            inv_sum = (1.0 / p1[vol_col].to_numpy(dtype=float)) + (1.0 / p1["vol_next"].to_numpy(dtype=float))
            X_dec = np.column_stack([np.ones(len(inv_sum)), inv_sum])
            a_dec, _ = np.linalg.lstsq(X_dec, diff2, rcond=None)[0]
            season_var = float(np.clip(max(0.0, (float(a_dec) - q2) * 0.5), 0.0, 0.30 * tau2))

            rem_bin_var = max(noise_var - season_var, cov1 * 0.05)
            sigma_obs2 = rem_bin_var / max(mean_inv_n, 1e-6)
            n0 = float(np.clip(sigma_obs2 / max(tau2, 1e-12), 15.0, 2200.0))

        # Enforce empirical batter batted-ball stabilization floors so 1-year ~450-550 PA
        # BABIP/LD%/xBABIP luck spikes cannot leak through the joint DAG into 6-year projections.
        if vol_col == "PA":
            _bat_n0_floors = {"BABIP": 950.0, "LD%": 700.0, "xBABIP_imp": 700.0}
            if col in _bat_n0_floors:
                n0 = max(n0, _bat_n0_floors[col])
            # OOS-validated stickier BABIP talent drift (2024-2026 RMSE 0.03357 -> 0.03352)
            if col == "BABIP":
                q2 = float(q2 * 0.5)

        params[col] = {
            "mu": 0.0,
            "std": float(math.sqrt(max(tau2, 1e-12))),
            "tau2": float(tau2),
            "q2": float(q2),
            "n0": float(n0),
            "season_var": float(season_var),
        }
    return params


def _extract_bat_off_tool(pi: Optional[dict]) -> Optional[float]:
    """
    Extract pure offensive scouting grade (0.5 * hit + 0.5 * power) for batter
    Fay-Herriot priors, falling back to position-adjusted FV when tools are absent.
    Prevents glove-first SS/CF/C prospects (e.g. Cooper Pratt 50/45) from receiving
    bat-first offensive priors that double-count their defensive value.
    """
    if not pi:
        return None
    hit_g = pi.get("hit")
    pow_g = pi.get("power")
    hit_v = float(hit_g) if (hit_g is not None and pd.notna(hit_g)) else np.nan
    pow_v = float(pow_g) if (pow_g is not None and pd.notna(pow_g)) else np.nan
    if np.isfinite(hit_v) and np.isfinite(pow_v):
        return 0.5 * hit_v + 0.5 * pow_v
    if np.isfinite(hit_v):
        return hit_v
    if np.isfinite(pow_v):
        return pow_v
    fv = pi.get("fv")
    if fv is not None and pd.notna(fv):
        pos_s = str(pi.get("position", "") or "").upper()
        pen = 3.5 if any(tok in pos_s for tok in ("SS", "CF", "C")) else (1.5 if any(tok in pos_s for tok in ("2B", "3B")) else 0.0)
        return float(fv) - pen
    return None


def _fh_covariate_vec(fv: Optional[float], age: float) -> np.ndarray:
    """
    Fay-Herriot (1979) / Morris (1983) Empirical Bayes covariate vector X_i
    for early-career player linking priors:
      [1, has_fv, (fv - 50)/10, (24 - age)/3, fv_c * max(0, (24 - age)/3)]
    Captures the empirically dominant FV x Youth interaction without hand-tuned tiers.
    """
    has_fv = 1.0 if (fv is not None and pd.notna(fv) and float(fv) >= 40.0) else 0.0
    fv_c = (float(fv) - 50.0) / 10.0 if has_fv else -1.0
    youth = float(np.clip(24.0 - float(age), -4.0, 5.0)) / 3.0
    return np.array([1.0, has_fv, fv_c, youth, fv_c * max(0.0, youth)], dtype=float)


def _fit_fay_herriot_priors(
    centered_df: pd.DataFrame,
    active_cols: List[str],
    vol_col: str,
    train_end_year: int,
    max_career_vol: float,
    min_fut_vol: float,
    role_filter: Optional[str] = None,
) -> Dict[str, np.ndarray]:
    """
    Fit Fay-Herriot linking regressions `theta_{i,c} = X_i^T beta_c + v_{i,c}`
    on historical early-career players (`<= max_career_vol`, outcomes strictly `<= train_end_year`)
    via PA/IP-weighted ridge regression. Returns `{col: beta_c}`.
    """
    sub_all = centered_df[
        (centered_df["Season"] <= train_end_year)
        & (pd.to_numeric(centered_df[vol_col], errors="coerce").fillna(0.0) > 0)
    ].copy()
    if role_filter is not None and "GS" in sub_all.columns and "G" in sub_all.columns:
        is_sp = sub_all["GS"] >= sub_all["G"] * 0.5
        sub_all = sub_all[is_sp if role_filter == "SP" else (~is_sp)].copy()

    cum_vol = sub_all.groupby(["mlbam_id", "Season"])[vol_col].sum().groupby(level=0).cumsum().to_dict()
    rows_X: List[np.ndarray] = []
    rows_Y: Dict[str, List[float]] = {c: [] for c in active_cols}
    rows_W: Dict[str, List[float]] = {c: [] for c in active_cols}

    min_entry_vol = 20.0 if vol_col == "PA" else 5.0
    for y in range(2015, train_end_year):
        pros = load_recent_prospect_info(y, recency_years=3)
        sub_y = sub_all[(sub_all["Season"] == y) & (pd.to_numeric(sub_all[vol_col], errors="coerce").fillna(0.0) >= min_entry_vol)]
        fut = sub_all[(sub_all["Season"] >= y + 1) & (sub_all["Season"] <= min(y + 3, train_end_year))]
        fut_grp = {int(pid): g for pid, g in fut.groupby("mlbam_id")}

        for _, r in sub_y.iterrows():
            pid = int(r["mlbam_id"])
            c_vol = float(cum_vol.get((pid, y), r[vol_col]))
            if c_vol > max_career_vol:
                continue
            fg = fut_grp.get(pid)
            fut_v = float(fg[vol_col].sum()) if fg is not None else 0.0
            if fg is None or fut_v < min_fut_vol:
                continue
            age = float(r["Age"]) if pd.notna(r.get("Age")) else 24.0
            pi = pros.get(pid)
            if vol_col == "PA":
                fv = _extract_bat_off_tool(pi)
            else:
                fv = float(pi["fv"]) if (pi and pd.notna(pi.get("fv"))) else None
            rows_X.append(_fh_covariate_vec(fv, age))

            w_fut = pd.to_numeric(fg[vol_col], errors="coerce").fillna(0.0).to_numpy(dtype=float)
            for c in active_cols:
                if c in fg.columns:
                    vals = pd.to_numeric(fg[c], errors="coerce").to_numpy(dtype=float)
                    m = ~np.isnan(vals) & (w_fut > 0)
                    if m.any():
                        rows_Y[c].append(float(np.average(vals[m], weights=w_fut[m])))
                        rows_W[c].append(float(w_fut[m].sum()))
                        continue
                rows_Y[c].append(np.nan)
                rows_W[c].append(0.0)

    p = 5
    if len(rows_X) < 40:
        return {c: np.zeros(p, dtype=float) for c in active_cols}

    X_all = np.vstack(rows_X)
    pen = np.eye(p, dtype=float) * 25.0
    pen[0, 0] = 0.0
    betas: Dict[str, np.ndarray] = {}
    for c in active_cols:
        y_arr = np.array(rows_Y[c], dtype=float)
        w_arr = np.array(rows_W[c], dtype=float)
        m = ~np.isnan(y_arr) & (w_arr > 0)
        if m.sum() < 40:
            betas[c] = np.zeros(p, dtype=float)
        else:
            Xm, ym, wm = X_all[m], y_arr[m], w_arr[m]
            wn = wm / wm.mean()
            XW = Xm * wn[:, None]
            betas[c] = np.linalg.solve(Xm.T @ XW + pen, XW.T @ ym)
    return betas


def _build_prior_z_offset(fv: Optional[float], career_vol: float, stab_vol: float) -> float:
    surv_fade = max(0.0, 1.0 - career_vol / max(stab_vol, 1.0))
    if surv_fade <= 0.0:
        return 0.0
    if fv is None or pd.isna(fv) or float(fv) < 40.0:
        base_z = -0.68
    else:
        base_z = -0.45 + 1.10 * float(np.clip((float(fv) - 40.0) / 25.0, 0.0, 1.0))
    return float(base_z * surv_fade)


_PRE27_AGING_RETENTION = 0.50  # Empirically validated on 2019-2024 out-of-sample backtest


def _build_aging_step_table(
    active_cols: List[str],
    curves_dict: dict,
    good_signs: Dict[str, float],
) -> Dict[int, np.ndarray]:
    table: Dict[int, np.ndarray] = {}
    for age in range(18, 48):
        vec = np.zeros(len(active_cols), dtype=float)
        for j, col in enumerate(active_cols):
            ckey = {"xISO": "ISO", "xBABIP_imp": "BABIP"}.get(col, col)
            sc = curves_dict.get(ckey)
            if not sc:
                continue
            delta = float(_get_smoothed_aging_delta(sc, age))
            gs = good_signs.get(col, 0.0)
            # Moderate survivorship damping on pre-27 positive drift (retains 50% young-player growth)
            if age <= 26 and gs != 0.0 and (delta * gs > 0):
                delta *= _PRE27_AGING_RETENTION
            vec[j] = delta
        table[age] = vec
    return table


_IL_PHI_CACHE: Optional[Dict[Tuple[int, int], float]] = None


def _load_batter_il_phi_map() -> Dict[Tuple[int, int], float]:
    """Load Stage-1 MLB Stats API IL stints and precompute smooth Kalman noise inflation phi (scale=0.5)."""
    global _IL_PHI_CACHE
    if _IL_PHI_CACHE is not None:
        return _IL_PHI_CACHE
    phi_map: Dict[Tuple[int, int], float] = {}
    from engine.paths import MLB_IL_STINTS_CSV as il_path
    if il_path.exists():
        try:
            il_df = pd.read_csv(il_path)
            for _, r in il_df.iterrows():
                il_days = int(r.get("il_days_total", 0) or 0)
                if il_days <= 0:
                    continue
                had_60 = bool(r.get("had_60day_il", False))
                hp_days = int(r.get("hitting_power_il_days", 0) or 0)
                ret_mid = bool(r.get("returned_midseason", False))
                excess = (
                    0.35 * min(1.0, il_days / 60.0)
                    + (0.25 if had_60 else 0.0)
                    + (0.30 if hp_days >= 10 else 0.0)
                    + (0.20 if (hp_days >= 10 and ret_mid) else 0.0)
                )
                phi_map[(int(r["mlbam_id"]), int(r["Season"]))] = 1.0 + 0.5 * excess
        except Exception as exc:
            logger.warning("Could not load batter IL phi map (%s) — defaulting to phi=1.0", exc)
    _IL_PHI_CACHE = phi_map
    return _IL_PHI_CACHE


def _run_kalman_panel(
    centered_df: pd.DataFrame,
    cols: List[str],
    hyper: Dict[str, dict],
    vol_col: str,
    cutoff_year: int,
    good_signs: Dict[str, float],
    aging_curves_group: dict,
    prospect_lookup: Optional[Dict[int, dict]] = None,
    stab_vol: float = 600.0,
    max_lookback_years: Optional[int] = 5,
    include_next_year_aging: bool = True,
    fh_betas: Optional[Dict[str, np.ndarray]] = None,
    milb_priors: Optional[Dict[int, dict]] = None,
    env_anchor: Optional[Dict[str, float]] = None,
    use_bat_tools: bool = False,
    prior_career_vol_map: Optional[Dict[int, float]] = None,
) -> pd.DataFrame:
    all_hist = centered_df[
        (centered_df["Season"] <= cutoff_year)
        & (pd.to_numeric(centered_df[vol_col], errors="coerce").fillna(0.0) > 0)
    ]
    if all_hist.empty:
        return pd.DataFrame()

    career_vol_map = all_hist.groupby("mlbam_id")[vol_col].sum().to_dict()
    if prior_career_vol_map:
        for _pid, _pv in prior_career_vol_map.items():
            career_vol_map[_pid] = career_vol_map.get(_pid, 0.0) + float(_pv)
    if max_lookback_years is None:
        sub = all_hist.sort_values(["mlbam_id", "Season"]).copy()
    else:
        min_yr = cutoff_year - max_lookback_years + 1
        sub = all_hist[all_hist["Season"] >= min_yr].sort_values(["mlbam_id", "Season"]).copy()
        if sub.empty:
            sub = all_hist.sort_values(["mlbam_id", "Season"]).groupby("mlbam_id").tail(2).copy()

    active_cols = [c for c in cols if c in hyper and c in sub.columns]
    std_vec = np.array([hyper[c]["std"] for c in active_cols], dtype=float)
    sign_vec = np.array([good_signs.get(c, 0.0) for c in active_cols], dtype=float)
    tau2_vec = np.array([hyper[c]["tau2"] for c in active_cols], dtype=float)
    q2_vec = np.array([hyper[c]["q2"] for c in active_cols], dtype=float)
    sigma_obs2_vec = tau2_vec * np.array([hyper[c]["n0"] for c in active_cols], dtype=float)
    season_var_vec = np.array([hyper[c].get("season_var", 0.0) for c in active_cols], dtype=float)
    # Stage 3 validated batter Student-t df = 15.0 (slashed breakout RMSE by -0.99 t+1 / -0.83 3yr);
    # keep pitcher robust_nu = 4.0 untouched.
    robust_nu = 15.0 if vol_col == "PA" else 4.0
    il_phi_map = _load_batter_il_phi_map() if vol_col == "PA" else {}

    age_table = _build_aging_step_table(active_cols, aging_curves_group, good_signs)
    zero_age = np.zeros(len(active_cols), dtype=float)

    ids = sub["mlbam_id"].to_numpy(dtype=int)
    seasons = sub["Season"].to_numpy(dtype=int)
    ages = pd.to_numeric(sub["Age"], errors="coerce").fillna(27.0).to_numpy(dtype=float)
    vols = pd.to_numeric(sub[vol_col], errors="coerce").fillna(1.0).to_numpy(dtype=float)
    val_mat = np.column_stack([pd.to_numeric(sub[c], errors="coerce").to_numpy(dtype=float) for c in active_cols])

    has_role_cols = ("GS" in sub.columns) and ("G" in sub.columns)
    if has_role_cols:
        _gs = pd.to_numeric(sub["GS"], errors="coerce").fillna(0.0).to_numpy(dtype=float)
        _g = np.maximum(pd.to_numeric(sub["G"], errors="coerce").fillna(1.0).to_numpy(dtype=float), 1.0)
        is_sp_arr = (_gs / _g) >= 0.5
    else:
        is_sp_arr = None
    vfa_idx = active_cols.index("vFA_eff") if "vFA_eff" in active_cols else None

    split_idx = np.flatnonzero(np.diff(ids) != 0) + 1
    starts = np.concatenate(([0], split_idx))
    ends = np.concatenate((split_idx, [len(ids)]))

    out_rows = []
    for s_i, e_i in zip(starts, ends):
        pid = int(ids[s_i])
        c_vol = float(career_vol_map.get(pid, vols[s_i:e_i].sum()))
        if prospect_lookup and pid in prospect_lookup:
            fv_val = _extract_bat_off_tool(prospect_lookup[pid]) if use_bat_tools else prospect_lookup[pid].get("fv")
        else:
            fv_val = None
        first_age = float(ages[s_i])
        prior_vol_before = float(prior_career_vol_map.get(pid, 0.0)) if prior_career_vol_map else 0.0

        has_informative_prior = False
        if fh_betas is not None:
            # Fay-Herriot Empirical Bayes linking prior initialized at career start
            # (NO double-fade when FV is known: Kalman gain K = P/(P+R) fades prior naturally).
            # When FV is missing (international stars or draft picks absent from prospect CSVs),
            # fade the negative unpedigreed AAAA prior smoothly to 0.0 once the player earns
            # everyday MLB volume (0.45x -> 1.0x stab_vol) so established regulars/internationals
            # are never permanently penalized as AAAA depth.
            # Also compute youth-neutral `prior_m_rollout` (age=24 -> youth=0) so the 15-year
            # rollout doesn't double-count the (24 - Age) youth boost on top of positive aging deltas.
            if fv_val is not None:
                xv = _fh_covariate_vec(fv_val, first_age)
                xv_noyouth = _fh_covariate_vec(fv_val, 24.0)
                prior_m = np.array([
                    float(np.dot(xv, fh_betas[c])) if c in fh_betas else 0.0
                    for c in active_cols
                ], dtype=float)
                prior_m_rollout = np.array([
                    float(np.dot(xv_noyouth, fh_betas[c])) if c in fh_betas else 0.0
                    for c in active_cols
                ], dtype=float)
                has_informative_prior = True
            elif c_vol < stab_vol:
                unped_fade = float(np.clip((stab_vol - c_vol) / max(0.55 * stab_vol, 1.0), 0.0, 1.0))
                xv = _fh_covariate_vec(None, first_age)
                xv_noyouth = _fh_covariate_vec(None, 24.0)
                prior_m = np.array([
                    float(np.dot(xv, fh_betas[c])) * unped_fade if c in fh_betas else 0.0
                    for c in active_cols
                ], dtype=float)
                prior_m_rollout = np.array([
                    float(np.dot(xv_noyouth, fh_betas[c])) * unped_fade if c in fh_betas else 0.0
                    for c in active_cols
                ], dtype=float)
            else:
                prior_m = np.zeros(len(active_cols), dtype=float)
                prior_m_rollout = np.zeros(len(active_cols), dtype=float)
            z0 = 0.0
        else:
            z0 = _build_prior_z_offset(fv_val, c_vol, stab_vol=stab_vol)
            prior_m = z0 * sign_vec * std_vec
            prior_m_rollout = prior_m.copy()
            has_informative_prior = abs(z0) > 1e-6
        m = prior_m.copy()
        P = tau2_vec.copy()

        prev_yr = None
        prev_age = None
        prev_is_sp = None
        for row_k in range(s_i, e_i):
            yr = int(seasons[row_k])
            age_k = float(ages[row_k])
            n_k = max(float(vols[row_k]), 1.0)
            is_established_step = (prev_yr is not None) or (prior_vol_before > 0.0)
            if prev_yr is not None:
                dt = max(1, yr - prev_yr)
                P = P + dt * q2_vec
                for step in range(1, dt + 1):
                    a_step = int(round((prev_age or age_k) + step))
                    m = m + age_table.get(a_step, zero_age)

            obs = val_mat[row_k]
            valid = ~np.isnan(obs)

            # Physical / role regime-shift detection for pitchers:
            # 1) SP <-> RP conversion (e.g. Louis Varland moving to bullpen): inflate prior
            #    variance so old starter stats don't anchor the reliever state.
            # 2) Verified fastball velocity jump (>= +1.5 mph, e.g. Adrian Morejon 97.5 -> 99.4):
            #    inflate variance & skip Student-t outlier damping so a genuine stuff breakout
            #    isn't suppressed as 1-year statistical noise.
            cur_is_sp = bool(is_sp_arr[row_k]) if is_sp_arr is not None else None
            role_switched = (
                is_established_step
                and cur_is_sp is not None
                and prev_is_sp is not None
                and cur_is_sp != prev_is_sp
            )
            velo_jumped = (
                is_established_step
                and vfa_idx is not None
                and not np.isnan(obs[vfa_idx])
                and (obs[vfa_idx] - m[vfa_idx]) >= 1.5
            )
            if role_switched:
                P = np.minimum(tau2_vec, P + 0.70 * tau2_vec)
                if prev_is_sp and not cur_is_sp:
                    m = m * 0.65
            elif velo_jumped:
                P = np.minimum(tau2_vec, P + 0.50 * tau2_vec)
            is_regime_shift = role_switched or velo_jumped

            prev_yr = yr
            prev_age = age_k
            prev_is_sp = cur_is_sp

            if valid.any():
                # Season-level transitory noise floor + PA-scaled sampling noise
                R_base = season_var_vec[valid] + sigma_obs2_vec[valid] / n_k
                if il_phi_map:
                    _phi = il_phi_map.get((pid, yr), 1.0)
                    if _phi > 1.0:
                        R_base = R_base * _phi
                if is_established_step and not is_regime_shift:
                    # Student-t robust update (Masreliez 1975 / Roth et al. 2013):
                    # downweights 1-year outlier slumps/surges against an established MLB state,
                    # floored at >= 1.0 so |z| < 1 never artificially shrinks measurement noise.
                    z2 = ((obs[valid] - m[valid]) ** 2) / np.maximum(P[valid] + R_base, 1e-12)
                    R = R_base * np.maximum(1.0, (robust_nu + z2) / (robust_nu + 1.0))
                elif (not is_established_step) and (not is_regime_shift):
                    # Soft Student-t outlier damping (nu = 7.0) on ALL 1-season rookie debuts
                    # with a 1.55x variance floor so 1-season breakouts/slumps regress
                    # appropriately toward their youth/FV prior.
                    rookie_nu = 7.0
                    z2 = ((obs[valid] - m[valid]) ** 2) / np.maximum(P[valid] + R_base, 1e-12)
                    R = R_base * np.maximum(1.55, (rookie_nu + z2) / (rookie_nu + 1.0))
                else:
                    R = R_base
                K = P[valid] / (P[valid] + R)
                m[valid] = m[valid] + K * (obs[valid] - m[valid])
                P[valid] = (1.0 - K) * P[valid]

        last_yr = int(seasons[e_i - 1])
        last_age = float(ages[e_i - 1])
        gap = max(0, cutoff_year - last_yr)
        if gap > 0:
            P = P + gap * q2_vec
            for step in range(1, gap + 1):
                m = m + age_table.get(int(round(last_age + step)), zero_age)
            miss_decay = 0.90 ** gap
            m = prior_m + miss_decay * (m - prior_m)

        m_out = m + age_table.get(int(round(last_age + gap + 1)), zero_age) if include_next_year_aging else m

        rec = {
            "mlbam_id": pid,
            "career_vol": c_vol,
            "last_season": last_yr,
            "last_age": last_age,
            "_prior_z0": z0,
        }
        for j, c in enumerate(active_cols):
            rec[c] = m_out[j]
            rec[f"_cur_{c}"] = m[j]
            rec[f"_prior_{c}"] = prior_m[j]
            rec[f"_prior_rollout_{c}"] = prior_m_rollout[j]
        out_rows.append(rec)

    return pd.DataFrame(out_rows)


def _fit_joint_causal_models(
    centered_df: pd.DataFrame,
    all_cols: List[str],
    dag: Dict[str, List[str]],
    hyper: Dict[str, dict],
    vol_col: str,
    good_signs: Dict[str, float],
    aging_curves_group: dict,
    train_cutoff_years: range,
    min_next_vol: float,
    stab_vol: float,
    role_filter: Optional[str] = None,
    fh_betas: Optional[Dict[str, np.ndarray]] = None,
    max_lookback_years: Optional[int] = 5,
    use_bat_tools: bool = False,
    prior_career_vol_map: Optional[Dict[int, float]] = None,
) -> Dict[str, dict]:
    panels = []
    for co_yr in train_cutoff_years:
        pros = load_recent_prospect_info(co_yr + 1, recency_years=3)
        filt = _run_kalman_panel(
            centered_df, all_cols, hyper, vol_col, cutoff_year=co_yr,
            good_signs=good_signs, aging_curves_group=aging_curves_group,
            prospect_lookup=pros, stab_vol=stab_vol,
            max_lookback_years=max_lookback_years,
            include_next_year_aging=True,
            fh_betas=fh_betas,
            use_bat_tools=use_bat_tools,
            prior_career_vol_map=prior_career_vol_map,
        )
        nxt = centered_df[
            (centered_df["Season"] == co_yr + 1)
            & (pd.to_numeric(centered_df[vol_col], errors="coerce").fillna(0.0) >= min_next_vol)
        ].copy()
        if role_filter is not None and not nxt.empty:
            is_sp = nxt["GS"] >= nxt["G"] * 0.5
            nxt = nxt[is_sp if role_filter == "SP" else (~is_sp)].copy()
        if nxt.empty or filt.empty:
            continue
        keep = ["mlbam_id", vol_col] + [t for t in dag if t in nxt.columns]
        m = filt.merge(nxt[keep], on="mlbam_id", suffixes=("_hat", "_next"))
        m["co_yr"] = co_yr
        panels.append(m)

    if not panels:
        return {t: {"parents": [t], "intercept": 0.0, "coefs": {t: 0.75}} for t in dag}

    train_df = pd.concat(panels, ignore_index=True)
    years_u = sorted(train_df["co_yr"].unique())
    models: Dict[str, dict] = {}

    for target, parents in dag.items():
        y_col = f"{target}_next" if f"{target}_next" in train_df.columns else target
        avail_parents = [p for p in parents if (f"{p}_hat" in train_df.columns or p in train_df.columns)]
        if not avail_parents:
            avail_parents = [target]
        p_cols = [f"{p}_hat" if f"{p}_hat" in train_df.columns else p for p in avail_parents]

        sub = train_df[train_df[y_col].notna()].copy()
        for pc in p_cols:
            sub[pc] = pd.to_numeric(sub[pc], errors="coerce").fillna(0.0)

        if len(sub) < 60:
            models[target] = {"parents": [target], "intercept": 0.0, "coefs": {target: 0.75}}
            continue

        w = sub[f"{vol_col}_next"].to_numpy(dtype=float) if f"{vol_col}_next" in sub.columns else sub[vol_col].to_numpy(dtype=float)
        y = sub[y_col].to_numpy(dtype=float)
        X = np.column_stack([sub[pc].to_numpy(dtype=float) for pc in p_cols])
        yr_arr = sub["co_yr"].to_numpy(dtype=int)

        # Optional physical sign constraints (used for batter ISO DAG)
        sign_map = BATTER_DAG_SIGN_CONSTRAINTS.get(target) if vol_col == "PA" else None
        if sign_map is not None:
            lb = np.array([sign_map.get(p, (-np.inf, np.inf))[0] for p in avail_parents], dtype=float)
            ub = np.array([sign_map.get(p, (-np.inf, np.inf))[1] for p in avail_parents], dtype=float)
        else:
            lb = ub = None

        def _solve_ridge(Z_mat: np.ndarray, y_c: np.ndarray, w_norm: np.ndarray, alpha_val: float) -> np.ndarray:
            if lb is not None and ub is not None:
                sw = np.sqrt(w_norm)
                p_dim = Z_mat.shape[1]
                A_aug = np.vstack([Z_mat * sw[:, None], np.sqrt(alpha_val) * np.eye(p_dim)])
                rhs_aug = np.concatenate([y_c * sw, np.zeros(p_dim)])
                return lsq_linear(A_aug, rhs_aug, bounds=(lb, ub)).x
            ZW_mat = Z_mat * w_norm[:, None]
            return np.linalg.solve(Z_mat.T @ ZW_mat + alpha_val * np.eye(Z_mat.shape[1]), ZW_mat.T @ y_c)

        best_alpha = 0.20
        best_cv_mse = float("inf")
        if len(years_u) >= 2:
            for alpha in (0.01, 0.05, 0.20, 0.60, 2.0, 6.0):
                sq_errs, sq_wts = [], []
                for hold_yr in years_u:
                    tr_m = yr_arr != hold_yr
                    va_m = yr_arr == hold_yr
                    if not tr_m.any() or not va_m.any():
                        continue
                    wt = w[tr_m] / w[tr_m].sum()
                    xm = np.sum(X[tr_m] * wt[:, None], axis=0)
                    xs = np.sqrt(np.maximum(np.sum(((X[tr_m] - xm) ** 2) * wt[:, None], axis=0), 1e-10))
                    ym = float(np.sum(y[tr_m] * wt))
                    Z = (X[tr_m] - xm) / xs
                    b_std = _solve_ridge(Z, y[tr_m] - ym, wt, alpha)
                    c_raw = b_std / xs
                    ic = float(ym - np.dot(c_raw, xm))
                    pred_va = ic + X[va_m] @ c_raw
                    sq_errs.append((y[va_m] - pred_va) ** 2 * w[va_m])
                    sq_wts.append(w[va_m])
                if sq_errs:
                    cv_mse = float(np.concatenate(sq_errs).sum() / np.concatenate(sq_wts).sum())
                    if cv_mse < best_cv_mse:
                        best_cv_mse = cv_mse
                        best_alpha = alpha

        wt = w / w.sum()
        xm = np.sum(X * wt[:, None], axis=0)
        xs = np.sqrt(np.maximum(np.sum(((X - xm) ** 2) * wt[:, None], axis=0), 1e-10))
        ym = float(np.sum(y * wt))
        Z = (X - xm) / xs
        b_std = _solve_ridge(Z, y - ym, wt, best_alpha)
        coefs = b_std / xs
        intercept = float(ym - np.dot(coefs, xm))

        models[target] = {
            "parents": avail_parents,
            "intercept": float(intercept),
            "coefs": {p: float(c) for p, c in zip(avail_parents, coefs)},
        }
    return models


def _aggregate_bat_speed_lookup(
    raw_df: pd.DataFrame, max_season: int
) -> Dict[int, Tuple[float, float]]:
    """Return `{mlbam_id: (avg_bat_speed, total_swings)}` for `2024 <= Season <= max_season`."""
    if "sc_avg_bat_speed" not in raw_df.columns or "sc_swings_competitive" not in raw_df.columns:
        return {}
    sub = raw_df[
        (raw_df["Season"] >= 2024)
        & (raw_df["Season"] <= max_season)
        & pd.to_numeric(raw_df["sc_avg_bat_speed"], errors="coerce").notna()
        & (pd.to_numeric(raw_df["sc_swings_competitive"], errors="coerce").fillna(0.0) > 0.0)
    ][["mlbam_id", "sc_avg_bat_speed", "sc_swings_competitive"]].copy()
    if sub.empty:
        return {}
    sub["sc_avg_bat_speed"] = pd.to_numeric(sub["sc_avg_bat_speed"], errors="coerce")
    sub["sc_swings_competitive"] = pd.to_numeric(sub["sc_swings_competitive"], errors="coerce")
    out: Dict[int, Tuple[float, float]] = {}
    for pid, grp in sub.groupby("mlbam_id", sort=False):
        sw = grp["sc_swings_competitive"].to_numpy(dtype=float)
        bs = grp["sc_avg_bat_speed"].to_numpy(dtype=float)
        tot_sw = float(sw.sum())
        if tot_sw > 0.0:
            out[int(pid)] = (float(np.sum(bs * sw) / tot_sw), tot_sw)
    return out


def _fit_bat_speed_iso_stage2(
    prep_df: pd.DataFrame,
    centered_bat: pd.DataFrame,
    bat_env: Dict[int, Dict[str, float]],
    bat_hyper: Dict[str, dict],
    bat_fh: Dict[str, np.ndarray],
    bat_models: Dict[str, dict],
    batting_curves: dict,
    cutoff_year: int,
    pre_2015_pa_map: Dict[int, float],
) -> Tuple[float, float]:
    """
    Fit strictly causal Stage-2 OOPSY bat-speed hinge residual head on ISO
    (`co_yr` in `2024..cutoff_year-1`). Returns `(beta_lowpa, mean_hinge)`.
    """
    if cutoff_year < 2025 or "sc_avg_bat_speed" not in prep_df.columns:
        return (0.0, 1.92)

    from engine.projections.milb_translations import load_milb_batter_priors

    x_list, y_list, w_list, hinge_list = [], [], [], []
    iso_model = bat_models.get("ISO", {"intercept": 0.0, "coefs": {"ISO": 0.75}})
    for co_yr in range(2024, cutoff_year):
        bt_map = _aggregate_bat_speed_lookup(prep_df, co_yr)
        if not bt_map:
            continue
        nxt = prep_df[(prep_df["Season"] == co_yr + 1) & (prep_df["PA"] >= 100.0)][["mlbam_id", "PA", "ISO"]].dropna()
        if nxt.empty:
            continue
        pros_co = load_recent_prospect_info(co_yr, recency_years=3)
        mp_co = load_milb_batter_priors(co_yr, lookback_years=2)
        env_co = _get_target_env_anchor(bat_env, ["ISO"], cutoff_year=co_yr)
        filt_co = _run_kalman_panel(
            centered_bat[centered_bat["Season"] <= co_yr],
            list(bat_hyper.keys()), bat_hyper, "PA", cutoff_year=co_yr,
            good_signs=BATTER_GOOD_SIGN, aging_curves_group=batting_curves,
            prospect_lookup=pros_co, stab_vol=600.0, max_lookback_years=None,
            include_next_year_aging=True, fh_betas=bat_fh,
            use_bat_tools=True, prior_career_vol_map=pre_2015_pa_map,
        )
        if filt_co.empty:
            continue
        m = filt_co.merge(nxt, on="mlbam_id", suffixes=("_hat", "_next"))
        for _, r in m.iterrows():
            pid = int(r["mlbam_id"])
            if pid not in bt_map:
                continue
            avg_bs, tot_sw = bt_map[pid]
            c_pa = float(r["career_vol"])
            d_iso = iso_model["intercept"] + sum(
                c * float(r.get(f"{p}_hat", r.get(p, 0.0)) or 0.0)
                for p, c in iso_model["coefs"].items()
            )
            if c_pa < 600.0 and pid in mp_co:
                mb = mp_co[pid]
                eq_pa = float(mb.get("equiv_pa", 0.0) or 0.0)
                if eq_pa >= 25.0:
                    w_m = min(1.0, eq_pa / 220.0) * (1.0 - c_pa / (c_pa + 320.0)) * min(1.0, max(0.0, (600.0 - c_pa) / 200.0))
                    d_iso = (1.0 - w_m) * d_iso + w_m * (float(mb["ISO"]) - float(env_co["ISO"]))
            pred_iso = float(env_co["ISO"]) + d_iso
            act_iso = float(r["ISO_next"]) if "ISO_next" in r.index else float(r["ISO"])
            pa_nxt = float(r["PA_next"]) if "PA_next" in r.index else float(r["PA"])
            sw_rel = tot_sw / (tot_sw + 60.0)
            bs_shrunk = 71.5 + sw_rel * (avg_bs - 71.5)
            hinge = max(0.0, bs_shrunk - 70.0)
            lowpa_w = 1.0 - c_pa / (c_pa + 350.0)
            hinge_list.append(hinge)
            x_list.append(lowpa_w)
            y_list.append(act_iso - pred_iso)
            w_list.append(pa_nxt)

    if len(x_list) < 50:
        return (0.0, 1.92)

    w_arr = np.array(w_list, dtype=float)
    wt = w_arr / w_arr.sum()
    h_arr = np.array(hinge_list, dtype=float)
    mean_hinge = float(np.sum(h_arr * wt))
    X_feat = (h_arr - mean_hinge) * np.array(x_list, dtype=float)
    y_res = np.array(y_list, dtype=float)
    y_res = y_res - float(np.sum(y_res * wt))
    xs = float(np.sqrt(max(float(np.sum((X_feat ** 2) * wt)), 1e-10)))
    Z = (X_feat / xs)[:, None]
    sw = np.sqrt(wt)
    A = np.vstack([Z * sw[:, None], np.array([[math.sqrt(0.05)]])])
    rhs = np.concatenate([y_res * sw, np.zeros(1)])
    beta = float(lsq_linear(A, rhs, bounds=(0.0, np.inf)).x[0] / xs)
    logger.info("Fitted Stage-2 bat-speed ISO hinge (cutoff=%d, n=%d): beta=%.5f, mean_hinge=%.3f", cutoff_year, len(x_list), beta, mean_hinge)
    return (beta, mean_hinge)


# =============================================================================
# Public Entry Points (Drop-in Compatible with Marcel Batter & Pitcher Outputs)
# =============================================================================

def causal_kalman_batter_projections(
    raw_df: pd.DataFrame,
    player_names: pd.DataFrame,
    future_years: int = 15,
    cutoff_year: int = 2025,
    roster_ids: Optional[Set[int]] = None,
    use_xstats: bool = True,
    v3_wrc_y1_anchor: Optional[Dict[int, float]] = None,
) -> Optional[pd.DataFrame]:
    """Generate Era-Neutral Causal Kalman batter projections (`year_offset = 0..future_years`)."""
    from engine.configs.batter_config import BatterConfig

    curves = _load_aging_curves()
    batting_curves = curves.get("batting", {})
    min_pa_current = getattr(BatterConfig, "MIN_PA_CURRENT", 70)

    # For pre-Statcast historical backfills (< 2018), delegate cleanly to Marcel
    if cutoff_year < 2018:
        from engine.projections.projection_engine import marcel_batter_projections
        return marcel_batter_projections(
            raw_df=raw_df, player_names=player_names, future_years=future_years,
            cutoff_year=cutoff_year, roster_ids=roster_ids, use_xstats=use_xstats,
        )

    prep_df = _prepare_batter_df(raw_df)
    current_ids = set(
        prep_df[(prep_df["Season"] == cutoff_year) & (prep_df["PA"] >= min_pa_current)]["mlbam_id"].unique()
    )
    if roster_ids is not None:
        missing = roster_ids - current_ids
        if missing:
            rec_ids = set(
                prep_df[(prep_df["mlbam_id"].isin(missing)) & (prep_df["Season"] <= cutoff_year) & (prep_df["PA"] >= 1)]["mlbam_id"].unique()
            )
            current_ids |= rec_ids

    if not current_ids:
        return None

    all_cols = sorted(set(BATTER_JOINT_DAG.keys()) | {p for ps in BATTER_JOINT_DAG.values() for p in ps} | {"xwOBA"})
    # Track ALL pre-2015 MLB PA per player so pre-2015 veterans (Trout, Harper, Machado, Freeman)
    # are never misclassified as 1-season rookies when the Statcast window begins in 2015.
    pre_2015_pa_map = (
        raw_df[raw_df["Season"] < 2015]
        .groupby("mlbam_id")["PA"]
        .apply(lambda s: float(pd.to_numeric(s, errors="coerce").fillna(0.0).sum()))
        .to_dict()
    )
    statcast_era_df = prep_df[(prep_df["Season"] >= 2015) & (prep_df["Season"] <= cutoff_year)].copy()
    bat_env = _compute_season_env_means(statcast_era_df, all_cols, "PA")
    centered_bat = _center_by_season_env(statcast_era_df, all_cols, bat_env)

    max_train_co = min(cutoff_year - 1, 2024)
    cache_key = max_train_co
    if cache_key in _BATTER_FIT_CACHE:
        bat_hyper, bat_fh, bat_models = _BATTER_FIT_CACHE[cache_key]
    else:
        bat_hyper = _estimate_kalman_hyperparams(centered_bat, all_cols, "PA", min_season=2016, max_season=max_train_co + 1, min_vol=80.0)
        bat_fh = _fit_fay_herriot_priors(
            centered_bat, list(bat_hyper.keys()), "PA",
            train_end_year=max_train_co + 1, max_career_vol=600.0, min_fut_vol=100.0,
        )
        bat_models = _fit_joint_causal_models(
            centered_bat, all_cols, BATTER_JOINT_DAG, bat_hyper, "PA",
            good_signs=BATTER_GOOD_SIGN, aging_curves_group=batting_curves,
            train_cutoff_years=range(max(2016, max_train_co - 5), max_train_co + 1),
            min_next_vol=150.0, stab_vol=600.0, fh_betas=bat_fh,
            max_lookback_years=None, use_bat_tools=True,
            prior_career_vol_map=pre_2015_pa_map,
        )
        _BATTER_FIT_CACHE[cache_key] = (bat_hyper, bat_fh, bat_models)

    if cutoff_year in _BATTER_BT_STAGE2_CACHE:
        bt_stage2 = _BATTER_BT_STAGE2_CACHE[cutoff_year]
    else:
        bt_stage2 = _fit_bat_speed_iso_stage2(
            prep_df, centered_bat, bat_env, bat_hyper, bat_fh, bat_models,
            batting_curves, cutoff_year, pre_2015_pa_map,
        )
        _BATTER_BT_STAGE2_CACHE[cutoff_year] = bt_stage2

    from engine.projections.name_utils import name_key as _nk_fn
    name_to_fg = {
        _nk_fn(_safe_resolve_player_name(int(pid), player_names, raw_df)): int(pid)
        for pid in current_ids
    }
    from engine.projections.milb_translations import load_milb_batter_priors

    pros = load_recent_prospect_info(cutoff_year, recency_years=3)
    milb_bat_priors = load_milb_batter_priors(cutoff_year, lookback_years=2)
    bt_lookup = _aggregate_bat_speed_lookup(prep_df, cutoff_year) if bt_stage2[0] > 0.0 else {}

    filt = _run_kalman_panel(
        centered_bat[centered_bat["mlbam_id"].isin(current_ids)],
        list(bat_hyper.keys()), bat_hyper, "PA", cutoff_year=cutoff_year,
        good_signs=BATTER_GOOD_SIGN, aging_curves_group=batting_curves,
        prospect_lookup=pros, stab_vol=600.0, max_lookback_years=None,
        include_next_year_aging=True, fh_betas=bat_fh,
        use_bat_tools=True, prior_career_vol_map=pre_2015_pa_map,
    )
    if filt.empty:
        return None

    env_anchor = _get_target_env_anchor(bat_env, BATTER_COMPONENTS, cutoff_year=cutoff_year)
    # Dynamically calibrate env_anchor["BABIP"] so a literal 0.000 league-average hitter
    # composes to LG_WOBA (100.0 wRC+) under compose_all(), eliminating IFFB/SF/IBB drift.
    from engine.projections.stat_composition import LG_WOBA as _LG_WOBA
    for _ in range(4):
        _anc_comp = compose_all(
            k_pct=env_anchor["K%"], bb_pct=env_anchor["BB%"], hbp_pct=env_anchor["HBP%"],
            iso=env_anchor["ISO"], babip=env_anchor["BABIP"], hr_fb=env_anchor["HR/FB"],
            gb_pct=env_anchor["GB%"], ld_pct=env_anchor["LD%"], triple_share=DEFAULT_TRIPLE_SHARE,
        )
        _woba_err = _anc_comp["wOBA"] - _LG_WOBA
        if abs(_woba_err) < 1e-5:
            break
        env_anchor["BABIP"] = float(np.clip(env_anchor["BABIP"] - _woba_err / 0.56, 0.240, 0.340))
    age_step_comp = _build_aging_step_table(BATTER_COMPONENTS, batting_curves, BATTER_GOOD_SIGN)
    zero_step = np.zeros(len(BATTER_COMPONENTS), dtype=float)

    all_predictions = []
    for _, r in filt.iterrows():
        pid = int(r["mlbam_id"])
        pname = _safe_resolve_player_name(pid, player_names, raw_df)
        last_age = float(r["last_age"])
        last_season = int(r["last_season"])
        c_pa = float(r["career_vol"])

        p_hist_raw = raw_df[(raw_df["mlbam_id"] == pid) & (raw_df["Season"] <= cutoff_year) & (raw_df["PA"] >= 20)]
        if p_hist_raw.empty:
            p_hist_raw = raw_df[(raw_df["mlbam_id"] == pid) & (raw_df["Season"] <= cutoff_year)]
        career_prof = _build_batter_career_profile(p_hist_raw)
        triple_share = career_prof["triple_share"] if career_prof else DEFAULT_TRIPLE_SHARE
        rbi_rate = career_prof["rbi_rate"] if career_prof else 75.0
        r_rate = career_prof["r_rate"] if career_prof else 75.0
        base_woba = career_prof["base_woba"] if career_prof else 0.315

        # Year-1 (cutoff_year + 1) Causal DAG deviation vector & Year-0 (cutoff_year) state
        d_y1 = np.array([
            bat_models[t]["intercept"] + sum(c * float(r.get(p, 0.0) or 0.0) for p, c in bat_models[t]["coefs"].items())
            for t in BATTER_COMPONENTS
        ], dtype=float)
        d_y0 = np.array([float(r.get(f"_cur_{t}", d_y1[j])) for j, t in enumerate(BATTER_COMPONENTS)], dtype=float)
        # Revert multi-year rollouts toward the youth-aware Fay-Herriot prior (`_prior_{t}`)
        # while smoothly fading stale prospect priors toward 0.0 from 450 -> 900 career PA.
        prior_fade = float(np.clip((900.0 - c_pa) / 450.0, 0.0, 1.0))
        d_prior = np.array([
            float(r.get(f"_prior_{t}", 0.0)) * prior_fade
            for t in BATTER_COMPONENTS
        ], dtype=float)

        # Holistic Kalman-filtered xwOBA state + empirical persistent (wOBA - xwOBA) skill
        # for upstream contact-quality anchoring (k_gap = 1000 PA, calibrated on 2024-2026 OOS).
        d_xwoba_y1 = float(r.get("xwOBA", 0.0) or 0.0)
        d_xwoba_prior = float(r.get("_prior_xwOBA", 0.0) or 0.0) * prior_fade
        xwoba_age_table = _build_aging_step_table(["xwOBA"], batting_curves, BATTER_GOOD_SIGN)
        shrunk_woba_gap = 0.0
        if "wOBA" in p_hist_raw.columns and "xwOBA" in p_hist_raw.columns:
            _g_valid = p_hist_raw[
                pd.to_numeric(p_hist_raw["wOBA"], errors="coerce").notna()
                & pd.to_numeric(p_hist_raw["xwOBA"], errors="coerce").notna()
                & (pd.to_numeric(p_hist_raw["PA"], errors="coerce").fillna(0.0) > 0.0)
            ]
            if not _g_valid.empty:
                _gpa = pd.to_numeric(_g_valid["PA"], errors="coerce").to_numpy(dtype=float)
                _gw = pd.to_numeric(_g_valid["wOBA"], errors="coerce").to_numpy(dtype=float)
                if "Team" in _g_valid.columns:
                    _pfs = _g_valid["Team"].astype(str).map(get_park_factor).fillna(1.0).to_numpy(dtype=float)
                    _gw = _gw - WOBA_SCALE * LG_RUNS_PER_PA * (_pfs - 1.0)
                _gx = pd.to_numeric(_g_valid["xwOBA"], errors="coerce").to_numpy(dtype=float)
                _tot_gpa = float(_gpa.sum())
                if _tot_gpa > 0.0:
                    _raw_gap = float(np.clip(np.sum((_gw - _gx) * _gpa) / _tot_gpa, -0.025, 0.025))
                    shrunk_woba_gap = (_tot_gpa / (_tot_gpa + 1000.0)) * _raw_gap

        # Output-level Bayesian blend with empirical Ridge+GBDT MiLB->MLB batting ensemble
        # for early-career MLB hitters (< 600 career MLB PA), replacing the weak FV-only
        # prior without double-regression.
        if c_pa < 600.0 and pid in milb_bat_priors:
            mb = milb_bat_priors[pid]
            eq_pa = float(mb.get("equiv_pa", 0.0) or 0.0)
            if eq_pa >= 25.0:
                milb_conf = min(1.0, eq_pa / 220.0)
                mlb_unproven = 1.0 - (c_pa / (c_pa + 320.0))
                tail_fade = min(1.0, max(0.0, (600.0 - c_pa) / 200.0))
                w_milb = milb_conf * mlb_unproven * tail_fade
                for stat_name in ("BB%", "K%", "ISO"):
                    s_idx = BATTER_COMPONENTS.index(stat_name)
                    d_milb = float(mb[stat_name]) - float(env_anchor[stat_name])
                    d_y1[s_idx] = (1.0 - w_milb) * d_y1[s_idx] + w_milb * d_milb
                    d_y0[s_idx] = (1.0 - w_milb) * d_y0[s_idx] + w_milb * d_milb
                    d_prior[s_idx] = (1.0 - w_milb) * d_prior[s_idx] + w_milb * d_milb

        # Stage-2 OOPSY bat-speed hinge residual on ISO (strictly causal 2024+, low-PA weighted)
        if bt_stage2[0] > 0.0 and pid in bt_lookup:
            _avg_bs, _tot_sw = bt_lookup[pid]
            _sw_rel = _tot_sw / (_tot_sw + 60.0)
            _bs_shrunk = 71.5 + _sw_rel * (_avg_bs - 71.5)
            _hinge_c = max(0.0, _bs_shrunk - 70.0) - bt_stage2[1]
            _lowpa_w = 1.0 - c_pa / (c_pa + 350.0)
            _d_iso_bt = bt_stage2[0] * _hinge_c * _lowpa_w
            _iso_idx = BATTER_COMPONENTS.index("ISO")
            d_y1[_iso_idx] += _d_iso_bt
            d_y0[_iso_idx] += _d_iso_bt
            d_prior[_iso_idx] += _d_iso_bt

        # Epistemic annual persistence factor for horizons >= 2:
        # Low-sample FV <= 45 / unranked batters revert faster (0.78 -> 0.985) toward
        # their ~99 wRC+ prior, matching empirical -48% sophomore fade on hot-start rookies.
        _p_fv = float((pros.get(pid) or {}).get("fv", 0.0) or 0.0)
        if c_pa < 600.0 and _p_fv <= 45.0:
            epistemic_keep = 0.780 + 0.205 * float(np.clip(c_pa / 1500.0, 0.0, 1.0))
        else:
            epistemic_keep = 0.850 + 0.135 * float(np.clip(c_pa / 1500.0, 0.0, 1.0))

        xwoba_anchor_w = 0.35 * float(np.clip(c_pa / 400.0, 0.0, 1.0))
        # Optional V3 Model A coherent Year-1 ICDF Mean wRC+ anchor:
        # compute a single constant player-level wOBA offset from Year-1 composed wOBA
        # and apply it upstream of compose_all() across year_offset = 0..future_years
        # so AVG/OBP/SLG/HR/wOBA/wRC+ stay 100% consistent with zero Year 0->1 kink.
        v3_woba_offset = 0.0
        if v3_wrc_y1_anchor and pid in v3_wrc_y1_anchor and pd.notna(v3_wrc_y1_anchor[pid]):
            _p1 = {}
            for j, stat in enumerate(BATTER_COMPONENTS):
                _v = env_anchor[stat] + float(d_y1[j])
                if stat in BATTER_BOUNDS:
                    _v = float(np.clip(_v, BATTER_BOUNDS[stat][0], BATTER_BOUNDS[stat][1]))
                _p1[stat] = _v
            if 1.0 - _p1["GB%"] - _p1["LD%"] < 0.10:
                _tot = _p1["GB%"] + _p1["LD%"]
                if _tot > 0:
                    _p1["GB%"] = _p1["GB%"] / _tot * 0.90
                    _p1["LD%"] = _p1["LD%"] / _tot * 0.90
            _c1 = compose_all(
                k_pct=_p1["K%"], bb_pct=_p1["BB%"], hbp_pct=_p1["HBP%"],
                iso=_p1["ISO"], babip=_p1["BABIP"], hr_fb=_p1["HR/FB"],
                gb_pct=_p1["GB%"], ld_pct=_p1["LD%"], triple_share=triple_share,
            )
            if xwoba_anchor_w > 0.01:
                _tw = _LG_WOBA + d_xwoba_y1 + shrunk_woba_gap
                _wg = float(np.clip(_tw - _c1["wOBA"], -0.045, 0.045))
                if abs(_wg) > 1e-4:
                    _adj = xwoba_anchor_w * _wg
                    _p1["ISO"] = float(np.clip(_p1["ISO"] + (0.60 * _adj) / 0.85, BATTER_BOUNDS["ISO"][0], BATTER_BOUNDS["ISO"][1]))
                    _p1["BABIP"] = float(np.clip(_p1["BABIP"] + (0.40 * _adj) / 0.56, BATTER_BOUNDS["BABIP"][0], BATTER_BOUNDS["BABIP"][1]))
                    _c1 = compose_all(
                        k_pct=_p1["K%"], bb_pct=_p1["BB%"], hbp_pct=_p1["HBP%"],
                        iso=_p1["ISO"], babip=_p1["BABIP"], hr_fb=_p1["HR/FB"],
                        gb_pct=_p1["GB%"], ld_pct=_p1["LD%"], triple_share=triple_share,
                    )
            _v3_target_woba = _LG_WOBA + ((float(v3_wrc_y1_anchor[pid]) - 100.0) / 100.0) * 1.238 * 0.118
            v3_woba_offset = float(np.clip(_v3_target_woba - _c1["wOBA"], -0.055, 0.055))

        d_running = d_y1.copy()
        d_xwoba_run = d_xwoba_y1
        for year_offset in range(0, future_years + 1):
            proj_year = cutoff_year + year_offset
            proj_age = last_age + (cutoff_year - last_season) + year_offset

            if year_offset == 0:
                d_cur = 0.55 * d_y0 + 0.45 * d_y1
                d_xw_cur = d_xwoba_y1
            elif year_offset == 1:
                d_cur = d_y1
                d_xw_cur = d_xwoba_y1
            else:
                d_running = d_prior + epistemic_keep * (d_running - d_prior) + age_step_comp.get(int(round(proj_age)), zero_step)
                d_cur = d_running
                xw_step = float(xwoba_age_table.get(int(round(proj_age)), np.zeros(1))[0])
                d_xwoba_run = d_xwoba_prior + epistemic_keep * (d_xwoba_run - d_xwoba_prior) + xw_step
                d_xw_cur = d_xwoba_run

            projected = {}
            for j, stat in enumerate(BATTER_COMPONENTS):
                val = env_anchor[stat] + float(d_cur[j])
                if stat in BATTER_BOUNDS:
                    lo, hi = BATTER_BOUNDS[stat]
                    val = float(np.clip(val, lo, hi))
                projected[stat] = val

            gb, ld = projected["GB%"], projected["LD%"]
            if 1.0 - gb - ld < 0.10:
                tot = gb + ld
                if tot > 0:
                    projected["GB%"] = gb / tot * 0.90
                    projected["LD%"] = ld / tot * 0.90

            composed = compose_all(
                k_pct=projected["K%"],
                bb_pct=projected["BB%"],
                hbp_pct=projected["HBP%"],
                iso=projected["ISO"],
                babip=projected["BABIP"],
                hr_fb=projected["HR/FB"],
                gb_pct=projected["GB%"],
                ld_pct=projected["LD%"],
                triple_share=triple_share,
            )
            # Upstream holistic xwOBA anchor: nudge ISO (60%) and BABIP (40%) upstream of
            # compose_all() so AVG, OBP, SLG, HR, wOBA, and wRC+ stay 100% self-consistent.
            if xwoba_anchor_w > 0.01:
                target_woba = _LG_WOBA + d_xw_cur + shrunk_woba_gap
                woba_gap = float(np.clip(target_woba - composed["wOBA"], -0.045, 0.045))
                if abs(woba_gap) > 1e-4:
                    adj = xwoba_anchor_w * woba_gap
                    lo_iso, hi_iso = BATTER_BOUNDS["ISO"]
                    lo_bab, hi_bab = BATTER_BOUNDS["BABIP"]
                    projected["ISO"] = float(np.clip(projected["ISO"] + (0.60 * adj) / 0.85, lo_iso, hi_iso))
                    projected["BABIP"] = float(np.clip(projected["BABIP"] + (0.40 * adj) / 0.56, lo_bab, hi_bab))
                    composed = compose_all(
                        k_pct=projected["K%"],
                        bb_pct=projected["BB%"],
                        hbp_pct=projected["HBP%"],
                        iso=projected["ISO"],
                        babip=projected["BABIP"],
                        hr_fb=projected["HR/FB"],
                        gb_pct=projected["GB%"],
                        ld_pct=projected["LD%"],
                        triple_share=triple_share,
                    )
            # Apply V3 Model A coherent Year-1 ICDF Mean wRC+ offset upstream of compose_all()
            if abs(v3_woba_offset) > 1e-4:
                lo_iso, hi_iso = BATTER_BOUNDS["ISO"]
                lo_bab, hi_bab = BATTER_BOUNDS["BABIP"]
                projected["ISO"] = float(np.clip(projected["ISO"] + (0.60 * v3_woba_offset) / 0.85, lo_iso, hi_iso))
                projected["BABIP"] = float(np.clip(projected["BABIP"] + (0.40 * v3_woba_offset) / 0.56, lo_bab, hi_bab))
                composed = compose_all(
                    k_pct=projected["K%"],
                    bb_pct=projected["BB%"],
                    hbp_pct=projected["HBP%"],
                    iso=projected["ISO"],
                    babip=projected["BABIP"],
                    hr_fb=projected["HR/FB"],
                    gb_pct=projected["GB%"],
                    ld_pct=projected["LD%"],
                    triple_share=triple_share,
                )
            proj_woba = composed["wOBA"]
            woba_ratio = float(np.clip(proj_woba / base_woba, 0.50, 1.50)) if base_woba > 0.15 else 1.0

            all_predictions.append({
                "Name": pname,
                "mlbam_id": pid,
                "Year": proj_year,
                "Age": proj_age,
                "PA": 650,
                "K%": projected["K%"],
                "BB%": projected["BB%"],
                "HBP%": projected["HBP%"],
                "ISO": projected["ISO"],
                "BABIP": projected["BABIP"],
                "HR/FB": projected["HR/FB"],
                "GB%": projected["GB%"],
                "LD%": projected["LD%"],
                "AVG": composed["AVG"],
                "OBP": composed["OBP"],
                "SLG": composed["SLG"],
                "wOBA": proj_woba,
                "wRC+": composed["wRC+"],
                "FB%": composed["FB%"],
                "HR": composed["HR"],
                "2B": composed["2B"],
                "3B": composed["3B"],
                "1B": composed["1B"],
                "H": composed["H"],
                "RBI": max(0.0, rbi_rate * woba_ratio),
                "R": max(0.0, r_rate * woba_ratio),
                "HBP": composed["HBP"],
            })

    if not all_predictions:
        return None

    output_cols = [
        "Name", "mlbam_id", "Year", "Age", "PA",
        "BB%", "K%", "AVG", "OBP", "SLG", "wOBA",
        "HR", "2B", "3B", "RBI", "R", "HBP",
        "ISO", "BABIP", "HR/FB", "GB%", "LD%", "FB%",
        "HBP%", "wRC+", "1B", "H",
    ]
    res = pd.DataFrame(all_predictions)
    res = res[[c for c in output_cols if c in res.columns]].sort_values(["Name", "Year"])
    logger.info(
        "Causal Kalman batting: %d rows for %d batters (cutoff=%d, avg wOBA=%.3f)",
        len(res), res["mlbam_id"].nunique(), cutoff_year, res["wOBA"].mean(),
    )
    return res


def causal_kalman_pitcher_projections(
    raw_df: pd.DataFrame,
    player_names: pd.DataFrame,
    future_years: int = 15,
    cutoff_year: int = 2025,
    roster_ids: Optional[Set[int]] = None,
) -> Optional[pd.DataFrame]:
    """Generate Era-Neutral Causal Kalman pitcher projections (`year_offset = 0..future_years`)."""
    from engine.configs.pitcher_rp_config import PitcherRPConfig
    from engine.configs.pitcher_sp_config import PitcherSPConfig

    if cutoff_year < 2019:
        from engine.projections.projection_engine import marcel_pitcher_projections
        return marcel_pitcher_projections(
            raw_df=raw_df, player_names=player_names, future_years=future_years,
            cutoff_year=cutoff_year, roster_ids=roster_ids,
        )

    curves = _load_aging_curves()
    pitching_curves = curves.get("pitching", {})
    sp_min_ip = getattr(PitcherSPConfig, "MIN_IP_CURRENT", 25)
    rp_min_ip = getattr(PitcherRPConfig, "MIN_IP_CURRENT", 15)

    prep_df = _prepare_pitcher_df(raw_df)
    pitchers_cur = prep_df[prep_df["Season"] == cutoff_year]
    pitchers_prev = prep_df[prep_df["Season"] == cutoff_year - 1]

    player_roles: Dict[int, str] = {}
    qualifying_ids: Set[int] = set()

    for frame in (pitchers_cur, pitchers_prev):
        if frame.empty or "GS" not in frame.columns or "G" not in frame.columns:
            continue
        for pid in frame["mlbam_id"].unique():
            if int(pid) in player_roles:
                continue
            pdata = frame[frame["mlbam_id"] == pid]
            tot_g = float(pdata["G"].sum())
            tot_gs = float(pdata["GS"].sum())
            tot_ip = float(pdata["IP"].sum())
            if tot_g <= 0:
                continue
            gs_rate = tot_gs / tot_g
            is_starter = (gs_rate >= 0.5) or (gs_rate >= 0.40 and tot_gs >= 10 and tot_ip >= 60.0)
            if is_starter and tot_ip >= sp_min_ip:
                player_roles[int(pid)] = "SP"
                qualifying_ids.add(int(pid))
            elif (not is_starter) and tot_ip >= rp_min_ip:
                player_roles[int(pid)] = "RP"
                qualifying_ids.add(int(pid))

    primary_batter_ids = _get_primary_batter_ids(cutoff_year)
    if roster_ids is not None:
        for pid in (roster_ids - qualifying_ids):
            if int(pid) in player_roles:
                continue
            phist = prep_df[(prep_df["mlbam_id"] == pid) & (prep_df["Season"] <= cutoff_year) & (prep_df["IP"] >= 1.0)]
            if phist.empty:
                continue
            if int(pid) in primary_batter_ids:
                if float(phist["IP"].max() or 0.0) < 15.0 and float(phist["GS"].max() or 0.0) < 1.0:
                    continue
            last = phist.sort_values("Season").iloc[-1]
            if float(last["G"]) > 0:
                gs_r_last = float(last["GS"]) / float(last["G"])
                is_sp_last = (gs_r_last >= 0.5) or (gs_r_last >= 0.40 and float(last["GS"]) >= 10 and float(last["IP"]) >= 60.0)
                player_roles[int(pid)] = "SP" if is_sp_last else "RP"
                qualifying_ids.add(int(pid))

    for pid in list(player_roles.keys()):
        if int(pid) in primary_batter_ids:
            ph = prep_df[(prep_df["mlbam_id"] == pid) & (prep_df["Season"] <= cutoff_year)]
            if float(ph["IP"].max() or 0.0) < 15.0 and float(ph["GS"].max() or 0.0) < 1.0:
                player_roles.pop(pid, None)
                qualifying_ids.discard(pid)

    if not player_roles:
        return None

    all_cols = sorted(
        set(PITCHER_JOINT_DAG.keys())
        | {p for ps in PITCHER_JOINT_DAG.values() for p in ps}
        | {"SIERA", "xERA", "FIP"}
    )
    pit_recent = prep_df[(prep_df["Season"] >= 2015) & (prep_df["Season"] <= cutoff_year)].copy()
    is_sp_row = pit_recent["GS"] >= pit_recent["G"] * 0.5
    sp_env = _compute_season_env_means(pit_recent[is_sp_row], all_cols, "IP")
    rp_env = _compute_season_env_means(pit_recent[~is_sp_row], all_cols, "IP")
    centered_pit = pd.concat([
        _center_by_season_env(pit_recent[is_sp_row], all_cols, sp_env),
        _center_by_season_env(pit_recent[~is_sp_row], all_cols, rp_env),
    ], ignore_index=True)

    max_train_co = min(cutoff_year - 1, 2024)
    if max_train_co in _PITCHER_FIT_CACHE:
        sp_hyper, rp_hyper, sp_fh, rp_fh, sp_models, rp_models = _PITCHER_FIT_CACHE[max_train_co]
    else:
        sp_hyper = _estimate_kalman_hyperparams(
            centered_pit[centered_pit["GS"] >= centered_pit["G"] * 0.5],
            all_cols, "IP", min_season=2017, max_season=max_train_co + 1, min_vol=40.0,
        )
        rp_hyper = _estimate_kalman_hyperparams(
            centered_pit[centered_pit["GS"] < centered_pit["G"] * 0.5],
            all_cols, "IP", min_season=2017, max_season=max_train_co + 1, min_vol=20.0,
        )
        sp_fh = _fit_fay_herriot_priors(
            centered_pit, list(sp_hyper.keys()), "IP",
            train_end_year=max_train_co + 1, max_career_vol=150.0, min_fut_vol=40.0, role_filter="SP",
        )
        rp_fh = _fit_fay_herriot_priors(
            centered_pit, list(rp_hyper.keys()), "IP",
            train_end_year=max_train_co + 1, max_career_vol=70.0, min_fut_vol=20.0, role_filter="RP",
        )
        sp_models = _fit_joint_causal_models(
            centered_pit, all_cols, PITCHER_JOINT_DAG, sp_hyper, "IP",
            good_signs=PITCHER_GOOD_SIGN, aging_curves_group=pitching_curves,
            train_cutoff_years=range(max(2017, max_train_co - 5), max_train_co + 1),
            min_next_vol=50.0, stab_vol=150.0, role_filter="SP", fh_betas=sp_fh,
        )
        rp_models = _fit_joint_causal_models(
            centered_pit, all_cols, PITCHER_JOINT_DAG, rp_hyper, "IP",
            good_signs=PITCHER_GOOD_SIGN, aging_curves_group=pitching_curves,
            train_cutoff_years=range(max(2017, max_train_co - 5), max_train_co + 1),
            min_next_vol=25.0, stab_vol=70.0, role_filter="RP", fh_betas=rp_fh,
        )
        _PITCHER_FIT_CACHE[max_train_co] = (sp_hyper, rp_hyper, sp_fh, rp_fh, sp_models, rp_models)

    from engine.projections.milb_translations import load_milb_pitcher_priors

    pros = load_recent_prospect_info(cutoff_year + 1, recency_years=3)
    milb_priors = load_milb_pitcher_priors(cutoff_year, lookback_years=2)
    target_ids = set(player_roles.keys())
    sub_pit = centered_pit[centered_pit["mlbam_id"].isin(target_ids)]

    anchor_cols = PITCHER_COMPONENTS + ["SIERA", "xERA", "FIP"]
    sp_anchor = _get_target_env_anchor(sp_env, anchor_cols, cutoff_year=cutoff_year)
    rp_anchor = _get_target_env_anchor(rp_env, anchor_cols, cutoff_year=cutoff_year)

    filt_sp = _run_kalman_panel(
        sub_pit, list(sp_hyper.keys()), sp_hyper, "IP", cutoff_year=cutoff_year,
        good_signs=PITCHER_GOOD_SIGN, aging_curves_group=pitching_curves,
        prospect_lookup=pros, stab_vol=150.0, include_next_year_aging=True,
        fh_betas=sp_fh, milb_priors=milb_priors, env_anchor=sp_anchor,
    ).set_index("mlbam_id")
    filt_rp = _run_kalman_panel(
        sub_pit, list(rp_hyper.keys()), rp_hyper, "IP", cutoff_year=cutoff_year,
        good_signs=PITCHER_GOOD_SIGN, aging_curves_group=pitching_curves,
        prospect_lookup=pros, stab_vol=70.0, include_next_year_aging=True,
        fh_betas=rp_fh, milb_priors=milb_priors, env_anchor=rp_anchor,
    ).set_index("mlbam_id")
    age_step_pit = _build_aging_step_table(PITCHER_COMPONENTS, pitching_curves, PITCHER_GOOD_SIGN)
    zero_step = np.zeros(len(PITCHER_COMPONENTS), dtype=float)

    all_predictions = []
    for pid, role in player_roles.items():
        if pid not in filt_sp.index and pid not in filt_rp.index:
            continue
        r = filt_sp.loc[pid] if (role == "SP" and pid in filt_sp.index) else filt_rp.loc[pid]
        models = sp_models if role == "SP" else rp_models
        anc = sp_anchor if role == "SP" else rp_anchor

        pname = _safe_resolve_player_name(pid, player_names, raw_df)
        last_age = float(r["last_age"])
        last_season = int(r["last_season"])
        c_ip = float(r["career_vol"])

        p_hist_raw = prep_df[(prep_df["mlbam_id"] == pid) & (prep_df["Season"] <= cutoff_year) & (prep_df["IP"] >= 5.0)]
        if p_hist_raw.empty:
            p_hist_raw = prep_df[(prep_df["mlbam_id"] == pid) & (prep_df["Season"] <= cutoff_year)]

        era_fip_gap = _compute_career_era_fip_gap_marcel(p_hist_raw)

        d_y1 = np.array([
            models[t]["intercept"] + sum(c * float(r.get(p, 0.0) or 0.0) for p, c in models[t]["coefs"].items())
            for t in PITCHER_COMPONENTS
        ], dtype=float)
        d_y0 = np.array([float(r.get(f"_cur_{t}", d_y1[j])) for j, t in enumerate(PITCHER_COMPONENTS)], dtype=float)
        d_prior = np.array([float(r.get(f"_prior_{t}", 0.0)) for t in PITCHER_COMPONENTS], dtype=float)

        # Holistic run-prevention anchor (SIERA / xERA / FIP) with safe renormalization
        hol_terms = [
            (0.55, "SIERA"),
            (0.30, "xERA"),
            (0.15, "FIP"),
        ]
        hol_num = 0.0
        hol_den = 0.0
        for hw, hcol in hol_terms:
            base_v = float(anc.get(hcol, 0.0) or 0.0)
            if base_v > 1.0:
                hol_num += hw * (base_v + float(r.get(hcol, 0.0) or 0.0))
                hol_den += hw
        hol_y1 = (hol_num / hol_den) if hol_den > 0 else float(anc.get("FIP", 4.15) or 4.15)

        # RP -> SP conversion penalty: relievers who convert to starting lose velocity
        # and face lineups 2nd/3rd time through (+~0.42 FIP vs their trailing RP baseline).
        if role == "SP" and not p_hist_raw.empty and "GS" in p_hist_raw.columns and "G" in p_hist_raw.columns:
            prior_3 = p_hist_raw[(p_hist_raw["Season"] < cutoff_year) & (p_hist_raw["Season"] >= cutoff_year - 3)]
            if len(prior_3) >= 2:
                tot_prior_ip = float(prior_3["IP"].sum())
                rp_prior_ip = float(prior_3.loc[prior_3["GS"] < prior_3["G"] * 0.5, "IP"].sum())
                if tot_prior_ip >= 60.0 and (rp_prior_ip / tot_prior_ip) >= 0.75:
                    k_idx = PITCHER_COMPONENTS.index("K%")
                    bb_idx = PITCHER_COMPONENTS.index("BB%")
                    d_y1[k_idx] -= 0.025
                    d_y1[bb_idx] += 0.008
                    hol_y1 += 0.42

        # Output-level Bayesian blend with empirical Ridge+GBDT MiLB->MLB ensemble
        # for low-sample MLB pitchers (< 250 career MLB IP). Replaces the weak FV-only
        # prior (OOS r=0.03) with the MiLB ensemble (OOS r=0.515 on K%) in proportion
        # to how little real MLB IP the pitcher has accumulated, avoiding double-regression.
        if c_ip < 250.0 and pid in milb_priors:
            mp = milb_priors[pid]
            eq_ip = float(mp.get("equiv_ip", 0.0) or 0.0)
            if eq_ip >= 6.0:
                milb_conf = min(1.0, eq_ip / 45.0)
                mlb_unproven = 1.0 - (c_ip / (c_ip + 110.0))
                tail_fade = min(1.0, max(0.0, (250.0 - c_ip) / 100.0))
                w_milb = milb_conf * mlb_unproven * tail_fade
                k_idx = PITCHER_COMPONENTS.index("K%")
                bb_idx = PITCHER_COMPONENTS.index("BB%")
                hrfb_idx = PITCHER_COMPONENTS.index("HR/FB")

                dk_milb = float(mp["K%"]) - float(anc["K%"])
                dbb_milb = float(mp["BB%"]) - float(anc["BB%"])
                d_y1[k_idx] = (1.0 - w_milb) * d_y1[k_idx] + w_milb * dk_milb
                d_y0[k_idx] = (1.0 - w_milb) * d_y0[k_idx] + w_milb * dk_milb
                d_prior[k_idx] = (1.0 - w_milb) * d_prior[k_idx] + w_milb * dk_milb

                d_y1[bb_idx] = (1.0 - w_milb) * d_y1[bb_idx] + w_milb * dbb_milb
                d_y0[bb_idx] = (1.0 - w_milb) * d_y0[bb_idx] + w_milb * dbb_milb
                d_prior[bb_idx] = (1.0 - w_milb) * d_prior[bb_idx] + w_milb * dbb_milb

                # Convert MiLB MLE HR/9 into implied HR/FB delta and reconstruct MiLB FIP
                fb_cur = float(np.clip(anc["FB%"] + d_y1[PITCHER_COMPONENTS.index("FB%")], 0.20, 0.55))
                hbp_cur = float(np.clip(anc["HBP%"] + d_y1[PITCHER_COMPONENTS.index("HBP%")], 0.003, 0.025))
                babip_cur = float(np.clip(anc["BABIP"] + d_y1[PITCHER_COMPONENTS.index("BABIP")], 0.25, 0.34))
                bip_m = max(1.0 - float(mp["K%"]) - float(mp["BB%"]) - hbp_cur, 0.25)
                bf_m = _derive_bf_per_ip(float(mp["K%"]), float(mp["BB%"]), hbp_cur, float(mp["HR/9"]) / 38.0, babip_cur)
                hrfb_milb = float(np.clip(float(mp["HR/9"]) / max(9.0 * bf_m * fb_cur * bip_m, 0.1), 0.05, 0.20))
                dhrfb_milb = hrfb_milb - float(anc["HR/FB"])
                d_y1[hrfb_idx] = (1.0 - w_milb) * d_y1[hrfb_idx] + w_milb * dhrfb_milb
                d_y0[hrfb_idx] = (1.0 - w_milb) * d_y0[hrfb_idx] + w_milb * dhrfb_milb
                d_prior[hrfb_idx] = (1.0 - w_milb) * d_prior[hrfb_idx] + w_milb * dhrfb_milb

                fip_milb = float(_reconstruct_fip(float(mp["K%"]), float(mp["BB%"]), hbp_cur, hrfb_milb, fb_cur, bf_m))
                hol_y1 = (1.0 - w_milb) * hol_y1 + w_milb * fip_milb

        # Compute Year-1 SIERA for reliever gmLI projection
        gb1, fb1, _ = _normalize_batted_ball(
            anc["GB%"] + d_y1[PITCHER_COMPONENTS.index("GB%")],
            anc["FB%"] + d_y1[PITCHER_COMPONENTS.index("FB%")],
            anc["LD%"] + d_y1[PITCHER_COMPONENTS.index("LD%")],
        )
        siera_y1 = float(_reconstruct_siera(
            float(np.clip(anc["K%"] + d_y1[0], 0.08, 0.48)),
            float(np.clip(anc["BB%"] + d_y1[1], 0.02, 0.20)),
            gb1,
        ))
        gmli_y1 = _project_reliever_gmli(p_hist_raw, siera_y1) if role == "RP" else 1.0

        stab_ref = 350.0 if role == "SP" else 140.0
        epistemic_keep = 0.850 + 0.135 * float(np.clip(c_ip / stab_ref, 0.0, 1.0))

        d_running = d_y1.copy()
        for year_offset in range(0, future_years + 1):
            proj_year = cutoff_year + year_offset
            proj_age = last_age + (cutoff_year - last_season) + year_offset

            if year_offset == 0:
                d_cur = 0.55 * d_y0 + 0.45 * d_y1
            elif year_offset == 1:
                d_cur = d_y1
            else:
                d_running = d_prior + epistemic_keep * (d_running - d_prior) + age_step_pit.get(int(round(proj_age)), zero_step)
                d_cur = d_running

            projected = {}
            for j, stat in enumerate(PITCHER_COMPONENTS):
                val = anc[stat] + float(d_cur[j])
                if stat in PITCHER_BOUNDS:
                    lo, hi = PITCHER_BOUNDS[stat]
                    val = float(np.clip(val, lo, hi))
                projected[stat] = val

            gb, fb, ld = _normalize_batted_ball(projected["GB%"], projected["FB%"], projected["LD%"])
            projected["GB%"], projected["FB%"], projected["LD%"] = gb, fb, ld

            bip_rate = max(1.0 - projected["K%"] - projected["BB%"] - projected["HBP%"], 0.20)
            hr_pct = projected["HR/FB"] * projected["FB%"] * bip_rate
            bf_per_ip = _derive_bf_per_ip(
                projected["K%"], projected["BB%"], projected["HBP%"], hr_pct, projected["BABIP"]
            )
            fip_comp = _reconstruct_fip(
                projected["K%"], projected["BB%"], projected["HBP%"],
                projected["HR/FB"], projected["FB%"], bf_per_ip,
            )

            # Blend 25% toward holistic botERA/SIERA/xERA anchor (decayed with horizon)
            hol_w = 0.25 * (epistemic_keep ** max(0, year_offset - 1))
            fip_aging_shift = fip_comp - _reconstruct_fip(
                float(np.clip(anc["K%"] + d_y1[0], 0.08, 0.48)),
                float(np.clip(anc["BB%"] + d_y1[1], 0.02, 0.20)),
                float(np.clip(anc["HBP%"] + d_y1[2], 0.002, 0.03)),
                float(np.clip(anc["HR/FB"] + d_y1[4], 0.04, 0.22)),
                fb1,
                bf_per_ip,
            )
            fip = float((1.0 - hol_w) * fip_comp + hol_w * (hol_y1 + max(0.0, fip_aging_shift)))
            era = float(np.clip(fip + era_fip_gap, 0.5, 10.0))
            siera = float(_reconstruct_siera(projected["K%"], projected["BB%"], projected["GB%"]))

            if role == "RP":
                decay_steps = max(0, year_offset - 1)
                proj_gmli = float(np.clip(1.08 + (gmli_y1 - 1.08) * (0.88 ** decay_steps), 0.55, 2.00))
            else:
                proj_gmli = 1.0

            all_predictions.append({
                "Name": pname,
                "Year": proj_year,
                "Age": proj_age,
                "Role": role,
                "mlbam_id": pid,
                "K%": projected["K%"],
                "BB%": projected["BB%"],
                "HBP%": projected["HBP%"],
                "BABIP": projected["BABIP"],
                "FIP": fip,
                "ERA": era,
                "GB%": projected["GB%"],
                "FB%": projected["FB%"],
                "HR/FB": projected["HR/FB"],
                "SIERA": siera,
                "LD%": projected["LD%"],
                "K/9": projected["K%"] * bf_per_ip * 9.0,
                "BB/9": projected["BB%"] * bf_per_ip * 9.0,
                "HR/9": hr_pct * bf_per_ip * 9.0,
                "gmLI": round(proj_gmli, 3),
            })

    if not all_predictions:
        return None

    res = pd.DataFrame(all_predictions).sort_values(["Name", "Year"])
    logger.info(
        "Causal Kalman pitching: %d rows for %d pitchers (cutoff=%d, avg FIP=%.2f)",
        len(res), res["mlbam_id"].nunique(), cutoff_year, res["FIP"].mean(),
    )
    return res
