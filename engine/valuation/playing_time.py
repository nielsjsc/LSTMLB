"""
Playing Time Estimator (Pitchers & Batters)
===========================================

Estimates realistic, individualized playing time for both pitchers (IP, GS, G)
and batters (PA, G) in the valuation pipeline:

1. **Pitchers**:
   - Rate-based IP ceiling (trailing weighted IP/GS or IP/G) with sample-size regression
   - Starts escalation cap (`max(career_max_GS, 12) + 8` in Year 1, `+4 GS/yr` ramp)
     and a `105 IP` minimum SP ceiling so unproven arms aren't handed 180+ IP
   - Cross-season major surgery recovery (TJS / InternalBrace / labrum) + chronic
     injury discount with workhorse durability credit

2. **Batters**:
   - Trailing 3-season weighted MLB PA (2020 prorated to 162-game pace), regressed
     toward `500 PA` for unproven batters and capped at `650 PA` (`560 PA` for catchers)
   - Empirical age-availability curve past age 30 (`-1.8%/yr`) + current-IL proration
   - Proportional scaling of full-season (per-650-PA) counting stats (`HR`, `2B`, `3B`, `RBI`, `R`)
"""

from __future__ import annotations

import logging
from datetime import date
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)

# ── Paths ────────────────────────────────────────────────────────────────────
_ROOT = Path(__file__).resolve().parent.parent.parent
_HIST_PITCHING_SC = _ROOT / "data" / "historic_mlb" / "mlb_pitching_with_statcast.csv"
_HIST_BATTING_SC = _ROOT / "data" / "historic_mlb" / "mlb_batting_with_statcast.csv"
_HIST_PITCHING = _HIST_PITCHING_SC if _HIST_PITCHING_SC.exists() else (_ROOT / "data" / "historic_mlb" / "mlb_pitching.csv")
_HIST_BATTING = _HIST_BATTING_SC if _HIST_BATTING_SC.exists() else (_ROOT / "data" / "historic_mlb" / "mlb_batting.csv")
_INJURY_CSV = _ROOT / "data" / "injury" / "fangraphs_injury_data.csv"

# ── Season length ────────────────────────────────────────────────────────────
FULL_SEASON_DAYS = 183
GAMES_162_SEASON = 162
SEASON_2020_GAMES = 60

# ── Pitcher IP ceiling parameters ────────────────────────────────────────────
MIN_SP_CEILING = 70.0
MAX_SP_CEILING = 195.0
MIN_RP_CEILING = 25.0
DEFAULT_RP_CEILING = 62.0
MAX_RP_CEILING = 90.0
MIN_IP_THRESHOLD = 10.0
MIN_GAMES_FOR_RATE = 3
TRAILING_YEARS = 3
TRAILING_WEIGHTS = [0.65, 0.25, 0.10]

FULL_SEASON_STARTS_SP = 32
FULL_SEASON_APPEARANCES_RP = 62
STARTS_ESCALATION = 8        # Year-1 max GS = max(career_max_GS, 12) + 8
STARTS_ANNUAL_RAMP = 4       # Additional GS ceiling unlocked per future projection year

DURABILITY_THRESHOLD_SP = 150
DURABILITY_THRESHOLD_RP = 50
DURABILITY_CREDIT_PER_SEASON = 0.30
MIN_DURABILITY_FACTOR = 0.15

LG_IP_PER_GS = 5.45
LG_IP_PER_G_RP = 1.05
RP_IP_PER_G_BASE = 1.45
RP_IP_PER_G_DECLINE = 0.015

# ── Batter PA parameters ─────────────────────────────────────────────────────
FULL_SEASON_PA = 685.0
CATCHER_MAX_PA = 505.0
MIN_BENCH_BATTER_PA = 75.0
MIN_PA_THRESHOLD = 5.0
BATTER_AGE_PIVOT = 31.0
BATTER_AGE_DECLINE_PER_YEAR = 0.018
BATTER_ELITE_AGE_DECLINE_PER_YEAR = 0.012

# Empirical veteran SP age-availability taper (past age 31)
SP_AGE_AVAIL_PIVOT = 31.0
SP_AGE_AVAIL_SLOPE = 0.015

# ── Injury risk parameters ───────────────────────────────────────────────────
BASE_INJURY_RATE_SP = 0.45
BASE_INJURY_RATE_RP = 0.30
RECURRENCE_ADD_1YR = 0.10
RECURRENCE_ADD_2YR = 0.15
INJURY_AGE_SLOPE = 0.008
INJURY_AGE_PIVOT = 28
MEAN_DAYS_LOST_IF_INJURED_SP = 24.0
MEAN_DAYS_LOST_IF_INJURED_RP = 18.0

MAJOR_SURGERY_RECOVERY: dict[str, int] = {
    "tommy john": 400,
    "ucl surgery": 400,
    "ucl reconstruction": 400,
    "ucl revision": 400,
    "ucl repair": 400,
    "internal brace": 400,
    "labrum surgery": 330,
    "labrum repair": 330,
    "labrum tear": 330,
    "rotator cuff": 330,
}

INJURY_DAYS_LOOKUP: dict[str, int] = {
    "tommy john": 400,
    "ucl surgery": 400,
    "ucl reconstruction": 400,
    "ucl revision": 400,
    "ucl repair": 400,
    "internal brace": 400,
    "labrum surgery": 330,
    "labrum repair": 330,
    "labrum tear": 330,
    "rotator cuff": 330,
    "shoulder surgery": 210,
    "elbow surgery": 210,
    "knee surgery": 120,
    "hip surgery": 120,
    "back surgery": 150,
    "strained lat": 65,
    "strained shoulder": 65,
    "strained forearm": 45,
    "strained oblique": 42,
    "strained hamstring": 28,
    "strained groin": 25,
    "strained lower back": 35,
    "strained calf": 35,
    "strained quad": 30,
    "shoulder impingement": 48,
    "shoulder inflammation": 45,
    "elbow inflammation": 42,
    "forearm inflammation": 36,
    "knee inflammation": 30,
    "elbow discomfort": 45,
    "shoulder discomfort": 35,
    "shoulder fatigue": 17,
    "sprained ankle": 35,
    "sprained elbow": 50,
    "sprained knee": 45,
    "concussion": 25,
    "fractured": 60,
    "broken": 60,
    "non-displaced": 45,
}
DEFAULT_INJURY_DAYS = 40


# ═══════════════════════════════════════════════════════════════════════════════
#  Caches & Helpers
# ═══════════════════════════════════════════════════════════════════════════════

_hist_pit_cache: Optional[pd.DataFrame] = None
_hist_pit_by_fg: Optional[dict[int, pd.DataFrame]] = None
_hist_bat_cache: Optional[pd.DataFrame] = None
_hist_bat_by_fg: Optional[dict[int, pd.DataFrame]] = None
_injury_all_cache: Optional[pd.DataFrame] = None
_pit_inj_by_fg: Optional[dict[int, pd.DataFrame]] = None
_bat_inj_by_fg: Optional[dict[int, pd.DataFrame]] = None


def _to_baseball_ip(ip: float) -> float:
    """Convert raw IP float to baseball notation (.1 = 1/3, .2 = 2/3)."""
    whole = int(ip)
    frac = ip - whole
    thirds = round(frac * 3)
    if thirds >= 3:
        return float(whole + 1)
    return whole + thirds * 0.1


def _estimate_days_from_injury(injury_text: str) -> int:
    if not isinstance(injury_text, str):
        return DEFAULT_INJURY_DAYS
    text = injury_text.lower().strip()
    for pattern, days in INJURY_DAYS_LOOKUP.items():
        if pattern in text:
            return days
    return DEFAULT_INJURY_DAYS


def _parse_date_flexible(d) -> Optional[date]:
    if pd.isna(d) or not isinstance(d, str):
        return None
    try:
        ts = pd.to_datetime(d, errors="coerce")
        return None if pd.isna(ts) else ts.date()
    except Exception:
        return None


def _load_historical_ip() -> pd.DataFrame:
    global _hist_pit_cache, _hist_pit_by_fg
    if _hist_pit_cache is not None:
        return _hist_pit_cache

    from .config import CURRENT_YEAR
    frames = []
    if _HIST_PITCHING.exists():
        frames.append(pd.read_csv(
            _HIST_PITCHING,
            low_memory=False,
            usecols=["mlbam_id", "Season", "Age", "IP", "GS", "G"],
        ))
    else:
        logger.warning("Historical pitching file not found: %s", _HIST_PITCHING)

    cur_pit_file = _ROOT / "data" / "current_season" / f"mlb_pitching_data_{CURRENT_YEAR}_{CURRENT_YEAR}.csv"
    if cur_pit_file.exists():
        cur_p = pd.read_csv(cur_pit_file, low_memory=False)
        req = [c for c in ("mlbam_id", "Season", "Age", "IP", "GS", "G") if c in cur_p.columns]
        if {"mlbam_id", "Season", "IP", "GS", "G"}.issubset(req):
            frames.append(cur_p[req])

    if not frames:
        _hist_pit_cache = pd.DataFrame()
        _hist_pit_by_fg = {}
        return _hist_pit_cache

    df = pd.concat(frames, ignore_index=True)
    df = df.rename(columns={"mlbam_id": "mlbam_id", "Season": "season"})
    df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce")
    df["season"] = pd.to_numeric(df["season"], errors="coerce")
    df["IP"] = pd.to_numeric(df["IP"], errors="coerce")
    df["GS"] = pd.to_numeric(df["GS"], errors="coerce").fillna(0)
    df["G"] = pd.to_numeric(df["G"], errors="coerce").fillna(1)
    df = df.dropna(subset=["mlbam_id", "season", "IP"]).copy()
    df["mlbam_id"] = df["mlbam_id"].astype(int)
    df["season"] = df["season"].astype(int)
    df = df.drop_duplicates(subset=["mlbam_id", "season"], keep="last")
    df["gs_rate"] = df["GS"] / df["G"].clip(lower=1)
    df = df.sort_values(["mlbam_id", "season"], ascending=[True, False])
    _hist_pit_cache = df
    _hist_pit_by_fg = {int(k): grp for k, grp in df.groupby("mlbam_id", sort=False)}
    return _hist_pit_cache


def _get_pitcher_hist(mlbam_id: int) -> Optional[pd.DataFrame]:
    if _hist_pit_by_fg is None:
        _load_historical_ip()
    return _hist_pit_by_fg.get(int(mlbam_id)) if _hist_pit_by_fg else None


def _load_historical_pa() -> pd.DataFrame:
    global _hist_bat_cache, _hist_bat_by_fg
    if _hist_bat_cache is not None:
        return _hist_bat_cache

    from .config import CURRENT_YEAR
    frames = []
    if _HIST_BATTING.exists():
        frames.append(pd.read_csv(
            _HIST_BATTING,
            low_memory=False,
            usecols=["mlbam_id", "Season", "Age", "PA", "G"],
        ))
    else:
        logger.warning("Historical batting file not found: %s", _HIST_BATTING)

    cur_bat_file = _ROOT / "data" / "current_season" / f"mlb_batting_data_{CURRENT_YEAR}_{CURRENT_YEAR}.csv"
    if cur_bat_file.exists():
        cur_b = pd.read_csv(cur_bat_file, low_memory=False)
        req = [c for c in ("mlbam_id", "Season", "Age", "PA", "G") if c in cur_b.columns]
        if {"mlbam_id", "Season", "PA", "G"}.issubset(req):
            frames.append(cur_b[req])

    if not frames:
        _hist_bat_cache = pd.DataFrame()
        _hist_bat_by_fg = {}
        return _hist_bat_cache

    df = pd.concat(frames, ignore_index=True)
    df = df.rename(columns={"mlbam_id": "mlbam_id", "Season": "season"})
    df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce")
    df["season"] = pd.to_numeric(df["season"], errors="coerce")
    df["PA"] = pd.to_numeric(df["PA"], errors="coerce")
    df["G"] = pd.to_numeric(df["G"], errors="coerce")
    df = df.dropna(subset=["mlbam_id", "season", "PA"]).copy()
    df["mlbam_id"] = df["mlbam_id"].astype(int)
    df["season"] = df["season"].astype(int)
    df = df.drop_duplicates(subset=["mlbam_id", "season"], keep="last")
    df = df.sort_values(["mlbam_id", "season"], ascending=[True, False])
    _hist_bat_cache = df
    _hist_bat_by_fg = {int(k): grp for k, grp in df.groupby("mlbam_id", sort=False)}
    return _hist_bat_cache


_season_pace_cache: Optional[dict[int, float]] = None


def _get_season_pace_mult(season: int) -> float:
    """Return `162 / season_games` (>1.0) for shortened or partial seasons (e.g. 2020, mid-season 2026)."""
    global _season_pace_cache
    if _season_pace_cache is None:
        _load_historical_pa()
        _season_pace_cache = {2020: 162.0 / 60.0}
        if _hist_bat_cache is not None and not _hist_bat_cache.empty:
            for yr, grp in _hist_bat_cache[_hist_bat_cache["season"] >= 2018].groupby("season"):
                q99_g = float(grp["G"].quantile(0.99)) if len(grp) >= 50 else 162.0
                if 20.0 <= q99_g < 148.0:
                    _season_pace_cache[int(yr)] = min(3.0, 162.0 / max(q99_g, 20.0))
    return _season_pace_cache.get(int(season), 1.0)


def _get_batter_hist(mlbam_id: int) -> Optional[pd.DataFrame]:
    if _hist_bat_by_fg is None:
        _load_historical_pa()
    return _hist_bat_by_fg.get(int(mlbam_id)) if _hist_bat_by_fg else None


def _load_all_injury_data() -> pd.DataFrame:
    global _injury_all_cache, _pit_inj_by_fg, _bat_inj_by_fg
    if _injury_all_cache is not None:
        return _injury_all_cache
    if not _INJURY_CSV.exists():
        _injury_all_cache = pd.DataFrame()
        _pit_inj_by_fg = {}
        _bat_inj_by_fg = {}
        return _injury_all_cache

    df = pd.read_csv(_INJURY_CSV, low_memory=False)
    df["mlbam_id"] = pd.to_numeric(df.get("mlbam_id"), errors="coerce")
    df["retro"] = pd.to_datetime(df.get("il_retro_date"), format="mixed", errors="coerce")
    df["ret"] = pd.to_datetime(df.get("return_date"), format="mixed", errors="coerce")
    df["days_out"] = (df["ret"] - df["retro"]).dt.days
    _injury_all_cache = df

    valid = df.dropna(subset=["mlbam_id"]).copy()
    valid["fg_id_int"] = valid["mlbam_id"].astype(int)
    if "position" in valid.columns:
        pit_sub = valid[valid["position"].isin(["SP", "RP", "SP/RP", "RP/SP"])]
        bat_sub = valid[~valid["position"].isin(["SP", "RP", "SP/RP", "RP/SP"])]
    else:
        pit_sub = pd.DataFrame()
        bat_sub = pd.DataFrame()
    _pit_inj_by_fg = {int(k): grp for k, grp in pit_sub.groupby("fg_id_int", sort=False)} if not pit_sub.empty else {}
    _bat_inj_by_fg = {int(k): grp for k, grp in bat_sub.groupby("fg_id_int", sort=False)} if not bat_sub.empty else {}
    return _injury_all_cache


def _load_pitcher_injury_data() -> pd.DataFrame:
    df = _load_all_injury_data()
    if df.empty or "position" not in df.columns:
        return pd.DataFrame()
    return df[df["position"].isin(["SP", "RP", "SP/RP", "RP/SP"])].copy()


# ═══════════════════════════════════════════════════════════════════════════════
#  Pitcher Ceiling, Injury Discount, & Playing Time
# ═══════════════════════════════════════════════════════════════════════════════

def _estimate_ip_ceiling(
    mlbam_id: int,
    age: float,
    role: str,
    projection_year: int,
    anchor_year: int,
    proj_fip: float = 4.14,
    proj_gmli: float = 1.0,
    fv: Optional[float] = None,
    include_anchor_season: bool = False,
) -> float:
    """
    Estimate a pitcher's healthy-season IP ceiling conditioned on historical
    usage, projected run-prevention skill (`proj_fip`), leverage (`proj_gmli`),
    and prospect pedigree (`fv`).
    """
    p_hist = _get_pitcher_hist(mlbam_id)
    yr_offset = max(0, int(projection_year) - int(anchor_year))
    max_hist_yr = int(anchor_year) if (include_anchor_season and int(projection_year) > int(anchor_year)) else int(anchor_year) - 1
    has_pedigree = fv is not None and float(fv) >= 45.0

    if p_hist is None or p_hist.empty:
        if role == "SP":
            base_starts = 18 if has_pedigree else 12
            proj_starts = min(FULL_SEASON_STARTS_SP, base_starts + STARTS_ANNUAL_RAMP * yr_offset)
            raw_ceil = LG_IP_PER_GS * proj_starts
            if not has_pedigree and proj_fip > 4.35:
                raw_ceil *= float(np.clip(1.0 - (proj_fip - 4.35) * 0.60, 0.55, 1.0))
            return float(np.clip(raw_ceil, MIN_SP_CEILING, MAX_SP_CEILING))
        if not has_pedigree and proj_fip > 4.20 and proj_gmli < 0.90:
            return 35.0
        return DEFAULT_RP_CEILING

    pitcher_all = p_hist[p_hist["season"] <= max_hist_yr]
    career_max_gs = 0
    career_ip = 0.0
    pit_debut_yr = int(max_hist_yr)
    if not pitcher_all.empty:
        prorated = pitcher_all.copy()
        pace_s = prorated["season"].map(_get_season_pace_mult)
        prorated["GS"] = (prorated["GS"] * pace_s).round()
        career_max_gs = int(min(34, prorated["GS"].max() or 0))
        career_ip = float(pitcher_all["IP"].sum())
        pos_ip_rows = pitcher_all[pitcher_all["IP"] > 0]
        if not pos_ip_rows.empty:
            pit_debut_yr = int(pos_ip_rows["season"].min())

    pitcher = pitcher_all[pitcher_all["IP"] >= MIN_IP_THRESHOLD]

    if role == "SP":
        career_mlb_gs = career_max_gs
        ramp_yrs = max(0, int(projection_year) - int(max_hist_yr) - 1)
        max_yr_milb_ip = 0.0
        try:
            from engine.projections.milb_translations import get_milb_upper_ip
            max_yr_milb_ip = float(get_milb_upper_ip(int(mlbam_id), max_hist_yr) or 0.0)
        except Exception:
            max_yr_milb_ip = 0.0

        # Unpedigreed fringe starters (FIP > 4.40, < 18 career MLB max GS) don't automatically ramp to 32 GS
        if not has_pedigree and career_mlb_gs < 18 and proj_fip > 4.40:
            ramp = 1 if proj_fip <= 4.60 else 0
            esc = 4 if proj_fip <= 4.60 else 2
            projected_starts = min(22, max(career_mlb_gs, 10) + esc + ramp * ramp_yrs)
        else:
            projected_starts = min(
                FULL_SEASON_STARTS_SP,
                max(career_mlb_gs, 12) + STARTS_ESCALATION + STARTS_ANNUAL_RAMP * ramp_yrs,
            )

        if pitcher.empty:
            ceiling = LG_IP_PER_GS * projected_starts
        else:
            recent = pitcher.head(TRAILING_YEARS)
            rates, weights = [], []
            w_idx = 0
            for _, row in recent.iterrows():
                gs = row["GS"]
                g = max(row["G"], 1)
                if gs < MIN_GAMES_FOR_RATE or gs / g < 0.5:
                    continue
                rates.append(row["IP"] / gs)
                weights.append(TRAILING_WEIGHTS[w_idx] if w_idx < len(TRAILING_WEIGHTS) else 0.10)
                w_idx += 1

            if not rates:
                ip_per_gs = LG_IP_PER_GS
            else:
                total_w = sum(weights)
                ip_per_gs = sum(r * (w / total_w) for r, w in zip(rates, weights))
                reg = 0.75 if len(rates) == 1 else (0.40 if len(rates) == 2 else 0.05)
                ip_per_gs = ip_per_gs * (1.0 - reg) + LG_IP_PER_GS * reg

            ceiling = ip_per_gs * projected_starts

        # Skill modulation for sub-replacement / #6-#7 depth starters (strictly on true MLB starts)
        if not has_pedigree and career_mlb_gs < 22 and proj_fip > 4.35:
            skill_mult = float(np.clip(1.0 - (proj_fip - 4.35) * 0.65, 0.50, 1.0))
            ceiling *= skill_mult

        # Smooth low-MLB-IP SP workload cap (career_ip < 150.0), mirroring batter rookie_cap:
        # prevents 12-74 IP rookie/depth SPs from jumping straight to 150-176 IP while leaving
        # established >= 150 IP starters 100% untouched.
        if career_ip < 150.0:
            fv_num = float(fv) if fv is not None else 40.0
            fv_scale = float(np.clip((fv_num - 40.0) / 20.0, 0.0, 1.0))
            fip_scale = float(np.clip((4.65 - proj_fip) / 0.95, 0.0, 1.0))
            yr_ramp = 18.0 if (has_pedigree or proj_fip <= 4.35) else 10.0
            sp_rookie_cap = (
                72.0
                + 28.0 * fip_scale
                + 22.0 * fv_scale
                + 0.36 * career_ip
                + yr_ramp * ramp_yrs
            )
            ceiling = min(ceiling, sp_rookie_cap)

        # Two-way pitcher workload cap (primary hitters with >= 200 PA in trailing 2 seasons
        # pitch on a managed / 6-man schedule rather than a full 32-GS starter workload).
        yrs_ahead = int(projection_year) - int(max_hist_yr)
        b_hist = _get_batter_hist(mlbam_id)
        if b_hist is not None and not b_hist.empty:
            rec_bat = b_hist[(b_hist["season"] <= max_hist_yr) & (b_hist["season"] >= max_hist_yr - 1)]
            if not rec_bat.empty and float(rec_bat["PA"].sum()) >= 200.0:
                tw_cap = 0.65 if yrs_ahead <= 1 else 0.72
                ceiling *= tw_cap

        # Healthy post-debut AAA-demoted SPs (< 25 MLB IP AND >= 50 MiLB IP in max_hist_yr):
        # apply a gentle depth-SP/swingman haircut (floored at 65 IP so we don't double-crush
        # low-GS arms after removing est_milb_gs), recovering smoothly in outer years.
        if not pitcher_all.empty and pit_debut_yr < max_hist_yr:
            max_yr_mlb_ip = float(pitcher_all.loc[pitcher_all["season"] == max_hist_yr, "IP"].sum())
            if max_yr_mlb_ip < 25.0 and max_yr_milb_ip >= 50.0:
                dem_mult = min(0.95, 0.78 + 0.08 * max(0, yr_offset - 1))
                ceiling = max(65.0, ceiling * dem_mult)

        return float(np.clip(ceiling, MIN_SP_CEILING, MAX_SP_CEILING))

    # Relief pitcher: modulate appearances by trailing MLB workload, leverage, & projected FIP
    trailing_rp_ip = 0.0
    recent_min_rp_ip = 0.0
    if not pitcher_all.empty:
        rec_rp = pitcher_all.head(2).copy()
        rec_rp["IP"] = rec_rp["IP"] * rec_rp["season"].map(_get_season_pace_mult)
        if len(rec_rp) >= 2:
            trailing_rp_ip = float(0.65 * rec_rp.iloc[0]["IP"] + 0.35 * rec_rp.iloc[1]["IP"])
            recent_min_rp_ip = float(rec_rp["IP"].min())
        else:
            trailing_rp_ip = float(rec_rp.iloc[0]["IP"])
            recent_min_rp_ip = trailing_rp_ip

    if pitcher.empty:
        base_apps = 56 if (has_pedigree or proj_fip <= 3.70 or proj_gmli >= 1.20) else 34
        return float(np.clip(LG_IP_PER_G_RP * base_apps, MIN_RP_CEILING, MAX_RP_CEILING))

    recent = pitcher.head(TRAILING_YEARS)
    rates, weights = [], []
    w_idx = 0
    for _, row in recent.iterrows():
        g, gs = row["G"], row["GS"]
        if g < MIN_GAMES_FOR_RATE or (g > 0 and gs / g >= 0.5):
            continue
        rates.append(row["IP"] / g)
        weights.append(TRAILING_WEIGHTS[w_idx] if w_idx < len(TRAILING_WEIGHTS) else 0.10)
        w_idx += 1

    if not rates:
        ip_per_g = LG_IP_PER_G_RP
    else:
        total_w = sum(weights)
        ip_per_g = sum(r * (w / total_w) for r, w in zip(rates, weights))
        reg = 0.50 if len(rates) == 1 else (0.25 if len(rates) == 2 else 0.05)
        ip_per_g = ip_per_g * (1.0 - reg) + LG_IP_PER_G_RP * reg

    if age > 28:
        ip_per_g *= max(0.70, 1.0 - RP_IP_PER_G_DECLINE * (age - 28))

    # Smooth continuous ramp between shuttle-arm (~34-46 G) and high-leverage/workhorse
    # (~62-74 G) appearances — eliminates binary cliffs at 28.0 IP / 3.55 FIP / 1.25 gmLI.
    trailing_rp_g = 0.0
    career_max_rp_ip = 0.0
    if not pitcher_all.empty:
        rec_g = pitcher_all.head(2).copy()
        rec_g["G"] = rec_g["G"] * rec_g["season"].map(_get_season_pace_mult)
        if len(rec_g) >= 2:
            trailing_rp_g = float(0.65 * rec_g.iloc[0]["G"] + 0.35 * rec_g.iloc[1]["G"])
        else:
            trailing_rp_g = float(rec_g.iloc[0]["G"])
        rp_only_hist = pitcher_all[pitcher_all["GS"] / np.maximum(pitcher_all["G"], 1) < 0.5]
        if not rp_only_hist.empty:
            career_max_rp_ip = float(rp_only_hist["IP"].max())

    if trailing_rp_g > FULL_SEASON_APPEARANCES_RP:
        leveraged_apps = float(np.clip(0.55 * trailing_rp_g + 0.45 * FULL_SEASON_APPEARANCES_RP, FULL_SEASON_APPEARANCES_RP, 74.0))
    else:
        leveraged_apps = float(FULL_SEASON_APPEARANCES_RP)

    skill_factor = float(np.clip(1.0 - max(0.0, proj_fip - 3.55) * 0.55, 0.45, 0.92))
    usage_factor = float(np.clip(trailing_rp_ip / 52.0, 0.40, 0.95))
    shuttle_apps = FULL_SEASON_APPEARANCES_RP * (0.50 * skill_factor + 0.50 * usage_factor)

    fip_w = float(np.clip((4.30 - proj_fip) / 0.80, 0.0, 1.0))
    ip_w = float(np.clip((trailing_rp_ip - 8.0) / 36.0, 0.25, 1.0))
    if has_pedigree or career_max_rp_ip >= 30.0:
        ip_w = max(ip_w, 0.90)
    gmli_w = float(np.clip((proj_gmli - 0.95) / 0.35, 0.0, 1.0))
    workhorse_w = float(np.clip((3.95 - proj_fip) / 0.45, 0.0, 1.0)) * float(np.clip((trailing_rp_ip - 25.0) / 25.0, 0.0, 1.0))
    role_w = float(np.clip(max(gmli_w, fip_w * ip_w, workhorse_w), 0.0, 1.0))
    target_apps = shuttle_apps + role_w * (leveraged_apps - shuttle_apps)

    ceiling = ip_per_g * target_apps
    return float(np.clip(ceiling, MIN_RP_CEILING, MAX_RP_CEILING))


def _is_major_surgery(injury_text: str) -> Optional[int]:
    if not isinstance(injury_text, str):
        return None
    text = injury_text.lower().strip()
    for pattern, days in MAJOR_SURGERY_RECOVERY.items():
        if pattern in text:
            return days
    return None


def _is_end_of_season_date(d: Optional[date], year: int) -> bool:
    if d is None:
        return False
    return d.year == year and d.month >= 9 and d.day >= 25


def _major_surgery_return_date(mlbam_id: float, projection_year: int, player_inj_df: Optional[pd.DataFrame]) -> Optional[date]:
    if player_inj_df is None or player_inj_df.empty:
        return None
    records = player_inj_df[
        player_inj_df["season"].between(projection_year - 2, projection_year)
    ].sort_values("season", ascending=True)

    for _, row in records.iterrows():
        recovery_days = _is_major_surgery(str(row.get("injury_surgery", "")))
        if recovery_days is None:
            continue

        injury_date_parsed = _parse_date_flexible(row.get("injury_date"))
        il_retro_parsed = _parse_date_flexible(row.get("il_retro_date"))
        if injury_date_parsed is not None and il_retro_parsed is not None:
            surgery_date = max(injury_date_parsed, il_retro_parsed)
        elif il_retro_parsed is not None:
            surgery_date = il_retro_parsed
        elif injury_date_parsed is not None:
            surgery_date = injury_date_parsed
        else:
            continue

        expected_return = surgery_date + pd.Timedelta(days=recovery_days)
        try:
            if hasattr(expected_return, "date"):
                expected_return = expected_return.date()
            if pd.isna(expected_return):
                continue
        except (TypeError, ValueError):
            continue

        actual_return = _parse_date_flexible(row.get("return_date"))
        season_of_injury = int(row["season"])
        if actual_return is not None and not _is_end_of_season_date(actual_return, season_of_injury):
            continue

        season_start = date(projection_year, 3, 27)
        if expected_return > season_start:
            return expected_return

    return None


def _current_il_days_remaining(
    mlbam_id: float,
    projection_year: int,
    today: Optional[date] = None,
    inj_df: Optional[pd.DataFrame] = None,
    player_inj_df: Optional[pd.DataFrame] = None,
) -> float:
    if today is None:
        today = date.today()
    if player_inj_df is None:
        if inj_df is not None and not inj_df.empty:
            player_inj_df = inj_df[inj_df["mlbam_id"] == mlbam_id]
        else:
            _load_all_injury_data()
            player_inj_df = _pit_inj_by_fg.get(int(mlbam_id)) if _pit_inj_by_fg else None

    surgery_return = _major_surgery_return_date(mlbam_id, projection_year, player_inj_df)
    if surgery_return is not None:
        season_start = date(projection_year, 3, 27)
        season_end = date(projection_year, 9, 30)
        if surgery_return > season_end:
            return float(FULL_SEASON_DAYS)
        ref = max(today, season_start)
        return float(max(0.0, (surgery_return - ref).days))

    if player_inj_df is None or player_inj_df.empty:
        return 0.0

    current = player_inj_df[player_inj_df["season"] == projection_year]
    if current.empty:
        return 0.0

    latest = current.iloc[-1]
    ret_date = _parse_date_flexible(latest.get("return_date"))
    if ret_date is not None and ret_date <= today:
        return 0.0

    update = str(latest.get("latest_update", "")).lower()
    if f"out for {projection_year}" in update:
        season_end = date(projection_year, 9, 30)
        return float(max(0.0, (season_end - today).days))

    if ret_date is not None and ret_date > today:
        return float((ret_date - today).days)

    etr = _parse_date_flexible(latest.get("eligible_to_return"))
    if etr is not None and etr > today:
        return float((etr - today).days)

    est_days = _estimate_days_from_injury(str(latest.get("injury_surgery", "")))
    il_start = _parse_date_flexible(latest.get("il_retro_date"))
    if il_start is not None:
        return float(max(0, est_days - (today - il_start).days))
    return float(est_days)


def _history_injury_discount(
    mlbam_id: float,
    age: float,
    role: str,
    projection_year: int,
    anchor_year: int,
    include_anchor_season: bool = False,
) -> float:
    _load_all_injury_data()
    p_inj = _pit_inj_by_fg.get(int(mlbam_id)) if _pit_inj_by_fg else None
    max_hist_yr = int(anchor_year) if (include_anchor_season and int(projection_year) > int(anchor_year)) else int(anchor_year) - 1
    base_rate = BASE_INJURY_RATE_SP if role == "SP" else BASE_INJURY_RATE_RP
    if age > INJURY_AGE_PIVOT:
        base_rate += INJURY_AGE_SLOPE * (age - INJURY_AGE_PIVOT)
    base_rate = min(base_rate, 0.75)

    if p_inj is not None and not p_inj.empty:
        prior = p_inj[p_inj["season"].isin([max_hist_yr, max_hist_yr - 1])]
        seasons_injured = prior["season"].nunique()
        if seasons_injured >= 2:
            base_rate += RECURRENCE_ADD_2YR
        elif seasons_injured == 1:
            base_rate += RECURRENCE_ADD_1YR
        base_rate = min(base_rate, 0.75)

    mean_days = MEAN_DAYS_LOST_IF_INJURED_SP if role == "SP" else MEAN_DAYS_LOST_IF_INJURED_RP
    expected_days_lost = base_rate * mean_days

    p_hist = _get_pitcher_hist(int(mlbam_id))
    if p_hist is not None and not p_hist.empty:
        threshold = DURABILITY_THRESHOLD_SP if role == "SP" else DURABILITY_THRESHOLD_RP
        recent_hist = p_hist[
            p_hist["season"].between(max_hist_yr - 2, max_hist_yr)
            & (p_hist["season"] != 2020)
        ]
        durable_count = int((recent_hist["IP"] >= threshold).sum())
        durability_factor = max(MIN_DURABILITY_FACTOR, 1.0 - durable_count * DURABILITY_CREDIT_PER_SEASON)
        expected_days_lost *= durability_factor

        most_recent = p_hist[
            (p_hist["season"] <= max_hist_yr)
            & (p_hist["season"] != 2020)
        ]
        if not most_recent.empty:
            ceiling = _estimate_ip_ceiling(
                int(mlbam_id), age, role, anchor_year, anchor_year,
                include_anchor_season=include_anchor_season,
            )
            if ceiling > 0:
                achievement = min(1.0, most_recent.iloc[0]["IP"] / ceiling)
                recent_health_mult = max(
                    0.30,
                    min(2.0, 2.0 - max(0.0, achievement - 0.30) / 0.70 * 1.70),
                )
                # Decay recent-season health penalty across distant future years
                yr_offset = max(0, projection_year - anchor_year)
                decay = 0.65 ** yr_offset
                blended_mult = 1.0 + (recent_health_mult - 1.0) * decay
                expected_days_lost *= blended_mult

    return float(expected_days_lost)


def _estimate_gs_rate(
    mlbam_id: int,
    role: str,
    anchor_year: int,
    projection_year: Optional[int] = None,
    include_anchor_season: bool = False,
) -> float:
    p_hist = _get_pitcher_hist(mlbam_id)
    if p_hist is None or p_hist.empty:
        return 1.0 if role == "SP" else 0.0

    proj_yr = int(projection_year) if projection_year is not None else int(anchor_year)
    max_hist_yr = int(anchor_year) if (include_anchor_season and proj_yr > int(anchor_year)) else int(anchor_year) - 1
    recent = p_hist[
        (p_hist["season"] <= max_hist_yr)
        & (p_hist["IP"] >= MIN_IP_THRESHOLD)
    ].head(2)

    if recent.empty:
        return 1.0 if role == "SP" else 0.0

    # Pure converted reliever: if most recent full RP season had >= 40 G and <= 1 GS,
    # treat as 0% starter rather than dragging starts from 2+ years ago.
    if role == "RP" and float(recent.iloc[0]["G"]) >= 40.0 and float(recent.iloc[0]["GS"]) <= 1.0:
        return 0.0

    gs_rate = (
        recent.iloc[0]["gs_rate"] * 0.65 + recent.iloc[1]["gs_rate"] * 0.35
        if len(recent) >= 2
        else recent.iloc[0]["gs_rate"]
    )
    archetype = 1.0 if role == "SP" else 0.0
    return float(np.clip(gs_rate * 0.80 + archetype * 0.20, 0.0, 1.0))


def _estimate_rp_ip_per_g(
    mlbam_id: int,
    age: float,
    anchor_year: int,
    projection_year: int,
    include_anchor_season: bool = False,
) -> float:
    """Estimate individualized RP innings per appearance (regressed toward LG_IP_PER_G_RP=1.05)."""
    p_hist = _get_pitcher_hist(mlbam_id)
    max_hist_yr = int(anchor_year) if (include_anchor_season and int(projection_year) > int(anchor_year)) else int(anchor_year) - 1
    if p_hist is None or p_hist.empty:
        ip_per_g = LG_IP_PER_G_RP
    else:
        recent = p_hist[
            (p_hist["season"] <= max_hist_yr)
            & (p_hist["IP"] >= MIN_IP_THRESHOLD)
        ].head(TRAILING_YEARS)
        rates, weights = [], []
        w_idx = 0
        for _, row in recent.iterrows():
            g, gs = float(row["G"]), float(row["GS"])
            if g < MIN_GAMES_FOR_RATE or (g > 0 and gs / g >= 0.5):
                continue
            rates.append(float(row["IP"]) / g)
            weights.append(TRAILING_WEIGHTS[w_idx] if w_idx < len(TRAILING_WEIGHTS) else 0.10)
            w_idx += 1
        if not rates:
            ip_per_g = LG_IP_PER_G_RP
        else:
            total_w = sum(weights)
            ip_per_g = sum(r * (w / total_w) for r, w in zip(rates, weights))
            reg = 0.45 if len(rates) == 1 else (0.25 if len(rates) == 2 else 0.05)
            ip_per_g = ip_per_g * (1.0 - reg) + LG_IP_PER_G_RP * reg
    if age > 28:
        ip_per_g *= max(0.82, 1.0 - 0.010 * (age - 28))
    return float(np.clip(ip_per_g, 0.85, 2.20))


def _ip_to_gs_g(
    ip: float,
    gs_rate: float,
    age: float,
    ip_per_g_rp: Optional[float] = None,
) -> tuple[int, int]:
    if ip <= 0:
        return 0, 0
    ip_rp = ip_per_g_rp if (ip_per_g_rp is not None and ip_per_g_rp > 0) else LG_IP_PER_G_RP
    gs_r = float(np.clip(gs_rate, 0.0, 1.0))
    if gs_r >= 0.75:
        # Primary starter: snap cleanly to pure starts (no phantom relief appearances)
        gs = min(round(ip / LG_IP_PER_GS), 33)
        g = gs
    elif gs_r >= 0.50:
        # True SP/RP hybrid: partition IP jointly instead of dumping leftover starter IP into ip_rp
        avg_ip_per_g = gs_r * LG_IP_PER_GS + (1.0 - gs_r) * ip_rp
        g = min(round(ip / max(avg_ip_per_g, 1.0)), 60)
        gs = min(round(g * gs_r), FULL_SEASON_STARTS_SP)
        relief_g = min(max(0, g - gs), 12)
        if g - gs > 12:
            gs = min(round(max(0.0, ip - relief_g * ip_rp) / LG_IP_PER_GS), FULL_SEASON_STARTS_SP)
        g = max(gs + relief_g, gs)
    elif gs_r > 0.0:
        # Swingman / opener-hybrid: partition IP across starter apps (~4.5 IP/GS) and relief apps (~ip_rp)
        # so GS and G remain physically bounded instead of dividing SP-scale IP by 1.05 IP/G.
        ip_start = 4.5
        avg_ip_per_g = gs_r * ip_start + (1.0 - gs_r) * ip_rp
        g = min(round(ip / max(avg_ip_per_g, 0.85)), 75)
        gs = min(round(g * gs_r), FULL_SEASON_STARTS_SP)
        g = max(g, gs)
    else:
        g = min(round(ip / ip_rp), 80)
        gs = 0
    return max(0, int(gs)), max(1, int(g))


_prospect_by_anchor_cache: dict[int, dict] = {}


def _get_prospect_lookup_for_pt(anchor_year: int) -> dict:
    if anchor_year not in _prospect_by_anchor_cache:
        try:
            from engine.projections.player_utils import load_recent_prospect_info
            _prospect_by_anchor_cache[anchor_year] = load_recent_prospect_info(int(anchor_year), recency_years=3)
        except Exception:
            _prospect_by_anchor_cache[anchor_year] = {}
    return _prospect_by_anchor_cache[anchor_year]


def estimate_playing_time(
    pitcher_df: pd.DataFrame,
    projection_year: int,
    anchor_year: Optional[int] = None,
    include_anchor_season: bool = False,
) -> pd.DataFrame:
    """
    Estimate IP, GS, and G for every pitcher row in *pitcher_df* conditioned on
    usage history, injury status, projected FIP/gmLI, and prospect pedigree.
    """
    if pitcher_df.empty:
        return pitcher_df.copy()

    _load_historical_ip()
    _load_all_injury_data()

    if anchor_year is None:
        from .config import CURRENT_YEAR
        anchor_year = min(int(projection_year), CURRENT_YEAR)

    prospect_lookup = _get_prospect_lookup_for_pt(int(anchor_year))

    id_col = "mlbam_id" if "mlbam_id" in pitcher_df.columns else "mlbam_id"
    age_col = "age" if "age" in pitcher_df.columns else "Age"
    role_col = "player_role" if "player_role" in pitcher_df.columns else "Role"

    today = date.today()
    n = len(pitcher_df)
    raw_ips = np.zeros(n)
    roles_arr = np.empty(n, dtype=object)
    gs_rates = np.zeros(n)
    ages_arr = np.zeros(n)
    rp_ip_per_g_arr: list[Optional[float]] = [None] * n

    for i, (_, row) in enumerate(pitcher_df.iterrows()):
        mlbam_id = int(row[id_col])
        age = float(row[age_col])
        role = str(row[role_col]).upper()
        role = "SP" if role == "SP" else "RP"
        roles_arr[i] = role
        ages_arr[i] = age

        proj_fip = float(row["FIP"]) if ("FIP" in row and pd.notna(row["FIP"])) else 4.14
        proj_gmli = float(row["gmLI"]) if ("gmLI" in row and pd.notna(row["gmLI"])) else 1.0
        p_info = prospect_lookup.get(mlbam_id)
        fv_val = float(p_info["fv"]) if (p_info and p_info.get("fv") is not None) else None

        ceiling = _estimate_ip_ceiling(
            mlbam_id,
            age,
            role,
            int(projection_year),
            int(anchor_year),
            proj_fip=proj_fip,
            proj_gmli=proj_gmli,
            fv=fv_val,
            include_anchor_season=include_anchor_season,
        )

        il_days = (
            _current_il_days_remaining(
                mlbam_id, int(projection_year), today,
                player_inj_df=_pit_inj_by_fg.get(mlbam_id) if _pit_inj_by_fg else None,
            )
            if int(projection_year) >= int(anchor_year)
            else 0.0
        )
        if il_days >= FULL_SEASON_DAYS:
            raw_ips[i] = 0.0
            continue

        hist_days_lost = _history_injury_discount(
            mlbam_id, age, role, int(projection_year), int(anchor_year),
            include_anchor_season=include_anchor_season,
        )
        il_fraction = max(0.0, 1.0 - il_days / FULL_SEASON_DAYS) if il_days > 0 else 1.0
        hist_fraction = max(0.20, 1.0 - hist_days_lost / FULL_SEASON_DAYS)

        # Return-from-missed-season ramp-up (combined via min() so we never double-discount
        # on top of `_history_injury_discount`).
        return_ramp = 1.0
        if role == "SP":
            max_hist_yr = int(anchor_year) if (include_anchor_season and int(projection_year) > int(anchor_year)) else int(anchor_year) - 1
            yrs_ahead = int(projection_year) - max_hist_yr
            if yrs_ahead in (1, 2):
                p_h = _get_pitcher_hist(mlbam_id)
                if p_h is not None and not p_h.empty:
                    p_all = p_h[p_h["season"] <= max_hist_yr]
                    if float(p_all["IP"].sum()) >= 40.0:
                        last_r = p_all[p_all["season"] == max_hist_yr]
                        last_ip = float(last_r["IP"].sum()) * _get_season_pace_mult(max_hist_yr) if not last_r.empty else 0.0
                        if last_ip < 10.0:
                            return_ramp = 0.62 if yrs_ahead == 1 else 0.85
                        elif last_ip < 50.0:
                            return_ramp = 0.82 if yrs_ahead == 1 else 0.94

        ip_final = ceiling * min(il_fraction, hist_fraction, return_ramp)
        if role == "SP" and age > SP_AGE_AVAIL_PIVOT:
            sp_age_pen = max(0.75, 1.0 - SP_AGE_AVAIL_SLOPE * (age - SP_AGE_AVAIL_PIVOT))
            ip_final *= sp_age_pen

        raw_ips[i] = ip_final
        gs_rates[i] = _estimate_gs_rate(
            mlbam_id, role, int(anchor_year),
            projection_year=int(projection_year),
            include_anchor_season=include_anchor_season,
        )
        rp_ip_per_g_arr[i] = (
            _estimate_rp_ip_per_g(
                mlbam_id, age, int(anchor_year), int(projection_year),
                include_anchor_season=include_anchor_season,
            )
            if role == "RP"
            else None
        )

    ips = np.zeros(n)
    gss = np.zeros(n, dtype=int)
    gs_arr = np.zeros(n, dtype=int)
    for i in range(n):
        if raw_ips[i] <= 0.0:
            continue
        gs, g = _ip_to_gs_g(raw_ips[i], gs_rates[i], ages_arr[i], ip_per_g_rp=rp_ip_per_g_arr[i])
        ips[i] = _to_baseball_ip(raw_ips[i])
        gss[i] = gs
        gs_arr[i] = g

    out = pitcher_df.copy()
    out["IP"] = ips
    out["GS"] = gss
    out["G"] = gs_arr
    return out


# ═══════════════════════════════════════════════════════════════════════════════
#  Batter Playing Time (PA & G) — Skill- & Usage-Earned
# ═══════════════════════════════════════════════════════════════════════════════

_POS_PT_BONUS = {
    "C": 4.0, "SS": 5.5, "CF": 4.5, "2B": 2.5, "3B": 2.0,
    "RF": -2.0, "LF": -3.0, "1B": -7.0, "DH": -10.0,
}


def _skill_earned_batter_pa(
    proj_woba: float,
    primary_pos: str,
    age: float,
    yr_offset: int,
    fv: Optional[float],
    proj_fld_150: float = 0.0,
    proj_bsr_150: float = 0.0,
) -> float:
    """
    Map projected offensive skill (`proj_woba`), positional scarcity, individual
    glove/speed run value (`0.50x` run-equivalent), and prospect pedigree (`fv`)
    to earned healthy-season PA.
    """
    wrc_approx = 100.0 + ((proj_woba - 0.316) / 1.238) / 0.118 * 100.0
    pos_bonus = _POS_PT_BONUS.get(primary_pos, 0.0)
    # Taper negative DH/1B/corner-OF playing-time penalty to 0 for middle-of-order bats (wRC+ >= 120)
    if pos_bonus < 0.0 and wrc_approx > 100.0:
        pos_bonus *= float(np.clip((120.0 - wrc_approx) / 20.0, 0.0, 1.0))
    # Empirical symmetric 0.50x run-equivalent glove & baserunning adjustment (1 run/150G ≈ 1.38 wRC+ pts;
    # 2019-2025 manager-weight OLS: beta_Fld/beta_Bat = 0.49-0.66, 2022-2026 walk-forward RMSE winner).
    glove_speed_wrc = float(np.clip(0.50 * 1.38 * (proj_fld_150 + proj_bsr_150), -15.0, 15.0))
    eff_wrc = wrc_approx + pos_bonus + glove_speed_wrc

    # Piecewise-linear skill curve (aligned with Steamer/FGDC healthy-regular PA):
    #   eff_wrc <= 76 -> 100 PA (up-and-down bench / waiver depth)
    #   eff_wrc == 86 -> 210 PA (backup / utility / weak platoon)
    #   eff_wrc == 96 -> 410 PA (strong platoon / low-end regular)
    #   eff_wrc == 105 -> 565 PA (everyday starter)
    #   eff_wrc == 118 -> 635 PA (everyday lineup anchor)
    #   eff_wrc >= 140 -> 680 PA (elite durable superstar)
    skill_pa = float(np.interp(
        eff_wrc,
        [76.0, 86.0, 96.0, 105.0, 118.0, 140.0],
        [120.0, 260.0, 465.0, 595.0, 650.0, 680.0],
    ))

    current_age = age - float(yr_offset)
    if fv is not None and fv >= 55.0 and current_age <= 25.5:
        if fv >= 60.0 and age <= 29.0:
            # Elite 60-70 FV prospects are everyday lineup fixtures (~565-625 PA) through prime
            pedigree_floor = 565.0 + 4.5 * (fv - 60.0) + 15.0 * yr_offset
            skill_pa = max(skill_pa, min(625.0, pedigree_floor))
        elif fv >= 55.0 and age <= 28.5:
            pedigree_floor = 485.0 + 14.0 * (fv - 55.0) + 25.0 * yr_offset
            skill_pa = max(skill_pa, min(605.0, pedigree_floor))

    return skill_pa


def _estimate_single_batter_pa(
    mlbam_id: int,
    age: float,
    projection_year: int,
    anchor_year: int,
    primary_pos: str = "",
    proj_woba: float = 0.316,
    fv: Optional[float] = None,
    include_anchor_season: bool = False,
    proj_fld_150: float = 0.0,
    proj_bsr_150: float = 0.0,
) -> float:
    """
    Estimate healthy-season PA for a batter by combining revealed-preference
    trailing MLB usage with projected skill-earned playing time (`proj_woba`,
    `proj_fld_150`, `proj_bsr_150`, and `fv`).
    """
    b_hist = _get_batter_hist(mlbam_id)
    yr_offset = max(0, int(projection_year) - int(anchor_year))
    max_hist_yr = int(anchor_year) if (include_anchor_season and int(projection_year) > int(anchor_year)) else int(anchor_year) - 1

    fld_clean = 0.0 if (proj_fld_150 is None or pd.isna(proj_fld_150)) else float(proj_fld_150)
    bsr_clean = 0.0 if (proj_bsr_150 is None or pd.isna(proj_bsr_150)) else float(proj_bsr_150)
    skill_pa = _skill_earned_batter_pa(
        proj_woba, primary_pos, age, yr_offset, fv,
        proj_fld_150=fld_clean, proj_bsr_150=bsr_clean,
    )
    has_pedigree = fv is not None and float(fv) >= 45.0

    career_pa = 0.0
    trailing_pa = 0.0
    if b_hist is None or b_hist.empty:
        base_pa = skill_pa
    else:
        player = b_hist[
            (b_hist["season"] <= max_hist_yr)
            & (b_hist["PA"] >= MIN_PA_THRESHOLD)
        ]
        career_pa = float(player["PA"].sum()) if not player.empty else 0.0

        if player.empty:
            base_pa = skill_pa
        else:
            debut_yr = int(player["season"].min())
            max_yr_mlb_pa = float(player.loc[player["season"] == max_hist_yr, "PA"].sum())
            max_yr_milb_pa = 0.0
            try:
                from engine.projections.milb_translations import get_milb_upper_pa
                max_yr_milb_pa = float(get_milb_upper_pa(int(mlbam_id), max_hist_yr) or 0.0)
            except Exception:
                max_yr_milb_pa = 0.0
            is_healthy_aaa_demoted = (
                (debut_yr < max_hist_yr)
                and (max_yr_mlb_pa < 100.0)
                and (max_yr_milb_pa >= 200.0)
            )

            recent = player.head(TRAILING_YEARS)
            # Credit upper-minors (AAA/AA/A+) PA 1-for-1 ONLY on debut seasons
            # (szn_yr <= debut_yr) OR post-debut seasons where the batter stuck in MLB
            # (raw_mlb_pa >= 150, protecting Sept cup-of-coffee -> mid-season breakouts).
            # Never credit 1-for-1 AAA PA on failed post-debut demotions (e.g. Jace Jung).
            recent_milb_pa = 0.0
            pas, pas_years, weights = [], [], []
            bat_weights = [0.55, 0.30, 0.15]
            if is_healthy_aaa_demoted and not (recent["season"] == max_hist_yr).any():
                # Record healthy 0-MLB-PA AAA-demotion season explicitly instead of skipping
                pas.append(max_yr_mlb_pa)
                pas_years.append(max_hist_yr)
            for _, r in recent.iterrows():
                if len(pas) >= TRAILING_YEARS:
                    break
                szn_yr = int(r["season"])
                raw_mlb_pa = float(r["PA"])
                pa_val = raw_mlb_pa * _get_season_pace_mult(szn_yr)
                if career_pa < 800.0:
                    try:
                        from engine.projections.milb_translations import get_milb_upper_pa
                        szn_milb_pa = get_milb_upper_pa(int(mlbam_id), szn_yr)
                        if szn_yr == max_hist_yr:
                            recent_milb_pa = szn_milb_pa
                        if szn_milb_pa >= 40.0 and (szn_yr <= debut_yr or raw_mlb_pa >= 150.0):
                            pa_val += szn_milb_pa
                    except Exception:
                        pass
                pa_val = min(FULL_SEASON_PA, pa_val)
                pas.append(pa_val)
                pas_years.append(szn_yr)
            weights = [bat_weights[idx_w] if idx_w < len(bat_weights) else 0.10 for idx_w in range(len(pas))]

            # Downweight a single isolated IL-shortened year:
            # (a) Everyday regulars (skill_pa >= 500, max_pa >= 540) with one <490 PA season, OR
            # (b) 300-500 PA regulars with 3 trailing seasons where exactly one season is <150 PA
            #     and the other two are >=300 PA, strictly guarded against healthy AAA demotions
            #     (milb_upper_pa < 200 in that <150 PA season).
            if (
                not is_healthy_aaa_demoted
                and len(pas) >= 2
                and skill_pa >= 500.0
                and sum(1 for p in pas if p < 490.0) == 1
                and max(pas) >= 540.0
            ):
                weights = [
                    w * float(np.clip(p / 520.0, 0.25, 1.0)) if p < 490.0 else w
                    for p, w in zip(pas, weights)
                ]
            elif (
                not is_healthy_aaa_demoted
                and len(pas) == 3
                and sum(1 for p in pas if p < 150.0) == 1
                and sum(1 for p in pas if p >= 300.0) == 2
            ):
                low_idx = next(i for i, p in enumerate(pas) if p < 150.0)
                low_szn_yr = pas_years[low_idx]
                low_szn_milb_pa = 0.0
                try:
                    from engine.projections.milb_translations import get_milb_upper_pa
                    low_szn_milb_pa = float(get_milb_upper_pa(int(mlbam_id), low_szn_yr) or 0.0)
                except Exception:
                    low_szn_milb_pa = 0.0
                if low_szn_milb_pa < 200.0:
                    weights[low_idx] = weights[low_idx] * float(np.clip(pas[low_idx] / 350.0, 0.25, 1.0))

            total_w = sum(weights)
            trailing_pa_raw = sum(p * (w / total_w) for p, w in zip(pas, weights))
            max_3yr_pa = max(pas)
            # Blend recent trajectory with 3-yr demonstrated durability (prevents single-yr IL cliff);
            # for healthy AAA-demoted bats, rely on actual trailing MLB usage without max_3yr_pa rescue.
            if is_healthy_aaa_demoted:
                trailing_pa = trailing_pa_raw
            else:
                trailing_pa = 0.65 * trailing_pa_raw + 0.35 * max_3yr_pa
            # For prime elite-skill hitters (skill_pa >= 630, age <= 30) whose 3-yr window was
            # clipped by an acute 2-year-old injury (e.g. 2024 ACL tear -> 2025 mid-season return),
            # credit demonstrated 4-yr peak durability (>= 600 PA) when they've returned to >= 400 PA.
            if (
                len(pas) >= 3
                and skill_pa >= 630.0
                and (age - float(yr_offset)) <= 30.0
                and pas[0] >= 400.0
                and max_3yr_pa < 540.0
            ):
                recent_4 = player.head(4)
                max_4yr_pa = float(recent_4["PA"].max()) if len(recent_4) >= 4 else max_3yr_pa
                if max_4yr_pa >= 600.0:
                    trailing_pa = max(trailing_pa, 0.50 * trailing_pa_raw + 0.50 * min(FULL_SEASON_PA, max_4yr_pa))
            n_seasons = len(pas)

            current_age = age - float(yr_offset)
            wrc_est = 100.0 + ((proj_woba - 0.316) / 1.238) / 0.118 * 100.0
            if n_seasons == 1:
                if fv is not None and float(fv) >= 60.0 and current_age <= 25.0 and trailing_pa < skill_pa:
                    base_pa = 0.18 * trailing_pa + 0.82 * skill_pa
                elif fv is not None and float(fv) >= 55.0 and current_age <= 25.0 and trailing_pa < skill_pa:
                    base_pa = 0.30 * trailing_pa + 0.70 * skill_pa
                elif has_pedigree and current_age <= 25.0 and trailing_pa < skill_pa:
                    base_pa = 0.45 * trailing_pa + 0.55 * skill_pa
                else:
                    base_pa = 0.52 * trailing_pa + 0.48 * skill_pa
                # Scale unproven rookie PA by projected wRC+ & FV rather than regressing all
                # low-sample hitters toward 550-635 PA via MiLB PA credits.
                if career_pa < 550.0:
                    fv_num = float(fv) if fv is not None else 40.0
                    skill_scale = float(np.clip((wrc_est - 85.0) / 35.0, 0.0, 1.0))
                    fv_scale = float(np.clip((fv_num - 45.0) / 15.0, 0.0, 1.0))
                    rookie_cap = (
                        340.0
                        + 115.0 * skill_scale
                        + 95.0 * fv_scale
                        + 0.22 * career_pa
                        + 25.0 * yr_offset
                    )
                    base_pa = min(base_pa, rookie_cap)
            elif n_seasons == 2:
                if career_pa < 600.0 and current_age <= 26.0 and trailing_pa < skill_pa:
                    base_pa = 0.35 * trailing_pa + 0.65 * skill_pa
                else:
                    base_pa = 0.58 * trailing_pa + 0.42 * skill_pa
            else:
                w_hist = 0.58 if skill_pa >= 550.0 else 0.65
                base_pa = w_hist * trailing_pa + (1.0 - w_hist) * skill_pa

            # Future-year durability recovery for young/prime regulars (< age 30) coming
            # off injury-shortened seasons so they aren't permanently frozen at 120 G.
            if not is_healthy_aaa_demoted and yr_offset >= 1 and base_pa < skill_pa and age <= 30.0 and skill_pa >= 480.0:
                rec_w = min(0.65, 0.18 * float(yr_offset))
                base_pa = (1.0 - rec_w) * base_pa + rec_w * skill_pa

            # Smooth call-up/depth PA cap for healthy post-debut AAA-demoted hitters
            # (< 100 MLB PA AND >= 200 MiLB PA in max_hist_yr), ramping cleanly in outer years.
            if is_healthy_aaa_demoted:
                dem_cap = (
                    float(np.interp(skill_pa, [200.0, 500.0, 620.0], [180.0, 265.0, 340.0]))
                    + 55.0 * max(0, yr_offset - 1)
                )
                base_pa = min(base_pa, dem_cap)

            # 1-season rookie PA caps (applied after durability recovery):
            # - FV <= 45 / unranked 1-season batters cap at 515 PA until proving Year-2 durability.
            # - All 1-season batters cap at 635 PA so a single 700-PA debut doesn't lock in 678 PA/yr.
            if n_seasons == 1:
                fv_val_pt = float(fv) if fv is not None else 40.0
                if fv_val_pt <= 45.0:
                    base_pa = min(base_pa, 515.0)
                else:
                    base_pa = min(base_pa, 635.0)

    # Sub-regular non-prospects gradually lose MLB playing time to roster competition
    # Smooth linear ramp: 1.00 at eff_wrc >= 90.0 tapering down to 0.88 at eff_wrc <= 78.0.
    glove_speed_wrc = float(np.clip(0.50 * 1.38 * (fld_clean + bsr_clean), -15.0, 15.0))
    wrc_approx = (
        100.0 + ((proj_woba - 0.316) / 1.238) / 0.118 * 100.0
        + _POS_PT_BONUS.get(primary_pos, 0.0)
        + glove_speed_wrc
    )
    if not has_pedigree and wrc_approx < 90.0 and yr_offset >= 1:
        sub_reg_mult = float(np.clip(0.88 + 0.12 * (wrc_approx - 78.0) / 12.0, 0.88, 1.00))
        base_pa *= (sub_reg_mult ** yr_offset)

    # Catcher availability & workload cap:
    # Apply the 0.88x catcher haircut only to the skill prior (not already-realized MLB PA),
    # and allow proven C/DH workhorses (e.g. Raleigh, Contreras, Perez) to retain their
    # demonstrated trailing PA up to 635 PA rather than flat-capping all catchers at 505 PA.
    if primary_pos == "C":
        c_base_cap = float(np.interp(career_pa + 140.0 * yr_offset, [150.0, 500.0, 1400.0], [365.0, 440.0, CATCHER_MAX_PA]))
        if trailing_pa <= 0.0:
            base_pa *= 0.88
            c_cap = c_base_cap
        else:
            # Allow proven C/DH hitters with trailing PA > 505 to keep up to min(635, trailing_pa)
            c_cap = max(c_base_cap, min(635.0, trailing_pa)) if career_pa >= 800.0 else c_base_cap
            if trailing_pa <= CATCHER_MAX_PA:
                base_pa *= 0.92
        max_pa = c_cap
    else:
        max_pa = FULL_SEASON_PA
    base_pa = float(np.clip(base_pa, MIN_BENCH_BATTER_PA, max_pa))

    # Empirical age-availability curve past age 31 (-1.8%/yr regulars, -1.2%/yr for 130+ wRC+ DH-capable stars)
    if age > BATTER_AGE_PIVOT:
        age_slope = BATTER_ELITE_AGE_DECLINE_PER_YEAR if wrc_approx >= 130.0 else BATTER_AGE_DECLINE_PER_YEAR
        age_mult = max(0.60, 1.0 - age_slope * (age - BATTER_AGE_PIVOT))
        base_pa *= age_mult

    return float(np.clip(base_pa, 60.0, max_pa))


def estimate_batter_playing_time(
    batter_df: pd.DataFrame,
    projection_year: Optional[int] = None,
    anchor_year: Optional[int] = None,
    position_profiles: Optional[dict] = None,
    include_anchor_season: bool = False,
    fielding_df: Optional[pd.DataFrame] = None,
    baserunning_df: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """
    Estimate individualized PA and G for batter prediction rows, scaling
    per-650-PA counting stats (`HR`, `2B`, `3B`, `RBI`, `R`, `HBP`, `SF`)
    proportionally.
    """
    if batter_df.empty:
        return batter_df.copy()

    _load_historical_pa()
    _load_all_injury_data()

    from .config import CURRENT_YEAR
    if anchor_year is None:
        min_yr = int(batter_df["Year"].min()) if "Year" in batter_df.columns else CURRENT_YEAR
        anchor_year = min(min_yr, CURRENT_YEAR)

    prospect_lookup = _get_prospect_lookup_for_pt(int(anchor_year))

    # Build (mlbam_id, year) -> projected Fld/150 & BsR/150 lookups for glove/speed-aware skill_pa.
    # Falls back cleanly to pipeline CSVs when anchor_year == CURRENT_YEAR, or 0.0 if unavailable.
    if fielding_df is None and int(anchor_year) == CURRENT_YEAR:
        _fld_path = DATA_DIR / "generated" / "pipeline" / "fielding_predictions.csv"
        if _fld_path.exists():
            fielding_df = pd.read_csv(_fld_path, low_memory=False)
    if baserunning_df is None and int(anchor_year) == CURRENT_YEAR:
        _bsr_path = DATA_DIR / "generated" / "pipeline" / "baserunning_predictions.csv"
        if _bsr_path.exists():
            baserunning_df = pd.read_csv(_bsr_path, low_memory=False)

    frv_lookup: Dict[tuple, float] = {}
    if fielding_df is not None and not fielding_df.empty and "sc_total_runs/150" in fielding_df.columns:
        _f_id = "mlbam_id" if "mlbam_id" in fielding_df.columns else None
        _f_yr = "Year" if "Year" in fielding_df.columns else ("year" if "year" in fielding_df.columns else None)
        _f_pos = "Pos" if "Pos" in fielding_df.columns else ("pos" if "pos" in fielding_df.columns else None)
        if _f_id and _f_yr and _f_pos:
            for _pid, _yr, _pos, _val in zip(
                pd.to_numeric(fielding_df[_f_id], errors="coerce"),
                pd.to_numeric(fielding_df[_f_yr], errors="coerce"),
                fielding_df[_f_pos].astype(str),
                pd.to_numeric(fielding_df["sc_total_runs/150"], errors="coerce"),
            ):
                if pd.notna(_pid) and pd.notna(_yr) and pd.notna(_val):
                    frv_lookup[(int(_pid), int(_yr), _pos)] = float(_val)

    bsr_lookup: Dict[tuple, float] = {}
    if baserunning_df is not None and not baserunning_df.empty and "sc_baserunning_runner_runs_tot_rate" in baserunning_df.columns:
        _b_id = "mlbam_id" if "mlbam_id" in baserunning_df.columns else None
        _b_yr = "Year" if "Year" in baserunning_df.columns else ("year" if "year" in baserunning_df.columns else None)
        if _b_id and _b_yr:
            for _pid, _yr, _val in zip(
                pd.to_numeric(baserunning_df[_b_id], errors="coerce"),
                pd.to_numeric(baserunning_df[_b_yr], errors="coerce"),
                pd.to_numeric(baserunning_df["sc_baserunning_runner_runs_tot_rate"], errors="coerce"),
            ):
                if pd.notna(_pid) and pd.notna(_yr) and pd.notna(_val):
                    bsr_lookup[(int(_pid), int(_yr))] = float(_val)

    id_col = "mlbam_id" if "mlbam_id" in batter_df.columns else "mlbam_id"
    age_col = "age" if "age" in batter_df.columns else "Age"
    yr_col = "year" if "year" in batter_df.columns else "Year"

    out = batter_df.copy()
    today = date.today()

    new_pa = np.zeros(len(out))
    old_pa_arr = np.zeros(len(out))
    p_years = np.zeros(len(out), dtype=int)

    for i, (_, row) in enumerate(out.iterrows()):
        mlbam_id = int(row[id_col])
        age = float(row[age_col])
        p_year = int(projection_year if projection_year is not None else row[yr_col])
        p_years[i] = p_year

        prof = position_profiles.get(mlbam_id) if position_profiles else None
        primary_pos = str(row.get("Position", "") or "")
        if not primary_pos and prof:
            primary_pos = max(prof, key=prof.get)

        # Weighted projected Fld/150 across multi-year position profile (0.0 for DH/missing)
        proj_fld_150 = 0.0
        if frv_lookup:
            if prof:
                _tot_sh = sum(float(sh) for pos_k, sh in prof.items() if pos_k != "DH" and float(sh) > 0)
                if _tot_sh > 0:
                    proj_fld_150 = sum(
                        (float(sh) / _tot_sh) * frv_lookup.get((mlbam_id, p_year, str(pos_k)), 0.0)
                        for pos_k, sh in prof.items()
                        if pos_k != "DH" and float(sh) > 0
                    )
            elif primary_pos and primary_pos != "DH":
                proj_fld_150 = frv_lookup.get((mlbam_id, p_year, primary_pos), 0.0)
        proj_bsr_150 = bsr_lookup.get((mlbam_id, p_year), 0.0)

        proj_woba = float(row["wOBA"]) if ("wOBA" in row and pd.notna(row["wOBA"])) else 0.316
        p_info = prospect_lookup.get(mlbam_id)
        fv_val = float(p_info["fv"]) if (p_info and p_info.get("fv") is not None) else None

        pa_est = _estimate_single_batter_pa(
            mlbam_id=mlbam_id,
            age=age,
            projection_year=p_year,
            anchor_year=int(anchor_year),
            primary_pos=primary_pos,
            proj_woba=proj_woba,
            fv=fv_val,
            include_anchor_season=include_anchor_season,
            proj_fld_150=proj_fld_150,
            proj_bsr_150=proj_bsr_150,
        )

        # Check current-IL limitation if batter is out for part/all of p_year
        if p_year == CURRENT_YEAR and _bat_inj_by_fg:
            b_inj = _bat_inj_by_fg.get(mlbam_id)
            if b_inj is not None:
                il_days = _current_il_days_remaining(mlbam_id, p_year, today, player_inj_df=b_inj)
                if il_days >= FULL_SEASON_DAYS:
                    pa_est = 0.0
                elif il_days > 15:
                    pa_est *= max(0.0, 1.0 - il_days / FULL_SEASON_DAYS)

        old_pa_arr[i] = float(row.get("PA", FULL_SEASON_PA) or FULL_SEASON_PA)
        new_pa[i] = pa_est

    new_pa_round = np.round(new_pa)
    new_g = np.where(new_pa_round <= 0, 0, np.clip(np.round(new_pa_round / 4.25), 1, 162)).astype(int)
    scale_ratios = np.where(old_pa_arr > 0, new_pa_round / old_pa_arr, 1.0)

    out["PA"] = new_pa_round
    out["G"] = new_g

    for stat in ("HR", "2B", "3B", "RBI", "R", "HBP", "SF"):
        if stat in out.columns:
            out[stat] = pd.to_numeric(out[stat], errors="coerce").fillna(0.0) * scale_ratios

    return out
