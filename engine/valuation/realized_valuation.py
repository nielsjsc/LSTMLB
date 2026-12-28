"""
Shared Historical S-Curve Realized Production Valuation
=======================================================

Single source of truth for converting realized single-season MLB WAR into
nominal historical production dollars across both `past_trades` and
`historical_players`, aligned with `Config.Market.calculate_production_value()`
(`SCURVE_BAT`, `SCURVE_SP`, `SCURVE_RP`).

Key rules:
1. 2020 COVID schedule scaling (`sched_frac = 60 / 162`): scales 60-game WAR
   to 162-game pace before applying the nonlinear S-curve, then prorates back.
2. Mid-season acquisition scaling (`past_trades` only): when a player is traded
   mid-season, `sched_frac = clamp(post_frac, 0.20, 1.0)` (and capped at
   `60 / 162` in 2020) so deadline rentals aren't penalized by full-season
   convex S-curve compression, while injured/benched full-year players are
   never scaled up (`sched_frac = 1.0`).
3. Clean role guards:
   - Position players pitching mop-up innings (`PA >= 50` and `IP < 15`) are
     strictly classified as `Batter`.
   - Pitchers split into `SP` (`GS >= 5` or `GS / G >= 0.40`) vs `RP`.
   - Two-way players (`PA >= 50` and `IP >= 15`, e.g., Shohei Ohtani) value
     batting WAR on `SCURVE_BAT` and pitching WAR on `SCURVE_SP` separately
     and sum them.
4. Historical year bounds: pre-1976 pre-free-agency seasons clamp the inflation
   deflator cleanly at 1976 (no NaNs, infinities, or zero-collapse).
"""

from __future__ import annotations

import math
from functools import lru_cache
from pathlib import Path
from typing import Dict, Optional, Tuple

import pandas as pd

from engine.valuation.config import Config

COVID_2020_FRAC = 60.0 / 162.0
MIN_MIDSEASON_SCHED_FRAC = 0.20
MIN_INFLATION_YEAR = 1976


def _safe_float(val, default: float = 0.0) -> float:
    if val is None:
        return default
    try:
        f = float(val)
        return default if (math.isnan(f) or math.isinf(f)) else f
    except (TypeError, ValueError):
        return default


def classify_pitcher_role(gs: Optional[float], g: Optional[float]) -> str:
    """Classify a pitcher season as 'SP' or 'RP'."""
    gs_v = _safe_float(gs, 0.0)
    g_v = _safe_float(g, 0.0)
    if gs_v >= 5.0 or (g_v > 0.0 and (gs_v / g_v) >= 0.40):
        return "SP"
    return "RP"


def calculate_realized_production_value(
    war: float,
    year: int,
    role: str = "Batter",
    sched_frac: float = 1.0,
    ip: Optional[float] = None,
    fip: Optional[float] = None,
) -> int:
    """Convert single-season realized WAR into historical nominal production dollars.

    Uses `Config.Market.calculate_production_value(war / eff_frac, eff_year, role) * eff_frac`,
    floored at 0 for non-positive WAR.
    """
    w = _safe_float(war, 0.0)
    if w <= 0.0:
        return 0

    yr = int(year) if year else int(Config.Market.BASE_YEAR)
    eff_year = max(yr, MIN_INFLATION_YEAR)

    # Effective schedule fraction:
    # - 2020 COVID 60-game season uses 60/162 (~0.3704), or smaller if mid-season trade
    # - Mid-season acquisition years clamp to [0.20, 1.0]
    frac = _safe_float(sched_frac, 1.0)
    if frac <= 0.0 or frac > 1.0:
        frac = 1.0
    else:
        frac = max(MIN_MIDSEASON_SCHED_FRAC, min(1.0, frac))

    if yr == 2020:
        eff_frac = min(frac, COVID_2020_FRAC)
    else:
        eff_frac = frac

    norm_role = str(role or "Batter").strip()
    if norm_role.upper() in ("SP", "RP"):
        norm_role = norm_role.upper()
    else:
        norm_role = "Batter"

    w_pace = w / eff_frac
    ip_pace: Optional[float] = None
    fip_val: Optional[float] = None
    if norm_role in ("SP", "RP"):
        ip_raw = _safe_float(ip, 0.0)
        if ip_raw > 0.0:
            ip_pace = ip_raw / eff_frac
        else:
            ip_pace = 60.0 if norm_role == "RP" else 150.0
        fip_raw = _safe_float(fip, -1.0)
        if 0.5 <= fip_raw <= 12.0:
            fip_val = fip_raw

    val_full = Config.Market.calculate_production_value(
        war=w_pace,
        year=eff_year,
        player_role=norm_role,
        fip=fip_val,
        ip=ip_pace,
    )
    val = float(val_full) * eff_frac
    if math.isnan(val) or math.isinf(val) or val <= 0.0:
        return 0
    return int(round(val))


@lru_cache(maxsize=1)
def load_historical_role_lookup() -> Dict[Tuple[int, int], dict]:
    """Build `(mlbam_id, season) -> role/stats` lookup from historical + current CSVs.

    Returns dict mapping `(mlbam_id, season)` to:
      - `mode`: 'Batter' | 'SP' | 'RP' | 'TwoWay'
      - `pit_role`: 'SP' | 'RP' (when pitching)
      - `ip`: float
      - `fip`: float | None
      - `bat_war`: float (for TwoWay)
      - `pit_war`: float (for TwoWay)
    """
    root = Path(__file__).resolve().parents[2]
    bat_files = [
        root / "data" / "historic_mlb" / "mlb_batting_with_statcast.csv",
        root / "data" / "current_season" / f"mlb_batting_data_{Config.Pipeline.CURRENT_YEAR}_{Config.Pipeline.CURRENT_YEAR}.csv",
    ]
    pit_files = [
        root / "data" / "historic_mlb" / "mlb_pitching_with_statcast.csv",
        root / "data" / "current_season" / f"mlb_pitching_data_{Config.Pipeline.CURRENT_YEAR}_{Config.Pipeline.CURRENT_YEAR}.csv",
    ]

    bat_map: Dict[Tuple[int, int], Tuple[float, float]] = {}  # (pa, war)
    for bf in bat_files:
        if not bf.exists():
            continue
        try:
            df = pd.read_csv(bf, low_memory=False, usecols=lambda c: c in {"mlbam_id", "Season", "PA", "WAR"})
            df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce")
            df["Season"] = pd.to_numeric(df["Season"], errors="coerce")
            df = df.dropna(subset=["mlbam_id", "Season"])
            for _, r in df.iterrows():
                key = (int(r["mlbam_id"]), int(r["Season"]))
                pa = _safe_float(r.get("PA"), 0.0)
                war = _safe_float(r.get("WAR"), 0.0)
                prev_pa, _ = bat_map.get(key, (-1.0, 0.0))
                if pa >= prev_pa:
                    bat_map[key] = (pa, war)
        except Exception:
            continue

    pit_map: Dict[Tuple[int, int], Tuple[float, float, float, Optional[float], float]] = {}  # (ip, gs, g, fip, war)
    for pf in pit_files:
        if not pf.exists():
            continue
        try:
            df = pd.read_csv(pf, low_memory=False, usecols=lambda c: c in {"mlbam_id", "Season", "IP", "GS", "G", "FIP", "WAR"})
            df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce")
            df["Season"] = pd.to_numeric(df["Season"], errors="coerce")
            df = df.dropna(subset=["mlbam_id", "Season"])
            for _, r in df.iterrows():
                key = (int(r["mlbam_id"]), int(r["Season"]))
                ip = _safe_float(r.get("IP"), 0.0)
                gs = _safe_float(r.get("GS"), 0.0)
                g = _safe_float(r.get("G"), 0.0)
                fip_raw = r.get("FIP")
                fip = _safe_float(fip_raw, -1.0)
                fip_opt = fip if 0.5 <= fip <= 12.0 else None
                war = _safe_float(r.get("WAR"), 0.0)
                prev = pit_map.get(key)
                if prev is None or ip >= prev[0]:
                    pit_map[key] = (ip, gs, g, fip_opt, war)
        except Exception:
            continue

    lookup: Dict[Tuple[int, int], dict] = {}
    all_keys = set(bat_map.keys()) | set(pit_map.keys())
    for key in all_keys:
        b = bat_map.get(key)
        p = pit_map.get(key)
        pa = b[0] if b else 0.0
        b_war = b[1] if b else 0.0
        ip = p[0] if p else 0.0
        gs = p[1] if p else 0.0
        g = p[2] if p else 0.0
        fip = p[3] if p else None
        p_war = p[4] if p else 0.0

        # Position player throwing mop-up innings (PA >= 50 and IP < 15) stays Batter
        if pa >= 50.0 and ip < 15.0:
            lookup[key] = {"mode": "Batter"}
        elif pa >= 50.0 and ip >= 15.0:
            lookup[key] = {
                "mode": "TwoWay",
                "pit_role": classify_pitcher_role(gs, g),
                "ip": ip,
                "fip": fip,
                "bat_war": b_war,
                "pit_war": p_war,
            }
        elif p is not None and ip > 0.0:
            lookup[key] = {
                "mode": classify_pitcher_role(gs, g),
                "pit_role": classify_pitcher_role(gs, g),
                "ip": ip,
                "fip": fip,
            }
        else:
            lookup[key] = {"mode": "Batter"}

    return lookup


def calculate_trade_season_value(
    mlbam_id: Optional[int],
    year: int,
    war: float,
    sched_frac: float = 1.0,
    role_lookup: Optional[Dict[Tuple[int, int], dict]] = None,
) -> int:
    """Compute realized production dollars for a player-season in `past_trades`.

    Uses `role_lookup` to apply the exact Batter / SP / RP / TwoWay S-curve.
    """
    w = _safe_float(war, 0.0)
    if w <= 0.0:
        return 0
    if role_lookup is None:
        role_lookup = load_historical_role_lookup()

    info = role_lookup.get((int(mlbam_id), int(year))) if mlbam_id else None
    if not info or info.get("mode") == "Batter":
        return calculate_realized_production_value(war=w, year=year, role="Batter", sched_frac=sched_frac)

    mode = info["mode"]
    if mode == "TwoWay":
        # Split combined trade WAR proportionally to actual batting vs pitching WAR
        bw = max(0.0, _safe_float(info.get("bat_war"), 0.0))
        pw = max(0.0, _safe_float(info.get("pit_war"), 0.0))
        tot = bw + pw
        if tot > 0.0:
            b_share = w * (bw / tot)
            p_share = w * (pw / tot)
        else:
            b_share, p_share = w, 0.0
        v_bat = calculate_realized_production_value(war=b_share, year=year, role="Batter", sched_frac=sched_frac)
        v_pit = calculate_realized_production_value(
            war=p_share,
            year=year,
            role=info.get("pit_role", "SP"),
            sched_frac=sched_frac,
            ip=info.get("ip"),
            fip=info.get("fip"),
        )
        return v_bat + v_pit

    return calculate_realized_production_value(
        war=w,
        year=year,
        role=mode,
        sched_frac=sched_frac,
        ip=info.get("ip"),
        fip=info.get("fip"),
    )
