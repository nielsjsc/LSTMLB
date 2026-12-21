"""
Canonical Team Code Normalization & Prospect Scouting Lookup (Pure mlbam_id)
=============================================================================
Replaces the legacy FanGraphs ID crosswalk module. Every player across the
entire codebase is keyed natively by integer ``mlbam_id``.
"""
from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Dict, Optional

import pandas as pd

logger = logging.getLogger(__name__)

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
_DATA_DIR = _PROJECT_ROOT / "data"
_PROSPECT_CSV = _DATA_DIR / "prospect_data" / "prospects_2014_2026_with_top100.csv"

CANONICAL_TEAM_CODES: Dict[str, str] = {
    "ARI": "ARI", "AZ": "ARI", "DIAMONDBACKS": "ARI", "DBACKS": "ARI", "ARIZONA DIAMONDBACKS": "ARI",
    "ATL": "ATL", "BRAVES": "ATL", "ATLANTA BRAVES": "ATL",
    "ATH": "ATH", "OAK": "ATH", "ATHLETICS": "ATH", "OAKLAND ATHLETICS": "ATH",
    "BAL": "BAL", "ORIOLES": "BAL", "BALTIMORE ORIOLES": "BAL",
    "BOS": "BOS", "RED SOX": "BOS", "RED-SOX": "BOS", "REDSOX": "BOS", "BOSTON RED SOX": "BOS",
    "CHC": "CHC", "CUBS": "CHC", "CHICAGO CUBS": "CHC",
    "CHW": "CHW", "CWS": "CHW", "WHITE SOX": "CHW", "WHITE-SOX": "CHW", "WHITESOX": "CHW", "CHICAGO WHITE SOX": "CHW",
    "CIN": "CIN", "REDS": "CIN", "CINCINNATI REDS": "CIN",
    "CLE": "CLE", "GUARDIANS": "CLE", "INDIANS": "CLE", "CLEVELAND GUARDIANS": "CLE", "CLEVELAND INDIANS": "CLE",
    "COL": "COL", "ROCKIES": "COL", "COLORADO ROCKIES": "COL",
    "DET": "DET", "TIGERS": "DET", "DETROIT TIGERS": "DET",
    "HOU": "HOU", "ASTROS": "HOU", "HOUSTON ASTROS": "HOU",
    "KC": "KC", "KCR": "KC", "ROYALS": "KC", "KCROYALS": "KC", "KANSAS CITY ROYALS": "KC",
    "LAA": "LAA", "ANA": "LAA", "CAL": "LAA", "ANGELS": "LAA", "LOS ANGELES ANGELS": "LAA",
    "LAD": "LAD", "LA": "LAD", "DODGERS": "LAD", "LOS ANGELES DODGERS": "LAD",
    "MIA": "MIA", "FLA": "MIA", "MARLINS": "MIA", "MIAMI MARLINS": "MIA", "FLORIDA MARLINS": "MIA",
    "MIL": "MIL", "BREWERS": "MIL", "MILWAUKEE BREWERS": "MIL",
    "MIN": "MIN", "TWINS": "MIN", "MINNESOTA TWINS": "MIN",
    "NYM": "NYM", "METS": "NYM", "NEW YORK METS": "NYM",
    "NYY": "NYY", "YANKEES": "NYY", "NEW YORK YANKEES": "NYY",
    "PHI": "PHI", "PHILLIES": "PHI", "PHILADELPHIA PHILLIES": "PHI",
    "PIT": "PIT", "PIRATES": "PIT", "PITTSBURGH PIRATES": "PIT",
    "SD": "SD", "SDP": "SD", "PADRES": "SD", "SDPADRES": "SD", "SAN DIEGO PADRES": "SD",
    "SEA": "SEA", "MARINERS": "SEA", "SEATTLE MARINERS": "SEA",
    "SF": "SF", "SFG": "SF", "GIANTS": "SF", "SFGIANTS": "SF", "SAN FRANCISCO GIANTS": "SF",
    "STL": "STL", "CARDINALS": "STL", "ST. LOUIS CARDINALS": "STL", "ST LOUIS CARDINALS": "STL",
    "TB": "TB", "TBR": "TB", "TBD": "TB", "RAYS": "TB", "TAMPA BAY RAYS": "TB",
    "TEX": "TEX", "RANGERS": "TEX", "TEXAS RANGERS": "TEX",
    "TOR": "TOR", "BLUE JAYS": "TOR", "BLUE-JAYS": "TOR", "BLUEJAYS": "TOR", "TORONTO BLUE JAYS": "TOR",
    "WSH": "WSH", "WSN": "WSH", "WAS": "WSH", "MON": "WSH", "NATIONALS": "WSH", "WASHINGTON NATIONALS": "WSH",
    "FA": "FA", "UFA": "FA", "FREE AGENT": "FA", "- - -": "FA", "---": "FA", "": "FA",
}

_URL_MLBAM_RE = re.compile(r"-(\d{5,7})(?:$|[/?#])")


def normalize_team_code(team: object, default: str = "FA") -> str:
    """Normalize any team name, slug, or abbreviation to a canonical 2/3-letter MLB code."""
    if team is None or (isinstance(team, float) and pd.isna(team)):
        return default
    cleaned = str(team).strip().upper()
    if not cleaned or cleaned in ("NAN", "NONE"):
        return default
    return CANONICAL_TEAM_CODES.get(cleaned, cleaned[:3] if len(cleaned) >= 2 else default)


def normalize_team_display(team: object, default: str = "FA") -> str:
    """Normalize team code while preserving multi-team historical splits like ``'CHC/NYM'``."""
    if team is None or (isinstance(team, float) and pd.isna(team)):
        return default
    cleaned = str(team).strip().upper()
    if not cleaned or cleaned in ("NAN", "NONE"):
        return default
    if "/" in cleaned:
        parts = [normalize_team_code(p, default="") for p in cleaned.split("/")]
        parts = [p for p in parts if p]
        # Deduplicate while preserving chronological order
        dedup = list(dict.fromkeys(parts))
        return "/".join(dedup) if dedup else default
    return normalize_team_code(cleaned, default=default)


def extract_mlbam_from_url(url: object) -> Optional[int]:
    """Extract integer ``mlbam_id`` from an MLB.com prospect URL."""
    if url is None or not isinstance(url, str) or pd.isna(url):
        return None
    match = _URL_MLBAM_RE.search(url.strip())
    return int(match.group(1)) if match else None


def parse_fv_grade(fv_raw: object) -> Optional[float]:
    """Parse an FV grade string/number (handling ``'55+' -> 57.5``)."""
    if fv_raw is None or (isinstance(fv_raw, float) and pd.isna(fv_raw)):
        return None
    text = str(fv_raw).strip()
    if not text or text.lower() == "nan":
        return None
    has_plus = "+" in text
    try:
        base = float(text.replace("+", ""))
        return base + (2.5 if has_plus else 0.0)
    except ValueError:
        return None


def load_recent_prospect_info(
    as_of_year: int,
    recency_years: int = 3,
) -> Dict[int, dict]:
    """Load each recent prospect's latest scouting record keyed natively by ``mlbam_id``.

    Only includes rankings published in ``[as_of_year - recency_years, as_of_year]``
    (preventing future leakage during historical backtests).
    """
    if not _PROSPECT_CSV.exists():
        return {}

    df = pd.read_csv(_PROSPECT_CSV, low_memory=False)
    df["year"] = pd.to_numeric(df["year"], errors="coerce")
    df = df.dropna(subset=["year"])
    df["year"] = df["year"].astype(int)

    min_year = as_of_year - recency_years
    df = df[(df["year"] >= min_year) & (df["year"] <= as_of_year)].copy()
    if df.empty:
        return {}

    if "mlbam_id" in df.columns:
        df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce")
        if "prospect_url" in df.columns:
            df["mlbam_id"] = df["mlbam_id"].fillna(df["prospect_url"].apply(extract_mlbam_from_url))
    elif "prospect_url" in df.columns:
        df["mlbam_id"] = df["prospect_url"].apply(extract_mlbam_from_url)
    else:
        return {}

    df = df.dropna(subset=["mlbam_id"]).copy()
    df["mlbam_id"] = df["mlbam_id"].astype(int)
    df = df.sort_values("year", ascending=True)

    result: Dict[int, dict] = {}
    for _, row in df.iterrows():
        mid = int(row["mlbam_id"])
        fv_col = "grade_overall" if "grade_overall" in df.columns else "FV"
        fv = parse_fv_grade(row.get(fv_col))
        top_100 = pd.to_numeric(row.get("top_100", row.get("Top_100")), errors="coerce")
        result[mid] = {
            "mlbam_id": mid,
            "name": str(row.get("name", row.get("Name", "")) or ""),
            "year": int(row["year"]),
            "fv": fv,
            "top_100": int(top_100) if pd.notna(top_100) else None,
            "position": str(row.get("position", row.get("Pos", "")) or ""),
            "team": normalize_team_code(row.get("organization", row.get("Team", ""))),
            "hit": parse_fv_grade(row.get("grade_hit")),
            "power": parse_fv_grade(row.get("grade_power")),
            "run": parse_fv_grade(row.get("grade_run")),
            "field": parse_fv_grade(row.get("grade_field")),
            "arm": parse_fv_grade(row.get("grade_arm")),
        }
    return result
