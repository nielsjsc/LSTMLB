"""
Historical player endpoints.

Serves career data for all 13,000+ players in FanGraphs data (1950-2025).
Data is loaded from the *historical_players* DB table (populated by
``data_loader.init_db``).  The old in-memory JSON cache is no longer used
at runtime — salary-augmented JSON is ingested once into the DB.

NOTE: The ``_load_historical`` and salary-loading helpers below are kept
for use by the **ingestion script** (``data_loader.py``) and by the
trade-WAR augmentation.  They are NOT called by any endpoint.
"""

import csv as _csv
import json
import time
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from typing import Any, Dict, List, Optional
import logging

from app.database import get_db
from app.models.historical import HistoricalPlayer

logger = logging.getLogger(__name__)
router = APIRouter()

# ── Salary data (single canonical source: universal_salary.csv) ──────────
_PROJECT_ROOT = Path(__file__).resolve().parents[4]  # LSTMLB
_HIST_FILE = _PROJECT_ROOT / "data" / "generated" / "historical_players" / "historical_players.json"
_UNIVERSAL_SALARY_FILE = _PROJECT_ROOT / "data" / "salary" / "universal_salary.csv"


# ═══════════════════════════════════════════════════════════════════════════
# Ingestion helpers (called by data_loader and trade augmentation only)
# ═══════════════════════════════════════════════════════════════════════════

# In-memory caches — populated ONLY during ingestion / trade augmentation.
_hist_data: Optional[Dict[str, Any]] = None
_players: Dict[str, Any] = {}
_mlbam_to_idfg: Dict[str, int] = {}
_name_index: List[Dict[str, Any]] = []

# Salary cache (lazily loaded)
_universal_salary_cache: Optional[Dict[tuple, int]] = None


_SALARY_FIRST_ALIASES: Dict[str, tuple[str, ...]] = {
    "enrique": ("kike",), "kike": ("enrique",),
    "michael": ("mike",), "mike": ("michael",),
    "matthew": ("matt",), "matt": ("matthew",),
    "nicholas": ("nick",), "nick": ("nicholas",),
    "zachary": ("zach",), "zach": ("zachary",),
    "peter": ("pete",), "pete": ("peter",),
    "giovanny": ("gio",), "gio": ("giovanny",),
    "jasrado": ("jazz",), "jazz": ("jasrado",),
    "daniel": ("dan", "danny"), "dan": ("daniel",), "danny": ("daniel",),
    "joshua": ("josh",), "josh": ("joshua",),
    "jacob": ("jake",), "jake": ("jacob",),
    "jonathan": ("jon",), "jon": ("jonathan",),
    "christopher": ("chris",), "chris": ("christopher",),
}


def _salary_name_variants(raw_name: str) -> List[str]:
    """Generate normalized ASCII/suffix/hyphen/nickname variants for salary matching."""
    import unicodedata
    s = (raw_name or "").strip().lower()
    if not s:
        return []
    ascii_s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode("ascii")
    ascii_s = " ".join(ascii_s.replace(".", "").split())
    variants = {s, ascii_s}
    # Strip trailing Jr/Sr/II/III
    parts = ascii_s.split()
    if len(parts) >= 3 and parts[-1] in ("jr", "sr", "ii", "iii", "iv"):
        base = " ".join(parts[:-1])
        variants.add(base)
        parts = parts[:-1]
    else:
        base = ascii_s
    # Hyphenated last name (e.g. "dee strange-gordon" -> "dee gordon")
    if len(parts) >= 2 and "-" in parts[-1]:
        sub = parts[-1].split("-")
        variants.add(" ".join(parts[:-1] + [sub[-1]]))
        variants.add(" ".join(parts[:-1] + [sub[0]]))
    # Common first-name nickname aliases
    if len(parts) >= 2 and parts[0] in _SALARY_FIRST_ALIASES:
        rest = " ".join(parts[1:])
        for alt in _SALARY_FIRST_ALIASES[parts[0]]:
            variants.add(f"{alt} {rest}")
    return list(variants)


def _load_universal_salary() -> Dict[tuple, int]:
    """Load universal_salary.csv → {(name_variant, year): salary_int, ('__mlbam__', id, year): salary_int}."""
    global _universal_salary_cache
    if _universal_salary_cache is not None:
        return _universal_salary_cache

    lookup: Dict[tuple, int] = {}
    if not _UNIVERSAL_SALARY_FILE.exists():
        logger.warning(f"Universal salary file not found: {_UNIVERSAL_SALARY_FILE}")
        _universal_salary_cache = lookup
        return lookup

    with open(_UNIVERSAL_SALARY_FILE, "r", encoding="utf-8") as f:
        for row in _csv.DictReader(f):
            name = (row.get("player") or "").strip().lower()
            yr_str = row.get("year", "")
            sal_str = row.get("salary", "")
            team = (row.get("team") or "").strip()
            mlbam_str = (row.get("mlbam_id") or "").strip()
            if not name or not yr_str or not sal_str:
                continue
            try:
                yr = int(yr_str)
                sal = int(float(sal_str))
            except (ValueError, TypeError):
                continue
            if sal <= 0:
                continue
            if mlbam_str and mlbam_str.lower() != "nan":
                try:
                    mk = ("__mlbam__", int(float(mlbam_str)), yr)
                    if mk not in lookup or sal > lookup[mk]:
                        lookup[mk] = sal
                except (ValueError, TypeError):
                    pass
            for nv in _salary_name_variants(name):
                name_yr = (nv, yr)
                if name_yr not in lookup or sal > lookup[name_yr]:
                    lookup[name_yr] = sal
                lookup[(nv, team, yr)] = sal

    logger.info(f"Loaded universal salary data: {len(lookup):,} entries")
    _universal_salary_cache = lookup
    return lookup


def _load_salary_supplement() -> Dict[tuple, int]:
    """Backward-compatible wrapper: {(name_lower, team, year): salary_int}.

    Callers (data_loader, trades) expect (name, team, year) keys.
    Delegates to the canonical universal_salary.csv loader.
    """
    full = _load_universal_salary()
    # Return only the 3-tuple keys (name, team, year)
    return {k: v for k, v in full.items() if len(k) == 3}


def _load_lahman_salaries() -> Dict[tuple, int]:
    """Backward-compatible stub — returns empty dict.

    Lahman data is already merged into universal_salary.csv and served
    via ``_load_universal_salary()``.  This stub exists so that any
    remaining callers don't break.
    """
    return {}


def _load_spotrac_salaries() -> Dict[tuple, int]:
    """Backward-compatible stub — returns empty dict.

    Spotrac data is already merged into universal_salary.csv and served
    via ``_load_universal_salary()``.  This stub exists so that any
    remaining callers don't break.
    """
    return {}


def _load_historical():
    """Load historical player data into module-level globals.

    Used by the trade-WAR augmentation during ingestion.  NOT called by any
    endpoint at runtime.
    """
    global _hist_data, _players, _mlbam_to_idfg, _name_index
    # Historical JSON cache is deprecated. Do not load the large precomputed
    # JSON file — it causes stale/duplicated projection data to leak into the
    # augmentation pipeline. The ingestion pipeline should use the raw
    # `data/historic_mlb/mlb_*_*.csv` files instead.

    if _hist_data is not None:
        return

    logger.warning("_HIST_FILE deprecated — skipping load of historical_players.json and using raw CSVs instead")

    # Initialize empty in-memory structures so callers that expect these
    # globals won't crash. Consumers should read per-season batting/pitching
    # CSVs directly (data/historic_mlb/*.csv).
    _hist_data = {}
    _players = {}
    _mlbam_to_idfg = {}
    _name_index.clear()
    return


# ═══════════════════════════════════════════════════════════════════════════
# Public helper — used by other route modules (e.g. player detail page)
# ═══════════════════════════════════════════════════════════════════════════

def get_historical_player(player_id: int, db: Optional[Session] = None) -> Optional[Dict[str, Any]]:
    """Look up a historical player by IDfg or MLBAM ID.

    Queries the DB.  If no *db* session is provided, creates a short-lived one.
    """
    from app.database import SessionLocal

    close_db = False
    if db is None:
        db = SessionLocal()
        close_db = True

    try:
        hp = db.query(HistoricalPlayer).filter(HistoricalPlayer.mlbam == player_id).first()
        if hp:
            return hp.to_full_dict()
        hp = db.query(HistoricalPlayer).filter(HistoricalPlayer.mlbam == player_id).first()
        if hp:
            return hp.to_full_dict()
        return None
    finally:
        if close_db:
            db.close()


# ═══════════════════════════════════════════════════════════════════════════
# Endpoints (DB-backed)
# ═══════════════════════════════════════════════════════════════════════════

@router.get("/search")
def search_historical_players(
    q: str = Query("", description="Search query (name)"),
    team: Optional[str] = Query(None, description="Filter by team abbreviation"),
    min_war: Optional[float] = Query(None, description="Minimum career WAR"),
    decade: Optional[int] = Query(None, description="Active during this decade (e.g. 1990)"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    """Search historical players by name, team, WAR, decade."""
    query = db.query(HistoricalPlayer)

    q_lower = q.strip().lower()
    if q_lower:
        query = query.filter(HistoricalPlayer.name_lower.contains(q_lower))
    if min_war is not None:
        query = query.filter(HistoricalPlayer.career_war >= min_war)
    if decade is not None:
        query = query.filter(
            HistoricalPlayer.first_year <= decade + 9,
            HistoricalPlayer.last_year >= decade,
        )

    query = query.order_by(HistoricalPlayer.career_war.desc())
    rows = query.all()

    # Team filter in Python (teams is a JSON array)
    if team:
        team_upper = team.upper()
        rows = [r for r in rows if team_upper in (r.teams or [])]

    total = len(rows)
    page = rows[offset : offset + limit]

    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "players": [r.to_search_dict() for r in page],
    }


@router.get("/{player_id}")
def get_historical_player_detail(
    player_id: int,
    db: Session = Depends(get_db),
):
    """Get full historical player data by IDfg or MLBAM ID."""
    player = get_historical_player(player_id, db=db)
    if player is None:
        raise HTTPException(status_code=404, detail=f"Historical player not found: {player_id}")
    return JSONResponse(player)
