"""
Empirical Value-Scaled Career-Path Uncertainty Calibration (`upside_calibration.json`)
======================================================================================

Replaces hand-tuned Monte Carlo uncertainty rules (`elite_sigma_boost`, `mvp_peak_mult`,
`rebound_gap`, and ad-hoc FV ceilings) with L2-regularized Quantile Regression models
fit directly on 2014–2025 MLB multi-year **value-scaled production (`W_econ`)** outcomes.

For each role (`Batter`, `SP`, `RP`), fits:
  1. `q10` (downside 10th-percentile residual) -> `sigma_down(x) = max(floor, -q10(x) / 1.2816)`
  2. `q90` (upside 90th-percentile residual)   -> `sigma_up(x)   = max(floor,  q90(x) / 1.2816)`
  3. `w_perm(age, career_vol)` — empirical permanent true-talent variance share estimated
     directly from multi-year cross-season residual correlation `Corr(r_{t+1}, r_{t+3})`.

Validates strictly out-of-sample (Train: 2014–2019 -> Test: 2020–2022, realized 2021–2026)
before writing final coefficients to `data/generated/upside_calibration.json`.
"""

from __future__ import annotations

import json
import math
import sqlite3
import sys
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
from scipy.optimize import minimize

SCRIPT_DIR = Path(__file__).resolve().parent
AUTO_TRAIN_DIR = SCRIPT_DIR.parent
ROOT_DIR = AUTO_TRAIN_DIR.parent
if str(AUTO_TRAIN_DIR) not in sys.path:
    sys.path.insert(0, str(AUTO_TRAIN_DIR))

from core.id_crosswalk import get_crosswalk, parse_fv_grade
from value_determination.config import Config

DATA_DIR = ROOT_DIR / "data"
BAT_CSV = DATA_DIR / "historic_mlb" / "mlb_batting_data_1950_2025.csv"
PIT_CSV = DATA_DIR / "historic_mlb" / "mlb_pitching_data_1950_2025.csv"
DB_PATH = ROOT_DIR / "web-app" / "backend" / "longball_local.db"
OUT_JSON = DATA_DIR / "generated" / "upside_calibration.json"

Z_90 = 1.2815515655446004  # Phi^{-1}(0.90)
COVID_SCALE = 162.0 / 60.0

FEATURE_NAMES = [
    "intercept",
    "proj_wecon",
    "youth",
    "unproven",
    "peak_fv_z",
    "quality",
    "youth_fv_quality",
    "peak3_gap",
]


def _load_peak_fv_by_year() -> Dict[int, List[Tuple[int, float]]]:
    """Load `(year, fv_num)` records per `IDfg` from SQLite `prospects` (strictly causal lookup)."""
    mlbam_to_fg, _ = get_crosswalk()
    out: Dict[int, List[Tuple[int, float]]] = {}
    if not DB_PATH.exists():
        return out
    conn = sqlite3.connect(str(DB_PATH))
    df = pd.read_sql("SELECT mlbam_id, fg_id, year, fv FROM prospects WHERE fv IS NOT NULL", conn)
    conn.close()
    for _, r in df.iterrows():
        fv = parse_fv_grade(r["fv"])
        if fv is None:
            continue
        idfg = None
        if pd.notna(r["fg_id"]) and str(r["fg_id"]).isdigit():
            idfg = int(r["fg_id"])
        elif pd.notna(r["mlbam_id"]):
            idfg = mlbam_to_fg.get(int(r["mlbam_id"]))
        if idfg is not None and pd.notna(r["year"]):
            out.setdefault(int(idfg), []).append((int(r["year"]), float(fv)))
    return out


def _causal_peak_fv(fv_map: Dict[int, List[Tuple[int, float]]], idfg: int, as_of_year: int) -> float:
    recs = fv_map.get(idfg)
    if not recs:
        return 0.0
    valid = [fv for yr, fv in recs if yr <= as_of_year]
    return max(valid) if valid else 0.0


def _compute_batter_wecon(df: pd.DataFrame) -> pd.Series:
    """Value-scaled batter production: Off_WAR + 0.60*Pos_WAR + 0.35*Fld_WAR."""
    rpw = 9.8
    mkt = Config.Market
    war = pd.to_numeric(df["WAR"], errors="coerce").fillna(0.0)
    fld = pd.to_numeric(df.get("Fld"), errors="coerce")
    pos = pd.to_numeric(df.get("Pos"), errors="coerce")
    def_v = pd.to_numeric(df.get("Def"), errors="coerce")

    has_fp = fld.notna() & (pos.notna() | def_v.notna())
    pos_eff = np.where(def_v.notna() & fld.notna(), def_v - fld, pos.fillna(0.0))
    delta_fp = (mkt.BATTER_POS_WEIGHT - 1.0) * (pos_eff / rpw) + (mkt.BATTER_FLD_WEIGHT - 1.0) * (fld.fillna(0.0) / rpw)
    delta_fb = (mkt.BATTER_DEF_FALLBACK_WEIGHT - 1.0) * (def_v.fillna(0.0) / rpw)
    delta = np.where(has_fp, delta_fp, np.where(def_v.notna(), delta_fb, 0.0))
    return pd.Series(war + delta, index=df.index)


def _fit_quantile_regression(
    X: np.ndarray,
    y: np.ndarray,
    q: float,
    l2_alpha: float = 15.0,
) -> np.ndarray:
    """Fit L2-regularized smooth quantile regression (Huberized pinball loss) via L-BFGS-B."""
    n, k = X.shape
    eps = 0.05  # small smoothing width for exact gradient

    def loss_and_grad(w: np.ndarray) -> Tuple[float, np.ndarray]:
        r = y - X @ w
        # Smooth pinball loss (exact outside |r| < eps)
        abs_r = np.abs(r)
        quad = abs_r < eps
        huber_pos = np.where(quad, 0.5 * r * r / eps, abs_r - 0.5 * eps)
        # pinball(r, q) = (q - 0.5)*r + 0.5*|r|
        loss_vec = (q - 0.5) * r + 0.5 * huber_pos
        d_loss_dr = (q - 0.5) + 0.5 * np.where(quad, r / eps, np.sign(r))

        reg_w = w.copy()
        reg_w[0] = 0.0  # never penalize intercept
        loss = float(np.mean(loss_vec) + 0.5 * (l2_alpha / n) * np.dot(reg_w, reg_w))
        grad = -(X.T @ d_loss_dr) / n + (l2_alpha / n) * reg_w
        return loss, grad

    w0 = np.zeros(k)
    w0[0] = float(np.quantile(y, q))
    res = minimize(loss_and_grad, w0, jac=True, method="L-BFGS-B")
    return res.x


def _pinball_loss(y: np.ndarray, y_hat: np.ndarray, q: float) -> float:
    r = y - y_hat
    return float(np.mean(np.maximum(q * r, (q - 1.0) * r)))


def _build_batter_panel(fv_map: Dict[int, List[Tuple[int, float]]]) -> pd.DataFrame:
    bat = pd.read_csv(
        BAT_CSV,
        usecols=["IDfg", "Season", "Name", "Age", "PA", "WAR", "Off", "Def", "Fld", "Pos", "wRC+", "xwOBA"],
        low_memory=False,
    )
    bat = bat[bat["Season"] >= 2011].copy()
    for c in ["IDfg", "Season", "Age", "PA", "WAR", "Off", "Def", "Fld", "Pos", "wRC+", "xwOBA"]:
        bat[c] = pd.to_numeric(bat[c], errors="coerce")
    bat = bat.dropna(subset=["IDfg", "Season", "PA", "WAR", "Age"])
    bat["IDfg"] = bat["IDfg"].astype(int)
    bat["Season"] = bat["Season"].astype(int)
    bat["W_econ"] = _compute_batter_wecon(bat)
    # 162-game normalize 2020 COVID season
    bat["W_econ_162"] = np.where(bat["Season"] == 2020, bat["W_econ"] * COVID_SCALE, bat["W_econ"])
    bat["PA_162"] = np.where(bat["Season"] == 2020, bat["PA"] * COVID_SCALE, bat["PA"])

    # Aggregate multi-stint rows per (IDfg, Season)
    agg = (
        bat.groupby(["IDfg", "Season"], as_index=False)
        .agg(
            Name=("Name", "first"),
            Age=("Age", "first"),
            PA=("PA", "sum"),
            PA_162=("PA_162", "sum"),
            W_econ=("W_econ_162", "sum"),
            wRC_num=("wRC+", lambda s: float(np.nansum(s * bat.loc[s.index, "PA"]))),
            xw_num=("xwOBA", lambda s: float(np.nansum(s * bat.loc[s.index, "PA"]))),
            xw_pa=("xwOBA", lambda s: float(bat.loc[s.dropna().index, "PA"].sum())),
        )
        .sort_values(["IDfg", "Season"])
    )
    agg["wRC+"] = np.where(agg["PA"] > 0, agg["wRC_num"] / agg["PA"], 100.0)
    agg["xwOBA"] = np.where(agg["xw_pa"] > 0, agg["xw_num"] / agg["xw_pa"], np.nan)

    wecon_lookup = agg.set_index(["IDfg", "Season"])["W_econ"].to_dict()
    pa162_lookup = agg.set_index(["IDfg", "Season"])["PA_162"].to_dict()

    rows = []
    for fg, grp in agg.groupby("IDfg"):
        grp = grp.sort_values("Season").reset_index(drop=True)
        for idx, r in grp.iterrows():
            yr = int(r["Season"])
            if yr < 2014 or yr > 2022:
                continue
            if float(r["PA"]) < 100:
                continue
            prior = grp[grp["Season"] <= yr]
            cum_pa = float(prior["PA"].sum())
            if cum_pa < 150:
                continue

            # Causal 3-yr Marcel-weighted baseline E[W_econ] (5/4/3 weights regressed toward 1.0)
            rec3 = prior[prior["Season"] >= yr - 2]
            weights = np.array([5.0 if int(y) == yr else (4.0 if int(y) == yr - 1 else 3.0) for y in rec3["Season"]])
            pa_w = rec3["PA_162"].values * weights
            wecon_rate = float(np.sum(rec3["W_econ"].values * weights) / max(np.sum(pa_w), 1.0)) * 600.0
            rel = float(np.sum(pa_w) / (np.sum(pa_w) + 900.0))
            age = float(r["Age"])
            # Simple empirical aging adjustment for next 4 yrs
            age_adj = 0.15 * max(0.0, 25.0 - age) - 0.18 * max(0.0, age - 29.0)
            proj_wecon = max(0.0, rel * wecon_rate + (1.0 - rel) * 1.1 + age_adj)
            # Playing-time scaling if part-time
            recent_pa = float(rec3["PA_162"].mean())
            pt_mult = float(np.clip(recent_pa / 550.0, 0.45, 1.0))
            proj_wecon *= pt_mult

            # Career bat quality (wRC+ blended with xwOBA when available)
            wrc_career = float(np.sum(prior["wRC+"] * prior["PA"]) / max(cum_pa, 1.0))
            xw_sub = prior.dropna(subset=["xwOBA"])
            if not xw_sub.empty and xw_sub["PA"].sum() >= 100:
                xw_c = float(np.sum(xw_sub["xwOBA"] * xw_sub["PA"]) / xw_sub["PA"].sum())
                # Convert xwOBA to wRC+-like scale (~320 -> 100, +0.010 -> +7 wRC+)
                xw_wrc = 100.0 + (xw_c - 0.318) * 700.0
                bat_q = 0.55 * wrc_career + 0.45 * xw_wrc
            else:
                bat_q = wrc_career

            peak3_wecon = float(rec3["W_econ"].max())
            peak_fv = _causal_peak_fv(fv_map, fg, yr)

            # Realized next 4 seasons (t+1..t+4)
            fut = [wecon_lookup.get((fg, yr + k), 0.0) for k in range(1, 5)]
            fut_pa = [pa162_lookup.get((fg, yr + k), 0.0) for k in range(1, 5)]
            actual_next4 = float(np.mean(fut))
            tot_fut_pa = float(np.sum(fut_pa))
            actual_rate = float(max(0.0, (np.sum(fut) / tot_fut_pa) * 600.0)) if tot_fut_pa >= 150.0 else 0.0
            proj_rate = float(max(0.0, rel * wecon_rate + (1.0 - rel) * 1.5 + age_adj))

            youth = float(np.clip((26.0 - age) / 5.0, 0.0, 1.0))
            unproven = float(math.exp(-cum_pa / 1200.0))
            peak_fv_z = float(np.clip((peak_fv - 45.0) / 25.0, 0.0, 1.0)) if peak_fv > 0 else 0.0
            quality = float(np.clip((bat_q - 100.0) / 30.0, -1.0, 2.5))
            youth_fv_q = youth * unproven * peak_fv_z * max(0.0, quality)
            peak3_gap = float(max(0.0, peak3_wecon - proj_wecon))

            rows.append({
                "IDfg": fg,
                "Name": r["Name"],
                "Season": yr,
                "Age": age,
                "CumVol": cum_pa,
                "PeakFV": peak_fv,
                "BatQ": bat_q,
                "proj_wecon": proj_wecon,
                "actual_next4": actual_next4,
                "proj_rate": proj_rate,
                "actual_rate": actual_rate,
                "residual": actual_next4 - proj_wecon,
                "r_t1": fut[0] - proj_wecon,
                "r_t3": fut[2] - proj_wecon,
                "intercept": 1.0,
                "youth": youth,
                "unproven": unproven,
                "peak_fv_z": peak_fv_z,
                "quality": quality,
                "youth_fv_quality": youth_fv_q,
                "peak3_gap": peak3_gap,
            })

    return pd.DataFrame(rows)


def _build_pitcher_panel(fv_map: Dict[int, List[Tuple[int, float]]], role: str) -> pd.DataFrame:
    pit = pd.read_csv(
        PIT_CSV,
        usecols=["IDfg", "Season", "Name", "Age", "IP", "G", "GS", "WAR", "FIP"],
        low_memory=False,
    )
    pit = pit[pit["Season"] >= 2011].copy()
    for c in ["IDfg", "Season", "Age", "IP", "G", "GS", "WAR", "FIP"]:
        pit[c] = pd.to_numeric(pit[c], errors="coerce")
    pit = pit.dropna(subset=["IDfg", "Season", "IP", "WAR", "Age"])
    pit["IDfg"] = pit["IDfg"].astype(int)
    pit["Season"] = pit["Season"].astype(int)
    pit["WAR_162"] = np.where(pit["Season"] == 2020, pit["WAR"] * COVID_SCALE, pit["WAR"])
    pit["IP_162"] = np.where(pit["Season"] == 2020, pit["IP"] * COVID_SCALE, pit["IP"])

    agg = (
        pit.groupby(["IDfg", "Season"], as_index=False)
        .agg(
            Name=("Name", "first"),
            Age=("Age", "first"),
            IP=("IP", "sum"),
            IP_162=("IP_162", "sum"),
            G=("G", "sum"),
            GS=("GS", "sum"),
            W_econ=("WAR_162", "sum"),
            fip_num=("FIP", lambda s: float(np.nansum(s * pit.loc[s.index, "IP"]))),
        )
        .sort_values(["IDfg", "Season"])
    )
    agg["FIP"] = np.where(agg["IP"] > 0, agg["fip_num"] / agg["IP"], 4.20)
    agg["is_sp"] = (agg["GS"] >= 5) & (agg["GS"] >= 0.4 * agg["G"])

    wecon_lookup = agg.set_index(["IDfg", "Season"])["W_econ"].to_dict()
    ip162_lookup = agg.set_index(["IDfg", "Season"])["IP_162"].to_dict()
    k_vol = 300.0 if role == "SP" else 100.0
    min_ip = 40.0 if role == "SP" else 20.0
    fip_pivot = Config.Market.SP_FIP_PIVOT if role == "SP" else Config.Market.RP_FIP_PIVOT

    rows = []
    for fg, grp in agg.groupby("IDfg"):
        grp = grp.sort_values("Season").reset_index(drop=True)
        for _, r in grp.iterrows():
            yr = int(r["Season"])
            if yr < 2014 or yr > 2022:
                continue
            if bool(r["is_sp"]) != (role == "SP"):
                continue
            if float(r["IP"]) < min_ip:
                continue
            prior = grp[grp["Season"] <= yr]
            cum_ip = float(prior["IP"].sum())
            if cum_ip < min_ip:
                continue

            rec3 = prior[prior["Season"] >= yr - 2]
            weights = np.array([5.0 if int(y) == yr else (4.0 if int(y) == yr - 1 else 3.0) for y in rec3["Season"]])
            ip_w = rec3["IP_162"].values * weights
            ref_ip = 160.0 if role == "SP" else 60.0
            war_rate = float(np.sum(rec3["W_econ"].values * weights) / max(np.sum(ip_w), 1.0)) * ref_ip
            rel = float(np.sum(ip_w) / (np.sum(ip_w) + (260.0 if role == "SP" else 100.0)))
            age = float(r["Age"])
            age_adj = 0.10 * max(0.0, 26.0 - age) - 0.14 * max(0.0, age - 30.0)
            base_mean = 1.1 if role == "SP" else 0.4
            proj_wecon = max(0.0, rel * war_rate + (1.0 - rel) * base_mean + age_adj)

            fip_career = float(np.sum(prior["FIP"] * prior["IP"]) / max(cum_ip, 1.0))
            peak3_wecon = float(rec3["W_econ"].max())
            peak_fv = _causal_peak_fv(fv_map, fg, yr)

            fut = [wecon_lookup.get((fg, yr + k), 0.0) for k in range(1, 5)]
            fut_ip = [ip162_lookup.get((fg, yr + k), 0.0) for k in range(1, 5)]
            actual_next4 = float(np.mean(fut))
            tot_fut_ip = float(np.sum(fut_ip))
            min_fut_ip = 50.0 if role == "SP" else 20.0
            actual_rate = float(max(0.0, (np.sum(fut) / tot_fut_ip) * ref_ip)) if tot_fut_ip >= min_fut_ip else 0.0
            proj_rate = proj_wecon

            youth = float(np.clip((26.0 - age) / 5.0, 0.0, 1.0))
            unproven = float(math.exp(-cum_ip / k_vol))
            peak_fv_z = float(np.clip((peak_fv - 45.0) / 25.0, 0.0, 1.0)) if peak_fv > 0 else 0.0
            quality = float(np.clip((fip_pivot - fip_career) / 1.0, -1.0, 2.0))
            youth_fv_q = youth * unproven * peak_fv_z * max(0.0, quality)
            peak3_gap = float(max(0.0, peak3_wecon - proj_wecon))

            rows.append({
                "IDfg": fg,
                "Name": r["Name"],
                "Season": yr,
                "Age": age,
                "CumVol": cum_ip,
                "PeakFV": peak_fv,
                "proj_wecon": proj_wecon,
                "actual_next4": actual_next4,
                "proj_rate": proj_rate,
                "actual_rate": actual_rate,
                "residual": actual_next4 - proj_wecon,
                "r_t1": fut[0] - proj_wecon,
                "r_t3": fut[2] - proj_wecon,
                "intercept": 1.0,
                "youth": youth,
                "unproven": unproven,
                "peak_fv_z": peak_fv_z,
                "quality": quality,
                "youth_fv_quality": youth_fv_q,
                "peak3_gap": peak3_gap,
            })

    return pd.DataFrame(rows)


def _calibrate_role(df: pd.DataFrame, role: str) -> dict:
    train = df[df["Season"] <= 2019].copy()
    test = df[df["Season"] >= 2020].copy()

    X_tr = train[FEATURE_NAMES].values
    y_tr = train["residual"].values
    X_te = test[FEATURE_NAMES].values
    y_te = test["residual"].values

    l2 = 25.0 if role == "Batter" else 20.0
    w10_tr = _fit_quantile_regression(X_tr, y_tr, q=0.10, l2_alpha=l2)
    w50_tr = _fit_quantile_regression(X_tr, y_tr, q=0.50, l2_alpha=l2)
    w90_tr = _fit_quantile_regression(X_tr, y_tr, q=0.90, l2_alpha=l2)

    q10_te = X_te @ w10_tr
    q50_te = X_te @ w50_tr
    q90_te = X_te @ w90_tr
    cov_all = float(np.mean((y_te >= q10_te) & (y_te <= q90_te)))
    below10 = float(np.mean(y_te < q10_te))
    above90 = float(np.mean(y_te > q90_te))

    young_m = test["Age"].values <= 24.5
    vet_m = test["Age"].values >= 28.5
    cov_young = float(np.mean((y_te[young_m] >= q10_te[young_m]) & (y_te[young_m] <= q90_te[young_m]))) if young_m.any() else float("nan")
    cov_vet = float(np.mean((y_te[vet_m] >= q10_te[vet_m]) & (y_te[vet_m] <= q90_te[vet_m]))) if vet_m.any() else float("nan")

    # Compare pinball loss against a constant symmetric baseline
    sym_sd = float(np.std(y_tr))
    pb_model = _pinball_loss(y_te, q10_te, 0.10) + _pinball_loss(y_te, q90_te, 0.90)
    pb_sym = _pinball_loss(y_te, np.full_like(y_te, -Z_90 * sym_sd), 0.10) + _pinball_loss(y_te, np.full_like(y_te, Z_90 * sym_sd), 0.90)
    pb_gain_pct = (pb_sym - pb_model) / max(pb_sym, 1e-6) * 100.0

    # Empirical persistence Corr(r_{t+1}, r_{t+3}) for young unproven vs veterans
    y_sub = df[df["Age"] <= 24.5]
    v_sub = df[df["Age"] >= 28.5]
    corr_all = float(df["r_t1"].corr(df["r_t3"])) if len(df) > 20 else 0.25
    corr_young = float(y_sub["r_t1"].corr(y_sub["r_t3"])) if len(y_sub) > 20 else 0.35
    corr_vet = float(v_sub["r_t1"].corr(v_sub["r_t3"])) if len(v_sub) > 20 else 0.18

    # Empirical Bayes Career Prior for young/developing players (Age <= 26, low career volume):
    # Predicts E[actual_next4_W_econ | youth, peak_fv_z, quality, youth_fv_quality] directly
    # without proj_wecon (avoiding double-regression against the LSTM point projection).
    prior_feats = ["intercept", "youth", "peak_fv_z", "quality", "youth_fv_quality"]
    vol_cap = 2000.0 if role == "Batter" else (500.0 if role == "SP" else 200.0)
    dev_tr = train[(train["Age"] <= 26.5) & (train["CumVol"] <= vol_cap)].copy()
    dev_te = test[(test["Age"] <= 26.5) & (test["CumVol"] <= vol_cap)].copy()
    dev_full = df[(df["Age"] <= 26.5) & (df["CumVol"] <= vol_cap)].copy()

    def _fit_ridge(X_m: np.ndarray, y_m: np.ndarray, lam: float = 25.0) -> np.ndarray:
        reg = np.eye(X_m.shape[1]) * lam
        reg[0, 0] = 0.0  # do not penalize intercept
        return np.linalg.solve(X_m.T @ X_m + reg, X_m.T @ y_m)

    w_prior_tr = _fit_ridge(dev_tr[prior_feats].values, dev_tr["actual_rate"].values, lam=25.0)
    prior_te = np.maximum(0.0, dev_te[prior_feats].values @ w_prior_tr)
    prior_tr = np.maximum(0.0, dev_tr[prior_feats].values @ w_prior_tr)

    # Select optimal blend weight alpha0 in [0.0, 0.85] strictly on Train (2014-2019)
    unp_tr = dev_tr["youth"].values * dev_tr["unproven"].values
    unp_te = dev_te["youth"].values * dev_te["unproven"].values
    best_a0, best_tr_rmse = 0.0, float("inf")
    for cand_a0 in np.linspace(0.0, 0.85, 18):
        a_tr = np.clip(cand_a0 * unp_tr, 0.0, 0.75)
        bl_tr = (1.0 - a_tr) * dev_tr["proj_rate"].values + a_tr * prior_tr
        rm = float(np.sqrt(np.mean((dev_tr["actual_rate"].values - bl_tr) ** 2)))
        if rm < best_tr_rmse:
            best_tr_rmse = rm
            best_a0 = float(cand_a0)

    a_te = np.clip(best_a0 * unp_te, 0.0, 0.75)
    bl_te = (1.0 - a_te) * dev_te["proj_rate"].values + a_te * prior_te
    y_dev_te = dev_te["actual_rate"].values
    rmse_dev_base = float(np.sqrt(np.mean((y_dev_te - dev_te["proj_rate"].values) ** 2)))
    rmse_dev_prior = float(np.sqrt(np.mean((y_dev_te - prior_te) ** 2)))
    rmse_dev_blend = float(np.sqrt(np.mean((y_dev_te - bl_te) ** 2)))
    r2_dev_base = float(1.0 - np.sum((y_dev_te - dev_te["proj_rate"].values) ** 2) / max(np.sum((y_dev_te - y_dev_te.mean()) ** 2), 1e-6))
    r2_dev_blend = float(1.0 - np.sum((y_dev_te - bl_te) ** 2) / max(np.sum((y_dev_te - y_dev_te.mean()) ** 2), 1e-6))

    # Refit on full 2014-2022 panel for production parameters
    X_full = df[FEATURE_NAMES].values
    y_full = df["residual"].values
    w10_full = _fit_quantile_regression(X_full, y_full, q=0.10, l2_alpha=l2)
    w50_full = _fit_quantile_regression(X_full, y_full, q=0.50, l2_alpha=l2)
    w90_full = _fit_quantile_regression(X_full, y_full, q=0.90, l2_alpha=l2)
    w_prior_full = _fit_ridge(dev_full[prior_feats].values, dev_full["actual_rate"].values, lam=25.0)

    print(f"\n==================== {role.upper()} (n_train={len(train)}, n_test={len(test)}) ====================")
    print(f"  OOS [P10, P90] Coverage: {cov_all*100:.1f}% (target 80.0% | <P10: {below10*100:.1f}%, >P90: {above90*100:.1f}%)")
    print(f"  OOS Subgroup Coverage  : Young(<=24)={cov_young*100:.1f}%  |  Vet(>=29)={cov_vet*100:.1f}%")
    print(f"  OOS Pinball Loss       : Model={pb_model:.4f} vs Symmetric={pb_sym:.4f} ({pb_gain_pct:+.1f}% improvement)")
    print(f"  Empirical Persistence  : Corr(r_t1, r_t3) All={corr_all:.3f} | Young={corr_young:.3f} | Vet={corr_vet:.3f}")
    print(f"  Empirical Bayes Prior  : Young Dev OOS (n={len(dev_te)}): Base RMSE={rmse_dev_base:.3f} (R2={r2_dev_base:.3f}) -> Blend(a0={best_a0:.2f}) RMSE={rmse_dev_blend:.3f} (R2={r2_dev_blend:.3f}) | Prior-only RMSE={rmse_dev_prior:.3f}")
    print("  Career Prior Coefs (Full 2014-2022): " + ", ".join(f"{nm}={c:+.3f}" for nm, c in zip(prior_feats, w_prior_full)))
    print("  Fitted Quantile Coefficients (Full 2014-2022):")
    for nm, c10, c50, c90 in zip(FEATURE_NAMES, w10_full, w50_full, w90_full):
        print(f"    {nm:18s}: q10={c10:+.4f}   q50={c50:+.4f}   q90={c90:+.4f}")

    return {
        "n_obs": int(len(df)),
        "feature_names": FEATURE_NAMES,
        "q10_coef": [round(float(v), 5) for v in w10_full],
        "q50_coef": [round(float(v), 5) for v in w50_full],
        "q90_coef": [round(float(v), 5) for v in w90_full],
        "prior_feature_names": prior_feats,
        "career_prior_coef": [round(float(v), 5) for v in w_prior_full],
        "career_prior_alpha0": round(float(best_a0), 4),
        "career_prior_oos_rmse_base": round(rmse_dev_base, 4),
        "career_prior_oos_rmse_blend": round(rmse_dev_blend, 4),
        "oos_coverage": round(cov_all, 4),
        "oos_coverage_young": round(cov_young, 4) if not math.isnan(cov_young) else None,
        "oos_coverage_vet": round(cov_vet, 4) if not math.isnan(cov_vet) else None,
        "oos_pinball_gain_pct": round(pb_gain_pct, 2),
        "persistence_corr_all": round(corr_all, 4),
        "persistence_corr_young": round(corr_young, 4),
        "persistence_corr_vet": round(corr_vet, 4),
    }


def main() -> None:
    fv_map = _load_peak_fv_by_year()
    print(f"Loaded causal prospect FV history for {len(fv_map)} players")

    bat_df = _build_batter_panel(fv_map)
    sp_df = _build_pitcher_panel(fv_map, "SP")
    rp_df = _build_pitcher_panel(fv_map, "RP")

    calib = {
        "schema_version": 1,
        "target": "next_4yr_avg_W_econ_residual",
        "z_90": Z_90,
        "roles": {
            "Batter": _calibrate_role(bat_df, "Batter"),
            "SP": _calibrate_role(sp_df, "SP"),
            "RP": _calibrate_role(rp_df, "RP"),
        },
    }

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(calib, indent=2), encoding="utf-8")
    print(f"\nWrote empirical upside calibration -> {OUT_JSON}")

    # Demonstrate exact predicted (sigma_down, sigma_up, skew) on Roman Anthony vs Cole Young vs Judge/Witt
    w10 = np.array(calib["roles"]["Batter"]["q10_coef"])
    w90 = np.array(calib["roles"]["Batter"]["q90_coef"])
    samples = [
        ("Roman Anthony (22, 545 PA, FV 65, 124 wRC+)", [1.0, 2.95, 0.80, math.exp(-545/1200), (65-45)/25, (124-100)/30, 0.80*math.exp(-545/1200)*((65-45)/25)*((124-100)/30), 0.0]),
        ("Roman Anthony (22, 545 PA, FV 60, 124 wRC+)", [1.0, 2.95, 0.80, math.exp(-545/1200), (60-45)/25, (124-100)/30, 0.80*math.exp(-545/1200)*((60-45)/25)*((124-100)/30), 0.0]),
        ("Cole Young    (22, 895 PA, FV 55,  92 wRC+)", [1.0, 2.20, 0.80, math.exp(-895/1200), (55-45)/25, (92-100)/30,  0.0, 0.0]),
        ("Bobby Witt Jr (26, 2900PA, FV 70, 130 wRC+)", [1.0, 6.20, 0.00, math.exp(-2900/1200), 1.0, (130-100)/30, 0.0, 1.5]),
        ("Aaron Judge   (34, 4800PA, FV 55, 175 wRC+)", [1.0, 6.50, 0.00, math.exp(-4800/1200), 0.4, 2.5, 0.0, 3.0]),
    ]
    print("\n=== PREDICTED 4-YR W_ECON QUANTILES & ASYMMETRIC SIGMAS ===")
    for lbl, vec in samples:
        x = np.array(vec)
        p10_r = float(x @ w10)
        p90_r = float(x @ w90)
        s_dn = max(0.35, -p10_r / Z_90)
        s_up = max(0.35, p90_r / Z_90)
        print(f"  {lbl}: proj={vec[1]:.2f} -> [P10={vec[1]+p10_r:+.2f}, P90={vec[1]+p90_r:+.2f}] | s_down={s_dn:.2f}, s_up={s_up:.2f}, skew={s_up/s_dn:.2f}x")


if __name__ == "__main__":
    main()
