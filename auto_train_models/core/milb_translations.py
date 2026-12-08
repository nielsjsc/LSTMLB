"""
Empirical MiLB-to-MLB Pitching Translations (MLEs)
==================================================

Translates upper-minors (`AAA`, `AA`, `A+`) pitching stats from
`data/MiLB/MiLB_Pitchers.csv` (MLB Stats API) onto the MLB scale using
empirical weighted linear regressions calibrated on 2021–2025 MiLB -> MLB
transitions (n = 572 pitcher-seasons):

  - AAA -> MLB (n=380): K% = 0.1208 + 0.354 * K%_milb, BB% = 0.0634 + 0.232 * BB%_milb, HR/9 = 0.9789 + 0.192 * HR9_milb
  - AA  -> MLB (n=149): K% = 0.0813 + 0.441 * K%_milb, BB% = 0.0485 + 0.470 * BB%_milb, HR/9 = 1.0253 + 0.318 * HR9_milb
  - A+  -> MLB (n=43):  K% = 0.0773 + 0.380 * K%_milb, BB% = 0.0565 + 0.414 * BB%_milb, HR/9 = 1.2631 + 0.264 * HR9_milb

Used by:
  1. `causal_kalman_projections.py` — informs the Kalman initial prior for
     low-sample MLB pitchers (< 200 career MLB IP) via reliability-weighted
     equivalent MLB IP (capped at 75 IP so MLB data always dominates once earned).
  2. `playing_time.py` — credits trailing-season upper-minors IP toward a young
     starter's healthy workload base (e.g., 93 AA IP + 35 MLB IP = 128 total IP).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Tuple

import numpy as np
import pandas as pd

_MILB_PITCHERS_PATH = Path(__file__).resolve().parents[2] / "data" / "MiLB" / "MiLB_Pitchers.csv"

# Empirical (intercept, slope) calibrated on 2021–2025 MiLB -> next-year MLB pairs
_PITCHING_MLE_PARAMS: Dict[str, Dict[str, Tuple[float, float]]] = {
    "AAA": {
        "K%": (0.1208, 0.354),
        "BB%": (0.0634, 0.232),
        "HR/9": (0.9789, 0.192),
    },
    "AA": {
        "K%": (0.0813, 0.441),
        "BB%": (0.0485, 0.470),
        "HR/9": (1.0253, 0.318),
    },
    "A+": {
        "K%": (0.0773, 0.380),
        "BB%": (0.0565, 0.414),
        "HR/9": (1.2631, 0.264),
    },
}

# Reliability weight (MiLB IP -> equivalent MLB IP) per level
_LEVEL_RELIABILITY: Dict[str, float] = {
    "AAA": 0.55,
    "AA": 0.42,
    "A+": 0.25,
}

_MAX_EQUIV_IP = 75.0

_raw_milb_cache: pd.DataFrame | None = None
_priors_cache: Dict[Tuple[int, int], Dict[int, Dict[str, Any]]] = {}


def _load_raw_milb_pitchers() -> pd.DataFrame:
    global _raw_milb_cache
    if _raw_milb_cache is not None:
        return _raw_milb_cache
    if not _MILB_PITCHERS_PATH.exists():
        _raw_milb_cache = pd.DataFrame()
        return _raw_milb_cache

    df = pd.read_csv(_MILB_PITCHERS_PATH, low_memory=False)
    df["fg_id"] = pd.to_numeric(df.get("PlayerID"), errors="coerce")
    df["Season"] = pd.to_numeric(df.get("Season"), errors="coerce")
    df["IP"] = pd.to_numeric(df.get("IP"), errors="coerce").fillna(0.0)
    for pct_col in ("K%", "BB%"):
        if pct_col in df.columns:
            vals = df[pct_col].astype(str).str.rstrip("%").apply(pd.to_numeric, errors="coerce")
            # Normalize to decimal (0.0–1.0)
            df[pct_col] = np.where(vals > 1.0, vals / 100.0, vals)
    if "HR/9" in df.columns:
        df["HR/9"] = pd.to_numeric(df["HR/9"], errors="coerce")

    df = df[
        df["fg_id"].notna()
        & df["Season"].notna()
        & (df["IP"] >= 5.0)
        & df["Level"].isin(list(_PITCHING_MLE_PARAMS.keys()))
    ].copy()
    df["fg_id"] = df["fg_id"].astype(int)
    df["Season"] = df["Season"].astype(int)
    _raw_milb_cache = df
    return _raw_milb_cache


def load_milb_pitcher_priors(
    cutoff_year: int,
    lookback_years: int = 2,
) -> Dict[int, Dict[str, Any]]:
    """
    Return `{fg_id: {"K%": float, "BB%": float, "HR/9": float, "equiv_ip": float,
    "recent_milb_ip": float}}` for pitchers with upper-minors innings in
    `[cutoff_year - lookback_years + 1, cutoff_year]`.
    """
    key = (int(cutoff_year), int(lookback_years))
    if key in _priors_cache:
        return _priors_cache[key]

    raw = _load_raw_milb_pitchers()
    if raw.empty:
        _priors_cache[key] = {}
        return {}

    lo_yr = int(cutoff_year) - int(lookback_years) + 1
    sub = raw[(raw["Season"] >= lo_yr) & (raw["Season"] <= int(cutoff_year))].copy()
    if sub.empty:
        _priors_cache[key] = {}
        return {}

    priors: Dict[int, Dict[str, Any]] = {}
    for fg_id, grp in sub.groupby("fg_id", sort=False):
        num = {"K%": 0.0, "BB%": 0.0, "HR/9": 0.0}
        den = {"K%": 0.0, "BB%": 0.0, "HR/9": 0.0}
        total_equiv_ip = 0.0
        cutoff_ip = 0.0

        for _, r in grp.iterrows():
            lvl = str(r["Level"])
            ip = float(r["IP"])
            yr = int(r["Season"])
            if yr == int(cutoff_year):
                cutoff_ip += ip

            rec_w = 1.0 if yr == int(cutoff_year) else 0.50
            eq_ip = ip * _LEVEL_RELIABILITY.get(lvl, 0.25) * rec_w
            total_equiv_ip += eq_ip

            params = _PITCHING_MLE_PARAMS[lvl]
            for stat in ("K%", "BB%", "HR/9"):
                val = r.get(stat)
                if pd.notna(val) and np.isfinite(float(val)):
                    ic, sl = params[stat]
                    trans = ic + sl * float(val)
                    # Clamp to sane MLB prior bounds
                    if stat == "K%":
                        trans = float(np.clip(trans, 0.12, 0.36))
                    elif stat == "BB%":
                        trans = float(np.clip(trans, 0.035, 0.15))
                    else:
                        trans = float(np.clip(trans, 0.65, 1.85))
                    num[stat] += trans * eq_ip
                    den[stat] += eq_ip

        if total_equiv_ip < 4.0:
            continue

        entry: Dict[str, Any] = {
            "equiv_ip": float(min(_MAX_EQUIV_IP, total_equiv_ip)),
            "recent_milb_ip": float(cutoff_ip),
        }
        for stat in ("K%", "BB%", "HR/9"):
            if den[stat] > 0:
                entry[stat] = num[stat] / den[stat]
        priors[int(fg_id)] = entry

    _priors_cache[key] = priors
    return priors
