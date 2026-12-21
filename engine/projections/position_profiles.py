"""
Position Profiles Module
========================

Builds multi-position profiles for each player from historical MLB fielding data.
Uses the most recent season of actual fielding data as the source of truth.

A position profile is a dictionary mapping positions to their playing-time fractions,
e.g. {'3B': 0.75, '2B': 0.18, 'DH': 0.07}

DH games are inferred from: batting games - sum(fielding games started).

This module is used UPSTREAM of predictions to determine what positions a player
should be projected at, and DOWNSTREAM in WAR calculation to weight positional
adjustments.
"""

import pandas as pd
import numpy as np
from typing import Dict, List, Optional, Tuple
from pathlib import Path

# Valid defensive positions (excludes P and DH)
DEFENSIVE_POSITIONS = {'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'}

# Position group mapping for defense model routing
POSITION_TO_GROUP = {
    'C': 'catcher',
    '1B': 'infield', '2B': 'infield', '3B': 'infield', 'SS': 'infield',
    'LF': 'outfield', 'CF': 'outfield', 'RF': 'outfield',
}

# ── Position-to-position FRV transfer map ───────────────────────────────────
#
# When a player moves to a new position and has no fielding history there,
# we estimate their FRV at the new position from their FRV at a known position.
#
# Transfer factor: expected_new_FRV ≈ old_FRV × factor
#
# Factors are based on the defensive spectrum (C > SS > CF > 2B ~ 3B > RF ~ LF > 1B)
# and skill transferability within / across position groups.
#
# Within-group transfers have higher factors (skills overlap more).
# Cross-group transfers are lower (different skill sets: range vs. arm vs. footwork).

FRV_TRANSFER_MAP: Dict[Tuple[str, str], float] = {
    # ── Infield → Infield ──
    ('SS', '3B'):  0.70,   # SS range/arm translates well to 3B
    ('SS', '2B'):  0.75,   # SS range is top-tier; 2B is similar but easier pivot
    ('SS', '1B'):  0.30,   # Very different skill set at 1B
    ('3B', 'SS'):  0.55,   # 3B→SS is harder (less range usually)
    ('3B', '2B'):  0.60,   # Moderate overlap
    ('3B', '1B'):  0.35,   # 3B arm helps but 1B is scooping/stretch
    ('2B', 'SS'):  0.55,   # 2B→SS is a step up in difficulty
    ('2B', '3B'):  0.60,   # Moderate overlap
    ('2B', '1B'):  0.30,   # Different skill set
    ('1B', '3B'):  0.25,   # 1B rarely has the range/arm for 3B
    ('1B', '2B'):  0.20,   # Very unlikely to translate
    ('1B', 'SS'):  0.15,   # Almost no transferability

    # ── Outfield → Outfield ──
    ('CF', 'RF'):  0.80,   # CF range/speed translates well to corners
    ('CF', 'LF'):  0.80,   # Same — usually an upgrade
    ('RF', 'CF'):  0.50,   # RF→CF requires more range
    ('RF', 'LF'):  0.85,   # Very similar, arm matters less in LF
    ('LF', 'CF'):  0.45,   # LF→CF is a big step up
    ('LF', 'RF'):  0.75,   # Similar, RF values arm a bit more

    # ── Infield → Outfield (cross-group) ──
    ('SS', 'CF'):  0.30,   ('SS', 'RF'):  0.25,   ('SS', 'LF'):  0.25,
    ('2B', 'CF'):  0.25,   ('2B', 'RF'):  0.20,   ('2B', 'LF'):  0.20,
    ('3B', 'CF'):  0.20,   ('3B', 'RF'):  0.20,   ('3B', 'LF'):  0.20,
    ('1B', 'LF'):  0.15,   ('1B', 'CF'):  0.10,   ('1B', 'RF'):  0.15,

    # ── Outfield → Infield (cross-group) ──
    ('CF', 'SS'):  0.20,   ('CF', '2B'):  0.25,   ('CF', '3B'):  0.20,   ('CF', '1B'):  0.15,
    ('RF', 'SS'):  0.15,   ('RF', '2B'):  0.20,   ('RF', '3B'):  0.20,   ('RF', '1B'):  0.15,
    ('LF', 'SS'):  0.10,   ('LF', '2B'):  0.15,   ('LF', '3B'):  0.15,   ('LF', '1B'):  0.15,

    # ── Catcher → others ──
    ('C', 'SS'):   0.20,   ('C', '2B'):   0.20,   ('C', '3B'):   0.25,   ('C', '1B'):   0.30,
    ('C', 'CF'):   0.15,   ('C', 'RF'):   0.15,   ('C', 'LF'):   0.15,

    # ── Others → Catcher (very rare, very low transferability) ──
    ('1B', 'C'):   0.10,   ('2B', 'C'):   0.15,   ('3B', 'C'):   0.15,   ('SS', 'C'):   0.15,
    ('LF', 'C'):   0.10,   ('CF', 'C'):   0.10,   ('RF', 'C'):   0.10,
}


def get_frv_transfer_factor(from_pos: str, to_pos: str) -> float:
    """
    Get the FRV transfer factor for a position change.
    
    Returns the multiplicative factor to estimate FRV at to_pos
    given a known FRV at from_pos.
    
    Falls back to 0.20 for any unmapped pair.
    """
    if from_pos == to_pos:
        return 1.0
    return FRV_TRANSFER_MAP.get((from_pos, to_pos), 0.20)


def estimate_missing_frv(
    position_profile: Dict[str, float],
    existing_predictions: Dict[str, float],
) -> Dict[str, float]:
    """
    Estimate FRV for positions in the profile that have no LSTM prediction.
    
    For each defensive position in the profile that lacks a prediction,
    finds the best source position (one with a prediction and the highest
    transfer factor) and applies the transfer.
    
    Args:
        position_profile: {pos: fraction} — the player's current profile
        existing_predictions: {pos: frv} — FRV values from LSTM predictions
        
    Returns:
        Dict of {pos: estimated_frv} for the MISSING positions only
    """
    defensive = get_defensive_positions(position_profile)
    missing = {p for p in defensive if p not in existing_predictions}
    
    if not missing or not existing_predictions:
        return {}
    
    estimated = {}
    for new_pos in missing:
        best_factor = 0.0
        best_frv = 0.0
        for src_pos, src_frv in existing_predictions.items():
            factor = get_frv_transfer_factor(src_pos, new_pos)
            if factor > best_factor:
                best_factor = factor
                best_frv = src_frv * factor
        estimated[new_pos] = best_frv
    
    return estimated


import unicodedata
import re


def _normalize_player_name(name: str) -> str:
    """Normalize player name for matching against injury CSVs."""
    if not name or not isinstance(name, str):
        return ""
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    s = re.sub(r"[^a-z0-9 ]", " ", s.lower())
    s = re.sub(r"\b(jr|sr|ii|iii|iv)\b", "", s)
    return " ".join(s.split())


def load_il_days_by_name_season(data_dir: Optional[Path] = None) -> Dict[Tuple[str, int], int]:
    """
    Load total IL days per (normalized_name, season) from data/injury/fangraphs_injury_data.csv.
    Returns an empty dict if the file is unavailable.
    """
    if data_dir is None:
        path = Path(__file__).resolve().parents[2] / 'data' / 'injury' / 'fangraphs_injury_data.csv'
    else:
        path = Path(data_dir) / 'fangraphs_injury_data.csv'
    if not path.exists():
        return {}
    try:
        df = pd.read_csv(path, low_memory=False)
    except Exception:
        return {}
    if df.empty or 'name' not in df.columns or 'season' not in df.columns:
        return {}
    il_map: Dict[Tuple[str, int], int] = {}
    for _, row in df.iterrows():
        norm_name = _normalize_player_name(str(row.get('name', '')))
        if not norm_name:
            continue
        try:
            season = int(row['season'])
        except (ValueError, TypeError):
            continue
        start = pd.to_datetime(row.get('il_retro_date', row.get('injury_date')), errors='coerce')
        end = pd.to_datetime(row.get('return_date', row.get('eligible_to_return')), errors='coerce')
        if pd.notna(start) and pd.notna(end):
            days = max(0, int((end - start).days))
        elif pd.notna(start):
            # Season-ending IL stint without explicit return date -> count as >= 30 days
            days = 30
        else:
            days = 15
        key = (norm_name, season)
        il_map[key] = il_map.get(key, 0) + days
    return il_map


def build_position_profiles(
    fielding_df: pd.DataFrame,
    batting_df: pd.DataFrame,
    player_ids: list[int],
    cutoff_year: int = 2025,
    min_games: int = 10,
    player_ages: Optional[Dict[int, float]] = None,
    player_names: Optional[Dict[int, str]] = None,
    il_days_lookup: Optional[Dict[Tuple[str, int], int]] = None,
) -> Dict[int, Dict[str, float]]:
    """
    Build position profiles for all players from historical fielding data.
    
    For each player, finds their most recent 1-2 qualifying seasons and
    calculates the fraction of games at each position (including DH).
    Uses fielding G (not just GS) to avoid counting defensive replacements
    as DH, while weighting defensive position splits by GS.
    When `player_ages` is provided, applies an injury-aware temporary DH
    adjustment for young primary defenders (`Age <= 26.5`, non-C/1B/DH)
    whose elevated DH share came from an IL-shortened season.
    
    Args:
        fielding_df: Historical fielding data (mlb_fielding_data_2000_2025_with_statcast.csv)
        batting_df: Historical batting data (for total games to infer DH)
        player_ids: List of mlbam_id values to build profiles for
        cutoff_year: Most recent year to consider
        min_games: Minimum total games in a season to use it for the profile
        player_ages: Optional {mlbam_id: age_at_cutoff} for injury-DH guardrails
        player_names: Optional {mlbam_id: name} for matching 2025 IL days
        il_days_lookup: Optional preloaded {(norm_name, season): il_days} dict
        
    Returns:
        Dict mapping mlbam_id -> {position: fraction} e.g. {27815: {'3B': 0.75, '2B': 0.18, 'DH': 0.07}}
    """
    # Filter to relevant players and years (defensively deduplicated so duplicate
    # current-season rows can never double-count GS and erase DH shares)
    fld = fielding_df[
        (fielding_df['mlbam_id'].isin(player_ids)) &
        (fielding_df['Season'] <= cutoff_year) &
        (fielding_df['Pos'].isin(DEFENSIVE_POSITIONS))
    ].copy()
    if not fld.empty:
        fld = fld.drop_duplicates(subset=['mlbam_id', 'Season', 'Pos'], keep='last')
    
    bat_cols = ['mlbam_id', 'Season', 'G']
    if 'Age' in batting_df.columns:
        bat_cols.append('Age')
    if 'Name' in batting_df.columns:
        bat_cols.append('Name')
    bat = batting_df[
        (batting_df['mlbam_id'].isin(player_ids)) &
        (batting_df['Season'] <= cutoff_year)
    ][bat_cols].copy()
    if not bat.empty:
        bat = bat.drop_duplicates(subset=['mlbam_id', 'Season'], keep='last')
    
    if il_days_lookup is None and (player_ages is not None or 'Age' in bat.columns):
        il_days_lookup = load_il_days_by_name_season()
    
    profiles = {}
    
    for pid in player_ids:
        p_age = player_ages.get(pid) if player_ages is not None else None
        p_name = player_names.get(pid) if player_names is not None else None
        profile = _build_single_profile(
            fld, bat, pid, cutoff_year, min_games,
            player_age=p_age,
            player_name=p_name,
            il_days_lookup=il_days_lookup,
        )
        if profile:
            profiles[pid] = profile
    
    return profiles


def _build_single_profile(
    fld: pd.DataFrame,
    bat: pd.DataFrame,
    player_id: int,
    cutoff_year: int,
    min_games: int,
    player_age: Optional[float] = None,
    player_name: Optional[str] = None,
    il_days_lookup: Optional[Dict[Tuple[str, int], int]] = None,
) -> Optional[Dict[str, float]]:
    """
    Build position profile for a single player.
    
    Looks at their most recent 1-2 seasons with >= min_games total batting games.
    Falls back to earlier seasons if the most recent one is too small (injury year).
    """
    player_bat = bat[bat['mlbam_id'] == player_id].sort_values('Season', ascending=False)
    player_fld = fld[fld['mlbam_id'] == player_id]
    
    if player_bat.empty:
        return None
    
    norm_name = _normalize_player_name(player_name or "")
    if not norm_name and 'Name' in player_bat.columns:
        first_name = player_bat['Name'].dropna()
        if not first_name.empty:
            norm_name = _normalize_player_name(str(first_name.iloc[0]))
    
    # Blend trailing 1-2 qualifying seasons (0.65 / 0.35 recency weights) so C/DH
    # and multi-position shares are stable and reflect actual defensive usage.
    season_profiles: List[Dict[str, float]] = []
    for _, bat_row in player_bat.iterrows():
        season = int(bat_row['Season'])
        total_games = int(bat_row['G'])
        
        if total_games < min_games:
            continue
        
        season_fld = player_fld[player_fld['Season'] == season]
        
        # Build defensive shares from GS (fallback to G if GS==0), while using
        # total fielding G to infer DH games so defensive replacements are not
        # misclassified as DH.
        gs_by_pos: Dict[str, float] = {}
        g_by_pos: Dict[str, float] = {}
        total_field_gs = 0
        total_field_g = 0
        
        for _, fld_row in season_fld.iterrows():
            pos = fld_row['Pos']
            raw_g = fld_row.get('G', 0)
            raw_gs = fld_row.get('GS', raw_g)
            g_val = int(raw_g) if pd.notna(raw_g) else 0
            gs_val = int(raw_gs) if pd.notna(raw_gs) else g_val
            if gs_val > 0:
                gs_by_pos[pos] = gs_by_pos.get(pos, 0.0) + gs_val
                total_field_gs += gs_val
            if g_val > 0:
                g_by_pos[pos] = g_by_pos.get(pos, 0.0) + g_val
                total_field_g += g_val
        
        # Infer DH games using total games fielded (G) rather than GS
        dh_games = max(0, total_games - total_field_g)
        def_games = max(0, total_games - dh_games)
        
        profile: Dict[str, float] = {}
        if def_games > 0:
            if total_field_gs > 0:
                for pos, gs_val in gs_by_pos.items():
                    profile[pos] = def_games * (gs_val / total_field_gs)
            elif total_field_g > 0:
                for pos, g_val in g_by_pos.items():
                    profile[pos] = def_games * (g_val / total_field_g)
        if dh_games > 0:
            profile['DH'] = float(dh_games)
        
        if not profile:
            continue
        
        # Convert to fractions
        total = sum(profile.values())
        season_prof = {pos: games / total for pos, games in profile.items()}
        
        # Injury-aware temporary DH adjustment for young primary defenders:
        # Regress excess DH share (> 12%) from IL-shortened seasons back toward
        # a healthy young-defender baseline (10% DH), preserving C/DH hybrids,
        # 1B/DH players, and older/chronic DHs untouched.
        eff_age = player_age
        if eff_age is None and 'Age' in bat_row.index and pd.notna(bat_row['Age']):
            eff_age = float(bat_row['Age']) + max(0, cutoff_year - season)
        
        dh_frac = season_prof.get('DH', 0.0)
        def_frac = 1.0 - dh_frac
        if (
            eff_age is not None
            and eff_age <= 26.5
            and def_frac >= 0.45
            and dh_frac > 0.12
        ):
            def_only = {p: f for p, f in season_prof.items() if p != 'DH'}
            primary_def = max(def_only, key=def_only.get) if def_only else 'DH'
            if primary_def not in {'C', '1B', 'DH'}:
                il_days = il_days_lookup.get((norm_name, season), 0) if (il_days_lookup and norm_name) else 0
                if il_days >= 20 or total_games <= 105:
                    new_dh = 0.10 + 0.15 * (dh_frac - 0.10)
                    scale = (1.0 - new_dh) / def_frac
                    adjusted = {p: f * scale for p, f in def_only.items()}
                    adjusted['DH'] = new_dh
                    season_prof = adjusted
        
        season_profiles.append(season_prof)
        if len(season_profiles) >= 2:
            break
    
    if season_profiles:
        if len(season_profiles) == 1:
            return season_profiles[0]
        blended: Dict[str, float] = {}
        for prof, wt in zip(season_profiles, (0.65, 0.35)):
            for pos, frac in prof.items():
                blended[pos] = blended.get(pos, 0.0) + wt * frac
        tot_b = sum(blended.values())
        return {pos: frac / tot_b for pos, frac in blended.items()} if tot_b > 0 else season_profiles[0]
    
    # No usable season found — check if they have any fielding data at all
    # to at least get a position, even from a short stint
    if not player_fld.empty:
        latest = player_fld.sort_values(['Season', 'Inn'], ascending=[False, False])
        pos = latest.iloc[0]['Pos']
        return {pos: 1.0}
    
    return None


def get_primary_position(profile: Dict[str, float]) -> str:
    """Get the position with the highest fraction (excluding DH if possible)."""
    if not profile:
        return 'DH'
    
    # Prefer a defensive position over DH
    defensive = {p: f for p, f in profile.items() if p != 'DH'}
    if defensive:
        return max(defensive, key=defensive.get)
    
    return 'DH'


def get_display_position(profile: Dict[str, float], dh_threshold: float = 0.80) -> str:
    """
    Get a display-friendly position string.
    
    If a player plays 80%+ DH, they're labeled DH.
    Otherwise, primary defensive position.
    """
    if not profile:
        return 'DH'
    
    dh_frac = profile.get('DH', 0.0)
    if dh_frac >= dh_threshold:
        return 'DH'
    
    return get_primary_position(profile)


def get_weighted_positional_adjustment(
    profile: Dict[str, float],
    positional_adjustments: Dict[str, float],
    games: int = 150,
) -> float:
    """
    Calculate a weighted positional adjustment based on multi-position profile.
    
    Instead of assigning one position's adjustment, weights by actual playing time.
    E.g., a player who is 75% 3B / 25% DH gets:
      0.75 * 2.5 + 0.25 * (-17.5) = -2.5 runs per 162 games
    
    Args:
        profile: Position fractions {pos: fraction}
        positional_adjustments: {pos: runs_per_162}
        games: Number of games to scale to
        
    Returns:
        Weighted positional adjustment in runs, scaled to games played
    """
    if not profile:
        return positional_adjustments.get('DH', -17.5) * (games / 162.0)
    
    weighted_adj = 0.0
    for pos, fraction in profile.items():
        adj = positional_adjustments.get(pos, 0.0)
        weighted_adj += fraction * adj
    
    return weighted_adj * (games / 162.0)


def get_defensive_positions(profile: Dict[str, float]) -> Dict[str, float]:
    """Get only the defensive (non-DH) positions from a profile."""
    return {p: f for p, f in profile.items() if p in DEFENSIVE_POSITIONS}


def get_position_groups(profile: Dict[str, float]) -> Dict[str, float]:
    """
    Get the position groups this player needs fielding predictions for,
    with the fraction of defensive time in each group.
    
    E.g., {'3B': 0.75, '2B': 0.18, 'DH': 0.07} ->
          {'infield': 0.93}  (all infield time combined)
    """
    groups = {}
    for pos, frac in profile.items():
        group = POSITION_TO_GROUP.get(pos)
        if group:
            groups[group] = groups.get(group, 0.0) + frac
    return groups


def load_fielding_history(data_dir: Optional[Path] = None) -> pd.DataFrame:
    """Load the historical fielding data CSV."""
    if data_dir is None:
        data_dir = Path(__file__).resolve().parents[2] / 'data' / 'historic_mlb'
    
    path = data_dir / 'mlb_fielding_data_2000_2025_with_statcast.csv'
    return pd.read_csv(path)


def load_batting_for_games(data_dir: Optional[Path] = None) -> pd.DataFrame:
    """Load batting data (just mlbam_id, Season, G columns for DH inference)."""
    if data_dir is None:
        data_dir = Path(__file__).resolve().parents[2] / 'data' / 'historic_mlb'
    
    path = data_dir / 'mlb_batting_data_1950_2025.csv'
    df = pd.read_csv(path, usecols=['mlbam_id', 'Season', 'G'], low_memory=False)
    return df
