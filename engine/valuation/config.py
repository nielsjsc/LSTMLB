"""
Central Configuration for the Value Determination Engine (V2)
=============================================================

Consolidates paths, MLB league constants, contract rules, market valuation
parameters, Monte Carlo simulation settings, and pre-debut prospect valuation
curves in one self-documenting module.

Usage:
    from engine.valuation.config import Config, CURRENT_YEAR
"""

from __future__ import annotations

import json
import logging
import math
from enum import Enum
from pathlib import Path

from engine.paths import (
    DATA_DIR as _DATA_DIR,
    ENGINE_DIR as _ENGINE_DIR,
    MLB_BATTING_CSV as _MLB_BATTING_CSV,
    MLB_BATTING_STATCAST_CSV as _MLB_BATTING_STATCAST_CSV,
    MLB_FIELDING_STATCAST_CSV as _MLB_FIELDING_STATCAST_CSV,
    MLB_PITCHING_CSV as _MLB_PITCHING_CSV,
    MLB_PITCHING_STATCAST_CSV as _MLB_PITCHING_STATCAST_CSV,
    PROJECT_ROOT as _PROJECT_ROOT,
    PROSPECTS_CSV as _PROSPECTS_CSV,
)
from engine.projections.park_factors import PARK_FACTORS_5YR, TEAM_CODE_ALIASES, get_park_factor  # noqa: F401

CURRENT_YEAR = 2026

# =============================================================================
# LOGGING CONFIGURATION
# =============================================================================
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger("value_determination")


# =============================================================================
# PATH CONFIGURATION
# =============================================================================
class Paths:
    """All directory and file paths used in the valuation pipeline."""

    ROOT_DIR = _PROJECT_ROOT
    ENGINE_DIR = _ENGINE_DIR
    DATA_DIR = _DATA_DIR

    # Input directories
    PIPELINE_DIR = DATA_DIR / "generated" / "pipeline"
    HISTORIC_MLB_DIR = DATA_DIR / "historic_mlb"
    SALARY_DIR = DATA_DIR / "salary"
    PROSPECT_DIR = DATA_DIR / "prospect_data"
    ROSTER_DIR = DATA_DIR / "active_roster"

    # Output directories
    GENERATED_DIR = DATA_DIR / "generated"
    OUTPUT_DIR = GENERATED_DIR / "value_by_year"
    MILB_GENERATED_DIR = GENERATED_DIR / "MiLB"

    # Canonical files
    ROSTER_FILE = ROSTER_DIR / "current_rosters.csv"
    SALARY_FILE = SALARY_DIR / "mlb_salary_data.csv"
    UNIVERSAL_SALARY_FILE = SALARY_DIR / "universal_salary.csv"
    PROSPECT_FILE = _PROSPECTS_CSV
    PROSPECT_VALUES_FILE = MILB_GENERATED_DIR / "prospect_values.csv"
    VALUATION_CALIBRATION_FILE = GENERATED_DIR / "valuation_calibration.json"

    # Historical trade-value pipeline paths
    COTS_BY_YEAR_DIR = SALARY_DIR / "by_year"
    HISTORIC_BATTING_FILE = _MLB_BATTING_STATCAST_CSV
    HISTORIC_PITCHING_FILE = _MLB_PITCHING_STATCAST_CSV
    HISTORIC_BATTING_FILE_CLASSIC = _MLB_BATTING_CSV
    HISTORIC_PITCHING_FILE_CLASSIC = _MLB_PITCHING_CSV
    HISTORIC_FIELDING_FILE = _MLB_FIELDING_STATCAST_CSV
    CROSSWALK_FILE = GENERATED_DIR / "player_id_crosswalk.csv"
    PLAYER_VALUES_FILE = OUTPUT_DIR / "player_values_complete.csv"
    SPOTRAC_TRANSACTIONS_FILE = SALARY_DIR / "spotrac_transactions.csv"
    PROJECTIONS_DIR = GENERATED_DIR / "historical_values" / "projections"
    SURPLUS_DIR = GENERATED_DIR / "historical_values" / "surplus"
    TRADE_VALUE_HISTORY_FILE = OUTPUT_DIR / "trade_value_history.csv"

    @classmethod
    def ensure_directories(cls) -> None:
        """Create all required output directories."""
        for directory in (
            cls.DATA_DIR,
            cls.GENERATED_DIR,
            cls.OUTPUT_DIR,
            cls.MILB_GENERATED_DIR,
            cls.PROJECTIONS_DIR,
            cls.SURPLUS_DIR,
        ):
            directory.mkdir(parents=True, exist_ok=True)


# =============================================================================
# COLUMN DEFINITIONS
# =============================================================================
class Columns:
    """Column name definitions for upstream prediction validation and stat extraction."""

    REQUIRED = {
        "batter_predictions": ["Name", "mlbam_id", "Age", "wOBA"],
        "pitcher_predictions": ["Name", "mlbam_id", "Age", "FIP"],
        "salary": ["player_name", "player_id", "payroll_annual", "status"],
    }

    HITTER_COLUMNS = [
        "Name", "Age", "G", "PA", "BB_bat", "K_bat", "mlbam_id", "BB%", "K%", "AVG", "OBP", "SLG", "wOBA",
        "wRC+", "Bat", "BsR", "Def", "WAR", "HR", "2B", "3B", "SB", "CS", "R", "RBI",
    ]

    PITCHER_COLUMNS = [
        "Name", "Age", "GS", "G", "IP", "BB_pit", "K_pit", "ER_pit", "mlbam_id", "ERA", "FIP", "K%", "BB%", "WAR",
        "HR/FB", "K/9", "BB/9", "HR/9", "FB%", "GB%", "SIERA",
    ]


# =============================================================================
# PLAYER STATUS DEFINITIONS
# =============================================================================
class PlayerStatus(Enum):
    """Canonical player contract status tiers."""

    PRE_ARB = "Pre-ARB"
    ARB1 = "ARB1"
    ARB2 = "ARB2"
    ARB3 = "ARB3"
    FREE_AGENT = "FA"
    SIGNED = "Signed"
    UNKNOWN = "Unknown"


STATUS_MAPPINGS = {
    "PRE-ARB": PlayerStatus.PRE_ARB,
    "PRE ARB": PlayerStatus.PRE_ARB,
    "ROOKIE": PlayerStatus.PRE_ARB,
    "MIN": PlayerStatus.PRE_ARB,
    "ARB 1": PlayerStatus.ARB1,
    "ARB1": PlayerStatus.ARB1,
    "ARB 2": PlayerStatus.ARB2,
    "ARB2": PlayerStatus.ARB2,
    "ARB 3": PlayerStatus.ARB3,
    "ARB3": PlayerStatus.ARB3,
    "ARB 4": PlayerStatus.ARB3,
    "UFA": PlayerStatus.FREE_AGENT,
    "FA": PlayerStatus.FREE_AGENT,
}


# =============================================================================
# WAR CALCULATION CONSTANTS
# =============================================================================
class WARConstants:
    """League environment and FanGraphs WAR calculation constants."""

    BALLPARK_FACTORS = PARK_FACTORS_5YR

    # League offensive environment (2026 FanGraphs Guts! baseline)
    WOBA_SCALE = 1.238
    RPA = 0.118
    LG_WOBA = 0.316
    RPW = 9.822
    LG_PA = 186188
    LG_RUNS_PER_PA = 0.118
    LG_WRC_PER_PA = 0.118

    WOBA_WEIGHTS = {
        "wBB": 0.698,
        "wHBP": 0.729,
        "w1B": 0.890,
        "w2B": 1.261,
        "w3B": 1.596,
        "wHR": 2.049,
    }

    # Positional adjustments (runs per 162 games)
    POSITIONAL_ADJUSTMENTS = {
        "C": 12.5,
        "SS": 7.5,
        "2B": 2.5,
        "CF": 2.5,
        "3B": 2.5,
        "LF": -7.5,
        "RF": -7.5,
        "1B": -12.5,
        "DH": -17.5,
    }

    # Defensive spectrum drift is disabled (0.0) because marcel_fielding_projections
    # already applies cumulative defensive aging year-by-year via FIELDING_AGING_CURVE.
    DEFENSIVE_SPECTRUM_DRIFT_AGE_PIVOT = 28.0
    DEFENSIVE_SPECTRUM_DRIFT_RUNS_PER_YEAR = 0.0

    # Pitcher environment constants (aligned with official FanGraphs fWAR:
    # 2026 lgFIP = 4.16, lgRA9 = 4.54; SP replacement = 0.12 W/9IP, RP = 0.03 W/9IP)
    LG_FIP = 4.16
    LG_RA9 = 4.54
    SP_REPL_W9 = 0.12
    RP_REPL_W9 = 0.03
    REPLACEMENT_LEVEL_RUNS_200IP = 25.5
    REPLACEMENT_LEVEL_RUNS_200IP_SP = 25.5
    REPLACEMENT_LEVEL_RUNS_200IP_RP = 6.5
    DEFAULT_IP_PER_START = 5.75
    DEFAULT_IP_PER_APPEARANCE_RP = 1.0
    DEFAULT_SP_IP = 175
    DEFAULT_RP_IP = 65
    BF_PER_IP = 4.33

    TEAM_ABBREVIATIONS = {
        "Athletics": "ATH",
        "Oakland Athletics": "ATH",
        "Pittsburgh Pirates": "PIT",
        "San Diego Padres": "SD",
        "Seattle Mariners": "SEA",
        "San Francisco Giants": "SF",
        "Arizona Diamondbacks": "ARI",
        "Atlanta Braves": "ATL",
        "Baltimore Orioles": "BAL",
        "Boston Red Sox": "BOS",
        "Chicago Cubs": "CHC",
        "Chicago White Sox": "CHW",
        "Cincinnati Reds": "CIN",
        "Cleveland Guardians": "CLE",
        "Cleveland Indians": "CLE",
        "Colorado Rockies": "COL",
        "Detroit Tigers": "DET",
        "Houston Astros": "HOU",
        "Kansas City Royals": "KC",
        "Los Angeles Angels": "LAA",
        "Los Angeles Dodgers": "LAD",
        "Miami Marlins": "MIA",
        "Milwaukee Brewers": "MIL",
        "Minnesota Twins": "MIN",
        "New York Mets": "NYM",
        "New York Yankees": "NYY",
        "Philadelphia Phillies": "PHI",
        "St. Louis Cardinals": "STL",
        "Tampa Bay Rays": "TB",
        "Texas Rangers": "TEX",
        "Toronto Blue Jays": "TOR",
        "Washington Nationals": "WSH",
    }


# =============================================================================
# CONTRACT & ARBITRATION CONSTANTS
# =============================================================================
class ContractConstants:
    """CBA minimum salary and arbitration progression parameters."""

    HISTORICAL_WAR_VALUE = {
        2002: 4_800_000, 2003: 4_800_000, 2004: 4_800_000, 2005: 4_800_000,
        2006: 5_200_000, 2007: 5_700_000, 2008: 6_200_000, 2009: 6_400_000,
        2010: 6_000_000, 2011: 7_500_000, 2012: 6_500_000, 2013: 7_400_000,
        2014: 7_600_000, 2015: 8_000_000, 2016: 8_000_000, 2017: 7_900_000,
        2018: 8_000_000, 2019: 8_100_000, 2020: 7_900_000, 2021: 8_100_000,
        2022: 8_200_000, 2023: 8_500_000, 2024: 8_800_000, 2025: 9_000_000,
    }

    WAR_VALUE_DEFAULT = 9_200_000
    INFLATION_RATE = 0.04
    BASE_YEAR = 2026

    # Minimum salaries by status (2026 baseline; scaled by year when historical)
    MIN_SALARY = {
        "Pre-Arb": 780_000,
        "Arb-1": 2_000_000,
        "Arb-1 (Super 2)": 2_000_000,
        "Arb-2": 3_500_000,
        "Arb-3": 5_500_000,
        "Arb-4": 7_000_000,
    }

    # Reliever-specific arbitration floors (empirical Spotrac RP settlements are ~65% of hitter/SP tiers)
    MIN_SALARY_RP = {
        "Pre-Arb": 780_000,
        "Arb-1": 1_350_000,
        "Arb-1 (Super 2)": 1_350_000,
        "Arb-2": 2_250_000,
        "Arb-3": 3_350_000,
        "Arb-4": 4_400_000,
    }

    # Share of single-season production value paid in each arbitration tier
    # (Anchored to empirical Spotrac MLB Arb-1..Arb-4 settlements: ~18% / 28% / 42% / 52%)
    ARB_PERCENT = {
        "Arb-1": 0.18,
        "Arb-1 (Super 2)": 0.16,
        "Arb-2": 0.28,
        "Arb-3": 0.42,
        "Arb-4": 0.52,
    }

    @classmethod
    def get_war_value(cls, year: int) -> float:
        """Linear $/WAR benchmark for a given season."""
        if year in cls.HISTORICAL_WAR_VALUE:
            return float(cls.HISTORICAL_WAR_VALUE[year])
        return float(cls.WAR_VALUE_DEFAULT * ((1.0 + cls.INFLATION_RATE) ** (year - cls.BASE_YEAR)))


# =============================================================================
# MARKET VALUATION & CONSOLIDATION MODEL
# =============================================================================
class MarketValuation:
    """
    Empirically Decomposed, Sag-Free MLB Market Production Model + Package Consolidation.

    Displayed projections remain standard FanGraphs `fWAR`, while `production_value`
    prices each role using empirical 2016–2026 MLB FA market weights:
      - **Batters**: Decompose `WAR` into `Off_WAR (1.00x)` + `Pos_WAR (0.60x)` +
        `Fld_WAR (0.35x)` -> `W_econ`, priced linearly above the `0.55` waiver hurdle
        (`$8.2M/WAR`, zero `0 < x < 1` sag) plus smooth superstar convexity above `2.55 W_econ`.
      - **Starting Pitchers (`SP`)**: Linear excess WAR above `0.75` `#5/6` waiver hurdle
        with a Run-Prevention Concentration (`FIP < 4.05`) rate premium + ace convexity.
      - **Relievers (`RP`)**: Linear excess WAR above `0.35` replacement bullpen hurdle
        with a setup/closer Run-Prevention (`FIP < 3.75`) quality kicker + closer convexity.

    Multi-asset trade package consolidation (applied in /trades/analyze):
        consolidated_pos = (sum_{v_i > 0} v_i^PACKAGE_GAMMA)^(1 / PACKAGE_GAMMA)
        consolidated_surplus = consolidated_pos + sum_{v_j <= 0} v_j
    """

    BASE_YEAR = 2026
    INFLATION_RATE = 0.04
    DISCOUNT_RATE = 0.085                # Annual time-preference + contention-window discount (4.33% real vs 4.0% inflation)
    GUARANTEED_SALARY_DISCOUNT_RATE = 0.050  # Risk-free / MLB CBT deferral rate for guaranteed cash obligations (3.5% risk spread)

    # Sag-free base linear $/excess-WAR rates (2026$, calibrated to 2023-2026 FA market)
    RATE_BATTER = 6_400_000.0
    RATE_SP = 8_600_000.0
    RATE_RP = 10_500_000.0
    WAR_BETA = 1.38            # Superstar / ace convexity exponent above starter/closer pivot
    PACKAGE_GAMMA = 1.18       # Sub-additive multi-piece package norm exponent
    ROSTER_SLOT_SHADOW_COST = 500_000.0  # Marginal 26/40-man displacement cost per extra MLB piece

    # Empirical Batter Hedonic Decomposition Weights (grounded single-W_econ Sattinger-Rosen curve):
    # Positive Pos_WAR (0.72x non-C, 0.85x C) and Fld_WAR (0.55x) take the empirical market haircut;
    # negative Pos_WAR (DH/1B) and negative Fld_WAR apply an 0.80x weight.
    BATTER_OFF_WEIGHT = 1.00
    BATTER_POS_WEIGHT = 0.72
    BATTER_POS_WEIGHT_CATCHER = 0.85
    BATTER_POS_NEG_WEIGHT = 0.80
    BATTER_FLD_WEIGHT = 0.55
    BATTER_FLD_NEG_WEIGHT = 0.80
    BATTER_DEF_FALLBACK_WEIGHT = 0.64
    BATTER_DEF_NEG_FALLBACK_WEIGHT = 0.80
    # Final V3 Balanced Revenue-Neutral C^inf-Smooth Softplus Contender S-Curve (2026$):
    # Analytical integral of two-sigmoid marginal $/WAR schedule:
    #   m(u) = m0 + (m_peak - m0) * sig(k1*(u - c1)) - (m_peak - m_cap) * sig(k2*(u - c2))
    # Depth floor m0 = $1.4M-$1.5M/WAR, steep ramp across 2.0->3.5 WAR contender zone,
    # smooth bounded taper above c2 = 5.60 (Bat) / 5.25 (SP).
    SCURVE_BAT = {
        "m0": 1_500_000.0,
        "m_peak": 25_200_000.0,
        "m_cap": 14_500_000.0,
        "c1": 2.50,
        "k1": 2.55,
        "c2": 5.60,
        "k2": 1.90,
    }
    SCURVE_SP = {
        "m0": 3_800_000.0,
        "m_peak": 21_000_000.0,
        "m_cap": 12_200_000.0,
        "c1": 2.72,
        "k1": 2.45,
        "c2": 5.05,
        "k2": 1.95,
        "fip_hurdle": 2.00,
        "fip_slope": 1_200_000.0,
    }
    SCURVE_RP = {
        "m0": 1_400_000.0,
        "m_peak": 20_000_000.0,
        "m_cap": 11_500_000.0,
        "c1": 0.58,
        "k1": 6.50,
        "c2": 1.45,
        "k2": 3.20,
        "fip_ref": 3.82,
        "fip_slope": 5_500_000.0,
        "lev_gate_lo": 0.48,
        "lev_gate_span": 0.25,
    }
    SCURVE_CATCHER_C1_SHIFT = 0.35  # Primary Catcher workload-adjusted midpoint shift (~120 G / 500 PA)

    SATTINGER_BAT_BASE_RATE = 10_800_000.0
    SATTINGER_BAT_GAMMA = 1.18
    SATTINGER_THETA_CAP = 1.65  # Budget / CBT / playoff-odds saturation ceiling on marginal WTP
    # Empirical 30-team MLB payroll distribution normalized to mean = 1.0 (sorted ascending)
    SATTINGER_TEAM_THETA = (
        0.388, 0.417, 0.485, 0.502, 0.525, 0.559, 0.599, 0.639, 0.674, 0.714,
        0.754, 0.788, 0.828, 0.868, 0.902, 0.942, 0.982, 1.028, 1.073, 1.113,
        1.170, 1.227, 1.285, 1.359, 1.439, 1.530, 1.627, 1.741, 1.855, 1.998,
    )
    # Empirical 270-slot MLB starting-batter W_econ supply quantiles (p -> W_econ)
    SATTINGER_BAT_SUPPLY_P = (0.00, 0.25, 0.50, 0.75, 0.90, 0.95, 0.98, 1.00)
    SATTINGER_BAT_SUPPLY_W = (0.79, 1.16, 1.72, 2.53, 3.33, 4.03, 4.65, 8.40)
    _sattinger_bat_cache: tuple | None = None

    # Legacy alias constants kept for backward compatibility
    BATTER_STAR_PIVOT = 1.20
    BATTER_SUPER_PIVOT = 3.70
    BATTER_DEPTH_RATE = 6_500_000.0
    BATTER_STAR_RATE = 16_000_000.0
    BATTER_SUPER_RATE = 11_000_000.0

    # Empirical SP Sattinger-Rosen Scarcity-Assignment Equilibrium (150 MLB rotation slots)
    # + Run-Prevention Concentration (FIP) kicker (n=85 FA signings, 2023-2026)
    SATTINGER_SP_BASE_RATE = 10_500_000.0
    SATTINGER_SP_GAMMA = 1.13
    SATTINGER_SP_SUPPLY_P = (0.00, 0.25, 0.50, 0.75, 0.90, 0.95, 0.98, 1.00)
    SATTINGER_SP_SUPPLY_W = (1.41, 1.82, 2.20, 3.01, 3.90, 4.41, 4.91, 5.93)
    _sattinger_sp_cache: tuple | None = None
    SP_FIP_PIVOT = 4.05
    SP_FIP_SLOPE = 1_550_000.0
    TWO_WAY_SLOT_DISCOUNT = 0.75  # Roster-slot WAR hurdle reduction for true two-way (SP/DH) players
    SP_ACE_PIVOT = 1.60        # Legacy alias
    SP_ACE_RATE = 2_000_000.0
    SP_ACE_BETA = 1.30

    # Empirical RP Setup/Closer Run-Prevention Quality & Closer Convexity (calibrated to ~$16M All-Star / ~$24M elite closer)
    RP_FIP_PIVOT = 3.82
    RP_FIP_BONUS = 7_500_000.0
    RP_CLOSER_PIVOT = 0.85     # Excess WAR above ~1.45 WAR elite closer tier
    RP_CLOSER_RATE = 1_500_000.0
    RP_CLOSER_BETA = 1.25

    # Full 26-man MLB roster-slot starter/waiver hurdle (WORP) on the FanGraphs fWAR scale:
    WORP_HURDLE_FULL = {
        "Batter": 1.35,
        "SP": 0.95,
        "RP": 0.60,
    }
    WORP_HURDLE_CATCHER = 1.10  # Primary Catcher workload-adjusted roster hurdle (~120 G / 500 PA)

    _calibration_loaded = False

    @classmethod
    def load_calibration(cls, force: bool = False) -> dict:
        """Load empirical calibration parameters from valuation_calibration.json if present."""
        if cls._calibration_loaded and not force:
            return cls.current_parameters()

        cal_path = Paths.VALUATION_CALIBRATION_FILE
        if cal_path.exists():
            try:
                with open(cal_path, "r", encoding="utf-8") as f:
                    cal = json.load(f)
                cls.RATE_BATTER = float(cal.get("rate_batter", cls.RATE_BATTER))
                cls.RATE_SP = float(cal.get("rate_sp", cls.RATE_SP))
                cls.RATE_RP = float(cal.get("rate_rp", cls.RATE_RP))
                cls.WAR_BETA = float(cal.get("war_beta", cls.WAR_BETA))
                cls.DISCOUNT_RATE = float(cal.get("discount_rate", cls.DISCOUNT_RATE))
                cls.PACKAGE_GAMMA = float(cal.get("package_gamma", cls.PACKAGE_GAMMA))
                if "prospect_scale" in cal:
                    ProspectValuationConfig.PROSPECT_SCALE = float(cal["prospect_scale"])
                logger.info(
                    "Loaded calibrated V2 valuation parameters from %s "
                    "(Batter=$%.2fM, SP=$%.2fM, RP=$%.2fM, beta=%.3f, r=%.3f, gamma=%.2f)",
                    cal_path.name,
                    cls.RATE_BATTER / 1e6,
                    cls.RATE_SP / 1e6,
                    cls.RATE_RP / 1e6,
                    cls.WAR_BETA,
                    cls.DISCOUNT_RATE,
                    cls.PACKAGE_GAMMA,
                )
            except Exception as exc:
                logger.warning("Could not load %s (%s) — using defaults", cal_path, exc)

        cls._calibration_loaded = True
        return cls.current_parameters()

    @classmethod
    def current_parameters(cls) -> dict:
        return {
            "rate_batter": cls.RATE_BATTER,
            "rate_sp": cls.RATE_SP,
            "rate_rp": cls.RATE_RP,
            "war_beta": cls.WAR_BETA,
            "discount_rate": cls.DISCOUNT_RATE,
            "inflation_rate": cls.INFLATION_RATE,
            "package_gamma": cls.PACKAGE_GAMMA,
            "prospect_scale": ProspectValuationConfig.PROSPECT_SCALE,
        }

    @classmethod
    def role_rate(cls, player_role: str | None) -> float:
        cls.load_calibration()
        role_upper = str(player_role or "Batter").strip().upper()
        if role_upper == "SP":
            return cls.RATE_SP
        if role_upper == "RP":
            return cls.RATE_RP
        return cls.RATE_BATTER

    @classmethod
    def roster_hurdle(cls, player_role: str | None, pt_share: float = 1.0) -> float:
        """Return the full 26-man roster-slot waiver WAR hurdle W_slot (no part-time discount)."""
        role_upper = str(player_role or "Batter").strip().upper()
        if role_upper == "RP":
            return float(cls.WORP_HURDLE_FULL["RP"])
        if role_upper == "SP":
            return float(cls.WORP_HURDLE_FULL["SP"])
        return float(cls.WORP_HURDLE_FULL["Batter"])

    @classmethod
    def sattinger_batter_curve(cls) -> tuple:
        """
        Return precomputed `(ex_grid, val_grid)` lookup arrays for the Sattinger (1993) /
        Rosen (1981) scarcity-assignment equilibrium batter production value above `w_slot`.
        """
        if cls._sattinger_bat_cache is None:
            import numpy as _np
            w_slot = float(cls.WORP_HURDLE_FULL["Batter"])
            ex_grid = _np.linspace(0.0, 14.0, 1401)
            dw = float(ex_grid[1] - ex_grid[0])
            w_grid = w_slot + ex_grid
            p_grid = _np.interp(
                w_grid,
                _np.asarray(cls.SATTINGER_BAT_SUPPLY_W, dtype=float),
                _np.asarray(cls.SATTINGER_BAT_SUPPLY_P, dtype=float),
                left=0.0,
                right=1.0,
            )
            th_arr = _np.minimum(_np.asarray(cls.SATTINGER_TEAM_THETA, dtype=float), float(cls.SATTINGER_THETA_CAP))
            th_grid = _np.interp(p_grid, _np.linspace(0.0, 1.0, len(th_arr)), th_arr)
            rates = float(cls.SATTINGER_BAT_BASE_RATE) * (th_grid ** float(cls.SATTINGER_BAT_GAMMA))
            # Trapezoidal cumulative integral anchored at 0 when ex == 0
            val_grid = _np.zeros_like(ex_grid)
            val_grid[1:] = _np.cumsum(0.5 * (rates[:-1] + rates[1:]) * dw)
            top_slope = float(rates[-1])
            cls._sattinger_bat_cache = (ex_grid, val_grid, top_slope)
        return cls._sattinger_bat_cache

    @classmethod
    def sattinger_sp_curve(cls) -> tuple:
        """
        Return precomputed `(ex_grid, val_grid, top_slope)` lookup arrays for the
        Sattinger (1993) / Rosen (1981) scarcity-assignment equilibrium SP production value.
        """
        if cls._sattinger_sp_cache is None:
            import numpy as _np
            w_slot = float(cls.WORP_HURDLE_FULL["SP"])
            ex_grid = _np.linspace(0.0, 12.0, 1201)
            dw = float(ex_grid[1] - ex_grid[0])
            w_grid = w_slot + ex_grid
            p_grid = _np.interp(
                w_grid,
                _np.asarray(cls.SATTINGER_SP_SUPPLY_W, dtype=float),
                _np.asarray(cls.SATTINGER_SP_SUPPLY_P, dtype=float),
                left=0.0,
                right=1.0,
            )
            th_arr = _np.minimum(_np.asarray(cls.SATTINGER_TEAM_THETA, dtype=float), float(cls.SATTINGER_THETA_CAP))
            th_grid = _np.interp(p_grid, _np.linspace(0.0, 1.0, len(th_arr)), th_arr)
            rates = float(cls.SATTINGER_SP_BASE_RATE) * (th_grid ** float(cls.SATTINGER_SP_GAMMA))
            val_grid = _np.zeros_like(ex_grid)
            val_grid[1:] = _np.cumsum(0.5 * (rates[:-1] + rates[1:]) * dw)
            top_slope = float(rates[-1])
            cls._sattinger_sp_cache = (ex_grid, val_grid, top_slope)
        return cls._sattinger_sp_cache

    @staticmethod
    def scurve_value(w, m0: float, m_peak: float, m_cap: float, c1, k1: float, c2: float, k2: float):
        """
        Exact vectorized closed-form integral of the two-sigmoid marginal $/WAR schedule
        (C^infinity smooth, anchored at V(0) = 0):
            F(w) = m0 * w + ((m_peak - m0)/k1) * softplus(k1*(w - c1))
                          - ((m_peak - m_cap)/k2) * softplus(k2*(w - c2))
        """
        import numpy as _np
        w_pos = _np.maximum(w, 0.0)
        t1 = (m_peak - m0) * (_np.logaddexp(0.0, k1 * (w_pos - c1)) / k1 - _np.logaddexp(0.0, -k1 * c1) / k1)
        t2 = (m_peak - m_cap) * (_np.logaddexp(0.0, k2 * (w_pos - c2)) / k2 - _np.logaddexp(0.0, -k2 * c2) / k2)
        return m0 * w_pos + t1 - t2

    @classmethod
    def min_salary_for_year(cls, year: int) -> float:
        yr = int(year)
        if yr in HistorySettings.HISTORICAL_MIN_SALARY:
            return float(HistorySettings.HISTORICAL_MIN_SALARY[yr])
        return float(ContractConstants.MIN_SALARY["Pre-Arb"] * ((1.0 + cls.INFLATION_RATE) ** (yr - cls.BASE_YEAR)))

    @classmethod
    def calculate_production_value(
        cls,
        war: float,
        year: int,
        player_role: str = "Batter",
        pt_share: float = 1.0,
        season_fraction: float = 1.0,
        fld: float | None = None,
        pos: float | None = None,
        def_val: float | None = None,
        fip: float | None = None,
        **kwargs,
    ) -> float:
        """
        Convert single-season WAR (plus optional Batter `fld`/`pos`/`def_val` or
        Pitcher `fip` components) into nominal year-specific production dollars
        using the sag-free, empirically decomposed MLB market curve.
        """
        cls.load_calibration()
        if war is None or (isinstance(war, float) and math.isnan(war)):
            return 0.0
        sf = float(max(0.0, min(1.0, season_fraction)))
        if sf <= 1e-6:
            return 0.0

        role_u = str(player_role or "Batter").strip().upper()
        w = float(war)
        tw_slot_disc = float(kwargs.get("two_way_slot_discount", 0.0) or 0.0)
        w_slot = max(0.0, cls.roster_hurdle(player_role, pt_share=pt_share) - tw_slot_disc) * sf
        s_min = cls.min_salary_for_year(int(year)) * sf
        inflation = (1.0 + cls.INFLATION_RATE) ** (int(year) - cls.BASE_YEAR)

        if role_u not in ("SP", "RP"):
            # Grounded single-W_econ Sattinger-Rosen Batter Pricing:
            # Positive Pos_WAR (0.72x non-C, 0.85x C) / Fld_WAR (0.55x); negative Pos/Fld (0.80x).
            pos_str = str(kwargs.get("position") or "").strip().upper()
            is_c = pos_str == "C"
            if is_c:
                w_slot = max(0.0, float(cls.WORP_HURDLE_CATCHER) - tw_slot_disc) * sf
            pos_w_pos = float(cls.BATTER_POS_WEIGHT_CATCHER if is_c else cls.BATTER_POS_WEIGHT)
            rpw = float(WARConstants.RPW)
            has_fld = fld is not None and not (isinstance(fld, float) and math.isnan(fld))
            has_pos = pos is not None and not (isinstance(pos, float) and math.isnan(pos))
            has_def = def_val is not None and not (isinstance(def_val, float) and math.isnan(def_val))
            if has_fld and (has_pos or has_def):
                fld_w = float(fld) / rpw
                pos_w = (float(def_val) - float(fld)) / rpw if has_def else float(pos) / rpw
                off_w = w - fld_w - pos_w
                w_econ = (
                    off_w
                    + pos_w_pos * max(pos_w, 0.0)
                    + cls.BATTER_POS_NEG_WEIGHT * min(pos_w, 0.0)
                    + cls.BATTER_FLD_WEIGHT * max(fld_w, 0.0)
                    + cls.BATTER_FLD_NEG_WEIGHT * min(fld_w, 0.0)
                )
            elif has_def:
                def_w = float(def_val) / rpw
                w_econ = (
                    (w - def_w)
                    + cls.BATTER_DEF_FALLBACK_WEIGHT * max(def_w, 0.0)
                    + cls.BATTER_DEF_NEG_FALLBACK_WEIGHT * min(def_w, 0.0)
                )
            else:
                w_econ = w

            # Genuinely sub-replacement 1B/DH bats (total WAR <= 0.35) never get lifted above
            # replacement solely by dampening their negative positional adjustment.
            if w <= 0.35 * sf:
                w_econ = min(w_econ, w)

            if w_econ <= 0.0:
                return 0.0
            w_ann = w_econ / sf
            bp = cls.SCURVE_BAT
            if tw_slot_disc > 0.0:
                c1_eff = bp["c1"] - tw_slot_disc
            elif is_c:
                c1_eff = bp["c1"] - cls.SCURVE_CATCHER_C1_SHIFT
            else:
                c1_eff = bp["c1"]
            val_ann = float(cls.scurve_value(
                w_ann, bp["m0"], bp["m_peak"], bp["m_cap"],
                c1_eff, bp["k1"], bp["c2"], bp["k2"],
            ))
            return float(sf * val_ann * inflation)

        if w <= 0.0:
            return 0.0
        has_fip = fip is not None and not (isinstance(fip, float) and math.isnan(fip))

        if role_u == "SP":
            w_ann = w / sf
            sp_p = cls.SCURVE_SP
            c1_eff = sp_p["c1"] - tw_slot_disc
            val_base = float(cls.scurve_value(
                w_ann, sp_p["m0"], sp_p["m_peak"], sp_p["m_cap"],
                c1_eff, sp_p["k1"], sp_p["c2"], sp_p["k2"],
            ))
            fip_gap = max(0.0, min(1.85, cls.SP_FIP_PIVOT - float(fip))) if has_fip else 0.0
            fip_ex = max(0.0, w_ann - sp_p["fip_hurdle"])
            fip_scale = float(kwargs.get("fip_kicker_scale", 1.0))
            val_ann = val_base + sp_p["fip_slope"] * fip_gap * fip_ex * fip_scale
            return float(sf * val_ann * inflation)

        # RP: Rate-Weighted Leverage-Adjusted C-infinity softplus S-Curve + gated FIP dominance kicker.
        # MLB pays for per-inning leverage scarcity (WAR/60 & FIP), not bulk mop-up innings:
        #   w_eff = max(w_ann, 0) * (60 / clip(ip_ann, 30, 95)) ** 0.70
        # For multi-inning swingmen (4 <= GS < 10), blend SP (unscaled w_ann) and RP curves by sp_w = clip(GS / 15, 0, 1).
        w_ann = w / sf
        ip_val = kwargs.get("ip", None)
        if ip_val is not None and not (isinstance(ip_val, float) and math.isnan(ip_val)) and float(ip_val) > 0.0:
            ip_ann = float(ip_val) / sf
            ip_clamped = max(30.0, min(95.0, ip_ann))
            w_eff = max(w_ann, 0.0) * ((60.0 / ip_clamped) ** 0.70)
        else:
            w_eff = max(w_ann, 0.0)
        rp_p = cls.SCURVE_RP
        val_rp_base = float(cls.scurve_value(
            w_eff, rp_p["m0"], rp_p["m_peak"], rp_p["m_cap"],
            rp_p["c1"], rp_p["k1"], rp_p["c2"], rp_p["k2"],
        ))
        fip_gap = max(0.0, min(1.60, rp_p["fip_ref"] - float(fip))) if has_fip else 0.0
        lev_gate = max(0.0, min(1.0, (w_eff - rp_p["lev_gate_lo"]) / rp_p["lev_gate_span"]))
        val_rp_ann = val_rp_base + rp_p["fip_slope"] * fip_gap * lev_gate
        gs_val = kwargs.get("gs", None)
        if gs_val is not None and not (isinstance(gs_val, float) and math.isnan(gs_val)) and float(gs_val) >= 4.0:
            sp_w = min(1.0, max(0.0, float(gs_val) / 15.0))
            sp_p = cls.SCURVE_SP
            val_sp_base = float(cls.scurve_value(
                w_ann, sp_p["m0"], sp_p["m_peak"], sp_p["m_cap"],
                sp_p["c1"], sp_p["k1"], sp_p["c2"], sp_p["k2"],
            ))
            sp_fip_gap = max(0.0, min(1.85, cls.SP_FIP_PIVOT - float(fip))) if has_fip else 0.0
            sp_fip_ex = max(0.0, w_ann - sp_p["fip_hurdle"])
            val_sp_ann = val_sp_base + sp_p["fip_slope"] * sp_fip_gap * sp_fip_ex
            val_ann = sp_w * val_sp_ann + (1.0 - sp_w) * val_rp_ann
        else:
            val_ann = val_rp_ann
        return float(sf * val_ann * inflation)

    # Alias for callers transitioning from MarketValuation.calculate_value
    @classmethod
    def calculate_value(cls, war: float, year: int, position_group: str = "Batter", **kwargs) -> float:
        return cls.calculate_production_value(war=war, year=year, player_role=position_group)

    @classmethod
    def consolidate_package(cls, asset_values: list[float]) -> tuple[float, float, float]:
        """
        Consolidate a package of trade assets using the sub-additive L_gamma norm.

        Positive-surplus assets combine sub-linearly (so 4 depth pieces cannot
        buy 1 superstar), while negative-surplus salary dumps subtract linearly.

        Returns:
            (consolidated_surplus, raw_surplus_sum, consolidation_penalty)
        """
        cls.load_calibration()
        clean_vals = [float(v) for v in asset_values if v is not None and not math.isnan(float(v))]
        if not clean_vals:
            return 0.0, 0.0, 0.0

        raw_sum = sum(clean_vals)
        positives = [v for v in clean_vals if v > 0.0]
        negatives = [v for v in clean_vals if v <= 0.0]

        if len(positives) <= 1:
            pos_consolidated = sum(positives)
        else:
            gamma = max(1.0, cls.PACKAGE_GAMMA)
            pos_consolidated = sum(v ** gamma for v in positives) ** (1.0 / gamma)

        consolidated = pos_consolidated + sum(negatives)
        penalty = consolidated - raw_sum  # <= 0 when >1 positive assets
        return float(consolidated), float(raw_sum), float(penalty)


# =============================================================================
# MONTE CARLO SIMULATION SETTINGS
# =============================================================================
class MonteCarloConfig:
    """Parameters for the vectorized career-path Monte Carlo trade valuation engine."""

    N_SIMS = 1000
    SEED = 42

    # Year-to-year AR(1) persistence of talent/health shocks
    AR1_RHO = 0.75

    # Annual WAR shock standard deviation (established full-time MLB player;
    # scaled proportionally to each role's full-season fWAR range)
    SIGMA_ESTABLISHED = {
        "Batter": 1.15,
        "SP": 1.20,
        "RP": 0.42,
    }

    # Do NOT inflate Gaussian upside shock variance on unproven rookies (which previously
    # manufactured phantom call-option value via non-tender floors); epistemic uncertainty
    # is instead priced via endogenous washout & certainty-equivalent risk aversion below.
    SIGMA_ROOKIE_MULTIPLIER = 1.00
    STABILIZATION_VOLUME = {
        "Batter": 600.0,   # Career MLB PA
        "SP": 150.0,       # Career MLB IP
        "RP": 70.0,        # Career MLB IP
    }

    # Epistemic ambiguity scale (career MLB PA / IP) for certainty-equivalent risk aversion
    # & CAPM risk-adjusted discounting: unproven_w = exp(-career_vol / EPISTEMIC_VOLUME[role])
    EPISTEMIC_VOLUME = {
        "Batter": 1000.0,
        "SP": 240.0,
        "RP": 100.0,
    }
    BASE_RISK_AVERSION = 0.04      # Mild baseline GM aversion to downside NPV volatility
    EPISTEMIC_RISK_AVERSION = 0.10 # Capped downside semideviation discount for unproven talent (max lambda = 0.14)
    EPISTEMIC_RATE_SPREAD = {      # Flat r_prod = 8.0% across all players (epistemic risk priced once in MC + lambda)
        "Batter": 0.00,
        "SP": 0.00,
        "RP": 0.00,
    }

    # Endogenous pathwise playing-time washout on non-guaranteed years (t >= 1):
    # sub-regular realized seasons decay future opportunity share (matching empirical 54-60% rookie washout)
    ENDOGENOUS_PT_WAR_THRESH = {
        "Batter": 1.15,
        "SP": 1.15,
        "RP": 0.40,
    }

    # Career volume below which recent ranked prospects blend smoothly with
    # their pre-debut scouting distribution (w_MLB = clip(c_vol / thresh, 0.0, 1.0))
    ROOKIE_PROSPECT_BLEND_VOLUME = {
        "Batter": 600.0,   # Career MLB PA (includes signed rookies via gross-PV production anchor)
        "SP": 160.0,       # Career MLB IP (~1 full starter season, matching 600 PA for batters)
        "RP": 40.0,        # Career MLB IP
    }

    # Default buyout cost as a fraction of option salary when buyout is unspecified
    OPTION_BUYOUT_FRACTION = 0.10


# =============================================================================
# UNIFIED PRE-DEBUT PROSPECT VALUATION SETTINGS
# =============================================================================
class ProspectValuationConfig:
    """Single source of truth for pre-debut (0 MLB game) prospect trade values."""

    BASE_YEAR = 2026
    PROSPECT_SCALE = 1.0       # Global calibration scalar tuned by calibrate_valuation.py

    # Expected NPV surplus in BASE_YEAR (2026) dollars for an MLB-ready Batter
    # calibrated to MLB.com Pipeline's empirical FV grade percentiles
    # (~18 FV 60+, ~82 FV 55s in Top-100, ~131 FV 50s in #101-230, ~252 FV 45s, ~416 FV 40s).
    FV_BASE_VALUES: dict[int, float] = {
        80: 120_000_000.0,
        75: 98_000_000.0,
        70: 78_000_000.0,
        65: 56_000_000.0,
        60: 38_000_000.0,
        55: 19_000_000.0,
        50: 8_500_000.0,
        45: 3_500_000.0,
        40: 1_200_000.0,
        35: 400_000.0,
        30: 150_000.0,
    }

    # Top-100 rank bonus: smooth decay from 1.35x (#1 overall) to 1.00x (#100)
    TOP100_MAX_BONUS = 1.35
    TOP100_MIN_BONUS = 1.00

    # Role multiplier reflecting pitcher UCL / attrition risk ("TINSTAAPP")
    ROLE_MULTIPLIER = {
        "Batter": 1.00,
        "SP": 0.78,
        "RP": 0.55,
    }

    # Expected years to MLB arrival by minor-league level when explicit ETA is absent
    LEVEL_ETA_YEARS = {
        "MLB": 0.0,
        "AAA": 0.3,
        "AA": 1.2,
        "A+": 2.2,
        "HIGH-A": 2.2,
        "A": 3.0,
        "LOW-A": 3.0,
        "A-": 3.5,
        "ROK": 4.0,
        "CPX": 4.0,
        "DSL": 4.5,
    }

    # Bounded MiLB age-adjusted performance modifier [min, max]
    PERF_MODIFIER_BOUNDS = (0.85, 1.15)

    # Prospect recency window (years) when checking recent scouting pedigree
    RECENCY_YEARS = 3


# =============================================================================
# PIPELINE & HISTORICAL SETTINGS
# =============================================================================
class PipelineSettings:
    """Settings controlling pipeline execution."""

    PREDICTION_YEARS = range(2026, 2031)
    CURRENT_YEAR = 2026
    APPLY_PARK_FACTORS = True
    FAIL_ON_MISSING_DATA = False
    LOG_UNMATCHED_PLAYERS = True
    EXPORT_INTERMEDIATE_FILES = False
    VERBOSE_OUTPUT = True


class HistorySettings:
    """Settings for the 2014-2026 historical trade-value snapshot builder."""

    CUTOFF_START = 2013
    CUTOFF_END = 2025
    SNAPSHOT_LAG = 1
    PROJECTION_HORIZON = 15
    SERVICE_TIME_FA = 6

    HISTORICAL_MIN_SALARY = {
        2014: 500_000, 2015: 507_500, 2016: 507_500, 2017: 535_000,
        2018: 545_000, 2019: 555_000, 2020: 563_500, 2021: 570_500,
        2022: 700_000, 2023: 720_000, 2024: 740_000, 2025: 760_000,
        2026: 780_000,
    }

    ZERO_VALUE_TYPES = {"elected_fa", "released", "designated"}
    CONTRACT_TYPES = {"fa_signing", "extension", "signing"}


# =============================================================================
# UNIFIED CONFIG CLASS
# =============================================================================
class Config:
    """Unified access point for all valuation configuration."""

    Paths = Paths
    Columns = Columns
    PlayerStatus = PlayerStatus
    StatusMappings = STATUS_MAPPINGS
    WAR = WARConstants
    Contracts = ContractConstants
    Market = MarketValuation
    MonteCarlo = MonteCarloConfig
    Prospects = ProspectValuationConfig
    Pipeline = PipelineSettings
    History = HistorySettings
    logger = logger


# Module-level convenience exports
ROOT_DIR = Paths.ROOT_DIR
DATA_DIR = Paths.DATA_DIR
PIPELINE_DIR = Paths.PIPELINE_DIR
HISTORIC_MLB_DIR = Paths.HISTORIC_MLB_DIR
SALARY_DIR = Paths.SALARY_DIR
GENERATED_DIR = Paths.GENERATED_DIR
OUTPUT_DIR = Paths.OUTPUT_DIR

PREDICTION_YEARS = PipelineSettings.PREDICTION_YEARS
HITTER_COLUMNS = Columns.HITTER_COLUMNS
PITCHER_COLUMNS = Columns.PITCHER_COLUMNS

BALLPARK_FACTORS = WARConstants.BALLPARK_FACTORS
WOBA_SCALE = WARConstants.WOBA_SCALE
RPA = WARConstants.RPA
LG_WOBA = WARConstants.LG_WOBA
RPW = WARConstants.RPW
LG_FIP = WARConstants.LG_FIP

WAR_VALUE = ContractConstants.WAR_VALUE_DEFAULT
HISTORICAL_WAR_VALUE = ContractConstants.HISTORICAL_WAR_VALUE
get_war_value = ContractConstants.get_war_value
ensure_directories = Paths.ensure_directories
