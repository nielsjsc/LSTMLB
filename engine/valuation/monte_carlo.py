"""
Vectorized Monte Carlo MLB Trade Valuation Engine
=================================================

Replaces deterministic surplus sums, arbitrary confidence weights, and prospect
value floors with a fast vectorized NumPy simulation (`N` players x `M=1,000`
correlated career paths x `T` control years, `SEED=42`).

Economic Mechanics Priced Automatically Along Every Path:
1. **Correlated AR(1) Talent Shocks** (`rho = 0.75`) with experience-scaled and
   playing-time-scaled `sigma`, plus age/role career-attrition hazards.
2. **Bench / DFA Replacement Floor**: On-field production is floored at `0 WAR`
   (`W_eff = max(W, 0)`), while guaranteed salaries remain owed in full.
3. **Time & Risk Discounting**: Future surplus discounted at `r = 9%/yr`
   alongside `4%/yr` MLB WAR dollar inflation.
4. **Non-Anticipative Dynamic Arbitration & Non-Tenders**: Before each season `t`,
   using only information available at `t - 1` (`F_{t-1}`), arbitration salaries
   update from realized production and clubs non-tender negative-EV `Pre-Arb` /
   `Arb` contracts at `$0`.
5. **Asymmetric Contract Options**: Player Opt-Outs / Player Options (exercised
   when expected open-market value exceeds remaining guaranteed cash) and Club /
   Mutual Options (exercised when expected surplus beats `-buyout`).
6. **Smooth Debut Continuity**: Freshly debuted rookies (`< 150 PA` / `< 40 IP`)
   with a recent scouting FV grade transition smoothly from their pre-debut
   `prospect_valuation` distribution to their MLB Monte Carlo distribution.
7. **Free Agents (`Team == 'FA'`)**: Assigned `trade_value = NaN` (untradable).
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd
try:
    from scipy.special import ndtr
except ImportError:
    _inv_sqrt2 = 1.0 / math.sqrt(2.0)
    _vec_erf = np.frompyfunc(math.erf, 1, 1)

    def ndtr(x):  # type: ignore[misc]
        arr = np.asarray(x, dtype=float)
        out = 0.5 * (1.0 + _vec_erf(arr * _inv_sqrt2).astype(float))
        return float(out) if np.ndim(x) == 0 else out

from engine.projections.player_utils import load_recent_prospect_info
from .config import CURRENT_YEAR, Config, logger
from .dollar_valuation import get_min_salary_for_year
from .prospect_valuation import compute_single_prospect_valuation

_UPSIDE_CALIB_CACHE: Optional[dict] = None


def _load_upside_calibration() -> Optional[dict]:
    """Load empirically fitted W_econ quantile regression parameters (`upside_calibration.json`)."""
    global _UPSIDE_CALIB_CACHE
    if _UPSIDE_CALIB_CACHE is not None:
        return _UPSIDE_CALIB_CACHE
    calib_path = Config.Paths.GENERATED_DIR / "upside_calibration.json"
    if not calib_path.exists():
        calib_path = Path(__file__).resolve().parents[2] / "data" / "generated" / "upside_calibration.json"
    if not calib_path.exists():
        calib_path = Path(__file__).resolve().parent / "upside_calibration.json"
    if calib_path.exists():
        try:
            _UPSIDE_CALIB_CACHE = json.loads(calib_path.read_text(encoding="utf-8"))
            return _UPSIDE_CALIB_CACHE
        except Exception as exc:
            logger.warning("Could not load upside_calibration.json: %s", exc)
    return None


def _solve_martingale_location(mu_pos: np.ndarray, sigma: np.ndarray) -> np.ndarray:
    """
    Solve `m * Phi(m / sigma) + sigma * phi(m / sigma) = mu_pos` elementwise
    via 6 vectorized Newton-Raphson iterations so `E[max(m + sigma * Z, 0)] == mu_pos`.

    Eliminates Jensen's-inequality / truncation 'vega bias' on low-WAR and
    sub-replacement players while leaving high-WAR stars (`mu >> sigma`) unchanged.
    """
    s = np.maximum(sigma, 1e-6)
    zero_mask = mu_pos <= 1e-6
    q = np.where(zero_mask, 0.0, mu_pos / s)

    u = np.where(
        q >= 1.2,
        q,
        np.clip(np.log(np.maximum(q, 1e-9) / 0.3989422804014327), -8.5, 2.0),
    )
    for _ in range(6):
        Phi = ndtr(u)
        phi = 0.3989422804014327 * np.exp(-0.5 * u * u)
        f_val = u * Phi + phi - q
        u = np.clip(u - f_val / np.maximum(Phi, 1e-12), -10.0, 30.0)

    return np.where(zero_mask, -12.0 * s, u * s)


def _solve_empirical_martingale_location(
    mu_pos: np.ndarray,
    z_draws: np.ndarray,
    m_init: np.ndarray,
    n_iter: int = 12,
) -> np.ndarray:
    """
    Solve `mean_k(max(m + z_draws[i, k, t], 0)) == mu_pos[i, t]` directly on
    simulated non-Gaussian draws via vectorized Newton-Raphson iterations.

    `f(m) = mean(max(m + Z, 0)) - mu_pos` is convex, non-decreasing, and
    piecewise linear with `f'(m) = mean(m + Z > 0)`, so 12 iterations
    converge to machine precision.
    """
    zero_mask = mu_pos <= 1e-6
    m = m_init.copy()
    # Ensure positive-slope initialization wherever mu_pos > 0
    z_p95 = np.percentile(z_draws, 95, axis=1)
    m = np.where(~zero_mask, np.maximum(m, -z_p95 + 0.05), m)
    for _ in range(n_iter):
        pos = m[:, None, :] + z_draws
        active = pos > 0.0
        f_val = np.mean(np.where(active, pos, 0.0), axis=1) - mu_pos
        f_prime = np.mean(active, axis=1)
        step = np.where(
            f_prime > 1e-6,
            f_val / np.maximum(f_prime, 1e-6),
            np.where(f_val < 0.0, -0.5, 0.5),
        )
        m = np.where(~zero_mask, m - np.clip(step, -2.5, 2.5), m)
    return m


def _truncated_normal_pos_mean(loc: np.ndarray, scale: np.ndarray | float) -> np.ndarray:
    """Exact analytical expectation `E[max(X, 0)]` for `X ~ N(loc, scale^2)`."""
    s = np.maximum(scale, 1e-6)
    u = np.clip(loc / s, -12.0, 30.0)
    return np.maximum(0.0, loc * ndtr(u) + s * 0.3989422804014327 * np.exp(-0.5 * u * u))


def _hedonic_prod_val(
    eff_war: np.ndarray,
    ref_war: np.ndarray | float,
    role_code: np.ndarray | int,
    econ_delta: np.ndarray | float,
    fip_gap_0: np.ndarray | float,
    w_slot_full: np.ndarray | float,
    s_min_full: np.ndarray | float,
    inflation: np.ndarray | float,
    mkt_cfg,
    sf: np.ndarray | float = 1.0,
    pit_share: np.ndarray | float = 1.0,
    def_war: np.ndarray | float = 0.0,
    is_catcher: np.ndarray | bool = False,
    rp_sp_w: np.ndarray | float = 0.0,
    rp_ip: np.ndarray | float = 60.0,
) -> np.ndarray:
    """
    Vectorized production value matching `Config.Market.calculate_production_value`:
    - Batters (`role_code=0`): analytical softplus Contender S-Curve on `W_econ` (with
      primary Catcher `c1 - 0.35` shift and smooth two-way `c1 - tw_disc` shift).
    - SP (`role_code=1`, including two-way `SP/DH` with `pit_share < 1`): analytical
      softplus Contender S-Curve + pitching-only Run-Prevention (FIP) kicker above
      `fip_hurdle = 2.00`.
    - RP (`role_code=2`): untouched sag-free linear + setup/closer FIP kicker + closer convexity.
    Note: 2-year roster washout thresholds (`w_slot_full = 1.35` Bat / `1.15` SP) remain
    strictly decoupled from economic S-curve pricing.
    """
    sf_arr = np.asarray(sf, dtype=float)
    sf_safe = np.maximum(sf_arr, 1e-6)
    w_slot = w_slot_full * sf_safe
    s_min = s_min_full * sf_safe

    is_sp = role_code == 1
    is_rp = role_code == 2
    ps_arr = np.asarray(pit_share, dtype=float)
    is_tw_sp = is_sp & (ps_arr < 0.999)

    # Full-season equivalent WAR (annualized for ROS proration sf_safe)
    scale_share = np.clip(eff_war / np.maximum(ref_war * sf_safe, 0.25), 0.0, 1.0)
    w_bat_raw = np.maximum(eff_war + econ_delta * scale_share * sf_safe, 0.0)
    w_bat = np.where(eff_war <= 0.35 * sf_safe, np.minimum(w_bat_raw, np.maximum(eff_war, 0.0)), w_bat_raw)
    w_bat_ann = w_bat / sf_safe
    w_pit_ann = np.maximum(eff_war, 0.0) / sf_safe

    # 1. Batter S-Curve (with Catcher -0.35 shift and smooth Two-Way shift)
    bp = mkt_cfg.SCURVE_BAT
    tw_disc_eff = np.maximum(0.0, float(mkt_cfg.WORP_HURDLE_FULL["SP"]) - w_slot_full)
    c1_bat = np.where(
        is_tw_sp,
        bp["c1"] - tw_disc_eff,
        np.where(is_catcher, bp["c1"] - float(mkt_cfg.SCURVE_CATCHER_C1_SHIFT), bp["c1"]),
    )
    val_bat_ann = mkt_cfg.scurve_value(
        w_bat_ann, bp["m0"], bp["m_peak"], bp["m_cap"],
        c1_bat, bp["k1"], bp["c2"], bp["k2"],
    )
    bat_total_val = sf_safe * val_bat_ann * inflation

    # 2. SP S-Curve (with smooth Two-Way shift and pitching-only FIP kicker above fip_hurdle)
    sp_p = mkt_cfg.SCURVE_SP
    c1_sp = np.where(is_tw_sp, sp_p["c1"] - tw_disc_eff, sp_p["c1"])
    val_sp_base = mkt_cfg.scurve_value(
        w_pit_ann, sp_p["m0"], sp_p["m_peak"], sp_p["m_cap"],
        c1_sp, sp_p["k1"], sp_p["c2"], sp_p["k2"],
    )
    dz = eff_war - ref_war * sf_safe
    sp_fip_gap = np.clip(fip_gap_0 + 0.15 * dz, 0.0, 1.85)
    fip_ex = np.maximum(w_pit_ann - sp_p["fip_hurdle"], 0.0)
    fip_ex_scale = np.where(is_tw_sp, ps_arr, 1.0)
    val_sp_ann = val_sp_base + sp_p["fip_slope"] * sp_fip_gap * (fip_ex * fip_ex_scale)
    sp_total_val = sf_safe * val_sp_ann * inflation

    # 3. RP Rate-Weighted Leverage-Adjusted softplus S-Curve + gated FIP dominance kicker
    rp_p = mkt_cfg.SCURVE_RP
    w_rp_ann = np.maximum(eff_war, 0.0) / sf_safe
    rp_ip_arr = np.clip(np.asarray(rp_ip, dtype=float), 30.0, 95.0)
    w_rp_eff = w_rp_ann * ((60.0 / rp_ip_arr) ** 0.70)
    val_rp_base = mkt_cfg.scurve_value(
        w_rp_eff, rp_p["m0"], rp_p["m_peak"], rp_p["m_cap"],
        rp_p["c1"], rp_p["k1"], rp_p["c2"], rp_p["k2"],
    )
    rp_fip_gap = np.where(
        fip_gap_0 > 0.0,
        np.clip(fip_gap_0 + 0.15 * dz, 0.0, 1.60),
        np.clip(0.15 * dz, 0.0, 1.60),
    )
    rp_lev_gate = np.clip((w_rp_eff - rp_p["lev_gate_lo"]) / rp_p["lev_gate_span"], 0.0, 1.0)
    val_rp_ann = val_rp_base + rp_p["fip_slope"] * rp_fip_gap * rp_lev_gate
    rp_total_val = sf_safe * val_rp_ann * inflation
    # Multi-inning swingman blend (4 <= GS < 10): blend SP and RP S-curves by starter share
    rp_sp_w_arr = np.asarray(rp_sp_w, dtype=float)
    rp_blended_val = np.where(
        rp_sp_w_arr > 0.0,
        rp_sp_w_arr * sp_total_val + (1.0 - rp_sp_w_arr) * rp_total_val,
        rp_total_val,
    )

    std_val = np.where(is_sp, sp_total_val, np.where(is_rp, rp_blended_val, bat_total_val))
    tw_val = np.maximum(bat_total_val, sp_total_val)
    return np.where(
        sf_arr <= 1e-6,
        0.0,
        np.where(is_tw_sp, tw_val, std_val),
    )

# Status integer codes for fast vectorized branching
_ST_FA = 0
_ST_SIGNED = 1
_ST_PREARB = 2
_ST_ARB1 = 3
_ST_ARB2 = 4
_ST_ARB3 = 5
_ST_ARB4 = 6
_ST_TEAM_OPT = 7
_ST_PLAYER_OPT = 8
_ST_MUTUAL_OPT = 9

_STATUS_TO_CODE = {
    "Free Agent": _ST_FA,
    "Signed": _ST_SIGNED,
    "Unknown": _ST_SIGNED,
    "Pre-Arb": _ST_PREARB,
    "Arb-1": _ST_ARB1,
    "Arb-1 (Super 2)": _ST_ARB1,
    "Arb-2": _ST_ARB2,
    "Arb-3": _ST_ARB3,
    "Arb-4": _ST_ARB4,
    "Team Option": _ST_TEAM_OPT,
    "Vesting Option": _ST_TEAM_OPT,
    "Player Option": _ST_PLAYER_OPT,
    "Opt-Out": _ST_PLAYER_OPT,
    "Mutual Option": _ST_MUTUAL_OPT,
}

_CODE_TO_ARB_SHARE = {
    _ST_ARB1: Config.Contracts.ARB_PERCENT["Arb-1"],
    _ST_ARB2: Config.Contracts.ARB_PERCENT["Arb-2"],
    _ST_ARB3: Config.Contracts.ARB_PERCENT["Arb-3"],
    _ST_ARB4: Config.Contracts.ARB_PERCENT["Arb-4"],
}


def analyze_contract_options(df: pd.DataFrame, current_year: Optional[int] = None) -> pd.DataFrame:
    """
    Populate baseline `fa_year`, `earliest_fa_year`, and deterministic
    `probable_fa_year` on the player timeline DataFrame.
    """
    if current_year is None:
        current_year = CURRENT_YEAR

    result = df.copy()
    status_col = "Status" if "Status" in result.columns else "Normalized_Status"
    sal_col = "salary_cost" if "salary_cost" in result.columns else "contract_value"
    prod_col = "production_value" if "production_value" in result.columns else "Base_Value"
    surp_col = "annual_surplus" if "annual_surplus" in result.columns else "surplus_value"

    for old_c in ("FA_Year", "fa_year", "probable_fa_year", "earliest_fa_year"):
        if old_c in result.columns:
            result = result.drop(columns=[old_c])

    fa_years = (
        result.loc[result[status_col] == "Free Agent"]
        .groupby("mlbam_id")["Year"]
        .min()
        .rename("fa_year")
    )
    result = result.merge(fa_years, on="mlbam_id", how="left")

    missing = result.loc[result["fa_year"].isna(), "mlbam_id"].unique()
    for pid in missing:
        rows = result[result["mlbam_id"] == pid]
        controlled = rows.loc[
            rows[status_col].isin([
                "Signed", "Pre-Arb", "Arb-1", "Arb-1 (Super 2)", "Arb-2", "Arb-3", "Arb-4",
                "Team Option", "Player Option", "Mutual Option", "Vesting Option", "Opt-Out", "Unknown",
            ])
        ]["Year"]
        result.loc[result["mlbam_id"] == pid, "fa_year"] = (
            float(controlled.max() + 1) if len(controlled) else float(current_year)
        )

    result["probable_fa_year"] = result["fa_year"]

    games_map_opt: dict[str, int] = {}
    if current_year == CURRENT_YEAR:
        try:
            from engine.valuation.pipelines.ros import fetch_team_games_played, _team_remaining_fraction
            games_map_opt = fetch_team_games_played(current_year)
        except Exception:
            games_map_opt = {}

    is_offseason_all = bool(games_map_opt) and all(v >= 160 for v in games_map_opt.values())
    min_opt_yr = (current_year + 1) if is_offseason_all else current_year

    option_types = {"Player Option", "Team Option", "Mutual Option", "Vesting Option", "Opt-Out"}
    option_min = (
        result.loc[result[status_col].isin(option_types) & (result["Year"] >= min_opt_yr)]
        .groupby("mlbam_id")["Year"]
        .min()
        .rename("earliest_fa_year")
    )
    result = result.merge(option_min, on="mlbam_id", how="left")
    result["earliest_fa_year"] = result["earliest_fa_year"].fillna(result["fa_year"])

    r_disc = Config.Market.DISCOUNT_RATE
    r_sal_disc = Config.Market.GUARANTEED_SALARY_DISCOUNT_RATE
    for pid in result.loc[result[status_col].isin(option_types), "mlbam_id"].unique():
        pdata = result[(result["mlbam_id"] == pid) & (result["Year"] >= current_year)].sort_values("Year")
        if pdata.empty:
            continue
        probable_fa = pdata["fa_year"].iloc[0]

        team_p = str(pdata["Team"].iloc[0] if "Team" in pdata.columns else "FA").strip()
        rem_frac_p = 1.0
        if games_map_opt:
            try:
                from engine.valuation.pipelines.ros import _team_remaining_fraction
                rem_frac_p = float(_team_remaining_fraction(team_p, games_map_opt))
            except Exception:
                rem_frac_p = 1.0

        for _, row in pdata[pdata[status_col].isin(option_types)].iterrows():
            yr = int(row["Year"])
            if yr == current_year and rem_frac_p <= 0.02:
                continue
            if yr >= probable_fa:
                break
            st = row[status_col]
            surplus = row.get(surp_col, np.nan)

            declined = False
            if st in ("Player Option", "Opt-Out"):
                rem = pdata[(pdata["Year"] >= yr) & (pdata["Year"] < probable_fa)]
                disc_prod = (1.0 + r_disc) ** -(rem["Year"] - yr)
                disc_sal = (1.0 + r_sal_disc) ** -(rem["Year"] - yr)
                rem_sal = (rem[sal_col].fillna(0.0) * disc_sal).sum()
                rem_prod = (rem[prod_col].fillna(0.0) * disc_prod).sum()
                declined = rem_prod > rem_sal
            else:
                declined = pd.notna(surplus) and float(surplus) < 0.0

            if declined:
                probable_fa = float(yr)
                break

        result.loc[result["mlbam_id"] == pid, "probable_fa_year"] = probable_fa

    # Keep uppercase aliases on internal DataFrame until exporter normalizes
    result["FA_Year"] = result["fa_year"]
    return result


_RP_STUFF_CACHE: dict[int, dict[int, dict[str, float]]] = {}


def _load_rp_stuff_lookup(as_of_year: int) -> dict[int, dict[str, float]]:
    """
    Causally compute latest physical Stuff Ceiling Index (`stuff_z`) and `stuff_gap`
    for MLB relievers (`Season <= as_of_year`) from `mlb_pitching_with_statcast.csv`.
    Formula: `stuff_z = 0.45 * z(vFA/FBv) + 0.35 * z(SwStr%) + 0.20 * z(K%)` (standardized on RPs).
    """
    yr_key = int(as_of_year)
    if yr_key in _RP_STUFF_CACHE:
        return _RP_STUFF_CACHE[yr_key]

    out: dict[int, dict[str, float]] = {}
    pit_path = Config.Paths.DATA_DIR / "historic_mlb" / "mlb_pitching_with_statcast.csv"
    if not pit_path.exists():
        _RP_STUFF_CACHE[yr_key] = out
        return out

    try:
        use_cols = ["mlbam_id", "Season", "IP", "G", "GS", "FIP", "FBv", "vFA (sc)", "vFA (pi)", "SwStr%", "K%"]
        hdr = pd.read_csv(pit_path, nrows=0).columns.tolist()
        df = pd.read_csv(pit_path, usecols=[c for c in use_cols if c in hdr], low_memory=False)
        if "mlbam_id" not in df.columns or "Season" not in df.columns:
            _RP_STUFF_CACHE[yr_key] = out
            return out

        df = df[df["Season"].between(max(2016, yr_key - 10), yr_key) & df["mlbam_id"].notna()].copy()
        fbv = pd.Series(np.nan, index=df.index, dtype=float)
        for c in ("vFA (sc)", "FBv", "vFA (pi)"):
            if c in df.columns:
                fbv = fbv.fillna(pd.to_numeric(df[c], errors="coerce"))
        df["fbv_best"] = fbv

        for c in ("IP", "G", "GS", "FIP", "SwStr%", "K%"):
            df[c] = pd.to_numeric(df[c], errors="coerce") if c in df.columns else np.nan
        if df["SwStr%"].dropna().median() > 1.0:
            df["SwStr%"] = df["SwStr%"] / 100.0
        if df["K%"].dropna().median() > 1.0:
            df["K%"] = df["K%"] / 100.0

        is_rp = (df["GS"].fillna(0.0) / np.maximum(df["G"].fillna(1.0), 1.0) < 0.25) & (df["IP"] >= 10.0)
        z_fbv = np.full(len(df), np.nan)
        z_sw = np.full(len(df), np.nan)
        z_k = np.full(len(df), np.nan)
        for yr_i, grp in df[is_rp].groupby("Season"):
            m = (df["Season"] == yr_i).values
            for col, arr in (("fbv_best", z_fbv), ("SwStr%", z_sw), ("K%", z_k)):
                vals = grp[col].dropna()
                if len(vals) >= 30:
                    arr[m] = (df.loc[m, col].values - float(vals.mean())) / max(float(vals.std()), 1e-4)

        raw_idx = (
            0.45 * np.nan_to_num(z_fbv, nan=0.0)
            + 0.35 * np.nan_to_num(z_sw, nan=0.0)
            + 0.20 * np.nan_to_num(z_k, nan=0.0)
        )
        all_miss = np.isnan(z_fbv) & np.isnan(z_sw) & np.isnan(z_k)
        raw_idx[all_miss] = np.nan

        ref_vals = raw_idx[is_rp.values]
        ref_vals = ref_vals[~np.isnan(ref_vals)]
        if len(ref_vals) >= 30:
            df["stuff_z"] = (raw_idx - float(np.mean(ref_vals))) / max(float(np.std(ref_vals)), 1e-4)
        else:
            df["stuff_z"] = raw_idx

        fip_z = np.clip((3.95 - df["FIP"].fillna(3.95)) / 0.85, -2.0, 2.5)
        df["stuff_gap"] = np.clip(df["stuff_z"] - 0.55 * fip_z, -1.5, 3.0)

        recent = df[(df["Season"] >= yr_key - 3) & (df["IP"] >= 5.0)].sort_values("Season", ascending=False)
        for pid, grp in recent.groupby("mlbam_id", sort=False):
            top2 = grp.head(2)
            w = np.array([1.0, 0.55][:len(top2)]) * np.clip(top2["IP"].values / 25.0, 0.35, 1.5)
            sz_vals = top2["stuff_z"].values
            sg_vals = top2["stuff_gap"].values
            valid = ~np.isnan(sz_vals)
            if valid.any():
                out[int(pid)] = {
                    "stuff_z": float(np.sum(sz_vals[valid] * w[valid]) / np.sum(w[valid])),
                    "stuff_gap": float(np.sum(sg_vals[valid] * w[valid]) / np.sum(w[valid])),
                }
    except Exception as exc:
        logger.warning(f"Could not compute RP stuff lookup ({exc}); using neutral 0.0 fallback")

    _RP_STUFF_CACHE[yr_key] = out
    return out


def _load_career_volume_lookup(as_of_year: int) -> dict[int, dict[str, float]]:
    """
    Compute career MLB PA and IP through `as_of_year` (prior seasons + any
    in-progress `as_of_year` stats) for experience-scaled dispersion & rookie blending.
    """
    vol: dict[int, dict[str, float]] = {}

    bat_files = [Config.Paths.HISTORIC_BATTING_FILE_CLASSIC]
    cur_bat = Config.Paths.DATA_DIR / "current_season" / f"mlb_batting_data_{as_of_year}_{as_of_year}.csv"
    if cur_bat.exists():
        bat_files.append(cur_bat)

    for path in bat_files:
        if not path.exists():
            continue
        cols_b = ["mlbam_id", "Season", "PA"]
        try:
            hdr = pd.read_csv(path, nrows=0).columns
            for opt_c in ("WAR", "wRC+", "xwOBA"):
                if opt_c in hdr:
                    cols_b.append(opt_c)
        except Exception:
            pass
        df = pd.read_csv(path, usecols=cols_b, low_memory=False)
        df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce")
        df["Season"] = pd.to_numeric(df["Season"], errors="coerce")
        df["PA"] = pd.to_numeric(df["PA"], errors="coerce").fillna(0.0)
        if "WAR" in df.columns:
            df["WAR"] = pd.to_numeric(df["WAR"], errors="coerce").fillna(0.0)
        if "wRC+" in df.columns:
            df["wRC+"] = pd.to_numeric(df["wRC+"], errors="coerce")
        if "xwOBA" in df.columns:
            df["xwOBA"] = pd.to_numeric(df["xwOBA"], errors="coerce")
        df = df[(df["mlbam_id"].notna()) & (df["Season"] <= as_of_year)]
        # Avoid double counting as_of_year if present in both historic and current_season
        if path != Config.Paths.HISTORIC_BATTING_FILE_CLASSIC:
            df = df[df["Season"] == as_of_year]
        else:
            if cur_bat.exists():
                df = df[df["Season"] < as_of_year]
        for fg, s in df.groupby("mlbam_id")["PA"].sum().items():
            entry = vol.setdefault(int(fg), {"pa": 0.0, "ip": 0.0, "peak3_war": 0.0, "wrc_num": 0.0, "wrc_den": 0.0, "xw_num": 0.0, "xw_den": 0.0, "fip_num": 0.0, "fip_den": 0.0})
            entry["pa"] += float(s)
        if "wRC+" in df.columns:
            sub_w = df[df["wRC+"].notna() & (df["PA"] > 0)]
            if not sub_w.empty:
                w_num = (sub_w["wRC+"] * sub_w["PA"]).groupby(sub_w["mlbam_id"]).sum()
                w_den = sub_w.groupby("mlbam_id")["PA"].sum()
                for fg in w_den.index:
                    entry = vol.setdefault(int(fg), {"pa": 0.0, "ip": 0.0, "peak3_war": 0.0, "wrc_num": 0.0, "wrc_den": 0.0, "xw_num": 0.0, "xw_den": 0.0, "fip_num": 0.0, "fip_den": 0.0})
                    entry["wrc_num"] += float(w_num.loc[fg])
                    entry["wrc_den"] += float(w_den.loc[fg])
        if "xwOBA" in df.columns:
            sub_x = df[df["xwOBA"].notna() & (df["PA"] > 0)]
            if not sub_x.empty:
                x_num = (sub_x["xwOBA"] * sub_x["PA"]).groupby(sub_x["mlbam_id"]).sum()
                x_den = sub_x.groupby("mlbam_id")["PA"].sum()
                for fg in x_den.index:
                    entry = vol.setdefault(int(fg), {"pa": 0.0, "ip": 0.0, "peak3_war": 0.0, "wrc_num": 0.0, "wrc_den": 0.0, "xw_num": 0.0, "xw_den": 0.0, "fip_num": 0.0, "fip_den": 0.0})
                    entry["xw_num"] += float(x_num.loc[fg])
                    entry["xw_den"] += float(x_den.loc[fg])
        if "WAR" in df.columns:
            rec = df[df["Season"] >= as_of_year - 3]
            for fg, pw in rec.groupby("mlbam_id")["WAR"].max().items():
                entry = vol.setdefault(int(fg), {"pa": 0.0, "ip": 0.0, "peak3_war": 0.0, "wrc_num": 0.0, "wrc_den": 0.0, "xw_num": 0.0, "xw_den": 0.0, "fip_num": 0.0, "fip_den": 0.0})
                entry["peak3_war"] = max(entry["peak3_war"], float(pw))

    pit_files = [Config.Paths.HISTORIC_PITCHING_FILE_CLASSIC]
    cur_pit = Config.Paths.DATA_DIR / "current_season" / f"mlb_pitching_data_{as_of_year}_{as_of_year}.csv"
    if cur_pit.exists():
        pit_files.append(cur_pit)

    for path in pit_files:
        if not path.exists():
            continue
        cols_p = ["mlbam_id", "Season", "IP"]
        try:
            hdr = pd.read_csv(path, nrows=0).columns
            if "FIP" in hdr:
                cols_p.append("FIP")
        except Exception:
            pass
        df = pd.read_csv(path, usecols=cols_p, low_memory=False)
        df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce")
        df["Season"] = pd.to_numeric(df["Season"], errors="coerce")
        df["IP"] = pd.to_numeric(df["IP"], errors="coerce").fillna(0.0)
        if "FIP" in df.columns:
            df["FIP"] = pd.to_numeric(df["FIP"], errors="coerce")
        df = df[(df["mlbam_id"].notna()) & (df["Season"] <= as_of_year)]
        if path != Config.Paths.HISTORIC_PITCHING_FILE_CLASSIC:
            df = df[df["Season"] == as_of_year]
        else:
            if cur_pit.exists():
                df = df[df["Season"] < as_of_year]
        for fg, s in df.groupby("mlbam_id")["IP"].sum().items():
            entry = vol.setdefault(int(fg), {"pa": 0.0, "ip": 0.0, "peak3_war": 0.0, "wrc_num": 0.0, "wrc_den": 0.0, "xw_num": 0.0, "xw_den": 0.0, "fip_num": 0.0, "fip_den": 0.0})
            entry["ip"] += float(s)
        if "FIP" in df.columns:
            sub_f = df[df["FIP"].notna() & (df["IP"] > 0)]
            if not sub_f.empty:
                f_num = (sub_f["FIP"] * sub_f["IP"]).groupby(sub_f["mlbam_id"]).sum()
                f_den = sub_f.groupby("mlbam_id")["IP"].sum()
                for fg in f_den.index:
                    entry = vol.setdefault(int(fg), {"pa": 0.0, "ip": 0.0, "peak3_war": 0.0, "wrc_num": 0.0, "wrc_den": 0.0, "xw_num": 0.0, "xw_den": 0.0, "fip_num": 0.0, "fip_den": 0.0})
                    entry["fip_num"] += float(f_num.loc[fg])
                    entry["fip_den"] += float(f_den.loc[fg])

    for entry in vol.values():
        wrc_c = (entry["wrc_num"] / entry["wrc_den"]) if entry.get("wrc_den", 0.0) > 0 else np.nan
        xw_c = (entry["xw_num"] / entry["xw_den"]) if entry.get("xw_den", 0.0) >= 100.0 else np.nan
        if pd.notna(wrc_c) and pd.notna(xw_c):
            entry["bat_q"] = 0.55 * wrc_c + 0.45 * (100.0 + (xw_c - 0.318) * 700.0)
        elif pd.notna(wrc_c):
            entry["bat_q"] = wrc_c
        elif pd.notna(xw_c):
            entry["bat_q"] = 100.0 + (xw_c - 0.318) * 700.0
        else:
            entry["bat_q"] = np.nan
        entry["fip_career"] = (entry["fip_num"] / entry["fip_den"]) if entry.get("fip_den", 0.0) > 0 else np.nan

    return vol


def _draw_per_player_rng(
    player_ids: list[int],
    M: int,
    T: int,
    base_seed: int,
) -> dict[str, np.ndarray]:
    """Generate deterministic per-player Monte Carlo RNG draws via SeedSequence([base_seed, mlbam_id]).

    Using a fixed draw horizon `T_draw = max(T, 16)` guarantees bit-for-bit identical draws
    for player `pid` whether simulated in a 1,091-player league batch or a 1-player revaluation.
    """
    N = len(player_ids)
    T_draw = max(T, 16)
    t_df = 7.0
    t_scale = math.sqrt((t_df - 2.0) / t_df)

    eps_norm = np.empty((N, M, T), dtype=float)
    eps_t = np.empty((N, M, T), dtype=float)
    eta_perm_norm = np.empty((N, M), dtype=float)
    eta_perm_t = np.empty((N, M), dtype=float)
    u_blend = np.empty((N, M), dtype=float)
    u_regime = np.empty((N, M), dtype=float)
    eta_within = np.empty((N, M), dtype=float)
    u_v3 = np.empty((N, M), dtype=float)
    eta_def = np.empty((N, M), dtype=float)
    waiver_rng = np.empty((N, M, T), dtype=float)

    for i, pid in enumerate(player_ids):
        rng_i = np.random.default_rng(np.random.SeedSequence([int(base_seed), int(pid)]))
        eps_norm[i] = rng_i.standard_normal((M, T_draw))[:, :T]
        eps_t[i] = np.clip(rng_i.standard_t(t_df, size=(M, T_draw)) * t_scale, -4.5, 4.5)[:, :T]
        eta_perm_norm[i] = rng_i.standard_normal(M)
        eta_perm_t[i] = np.clip(rng_i.standard_t(t_df, size=M) * t_scale, -4.0, 4.5)
        u_blend[i] = rng_i.random(M)
        u_regime[i] = rng_i.random(M)
        eta_within[i] = rng_i.standard_normal(M)
        u_v3[i] = rng_i.uniform(0.01, 0.99, size=M)
        eta_def[i] = rng_i.standard_normal(M)
        waiver_rng[i] = rng_i.random((M, T_draw))[:, :T]

    return {
        "eps_norm": eps_norm,
        "eps_t": eps_t,
        "eta_perm_norm": eta_perm_norm,
        "eta_perm_t": eta_perm_t,
        "u_blend": u_blend,
        "u_regime": u_regime,
        "eta_within": eta_within,
        "u_v3": u_v3,
        "eta_def": eta_def,
        "waiver_rng": waiver_rng,
    }


def _draw_per_player_disp_rng(
    player_ids: list[int],
    M: int,
    T: int,
    base_seed: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Generate deterministic per-player post-pricing dispersion draws (isolated from pricing)."""
    N = len(player_ids)
    T_draw = max(T, 16)
    u_il = np.empty((N, M, T), dtype=float)
    u_loss = np.empty((N, M, T), dtype=float)
    eps_fl = np.empty((N, M, T), dtype=float)
    disp_seed = int(base_seed) + 9999
    for i, pid in enumerate(player_ids):
        rng_i = np.random.default_rng(np.random.SeedSequence([disp_seed, int(pid)]))
        u_il[i] = rng_i.random((M, T_draw))[:, :T]
        u_loss[i] = rng_i.random((M, T_draw))[:, :T]
        eps_fl[i] = rng_i.standard_normal((M, T_draw))[:, :T]
    return u_il, u_loss, eps_fl


def calculate_trade_values(
    df: pd.DataFrame,
    current_year: Optional[int] = None,
    apply_ros_fraction: Optional[bool] = None,
    save_snapshots_path: Optional[Path] = None,
) -> pd.DataFrame:
    """
    Run the vectorized Monte Carlo career simulator across all controlled players.

    Populates `trade_value` (expected NPV surplus), `trade_value_p10`,
    `trade_value_p50`, `trade_value_p90`, and updates `probable_fa_year`
    where Monte Carlo modal control differs.
    """
    if current_year is None:
        current_year = CURRENT_YEAR
    if apply_ros_fraction is None:
        apply_ros_fraction = (current_year == CURRENT_YEAR)

    Config.Market.load_calibration()
    mc_cfg = Config.MonteCarlo
    mkt_cfg = Config.Market

    result = df.copy()
    status_col = "Status" if "Status" in result.columns else "Normalized_Status"
    role_col = "player_role" if "player_role" in result.columns else "position_group"
    sal_col = "salary_cost" if "salary_cost" in result.columns else "contract_value"

    for col in ("trade_value", "trade_value_p10", "trade_value_p50", "trade_value_p90"):
        result[col] = np.nan

    # Remaining-season fraction per team (1.0 in preseason or historical snapshots)
    games_map: dict[str, int] = {}
    if apply_ros_fraction:
        try:
            from engine.valuation.pipelines.ros import fetch_team_games_played, _team_remaining_fraction
            games_map = fetch_team_games_played(current_year)
        except Exception:
            games_map = {}

    career_vol_map = _load_career_volume_lookup(current_year)
    recent_prospects = load_recent_prospect_info(
        as_of_year=current_year,
        recency_years=Config.Prospects.RECENCY_YEARS,
    )
    # Load upper-MiLB equivalent volume so high-pedigree debutants get epistemic credit
    # for verified AAA/AA/A+ workload (eff_epistemic_vol = c_vol + 0.5 * equiv_milb_vol).
    try:
        from engine.projections.milb_translations import load_milb_batter_priors, load_milb_pitcher_priors
        milb_bat_equiv = load_milb_batter_priors(current_year, lookback_years=2)
        milb_pit_equiv = load_milb_pitcher_priors(current_year, lookback_years=2)
    except Exception:
        milb_bat_equiv, milb_pit_equiv = {}, {}

    future_df = result[result["Year"] >= current_year].copy()
    if future_df.empty:
        return result

    # Filter to active team-controlled players (exclude unsigned Free Agents 'FA')
    max_fa_year = int(min(2042, max(current_year + 16, future_df["fa_year"].dropna().max() if "fa_year" in future_df.columns and future_df["fa_year"].notna().any() else current_year + 15)))
    T = max(1, max_fa_year - current_year)
    years_grid = np.arange(current_year, current_year + T, dtype=int)

    player_ids: list[int] = []
    player_roles: list[str] = []
    player_positions: list[str] = []
    is_catcher_list: list[bool] = []
    player_teams: list[str] = []
    rem_fracs: list[float] = []
    career_vols: list[float] = []
    eff_epistemic_vols: list[float] = []
    has_signed_extension: list[bool] = []

    mu_war_list = []
    age_list = []
    status_list = []
    fixed_sal_list = []
    fixed_buyout_list = []
    full_sal_0_list: list[float] = []
    raw_prod_list = []
    pt_share_list = []
    pa_list = []
    econ_delta_list = []
    def_war_list = []
    fip_gap_list = []
    pit_share_list = []
    tw_disc_list = []
    rp_sp_w_list = []
    rp_ip_list = []
    prod_col = "production_value" if "production_value" in result.columns else "Base_Value"
    # Track recent 3-yr peak WAR for empirical heteroscedastic dispersion
    peak3_wars: list[float] = []
    sigma_boost_list = []
    epistemic_credit_list = []
    peak_fv_list = []
    quality_list = []
    snapshot_meta: dict[int, dict] = {}

    rpw = float(Config.WAR.RPW)

    for pid, grp in future_df.groupby("mlbam_id", sort=False):
        grp_sorted = grp.sort_values("Year")
        cur_rows = grp_sorted[grp_sorted["Year"] == current_year]
        team_val = str(cur_rows["Team"].iloc[0] if not cur_rows.empty else grp_sorted["Team"].iloc[0] or "FA").strip()

        # Free agents / restricted-list players without an active MLB club have no trade value
        if not team_val or team_val.upper() == "FA":
            continue

        fa_yr = grp_sorted["fa_year"].iloc[0] if "fa_year" in grp_sorted.columns else np.nan
        if pd.isna(fa_yr) or float(fa_yr) <= current_year:
            continue

        role_raw = str(grp_sorted[role_col].iloc[0] if role_col in grp_sorted.columns else "Batter")
        role = "SP" if role_raw == "SP" else ("RP" if role_raw == "RP" else "Batter")

        r_frac = 1.0
        if apply_ros_fraction and games_map:
            try:
                from engine.valuation.pipelines.ros import _team_remaining_fraction
                r_frac = float(_team_remaining_fraction(team_val, games_map))
            except Exception:
                r_frac = 1.0

        # If current season is complete (offseason) and player reaches FA before next season, 0 control remains
        if r_frac <= 1e-6 and float(fa_yr) <= current_year + 1:
            continue

        c_entry = career_vol_map.get(int(pid), {"pa": 0.0, "ip": 0.0, "peak3_war": 0.0})
        c_vol = c_entry["pa"] if role == "Batter" else c_entry["ip"]
        if role == "Batter":
            equiv_milb = float(milb_bat_equiv.get(int(pid), {}).get("equiv_pa", 0.0) or 0.0)
        else:
            equiv_milb = float(milb_pit_equiv.get(int(pid), {}).get("equiv_ip", 0.0) or 0.0)
        eff_ep_vol = c_vol + 0.5 * equiv_milb
        c_peak3 = float(c_entry.get("peak3_war", 0.0))

        yr_index = grp_sorted.drop_duplicates("Year").set_index("Year")
        mu_w = np.zeros(T, dtype=float)
        ages = np.zeros(T, dtype=float)
        st_codes = np.zeros(T, dtype=int)  # default _ST_FA = 0
        f_sal = np.zeros(T, dtype=float)
        f_buyout = np.full(T, np.nan, dtype=float)
        full_sal_0_val = 0.0
        raw_p = np.zeros(T, dtype=float)
        pt_sh = np.ones(T, dtype=float)
        rp_sp_w_p = np.zeros(T, dtype=float)
        rp_ip_p = np.full(T, 60.0, dtype=float)
        pa_arr = np.full(T, 600.0, dtype=float)
        econ_d = np.zeros(T, dtype=float)
        def_w_arr = np.zeros(T, dtype=float)
        fip_g = np.zeros(T, dtype=float)
        pit_sh = np.ones(T, dtype=float)
        tw_disc = np.zeros(T, dtype=float)
        pos_primary = (
            str(grp_sorted["Position"].dropna().iloc[0]).strip().upper()
            if ("Position" in grp_sorted.columns and grp_sorted["Position"].notna().any())
            else ""
        )

        base_age = float(grp_sorted["Age"].dropna().iloc[0]) if grp_sorted["Age"].notna().any() else 27.0
        base_age_yr = int(grp_sorted.loc[grp_sorted["Age"].notna(), "Year"].iloc[0]) if grp_sorted["Age"].notna().any() else current_year

        spot_col = "Spotrac_Salary" if "Spotrac_Salary" in yr_index.columns else (
            "spotrac_salary" if "spotrac_salary" in yr_index.columns else None
        )
        has_multi_yr_contract = False
        for chk_yr in yr_index.index:
            if chk_yr >= float(fa_yr):
                continue
            chk_r = yr_index.loc[chk_yr]
            chk_st = str(chk_r.get(status_col, "Free Agent") or "Free Agent")
            chk_code = _STATUS_TO_CODE.get(chk_st, _ST_FA)
            if chk_code in (_ST_SIGNED, _ST_TEAM_OPT, _ST_PLAYER_OPT, _ST_MUTUAL_OPT):
                has_multi_yr_contract = True
                break
            if chk_yr > current_year and spot_col is not None:
                sp_v = chk_r.get(spot_col, np.nan)
                if pd.notna(sp_v) and float(sp_v) > 0:
                    has_multi_yr_contract = True
                    break

        signed_any = has_multi_yr_contract
        # Track full per-year stat arrays across years_grid (including post-control years)
        # so single-player revaluation can apply exact war_engine overrides and extend years_control
        # along the player's actual projected aging curve.
        snap_stats_by_yr: list[dict] = []
        for t_idx, yr in enumerate(years_grid):
            ages[t_idx] = base_age + (yr - base_age_yr)
            if yr in yr_index.index:
                _sr = yr_index.loc[yr]
                def _fnum(k_list, default=None):
                    for _k in k_list:
                        if _k in _sr.index:
                            _v = _sr.get(_k)
                            if pd.notna(_v):
                                return float(_v)
                    return default
                snap_stats_by_yr.append({
                    "year": int(yr),
                    "age": float(ages[t_idx]),
                    "status_str": str(_sr.get(status_col, "Free Agent") or "Free Agent"),
                    "war": _fnum(["WAR"], 0.0),
                    "war_bat": _fnum(["WAR_batter", "WAR_bat", "war_bat"]),
                    "war_pit": _fnum(["WAR_pitcher", "WAR_pit", "war_pit"]),
                    "g_bat": _fnum(["G_bat", "g_bat"]),
                    "pa": _fnum(["PA", "pa"]),
                    "woba": _fnum(["wOBA", "woba"]),
                    "wrc_plus": _fnum(["wRC+", "wrc_plus"]),
                    "bat": _fnum(["Bat", "bat"]),
                    "bsr": _fnum(["BsR", "bsr"]),
                    "fld": _fnum(["Fld", "fld"]),
                    "pos_adj": _fnum(["Pos", "pos_adj"]),
                    "def_value": _fnum(["Def", "def_value"]),
                    "g_pit": _fnum(["G_pit", "g_pit", "G"]),
                    "gs": _fnum(["GS", "gs"]),
                    "ip": _fnum(["IP", "ip"]),
                    "fip": _fnum(["FIP", "fip"]),
                    "era": _fnum(["ERA", "era"]),
                    "gmli": _fnum(["gmLI", "gmli"], 1.0),
                    "spotrac_salary": _fnum([spot_col] if spot_col else []),
                })
            else:
                snap_stats_by_yr.append({
                    "year": int(yr),
                    "age": float(ages[t_idx]),
                    "status_str": "Free Agent",
                    "war": 0.0,
                })
            if yr >= float(fa_yr) or yr not in yr_index.index:
                st_codes[t_idx] = _ST_FA
                continue

            r = yr_index.loc[yr]
            st_str = str(r.get(status_col, "Free Agent") or "Free Agent")
            code = _STATUS_TO_CODE.get(st_str, _ST_SIGNED if pd.notna(r.get(sal_col)) else _ST_FA)

            # Pre-FA extension buyout years: Spotrac labels contracted Pre-Arb/Arb buyout years
            # as 'Pre-Arb' / 'Arb-1..4' with explicit Spotrac_Salary > 0. Those years are
            # guaranteed club obligations (not dynamic arb or free non-tender years).
            spot_v = r.get(spot_col, np.nan) if spot_col is not None else np.nan
            has_spot_sal = pd.notna(spot_v) and float(spot_v) > 0
            if code in (_ST_PREARB, _ST_ARB1, _ST_ARB2, _ST_ARB3, _ST_ARB4):
                if (t_idx >= 1 and has_spot_sal) or (t_idx == 0 and has_multi_yr_contract and has_spot_sal):
                    code = _ST_SIGNED
                    signed_any = True

            st_codes[t_idx] = code
            if code in (_ST_SIGNED, _ST_TEAM_OPT, _ST_PLAYER_OPT, _ST_MUTUAL_OPT):
                signed_any = True

            w_val = r.get("WAR", 0.0)
            mu_w[t_idx] = 0.0 if pd.isna(w_val) else float(w_val)
            # For two-way players (e.g. Ohtani SP/DH), track pitching WAR share and compute
            # smooth 26-man active roster-slot discount: 0.75 * clip(min(WAR_bat, WAR_pit) / 1.5, 0, 1).
            wb_v = r.get("WAR_batter", r.get("WAR_bat", r.get("war_bat", np.nan)))
            wp_v = r.get("WAR_pitcher", r.get("WAR_pit", r.get("war_pit", np.nan)))
            if role == "SP" and pd.notna(wb_v) and pd.notna(wp_v) and float(wb_v) > 0.5 and mu_w[t_idx] > 0.5:
                pit_sh[t_idx] = float(np.clip(max(0.0, float(wp_v)) / max(mu_w[t_idx], 0.5), 0.0, 1.0))
                if float(wp_v) > 0.0:
                    tw_disc[t_idx] = float(mkt_cfg.TWO_WAY_SLOT_DISCOUNT) * float(
                        np.clip(min(float(wb_v), float(wp_v)) / 1.5, 0.0, 1.0)
                    )

            s_val = r.get(sal_col, np.nan)
            f_sal[t_idx] = 0.0 if pd.isna(s_val) else float(s_val)
            bo_val = r.get("Option_Buyout", r.get("option_buyout", np.nan))
            if pd.notna(bo_val):
                f_buyout[t_idx] = float(bo_val)
            if t_idx == 0:
                pay_v = r.get("Payroll", np.nan)
                if pd.notna(spot_v) and float(spot_v) > 0:
                    full_sal_0_val = float(spot_v)
                elif pd.notna(pay_v) and float(pay_v) > 0:
                    full_sal_0_val = float(pay_v)
                elif r_frac > 0.25 and f_sal[0] > 0:
                    full_sal_0_val = f_sal[0] / r_frac

            p_val = r.get(prod_col, np.nan)
            raw_p[t_idx] = 0.0 if pd.isna(p_val) else float(p_val)

            # Extract asymmetric empirical decomposition deltas (positive Pos/Fld discounted;
            # negative DH/1B positional and negative fielding values NEVER shrunk).
            if role == "Batter":
                pa_v = r.get("PA", r.get("pa", 600.0))
                pa_num = 600.0 if pd.isna(pa_v) else float(pa_v)
                pa_arr[t_idx] = max(0.0, pa_num)
                denom = 600.0 * (r_frac if t_idx == 0 else 1.0)
                pt_sh[t_idx] = float(np.clip(pa_num / max(denom, 60.0), 0.15, 1.0))

                pos_w_pos = float(mkt_cfg.BATTER_POS_WEIGHT_CATCHER if pos_primary == "C" else mkt_cfg.BATTER_POS_WEIGHT)
                fld_v = r.get("Fld", np.nan)
                pos_v = r.get("Pos", np.nan)
                def_v = r.get("Def", r.get("def_value", np.nan))
                if pd.notna(def_v):
                    def_w_arr[t_idx] = float(def_v) / rpw
                elif pd.notna(fld_v) and pd.notna(pos_v):
                    def_w_arr[t_idx] = (float(fld_v) + float(pos_v)) / rpw
                elif pd.notna(pos_v):
                    def_w_arr[t_idx] = float(pos_v) / rpw
                elif pd.notna(fld_v):
                    def_w_arr[t_idx] = float(fld_v) / rpw
                if pd.notna(fld_v) and (pd.notna(pos_v) or pd.notna(def_v)):
                    fld_w = float(fld_v) / rpw
                    pos_w = (float(def_v) - float(fld_v)) / rpw if pd.notna(def_v) else float(pos_v) / rpw
                    econ_d[t_idx] = (
                        (pos_w_pos - 1.0) * max(pos_w, 0.0)
                        + (mkt_cfg.BATTER_POS_NEG_WEIGHT - 1.0) * min(pos_w, 0.0)
                        + (mkt_cfg.BATTER_FLD_WEIGHT - 1.0) * max(fld_w, 0.0)
                        + (mkt_cfg.BATTER_FLD_NEG_WEIGHT - 1.0) * min(fld_w, 0.0)
                    )
                elif pd.notna(def_v):
                    dw = float(def_v) / rpw
                    econ_d[t_idx] = (
                        (mkt_cfg.BATTER_DEF_FALLBACK_WEIGHT - 1.0) * max(dw, 0.0)
                        + (mkt_cfg.BATTER_DEF_NEG_FALLBACK_WEIGHT - 1.0) * min(dw, 0.0)
                    )
            elif role == "SP":
                ip_v = r.get("IP", r.get("ip", 160.0))
                denom = 160.0 * (r_frac if t_idx == 0 else 1.0)
                if pit_sh[t_idx] < 0.99:
                    # Two-way SP/DH carries full-time workload (PA + IP) and DH Def_WAR
                    pt_sh[t_idx] = 1.0
                    fld_v = r.get("Fld", np.nan)
                    pos_v = r.get("Pos", np.nan)
                    def_v = r.get("Def", r.get("def_value", np.nan))
                    if pd.notna(def_v):
                        def_w_arr[t_idx] = float(def_v) / rpw
                    elif pd.notna(fld_v) and pd.notna(pos_v):
                        def_w_arr[t_idx] = (float(fld_v) + float(pos_v)) / rpw
                    if pd.notna(fld_v) and (pd.notna(pos_v) or pd.notna(def_v)):
                        fld_w = float(fld_v) / rpw
                        pos_w = (float(def_v) - float(fld_v)) / rpw if pd.notna(def_v) else float(pos_v) / rpw
                        econ_d[t_idx] = (
                            (mkt_cfg.BATTER_POS_WEIGHT - 1.0) * max(pos_w, 0.0)
                            + (mkt_cfg.BATTER_POS_NEG_WEIGHT - 1.0) * min(pos_w, 0.0)
                            + (mkt_cfg.BATTER_FLD_WEIGHT - 1.0) * max(fld_w, 0.0)
                            + (mkt_cfg.BATTER_FLD_NEG_WEIGHT - 1.0) * min(fld_w, 0.0)
                        )
                    elif pd.notna(def_v):
                        dw = float(def_v) / rpw
                        econ_d[t_idx] = (
                            (mkt_cfg.BATTER_DEF_FALLBACK_WEIGHT - 1.0) * max(dw, 0.0)
                            + (mkt_cfg.BATTER_DEF_NEG_FALLBACK_WEIGHT - 1.0) * min(dw, 0.0)
                        )
                else:
                    pt_sh[t_idx] = float(np.clip((160.0 if pd.isna(ip_v) else float(ip_v)) / max(denom, 20.0), 0.15, 1.0))
                fip_v = r.get("FIP", r.get("fip", np.nan))
                if pd.notna(fip_v):
                    fip_g[t_idx] = float(np.clip(mkt_cfg.SP_FIP_PIVOT - float(fip_v), 0.0, 1.85))
            else:
                ip_v = r.get("IP", r.get("ip", np.nan))
                denom = 65.0 * (r_frac if t_idx == 0 else 1.0)
                pt_sh[t_idx] = float(np.clip((65.0 if pd.isna(ip_v) else float(ip_v)) / max(denom, 10.0), 0.25, 1.0))
                if pd.notna(ip_v) and float(ip_v) > 0.0:
                    ip_ann_v = float(ip_v) / r_frac if (t_idx == 0 and r_frac > 0.05) else float(ip_v)
                    rp_ip_p[t_idx] = float(np.clip(ip_ann_v, 30.0, 95.0))
                gs_v = r.get("GS", r.get("gs", 0.0))
                if pd.notna(gs_v) and float(gs_v) >= 4.0:
                    rp_sp_w_p[t_idx] = float(np.clip(float(gs_v) / 15.0, 0.0, 1.0))
                fip_v = r.get("FIP", r.get("fip", np.nan))
                if pd.notna(fip_v):
                    fip_g[t_idx] = float(np.clip(mkt_cfg.SCURVE_RP["fip_ref"] - float(fip_v), 0.0, 1.60))

        if (st_codes == _ST_FA).all():
            continue

        # Extract empirical pedigree (peak FV) and bat/pitching quality for upside_calibration.json
        pinfo_up = recent_prospects.get(int(pid))
        elite_sigma_boost = 1.0
        elite_epistemic_credit = 0.0
        peak_fv_val = 0.0
        if pinfo_up is not None and base_age <= 26.5:
            fv_num = float(pinfo_up.get("fv") or 0.0)
            t100 = pinfo_up.get("top_100")
            peak_fv_val = fv_num if fv_num > 0 else (55.0 if (pd.notna(t100) and float(t100) <= 50.0) else 0.0)
            is_elite_pedigree = (fv_num >= 55.0) or (pd.notna(t100) and float(t100) <= 50.0)
            if is_elite_pedigree and base_age <= 25.5:
                eff_fv = fv_num if fv_num >= 55.0 else 55.0
                fv_steps = float(np.clip((eff_fv - 55.0) / 5.0, 0.0, 3.0))
                stab_limit = (600.0 + 150.0 * fv_steps) if role == "Batter" else ((140.0 + 35.0 * fv_steps) if role == "SP" else 60.0)
                if c_vol < stab_limit:
                    rem_scout = 1.0 - float(np.clip(c_vol / max(stab_limit, 1.0), 0.12, 1.0))
                    fv_upside_scale = float(np.clip((eff_fv - 50.0) / 20.0, 0.0, 1.0))
                    elite_epistemic_credit = 0.45 * fv_upside_scale * rem_scout

        # Value-scaled career quality feature (matches calibrate_upside.py 100%)
        if role == "Batter":
            bat_q_car = c_entry.get("bat_q", np.nan)
            if pd.notna(bat_q_car) and c_vol >= 100.0:
                q_val = float(np.clip((float(bat_q_car) - 100.0) / 30.0, -1.0, 2.5))
            else:
                wrc_vals = pd.to_numeric(grp_sorted.get("wRC+", pd.Series(dtype=float)), errors="coerce").dropna()
                if not wrc_vals.empty:
                    q_val = float(np.clip((float(wrc_vals.iloc[0]) - 100.0) / 30.0, -1.0, 2.5))
                else:
                    q_val = float(np.clip((float(mu_w[min(1, T - 1)]) - 2.0) / 2.5, -1.0, 2.5))
        else:
            fip_car = c_entry.get("fip_career", np.nan)
            fip_piv = mkt_cfg.SP_FIP_PIVOT if role == "SP" else mkt_cfg.RP_FIP_PIVOT
            if pd.notna(fip_car) and c_vol >= (40.0 if role == "SP" else 20.0):
                q_val = float(np.clip((fip_piv - float(fip_car)) / 1.0, -1.0, 2.0))
            else:
                q_val = float(np.clip(float(fip_g[min(1, T - 1)]), -1.0, 2.0))

        player_ids.append(int(pid))
        player_roles.append(role)
        player_positions.append(pos_primary or role)
        is_catcher_list.append(pos_primary == "C")
        player_teams.append(team_val)
        rem_fracs.append(r_frac)
        career_vols.append(c_vol)
        eff_epistemic_vols.append(eff_ep_vol)
        has_signed_extension.append(signed_any)
        mu_war_list.append(mu_w)
        age_list.append(ages)
        status_list.append(st_codes)
        fixed_sal_list.append(f_sal)
        fixed_buyout_list.append(f_buyout)
        full_sal_0_list.append(full_sal_0_val)
        raw_prod_list.append(raw_p)
        pt_share_list.append(pt_sh)
        pa_list.append(pa_arr)
        econ_delta_list.append(econ_d)
        def_war_list.append(def_w_arr)
        fip_gap_list.append(fip_g)
        pit_share_list.append(pit_sh)
        tw_disc_list.append(tw_disc)
        rp_sp_w_list.append(rp_sp_w_p)
        rp_ip_list.append(rp_ip_p)
        peak3_wars.append(c_peak3)
        sigma_boost_list.append(elite_sigma_boost)
        epistemic_credit_list.append(elite_epistemic_credit)
        peak_fv_list.append(peak_fv_val)
        quality_list.append(q_val)
        snapshot_meta[int(pid)] = {
            "mlbam_id": int(pid),
            "team": team_val,
            "role": role,
            "position": pos_primary or role,
            "is_catcher": bool(pos_primary == "C"),
            "fa_year": int(fa_yr) if pd.notna(fa_yr) else None,
            "rem_frac": float(r_frac),
            "career_vol": float(c_vol),
            "eff_epistemic_vol": float(eff_ep_vol),
            "has_signed_extension": bool(signed_any),
            "full_sal_0": float(full_sal_0_val),
            "peak3_war": float(c_peak3),
            "sigma_boost": float(elite_sigma_boost),
            "epistemic_credit": float(elite_epistemic_credit),
            "peak_fv": float(peak_fv_val),
            "quality": float(q_val),
            "stats_by_year": snap_stats_by_yr,
        }

    N = len(player_ids)
    if N == 0:
        return result

    M = mc_cfg.N_SIMS

    mu_war = np.vstack(mu_war_list)          # (N, T)
    ages = np.vstack(age_list)               # (N, T)
    st_codes = np.vstack(status_list)        # (N, T)
    fixed_sal = np.vstack(fixed_sal_list)    # (N, T)
    fixed_buyout = np.vstack(fixed_buyout_list)  # (N, T)
    full_sal_0 = np.array(full_sal_0_list, dtype=float)  # (N,)
    raw_prod_arr = np.vstack(raw_prod_list)  # (N, T)
    pt_share = np.vstack(pt_share_list)      # (N, T)
    pa_mat = np.vstack(pa_list)              # (N, T)
    econ_delta = np.vstack(econ_delta_list)  # (N, T)
    def_war_mat = np.vstack(def_war_list)    # (N, T)
    is_catcher_arr = np.array(is_catcher_list, dtype=bool)  # (N,)
    fip_gap_0 = np.vstack(fip_gap_list)      # (N, T)
    pit_war_share = np.vstack(pit_share_list)  # (N, T)
    tw_slot_disc = np.vstack(tw_disc_list)     # (N, T)
    rp_sp_w_mat = np.vstack(rp_sp_w_list)      # (N, T)
    rp_ip_mat = np.vstack(rp_ip_list)          # (N, T)
    rem_frac_arr = np.array(rem_fracs)       # (N,)
    sigma_boost_arr = np.array(sigma_boost_list, dtype=float)
    epistemic_credit_arr = np.array(epistemic_credit_list, dtype=float)
    peak_fv_arr_in = np.array(peak_fv_list, dtype=float)
    quality_arr_in = np.array(quality_list, dtype=float)
    peak3_wars_arr = np.array(peak3_wars, dtype=float)
    career_vol_arr_in = np.array(career_vols, dtype=float)
    eff_epistemic_vol_arr_in = np.array(eff_epistemic_vols, dtype=float)
    has_signed_ext_arr = np.array(has_signed_extension, dtype=bool)

    # Pre-resolve external lookups once so _run_mc_kernel is 100% pure NumPy and reusable
    # directly by revalue_single_player() with zero CSV/ML cold-start overhead.
    from engine.projections.batter_spread import load_batter_v3_distributions
    v3_dist_map = load_batter_v3_distributions()
    rp_stuff_lu = _load_rp_stuff_lookup(as_of_year=current_year)

    from .prospect_valuation import calibrate_pipeline_fv_to_fg
    resolved_prospect_blends: dict[int, dict] = {}
    for i, pid in enumerate(player_ids):
        role = player_roles[i]
        c_vol = career_vols[i]
        cup_thresh = mc_cfg.ROOKIE_PROSPECT_BLEND_VOLUME[role]
        pinfo = recent_prospects.get(pid)
        is_graduated = (c_vol >= 130.0) if role == "Batter" else (c_vol >= 45.0)
        pinfo_yr = int(pinfo.get("year") or 0) if pinfo is not None else 0
        is_current_or_graduated = (pinfo is not None) and (pinfo_yr >= current_year or is_graduated)
        has_ranked_pros = (
            is_current_or_graduated
            and (float(pinfo.get("fv") or 0.0) >= 40.0 or pd.notna(pinfo.get("top_100")))
        )
        is_active_cup = (
            (pinfo is not None)
            and (pinfo_yr >= current_year)
            and (float(pinfo.get("fv") or 0.0) >= 45.0)
            and (c_vol < (100.0 if role == "Batter" else 50.0))
        )
        eff_blend_vol = c_vol
        raw_fv = float(pinfo.get("fv")) if (pinfo is not None and pinfo.get("fv") is not None) else None
        eff_top100 = float(pinfo.get("top_100")) if (pinfo is not None and pd.notna(pinfo.get("top_100"))) else None
        org_rank = float(pinfo.get("org_rank")) if (pinfo is not None and pd.notna(pinfo.get("org_rank"))) else None
        pinfo_pos = str(pinfo.get("position") or role) if pinfo is not None else role

        # Smooth MLB Pipeline -> FanGraphs FV scale calibration (retains _rank_multiplier)
        cal_fv = calibrate_pipeline_fv_to_fg(raw_fv, eff_top100) if raw_fv is not None else None
        eff_fv = cal_fv
        ev_dfv = 0.0

        # Bounded post-ranking evidence & age-23+ repeater decay for ranked post-debut batters
        if role == "Batter" and c_vol < cup_thresh and has_ranked_pros and cal_fv is not None:
            try:
                from engine.valuation.playing_time import _get_batter_hist
                from engine.projections.milb_translations import get_milb_season_summary
                h_df = _get_batter_hist(int(pid))
                cur_mlb_rows = h_df[(h_df["season"] == current_year) & (h_df["PA"] > 0)] if (h_df is not None and not h_df.empty) else None
                cur_mlb_pa = float(cur_mlb_rows["PA"].sum()) if (cur_mlb_rows is not None and not cur_mlb_rows.empty) else 0.0
                cur_mlb_wrc = (
                    float(np.average(pd.to_numeric(cur_mlb_rows["wRC+"], errors="coerce").fillna(100.0), weights=cur_mlb_rows["PA"].clip(lower=1.0)))
                    if (cur_mlb_rows is not None and not cur_mlb_rows.empty and "wRC+" in cur_mlb_rows.columns and cur_mlb_rows["wRC+"].notna().any())
                    else 100.0
                )
                mi_szn = get_milb_season_summary(int(pid), current_year)
                cur_milb_pa = float(mi_szn["upper_pa"]) if mi_szn else 0.0
                cur_milb_wrc = float(mi_szn["milb_wrc"]) if mi_szn else 100.0
                tot_cur_pa = cur_mlb_pa + cur_milb_pa
                season_age = float(ages[i, 0])
                if tot_cur_pa >= 150.0:
                    mlb_sh = cur_mlb_pa / max(tot_cur_pa, 1.0)
                    dfv = 0.0
                    # (1) MiLB league/park-adjusted performance vs neutral 112 wRC+
                    if cur_milb_pa >= 80.0:
                        dfv += float(np.clip((cur_milb_wrc - 112.0) / 12.0, -3.0, 2.0)) * (1.0 - 0.50 * mlb_sh)
                    # (2) Older low-MLB-share stagnation (age >= 23, mlb_share < 0.55)
                    if season_age >= 23.0 and mlb_sh < 0.55:
                        dfv -= 1.50 * (season_age - 22.0) * (0.55 - mlb_sh) / 0.55
                    # (3) Age-23+ upper-level repeater regression corroborated by struggling MLB (<90 wRC+)
                    if (
                        mi_szn is not None
                        and season_age >= 23.0
                        and mi_szn.get("is_upper_repeater", False)
                        and cur_mlb_pa >= 40.0
                        and cur_mlb_wrc < 90.0
                        and (float(mi_szn["d_yoy_iso"]) < -0.025 or float(mi_szn["d_yoy_wrc"]) < -15.0)
                    ):
                        iso_pen = max(0.0, (-float(mi_szn["d_yoy_iso"]) - 0.025) / 0.035) * 0.5
                        wrc_pen = max(0.0, (-float(mi_szn["d_yoy_wrc"]) - 15.0) / 25.0) * 0.5
                        dfv -= min(2.5, 1.5 + iso_pen + wrc_pen)
                    if has_signed_extension[i]:
                        dfv *= 0.50
                    ev_dfv = float(np.clip(dfv, -6.0, 2.0))
                    eff_fv = float(max(40.0, cal_fv + ev_dfv))
            except Exception:
                pass

        if c_vol < cup_thresh and has_ranked_pros and pinfo_yr < current_year:
            try:
                from engine.valuation.playing_time import _get_batter_hist, _get_pitcher_hist
                from engine.projections.milb_translations import get_milb_upper_pa, get_milb_upper_ip

                if role == "Batter":
                    h_df = _get_batter_hist(int(pid))
                    pos_h = h_df[(h_df["season"] <= current_year) & (h_df["PA"] > 0)] if (h_df is not None and not h_df.empty) else None
                    deb_yr = int(pos_h["season"].min()) if (pos_h is not None and not pos_h.empty) else current_year
                    if deb_yr < current_year:
                        cur_mlb = float(pos_h.loc[pos_h["season"] == current_year, "PA"].sum())
                        cur_milb = float(get_milb_upper_pa(int(pid), current_year) or 0.0)
                        post_deb_milb = sum(
                            float(get_milb_upper_pa(int(pid), yr) or 0.0)
                            for yr in range(deb_yr + 1, current_year + 1)
                        )
                        eff_blend_vol = c_vol + post_deb_milb
                        if cur_mlb < 100.0 and cur_milb >= 150.0:
                            eff_blend_vol = max(eff_blend_vol, cup_thresh)
                            eff_fv = (float(eff_fv) - 5.0) if eff_fv is not None else None
                            eff_top100 = None
                            if eff_fv is None or eff_fv < 40.0:
                                has_ranked_pros = False
                else:
                    h_df = _get_pitcher_hist(int(pid))
                    pos_h = h_df[(h_df["season"] <= current_year) & (h_df["IP"] > 0)] if (h_df is not None and not h_df.empty) else None
                    deb_yr = int(pos_h["season"].min()) if (pos_h is not None and not pos_h.empty) else current_year
                    if deb_yr < current_year:
                        cur_mlb = float(pos_h.loc[pos_h["season"] == current_year, "IP"].sum())
                        cur_milb = float(get_milb_upper_ip(int(pid), current_year) or 0.0)
                        post_deb_milb = sum(
                            float(get_milb_upper_ip(int(pid), yr) or 0.0)
                            for yr in range(deb_yr + 1, current_year + 1)
                        )
                        eff_blend_vol = c_vol + post_deb_milb
                        if cur_mlb < 25.0 and cur_milb >= 45.0:
                            eff_fv = (float(eff_fv) - 5.0) if eff_fv is not None else None
                            eff_top100 = None
                            if eff_fv is None or eff_fv < 40.0:
                                has_ranked_pros = False
            except Exception:
                pass

        if eff_fv is not None and peak_fv_arr_in[i] > 0.0:
            peak_fv_arr_in[i] = float(eff_fv)
            if int(pid) in snapshot_meta:
                snapshot_meta[int(pid)]["peak_fv"] = float(eff_fv)

        resolved_prospect_blends[int(pid)] = {
            "has_pinfo": pinfo is not None,
            "has_ranked_pros": bool(has_ranked_pros),
            "is_active_cup": bool(is_active_cup),
            "eff_blend_vol": float(eff_blend_vol),
            "cal_fv": cal_fv,
            "ev_dfv": float(ev_dfv),
            "eff_fv": eff_fv,
            "eff_top100": eff_top100,
            "org_rank": org_rank,
            "pinfo_pos": pinfo_pos,
        }

    # Resolve structural contract clauses from config/contract_overrides.yaml -> mlbam_id
    contract_clauses_map: dict[int, list[dict]] = {}
    try:
        from .salary_cleaner import load_contract_clauses, _normalize_name_no_suffix as _mc_norm_name
        from engine.projections.player_utils import normalize_team_code as _mc_norm_team
        raw_clauses = load_contract_clauses()
        if raw_clauses:
            _name_col_mc = "Name" if "Name" in future_df.columns else ("name" if "name" in future_df.columns else None)
            if _name_col_mc is not None:
                _pid_info = (
                    future_df.drop_duplicates(subset=["mlbam_id"])
                    .set_index("mlbam_id")[ [_name_col_mc, "Team"] ]
                    .to_dict("index")
                )
                _by_norm: dict[str, list[tuple[int, str]]] = {}
                for _pid_i in player_ids:
                    _inf = _pid_info.get(int(_pid_i))
                    if not _inf:
                        continue
                    _nn = _mc_norm_name(str(_inf.get(_name_col_mc) or ""))
                    _tm = _mc_norm_team(str(_inf.get("Team") or ""))
                    _by_norm.setdefault(_nn, []).append((int(_pid_i), _tm))
                for _cl_entry in raw_clauses:
                    _cands = _by_norm.get(_cl_entry["norm_name"], [])
                    if not _cands:
                        continue
                    if len(_cands) > 1 and _cl_entry.get("match_team"):
                        _filt = [c for c in _cands if c[1] == _cl_entry["match_team"]]
                        if _filt:
                            _cands = _filt
                    contract_clauses_map[_cands[0][0]] = _cl_entry["clauses"]
                if contract_clauses_map:
                    logger.info("Matched structural contract clauses for %d players", len(contract_clauses_map))
    except Exception as _cl_exc:
        logger.warning("Could not load structural contract clauses: %s", _cl_exc)

    k_out = _run_mc_kernel(
        years_grid=years_grid,
        current_year=current_year,
        player_ids=player_ids,
        player_roles=player_roles,
        player_positions=player_positions,
        is_catcher_arr=is_catcher_arr,
        rem_frac_arr=rem_frac_arr,
        career_vols=career_vol_arr_in,
        eff_epistemic_vols=eff_epistemic_vol_arr_in,
        has_signed_extension=has_signed_ext_arr,
        mu_war=mu_war,
        ages=ages,
        st_codes=st_codes,
        fixed_sal=fixed_sal,
        fixed_buyout=fixed_buyout,
        full_sal_0=full_sal_0,
        raw_prod_arr=raw_prod_arr,
        pt_share=pt_share,
        pa_mat=pa_mat,
        econ_delta=econ_delta,
        def_war_mat=def_war_mat,
        fip_gap_0=fip_gap_0,
        pit_war_share=pit_war_share,
        tw_slot_disc=tw_slot_disc,
        rp_sp_w_mat=rp_sp_w_mat,
        rp_ip_mat=rp_ip_mat,
        peak3_wars=peak3_wars_arr,
        sigma_boost=sigma_boost_arr,
        epistemic_credit=epistemic_credit_arr,
        peak_fv=peak_fv_arr_in,
        quality=quality_arr_in,
        v3_dist_map=v3_dist_map,
        rp_stuff_lu=rp_stuff_lu,
        resolved_prospect_blends=resolved_prospect_blends,
        contract_clauses=contract_clauses_map,
    )

    tv_mean = k_out["tv_mean"]
    tv_p10 = k_out["tv_p10"]
    tv_p50 = k_out["tv_p50"]
    tv_p90 = k_out["tv_p90"]
    prospect_adj = k_out["prospect_adj"]
    eff_prod = k_out["eff_prod"]
    eff_sal = k_out["eff_sal"]
    eff_surp = k_out["eff_surp"]
    proj_nom_prod = k_out["proj_nom_prod"]
    durability_adj = k_out["durability_adj"]
    variance_opt_adj = k_out["variance_opt_adj"]
    discount_adj = k_out["discount_adj"]
    risk_adj = k_out["risk_adj"]
    alive_prob = k_out["alive_prob"]
    war_p10_mat = k_out["war_p10_mat"]
    war_p90_mat = k_out["war_p90_mat"]
    proj_acc_mat = k_out["proj_acc_mat"]

    unproj_intl_arr = k_out["unprojected_international"]
    if unproj_intl_arr.any():
        _unproj_pids = [int(player_ids[i]) for i in np.where(unproj_intl_arr)[0]]
        logger.info(
            "Zeroed %d unprojected international debutants (preserved raw_salary_cost): mlbam_ids=%s",
            len(_unproj_pids),
            _unproj_pids,
        )

    if save_snapshots_path is not None:
        snaps: dict[str, dict] = {}
        for i, pid in enumerate(player_ids):
            v3_v = v3_dist_map.get(int(pid))
            rp_s = rp_stuff_lu.get(int(pid))
            snaps[str(int(pid))] = {
                **snapshot_meta[int(pid)],
                "current_year": int(current_year),
                "years_grid": [int(y) for y in years_grid],
                "mu_war": [float(x) for x in mu_war[i]],
                "ages": [float(x) for x in ages[i]],
                "st_codes": [int(x) for x in st_codes[i]],
                "fixed_sal": [float(x) for x in fixed_sal[i]],
                "fixed_buyout": [None if pd.isna(x) else float(x) for x in fixed_buyout[i]],
                "raw_prod": [float(x) for x in raw_prod_arr[i]],
                "pt_share": [float(x) for x in pt_share[i]],
                "pa_arr": [float(x) for x in pa_mat[i]],
                "econ_delta": [float(x) for x in econ_delta[i]],
                "def_war": [float(x) for x in def_war_mat[i]],
                "fip_gap": [float(x) for x in fip_gap_0[i]],
                "pit_war_share": [float(x) for x in pit_war_share[i]],
                "tw_slot_disc": [float(x) for x in tw_slot_disc[i]],
                "rp_sp_w": [float(x) for x in rp_sp_w_mat[i]],
                "rp_ip": [float(x) for x in rp_ip_mat[i]],
                "v3_dist": [float(x) for x in v3_v] if v3_v is not None else None,
                "rp_stuff": {k: float(v) for k, v in rp_s.items()} if rp_s is not None else None,
                "prospect_blend": resolved_prospect_blends.get(int(pid)),
                "contract_clauses": contract_clauses_map.get(int(pid)),
                "unprojected_international": bool(unproj_intl_arr[i]),
                "baseline_summary": {
                    "trade_value": float(round(tv_mean[i])),
                    "trade_value_p10": float(round(tv_p10[i])),
                    "trade_value_p50": float(round(tv_p50[i])),
                    "trade_value_p90": float(round(tv_p90[i])),
                    "tv_prospect_adj": float(round(prospect_adj[i])),
                },
            }
        save_snapshots_path.parent.mkdir(parents=True, exist_ok=True)
        save_snapshots_path.write_text(json.dumps(snaps), encoding="utf-8")
        logger.info("Saved %d exact player valuation input snapshots -> %s", len(snaps), save_snapshots_path)

    summary_df = pd.DataFrame({
        "mlbam_id": player_ids,
        "_tv": np.round(tv_mean),
        "_p10": np.round(tv_p10),
        "_p50": np.round(tv_p50),
        "_p90": np.round(tv_p90),
        "_prospect_adj": np.round(prospect_adj),
    })

    # Per-(mlbam_id, Year) effective valuation & exact breakdown columns
    pid_grid = np.repeat(np.array(player_ids, dtype=int), T)
    yr_grid_flat = np.tile(years_grid, N)
    _contractual_sal_mask = (
        (alive_prob > 1e-6)
        | (np.abs(eff_sal) > 1.0)
        | (np.isin(st_codes, [_ST_SIGNED, _ST_TEAM_OPT, _ST_PLAYER_OPT, _ST_MUTUAL_OPT]) & (fixed_sal > 0.0))
    )
    yr_breakdown_df = pd.DataFrame({
        "mlbam_id": pid_grid,
        "Year": yr_grid_flat,
        "_eff_prod": np.round(eff_prod.ravel(), 2),
        "_eff_sal": np.round(eff_sal.ravel(), 2),
        "_eff_surp": np.round(eff_surp.ravel(), 2),
        "_raw_prod": np.round(proj_nom_prod.ravel(), 2),
        "_raw_sal": np.round(np.where(_contractual_sal_mask, fixed_sal, 0.0).ravel(), 2),
        "_dur_adj": np.round(durability_adj.ravel(), 2),
        "_var_opt_adj": np.round(variance_opt_adj.ravel(), 2),
        "_disc_adj": np.round(discount_adj.ravel(), 2),
        "_risk_adj": np.round(risk_adj.ravel(), 2),
        "_alive_prob": np.round(alive_prob.ravel(), 4),
        "_war_p10": np.round(war_p10_mat.ravel(), 2),
        "_war_p90": np.round(war_p90_mat.ravel(), 2),
        "_proj_acc": np.round(proj_acc_mat.ravel(), 3),
    })

    # Preserve nominal values on all rows before overwriting future controlled years
    surp_col = "annual_surplus" if "annual_surplus" in result.columns else "surplus_value"
    result["raw_production_value"] = result[prod_col] if prod_col in result.columns else np.nan
    result["raw_salary_cost"] = result[sal_col] if sal_col in result.columns else np.nan

    result = result.merge(summary_df, on="mlbam_id", how="left")
    result = result.merge(yr_breakdown_df, on=["mlbam_id", "Year"], how="left")

    fut_mask = result["Year"] >= current_year
    result.loc[fut_mask, "trade_value"] = result.loc[fut_mask, "_tv"]
    result.loc[fut_mask, "trade_value_p10"] = result.loc[fut_mask, "_p10"]
    result.loc[fut_mask, "trade_value_p50"] = result.loc[fut_mask, "_p50"]
    result.loc[fut_mask, "trade_value_p90"] = result.loc[fut_mask, "_p90"]
    result.loc[fut_mask, "tv_prospect_adj"] = result.loc[fut_mask, "_prospect_adj"]

    # Overwrite production_value, salary_cost, annual_surplus on ALL future controlled/option
    # rows (including 0%-alive non-tendered years inside the contract control window, so
    # pre-MC deterministic Arb salaries never leak into the Trade Value Build waterfall).
    for _c in (prod_col, sal_col, surp_col, "raw_production_value", "raw_salary_cost"):
        if _c in result.columns:
            result[_c] = pd.to_numeric(result[_c], errors="coerce").astype(float)
    in_ctrl_window = (
        (result[status_col].astype(str) != "Free Agent")
        & (result["Year"] < pd.to_numeric(result.get("fa_year"), errors="coerce").fillna(9999))
        & result["_eff_prod"].notna()
    )
    active_mc_mask = fut_mask & (
        (result["_alive_prob"].fillna(0.0) > 1e-6)
        | (result["_eff_sal"].fillna(0.0).abs() > 1.0)
        | in_ctrl_window
    )
    result.loc[active_mc_mask, prod_col] = result.loc[active_mc_mask, "_eff_prod"]
    result.loc[active_mc_mask, sal_col] = result.loc[active_mc_mask, "_eff_sal"]
    result.loc[active_mc_mask, surp_col] = result.loc[active_mc_mask, "_eff_surp"]
    result.loc[active_mc_mask, "raw_production_value"] = result.loc[active_mc_mask, "_raw_prod"]
    result.loc[active_mc_mask, "raw_salary_cost"] = result.loc[active_mc_mask, "_raw_sal"]
    result.loc[active_mc_mask, "tv_durability_adj"] = result.loc[active_mc_mask, "_dur_adj"]
    result.loc[active_mc_mask, "tv_variance_opt_adj"] = result.loc[active_mc_mask, "_var_opt_adj"]
    result.loc[active_mc_mask, "tv_discount_adj"] = result.loc[active_mc_mask, "_disc_adj"]
    result.loc[active_mc_mask, "tv_risk_adj"] = result.loc[active_mc_mask, "_risk_adj"]
    result.loc[fut_mask, "control_alive_prob"] = result.loc[fut_mask, "_alive_prob"]

    # Ensure unsigned/future Free Agent rows never retain stale pre-FA Spotrac option salaries
    fa_fut_mask = fut_mask & (~active_mc_mask) & (result[status_col].astype(str) == "Free Agent")
    if fa_fut_mask.any():
        result.loc[fa_fut_mask, sal_col] = np.nan
        result.loc[fa_fut_mask, "raw_salary_cost"] = np.nan
        if surp_col in result.columns:
            result.loc[fa_fut_mask, surp_col] = np.nan

    # Attach simulated per-year WAR uncertainty on future years (> current_year)
    fut_proj_mask = result["Year"] > current_year
    sim_unc_mask = fut_proj_mask & result["_war_p10"].notna() & (result["_alive_prob"].fillna(0.0) > 1e-6)
    result.loc[sim_unc_mask, "war_p10"] = result.loc[sim_unc_mask, "_war_p10"]
    result.loc[sim_unc_mask, "war_p90"] = result.loc[sim_unc_mask, "_war_p90"]
    result.loc[sim_unc_mask, "proj_accuracy_prob"] = result.loc[sim_unc_mask, "_proj_acc"]

    # Analytical continuation for post-FA & Free Agent future projection years
    rem_unc_mask = fut_proj_mask & result["WAR"].notna() & result["war_p10"].isna()
    if rem_unc_mask.any():
        sim_rows = result.loc[sim_unc_mask, ["mlbam_id", "Year", "war_p10", "war_p90"]].sort_values("Year")
        last_sim = sim_rows.groupby("mlbam_id", as_index=True).last()
        anchor_yr_map = last_sim["Year"].to_dict()
        anchor_sig_map = (
            np.maximum(0.25, (last_sim["war_p90"] - last_sim["war_p10"]) / (2.0 * 1.28155))
        ).to_dict()

        rem_slice = result.loc[rem_unc_mask]
        pids_rem = rem_slice["mlbam_id"].to_numpy()
        yrs_rem = rem_slice["Year"].astype(float).to_numpy()
        w_arr = pd.to_numeric(rem_slice["WAR"], errors="coerce").fillna(0.0).to_numpy()
        r_series = (
            rem_slice[role_col].fillna("Batter").astype(str)
            if role_col in rem_slice.columns
            else pd.Series("Batter", index=rem_slice.index)
        )
        base_s = np.where(
            r_series == "RP",
            mc_cfg.SIGMA_ESTABLISHED["RP"],
            np.where(r_series == "SP", mc_cfg.SIGMA_ESTABLISHED["SP"], mc_cfg.SIGMA_ESTABLISHED["Batter"]),
        )
        scale_w = np.where(r_series == "RP", 1.4, 2.8)
        t_mod = 0.55 + 0.45 * np.clip(np.maximum(w_arr, 0.0) / scale_w, 0.0, 1.0)
        tol_arr = np.where(r_series == "RP", 0.5, 1.0)

        s_eff = np.empty(len(rem_slice), dtype=float)
        for k in range(len(rem_slice)):
            pid_k = pids_rem[k]
            yr_k = yrs_rem[k]
            if pid_k in anchor_sig_map and yr_k > anchor_yr_map[pid_k]:
                dt = max(1.0, yr_k - float(anchor_yr_map[pid_k]))
                s_eff[k] = float(anchor_sig_map[pid_k]) * math.sqrt(1.0 + 0.14 * dt)
            else:
                h_k = max(1.0, yr_k - float(current_year))
                s_eff[k] = max(0.20, float(base_s[k]) * float(t_mod[k]) * math.sqrt(1.0 + 0.16 * max(0.0, h_k - 1.0)))

        result.loc[rem_unc_mask, "war_p10"] = np.round(np.maximum(-1.5, w_arr - 1.28155 * s_eff), 2)
        result.loc[rem_unc_mask, "war_p90"] = np.round(w_arr + 1.28155 * s_eff, 2)
        result.loc[rem_unc_mask, "proj_accuracy_prob"] = np.round(
            np.clip(2.0 * ndtr(tol_arr / s_eff) - 1.0, 0.05, 0.95), 3
        )

    fut_conf_mask = fut_proj_mask & result["proj_accuracy_prob"].notna()
    if fut_conf_mask.any():
        fc = result.loc[fut_conf_mask, ["mlbam_id", "Year", "proj_accuracy_prob"]].sort_values(["mlbam_id", "Year"])
        mono_acc = fc.groupby("mlbam_id")["proj_accuracy_prob"].cummin()
        result.loc[mono_acc.index, "proj_accuracy_prob"] = np.round(mono_acc, 3)

    result.drop(
        columns=[
            "_tv", "_p10", "_p50", "_p90", "_prospect_adj",
            "_eff_prod", "_eff_sal", "_eff_surp",
            "_raw_prod", "_raw_sal", "_dur_adj", "_var_opt_adj",
            "_disc_adj", "_risk_adj", "_alive_prob",
            "_war_p10", "_war_p90", "_proj_acc",
        ],
        inplace=True,
        errors="ignore",
    )

    cur_slice = result[(result["Year"] == current_year) & result["trade_value"].notna()]
    logger.info(
        "Monte Carlo trade valuation (%d sims, r=%.0f%%, beta=%.2f): %d controlled MLB players | "
        "max=$%.1fM, p90=$%.1fM, median=$%.1fM",
        M,
        mkt_cfg.DISCOUNT_RATE * 100,
        mkt_cfg.WAR_BETA,
        len(cur_slice),
        (cur_slice["trade_value"].max() / 1e6) if not cur_slice.empty else 0.0,
        (cur_slice["trade_value"].quantile(0.90) / 1e6) if not cur_slice.empty else 0.0,
        (cur_slice["trade_value"].median() / 1e6) if not cur_slice.empty else 0.0,
    )
    return result


def _pure_pchip_eval(x: np.ndarray, y: np.ndarray, xq: np.ndarray) -> np.ndarray:
    """Exact Fritsch-Carlson monotone cubic PCHIP interpolation in pure NumPy (matches SciPy)."""
    h = np.diff(x)
    delta = np.diff(y) / h
    n = len(x)
    d = np.zeros(n, dtype=float)
    # Interior slopes via weighted harmonic mean (strictly monotone)
    for k in range(1, n - 1):
        if delta[k - 1] * delta[k] > 0.0:
            w1 = 2.0 * h[k] + h[k - 1]
            w2 = h[k] + 2.0 * h[k - 1]
            d[k] = (w1 + w2) / (w1 / delta[k - 1] + w2 / delta[k])
    # Endpoint slopes (SciPy / MATLAB one-sided 3-point formula)
    def _edge_slope(h0, h1, m0, m1):
        s = ((2.0 * h0 + h1) * m0 - h0 * m1) / (h0 + h1)
        if np.sign(s) != np.sign(m0):
            return 0.0
        if np.sign(m0) != np.sign(m1) and abs(s) > abs(3.0 * m0):
            return 3.0 * m0
        return s
    d[0] = _edge_slope(h[0], h[1], delta[0], delta[1])
    d[-1] = _edge_slope(h[-1], h[-2], delta[-1], delta[-2])
    idx = np.clip(np.searchsorted(x, xq, side="right") - 1, 0, n - 2)
    hi = h[idx]
    t = (xq - x[idx]) / hi
    h00 = (2.0 * t**3 - 3.0 * t**2 + 1.0)
    h10 = (t**3 - 2.0 * t**2 + t)
    h01 = (-2.0 * t**3 + 3.0 * t**2)
    h11 = (t**3 - t**2)
    return h00 * y[idx] + h10 * hi * d[idx] + h01 * y[idx + 1] + h11 * hi * d[idx + 1]


def _sample_v3_wrc_deviations(q_mat: np.ndarray, u_draws: np.ndarray) -> np.ndarray:
    """Inverse-CDF sampler for V3 batter offensive talent shocks (zero sklearn/scipy required)."""
    try:
        from scipy.interpolate import PchipInterpolator
    except ImportError:
        PchipInterpolator = None  # type: ignore[assignment]

    q_arr = np.asarray([0.05, 0.10, 0.25, 0.50, 0.75, 0.90, 0.95], dtype=float)
    n_players, n_sims = u_draws.shape
    out = np.empty((n_players, n_sims), dtype=float)
    u_clipped = np.clip(u_draws, 0.01, 0.99)
    for i in range(n_players):
        y_q = np.sort(np.asarray(q_mat[i], dtype=float))
        u_i = u_clipped[i]
        s_lo = max(0.0, (y_q[1] - y_q[0]) / (q_arr[1] - q_arr[0]))
        s_hi = max(0.0, (y_q[-1] - y_q[-2]) / (q_arr[-1] - q_arr[-2]))
        sampled = np.empty(n_sims, dtype=float)
        m_lo = u_i < 0.05
        m_hi = u_i > 0.95
        m_mid = (~m_lo) & (~m_hi)
        if m_mid.any():
            if PchipInterpolator is not None:
                sampled[m_mid] = PchipInterpolator(q_arr, y_q, extrapolate=False)(u_i[m_mid])
            else:
                sampled[m_mid] = _pure_pchip_eval(q_arr, y_q, u_i[m_mid])
        if m_lo.any():
            sampled[m_lo] = y_q[0] - s_lo * (0.05 - u_i[m_lo])
        if m_hi.any():
            sampled[m_hi] = y_q[-1] + s_hi * (u_i[m_hi] - 0.95)
        out[i] = sampled - float(np.mean(sampled))
    return out


def _run_mc_kernel(
    *,
    years_grid: np.ndarray,
    current_year: int,
    player_ids: list[int],
    player_roles: list[str],
    player_positions: list[str],
    is_catcher_arr: np.ndarray,
    rem_frac_arr: np.ndarray,
    career_vols: np.ndarray,
    eff_epistemic_vols: np.ndarray,
    has_signed_extension: np.ndarray,
    mu_war: np.ndarray,
    ages: np.ndarray,
    st_codes: np.ndarray,
    fixed_sal: np.ndarray,
    fixed_buyout: np.ndarray,
    full_sal_0: np.ndarray,
    raw_prod_arr: np.ndarray,
    pt_share: np.ndarray,
    pa_mat: np.ndarray,
    econ_delta: np.ndarray,
    def_war_mat: np.ndarray,
    fip_gap_0: np.ndarray,
    pit_war_share: np.ndarray,
    tw_slot_disc: np.ndarray,
    rp_sp_w_mat: np.ndarray,
    rp_ip_mat: np.ndarray,
    peak3_wars: np.ndarray,
    sigma_boost: np.ndarray,
    epistemic_credit: np.ndarray,
    peak_fv: np.ndarray,
    quality: np.ndarray,
    v3_dist_map: dict[int, np.ndarray],
    rp_stuff_lu: dict[int, dict[str, float]],
    resolved_prospect_blends: dict[int, dict],
    contract_clauses: Optional[dict[int, list[dict]]] = None,
) -> dict[str, np.ndarray]:
    """Pure vectorized Monte Carlo simulation kernel shared by batch & single-player revaluation."""
    Config.Market.load_calibration()
    mc_cfg = Config.MonteCarlo
    mkt_cfg = Config.Market
    rpw = float(Config.WAR.RPW)

    N = len(player_ids)
    T = len(years_grid)
    M = mc_cfg.N_SIMS

    rng_draws = _draw_per_player_rng(player_ids, M, T, mc_cfg.SEED)

    # Vectorized role parameters (N,)
    role_codes = np.array([0 if r == "Batter" else (1 if r == "SP" else 2) for r in player_roles], dtype=int)
    base_sigmas = np.array([mc_cfg.SIGMA_ESTABLISHED[r] for r in player_roles], dtype=float)
    player_sigma = base_sigmas * float(mc_cfg.SIGMA_ROOKIE_MULTIPLIER) * sigma_boost  # (N,)

    # Epistemic unprovenness weight in (0, 1] using combined MLB + 0.5x upper-MiLB equivalent volume
    # (softened by elite FV>=55 scouting signal)
    epistemic_vols = np.array([mc_cfg.EPISTEMIC_VOLUME[r] for r in player_roles], dtype=float)
    unproven_w = np.exp(-eff_epistemic_vols / np.maximum(epistemic_vols, 1.0)) * (1.0 - epistemic_credit)  # (N,)
    pt_war_thresh = np.array([mc_cfg.ENDOGENOUS_PT_WAR_THRESH[r] for r in player_roles], dtype=float)  # (N,)

    # Pre-compute year-level inflation, WORP minimum salary, & epistemic-risk-adjusted discount matrix
    inflation_vec = (1.0 + mkt_cfg.INFLATION_RATE) ** (years_grid - mkt_cfg.BASE_YEAR)
    s_min_vec = np.array([mkt_cfg.min_salary_for_year(int(y)) for y in years_grid])
    elapsed_tau = np.maximum(0.0, np.arange(T, dtype=float)[None, :] - (1.0 - rem_frac_arr[:, None]))
    epistemic_spread = np.array([mc_cfg.EPISTEMIC_RATE_SPREAD[r] for r in player_roles], dtype=float)
    r_eff = (mkt_cfg.DISCOUNT_RATE + epistemic_spread * unproven_w)[:, None]  # (N, 1)
    discount_mat = (1.0 + r_eff) ** -elapsed_tau
    sal_discount_mat = (1.0 + mkt_cfg.GUARANTEED_SALARY_DISCOUNT_RATE) ** -elapsed_tau
    prearb_min_vec = np.array([get_min_salary_for_year(int(y), "Pre-Arb") for y in years_grid])

    # Role-specific arbitration floors (N, T): RPs use Spotrac RP arb tiers (~65% of hitter/SP floors)
    arb_floor_by_code = {}
    for c, lbl in ((_ST_ARB1, "Arb-1"), (_ST_ARB2, "Arb-2"), (_ST_ARB3, "Arb-3"), (_ST_ARB4, "Arb-4")):
        bat_row = np.array([get_min_salary_for_year(int(y), lbl, player_role="Batter") for y in years_grid])
        rp_row = np.array([get_min_salary_for_year(int(y), lbl, player_role="RP") for y in years_grid])
        arb_floor_by_code[c] = np.where((role_codes == 2)[:, None], rp_row[None, :], bat_row[None, :])

    # ── 1. Simulate Empirically Calibrated Permanent True-Talent + Transient AR(1) Shocks ──
    eps_norm = rng_draws["eps_norm"]
    eps_t = rng_draws["eps_t"]
    eps = np.where((role_codes == 0)[:, None, None], eps_t, eps_norm)

    eta_perm_norm = rng_draws["eta_perm_norm"]
    eta_perm_t = rng_draws["eta_perm_t"]
    eta_perm = np.where((role_codes == 0)[:, None], eta_perm_t, eta_perm_norm)  # (N, M)

    rho = mc_cfg.AR1_RHO
    innov_scale = math.sqrt(max(0.0, 1.0 - rho * rho))

    # Build empirical W_econ calibration features matching `calibrate_upside.py`
    upside_calib = _load_upside_calibration()
    perm_k = np.where(role_codes == 0, 1200.0, np.where(role_codes == 1, 300.0, 100.0))
    career_vol_arr = career_vols
    base_age_arr = ages[:, 0]
    peak_fv_list = peak_fv
    quality_list = quality
    youth_feat = np.clip((26.0 - base_age_arr) / 5.0, 0.0, 1.0)
    unproven_feat = np.exp(-career_vol_arr / perm_k)
    peak_fv_arr = np.array(peak_fv_list, dtype=float)
    peak_fv_z = np.where(peak_fv_arr > 0.0, np.clip((peak_fv_arr - 45.0) / 25.0, 0.0, 1.0), 0.0)
    quality_arr = np.array(quality_list, dtype=float)
    youth_fv_q = youth_feat * unproven_feat * peak_fv_z * np.maximum(0.0, quality_arr)

    # Note: Do NOT silently overwrite `mu_war` with `upside_calibration.json`'s `career_prior_coef`
    # inside Monte Carlo — displayed projected WAR and simulated expected WAR must stay 100% aligned.
    # `upside_calibration.json` is used strictly for heteroscedastic permanent dispersion & skew below.

    # Full-season Year-0 reference WAR & playing-time share so late-season/offseason proration
    # never shrinks latent AR(1) state variance or next-year arbitration baselines
    ref_war = mu_war.copy()
    pt_full = pt_share.copy()
    if T > 1:
        low_rem = rem_frac_arr < 0.25
        ref_war[low_rem, 0] = mu_war[low_rem, 1]
        ref_war[~low_rem, 0] = mu_war[~low_rem, 0] / np.maximum(rem_frac_arr[~low_rem], 0.25)
        pt_full[low_rem, 0] = pt_share[low_rem, 1]

    # Full-season 26-man WORP roster-slot hurdle per player-year (N, T),
    # reduced smoothly by `tw_slot_disc` for active two-way SP/DH players and
    # scaled to 1.10 WAR for primary Catchers (`position == 'C'`).
    hurdle_base = np.array(
        [
            float(mkt_cfg.WORP_HURDLE_CATCHER) if (r == "Batter" and is_c) else float(mkt_cfg.WORP_HURDLE_FULL[r])
            for r, is_c in zip(player_roles, is_catcher_arr)
        ],
        dtype=float,
    )[:, None]
    w_slot_full = np.maximum(0.0, np.broadcast_to(hurdle_base, (N, T)) - tw_slot_disc)

    # Baseline transient AR(1) amplitude
    star_war_scale = np.array([1.4 if r == "RP" else 2.8 for r in player_roles], dtype=float)[:, None]
    peak_arr = np.array(peak3_wars, dtype=float)[:, None]
    talent_mod = 0.42 + 0.58 * np.clip(np.maximum(ref_war, 0.0) / star_war_scale, 0.0, 1.0)
    # Smooth low-end RP volatility floor strictly below 0.60 WAR (= talent_mod(0.60) = 0.6686)
    # so <0.60 WAR pre-arb RPs retain realistic breakout dispersion while >=0.60 WAR RPs are bit-for-bit untouched.
    rp_low_mask = (role_codes == 2)[:, None] & (ref_war < 0.60)
    talent_mod = np.where(rp_low_mask, np.maximum(talent_mod, 0.42 + 0.58 * (0.60 / 1.4)), talent_mod)
    yr_ref_idx = 1 if T > 1 else 0
    sp_mask_2d = (role_codes == 1)[:, None]
    rp_mask_2d = (role_codes == 2)[:, None]
    is_arb_rp_now = (role_codes == 2) & np.isin(
        st_codes[:, yr_ref_idx], [_ST_ARB1, _ST_ARB2, _ST_ARB3, _ST_ARB4]
    )
    rp_est_w_pre = np.clip((np.maximum(ref_war, 0.0) - 0.35) / 0.13, 0.0, 1.0)
    rp_est_w_arb = np.clip((np.maximum(ref_war, 0.0) - 0.22) / 0.15, 0.0, 1.0)
    rp_est_w = np.where(is_arb_rp_now[:, None], rp_est_w_arb, rp_est_w_pre)
    rp_pt_eff = pt_full + rp_est_w * (np.maximum(pt_full, 0.85) - pt_full)
    rp_tmod_eff = talent_mod + rp_est_w * (np.maximum(talent_mod, 0.85) - talent_mod)
    pt_eff_sig = np.where(sp_mask_2d, np.maximum(pt_full, 0.72), np.where(rp_mask_2d, rp_pt_eff, pt_full))
    tmod_eff = np.where(sp_mask_2d, np.maximum(talent_mod, 0.82), np.where(rp_mask_2d, rp_tmod_eff, talent_mod))
    sigma_it = player_sigma[:, None] * pt_eff_sig * tmod_eff                                 # (N, T)

    proj_wecon_0 = np.maximum(0.0, ref_war[:, yr_ref_idx] + econ_delta[:, yr_ref_idx])
    peak3_gap_0 = np.maximum(0.0, peak_arr[:, 0] - proj_wecon_0)

    X_cal = np.column_stack([
        np.ones(N, dtype=float),
        proj_wecon_0,
        youth_feat,
        unproven_feat,
        peak_fv_z,
        quality_arr,
        youth_fv_q,
        peak3_gap_0,
    ])  # (N, 8)

    if upside_calib and "roles" in upside_calib:
        z_90 = float(upside_calib.get("z_90", 1.2815515655446004))
        w_perm = np.full(N, 0.35, dtype=float)
        sig_dn_emp = np.full(N, 1.0, dtype=float)
        sig_up_emp = np.full(N, 1.0, dtype=float)
        for rc, rname in ((0, "Batter"), (1, "SP"), (2, "RP")):
            rmask = role_codes == rc
            if not rmask.any():
                continue
            rcfg = upside_calib["roles"].get(rname)
            if not rcfg:
                continue
            w10 = np.array(rcfg["q10_coef"], dtype=float)
            w50 = np.array(rcfg.get("q50_coef", np.zeros_like(w10)), dtype=float)
            w90 = np.array(rcfg["q90_coef"], dtype=float)
            p10_r = X_cal[rmask] @ w10
            p50_r = X_cal[rmask] @ w50
            p90_r = X_cal[rmask] @ w90
            # Median-centered empirical half-widths isolate pure dispersion/skew
            # without absorbing Marcel mean-reversion bias from q50.
            sig_dn_emp[rmask] = np.clip((p50_r - p10_r) / z_90, 0.30, 3.00)
            sig_up_emp[rmask] = np.clip((p90_r - p50_r) / z_90, 0.30, 3.00)
            # Empirical permanent variance share (2015-2026 ICC study):
            # Batters 0.54 (taper to 0.44 past age 28), SP 0.50 (taper to 0.46 past age 28), RP 0.336.
            if rc == 0:
                w_perm[rmask] = 0.54 - 0.10 * np.clip((base_age_arr[rmask] - 28.0) / 6.0, 0.0, 1.0)
            elif rc == 1:
                w_perm[rmask] = 0.50 - 0.04 * np.clip((base_age_arr[rmask] - 28.0) / 6.0, 0.0, 1.0)
            else:
                w_perm[rmask] = float(np.clip(rcfg.get("persistence_corr_all", 0.336), 0.15, 0.50))

        # Calibrate right/left skew for low-FV (<= 52.5 / unranked) unproven players:
        # 2015-2026 empirical outcomes show 0/120 FV<=45 batters averaged >= 3.5 WAR/yr
        # (80% < 1.0 WAR/yr), so temper their right tail and add realistic downside skew
        # (blended smoothly by unproven_w so proven veterans > 1,500 PA are untouched).
        fv_eff_skew = np.where(peak_fv_arr > 0.0, peak_fv_arr, 45.0)
        fv_up_mult = np.clip(0.55 + 0.45 * (fv_eff_skew - 45.0) / 10.0, 0.55, 1.0)
        fv_dn_mult = np.clip(1.12 - 0.12 * (fv_eff_skew - 45.0) / 7.5, 1.0, 1.12)
        sig_up_emp = sig_up_emp * ((1.0 - unproven_w) + unproven_w * fv_up_mult)
        sig_dn_emp = sig_dn_emp * ((1.0 - unproven_w) + unproven_w * fv_dn_mult)

        # Gate permanent spread smoothly for low-WAR players so sub-replacement scrubs get zero vega,
        # while giving SPs a realistic variance floor so swingman/mid-rotation arms retain upside dispersion.
        vg_raw = np.clip((np.maximum(ref_war, 0.0) - 0.35) / 0.85, 0.0, 1.0)
        vg_sp = np.maximum(vg_raw, 0.72) * np.maximum(pt_full, 0.72)
        viab_gate = np.where((role_codes == 1)[:, None], vg_sp, vg_raw * pt_full)  # (N, T)
        perm_scale = np.sqrt(w_perm)[:, None] * viab_gate                          # (N, T)
        s_dn_it = perm_scale * sig_dn_emp[:, None]                                 # (N, T)
        # Catcher Option (C): smooth right-tail variance taper below the shifted c1=2.15 catcher knee
        # (0.76x at <=1.80 WAR -> 1.00x at >=2.80 WAR; 0.00% drift on >=2.80 WAR star catchers & non-C).
        c_taper_2d = np.clip((2.80 - np.maximum(ref_war, 0.0)) / 1.00, 0.0, 1.0)
        c_tail_2d = np.where((is_catcher_arr & (role_codes == 0))[:, None], 1.0 - 0.24 * c_taper_2d, 1.0)
        s_up_it = perm_scale * sig_up_emp[:, None] * c_tail_2d                     # (N, T)

        # Mean-centered split-normal permanent draw: E[z_perm_std] == 0.0 strictly (Martingale-safe)
        sqrt_2_over_pi = 0.7978845608028654
        z_perm_std = np.where(
            eta_perm[:, :, None] >= 0.0,
            s_up_it[:, None, :] * eta_perm[:, :, None],
            s_dn_it[:, None, :] * eta_perm[:, :, None],
        ) - sqrt_2_over_pi * (s_up_it - s_dn_it)[:, None, :]

        # Empirical Stuff-driven zero-mean Split-Normal permanent skill shock for RPs (role_code == 2):
        # Scales upper-tail dispersion smoothly by causal physical stuff (vFA, SwStr%, K%)
        # with exact 1/sqrt(2*pi) centering so E[rp_perm] == 0.0 strictly (zero mean inflation).
        rp_mask_st = (role_codes == 2)
        if rp_mask_st.any():
            inv_sqrt_2pi = 1.0 / math.sqrt(2.0 * math.pi)
            rp_sig_dn = np.full(N, 0.40, dtype=float)
            rp_sig_up = np.full(N, 0.40, dtype=float)
            for i_rp in np.where(rp_mask_st)[0]:
                st_info = rp_stuff_lu.get(int(player_ids[i_rp]))
                age_i = float(base_age_arr[i_rp])
                is_signed_i = bool(has_signed_extension[i_rp])
                youth_w = float(np.clip((30.0 - age_i) / 5.0, 0.0, 1.0))
                age_taper = float(np.clip(1.0 - max(0.0, age_i - 30.0) * 0.11, 0.35, 1.0))
                if st_info is not None:
                    sz = float(st_info["stuff_z"])
                    sg = float(st_info["stuff_gap"])
                    raw_up = float(np.clip(0.40 + 0.13 * sz + 0.07 * max(0.0, sg) * youth_w, 0.28, 0.64))
                    excess = max(0.0, raw_up - 0.38) * age_taper
                    if is_signed_i and sz < 0.5:
                        excess *= 0.85
                    base_up_rp = (0.38 + excess) if raw_up >= 0.38 else raw_up
                    base_dn_rp = float(np.clip(0.40 + 0.02 * max(0.0, sz), 0.36, 0.44))
                    if is_arb_rp_now[i_rp]:
                        w_rp_i = float(np.clip((max(0.0, float(ref_war[i_rp, yr_ref_idx])) - 0.22) / 0.15, 0.0, 1.0))
                    else:
                        w_rp_i = float(np.clip((max(0.0, float(ref_war[i_rp, yr_ref_idx])) - 0.35) / 0.13, 0.0, 1.0))
                    rp_sig_up[i_rp] = base_up_rp + w_rp_i * (max(0.55, base_up_rp) - base_up_rp)
                    rp_sig_dn[i_rp] = base_dn_rp + w_rp_i * (max(0.48, base_dn_rp) - base_dn_rp)
                else:
                    fv_i = float(peak_fv_arr[i_rp])
                    rp_sig_up[i_rp] = 0.48 if (fv_i >= 45.0 and age_i <= 26.0) else 0.36
                    rp_sig_dn[i_rp] = 0.40

            # Floor RP permanent-upside viability for established MLB relievers (>= 0.35 WAR),
            # ramping smoothly from 0.22 -> 0.37 WAR so <= 0.20 WAR mop-up RPs keep tight vega bounds.
            rp_viab_base = np.clip((np.maximum(ref_war, 0.0) - 0.12) / 0.48, 0.60, 1.0) * pt_full
            rp_viab_hi = np.clip((np.maximum(ref_war, 0.0) - 0.12) / 0.48, 0.85, 1.0) * np.maximum(pt_full, 0.85)
            rp_viab = rp_viab_base + rp_est_w * (rp_viab_hi - rp_viab_base)
            rp_s_dn_it = rp_viab * rp_sig_dn[:, None]
            rp_s_up_it = rp_viab * rp_sig_up[:, None]
            rp_perm = np.where(
                eta_perm[:, :, None] >= 0.0,
                rp_s_up_it[:, None, :] * eta_perm[:, :, None],
                rp_s_dn_it[:, None, :] * eta_perm[:, :, None],
            ) - inv_sqrt_2pi * (rp_s_up_it - rp_s_dn_it)[:, None, :]
            z_perm_std = np.where(rp_mask_st[:, None, None], rp_perm, z_perm_std)

        # Probabilistic 3-regime FV-conditioned Boom / Regular / Bust permanent mixture
        # for high-pedigree young unproven Batters & SPs (`peak_fv >= 55`, smoothly gated
        # 0% -> 100% from FV 52.5 to 55.0; Age <= 24, smooth fade to 25.5).
        # Taper the mixture BLEND PROBABILITY (not mu_boom!) as baseline projected WAR
        # approaches superstar levels so 5+ WAR rookies transition cleanly onto the
        # standard split-normal without flipping the mixture's raw mean negative.
        age_blend = np.clip((25.5 - base_age_arr) / 2.5, 0.0, 1.0)
        fv_gate = np.clip((peak_fv_arr - 52.5) / 2.5, 0.0, 1.0)
        mu_yr = np.maximum(0.0, ref_war[:, yr_ref_idx])
        boom_scale = np.where(
            role_codes == 1,
            np.clip((4.5 - mu_yr) / 2.0, 0.0, 1.0),
            np.clip((5.2 - mu_yr) / 2.5, 0.0, 1.0),
        )
        mix_prob = np.where(
            role_codes != 2,
            np.clip(unproven_feat * age_blend * fv_gate * boom_scale, 0.0, 1.0),
            0.0,
        )  # (N,)

        fv_eff = np.where(peak_fv_arr > 0.0, peak_fv_arr, 45.0)
        fv_knots = np.array([45.0, 55.0, 60.0, 65.0], dtype=float)
        p_boom = np.interp(fv_eff, fv_knots, [0.01, 0.08, 0.16, 0.23])
        p_bust = np.interp(fv_eff, fv_knots, [0.32, 0.28, 0.25, 0.20])
        mu_boom_bat = np.interp(fv_eff, fv_knots, [1.20, 1.90, 2.30, 2.60])
        mu_boom_sp = np.interp(fv_eff, fv_knots, [0.90, 1.20, 1.50, 1.80])
        mu_boom = np.where(role_codes == 1, mu_boom_sp, mu_boom_bat)
        mu_bust = np.interp(fv_eff, fv_knots, [-1.70, -1.60, -1.60, -1.60])
        mu_raw_mix = p_boom * mu_boom + p_bust * mu_bust
        sigma_within = np.where(role_codes == 1, 0.35, 0.45)

        u_blend = rng_draws["u_blend"]
        u_regime = rng_draws["u_regime"]
        eta_within = rng_draws["eta_within"]
        use_mix = u_blend < mix_prob[:, None]

        raw_regime = np.where(
            u_regime < p_boom[:, None],
            mu_boom[:, None],
            np.where(u_regime < (p_boom + p_bust)[:, None], mu_bust[:, None], 0.0),
        )
        # Zero-mean centered 3-regime permanent shock
        shock_mix = raw_regime + sigma_within[:, None] * eta_within - mu_raw_mix[:, None]  # (N, M)

        # Horizon ramp across Y1..Y4+ so Year-1 (t=1) dispersion stays tight while
        # multi-year true-talent separation emerges over Y2-Y4+.
        ramp_vec = np.ones(T, dtype=float)
        if T > 0:
            ramp_vec[0] = 0.35
        if T > 1:
            ramp_vec[1] = 0.35
        if T > 2:
            ramp_vec[2] = 0.70
        if T > 3:
            ramp_vec[3] = 0.90
        z_perm_mix = shock_mix[:, :, None] * (ramp_vec[None, None, :] * pt_full[:, None, :])  # (N, M, T)
        z_perm = np.where(use_mix[:, :, None], z_perm_mix, z_perm_std)

        # V3 Calibrated Rate-Space Monte Carlo for Batters:
        # Center the martingale directly on unclipped per-600-PA projected rate `mu_rate`
        # (zero Newton-Raphson downward shift, zero `v3_viab` variance crush, unclipped realized WAR).
        # - Pedigree-scaled right-tail rate variance keeps unranked 25-26yo AAAA depth bats
        #   bounded (SD <= 0.90) while young former Top-100 / 45-50+ FV bats retain realistic upside.
        # - Endogenous `pt_path(rate_sim)` anchors established regulars (`pt_base >= 0.85`) to
        #   `pt_base` (preserving full-time PA like Kwan ~597 PA and <=1% drift on Top-10 stars),
        #   while letting low-PA / bench / AAA players (`pt_base < 0.70`) expand naturally to
        #   550-600 PA on breakout paths as the Y1 depth-chart anchor decays over Y2-Y3.
        has_v3 = np.array(
            [(role_codes[i] == 0) and (player_ids[i] in v3_dist_map) for i in range(N)],
            dtype=bool,
        )
        v3_rate_sim_war: Optional[np.ndarray] = None
        v3_idx_saved: Optional[np.ndarray] = None
        if has_v3.any():
            v3_idx = np.where(has_v3)[0]
            v3_idx_saved = v3_idx
            q_v3_mat = np.vstack([v3_dist_map[player_ids[i]] for i in v3_idx])  # (n_v3, 7)
            u_v3 = rng_draws["u_v3"][v3_idx]
            delta_wrc = _sample_v3_wrc_deviations(q_v3_mat, u_v3)              # (n_v3, M), zero-mean
            pt_v3 = pt_full[v3_idx]                                            # (n_v3, T)
            pa_v3 = np.where(pa_mat[v3_idx] > 10.0, pa_mat[v3_idx], 600.0 * pt_v3)
            pt_base_v3 = np.maximum(pa_v3 / 600.0, 0.15)                       # unclipped > 1.0 (Witt=1.12)
            mu_rate_v3 = ref_war[v3_idx] / pt_base_v3                          # (n_v3, T) unclipped rate/600PA

            eta_def = rng_draws["eta_def"][v3_idx].copy()
            eta_def = eta_def - eta_def.mean(axis=1, keepdims=True)
            raw_z_perm_rate = (delta_wrc / 100.0) * 0.118 * 600.0 / rpw + 0.35 * eta_def  # (n_v3, M)

            # B4 Rate-Space calibration: smooth PA (200->1000) & WAR (1.0->2.75 Pre-Arb, 0.6->1.6 Arb)
            # taper with stale-FV decay (300->700 PA) so sub-2.5 WAR Pre-Arb bats don't suffer 2.2x
            # S-curve convexity inflation while >= 2.75 WAR regulars & stars stay untouched.
            c_vol_v3 = career_vol_arr[v3_idx]                                  # (n_v3,)
            age_v3 = base_age_arr[v3_idx]                                      # (n_v3,)
            fv_v3 = peak_fv_arr[v3_idx]                                        # (n_v3,)
            unp_w_v3 = np.clip((1000.0 - c_vol_v3) / 800.0, 0.0, 1.0)          # 1.0 at <=200 PA, 0.0 at >=1000 PA
            yr_next_idx = min(1, T - 1)
            is_prearb_next = st_codes[v3_idx, yr_next_idx] == _ST_PREARB
            war_ref_v3 = np.maximum(ref_war[v3_idx, yr_ref_idx], 0.0)
            low_war_v3 = np.where(
                is_prearb_next,
                np.clip((2.75 - war_ref_v3) / 1.75, 0.0, 1.0),
                np.clip((1.60 - war_ref_v3) / 1.00, 0.0, 1.0),
            )
            taper_gate = np.maximum(unp_w_v3, low_war_v3)                      # (n_v3,)
            fv_fresh = np.clip((700.0 - c_vol_v3) / 400.0, 0.0, 1.0)
            is_top_ped = (age_v3 <= 25.5) & (fv_v3 >= 55.0)
            is_pedigreed_young = (age_v3 <= 25.5) & (fv_v3 >= 50.0)
            is_mid_pedigree = (age_v3 <= 25.5) & (fv_v3 >= 45.0)
            raw_right_mult = np.where(
                is_top_ped,
                0.42,
                np.where(is_pedigreed_young, 0.30, np.where(is_mid_pedigree, 0.24, 0.18)),
            )
            c_taper_v3 = np.clip((2.80 - war_ref_v3) / 1.00, 0.0, 1.0)
            c_tail_v3 = np.where(is_catcher_arr[v3_idx], 1.0 - 0.24 * c_taper_v3, 1.0)
            target_right_mult = 0.18 + fv_fresh * (raw_right_mult - 0.18)
            eff_right_mult = ((1.0 - taper_gate) + taper_gate * target_right_mult) * c_tail_v3
            z_perm_rate = np.where(
                raw_z_perm_rate > 0.0,
                raw_z_perm_rate * eff_right_mult[:, None],
                raw_z_perm_rate,
            )
            z_perm_rate = z_perm_rate - z_perm_rate.mean(axis=1, keepdims=True)
            raw_sd_cap = np.where(
                is_top_ped,
                0.70,
                np.where(is_pedigreed_young, 0.58, np.where(is_mid_pedigree, 0.48, 0.42)),
            )
            max_sd_cap = (0.42 + fv_fresh * (raw_sd_cap - 0.42)) * c_tail_v3
            cur_sd = np.maximum(np.std(z_perm_rate, axis=1), 1e-6)
            sd_scale = np.where(
                taper_gate > 0.0,
                np.minimum(1.0, (1.0 - taper_gate) + taper_gate * (max_sd_cap / cur_sd)),
                1.0,
            )
            perm_damp_mult = (1.0 - taper_gate) + taper_gate * 0.72
            z_perm_rate = z_perm_rate * sd_scale[:, None] * perm_damp_mult[:, None]  # (n_v3, M), zero-mean

            # Rate-space transient AR(1) (constant full-600-PA rate volatility, zero 1/sqrt(pt) blowup);
            # apply 0.50x transient taper strictly to unpedigreed low-WAR (<1.00 WAR) Pre-Arb
            # AAAA depth bats so single-year noise doesn't turn 0.3-0.8 WAR fringe backups into $1M+
            # call options, while leaving Arb players (Lukes, Mauricio) and pedigreed prospects untouched.
            trans_amp_v3 = np.sqrt(1.0 - w_perm[v3_idx])                       # (n_v3,)
            yr_next_idx = min(1, T - 1)
            is_aaaa_transient = (
                (~is_mid_pedigree)
                & (st_codes[v3_idx, yr_next_idx] == _ST_PREARB)
                & (ref_war[v3_idx, yr_next_idx] < 1.00)
            )
            ar_taper = np.where(is_aaaa_transient, 0.50, 1.0)
            base_bat_sig = float(mc_cfg.SIGMA_ESTABLISHED["Batter"]) * float(mc_cfg.SIGMA_ROOKIE_MULTIPLIER)
            sig_ar_rate = np.broadcast_to((trans_amp_v3 * ar_taper * base_bat_sig)[:, None], (len(v3_idx), T))
            z_ar1_rate = np.zeros((len(v3_idx), M, T), dtype=float)
            z_ar1_rate[:, :, 0] = sig_ar_rate[:, 0][:, None] * eps[v3_idx, :, 0]
            for t in range(1, T):
                z_ar1_rate[:, :, t] = (
                    rho * z_ar1_rate[:, :, t - 1]
                    + sig_ar_rate[:, t][:, None] * innov_scale * eps[v3_idx, :, t]
                )

            perm_rate = mu_rate_v3[:, None, :] + z_perm_rate[:, :, None]       # (n_v3, M, T) permanent true talent
            rate_sim = perm_rate + z_ar1_rate                                  # (n_v3, M, T)

            # Endogenous playing-time allocation pt_path driven STRICTLY by permanent true talent
            # (`perm_rate`, NOT single-year transient noise `z_ar1_rate`):
            # - Established regulars (pt_base >= 0.85): anchor to pt_base (no PA drop on Kwan/stars),
            #   contracting PA only on sustained permanent slumps (perm_rate < 0.0 in t >= 2).
            # - Low-PA / bench / AAA (pt_base < 0.70, smoothly blended across [0.70, 0.85]):
            #   blend pt_base with pt_skill(perm_rate) with decaying depth-chart anchor w_dc,
            #   keeping a 0.25 w_dc floor in Y3+ for older (age >= 25) sub-replacement bats.
            is_c_v3 = is_catcher_arr[v3_idx][:, None]                          # (n_v3, 1)
            cap_v3 = np.where(is_c_v3, np.maximum(0.82, pt_base_v3), np.maximum(1.0, pt_base_v3))
            pt_skill_raw = 0.18 + 0.82 / (1.0 + np.exp(-1.75 * (perm_rate - 1.15)))
            pt_skill = np.clip(pt_skill_raw * cap_v3[:, None, :], 0.15, cap_v3[:, None, :])

            reg_w = np.clip((pt_base_v3 - 0.70) / 0.15, 0.0, 1.0)              # 0 at <=0.70, 1 at >=0.85
            is_older_sub = ((age_v3 >= 24.5) & (ref_war[v3_idx, yr_ref_idx] < 0.80))[:, None]  # (n_v3, 1)
            w_dc_mat = np.zeros((len(v3_idx), T), dtype=float)
            if T > 0:
                w_dc_mat[:, 0] = 0.50
            if T > 1:
                w_dc_mat[:, 1] = np.where(is_older_sub[:, 0], 0.65, 0.50)
            if T > 2:
                w_dc_mat[:, 2] = np.where(is_older_sub[:, 0], 0.40, 0.20)
            if T > 3:
                w_dc_mat[:, 3:] = np.where(is_older_sub, 0.25, 0.0)
            # Low-PA / part-time endogenous path
            pt_low_pa = w_dc_mat[:, None, :] * pt_base_v3[:, None, :] + (1.0 - w_dc_mat[:, None, :]) * pt_skill
            # Regular path: anchored to pt_base; contract only on sustained permanent slumps (t >= 2)
            t_idx_vec = np.arange(T)[None, None, :]
            deep_slump = (t_idx_vec >= 2) & (perm_rate < 0.0)
            pt_reg = np.where(
                deep_slump,
                np.maximum(0.45, pt_base_v3[:, None, :] * 0.70),
                pt_base_v3[:, None, :],
            )
            pt_path_v3 = reg_w[:, None, :] * pt_reg + (1.0 - reg_w[:, None, :]) * pt_low_pa  # (n_v3, M, T)

            # Unclipped realized WAR = rate_sim * pt_path_v3 (negative rates stay negative;
            # SCURVE + Pre-Arb AAA optioning enforce the $0 economic floor).
            v3_rate_sim_war = rate_sim * pt_path_v3                            # (n_v3, M, T)

            # Store rate-space components scaled by pt_path_v3 for downstream t >= 2 conditioning
            z_perm[v3_idx] = z_perm_rate[:, :, None] * pt_path_v3
            mix_prob[v3_idx] = 0.0

        # Exact variance of split-normal permanent draw + transient AR(1) component
        perm_var_it = (
            0.5 * (s_up_it ** 2 + s_dn_it ** 2)
            - (sqrt_2_over_pi ** 2) * ((s_up_it - s_dn_it) ** 2)
        )
        if has_v3.any():
            perm_var_it[has_v3] = np.var(z_perm[has_v3], axis=1)
        trans_amp = np.sqrt(1.0 - w_perm)[:, None, None]
        s_var_ar = np.zeros((N, T), dtype=float)
        s_var_ar[:, 0] = sigma_it[:, 0] ** 2
        for t in range(1, T):
            s_var_ar[:, t] = (rho * rho) * s_var_ar[:, t - 1] + (1.0 - rho * rho) * (sigma_it[:, t] ** 2)
        s_var = np.maximum(perm_var_it + (1.0 - w_perm[:, None]) * s_var_ar, 1e-12)
        s_marginal = np.sqrt(s_var)

        m_loc = _solve_martingale_location(np.maximum(ref_war, 0.0), s_marginal)  # (N, T)

        z_ar1 = np.zeros((N, M, T), dtype=float)
        z_ar1[:, :, 0] = sigma_it[:, 0][:, None] * eps[:, :, 0]
        for t in range(1, T):
            z_ar1[:, :, t] = rho * z_ar1[:, :, t - 1] + sigma_it[:, t][:, None] * innov_scale * eps[:, :, t]

        z_ar1_eff = trans_amp * z_ar1
        trans_amp_1d = trans_amp[:, 0, 0]
        z = z_perm + z_ar1_eff

        # Exact empirical Martingale location shift via vectorized Newton-Raphson ONLY for
        # non-Gaussian SP 3-regime mixture players (V3 batters are already exact rate-space martingales).
        non_gauss_mask = mix_prob > 1e-6
        if non_gauss_mask.any():
            m_loc[non_gauss_mask] = _solve_empirical_martingale_location(
                np.maximum(ref_war[non_gauss_mask], 0.0),
                z[non_gauss_mask],
                m_loc[non_gauss_mask],
            )
            s_var[non_gauss_mask] = np.maximum(np.var(z[non_gauss_mask], axis=1), 1e-12)
        if v3_rate_sim_war is not None and v3_idx_saved is not None:
            m_loc[v3_idx_saved] = ref_war[v3_idx_saved]
            z_ar1_eff[v3_idx_saved] = z_ar1_rate * pt_path_v3
            z[v3_idx_saved] = v3_rate_sim_war - m_loc[v3_idx_saved][:, None, :]
            s_var[v3_idx_saved] = np.maximum(np.var(v3_rate_sim_war, axis=1), 1e-12)
    else:
        v3_rate_sim_war = None
        v3_idx_saved = None
        # Fallback if upside_calibration.json is not present
        s_var = np.zeros((N, T), dtype=float)
        s_var[:, 0] = sigma_it[:, 0] ** 2
        for t in range(1, T):
            s_var[:, t] = (rho * rho) * s_var[:, t - 1] + (1.0 - rho * rho) * (sigma_it[:, t] ** 2)
        s_marginal = np.sqrt(np.maximum(s_var, 1e-12))
        m_loc = _solve_martingale_location(np.maximum(ref_war, 0.0), s_marginal)
        z = np.zeros((N, M, T), dtype=float)
        z[:, :, 0] = sigma_it[:, 0][:, None] * eps[:, :, 0]
        for t in range(1, T):
            z[:, :, t] = rho * z[:, :, t - 1] + sigma_it[:, t][:, None] * innov_scale * eps[:, :, t]
        z_perm = np.zeros((N, M, T), dtype=float)
        z_ar1_eff = z
        trans_amp_1d = np.ones(N, dtype=float)

    sim_war = m_loc[:, None, :] + z
    if v3_rate_sim_war is not None and v3_idx_saved is not None:
        sim_war[v3_idx_saved] = v3_rate_sim_war
    s_rem_0 = sigma_it[:, 0] * np.sqrt(np.clip(rem_frac_arr, 0.0, 1.0))
    m_loc_0 = _solve_martingale_location(np.maximum(mu_war[:, 0], 0.0), s_rem_0)
    z_rem_0 = s_rem_0[:, None] * eps[:, :, 0]
    sim_war[:, :, 0] = np.where(rem_frac_arr[:, None] <= 1e-6, 0.0, m_loc_0[:, None] + z_rem_0)
    # Keep V3 batter realized WAR unclipped (negative rates shrink naturally via low pt_path);
    # non-V3 players keep existing non-negative clipping.
    eff_war = np.maximum(sim_war, 0.0)
    if v3_rate_sim_war is not None and v3_idx_saved is not None:
        eff_war[v3_idx_saved] = sim_war[v3_idx_saved]
    eff_war_pre_hazard = eff_war.copy()

    # Endogenous pathwise playing-time / opportunity washout on non-guaranteed years:
    # in offseason ROS (rem_frac <= 0.02), t=0 is already complete so skip t=1 washout
    # (no phantom 2026 noise draw) and begin washout cleanly at t=2 after 2027 outcomes.
    is_offseason_i = rem_frac_arr <= 0.02  # (N,)
    opp_mult = np.ones((N, M, T), dtype=float)
    consec_sub = np.zeros((N, M), dtype=int)
    dfa_washed = np.zeros((N, M), dtype=bool)
    decay_step = 1.0 - 0.40 * unproven_w[:, None] - 0.08 * (1.0 - unproven_w[:, None])  # ~0.60x unproven, 0.92x proven
    for t in range(1, T):
        non_guar_t = (st_codes[:, t] != _ST_SIGNED)[:, None]
        is_prearb_or_unproven = ((st_codes[:, t] == _ST_PREARB) | (unproven_w >= 0.15))[:, None]
        prev_w = eff_war[:, :, t - 1] if (t > 1 or (rem_frac_arr >= 0.25).all()) else np.where(
            rem_frac_arr[:, None] < 0.25,
            np.maximum(0.0, m_loc[:, 0][:, None] + z[:, :, 0]),
            eff_war[:, :, 0],
        )
        prev_raw_w = eff_war_pre_hazard[:, :, t - 1] if (t > 1 or (rem_frac_arr >= 0.25).all()) else np.where(
            rem_frac_arr[:, None] < 0.25,
            np.maximum(0.0, m_loc[:, 0][:, None] + z[:, :, 0]),
            eff_war_pre_hazard[:, :, 0],
        )
        sub_reg = prev_w < pt_war_thresh[:, None]
        if t == 1 and is_offseason_i.any():
            sub_reg = np.where(is_offseason_i[:, None], False, sub_reg)
        consec_sub = np.where(non_guar_t & sub_reg, consec_sub + 1, np.where(sub_reg, consec_sub, 0))
        # Terminal DFA / demotion washout (0.0x) after 2 consecutive sub-threshold seasons
        dfa_washed = dfa_washed | (non_guar_t & is_prearb_or_unproven & (consec_sub >= 2))
        # On guaranteed Signed contracts, salary stays 100% guaranteed, but allow natural
        # bench/demotion PA decay (down to 0.35x, never terminal 0.0x) when simulated talent
        # collapses (prev_w < 0.50 WAR) so long signed-rookie deals don't carry zero-washout asymmetry.
        guar_collapse = (~non_guar_t) & (prev_w < 0.50)
        if t == 1 and is_offseason_i.any():
            guar_collapse = np.where(is_offseason_i[:, None], False, guar_collapse)
        next_opp = np.where(
            non_guar_t & sub_reg,
            np.maximum(0.35, opp_mult[:, :, t - 1] * decay_step),
            np.where(
                guar_collapse,
                np.maximum(0.35, opp_mult[:, :, t - 1] * decay_step),
                opp_mult[:, :, t - 1],
            ),
        )
        # Bounce-back evaluated on underlying pre-multiplier skill (only for non-washed paths)
        strong_yr = (~dfa_washed) & (prev_raw_w >= (1.60 * pt_war_thresh[:, None]))
        next_opp = np.where(strong_yr, np.minimum(1.0, next_opp / 0.85), next_opp)
        next_opp = np.where(dfa_washed, 0.0, next_opp)
        if t == 1 and is_offseason_i.any():
            next_opp = np.where(is_offseason_i[:, None], 1.0, next_opp)
        opp_mult[:, :, t] = next_opp
        eff_war[:, :, t] = eff_war[:, :, t] * opp_mult[:, :, t]

    # SP injury/attrition risk is already priced directly in the FA-calibrated SP market curve,
    # expected IP/aging projections, and AR(1) downside variance (no extra Markov haircut).

    # Vectorized decomposed production value (sf = rem_frac in Year 0, 1.0 in Years 1..T-1)
    sf_mat = np.ones((N, 1, T), dtype=float)
    sf_mat[:, 0, 0] = rem_frac_arr
    prod_val_pre_hazard = _hedonic_prod_val(
        eff_war=np.maximum(eff_war_pre_hazard, 0.0),
        ref_war=ref_war[:, None, :],
        role_code=role_codes[:, None, None],
        econ_delta=econ_delta[:, None, :],
        fip_gap_0=fip_gap_0[:, None, :],
        w_slot_full=w_slot_full[:, None, :],
        s_min_full=s_min_vec[None, None, :],
        inflation=inflation_vec[None, None, :],
        mkt_cfg=mkt_cfg,
        sf=sf_mat,
        pit_share=pit_war_share[:, None, :],
        def_war=def_war_mat[:, None, :],
        is_catcher=is_catcher_arr[:, None, None],
        rp_sp_w=rp_sp_w_mat[:, None, :],
        rp_ip=rp_ip_mat[:, None, :],
    )  # (N, M, T)
    prod_val = _hedonic_prod_val(
        eff_war=np.maximum(eff_war, 0.0),
        ref_war=ref_war[:, None, :],
        role_code=role_codes[:, None, None],
        econ_delta=econ_delta[:, None, :],
        fip_gap_0=fip_gap_0[:, None, :],
        w_slot_full=w_slot_full[:, None, :],
        s_min_full=s_min_vec[None, None, :],
        inflation=inflation_vec[None, None, :],
        mkt_cfg=mkt_cfg,
        sf=sf_mat,
        pit_share=pit_war_share[:, None, :],
        def_war=def_war_mat[:, None, :],
        is_catcher=is_catcher_arr[:, None, None],
        rp_sp_w=rp_sp_w_mat[:, None, :],
        rp_ip=rp_ip_mat[:, None, :],
    )  # (N, M, T)
    full_prod_0 = _hedonic_prod_val(
        eff_war=np.maximum(0.0, m_loc[:, 0][:, None] + z[:, :, 0]),
        ref_war=ref_war[:, 0:1],
        role_code=role_codes[:, None],
        econ_delta=econ_delta[:, 0:1],
        fip_gap_0=fip_gap_0[:, 0:1],
        w_slot_full=w_slot_full[:, 0:1],
        s_min_full=s_min_vec[0],
        inflation=inflation_vec[0],
        mkt_cfg=mkt_cfg,
        sf=1.0,
        pit_share=pit_war_share[:, 0:1],
        def_war=def_war_mat[:, 0:1],
        is_catcher=is_catcher_arr[:, None],
        rp_sp_w=rp_sp_w_mat[:, 0:1],
        rp_ip=rp_ip_mat[:, 0:1],
    )  # (N, M)

    # In offseason (rem_frac <= 0.02), avoid using phantom t=0 draw for prev_prod_val at t=1
    if T > 1 and is_offseason_i.any():
        full_prod_0 = np.where(
            is_offseason_i[:, None],
            prod_val[:, :, 1].mean(axis=1, keepdims=True),
            full_prod_0,
        )

    # Pre-compute unconditional remaining-horizon option value V_{2+} (for t >= 2)
    # so t=1 offseason tender decisions evaluate true continuation value E[surplus_1 + V_{2+}] >= 0.
    fut_opt_value = np.zeros(N, dtype=float)
    for tau in range(2, T):
        st_tau = st_codes[:, tau]
        non_fa_tau = st_tau != _ST_FA
        if not non_fa_tau.any():
            continue
        e_prod_tau = prod_val[:, :, tau].mean(axis=1)
        est_sal_tau = np.zeros(N, dtype=float)
        m_pre_tau = st_tau == _ST_PREARB
        est_sal_tau[m_pre_tau] = prearb_min_vec[tau]
        m_sig_tau = np.isin(st_tau, [_ST_SIGNED, _ST_TEAM_OPT, _ST_PLAYER_OPT, _ST_MUTUAL_OPT])
        est_sal_tau[m_sig_tau] = fixed_sal[m_sig_tau, tau]
        for _ac, _ash in _CODE_TO_ARB_SHARE.items():
            m_ac = st_tau == _ac
            if m_ac.any():
                fl_ac = arb_floor_by_code[_ac][m_ac, tau].copy()
                if _ac in (_ST_ARB1, _ST_ARB2):
                    is_bat_ac = role_codes[m_ac] == 0
                    w_r_ac = np.clip((ref_war[m_ac, tau] - 0.60) / 1.00, 0.0, 1.0)
                    lm_ac = 0.65 if _ac == _ST_ARB1 else 0.70
                    fl_ac = np.where(is_bat_ac, fl_ac * (lm_ac + (1.0 - lm_ac) * w_r_ac), fl_ac)
                est_sal_tau[m_ac] = np.maximum(fl_ac, e_prod_tau[m_ac] * _ash)
        # Positive option surplus across paths (discounted)
        path_surp_tau = np.maximum(0.0, prod_val[:, :, tau] - est_sal_tau[:, None]) * discount_mat[:, tau][:, None]
        fut_opt_value += np.where(non_fa_tau, path_surp_tau.mean(axis=1), 0.0)

    # ── 2. Non-anticipative pathwise contract & option valuation ─────────────
    _alive_init = (st_codes[:, 0] != _ST_FA) | (
        (is_offseason_i & (st_codes[:, 1] != _ST_FA)) if T > 1 else np.zeros(N, dtype=bool)
    )
    control_alive = np.broadcast_to(_alive_init[:, None], (N, M)).copy()
    prearb_opts_used = np.zeros((N, M), dtype=int)
    waiver_rng_draws = rng_draws["waiver_rng"]
    npv_surplus = np.zeros((N, M), dtype=float)
    prev_arb_sal = np.zeros((N, M), dtype=float)
    prev_arb_share = np.zeros((N, M), dtype=float)
    prev_prod_val = np.zeros((N, M), dtype=float)

    # 5-point Gauss-Hermite nodes/weights for exact E[SCURVE(W_t) | F_{t-1}]
    _gh_nodes_raw, _gh_weights_raw = np.polynomial.hermite.hermgauss(5)
    _gh_nodes = _gh_nodes_raw * math.sqrt(2.0)
    _gh_weights = _gh_weights_raw / math.sqrt(math.pi)

    # Per-year (N, T) decomposition accumulators for exact Trade Value reconciliation
    alive_prob = np.zeros((N, T), dtype=float)
    e_nom_pre_haz = np.zeros((N, T), dtype=float)
    e_nom_prod = np.zeros((N, T), dtype=float)
    e_pv_prod = np.zeros((N, T), dtype=float)
    e_pv_sal = np.zeros((N, T), dtype=float)

    # Structural contract clause routing (zero overhead for players without clauses)
    yr_to_t: dict[int, int] = {int(y): idx for idx, y in enumerate(years_grid)}
    clauses_by_idx: dict[int, dict[int, list[dict]]] = {}
    if contract_clauses:
        for idx_i, pid_i in enumerate(player_ids):
            c_list = contract_clauses.get(int(pid_i))
            if not c_list:
                continue
            by_t: dict[int, list[dict]] = {}
            for cl in c_list:
                cl_yr = cl.get("year")
                if cl_yr is not None and int(cl_yr) in yr_to_t:
                    by_t.setdefault(yr_to_t[int(cl_yr)], []).append(cl)
            if by_t:
                clauses_by_idx[idx_i] = by_t

    path_sal_override: dict[tuple[int, int], np.ndarray] = {}
    path_locked_signed: dict[tuple[int, int], np.ndarray] = {}
    path_forced_fa: dict[tuple[int, int], np.ndarray] = {}

    def _cond_prod_vec(idx_i: int, tau: int, info_t: int) -> np.ndarray:
        """Exact conditional E[SCURVE(WAR_tau) | F_{info_t}] vector (M,) for player idx_i."""
        if info_t < 0 or (info_t == 0 and bool(is_offseason_i[idx_i])):
            e_war_tau = np.full(M, max(0.0, float(ref_war[idx_i, tau])), dtype=float)
        else:
            steps_ahead = max(1, tau - info_t)
            rho_pow = rho ** steps_ahead
            cond_var_tau = max(1e-8, s_var[idx_i, tau] - (rho_pow * rho_pow) * s_var[idx_i, info_t])
            e_war_tau = _truncated_normal_pos_mean(
                m_loc[idx_i, tau] + rho_pow * z[idx_i, :, info_t],
                math.sqrt(cond_var_tau),
            )
        return _hedonic_prod_val(
            eff_war=np.asarray(e_war_tau, dtype=float),
            ref_war=float(ref_war[idx_i, tau]),
            role_code=int(role_codes[idx_i]),
            econ_delta=float(econ_delta[idx_i, tau]),
            fip_gap_0=float(fip_gap_0[idx_i, tau]),
            w_slot_full=float(w_slot_full[idx_i, tau]),
            s_min_full=float(s_min_vec[tau]),
            inflation=float(inflation_vec[tau]),
            mkt_cfg=mkt_cfg,
            sf=1.0,
            pit_share=float(pit_war_share[idx_i, tau]),
            def_war=float(def_war_mat[idx_i, tau]),
            is_catcher=bool(is_catcher_arr[idx_i]),
            rp_sp_w=float(rp_sp_w_mat[idx_i, tau]),
            rp_ip=float(rp_ip_mat[idx_i, tau]),
        )

    def _window_npv(
        idx_i: int,
        tau_list: list[int],
        sal_per_tau: list[np.ndarray | float],
        info_t: int,
        disc_anchor_t: int,
    ) -> tuple[np.ndarray, np.ndarray]:
        p_npv = np.zeros(M, dtype=float)
        s_npv = np.zeros(M, dtype=float)
        for tau, s_val in zip(tau_list, sal_per_tau):
            if tau < 0 or tau >= T:
                continue
            df_p = (1.0 + mkt_cfg.DISCOUNT_RATE) ** -(tau - disc_anchor_t)
            df_s = (1.0 + mkt_cfg.GUARANTEED_SALARY_DISCOUNT_RATE) ** -(tau - disc_anchor_t)
            p_npv += _cond_prod_vec(idx_i, tau, info_t) * df_p
            s_npv += np.asarray(s_val, dtype=float) * df_s
        return p_npv, s_npv

    def _set_path_lock(idx_i: int, tau: int, mask_m: np.ndarray, sal_m: np.ndarray | float) -> None:
        if tau < 0 or tau >= T:
            return
        prev_l = path_locked_signed.get((idx_i, tau))
        path_locked_signed[(idx_i, tau)] = mask_m.copy() if prev_l is None else (prev_l | mask_m)
        prev_s = path_sal_override.get((idx_i, tau))
        base_s = np.full(M, float(fixed_sal[idx_i, tau]), dtype=float) if prev_s is None else prev_s
        path_sal_override[(idx_i, tau)] = np.where(mask_m, sal_m, base_s)

    def _set_path_fa(idx_i: int, tau: int, mask_m: np.ndarray) -> None:
        if tau < 0 or tau >= T:
            return
        prev_f = path_forced_fa.get((idx_i, tau))
        path_forced_fa[(idx_i, tau)] = mask_m.copy() if prev_f is None else (prev_f | mask_m)

    for t in range(T):
        st_t = st_codes[:, t]                       # (N,)
        # In offseason ROS (t == 0 and rem_frac <= 0.02), a newly signed NPB / FA player whose
        # 2026 row is FA must NOT kill control_alive before their 2027+ signed contract starts.
        if t == 0 and T > 1:
            active_fa = (st_t == _ST_FA) & ~(is_offseason_i & (st_codes[:, 1] != _ST_FA))
        else:
            active_fa = st_t == _ST_FA
        control_alive = control_alive & (~active_fa[:, None])
        # Apply any per-path forced FA masks (e.g. Julio 2035-39 on 5-yr PO paths)
        for idx_i in clauses_by_idx:
            ffa = path_forced_fa.get((idx_i, t))
            if ffa is not None:
                control_alive[idx_i] = control_alive[idx_i] & (~ffa)
        if not control_alive.any():
            break

        sf_t = rem_frac_arr[:, None] if t == 0 else 1.0

        # Exact conditional expected dollar value E[SCURVE(eff_war_t) | F_{t-1}] before year t:
        # - At t=1 in offseason (rem_frac <= 0.02), use unconditional E[prod_val_1] (no phantom t=0 draw).
        # - At t>=2 (or in-season t=1), condition on permanent talent z_perm (weight 1.0!) + rho*z_ar1_prev.
        if t == 0:
            z_prev = np.zeros((N, M), dtype=float)
            exp_war_t = np.broadcast_to(np.maximum(mu_war[:, 0:1], 0.0), (N, M)).copy()
            exp_prod_t = _hedonic_prod_val(
                eff_war=exp_war_t,
                ref_war=ref_war[:, t:t + 1],
                role_code=role_codes[:, None],
                econ_delta=econ_delta[:, t:t + 1],
                fip_gap_0=fip_gap_0[:, t:t + 1],
                w_slot_full=w_slot_full[:, t:t + 1],
                s_min_full=s_min_vec[t],
                inflation=inflation_vec[t],
                mkt_cfg=mkt_cfg,
                sf=sf_t,
                pit_share=pit_war_share[:, t:t + 1],
                def_war=def_war_mat[:, t:t + 1],
                is_catcher=is_catcher_arr[:, None],
                rp_sp_w=rp_sp_w_mat[:, t:t + 1],
                rp_ip=rp_ip_mat[:, t:t + 1],
            )
        else:
            z_prev = z[:, :, t - 1]
            mu_cond = m_loc[:, t][:, None] + z_perm[:, :, t] + rho * z_ar1_eff[:, :, t - 1]
            sig_cond = (trans_amp_1d * sigma_it[:, t] * innov_scale)[:, None]
            exp_prod_t = np.zeros((N, M), dtype=float)
            for _gk, _gw in zip(_gh_nodes, _gh_weights):
                w_k = opp_mult[:, :, t] * np.maximum(0.0, mu_cond + sig_cond * _gk)
                exp_prod_t += float(_gw) * _hedonic_prod_val(
                    eff_war=w_k,
                    ref_war=ref_war[:, t:t + 1],
                    role_code=role_codes[:, None],
                    econ_delta=econ_delta[:, t:t + 1],
                    fip_gap_0=fip_gap_0[:, t:t + 1],
                    w_slot_full=w_slot_full[:, t:t + 1],
                    s_min_full=s_min_vec[t],
                    inflation=inflation_vec[t],
                    mkt_cfg=mkt_cfg,
                    sf=sf_t,
                    pit_share=pit_war_share[:, t:t + 1],
                    def_war=def_war_mat[:, t:t + 1],
                    is_catcher=is_catcher_arr[:, None],
                    rp_sp_w=rp_sp_w_mat[:, t:t + 1],
                    rp_ip=rp_ip_mat[:, t:t + 1],
                )
            if t == 1 and is_offseason_i.any():
                uncond_1 = prod_val[:, :, 1].mean(axis=1, keepdims=True)
                exp_prod_t = np.where(is_offseason_i[:, None], uncond_1, exp_prod_t)

        sal_t = np.zeros((N, M), dtype=float)
        buyout_cost_t = np.zeros((N, M), dtype=float)
        optioned_t = np.zeros((N, M), dtype=bool)

        # (a) Guaranteed Signed years
        m_signed = st_t == _ST_SIGNED
        if m_signed.any():
            sal_t[m_signed] = fixed_sal[m_signed, t][:, None]
            for idx_i in clauses_by_idx:
                if m_signed[idx_i] and (idx_i, t) in path_sal_override:
                    sal_t[idx_i] = path_sal_override[(idx_i, t)]

        # (b) Pre-Arb years: active on 26-man roster iff E[SCURVE(WAR_t)] >= p_min;
        # otherwise club can option player to AAA ($0 surplus, retains future Pre-Arb/Arb rights)
        # up to capped optioned years (max 2 for age<=24.5, max 1 for age>=25) with waiver hazard.
        m_prearb = st_t == _ST_PREARB
        if m_prearb.any():
            n_pre = int(m_prearb.sum())
            p_min = prearb_min_vec[t] * (rem_frac_arr[m_prearb] if t == 0 else np.ones(n_pre, dtype=float))
            if t == 0:
                sal_t[m_prearb] = np.where(
                    fixed_sal[m_prearb, 0][:, None] > 0,
                    fixed_sal[m_prearb, 0][:, None],
                    p_min[:, None],
                )
            elif t == 1 and is_offseason_i.any():
                # In offseason (post-Nov-21), t=1 is the upcoming rostered season:
                # keep Pre-Arb paths alive for t=1 (sub-hurdle bust paths are floored
                # at $0 via AAA-option clipping in pv_net_clipped); apply capped AAA
                # optioning + waiver hazard starting at t >= 2.
                keep_pre_inseason = exp_prod_t[m_prearb] >= p_min[:, None]
                keep_pre = np.where(is_offseason_i[m_prearb][:, None], True, keep_pre_inseason)
                control_alive[m_prearb] = control_alive[m_prearb] & keep_pre
                sal_t[m_prearb] = p_min[:, None]
            else:
                keep_pre = exp_prod_t[m_prearb] >= p_min[:, None]
                age_pre = ages[m_prearb, t][:, None]
                max_opts = np.where(age_pre <= 24.5, 2, 1)
                has_future_ctrl = (
                    (st_codes[m_prearb, t + 1:] != _ST_FA).any(axis=1)[:, None]
                    if (t + 1 < T)
                    else np.zeros((n_pre, 1), dtype=bool)
                )
                cvol_pre = career_vol_arr[m_prearb][:, None]
                role_pre = role_codes[m_prearb][:, None]
                has_svc = np.where(role_pre == 0, cvol_pre >= 50.0, cvol_pre >= 20.0)
                p_waiver_loss = np.where(
                    has_svc & (age_pre >= 24.0),
                    np.clip((age_pre - 23.0) * 0.18, 0.0, 0.65),
                    0.0,
                )
                survives_waiver = waiver_rng_draws[m_prearb, :, t] >= p_waiver_loss
                can_option = (
                    (~keep_pre)
                    & control_alive[m_prearb]
                    & has_future_ctrl
                    & (~dfa_washed[m_prearb])
                    & (prearb_opts_used[m_prearb] < max_opts)
                    & survives_waiver
                )
                prearb_opts_used[m_prearb] = np.where(can_option, prearb_opts_used[m_prearb] + 1, prearb_opts_used[m_prearb])
                optioned_t[m_prearb] = can_option
                control_alive[m_prearb] = control_alive[m_prearb] & (keep_pre | can_option)
                sal_t[m_prearb] = np.where(keep_pre, p_min[:, None], 0.0)

        # (c) Arbitration years (Arb-1 .. Arb-4): dynamic salary + continuation-value tender decision
        for arb_code in (_ST_ARB1, _ST_ARB2, _ST_ARB3, _ST_ARB4):
            m_arb = st_t == arb_code
            if not m_arb.any():
                continue
            arb_share = _CODE_TO_ARB_SHARE[arb_code]
            floor_sal = arb_floor_by_code[arb_code][m_arb, t].copy()  # (n_arb,)
            if arb_code in (_ST_ARB1, _ST_ARB2):
                is_bat_or_sp_arb = (role_codes[m_arb] != 2)
                w_ramp = np.clip((ref_war[m_arb, t] - 0.60) / 1.00, 0.0, 1.0)
                low_mult = 0.65 if arb_code == _ST_ARB1 else 0.70
                floor_sal = np.where(is_bat_or_sp_arb, floor_sal * (low_mult + (1.0 - low_mult) * w_ramp), floor_sal)

            if t == 0:
                r_f = rem_frac_arr[m_arb]
                est_prod_0 = exp_prod_t[m_arb, 0]
                settled = np.where(
                    r_f <= 1e-6,
                    0.0,
                    np.where(
                        fixed_sal[m_arb, 0] > 0,
                        fixed_sal[m_arb, 0],
                        np.maximum(floor_sal * r_f, est_prod_0 * arb_share),
                    ),
                )
                sal_t[m_arb] = settled[:, None]
            else:
                based_on_prev = prev_prod_val[m_arb] * arb_share
                based_on_exp = exp_prod_t[m_arb] * arb_share
                # Step-up anchor when progressing from a prior Arb salary (e.g. Arb-2 -> Arb-3)
                # plus MLB's CBA 20% max-cut floor (0.80 * prev_arb_sal).
                p_share_m = prev_arb_share[m_arb]
                is_cont_arb = (p_share_m > 0.0) & (prev_arb_sal[m_arb] > 0.0)
                arb_step = np.where(
                    is_cont_arb,
                    0.75 * prev_arb_sal[m_arb] * (arb_share / np.maximum(p_share_m, 0.16)) + 0.25 * based_on_exp,
                    0.0,
                )
                eff_floor = np.where(
                    is_cont_arb,
                    np.maximum(prearb_min_vec[t] * 1.25, prev_arb_sal[m_arb] * 0.90),
                    floor_sal[:, None],
                )
                proposed_arb = np.maximum(
                    eff_floor,
                    np.maximum(
                        np.maximum(0.55 * based_on_prev + 0.45 * based_on_exp, arb_step),
                        prev_arb_sal[m_arb] * 0.80,
                    ),
                )
                if t == 1:
                    # In offseason (post-Nov-21 non-tender deadline), 40-man rostered Arb players
                    # have already been tendered for t=1 (2027); non-tender optionality starts at t=2.
                    tender_inseason = exp_prod_t[m_arb] >= proposed_arb
                    tender = np.where(is_offseason_i[m_arb][:, None], True, tender_inseason)
                else:
                    tender = exp_prod_t[m_arb] >= proposed_arb
                control_alive[m_arb] = control_alive[m_arb] & tender
                sal_t[m_arb] = proposed_arb

        # (d) Option years (Team Option, Player Option / Opt-Out, Mutual Option) + Structural Clauses
        m_opt = np.isin(st_t, [_ST_TEAM_OPT, _ST_PLAYER_OPT, _ST_MUTUAL_OPT])
        extra_clause_indices = [
            idx_i for idx_i in clauses_by_idx
            if (t in clauses_by_idx[idx_i] or (idx_i, t) in path_locked_signed) and not m_opt[idx_i]
        ]
        if m_opt.any() or extra_clause_indices:
            opt_indices = list(np.where(m_opt)[0]) + extra_clause_indices
            for idx_i in opt_indices:
                # In offseason ROS (rem_frac <= 0.02, i.e. season complete including 161-game clubs),
                # t == 0 is already finished; never evaluate an expired prior-year option or kill a newly signed t >= 1 deal.
                if t == 0 and rem_frac_arr[idx_i] <= 0.02:
                    continue

                locked_m = path_locked_signed.get((idx_i, t))
                if locked_m is not None and locked_m.all():
                    sal_t[idx_i] = path_sal_override.get((idx_i, t), np.full(M, float(fixed_sal[idx_i, t])))
                    continue

                active_eval = np.ones(M, dtype=bool) if locked_m is None else (~locked_m)
                cl_list = clauses_by_idx.get(idx_i, {}).get(t)
                if cl_list:
                    cl = cl_list[0]
                    ctype = cl.get("type", "")
                    info_prev = t - 1
                    cur_sal = path_sal_override.get((idx_i, t), np.full(M, float(fixed_sal[idx_i, t]), dtype=float)).copy()

                    if ctype == "voidable_opt_out":
                        # Standard remaining window up to next FA / Team / Mutual option
                        win_taus: list[int] = []
                        win_sals: list[float] = []
                        for tau in range(t, T):
                            c_tau = st_codes[idx_i, tau]
                            if c_tau in (_ST_FA, _ST_TEAM_OPT, _ST_MUTUAL_OPT):
                                break
                            win_taus.append(tau)
                            win_sals.append(float(fixed_sal[idx_i, tau]))
                        rem_prod_npv, rem_sal_npv = _window_npv(idx_i, win_taus, win_sals, info_prev, t)
                        wants_out = active_eval & (rem_prod_npv > rem_sal_npv)

                        bump = float(cl.get("annual_bump", 0.0))
                        bump_end = yr_to_t.get(int(cl.get("bump_through_year", years_grid[-1])), T - 1)
                        ex_opt_yr = cl.get("exercise_option_year")
                        ex_opt_t = yr_to_t.get(int(ex_opt_yr)) if ex_opt_yr is not None else None
                        ex_opt_sal = float(cl.get("exercise_option_sal", 0.0))

                        void_taus = list(win_taus)
                        void_sals = [
                            s + (bump if tau <= bump_end else 0.0)
                            for tau, s in zip(win_taus, win_sals)
                        ]
                        if ex_opt_t is not None and ex_opt_t not in void_taus:
                            void_taus.append(ex_opt_t)
                            void_sals.append(ex_opt_sal)
                        void_prod_npv, void_sal_npv = _window_npv(idx_i, void_taus, void_sals, info_prev, t)
                        club_voids = wants_out & (void_prod_npv > void_sal_npv)
                        player_leaves = wants_out & (~club_voids)

                        control_alive[idx_i] = control_alive[idx_i] & (~player_leaves)
                        if club_voids.any():
                            for tau, vsal in zip(void_taus, void_sals):
                                if tau == t:
                                    cur_sal = np.where(club_voids, vsal, cur_sal)
                                else:
                                    _set_path_lock(idx_i, tau, club_voids, vsal)
                        sal_t[idx_i] = cur_sal
                        continue

                    elif ctype == "converting_option":
                        mode = cl.get("mode", "")
                        c_sal = float(cl.get("club_sal", fixed_sal[idx_i, t]))
                        p_sal = float(cl.get("player_sal", fixed_sal[idx_i, t]))
                        bo = float(cl.get("buyout", 0.0))

                        if mode == "club_to_player":
                            # Club exercises at c_sal iff E[Prod] >= c_sal; else converts to Player Option at p_sal
                            club_ex = active_eval & (exp_prod_t[idx_i] >= c_sal)
                            player_ex = active_eval & (~club_ex) & (exp_prod_t[idx_i] <= p_sal)
                            leaves = active_eval & (~club_ex) & (~player_ex)
                            control_alive[idx_i] = control_alive[idx_i] & (~leaves)
                            cur_sal = np.where(club_ex, c_sal, np.where(player_ex, p_sal, cur_sal))
                            sal_t[idx_i] = cur_sal
                            continue

                        elif mode == "player_to_club":
                            # Player exercises at p_sal iff E[Prod] <= p_sal; else Club Option at c_sal (buyout bo)
                            player_ex = active_eval & (exp_prod_t[idx_i] <= p_sal)
                            club_ex = active_eval & (~player_ex) & ((exp_prod_t[idx_i] - c_sal) >= -bo)
                            club_decl = control_alive[idx_i] & active_eval & (~player_ex) & (~club_ex)
                            buyout_cost_t[idx_i, club_decl] = bo
                            control_alive[idx_i] = control_alive[idx_i] & (~(active_eval & (~player_ex) & (~club_ex)))
                            cur_sal = np.where(player_ex, p_sal, np.where(club_ex, c_sal, cur_sal))
                            sal_t[idx_i] = cur_sal
                            continue

                        elif mode == "player_to_club_block":
                            # Player evaluates remaining Player Option NPV; if he declines, club holds multi-year block
                            win_taus = []
                            win_sals = []
                            for tau in range(t, T):
                                c_tau = st_codes[idx_i, tau]
                                if c_tau in (_ST_FA, _ST_TEAM_OPT, _ST_MUTUAL_OPT):
                                    break
                                win_taus.append(tau)
                                win_sals.append(float(fixed_sal[idx_i, tau]))
                            rem_p, rem_s = _window_npv(idx_i, win_taus, win_sals, info_prev, t)
                            player_ex = active_eval & (rem_s >= rem_p)
                            blk_taus = [yr_to_t[int(y)] for y in cl.get("club_block_years", []) if int(y) in yr_to_t]
                            blk_sals = [float(s) for s in cl.get("club_block_salaries", [])]
                            blk_p, blk_s = _window_npv(idx_i, blk_taus, blk_sals, info_prev, t)
                            club_ex = active_eval & (~player_ex) & ((blk_p - blk_s) >= -bo)
                            club_decl = control_alive[idx_i] & active_eval & (~player_ex) & (~club_ex)
                            buyout_cost_t[idx_i, club_decl] = bo
                            control_alive[idx_i] = control_alive[idx_i] & (~(active_eval & (~player_ex) & (~club_ex)))
                            if club_ex.any():
                                for tau_b, sal_b in zip(blk_taus, blk_sals):
                                    if tau_b == t:
                                        cur_sal = np.where(club_ex, sal_b, cur_sal)
                                    else:
                                        _set_path_lock(idx_i, tau_b, club_ex, sal_b)
                                # After club block ends, player becomes FA (no remaining PO years)
                                last_blk = max(blk_taus) if blk_taus else t
                                for tau_after in range(last_blk + 1, T):
                                    _set_path_fa(idx_i, tau_after, club_ex)
                            cur_sal = np.where(player_ex, p_sal, cur_sal)
                            sal_t[idx_i] = cur_sal
                            continue

                        elif mode == "award_club_to_player":
                            # Converts from Club Option to Player Option if peak prior WAR >= award_war_thresh
                            aw_taus = [yr_to_t[int(y)] for y in cl.get("award_window_years", []) if int(y) in yr_to_t and yr_to_t[int(y)] < t]
                            aw_thresh = float(cl.get("award_war_thresh", 6.0))
                            if aw_taus:
                                peak_aw = eff_war[idx_i, :, aw_taus].max(axis=0)
                                is_po_path = active_eval & (peak_aw >= aw_thresh)
                            else:
                                is_po_path = np.zeros(M, dtype=bool)
                            is_co_path = active_eval & (~is_po_path)
                            po_stays = is_po_path & (exp_prod_t[idx_i] <= p_sal)
                            co_ex = is_co_path & ((exp_prod_t[idx_i] - c_sal) >= -bo)
                            co_decl = control_alive[idx_i] & is_co_path & (~co_ex)
                            buyout_cost_t[idx_i, co_decl] = bo
                            stays_all = (~active_eval) | po_stays | co_ex
                            control_alive[idx_i] = control_alive[idx_i] & stays_all
                            cur_sal = np.where(po_stays, p_sal, np.where(co_ex, c_sal, cur_sal))
                            sal_t[idx_i] = cur_sal
                            continue

                    elif ctype == "multi_year_block_option":
                        blk_taus = [yr_to_t[int(y)] for y in cl.get("block_years", []) if int(y) in yr_to_t]
                        blk_sals = [float(s) for s in cl.get("block_salaries", [])]
                        bo = float(cl.get("buyout", 0.0))
                        blk_p, blk_s = _window_npv(idx_i, blk_taus, blk_sals, info_prev, t)
                        club_ex = active_eval & ((blk_p - blk_s) >= -bo)
                        decl = control_alive[idx_i] & active_eval & (~club_ex)
                        buyout_cost_t[idx_i, decl] = bo
                        control_alive[idx_i] = control_alive[idx_i] & ((~active_eval) | club_ex)
                        if club_ex.any():
                            for tau_b, sal_b in zip(blk_taus, blk_sals):
                                if tau_b == t:
                                    cur_sal = np.where(club_ex, sal_b, cur_sal)
                                else:
                                    _set_path_lock(idx_i, tau_b, club_ex, sal_b)
                        sal_t[idx_i] = cur_sal
                        continue

                    elif ctype == "julio_cascading_option":
                        # SEA decides after 2028 using strictly 2027-28 WAR & 2028 state (no peeking at 2029!).
                        # Base floor already locked at 8yr/$240M ($30M/yr) from 3 prior Top-10 MVP finishes.
                        eval_taus = [yr_to_t[int(y)] for y in cl.get("eval_years", [2027, 2028]) if int(y) in yr_to_t]
                        t_club_dec = yr_to_t.get(int(cl.get("club_decision_year", 2028)), max(0, t - 2))
                        t_po_dec = yr_to_t.get(int(cl.get("player_decision_year", 2029)), max(0, t - 1))
                        base_taus = [yr_to_t[int(y)] for y in cl.get("base_club_years", []) if int(y) in yr_to_t]
                        ext_taus = [yr_to_t[int(y)] for y in cl.get("ext_club_years", []) if int(y) in yr_to_t]
                        po_taus = [yr_to_t[int(y)] for y in cl.get("player_block_years", []) if int(y) in yr_to_t]

                        w_eval = eff_war[idx_i, :, eval_taus]  # (len(eval_taus), M)
                        n_top10 = (w_eval >= 5.5).sum(axis=0)
                        n_top5 = (w_eval >= 6.5).sum(axis=0)
                        n_mvp = (w_eval >= 8.0).sum(axis=0)

                        is_10yr = n_mvp >= 2
                        club_sal_vec = np.full(M, float(cl.get("tier_floor_sal", 30_000_000.0)), dtype=float)
                        club_sal_vec = np.where(n_top10 >= 1, float(cl.get("tier_top10_sal", 32_500_000.0)), club_sal_vec)
                        club_sal_vec = np.where((n_top5 >= 2) | (n_mvp >= 1), float(cl.get("tier_top5_sal", 35_000_000.0)), club_sal_vec)
                        club_sal_vec = np.where(is_10yr, float(cl.get("tier_2mvp_sal", 35_000_000.0)), club_sal_vec)

                        # Club evaluates 8-yr or 10-yr block at end of 2028 (info_t = t_club_dec)
                        p8, s8 = _window_npv(idx_i, base_taus, [club_sal_vec] * len(base_taus), t_club_dec, t)
                        p10, s10 = _window_npv(idx_i, ext_taus, [club_sal_vec] * len(ext_taus), t_club_dec, t)
                        club_p = np.where(is_10yr, p10, p8)
                        club_s = np.where(is_10yr, s10, s8)
                        club_ex = active_eval & (club_p >= club_s)

                        # If SEA declines, Julio evaluates 5-yr Player Option (2030-34) after 2029 (info_t = t_po_dec)
                        po_floor = float(cl.get("player_floor_sal", 20_000_000.0))
                        po_max = float(cl.get("player_max_sal", 25_000_000.0))
                        w_29 = eff_war[idx_i, :, t_po_dec] if t_po_dec < T else np.zeros(M)
                        extra_awards = n_top10 + (w_29 >= 5.5).astype(int)
                        po_sal_vec = np.minimum(po_max, po_floor + extra_awards * 2_500_000.0)
                        po_p, po_s = _window_npv(idx_i, po_taus, [po_sal_vec] * len(po_taus), t_po_dec, t)
                        player_ex = active_eval & (~club_ex) & (po_s >= po_p)
                        leaves = active_eval & (~club_ex) & (~player_ex)

                        control_alive[idx_i] = control_alive[idx_i] & (~leaves)
                        # Lock 8-yr or 10-yr club paths
                        club_ex_8 = club_ex & (~is_10yr)
                        club_ex_10 = club_ex & is_10yr
                        if club_ex_8.any():
                            for tau_b in base_taus:
                                if tau_b == t:
                                    cur_sal = np.where(club_ex_8, club_sal_vec, cur_sal)
                                else:
                                    _set_path_lock(idx_i, tau_b, club_ex_8, club_sal_vec)
                            for tau_fa in ext_taus:
                                if tau_fa not in base_taus:
                                    _set_path_fa(idx_i, tau_fa, club_ex_8)
                        if club_ex_10.any():
                            for tau_b in ext_taus:
                                if tau_b == t:
                                    cur_sal = np.where(club_ex_10, club_sal_vec, cur_sal)
                                else:
                                    _set_path_lock(idx_i, tau_b, club_ex_10, club_sal_vec)
                        # Lock 5-yr player option paths and force FA after 2034
                        if player_ex.any():
                            for tau_b in po_taus:
                                if tau_b == t:
                                    cur_sal = np.where(player_ex, po_sal_vec, cur_sal)
                                else:
                                    _set_path_lock(idx_i, tau_b, player_ex, po_sal_vec)
                            for tau_fa in ext_taus:
                                if tau_fa not in po_taus:
                                    _set_path_fa(idx_i, tau_fa, player_ex)
                        sal_t[idx_i] = cur_sal
                        continue

                    elif ctype == "vesting_option":
                        v_sal = float(cl.get("vest_sal", fixed_sal[idx_i, t]))
                        opp_th = float(cl.get("healthy_opp_thresh", 0.85))
                        min_w = float(cl.get("vest_min_war", 0.25 if role_codes[idx_i] == 2 else 0.50))
                        fb_type = str(cl.get("fallback_type", "club"))
                        fb_sal = float(cl.get("fallback_sal", v_sal))
                        bo = float(cl.get("buyout", 0.0))
                        vest_as_po = bool(cl.get("vest_as_player_option", False))

                        if t > 0:
                            vested = active_eval & (opp_mult[idx_i, :, t - 1] >= opp_th) & (eff_war[idx_i, :, t - 1] >= min_w)
                        else:
                            vested = np.zeros(M, dtype=bool)
                        unvested = active_eval & (~vested)

                        if vest_as_po:
                            # Vests as a Player Option (e.g. Cal Raleigh 2031)
                            v_stays = vested & (exp_prod_t[idx_i] <= v_sal)
                            v_leaves = vested & (~v_stays)
                        else:
                            # Vests automatically as Signed year
                            v_stays = vested
                            v_leaves = np.zeros(M, dtype=bool)

                        if fb_type == "club":
                            fb_stays = unvested & ((exp_prod_t[idx_i] - fb_sal) >= -bo)
                            fb_decl = control_alive[idx_i] & unvested & (~fb_stays)
                            buyout_cost_t[idx_i, fb_decl] = bo
                        elif fb_type == "mutual":
                            fb_stays = unvested & (exp_prod_t[idx_i] >= fb_sal * 0.95) & (exp_prod_t[idx_i] <= fb_sal * 1.15)
                            fb_decl = control_alive[idx_i] & unvested & (~fb_stays)
                            buyout_cost_t[idx_i, fb_decl] = bo
                        else:
                            # buyout_only
                            fb_stays = np.zeros(M, dtype=bool)
                            fb_decl = control_alive[idx_i] & unvested
                            buyout_cost_t[idx_i, fb_decl] = bo

                        stays_all = (~active_eval) | v_stays | fb_stays
                        control_alive[idx_i] = control_alive[idx_i] & stays_all
                        cur_sal = np.where(v_stays, v_sal, np.where(fb_stays, fb_sal, cur_sal))
                        sal_t[idx_i] = cur_sal
                        continue

                    elif ctype == "opt_out_bonus":
                        bonus = float(cl.get("bonus", 0.0))
                        win_taus = []
                        win_sals = []
                        for tau in range(t, T):
                            c_tau = st_codes[idx_i, tau]
                            if c_tau in (_ST_FA, _ST_TEAM_OPT, _ST_MUTUAL_OPT):
                                break
                            win_taus.append(tau)
                            win_sals.append(float(fixed_sal[idx_i, tau]))
                        rem_p, rem_s = _window_npv(idx_i, win_taus, win_sals, info_prev, t)
                        opts_out = active_eval & ((rem_p + bonus) > rem_s)
                        pays_bonus = control_alive[idx_i] & opts_out
                        buyout_cost_t[idx_i, pays_bonus] = bonus
                        control_alive[idx_i] = control_alive[idx_i] & (~opts_out)
                        sal_t[idx_i] = cur_sal
                        continue

                    elif ctype == "conditional_injury_option":
                        c_sal = float(cl.get("club_sal", fixed_sal[idx_i, t]))
                        win_taus = [yr_to_t[int(y)] for y in cl.get("injury_window_years", []) if int(y) in yr_to_t and yr_to_t[int(y)] < t]
                        inj_war_th = float(cl.get("injury_war_thresh", 0.15))
                        if win_taus:
                            had_injury = active_eval & (eff_war[idx_i, :, win_taus].min(axis=0) <= inj_war_th)
                        else:
                            had_injury = np.zeros(M, dtype=bool)
                        club_ex = had_injury & (exp_prod_t[idx_i] >= c_sal)
                        control_alive[idx_i] = control_alive[idx_i] & ((~active_eval) | club_ex)
                        cur_sal = np.where(club_ex, c_sal, cur_sal)
                        sal_t[idx_i] = cur_sal
                        continue

                if not m_opt[idx_i]:
                    continue

                code_i = st_t[idx_i]
                opt_sal = fixed_sal[idx_i, t]
                exp_bo = fixed_buyout[idx_i, t]
                if code_i == _ST_TEAM_OPT:
                    buyout = float(exp_bo) if np.isfinite(exp_bo) else (opt_sal * mc_cfg.OPTION_BUYOUT_FRACTION)
                    exercise = (exp_prod_t[idx_i] - opt_sal) >= -buyout
                    declined_now = control_alive[idx_i] & active_eval & (~exercise)
                    buyout_cost_t[idx_i, declined_now] = buyout
                    control_alive[idx_i] = control_alive[idx_i] & ((~active_eval) | exercise)
                    sal_t[idx_i] = np.where(active_eval, opt_sal, path_sal_override.get((idx_i, t), opt_sal))
                elif code_i == _ST_PLAYER_OPT:
                    rem_prod_npv = np.zeros(M, dtype=float)
                    rem_sal_npv = np.zeros(M, dtype=float)
                    for tau in range(t, T):
                        c_tau = st_codes[idx_i, tau]
                        if c_tau in (_ST_FA, _ST_TEAM_OPT, _ST_MUTUAL_OPT):
                            break
                        if t == 0:
                            e_war_tau = np.full(M, max(0.0, float(ref_war[idx_i, tau])), dtype=float)
                        else:
                            steps_ahead = tau - t + 1
                            rho_pow = rho ** steps_ahead
                            cond_var_tau = max(1e-8, s_var[idx_i, tau] - (rho_pow * rho_pow) * s_var[idx_i, t - 1])
                            e_war_tau = _truncated_normal_pos_mean(
                                m_loc[idx_i, tau] + rho_pow * z_prev[idx_i],
                                math.sqrt(cond_var_tau),
                            )
                        e_prod_tau = _hedonic_prod_val(
                            eff_war=np.asarray(e_war_tau, dtype=float),
                            ref_war=float(ref_war[idx_i, tau]),
                            role_code=int(role_codes[idx_i]),
                            econ_delta=float(econ_delta[idx_i, tau]),
                            fip_gap_0=float(fip_gap_0[idx_i, tau]),
                            w_slot_full=float(w_slot_full[idx_i, tau]),
                            s_min_full=float(s_min_vec[tau]),
                            inflation=float(inflation_vec[tau]),
                            mkt_cfg=mkt_cfg,
                            sf=1.0,
                            pit_share=float(pit_war_share[idx_i, tau]),
                            def_war=float(def_war_mat[idx_i, tau]),
                            is_catcher=bool(is_catcher_arr[idx_i]),
                        )
                        dfac_prod = (1.0 + mkt_cfg.DISCOUNT_RATE) ** -(tau - t)
                        dfac_sal = (1.0 + mkt_cfg.GUARANTEED_SALARY_DISCOUNT_RATE) ** -(tau - t)
                        rem_prod_npv += e_prod_tau * dfac_prod
                        rem_sal_npv += fixed_sal[idx_i, tau] * dfac_sal

                    player_stays = rem_sal_npv >= rem_prod_npv
                    control_alive[idx_i] = control_alive[idx_i] & ((~active_eval) | player_stays)
                    sal_t[idx_i] = np.where(active_eval, opt_sal, path_sal_override.get((idx_i, t), opt_sal))
                elif code_i == _ST_MUTUAL_OPT:
                    buyout = float(exp_bo) if np.isfinite(exp_bo) else (opt_sal * mc_cfg.OPTION_BUYOUT_FRACTION * 0.5)
                    both_agree = (exp_prod_t[idx_i] >= opt_sal * 0.95) & (exp_prod_t[idx_i] <= opt_sal * 1.15)
                    declined_now = control_alive[idx_i] & active_eval & (~both_agree)
                    buyout_cost_t[idx_i, declined_now] = buyout
                    control_alive[idx_i] = control_alive[idx_i] & ((~active_eval) | both_agree)
                    sal_t[idx_i] = np.where(active_eval, opt_sal, path_sal_override.get((idx_i, t), opt_sal))

        # Accrue risk-matched discounted realized year-t surplus for paths still under club control:
        # risky production & non-tenderable Pre-Arb/Arb salaries use `discount_mat` (13% + epistemic),
        # while guaranteed Signed / Player Option / Opt-Out salaries & buyouts use `sal_discount_mat` (5%).
        is_guar_t = (st_t == _ST_SIGNED) | (st_t == _ST_PLAYER_OPT)
        prod_disc_t = discount_mat[:, t][:, None]
        sal_disc_t = np.where(is_guar_t, sal_discount_mat[:, t], discount_mat[:, t])[:, None]

        p_min_full_t = prearb_min_vec[t] * (rem_frac_arr if t == 0 else 1.0)
        renewable_prearb = (st_t == _ST_PREARB) & (fixed_sal[:, t] <= p_min_full_t * 1.35)
        sub_hurdle_prearb = renewable_prearb & (ref_war[:, t] < w_slot_full[:, t])

        active_mlb_t = control_alive & (~optioned_t) & (st_t != _ST_FA)[:, None]
        pv_prod_t = prod_disc_t * prod_val[:, :, t]
        pv_sal_t = sal_disc_t * sal_t
        pv_net = pv_prod_t - pv_sal_t
        pv_net_clipped = np.where(
            sub_hurdle_prearb[:, None],
            np.maximum(0.0, pv_net),
            np.where(renewable_prearb[:, None], np.maximum(-0.25 * pv_sal_t, pv_net), pv_net),
        )
        floor_lift_t = pv_net_clipped - pv_net
        npv_surplus += np.where(active_mlb_t, pv_net_clipped, 0.0) - sal_discount_mat[:, t][:, None] * buyout_cost_t

        # Record exact per-year expected components (reconciles 100% with raw_mean)
        alive_prob[:, t] = active_mlb_t.mean(axis=1)
        e_nom_pre_haz[:, t] = np.where(active_mlb_t, prod_val_pre_hazard[:, :, t], 0.0).mean(axis=1)
        e_nom_prod[:, t] = np.where(active_mlb_t, prod_val[:, :, t], 0.0).mean(axis=1)
        e_pv_prod[:, t] = np.where(active_mlb_t, pv_prod_t, 0.0).mean(axis=1)
        e_pv_sal[:, t] = (
            np.where(active_mlb_t, pv_sal_t - floor_lift_t, 0.0)
            + sal_discount_mat[:, t][:, None] * buyout_cost_t
        ).mean(axis=1)

        arb_share_t = np.zeros(N, dtype=float)
        for _ac, _ash in _CODE_TO_ARB_SHARE.items():
            arb_share_t[st_t == _ac] = _ash

        if t == 0:
            rf_col = rem_frac_arr[:, None]
            prev_prod_val = np.where(rf_col > 0.25, prod_val[:, :, 0] / np.maximum(rf_col, 0.25), full_prod_0)
            prev_arb_sal = np.where(
                control_alive,
                np.where(rf_col > 0.25, sal_t / np.maximum(rf_col, 0.25), full_sal_0[:, None]),
                0.0,
            )
            prev_arb_share = np.where(control_alive, arb_share_t[:, None], 0.0)
        else:
            prev_arb_sal = np.where(control_alive, sal_t, 0.0)
            prev_arb_share = np.where(control_alive, arb_share_t[:, None], 0.0)
            prev_prod_val = prod_val[:, :, t]

    # Offseason t=1 soft termination-pay option floor for non-guaranteed Arb players:
    # In MLB, Arb contracts are non-guaranteed until Opening Day (30-day termination pay ~20% sal_1).
    # For negative-mean Arb candidates, floor bust paths at -0.20 * sal_1 so positive upside
    # distribution survives; only zero out all 1,000 paths if expected value remains <= 0.
    if T > 1 and is_offseason_i.any():
        is_arb_t1 = np.isin(st_codes[:, 1], [_ST_ARB1, _ST_ARB2, _ST_ARB3, _ST_ARB4])
        nontender_cand = is_offseason_i & is_arb_t1 & (npv_surplus.mean(axis=1) < 0.0)
        if nontender_cand.any():
            term_floor = -0.20 * e_pv_sal[nontender_cand, 1][:, None]
            opt_npv = np.maximum(npv_surplus[nontender_cand], term_floor)
            still_neg = opt_npv.mean(axis=1) <= 0.0
            idx_cand = np.where(nontender_cand)[0]
            keep_idx = idx_cand[~still_neg]
            kill_idx = idx_cand[still_neg]
            if len(keep_idx) > 0:
                npv_surplus[keep_idx] = opt_npv[~still_neg]
            if len(kill_idx) > 0:
                npv_surplus[kill_idx] = 0.0
                alive_prob[kill_idx, 1:] = 0.0
                e_nom_pre_haz[kill_idx, 1:] = 0.0
                e_nom_prod[kill_idx, 1:] = 0.0
                e_pv_prod[kill_idx, 1:] = 0.0
                e_pv_sal[kill_idx, 1:] = 0.0

    # ── 3. Certainty-Equivalent Risk Aversion + Cup-of-Coffee Debut Smoothing ─
    raw_mean = npv_surplus.mean(axis=1)
    downside = np.maximum(raw_mean[:, None] - npv_surplus, 0.0)
    downside_semidev = np.sqrt(np.mean(downside * downside, axis=1))
    risk_lambda = float(mc_cfg.BASE_RISK_AVERSION) + float(mc_cfg.EPISTEMIC_RISK_AVERSION) * unproven_w
    tv_mean_pre_blend = raw_mean - risk_lambda * downside_semidev
    # Preserve exact 0.0 floor on sub-hurdle renewable players whose simulated surplus is >= 0
    all_nonneg = (npv_surplus >= -1.0).all(axis=1)
    tv_mean_pre_blend = np.where(all_nonneg, np.maximum(0.0, tv_mean_pre_blend), tv_mean_pre_blend)
    tv_mean = tv_mean_pre_blend.copy()

    # Allocate player-level downside risk penalty across simulated control years in
    # proportion to each year's PV production (fallback: alive_prob) so per-year
    # effective production & salary values reconcile 100% with trade_value.
    risk_pen = tv_mean_pre_blend - raw_mean  # (N,)
    prod_weights = np.maximum(e_pv_prod, 0.0)
    pw_sum = prod_weights.sum(axis=1, keepdims=True)
    alive_weights = np.where(pw_sum > 1.0, prod_weights, alive_prob)
    aw_sum = np.maximum(alive_weights.sum(axis=1, keepdims=True), 1e-9)
    risk_adj = np.where(np.abs(risk_pen[:, None]) > 1e-6, risk_pen[:, None] * (alive_weights / aw_sum), 0.0)

    eff_prod = e_pv_prod + risk_adj
    eff_sal = e_pv_sal
    eff_surp = eff_prod - eff_sal
    # Export unconditional full-season nominal expected value in `proj_nom_prod` so every
    # projected row reflects true on-field production dollars (not shrunk by option-decline
    # probability), while `variance_opt_adj = e_nom_prod - proj_nom_prod` captures option/survival
    # probability and preserves exact additive reconciliation:
    #   proj_nom_prod + variance_opt_adj + discount_adj + risk_adj == eff_prod.
    proj_nom_prod = prod_val.mean(axis=1)
    durability_adj = np.zeros_like(e_nom_prod)
    variance_opt_adj = e_nom_prod - proj_nom_prod
    discount_adj = e_pv_prod - e_nom_prod

    tv_p10 = np.percentile(npv_surplus, 10, axis=1)
    tv_p50 = np.percentile(npv_surplus, 50, axis=1)
    tv_p90 = np.percentile(npv_surplus, 90, axis=1)

    for i, pid in enumerate(player_ids):
        role = player_roles[i]
        c_vol = float(career_vols[i])
        cup_thresh = mc_cfg.ROOKIE_PROSPECT_BLEND_VOLUME[role]
        pb = resolved_prospect_blends.get(int(pid)) or {}
        has_pinfo = bool(pb.get("has_pinfo", False))
        has_ranked_pros = bool(pb.get("has_ranked_pros", False))
        is_active_cup = bool(pb.get("is_active_cup", False))
        proj_2yr_war = float(np.sum(np.maximum(mu_war[i, 1:min(3, T)], 0.0))) if T > 1 else float(max(0.0, mu_war[i, 0]))
        unranked_2yr_thresh = 1.5 if role == "RP" else 2.5
        max_blend_age = 27.5 if (c_vol < (130.0 if role == "Batter" else 50.0)) else 25.5

        if c_vol < cup_thresh and base_age_arr[i] <= max_blend_age and (proj_2yr_war >= 0.60 or is_active_cup):
            eff_blend_vol = float(pb.get("eff_blend_vol", c_vol))
            eff_fv = pb.get("eff_fv")
            eff_top100 = pb.get("eff_top100")
            org_rank = pb.get("org_rank")
            pinfo_pos = str(pb.get("pinfo_pos") or role)

            w_mlb = float(np.clip(eff_blend_vol / max(cup_thresh, 1.0), 0.0, 1.0))
            if has_ranked_pros and w_mlb < 1.0:
                pval = compute_single_prospect_valuation(
                    fv=eff_fv,
                    top_100=eff_top100,
                    org_rank=org_rank if eff_top100 is not None else None,
                    position=pinfo_pos,
                    delta_eta_years=0.0,  # Already reached MLB
                    valuation_year=current_year,
                )
                if has_signed_extension[i]:
                    pv_sal_signed = float(eff_sal[i].sum())
                    active_mask = (st_codes[i] != _ST_FA) & (
                        (years_grid > current_year) | (rem_frac_arr[i] > 1e-6)
                    )
                    n_active = int(np.sum(active_mask))
                    disc_net = (1.0 + float(mkt_cfg.INFLATION_RATE)) / (1.0 + float(mkt_cfg.DISCOUNT_RATE))
                    disc_6 = float(sum(disc_net ** k for k in range(6)))
                    disc_n = float(sum(disc_net ** k for k in range(max(n_active, 1))))
                    yr_scale = float(np.clip(disc_n / max(disc_6, 1e-6), 0.75, 1.30))
                    pros_tv_eff = yr_scale * (float(pval["trade_value"]) / 0.78) - pv_sal_signed
                    pros_p10_eff = yr_scale * (float(pval["trade_value_p10"]) / 0.78) - pv_sal_signed
                    pros_p50_eff = yr_scale * (float(pval["trade_value_p50"]) / 0.78) - pv_sal_signed
                    pros_p90_eff = yr_scale * (float(pval["trade_value_p90"]) / 0.78) - pv_sal_signed
                    # Guard signed extensions so leveraged prospect-prior subtraction never drags
                    # an extended young player negative when Raw MC already prices their contract.
                    ext_floor = min(0.0, float(tv_mean[i]))
                    if pros_tv_eff < ext_floor:
                        pros_tv_eff = ext_floor
                else:
                    pros_tv_eff = float(pval["trade_value"])
                    pros_p10_eff = float(pval["trade_value_p10"])
                    pros_p50_eff = float(pval["trade_value_p50"])
                    pros_p90_eff = float(pval["trade_value_p90"])
                tv_mean[i] = w_mlb * tv_mean[i] + (1.0 - w_mlb) * pros_tv_eff
                tv_p10[i] = w_mlb * tv_p10[i] + (1.0 - w_mlb) * pros_p10_eff
                tv_p50[i] = w_mlb * tv_p50[i] + (1.0 - w_mlb) * pros_p50_eff
                tv_p90[i] = w_mlb * tv_p90[i] + (1.0 - w_mlb) * pros_p90_eff
            elif (not has_pinfo) and (not has_signed_extension[i]) and (proj_2yr_war >= unranked_2yr_thresh):
                pval = compute_single_prospect_valuation(
                    fv=42.5,
                    top_100=None,
                    org_rank=None,
                    position=player_positions[i],
                    delta_eta_years=0.0,
                    valuation_year=current_year,
                )
                tv_mean[i] = w_mlb * tv_mean[i] + (1.0 - w_mlb) * pval["trade_value"]
                tv_p10[i] = w_mlb * tv_p10[i] + (1.0 - w_mlb) * pval["trade_value_p10"]
                tv_p50[i] = w_mlb * tv_p50[i] + (1.0 - w_mlb) * pval["trade_value_p50"]
                tv_p90[i] = w_mlb * tv_p90[i] + (1.0 - w_mlb) * pval["trade_value_p90"]

    prospect_adj = tv_mean - tv_mean_pre_blend

    war_p10_mat = np.full((N, T), np.nan, dtype=float)
    war_p90_mat = np.full((N, T), np.nan, dtype=float)
    proj_acc_mat = np.full((N, T), np.nan, dtype=float)
    war_tol_col = np.where(role_codes == 2, 0.5, 1.0)[:, None]  # (N, 1)
    exp_width_mult = (1.0 + 0.15 * unproven_w)[:, None]         # (N, 1)

    u_il_all, u_loss_all, eps_fl_all = _draw_per_player_disp_rng(player_ids, M, T, mc_cfg.SEED)
    il_prob_col = np.where(role_codes == 1, 0.42, np.where(role_codes == 2, 0.22, 0.28))[:, None]
    il_lo_col = np.where(role_codes == 1, 0.40, 0.35)[:, None]
    sig_floor_col = np.where(role_codes == 1, 0.90, np.where(role_codes == 2, 0.42, 0.85))[:, None]

    for t in range(T):
        if t == 0 and (rem_frac_arr <= 1e-6).all():
            continue
        h_scale = math.sqrt(1.0 + 0.08 * max(0, t - 1))
        z_c = z[:, :, t] - z[:, :, t].mean(axis=1, keepdims=True)
        u_il = u_il_all[:, :, t]
        loss_frac = il_lo_col + (1.0 - il_lo_col) * u_loss_all[:, :, t]
        pt_mult = np.where(u_il < il_prob_col, 1.0 - loss_frac, 1.0)
        mu_t = mu_war[:, t][:, None]
        mu_eff = np.where(mu_t > 0.0, mu_t * pt_mult, mu_t)
        eps_fl = eps_fl_all[:, :, t]
        w_disp_t = np.clip(
            mu_eff + z_c * h_scale * exp_width_mult + sig_floor_col * eps_fl,
            -2.5,
            13.0,
        )
        war_p10_mat[:, t] = np.percentile(w_disp_t, 10, axis=1)
        war_p90_mat[:, t] = np.percentile(w_disp_t, 90, axis=1)
        proj_acc_mat[:, t] = (np.abs(w_disp_t - mu_t) <= war_tol_col).mean(axis=1)

    # Unprojected international debutants (e.g. NPB/KBO signings with active 2027+ signed salary,
    # zero projected WAR/PA/IP, and zero MLB/MiLB historical volume): hold at $0.00M TV/surplus
    # while preserving alive_prob so real raw_salary_cost stays visible on their contract schedule.
    fut_sl = slice(1, T) if T > 1 else slice(0, T)
    has_signed_fut = (
        np.isin(st_codes[:, fut_sl], [_ST_SIGNED, _ST_TEAM_OPT, _ST_PLAYER_OPT, _ST_MUTUAL_OPT]).any(axis=1)
        & (fixed_sal[:, fut_sl] > 0.0).any(axis=1)
    )
    no_proj_fut = (
        (np.abs(mu_war[:, fut_sl]).sum(axis=1) == 0.0)
        & (raw_prod_arr[:, fut_sl].sum(axis=1) == 0.0)
    )
    no_hist_vol = (career_vols <= 0.0) & (eff_epistemic_vols <= 0.0)
    unproj_intl_mask = has_signed_fut & no_proj_fut & no_hist_vol
    if unproj_intl_mask.any():
        tv_mean[unproj_intl_mask] = 0.0
        tv_p10[unproj_intl_mask] = 0.0
        tv_p50[unproj_intl_mask] = 0.0
        tv_p90[unproj_intl_mask] = 0.0
        prospect_adj[unproj_intl_mask] = 0.0
        eff_prod[unproj_intl_mask, :] = 0.0
        eff_sal[unproj_intl_mask, :] = 0.0
        eff_surp[unproj_intl_mask, :] = 0.0
        proj_nom_prod[unproj_intl_mask, :] = 0.0
        durability_adj[unproj_intl_mask, :] = 0.0
        variance_opt_adj[unproj_intl_mask, :] = 0.0
        discount_adj[unproj_intl_mask, :] = 0.0
        risk_adj[unproj_intl_mask, :] = 0.0

    return {
        "tv_mean": tv_mean,
        "tv_p10": tv_p10,
        "tv_p50": tv_p50,
        "tv_p90": tv_p90,
        "prospect_adj": prospect_adj,
        "eff_prod": eff_prod,
        "eff_sal": eff_sal,
        "eff_surp": eff_surp,
        "proj_nom_prod": proj_nom_prod,
        "durability_adj": durability_adj,
        "variance_opt_adj": variance_opt_adj,
        "discount_adj": discount_adj,
        "risk_adj": risk_adj,
        "alive_prob": alive_prob,
        "war_p10_mat": war_p10_mat,
        "war_p90_mat": war_p90_mat,
        "proj_acc_mat": proj_acc_mat,
        "unprojected_international": unproj_intl_mask,
    }


def add_control_horizon_metrics(
    df: pd.DataFrame,
    current_year: Optional[int] = None,
    apply_ros_fraction: Optional[bool] = None,
) -> pd.DataFrame:
    """
    Compute unambiguous horizon summary metrics for every player (`control_war`,
    `control_production_value`, `control_salary_cost`, `projected_15yr_war`,
    `past_career_war`, etc.).
    """
    if current_year is None:
        current_year = CURRENT_YEAR
    if apply_ros_fraction is None:
        apply_ros_fraction = (current_year == CURRENT_YEAR)

    games_map: dict[str, int] = {}
    if apply_ros_fraction:
        try:
            from engine.valuation.pipelines.ros import fetch_team_games_played, _team_remaining_fraction
            games_map = fetch_team_games_played(current_year)
        except Exception:
            games_map = {}

    prod_col = "production_value" if "production_value" in df.columns else "Base_Value"
    sal_col = "salary_cost" if "salary_cost" in df.columns else "contract_value"
    surp_col = "annual_surplus" if "annual_surplus" in df.columns else "surplus_value"

    rows = []
    for pid, p in df.groupby("mlbam_id", sort=False):
        p = p.sort_values("Year")
        cur_rows = p[p["Year"] == current_year]
        team_val = str(cur_rows["Team"].iloc[0] if not cur_rows.empty else p["Team"].iloc[0] or "FA").strip()

        fa_year = p["probable_fa_year"].iloc[0] if "probable_fa_year" in p.columns else np.nan
        if pd.isna(fa_year) and "fa_year" in p.columns:
            fa_year = p["fa_year"].iloc[0]

        is_fa_player = (not team_val) or (team_val.upper() == "FA")
        if is_fa_player:
            control = p.iloc[0:0]
        else:
            control = p[(p["Year"] >= current_year) & (p["Year"] < fa_year)]
            # Only when a player has 0 remaining playable control (e.g. offseason
            # with a near-the-money Team Option right at `fa_year`) AND Monte Carlo
            # values that live Team Option positively (trade_value > $250K), include
            # contiguous Team Option year(s) starting at `fa_year` so the table
            # doesn't show "0y / 0.0 WAR / +$1.9M". Never jump over an Opt-Out or
            # Player Option (e.g. Bobby Witt Jr.'s 2031 Opt-Out before 2035 Team Options).
            cur_ref = cur_rows.iloc[0] if not cur_rows.empty else p.iloc[-1]
            max_fa = cur_ref["fa_year"] if "fa_year" in p.columns else np.nan
            tv_val = cur_ref["trade_value"] if "trade_value" in p.columns else np.nan
            status_col_name = "Status" if "Status" in p.columns else "Normalized_Status"

            rem_frac_now = 1.0
            if apply_ros_fraction and games_map:
                try:
                    from engine.valuation.pipelines.ros import _team_remaining_fraction
                    rem_frac_now = _team_remaining_fraction(team_val, games_map)
                except Exception:
                    rem_frac_now = 1.0
            has_zero_playable = (len(control) == 0) or (len(control) == 1 and rem_frac_now <= 1e-6)

            if (
                pd.notna(max_fa)
                and pd.notna(fa_year)
                and float(max_fa) > float(fa_year)
                and status_col_name in p.columns
            ):
                ext_fa = float(fa_year)
                while ext_fa < float(max_fa):
                    yr_row = p[p["Year"] == ext_fa]
                    if yr_row.empty or str(yr_row[status_col_name].iloc[0]) != "Team Option":
                        break
                    # Only include Team Option years that were actually valued in Monte Carlo
                    if "tv_discount_adj" in yr_row.columns and yr_row["tv_discount_adj"].isna().all():
                        break
                    ext_fa += 1.0
                if ext_fa > float(fa_year):
                    fa_year = ext_fa
                    control = p[(p["Year"] >= current_year) & (p["Year"] < fa_year)]

        future = p[p["Year"] >= current_year]
        past = p[p["Year"] < current_year]
        n = len(control)

        if n > 0 and apply_ros_fraction and games_map:
            try:
                from engine.valuation.pipelines.ros import _team_remaining_fraction
                frac = _team_remaining_fraction(team_val, games_map)
            except Exception:
                frac = 1.0
            n_fractional = max(0, n - 1) + frac
        else:
            n_fractional = float(n)

        ctrl_war = float(control["WAR"].fillna(0.0).sum())
        if n_fractional <= 1e-6:
            # Never pair 0 years of control / 0.0 WAR with non-zero buyout-only salary/surplus
            val_slice = control.iloc[0:0]
        elif (not is_fa_player) and ("tv_discount_adj" in p.columns):
            mc_active = future[future["tv_discount_adj"].notna()]
            val_slice = mc_active if not mc_active.empty else control.iloc[0:0]
        else:
            val_slice = control
        ctrl_prod = float(val_slice[prod_col].fillna(0.0).sum())
        ctrl_sal = float(val_slice[sal_col].fillna(0.0).sum())
        ctrl_surp = float(val_slice[surp_col].fillna(0.0).sum())
        fut_war = float(future["WAR"].fillna(0.0).clip(lower=0.0).sum())
        fut_prod = float(future[prod_col].fillna(0.0).sum())
        past_war = float(past["WAR"].fillna(0.0).sum())
        past_prod = float(past[prod_col].fillna(0.0).sum())

        rows.append({
            "mlbam_id": pid,
            "control_war": round(ctrl_war, 1),
            "avg_war": round(ctrl_war / n_fractional, 2) if n_fractional > 0 else 0.0,
            "control_production_value": round(ctrl_prod, 1),
            "control_salary_cost": round(ctrl_sal, 1),
            "avg_salary_cost": round(ctrl_sal / n_fractional, 2) if n_fractional > 0 else 0.0,
            "control_surplus": round(ctrl_surp, 1),
            "years_control": int(round(n_fractional)) if abs(n_fractional - round(n_fractional)) < 1e-6 else round(n_fractional, 1),
            "control_through": int(fa_year - 1) if (not is_fa_player and pd.notna(fa_year) and n_fractional > 1e-6) else None,
            "projected_15yr_war": round(fut_war, 1),
            "projected_15yr_value": round(fut_prod, 1),
            "career_war": round(past_war + ctrl_war, 1),
            "career_production_value": round(past_prod + fut_prod, 1),
            "past_career_war": round(past_war, 1),
            "past_career_value": round(past_prod, 1),
        })

    metrics_df = pd.DataFrame(rows)
    return df.merge(metrics_df, on="mlbam_id", how="left")


# Alias for transitional callers
add_trade_ranking_metrics = add_control_horizon_metrics
