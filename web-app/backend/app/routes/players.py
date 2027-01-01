import json
import sys
import re
import time
import bisect
import threading
from collections import OrderedDict
from datetime import date, datetime
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session
from typing import Optional, Dict, Any, List, Tuple, Literal
import logging

try:
    import httpx
except ImportError:
    httpx = None  # type: ignore
    logging.getLogger(__name__).warning(
        "httpx not installed - /transactions endpoint will return empty. "
        "Install with: pip install httpx"
    )

# Add backend to path
backend_dir = Path(__file__).resolve().parent.parent.parent
if str(backend_dir) not in sys.path:
    sys.path.append(str(backend_dir))

# Change to absolute imports
from app.database import get_db, get_active_db_version
from app.models.player import Player
from app.models.prospect import Prospect
from app.models.trade_value_history import TradeValueHistory
from app.models.statcast_expected import StatcastExpected
from app.models.spotrac_transaction import SpotracTransaction
from app.models.fielding_stats import FieldingStats
from app.models.player_valuation_input import PlayerValuationInput
from app.config import CURRENT_YEAR, PROSPECT_DEFAULT_YEAR
import pandas as pd
import numpy as np

logger = logging.getLogger(__name__)
router = APIRouter()

# ── Cached Savant-style Percentile Distributions (DB-version keyed) ───────
_PCT_LOCK = threading.Lock()
_PCT_DB_VER: str = ""
_PCT_DISTS: Dict[str, Any] = {}

_CLAUSE_META_CACHE: Optional[Dict[str, List[Dict[str, Any]]]] = None


def _norm_clause_name(name: str) -> str:
    import re as _re
    import unicodedata as _ud
    s = _ud.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode("ascii").lower()
    s = _re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", s)
    return " ".join(s.replace(".", "").split())


def _parse_contract_display_meta_stdlib(text: str) -> List[Dict[str, Any]]:
    """Zero-dependency parser for `name`, `team`, `match_team`, `display_statuses`, `clause_summary`."""
    import re as _re
    entries: List[Dict[str, Any]] = []
    cur: Optional[Dict[str, Any]] = None
    in_ds = False
    for raw_line in text.splitlines():
        line = raw_line.rstrip()
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(line) - len(line.lstrip(" "))
        m_name = _re.match(r'^-\s+name:\s*"?([^"#]+?)"?\s*$', stripped)
        if indent <= 2 and m_name:
            if cur is not None:
                entries.append(cur)
            cur = {"name": m_name.group(1).strip(), "display_statuses": {}, "clause_summary": None}
            in_ds = False
            continue
        if cur is None:
            continue
        if indent <= 4:
            in_ds = False
            m_tm = _re.match(r'^(match_team|team):\s*"?([^"#]+?)"?\s*$', stripped)
            if m_tm:
                cur[m_tm.group(1)] = m_tm.group(2).strip()
                continue
            if stripped.startswith("display_statuses:"):
                in_ds = True
                continue
            m_cs = _re.match(r'^clause_summary:\s*"(.*)"\s*$', stripped)
            if m_cs:
                cur["clause_summary"] = m_cs.group(1).strip()
                continue
            m_cs2 = _re.match(r"^clause_summary:\s*'(.*)'\s*$", stripped)
            if m_cs2:
                cur["clause_summary"] = m_cs2.group(1).strip()
                continue
        elif in_ds and indent >= 6:
            m_kv = _re.match(r'^(\d{4}):\s*"?([^"#]+?)"?\s*$', stripped)
            if m_kv:
                cur["display_statuses"][int(m_kv.group(1))] = m_kv.group(2).strip()
    if cur is not None:
        entries.append(cur)
    return entries


def _get_contract_display_meta(name: str, team: Optional[str] = None) -> Tuple[Dict[int, str], Optional[str]]:
    """Return `(display_statuses_by_year, clause_summary)` from `config/contract_overrides.yaml`."""
    global _CLAUSE_META_CACHE
    if _CLAUSE_META_CACHE is None:
        cache: Dict[str, List[Dict[str, Any]]] = {}
        try:
            ovr_path = _PROJECT_ROOT / "config" / "contract_overrides.yaml"
            if ovr_path.exists():
                raw_text = ovr_path.read_text(encoding="utf-8")
                try:
                    import yaml as _yaml
                    cfg = _yaml.safe_load(raw_text) or {}
                    entries = cfg.get("players") or []
                except ImportError:
                    entries = _parse_contract_display_meta_stdlib(raw_text)
                for entry in entries:
                    if not isinstance(entry, dict) or not entry.get("name"):
                        continue
                    ds = entry.get("display_statuses") or {}
                    cs = entry.get("clause_summary")
                    if not ds and not cs:
                        continue
                    key = _norm_clause_name(entry["name"])
                    cache.setdefault(key, []).append({
                        "match_team": str(entry.get("match_team") or entry.get("team") or "").upper() or None,
                        "display_statuses": {int(k): str(v) for k, v in ds.items()},
                        "clause_summary": str(cs).strip() if cs else None,
                    })
        except Exception as exc:
            logger.warning(f"Could not load contract display metadata: {exc}")
        _CLAUSE_META_CACHE = cache

    cands = _CLAUSE_META_CACHE.get(_norm_clause_name(name)) or []
    if not cands:
        return {}, None
    if len(cands) > 1 and team:
        tm_u = str(team).strip().upper()
        matched = [c for c in cands if c.get("match_team") == tm_u]
        if matched:
            cands = matched
    hit = cands[0]
    return hit.get("display_statuses") or {}, hit.get("clause_summary")

_SETTLED_SAL_LOCK = threading.Lock()
_SETTLED_SAL_KEYS: Optional[set] = None


def _get_settled_salary_keys() -> set:
    """Return cached set of (player_name_lower, year) with settled $ payroll_annual in Spotrac CSV."""
    global _SETTLED_SAL_KEYS
    with _SETTLED_SAL_LOCK:
        if _SETTLED_SAL_KEYS is not None:
            return _SETTLED_SAL_KEYS
    keys: set = set()
    csv_path = _PROJECT_ROOT / "data" / "salary" / "mlb_salary_data.csv"
    if csv_path.exists():
        try:
            df = pd.read_csv(
                csv_path,
                usecols=["player_name", "year", "payroll_annual"],
                low_memory=False,
            )
            for name, yr, pay in zip(df["player_name"], df["year"], df["payroll_annual"]):
                if pd.isna(name) or pd.isna(yr) or pd.isna(pay):
                    continue
                pay_s = str(pay).strip()
                if pay_s.startswith("$"):
                    try:
                        keys.add((str(name).strip().lower(), int(yr)))
                    except (TypeError, ValueError):
                        pass
        except Exception as exc:
            logger.warning("Could not load settled salary keys from %s: %s", csv_path, exc)
    with _SETTLED_SAL_LOCK:
        _SETTLED_SAL_KEYS = keys
    return keys


def _is_projected_salary(status: Optional[str], player_name: Optional[str], year: Optional[int]) -> bool:
    """True when a future season's salary is model-estimated rather than contractually settled."""
    if year is None or year <= CURRENT_YEAR:
        return False
    st = (status or "").strip().lower()
    if not st or st == "free agent":
        return False
    if (
        "signed" in st
        or "option" in st
        or "opt-out" in st
        or "opt out" in st
        or "guaranteed" in st
    ):
        return False
    if player_name:
        settled = _get_settled_salary_keys()
        if (player_name.strip().lower(), int(year)) in settled:
            return False
    return True


def _norm_fielding_pos(pos: Optional[str]) -> str:
    p = (pos or "").strip().upper()
    if p in ("SP/DH", "P/DH"):
        return "DH"
    if "/" in p:
        p = p.split("/")[0].strip()
    return p


def _get_percentile_distributions(db: Session) -> Dict[str, Any]:
    """Build and cache sorted numeric arrays for 0–99 qualified-only percentile lookups (<1ms)."""
    global _PCT_DB_VER, _PCT_DISTS
    db_ver = get_active_db_version()
    with _PCT_LOCK:
        if _PCT_DISTS and _PCT_DB_VER == db_ver:
            return _PCT_DISTS

    y1_year = CURRENT_YEAR + 1
    mlb_tv_rows = (
        db.query(Player.mlbam_id, Player.trade_value)
        .filter(
            Player.year == CURRENT_YEAR,
            Player.projection_type == "ros",
            Player.trade_value.isnot(None),
        )
        .all()
    )
    mlb_ids = {int(r[0]) for r in mlb_tv_rows if r[0] is not None}
    tv_vals = [float(r[1]) for r in mlb_tv_rows if r[1] is not None]

    pros_tv_rows = (
        db.query(Prospect.mlbam_id, Prospect.trade_value)
        .filter(
            Prospect.year == PROSPECT_DEFAULT_YEAR,
            Prospect.has_mlb == False,  # noqa: E712
            Prospect.trade_value.isnot(None),
            Prospect.trade_value > 0,
        )
        .all()
    )
    for mid, tv in pros_tv_rows:
        if mid is not None and int(mid) in mlb_ids:
            continue
        tv_vals.append(float(tv))

    # Pure projected fielding runs keyed by (mlb_id, pos) for position-relative fielding percentiles
    fld_rows = (
        db.query(FieldingStats.mlb_id, FieldingStats.pos, FieldingStats.sc_total_runs)
        .filter(
            FieldingStats.season == y1_year,
            FieldingStats.is_projection == True,  # noqa: E712
            FieldingStats.sc_total_runs.isnot(None),
        )
        .all()
    )
    fld_lookup: Dict[Tuple[int, str], float] = {}
    for mid, pos, runs in fld_rows:
        if mid is not None and pos:
            fld_lookup[(int(mid), pos.strip().upper())] = float(runs)

    y1_rows = (
        db.query(
            Player.mlbam_id,
            Player.position,
            Player.player_role,
            Player.g_bat,
            Player.war_bat,
            Player.wrc_plus,
            Player.def_value,
            Player.bsr,
            Player.ip,
            Player.gs,
            Player.war_pit,
            Player.fip,
            Player.k_pct_pit,
            Player.bb_pct_pit,
            Player.annual_surplus,
            Player.years_control,
        )
        .filter(Player.year == y1_year, Player.projection_type == "ros")
        .all()
    )

    war_bat, wrc, def_v, bsr = [], [], [], []
    war_sp, fip_sp, k_sp, bb_sp = [], [], [], []
    war_rp, fip_rp, k_rp, bb_rp = [], [], [], []
    war_all = []
    surplus_vals = []
    fld_by_pos: Dict[str, List[float]] = {}
    def_by_pos: Dict[str, List[float]] = {}
    for r in y1_rows:
        is_qual_bat = r.war_bat is not None and (r.g_bat or 0) >= 100
        ip_val = float(r.ip or 0.0)
        gs_val = float(r.gs or 0.0)
        is_qual_sp = r.war_pit is not None and (ip_val >= 100.0 or gs_val >= 18.0)
        is_qual_rp = r.war_pit is not None and (not is_qual_sp) and (ip_val >= 40.0 and gs_val < 5.0)
        is_two_way_row = (
            r.war_bat is not None
            and r.war_pit is not None
            and (r.g_bat or 0) >= 50
            and ip_val >= 30.0
        )
        if is_two_way_row:
            war_all.append(float(r.war_bat) + float(r.war_pit))
        elif is_qual_bat:
            war_all.append(float(r.war_bat))
        elif is_qual_sp or is_qual_rp:
            war_all.append(float(r.war_pit))

        # Qualified projected hitters only (g_bat >= 100)
        if is_qual_bat:
            war_bat.append(float(r.war_bat))
            if r.wrc_plus is not None:
                wrc.append(float(r.wrc_plus))
            pos = _norm_fielding_pos(r.position)
            if r.def_value is not None:
                def_v.append(float(r.def_value))
                if pos:
                    def_by_pos.setdefault(pos, []).append(float(r.def_value))
            if r.mlbam_id is not None and pos:
                sc_runs = fld_lookup.get((int(r.mlbam_id), pos))
                if sc_runs is not None:
                    fld_by_pos.setdefault(pos, []).append(sc_runs)
            if r.bsr is not None:
                bsr.append(float(r.bsr))
        # Role-split qualified projected pitchers (SP: ip >= 100 or gs >= 18; RP: ip >= 40 and gs < 5)
        if is_qual_sp:
            war_sp.append(float(r.war_pit))
            if r.fip is not None:
                fip_sp.append(float(r.fip))
            if r.k_pct_pit is not None:
                k_sp.append(float(r.k_pct_pit))
            if r.bb_pct_pit is not None:
                bb_sp.append(float(r.bb_pct_pit))
        elif is_qual_rp:
            war_rp.append(float(r.war_pit))
            if r.fip is not None:
                fip_rp.append(float(r.fip))
            if r.k_pct_pit is not None:
                k_rp.append(float(r.k_pct_pit))
            if r.bb_pct_pit is not None:
                bb_rp.append(float(r.bb_pct_pit))
        if r.annual_surplus is not None and (r.years_control or 0) > 0:
            surplus_vals.append(float(r.annual_surplus))

    dists = {
        "trade_value": sorted(tv_vals),
        "war_all": sorted(war_all),
        "war_bat": sorted(war_bat),
        "wrc_plus": sorted(wrc),
        "def_value": sorted(def_v),
        "bsr": sorted(bsr),
        "war_sp": sorted(war_sp),
        "fip_sp": sorted(fip_sp),
        "k_sp": sorted(k_sp),
        "bb_sp": sorted(bb_sp),
        "war_rp": sorted(war_rp),
        "fip_rp": sorted(fip_rp),
        "k_rp": sorted(k_rp),
        "bb_rp": sorted(bb_rp),
        "surplus": sorted(surplus_vals),
        "fld_by_pos": {k: sorted(v) for k, v in fld_by_pos.items()},
        "def_by_pos": {k: sorted(v) for k, v in def_by_pos.items()},
        "fld_lookup": fld_lookup,
    }
    with _PCT_LOCK:
        _PCT_DB_VER = db_ver
        _PCT_DISTS = dists
    return dists


def _pct_rank(sorted_vals: List[float], val: Optional[float], invert: bool = False) -> Optional[int]:
    """Return 1–99 percentile rank (invert=True when lower is better, e.g. FIP / BB%)."""
    if val is None or not sorted_vals:
        return None
    n = len(sorted_vals)
    idx = bisect.bisect_left(sorted_vals, float(val))
    raw_pct = (idx / n) * 100.0
    if invert:
        raw_pct = 100.0 - raw_pct
    return max(1, min(99, int(round(raw_pct))))


def _pct_rank_anchored(
    sorted_vals: List[float], val: Optional[float], anchor: float = 100.0
) -> Optional[int]:
    """Return 1–99 percentile rank anchored so displayed integer `anchor` (e.g. 100 wRC+) maps to 50.

    Values > anchor (+0.5) are ranked strictly among pool values > anchor onto (50, 99].
    Values < anchor (-0.5) are ranked strictly among pool values < anchor onto [1, 50).
    """
    if val is None or not sorted_vals:
        return None
    v = float(val)
    if abs(v - anchor) < 0.5:
        return 50
    if v > anchor:
        idx_above = bisect.bisect_left(sorted_vals, anchor + 0.5)
        above = sorted_vals[idx_above:]
        if not above:
            return 99
        lo = bisect.bisect_left(above, v)
        hi = bisect.bisect_right(above, v)
        eq = hi - lo
        raw = 50.0 + 49.0 * (lo + 0.5 * eq) / len(above)
        return max(51, min(99, int(round(raw))))
    idx_below = bisect.bisect_right(sorted_vals, anchor - 0.5)
    below = sorted_vals[:idx_below]
    if not below:
        return 1
    lo = bisect.bisect_left(below, v)
    hi = bisect.bisect_right(below, v)
    eq = hi - lo
    raw = 1.0 + 49.0 * (lo + 0.5 * eq) / len(below)
    return max(1, min(49, int(round(raw))))


def _compute_player_percentiles(
    db: Session,
    *,
    trade_value: Optional[float],
    y1_row: Optional[Player] = None,
    is_pitcher: bool = False,
    years_control: Optional[int] = None,
) -> Dict[str, Any]:
    dists = _get_percentile_distributions(db)
    out: Dict[str, Any] = {}
    if trade_value is not None:
        out["trade_value_pct"] = _pct_rank(dists["trade_value"], trade_value)
        out["trade_value_raw"] = float(trade_value)

    if y1_row is not None:
        is_two_way = (
            y1_row.war_bat is not None
            and y1_row.war_pit is not None
            and float(y1_row.g_bat or 0.0) >= 50.0
            and float(y1_row.ip or 0.0) >= 30.0
        )
        if is_two_way:
            total_war = float(y1_row.war_bat) + float(y1_row.war_pit)
            war_pct = _pct_rank(dists["war_all"], total_war)
            out["is_two_way"] = True
            out["pool_label"] = "Qual. MLB"
            out["war_y1_pct"] = war_pct
            out["war_y1_raw"] = round(total_war, 2)
            out["war_pct"] = war_pct
            out["war_val"] = round(total_war, 1)
            if y1_row.wrc_plus is not None:
                off_pct = _pct_rank_anchored(dists["wrc_plus"], y1_row.wrc_plus, anchor=100.0)
                out["offense_pct"] = off_pct
                out["offense_raw"] = round(float(y1_row.wrc_plus), 1)
                out["offense_val"] = round(float(y1_row.wrc_plus), 1)
            if y1_row.fip is not None:
                fip_pct = _pct_rank(dists["fip_sp"], y1_row.fip, invert=True)
                out["run_prevention_pct"] = fip_pct
                out["run_prevention_raw"] = round(float(y1_row.fip), 2)
                out["fip_pct"] = fip_pct
                out["fip_val"] = round(float(y1_row.fip), 2)
        elif is_pitcher and y1_row.war_pit is not None:
            role_str = (y1_row.player_role or y1_row.position or "").strip().upper()
            is_sp = (y1_row.gs or 0) >= 5 or role_str == "SP"
            suf = "sp" if is_sp else "rp"
            out["pool_label"] = "Qual. SP" if is_sp else "Qual. RP"
            out["war_y1_pct"] = _pct_rank(dists[f"war_{suf}"], y1_row.war_pit)
            out["war_y1_raw"] = round(float(y1_row.war_pit), 2)
            if y1_row.fip is not None:
                out["run_prevention_pct"] = _pct_rank(dists[f"fip_{suf}"], y1_row.fip, invert=True)
                out["run_prevention_raw"] = round(float(y1_row.fip), 2)
            if y1_row.k_pct_pit is not None:
                out["strikeout_pct"] = _pct_rank(dists[f"k_{suf}"], y1_row.k_pct_pit)
                out["strikeout_raw"] = round(float(y1_row.k_pct_pit), 4)
            if y1_row.bb_pct_pit is not None:
                out["command_pct"] = _pct_rank(dists[f"bb_{suf}"], y1_row.bb_pct_pit, invert=True)
                out["command_raw"] = round(float(y1_row.bb_pct_pit), 4)
        elif y1_row.war_bat is not None:
            out["pool_label"] = "Qual. MLB"
            out["war_y1_pct"] = _pct_rank(dists["war_bat"], y1_row.war_bat)
            out["war_y1_raw"] = round(float(y1_row.war_bat), 2)
            if y1_row.wrc_plus is not None:
                out["offense_pct"] = _pct_rank_anchored(dists["wrc_plus"], y1_row.wrc_plus, anchor=100.0)
                out["offense_raw"] = round(float(y1_row.wrc_plus), 1)
            pos = _norm_fielding_pos(y1_row.position)
            sc_runs = (
                dists["fld_lookup"].get((int(y1_row.mlbam_id), pos))
                if (y1_row.mlbam_id is not None and pos)
                else None
            )
            if sc_runs is not None and dists["fld_by_pos"].get(pos):
                out["defense_pct"] = _pct_rank(dists["fld_by_pos"][pos], sc_runs)
                out["defense_raw"] = round(float(sc_runs), 1)
                out["defense_pos"] = pos
            elif y1_row.def_value is not None:
                pos_pool = dists["def_by_pos"].get(pos) if pos else None
                out["defense_pct"] = _pct_rank(pos_pool or dists["def_value"], y1_row.def_value)
                out["defense_raw"] = round(float(y1_row.def_value), 1)
                if pos:
                    out["defense_pos"] = pos
            if y1_row.bsr is not None:
                out["baserunning_pct"] = _pct_rank(dists["bsr"], y1_row.bsr)
                out["baserunning_raw"] = round(float(y1_row.bsr), 1)

        if (years_control or 0) > 0 and y1_row.annual_surplus is not None:
            out["surplus_pct"] = _pct_rank(dists["surplus"], y1_row.annual_surplus)
            out["surplus_raw"] = float(y1_row.annual_surplus)

    return out


# ── Paths for actual stats CSVs ────────────────────────────────────────
_PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent.parent.parent
_HISTORIC_MLB_DIR = _PROJECT_ROOT / "data" / "historic_mlb"



def _safe_val(v):
    """Convert numpy/pandas types to native Python (JSON-safe)."""
    if v is None or (isinstance(v, float) and np.isnan(v)):
        return None
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.floating,)):
        return round(float(v), 3)
    return v


def _load_current_season_stats(idfg: int, db: Session = None) -> Optional[Dict[str, Any]]:
    """Load actual current-season batting/pitching stats for a player by IDfg.

    Reads from the current-season CSV files updated by the daily pipeline.
    Falls back to the HistoricalPlayer DB table when CSVs are not available
    (e.g. on a remote deployment without the data/ directory).
    Returns a dict with 'batting' and/or 'pitching' sub-dicts, or None.
    """
    result: Dict[str, Any] = {}
    _CURRENT_SEASON_DIR = _PROJECT_ROOT / "data" / "current_season"

    # Batting
    bat_file = _CURRENT_SEASON_DIR / f"mlb_batting_data_{CURRENT_YEAR}_{CURRENT_YEAR}.csv"
    if bat_file.exists():
        try:
            bat = pd.read_csv(bat_file, low_memory=False)
            bat["mlbam_id"] = pd.to_numeric(bat["mlbam_id"], errors="coerce")
            row = bat[(bat["Season"] == CURRENT_YEAR) & (bat["mlbam_id"] == idfg)]
            if not row.empty:
                r = row.iloc[0]
                result["batting"] = {
                    "season": CURRENT_YEAR,
                    "team": _safe_val(r.get("Team")),
                    "g": _safe_val(r.get("G")),
                    "pa": _safe_val(r.get("PA")),
                    "ab": _safe_val(r.get("AB")),
                    "h": _safe_val(r.get("H")),
                    "hr": _safe_val(r.get("HR")),
                    "doubles": _safe_val(r.get("2B")),
                    "triples": _safe_val(r.get("3B")),
                    "r": _safe_val(r.get("R")),
                    "rbi": _safe_val(r.get("RBI")),
                    "sb": _safe_val(r.get("SB")),
                    "cs": _safe_val(r.get("CS")),
                    "bb": _safe_val(r.get("BB")),
                    "so": _safe_val(r.get("SO")),
                    "avg": _safe_val(r.get("AVG")),
                    "obp": _safe_val(r.get("OBP")),
                    "slg": _safe_val(r.get("SLG")),
                    "ops": _safe_val(r.get("OPS")),
                    "woba": _safe_val(r.get("wOBA")),
                    "wrc_plus": _safe_val(r.get("wRC+")),
                    "bb_pct": _safe_val(r.get("BB%")),
                    "k_pct": _safe_val(r.get("K%")),
                    "babip": _safe_val(r.get("BABIP")),
                    "war": _safe_val(r.get("WAR")),
                    "bat": _safe_val(r.get("Bat")),
                    "bsr": _safe_val(r.get("BsR")),
                    "def_value": _safe_val(r.get("Def")),
                }
        except Exception as e:
            logger.warning(f"Failed to load current-season batting stats: {e}")

    # Pitching
    pit_file = _CURRENT_SEASON_DIR / f"mlb_pitching_data_{CURRENT_YEAR}_{CURRENT_YEAR}.csv"
    if pit_file.exists():
        try:
            pit = pd.read_csv(pit_file, low_memory=False)
            pit["mlbam_id"] = pd.to_numeric(pit["mlbam_id"], errors="coerce")
            row = pit[(pit["Season"] == CURRENT_YEAR) & (pit["mlbam_id"] == idfg)]
            if not row.empty:
                r = row.iloc[0]
                result["pitching"] = {
                    "season": CURRENT_YEAR,
                    "team": _safe_val(r.get("Team")),
                    "g": _safe_val(r.get("G")),
                    "gs": _safe_val(r.get("GS")),
                    "ip": _safe_val(r.get("IP")),
                    "w": _safe_val(r.get("W")),
                    "l": _safe_val(r.get("L")),
                    "sv": _safe_val(r.get("SV")),
                    "era": _safe_val(r.get("ERA")),
                    "fip": _safe_val(r.get("FIP")),
                    "k_pct": _safe_val(r.get("K%")),
                    "bb_pct": _safe_val(r.get("BB%")),
                    "k_9": _safe_val(r.get("K/9")),
                    "bb_9": _safe_val(r.get("BB/9")),
                    "hr_9": _safe_val(r.get("HR/9")),
                    "babip": _safe_val(r.get("BABIP")),
                    "whip": _safe_val(r.get("WHIP")),
                    "gb_pct": _safe_val(r.get("GB%")),
                    "fb_pct": _safe_val(r.get("FB%")),
                    "hr_fb": _safe_val(r.get("HR/FB")),
                    "war": _safe_val(r.get("WAR")),
                }
        except Exception as e:
            logger.warning(f"Failed to load current-season pitching stats: {e}")

    # ── DB fallback: HistoricalPlayer JSON arrays ─────────────────────────
    # When CSVs are unavailable (remote deployment), check the DB.
    if not result and db is not None:
        try:
            from app.models.historical import HistoricalPlayer
            hp = db.query(HistoricalPlayer).filter(HistoricalPlayer.mlbam == idfg).first()
            if hp:
                # Search batting JSON array for current-year season
                for s in (hp.batting or []):
                    if s.get("year") == CURRENT_YEAR or s.get("season") == CURRENT_YEAR:
                        result["batting"] = s
                        break
                # Search pitching JSON array for current-year season
                for s in (hp.pitching or []):
                    if s.get("year") == CURRENT_YEAR or s.get("season") == CURRENT_YEAR:
                        result["pitching"] = s
                        break
        except Exception as e:
            logger.warning(f"Failed to load current-season stats from DB: {e}")

    # Attach actual current-season production_value, salary_cost, and annual_surplus
    # (so completed/late-season rows don't show $0.0M from the 0%-remaining ROS projection)
    if result:
        actual_salary = None
        if db is not None:
            try:
                pre_row = (
                    db.query(Player.salary_cost)
                    .filter(
                        Player.mlbam_id == idfg,
                        Player.year == CURRENT_YEAR,
                        Player.projection_type == "preseason",
                    )
                    .first()
                )
                if pre_row and pre_row[0] is not None:
                    actual_salary = float(pre_row[0])
                else:
                    ros_row = (
                        db.query(Player.salary_cost)
                        .filter(
                            Player.mlbam_id == idfg,
                            Player.year == CURRENT_YEAR,
                            Player.projection_type == "ros",
                        )
                        .first()
                    )
                    if ros_row and ros_row[0] is not None:
                        actual_salary = float(ros_row[0])
            except Exception as e:
                logger.warning(f"Failed to query current-season salary for {idfg}: {e}")

        calc_fn = None
        try:
            from engine.valuation.config import Config
            calc_fn = Config.Market.calculate_production_value
        except Exception:
            calc_fn = None

        def _populate_entry_value(entry: dict, role: str) -> None:
            if not entry:
                return
            pre_val = entry.get("war_value")
            pre_sal = entry.get("salary")
            sal = float(pre_sal) if pre_sal is not None else float(actual_salary or 0.0)
            if pre_val is not None:
                val = float(pre_val)
            elif entry.get("war") is not None:
                w = float(entry["war"])
                if w <= 0:
                    val = 0.0
                elif calc_fn is not None:
                    val = float(calc_fn(w, CURRENT_YEAR, player_role=role))
                else:
                    val = max(0.0, w * 10_500_000.0)
            else:
                val = 0.0
            entry["production_value"] = round(val, 2)
            entry["salary_cost"] = round(sal, 2)
            entry["annual_surplus"] = round(val - sal, 2)

        bat_entry = result.get("batting")
        if bat_entry:
            _populate_entry_value(bat_entry, "Batter")

        pit_entry = result.get("pitching")
        if pit_entry:
            p_g = float(pit_entry.get("g") or 0)
            p_gs = float(pit_entry.get("gs") or 0)
            p_role = "SP" if (p_gs >= 5 and p_g > 0 and p_gs >= 0.4 * p_g) else "RP"
            _populate_entry_value(pit_entry, p_role)

    return result if result else None


# ── Prospect data helper ──────────────────────────────────────────────────
def _build_prospect_data(db: Session, *, mlbam_id: int = None, name: str = None) -> Optional[Dict[str, Any]]:
    """Look up prospect records and build a ProspectDetail-style dict.

    Tries to match by *mlbam_id* first (most reliable), then falls back
    to a name match.  Returns ``None`` when no prospect data is found.
    """
    anchor: Optional[Prospect] = None
    if mlbam_id:
        anchor = db.query(Prospect).filter(
            Prospect.mlbam_id == mlbam_id
        ).order_by(Prospect.year.desc()).first()
    if anchor is None and name:
        anchor = db.query(Prospect).filter(
            Prospect.name == name
        ).order_by(Prospect.year.desc()).first()
    if anchor is None:
        return None

    records = (
        db.query(Prospect)
        .filter(Prospect.name == anchor.name)
        .order_by(Prospect.year.desc())
        .all()
    )
    if not records:
        return None

    latest = records[0]
    is_pitcher_flag = "p" in (latest.position or "").lower()

    if is_pitcher_flag:
        tools = {
            "fastball": latest.fastball, "slider": latest.slider,
            "curve": latest.curve, "changeup": latest.changeup,
            "command": latest.command,
        }
    else:
        tools = {
            "hit": latest.hit, "game_power": latest.game_power,
            "raw_power": latest.raw_power, "speed": latest.speed,
        }

    history: List[Dict[str, Any]] = []
    for r in records:
        entry: Dict[str, Any] = {
            "year": r.year, "age": r.age, "org": r.org,
            "position": r.position, "level": r.level, "eta": r.eta,
            "fv": r.fv,
            "trade_value": r.trade_value,
            "trade_value_p10": r.trade_value_p10,
            "trade_value_p90": r.trade_value_p90,
            "composite": r.composite, "top_100": r.top_100,
            "org_rank": r.org_rank,
        }
        if is_pitcher_flag:
            entry.update({
                "fastball": r.fastball, "slider": r.slider,
                "curve": r.curve, "changeup": r.changeup, "command": r.command,
            })
        else:
            entry.update({
                "hit": r.hit, "game_power": r.game_power,
                "raw_power": r.raw_power, "speed": r.speed,
            })
        history.append(entry)

    return {
        "prospect_id": anchor.id,
        "mlbam_id": latest.mlbam_id,
        "name": latest.name,
        "org": latest.org,
        "position": latest.position,
        "level": latest.level,
        "eta": latest.eta,
        "age": latest.age,
        "fv": latest.fv,
        "trade_value": latest.trade_value,
        "trade_value_p10": latest.trade_value_p10,
        "trade_value_p90": latest.trade_value_p90,
        "has_mlb": latest.has_mlb,
        "is_pitcher": is_pitcher_flag,
        "tools": tools,
        "history": history,
    }


@router.get("/")
def get_players(
    year: int = 2026,
    team: Optional[str] = None,
    position: Optional[str] = None,
    search: Optional[str] = None,
    sort_by: str = "war",
    db: Session = Depends(get_db),
):
    try:
        logger.info(f"Getting players: year={year}, team={team}, position={position}, search={search}")

        query = db.query(Player).filter(Player.year == year, Player.projection_type == "ros")

        if search:
            from app.database import fold_text
            normalized_search = fold_text(search).replace(".", "").replace(" ", "")
            normalized_name = func.replace(
                func.replace(func.FOLD_TEXT(Player.name), ".", ""),
                " ", "",
            )
            query = query.filter(normalized_name.like(f"%{normalized_search}%"))

        if team:
            query = query.filter(Player.team == team.upper())

        if position:
            query = query.filter(
                or_(
                    Player.position.ilike(f"%{position}%"),
                    Player.status == position,
                )
            )

        if sort_by == "war":
            query = query.order_by(
                (func.coalesce(Player.war_bat, 0) + func.coalesce(Player.war_pit, 0)).desc()
            )
        elif sort_by == "value":
            query = query.order_by(Player.annual_surplus.desc())

        players = query.all()
        logger.info(f"Found {len(players)} players")

        active_results = [
            {
                "id": p.mlbam_id,
                "mlbam_id": p.mlbam_id,
                "name": p.name,
                "team": p.team,
                "position": p.position,
                "player_role": p.player_role,
                "status": p.status,
                "age": p.age,
                "year": p.year,
                "war_bat": p.war_bat,
                "war_pit": p.war_pit,
                "production_value": p.production_value,
                "salary_cost": p.salary_cost,
                "annual_surplus": p.annual_surplus,
                "trade_value": p.trade_value,
                "trade_value_p10": p.trade_value_p10,
                "trade_value_p90": p.trade_value_p90,
                "fa_year": p.fa_year,
                "probable_fa_year": p.probable_fa_year,
                "earliest_fa_year": p.earliest_fa_year,
                "years_control": p.years_control,
                "is_historical": False,
                "value": {
                    "production_value": p.production_value,
                    "salary_cost": p.salary_cost,
                    "annual_surplus": p.annual_surplus,
                    "trade_value": p.trade_value,
                    "trade_value_p10": p.trade_value_p10,
                    "trade_value_p90": p.trade_value_p90,
                },
            }
            for p in players
        ]

        prospect_results = []
        historical_results = []
        if search and len(search) >= 2:
            active_mlbam_ids = {p.get("mlbam_id") for p in active_results if p.get("mlbam_id")}
            active_names_lower = {p["name"].lower() for p in active_results}

            # Include pre-debut prospects in global search
            try:
                from app.database import fold_text
                normalized_search = fold_text(search).replace(".", "").replace(" ", "")
                norm_p_name = func.replace(
                    func.replace(func.FOLD_TEXT(Prospect.name), ".", ""),
                    " ", "",
                )
                p_rows = (
                    db.query(Prospect)
                    .filter(
                        Prospect.year == PROSPECT_DEFAULT_YEAR,
                        norm_p_name.like(f"%{normalized_search}%"),
                    )
                    .order_by(func.coalesce(Prospect.trade_value, 0).desc())
                    .limit(20)
                    .all()
                )
                for pr in p_rows:
                    if pr.mlbam_id and pr.mlbam_id in active_mlbam_ids:
                        continue
                    if pr.name.lower() in active_names_lower:
                        continue
                    active_names_lower.add(pr.name.lower())
                    if pr.mlbam_id:
                        active_mlbam_ids.add(pr.mlbam_id)
                    prospect_results.append({
                        "id": pr.mlbam_id or pr.id,
                        "prospect_id": pr.id,
                        "mlbam_id": pr.mlbam_id,
                        "name": pr.name,
                        "team": (pr.org or "---").upper(),
                        "position": pr.position or "Pros",
                        "status": "prospect",
                        "age": pr.age,
                        "fv": pr.fv,
                        "level": pr.level,
                        "trade_value": pr.trade_value,
                        "is_prospect": True,
                        "is_historical": False,
                        "value": None,
                    })
                    if len(prospect_results) >= 10:
                        break
            except Exception as pe:
                logger.warning(f"Prospect search fallback failed: {pe}")

            try:
                from app.database import fold_text
                from app.models.historical import HistoricalPlayer
                q_folded = fold_text(search.strip())
                hist_rows = (
                    db.query(HistoricalPlayer)
                    .filter(func.FOLD_TEXT(HistoricalPlayer.name_lower).like(f"%{q_folded}%"))
                    .order_by(HistoricalPlayer.career_war.desc())
                    .limit(50)
                    .all()
                )
                for hp in hist_rows:
                    mlbam = hp.mlbam
                    if mlbam and mlbam in active_mlbam_ids:
                        continue
                    if hp.name_lower in active_names_lower:
                        continue
                    teams_str = ", ".join((hp.teams or [])[:3])
                    historical_results.append({
                        "id": mlbam,
                        "mlbam_id": mlbam,
                        "name": hp.name,
                        "team": teams_str or "---",
                        "position": "P" if hp.is_pitcher else "Pos",
                        "status": "historical",
                        "age": None,
                        "war_bat": None if hp.is_pitcher else (hp.career_war or 0),
                        "war_pit": (hp.career_war or 0) if hp.is_pitcher else None,
                        "is_historical": True,
                        "career_war": hp.career_war or 0,
                        "first_year": hp.first_year,
                        "last_year": hp.last_year,
                        "value": None,
                    })
                    if len(historical_results) >= 15:
                        break
            except Exception as he:
                logger.warning(f"Historical search fallback failed: {he}")

        all_results = active_results + prospect_results + historical_results

        return {
            "count": len(all_results),
            "players": all_results,
        }
    except Exception as e:
        logger.error(f"Error in get_players: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


def _build_historical_response(hist: dict, db: Session) -> dict:
    """Transform historical player JSON into a response compatible with PlayerStats.
    Adds isHistorical=True and historical batting/pitching seasons."""
    # Build per-year projections-like objects from historical batting/pitching data
    # Merge batting + pitching for same year
    by_year: dict = {}

    for s in hist.get("batting", []):
        yr = s.get("year")
        if yr is None:
            continue
        if yr not in by_year:
            by_year[yr] = {"year": yr, "team": s.get("team", ""), "age": s.get("age")}
        entry = by_year[yr]
        entry["hitting"] = {
            "g_bat": s.get("g"), "pa": s.get("pa"), "war_bat": s.get("war"),
            "bb_pct_bat": s.get("bb_pct"), "k_pct_bat": s.get("k_pct"),
            "avg": s.get("avg"), "obp": s.get("obp"), "slg": s.get("slg"),
            "ops": s.get("ops"), "woba": s.get("woba"), "wrc_plus": s.get("wrc_plus"),
            "off": s.get("off"), "bat": s.get("bat", s.get("off")), "bsr": s.get("bsr"), "def_value": s.get("def_value"),
            "hr": s.get("hr"), "doubles": s.get("doubles") if "doubles" in s else None,
            "triples": s.get("triples") if "triples" in s else None,
            "r": s.get("r"), "rbi": s.get("rbi"), "sb": s.get("sb"), "cs": s.get("cs"),
        }
        entry["salary"] = s.get("salary")
        entry["war_value"] = s.get("war_value")
        entry["surplus"] = s.get("surplus")

    for s in hist.get("pitching", []):
        yr = s.get("year")
        if yr is None:
            continue
        if yr not in by_year:
            by_year[yr] = {"year": yr, "team": s.get("team", ""), "age": s.get("age")}
        entry = by_year[yr]
        entry["pitching"] = {
            "g_pit": s.get("g"), "gs": s.get("gs"), "war_pit": s.get("war"),
            "era": s.get("era"), "fip": s.get("fip"),
            "ip": s.get("ip"),
            "k_pct_pit": s.get("k_pct"), "bb_pct_pit": s.get("bb_pct"),
            "w": s.get("w"), "l": s.get("l"), "sv": s.get("sv"),
            "ip": s.get("ip"), "whip": s.get("whip"),
            "so": s.get("so"), "bb": s.get("bb"),
            "k_9": s.get("k_9"), "bb_9": s.get("bb_9"), "hr_9": s.get("hr_9"),
        }
        # Accumulate pitching war_value into the combined entry.
        # Salary is only set once (from whichever section provided it
        # first) to avoid double-counting.
        pit_wv = s.get("war_value")
        if pit_wv is not None:
            entry["war_value"] = (entry.get("war_value") or 0) + pit_wv
        if entry.get("salary") is None:
            entry["salary"] = s.get("salary")
        # Recalculate surplus from combined war_value minus the single
        # salary.  Do NOT sum individual surplus values — each component's
        # surplus was computed independently with the full salary, so
        # summing them would subtract the contract twice.
        wv = max(0, entry.get("war_value") or 0)
        entry["war_value"] = wv
        sal = entry.get("salary")
        entry["surplus"] = (wv - sal) if sal else None

    # Augment with statcast expected stats
    mlbam = hist.get("mlbam")
    if mlbam:
        sc_rows = (
            db.query(StatcastExpected)
            .filter(StatcastExpected.player_id == int(mlbam))
            .all()
        )
        sc_lookup = {r.year: r for r in sc_rows}
        for yr, entry in by_year.items():
            sc = sc_lookup.get(int(yr))
            if sc:
                if "hitting" in entry:
                    if sc.xba is not None:
                        entry["hitting"]["xba"] = sc.xba
                    if sc.xslg is not None:
                        entry["hitting"]["xslg"] = sc.xslg
                    if sc.xwoba is not None:
                        entry["hitting"]["xwoba"] = sc.xwoba
                if "pitching" in entry:
                    if sc.xera is not None:
                        entry["pitching"]["xera"] = sc.xera

    projections = []
    for yr in sorted(by_year.keys()):
        e = by_year[yr]
        proj = {
            "year": yr,
            "age": e.get("age"),
            "team": e.get("team", ""),
            "position": "",
            "status": "",
            "fa_year": None,
            "probable_fa_year": None,
            "earliest_fa_year": None,
            "value": {
                "production_value": e.get("war_value") or 0,
                "salary_cost": e.get("salary") or 0,
                "annual_surplus": e.get("surplus") or 0,
                "trade_value": 0,
                "trade_value_p10": None,
                "trade_value_p50": None,
                "trade_value_p90": None,
                "control_war": 0,
                "avg_war": 0,
                "control_salary_cost": hist.get("career_salary") or 0,
                "avg_salary_cost": 0,
                "control_production_value": 0,
                "control_surplus": 0,
                "years_control": 0,
                "control_through": 0,
                "projected_15yr_war": 0,
                "projected_15yr_value": 0,
                "career_war": hist.get("career_war", 0),
                "career_production_value": hist.get("career_war_value", 0),
                "past_career_war": hist.get("career_war", 0),
                "past_career_value": hist.get("career_war_value", 0),
            },
            "salary": e.get("salary"),
            "war_value": e.get("war_value"),
        }
        if "hitting" in e:
            proj["hitting"] = e["hitting"]
        if "pitching" in e:
            proj["pitching"] = e["pitching"]
        projections.append(proj)

    last_team = hist.get("teams", [""])[0] if hist.get("teams") else ""
    if projections:
        last_team = projections[-1].get("team", last_team)

    return {
        "name": hist["name"],
        "team": last_team,
        "position": "P" if hist.get("is_pitcher") else "Pos",
        "mlbam_id": hist.get("mlbam"),
        "isHistorical": True,
        "historicalMeta": {
            "bbref": hist.get("bbref"),
            "birth_year": hist.get("birth_year"),
            "death_year": hist.get("death_year"),
            "first_year": hist.get("first_year"),
            "last_year": hist.get("last_year"),
            "teams": hist.get("teams", []),
            "career_war": hist.get("career_war", 0),
            "career_bat_war": hist.get("career_bat_war", 0),
            "career_pit_war": hist.get("career_pit_war", 0),
            "career_salary": hist.get("career_salary"),
            "career_war_value": hist.get("career_war_value", 0),
            "career_surplus": hist.get("career_surplus"),
        },
        "projections": projections,
    }


@router.get("/{player_id}/details")
def get_player_details(player_id: int, db: Session = Depends(get_db)):
    logger.debug(f"Received request for player_id: {player_id}")

    try:
        query = db.query(Player).filter(Player.mlbam_id == player_id, Player.projection_type == "ros")
        player_years = query.order_by(Player.year).all()

        if not player_years:
            query = db.query(Player).filter(Player.mlbam_id == player_id, Player.projection_type == "ros")
            player_years = query.order_by(Player.year).all()

        if not player_years:
            from app.routes.historical import get_historical_player
            hist = get_historical_player(player_id)
            if hist is not None:
                return _build_historical_response(hist, db)

            prospect_data = _build_prospect_data(db, mlbam_id=player_id)
            if prospect_data is not None:
                headshot_url = (
                    f"https://img.mlbstatic.com/mlb-photos/image/upload/"
                    f"w_213,d_people:generic:headshot:silo:current.png,"
                    f"q_auto:best,f_auto/v1/people/{player_id}/headshot/67/current"
                )
                p_pcts = _compute_player_percentiles(
                    db,
                    trade_value=prospect_data.get("trade_value"),
                    is_pitcher=bool(prospect_data.get("is_pitcher")),
                )
                return {
                    "name": prospect_data["name"],
                    "team": prospect_data["org"],
                    "position": prospect_data["position"],
                    "mlbam_id": player_id,
                    "isProspectOnly": True,
                    "prospectData": prospect_data,
                    "headshot_url": headshot_url,
                    "percentiles": p_pcts,
                    "projections": [],
                }

            # Fallback for MiLB-only depth players (e.g. Javier Rivas) & trade-only bios
            from app.models.milb_stats import MiLBHittingStats, MiLBPitchingStats
            milb_h = db.query(MiLBHittingStats).filter(MiLBHittingStats.mlbam_id == player_id).order_by(MiLBHittingStats.season.desc()).first()
            milb_p = db.query(MiLBPitchingStats).filter(MiLBPitchingStats.mlbam_id == player_id).order_by(MiLBPitchingStats.season.desc()).first()
            bio_rec = None
            bios_json_path = Path(__file__).resolve().parents[4] / "data" / "player_info" / "trade_player_bios.json"
            if bios_json_path.exists():
                try:
                    import json as _json
                    bio_map = _json.loads(bios_json_path.read_text(encoding="utf-8"))
                    bio_rec = bio_map.get(str(player_id))
                except Exception:
                    bio_rec = None

            if milb_h is not None or milb_p is not None or bio_rec is not None:
                src = milb_h or milb_p
                p_name = (bio_rec.get("name") if bio_rec else None) or (src.name if src else f"Player {player_id}")
                p_team = (src.team if src and getattr(src, "team", None) else None) or (bio_rec.get("team") if bio_rec else "") or ""
                p_pos = (bio_rec.get("position") if bio_rec else None) or ("P" if (milb_p is not None and milb_h is None) else "Pos")
                p_lvl = getattr(src, "level", None) if src else None
                p_age = getattr(src, "age", None) if src else (bio_rec.get("age") if bio_rec else None)
                headshot_url = (
                    f"https://img.mlbstatic.com/mlb-photos/image/upload/"
                    f"w_213,d_people:generic:headshot:silo:current.png,"
                    f"q_auto:best,f_auto/v1/people/{player_id}/headshot/67/current"
                )
                return {
                    "name": p_name,
                    "team": p_team,
                    "position": p_pos,
                    "mlbam_id": player_id,
                    "isProspectOnly": True,
                    "prospectData": {
                        "name": p_name,
                        "org": p_team,
                        "position": p_pos,
                        "is_pitcher": p_pos in ("P", "SP", "RP", "RHP", "LHP"),
                        "level": p_lvl,
                        "age": p_age,
                        "fv": None,
                        "top_100": None,
                        "org_rank": None,
                        "trade_value": None,
                        "eta": None,
                        "tools": {},
                        "history": [],
                        "values_by_year": {},
                    },
                    "headshot_url": headshot_url,
                    "projections": [],
                }

            raise HTTPException(
                status_code=404,
                detail=f"Player not found with ID: {player_id}",
            )

        current_year_data = next((p for p in player_years if p.year == CURRENT_YEAR), player_years[0])

        display_statuses_map, clause_summary = _get_contract_display_meta(
            current_year_data.name, current_year_data.team
        )

        response = {
            "name": current_year_data.name,
            "team": current_year_data.team,
            "position": current_year_data.position,
            "mlbam_id": current_year_data.mlbam_id,
            "clause_summary": clause_summary,
            "projections": [
                {
                    "year": p.year,
                    "age": p.age,
                    "team": p.team,
                    "position": p.position,
                    "status": p.status,
                    "display_status": display_statuses_map.get(int(p.year)),
                    "fa_year": p.fa_year,
                    "probable_fa_year": p.probable_fa_year,
                    "earliest_fa_year": p.earliest_fa_year,
                    "value": {
                        "war_p10": p.war_p10,
                        "war_p90": p.war_p90,
                        "proj_accuracy_prob": p.proj_accuracy_prob,
                        "production_value": p.production_value,
                        "salary_cost": p.salary_cost,
                        "annual_surplus": p.annual_surplus,
                        "raw_production_value": p.raw_production_value,
                        "raw_salary_cost": p.raw_salary_cost,
                        "salary_is_projected": _is_projected_salary(p.status, p.name, p.year),
                        "tv_durability_adj": p.tv_durability_adj,
                        "tv_variance_opt_adj": p.tv_variance_opt_adj,
                        "tv_discount_adj": p.tv_discount_adj,
                        "tv_risk_adj": p.tv_risk_adj,
                        "tv_prospect_adj": p.tv_prospect_adj,
                        "control_alive_prob": p.control_alive_prob,
                        "trade_value": None if (p.team == "FA" and (p.years_control or 0) == 0) else p.trade_value,
                        "trade_value_p10": None if (p.team == "FA" and (p.years_control or 0) == 0) else p.trade_value_p10,
                        "trade_value_p50": None if (p.team == "FA" and (p.years_control or 0) == 0) else p.trade_value_p50,
                        "trade_value_p90": None if (p.team == "FA" and (p.years_control or 0) == 0) else p.trade_value_p90,
                        "control_war": p.control_war,
                        "avg_war": p.avg_war,
                        "control_salary_cost": p.control_salary_cost,
                        "avg_salary_cost": p.avg_salary_cost,
                        "control_production_value": p.control_production_value,
                        "control_surplus": p.control_surplus,
                        "years_control": p.years_control,
                        "control_through": p.control_through,
                        "projected_15yr_war": p.projected_15yr_war,
                        "projected_15yr_value": p.projected_15yr_value,
                        "career_war": p.career_war,
                        "career_production_value": p.career_production_value,
                        "past_career_war": p.past_career_war,
                        "past_career_value": p.past_career_value,
                    },
                **({"hitting": {
                    "g_bat": p.g_bat,
                    "pa": p.pa,
                    "war_bat": p.war_bat,
                    "bb_pct_bat": p.bb_pct_bat,
                    "k_pct_bat": p.k_pct_bat,
                    "avg": p.avg,
                    "obp": p.obp,
                    "slg": p.slg,
                    "ops": p.ops,
                    "woba": p.woba,
                    "wrc_plus": p.wrc_plus,
                    "bat": p.bat,
                    "bsr": p.bsr,
                    "def_value": p.def_value,
                    "hr": p.hr,
                    "doubles": p.doubles,
                    "triples": p.triples,
                    "r": p.r,
                    "rbi": p.rbi,
                    "sb": p.sb,
                    "cs": p.cs
                }} if p.war_bat is not None else {}),
                **({"pitching": {
                    "g_pit": p.g_pit,
                    "gs": p.gs,
                    "ip": p.ip,
                    "war_pit": p.war_pit,
                    "era": p.era,
                    "fip": p.fip,
                    "k_pct_pit": p.k_pct_pit,
                    "bb_pct_pit": p.bb_pct_pit,
                    "gb_pct": p.gb_pct,
                    "fb_pct": p.fb_pct,
                    "hr_fb": p.hr_fb,
                    "hr_9": p.hr_9
                }} if p.war_pit is not None else {})
            } for p in player_years]
        }

        # Augment historical seasons with statcast expected stats
        mlbam = current_year_data.mlbam_id
        if mlbam:
            sc_rows = (
                db.query(StatcastExpected)
                .filter(StatcastExpected.player_id == int(mlbam))
                .all()
            )
            sc_lookup = {r.year: r for r in sc_rows}
            for proj in response["projections"]:
                sc = sc_lookup.get(int(proj["year"]))
                if sc:
                    if "hitting" in proj:
                        if sc.xba is not None:
                            proj["hitting"]["xba"] = sc.xba
                        if sc.xslg is not None:
                            proj["hitting"]["xslg"] = sc.xslg
                        if sc.xwoba is not None:
                            proj["hitting"]["xwoba"] = sc.xwoba
                    if "pitching" in proj:
                        if sc.xera is not None:
                            proj["pitching"]["xera"] = sc.xera

        prospect_data = _build_prospect_data(
            db,
            mlbam_id=current_year_data.mlbam_id,
            name=current_year_data.name,
        )
        if prospect_data is not None:
            response["prospectData"] = prospect_data

        idfg = current_year_data.mlbam_id
        if idfg:
            season_stats = _load_current_season_stats(int(idfg), db=db)
            if season_stats:
                response["currentSeasonStats"] = season_stats

        # Compute overall and positional trade-value rank for dossier context
        if current_year_data.trade_value is not None:
            try:
                tv_val = float(current_year_data.trade_value)
                base_rank_q = db.query(func.count(Player.id)).filter(
                    Player.year == CURRENT_YEAR,
                    Player.projection_type == "ros",
                    Player.trade_value.isnot(None),
                )
                overall_rank = (
                    base_rank_q.filter(Player.trade_value > tv_val).scalar() or 0
                ) + 1
                response["trade_value_rank"] = int(overall_rank)

                primary_pos = (current_year_data.position or "").split("/")[0].strip()
                if primary_pos:
                    pos_rank = (
                        base_rank_q.filter(
                            or_(
                                Player.position == primary_pos,
                                Player.position.like(f"{primary_pos}/%"),
                            ),
                            Player.trade_value > tv_val,
                        ).scalar()
                        or 0
                    ) + 1
                    response["position_rank"] = int(pos_rank)
                    response["primary_position"] = primary_pos
            except Exception as re_err:
                logger.warning(f"Rank computation failed: {re_err}")

        # Attach cached Savant-style percentiles (0-99) against active 2027 pool
        try:
            y1_row = next((p for p in player_years if p.year == CURRENT_YEAR + 1), None)
            pos_u = (current_year_data.position or "").upper()
            is_pit_primary = (
                (y1_row is not None and y1_row.war_pit is not None and y1_row.war_bat is None)
                or (current_year_data.player_role in ("SP", "RP"))
                or (pos_u in ("SP", "RP", "P", "CL"))
            )
            response["percentiles"] = _compute_player_percentiles(
                db,
                trade_value=current_year_data.trade_value,
                y1_row=y1_row,
                is_pitcher=is_pit_primary,
                years_control=current_year_data.years_control,
            )
        except Exception as pct_err:
            logger.warning(f"Percentile computation failed: {pct_err}")

        return response

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error in get_player_details: {str(e)}")
        raise HTTPException(status_code=500, detail="Internal server error")


# ── Trade-value history helpers ───────────────────────────────────────────

def _tvh_bucket_key(d_str: str | None, year: int, mode: str):
    """Return a grouping key for a TVH point based on aggregation mode."""
    if mode == "yearly":
        return year
    try:
        d = datetime.strptime(d_str, "%Y-%m-%d").date() if d_str else date(year, 6, 15)
    except ValueError:
        d = date(year, 6, 15)
    if mode == "monthly":
        return (d.year, d.month)
    if mode == "weekly":
        iso = d.isocalendar()
        return (iso[0], iso[1])
    return d_str or f"{year}-06-15"  # daily / fallback — no bucketing


def _aggregate_tvh(points: list[dict], granularity: str, current_year: int) -> list[dict]:
    """Aggregate trade-value-history points by *granularity*.

    For ``auto``, historical seasons (< *current_year*) are bucketed
    yearly while the current season is bucketed weekly.

    Points with a ``transactionType`` (trades, signings, FA elections,
    etc.) are always preserved — they are never collapsed into a bucket.
    """
    if granularity == "daily":
        return points

    if granularity == "auto":
        historical = [p for p in points if p["year"] < current_year]
        current = [p for p in points if p["year"] >= current_year]
        agg_h = _aggregate_tvh(historical, "monthly", current_year)
        agg_c = _aggregate_tvh(current, "weekly", current_year)
        return agg_h + agg_c

    # Separate transaction points (always kept) from regular points (bucketed)
    txn_points = [p for p in points if p.get("transactionType")]
    regular_points = [p for p in points if not p.get("transactionType")]

    buckets: dict[Any, dict] = {}
    for p in regular_points:
        key = _tvh_bucket_key(p.get("date"), p["year"], granularity)
        existing_date = buckets[key]["date"] if key in buckets else ""
        p_date = p.get("date") or ""
        if key not in buckets or p_date > existing_date:
            buckets[key] = p

    combined = list(buckets.values()) + txn_points
    return sorted(combined, key=lambda r: r.get("date") or f"{r['year']}-01-01")


# ── Trade-value history endpoint ──────────────────────────────────────────
@router.get("/{player_id}/trade-value-history")
def get_trade_value_history(
    player_id: str,
    db: Session = Depends(get_db),
    granularity: str = Query("auto", pattern="^(auto|daily|weekly|monthly|yearly)$"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
):
    """Return trade value timeline (including P10/P90 uncertainty band) for a player."""
    try:
        pid = int(player_id)
        player = (
            db.query(Player)
            .filter(
                Player.mlbam_id == pid,
                Player.projection_type == "ros",
                Player.year == CURRENT_YEAR,
            )
            .first()
        )
        if player is None:
            player = (
                db.query(Player)
                .filter(
                    Player.mlbam_id == pid,
                    Player.projection_type == "ros",
                )
                .first()
            )
    except (ValueError, TypeError):
        pid = None
        player = None

    mlbam_id = player.mlbam_id if player is not None else pid
    rows = []
    if mlbam_id is not None:
        rows = (
            db.query(TradeValueHistory)
            .filter(TradeValueHistory.mlbam_id == mlbam_id)
            .order_by(TradeValueHistory.date)
            .all()
        )

    if False:
        rows = (
            db.query(TradeValueHistory)
            
            .order_by(TradeValueHistory.date)
            .all()
        )

    if not rows:
        return JSONResponse([])

    opt_out_year = None
    if player is not None and player.mlbam_id is not None:
        opt_out_year = (
            db.query(Player.year)
            .filter(
                Player.mlbam_id == player.mlbam_id,
                Player.projection_type == "ros",
                Player.status.in_(["Opt-Out", "Player Option"]),
            )
            .order_by(Player.year.asc())
            .limit(1)
            .scalar()
        )

    result = [
        {
            "year": r.year,
            "date": r.date,
            "value": round(float(r.value), 2) if r.value is not None else 0,
            "valueP10": round(float(r.value_p10), 2) if r.value_p10 is not None else None,
            "valueP90": round(float(r.value_p90), 2) if r.value_p90 is not None else None,
            "valueType": r.value_type,
            "transactionType": r.transaction_type,
            "label": r.label,
            "yearsControl": round(float(r.years_control), 1) if r.years_control is not None else None,
            "optOutYear": int(opt_out_year) if opt_out_year is not None else None,
            "projectedWar": round(float(r.projected_war), 1) if r.projected_war is not None else None,
            "projectedSalary": round(float(r.projected_salary), 2) if r.projected_salary is not None else None,
            "warPerYear": round(float(r.war_per_year), 1) if r.war_per_year is not None else None,
        }
        for r in rows
    ]

    if player is not None and player.trade_value is not None:
        today_str = date.today().isoformat()
        yrs = player.years_control or 0
        cwar = player.control_war or 0
        csal = player.control_salary_cost or 0
        wpy = cwar / yrs if yrs > 0 else 0.0
        label = f"{int(yrs)}yr control, {cwar:.1f} WAR" if yrs > 0 else f"{cwar:.1f} WAR projected"
        current_entry = {
            "year": CURRENT_YEAR,
            "date": today_str,
            "value": round(float(player.trade_value), 2),
            "valueP10": round(float(player.trade_value_p10), 2) if player.trade_value_p10 is not None else None,
            "valueP90": round(float(player.trade_value_p90), 2) if player.trade_value_p90 is not None else None,
            "valueType": "mlb_surplus",
            "transactionType": None,
            "label": label,
            "yearsControl": round(float(yrs), 1),
            "optOutYear": int(opt_out_year) if opt_out_year is not None else None,
            "projectedWar": round(float(cwar), 1),
            "projectedSalary": round(float(csal), 2),
            "warPerYear": round(float(wpy), 1),
        }
        result = [r for r in result if r.get("date") != today_str]
        result.append(current_entry)
        result.sort(key=lambda r: r["date"] or f"{r['year']}-01-01")
    elif player is not None and (
        str(player.team or "").upper() == "FA"
        or (player.years_control or 0) <= 0
        or str(player.status or "") == "Free Agent"
    ):
        today_str = date.today().isoformat()
        last_pt = result[-1] if result else None
        last_val = float(last_pt.get("value") or 0) if last_pt else 0.0
        already_zero_fa = (
            last_pt is not None
            and abs(last_val) <= 0.5
            and (last_pt.get("transactionType") == "elected_fa" or last_pt.get("label") == "Free Agent")
        )
        if not already_zero_fa or (last_pt and (last_pt.get("date") or "") < today_str):
            current_entry = {
                "year": CURRENT_YEAR,
                "date": today_str,
                "value": 0.0,
                "valueP10": 0.0,
                "valueP90": 0.0,
                "valueType": "mlb_surplus",
                "transactionType": "elected_fa" if abs(last_val) > 0.5 else None,
                "label": "Free Agent",
                "yearsControl": 0.0,
                "optOutYear": None,
                "projectedWar": 0.0,
                "projectedSalary": 0.0,
                "warPerYear": 0.0,
            }
            result = [r for r in result if r.get("date") != today_str]
            result.append(current_entry)
            result.sort(key=lambda r: r["date"] or f"{r['year']}-01-01")

    if start_date:
        result = [r for r in result if (r["date"] or f"{r['year']}-01-01") >= start_date]
    if end_date:
        result = [r for r in result if (r["date"] or f"{r['year']}-12-31") <= end_date]

    result = _aggregate_tvh(result, granularity, CURRENT_YEAR)
    return JSONResponse(result)


@router.get("/{player_id}/fielding-stats")
def get_player_fielding_stats(player_id: int, db: Session = Depends(get_db)):
    from app.models.fielding_stats import FieldingStats

    try:
        player = db.query(Player).filter(
            Player.mlbam_id == player_id,
            Player.projection_type == "ros",
        ).first()

        if player is None:
            return JSONResponse([])

        mlbam_id = player.mlbam_id
        idfg = None

        conditions = []
        if mlbam_id:
            conditions.append(FieldingStats.mlb_id == int(mlbam_id))
        if idfg:
            pass

        if not conditions:
            return JSONResponse([])

        rows = (
            db.query(FieldingStats)
            .filter(or_(*conditions))
            .order_by(FieldingStats.season, FieldingStats.pos)
            .all()
        )

        if not rows:
            return JSONResponse([])

        def _fmt(v, digits=1):
            if v is None:
                return None
            return round(float(v), digits)

        result = [
            {
                "season": r.season,
                "team": r.team,
                "pos": r.pos,
                "age": _fmt(r.age, 0),
                "g": r.g,
                "gs": r.gs,
                "inn": _fmt(r.inn, 1),
                "sc_total_runs": _fmt(r.sc_total_runs),
                "sc_range_runs": _fmt(r.sc_range_runs),
                "sc_arm_runs": _fmt(r.sc_arm_runs),
                "sc_dp_runs": _fmt(r.sc_dp_runs),
                "sc_framing_runs": _fmt(r.sc_framing_runs),
                "sc_throwing_runs": _fmt(r.sc_throwing_runs),
                "sc_blocking_runs": _fmt(r.sc_blocking_runs),
                "drs": _fmt(r.drs, 0),
                "uzr": _fmt(r.uzr),
                "uzr_150": _fmt(r.uzr_150),
                "oaa": r.oaa,
                "errors": r.errors,
                "fp": _fmt(r.fp, 3),
                "is_projection": bool(r.is_projection),
            }
            for r in rows
        ]
        return JSONResponse(result)

    except Exception as e:
        logger.error(f"Error in get_player_fielding_stats: {str(e)}")
        raise HTTPException(status_code=500, detail="Internal server error")


# ── Player Bio / Awards / Draft (MLB Stats API, cached) ──────────────────

_player_info_cache: Dict[int, Tuple[float, Dict[str, Any]]] = {}
_PLAYER_INFO_CACHE_TTL = 60 * 60 * 24 * 7  # 7 days — bio data changes rarely

# Award names we consider "major" (filter out weekly/monthly/minor league awards)
_MAJOR_AWARDS = {
    "MVP", "Cy Young", "Rookie of the Year", "Silver Slugger",
    "Gold Glove", "All-Star", "Hank Aaron Award",
    "World Series Championship", "World Series MVP", "NLCS MVP", "ALCS MVP",
    "Platinum Glove", "Roberto Clemente Award",
    "Edgar Martinez Outstanding DH", "Reliever of the Year",
    "All-MLB First Team", "All-MLB Second Team",
    "Home Run Derby Winner",
}

# Keywords that indicate a non-MLB (minor league / amateur) award
_MINOR_LEAGUE_KEYWORDS = (
    "minor league", "milb", "triple-a", "double-a", "single-a",
    "aaa", "aa all-star", "futures game", "arizona fall",
    "carolina league", "texas league", "eastern league",
    "southern league", "international league",
    "pacific coast", "midwest league", "south atlantic",
    "pioneer league", "appalachian", "northwest league",
    "florida state", "california league",
    "college", "ncaa", "high school",
)


def _is_major_award(award_name: str) -> bool:
    """Check if an award name matches a major award at the MLB level (partial match)."""
    name_lower = award_name.lower()
    # Exclude any award with minor league / amateur indicators
    for kw in _MINOR_LEAGUE_KEYWORDS:
        if kw in name_lower:
            return False
    for major in _MAJOR_AWARDS:
        if major.lower() in name_lower:
            return True
    return False


async def _fetch_player_info(mlb_id: int) -> Dict[str, Any]:
    """Fetch player bio/awards/draft from MLB Stats API with caching."""
    if httpx is None:
        return {}

    now = time.time()
    if mlb_id in _player_info_cache:
        cached_time, cached_data = _player_info_cache[mlb_id]
        if now - cached_time < _PLAYER_INFO_CACHE_TTL:
            return cached_data

    url = f"https://statsapi.mlb.com/api/v1/people/{mlb_id}?hydrate=awards,draft"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            data = resp.json()
    except Exception as e:
        logger.warning(f"Failed to fetch player info for mlb_id={mlb_id}: {e}")
        return {}

    people = data.get("people", [])
    if not people:
        return {}

    p = people[0]

    # Parse bio
    bio = {
        "height": p.get("height"),
        "weight": p.get("weight"),
        "birthDate": p.get("birthDate"),
        "birthCity": p.get("birthCity"),
        "birthStateProvince": p.get("birthStateProvince"),
        "birthCountry": p.get("birthCountry"),
        "batSide": p.get("batSide", {}).get("description") if p.get("batSide") else None,
        "pitchHand": p.get("pitchHand", {}).get("description") if p.get("pitchHand") else None,
        "mlbDebutDate": p.get("mlbDebutDate"),
        "primaryNumber": p.get("primaryNumber"),
        "nickName": p.get("nickName"),
    }

    # Parse awards (filter to major awards, deduplicate by name+season)
    raw_awards = p.get("awards", [])
    major_awards = []
    seen_awards = set()
    for a in raw_awards:
        name = a.get("name", "")
        season = a.get("season")
        if not _is_major_award(name):
            continue
        key = (name, season)
        if key in seen_awards:
            continue
        seen_awards.add(key)
        major_awards.append({
            "name": name,
            "season": season,
        })
    # Sort by season desc
    major_awards.sort(key=lambda x: x.get("season", ""), reverse=True)

    # Parse draft info
    drafts_raw = p.get("drafts", [])
    draft_info = None
    if drafts_raw:
        # Take the most recent draft (Rule 4 / June Amateur Draft)
        for d in reversed(drafts_raw):
            draft_info = {
                "year": d.get("year"),
                "round": d.get("pickRound"),
                "pickNumber": d.get("pickNumber"),
                "school": d.get("school", {}).get("name") if d.get("school") else None,
                "team": d.get("team", {}).get("name") if d.get("team") else None,
            }
            break

    result = {
        "bio": bio,
        "awards": major_awards,
        "draft": draft_info,
    }
    _player_info_cache[mlb_id] = (now, result)
    return result


@router.get("/{player_id}/info")
async def get_player_info(player_id: str, db: Session = Depends(get_db)):
    """Return bio, awards, and draft info for a player from MLB Stats API."""
    try:
        pid = int(player_id)
        player = db.query(Player).filter(
            Player.mlbam_id == pid,
            Player.projection_type == "ros",
        ).first()
    except (ValueError, TypeError):
        player = None

    mlbam_id = None
    if player is not None and player.mlbam_id is not None:
        mlbam_id = player.mlbam_id
    else:
        from app.routes.historical import get_historical_player
        try:
            hist = get_historical_player(int(player_id))
            if hist and hist.get("mlbam"):
                mlbam_id = hist["mlbam"]
        except (ValueError, TypeError):
            pass

    if mlbam_id is None:
        try:
            mlbam_id = int(player_id)
        except (ValueError, TypeError):
            return JSONResponse({})

    info = await _fetch_player_info(mlbam_id)
    return JSONResponse(info)


# ── Transaction History (MLB Stats API + Spotrac, cached) ─────────────────

# Simple in-memory cache: mlb_id -> (timestamp, data)
_transaction_cache: Dict[int, Tuple[float, List[Dict[str, Any]]]] = {}
_TRANSACTION_CACHE_TTL = 60 * 60 * 24  # 24 hours

# Transaction types we want to display (filter out noise)
_IMPORTANT_TYPE_CODES = {
    "TR",   # Trade
    "SFA",  # Signed as Free Agent
    "DFA",  # Declared Free Agency (player elects FA — NOT "Designated for Assignment")
    "FA",   # Free Agency declared
    "CL",   # Claimed (waivers)
    "WV",   # Waiver
    "SC",   # Status Change (filtered below to exclude IL stints)
    "RET",  # Retirement
    "REL",  # Released
    "SE",   # Selected (to 40-man roster, Rule 5, etc.)
    "EXT",  # Contract Extension (from Spotrac)
}

# ── Spotrac contract transaction helpers ──────────────────────────────────


def _spotrac_type_to_code(txn_type: str) -> str:
    """Map Spotrac transaction_type to our display type codes."""
    mapping = {
        "extension": "EXT",
        "fa_signing": "SFA",
        "signing": "SGN",
        "elected_fa": "FA",
        "option_exercised": "EXT",
        "option_declined": "FA",
    }
    return mapping.get(txn_type, "SGN")


def _spotrac_type_desc(txn_type: str) -> str:
    """Human-readable description for Spotrac transaction types."""
    mapping = {
        "extension": "Contract Extension",
        "fa_signing": "Free Agent Signing",
        "signing": "Signed",
        "elected_fa": "Elected Free Agency",
        "option_exercised": "Option Exercised",
        "option_declined": "Option Declined",
    }
    return mapping.get(txn_type, "Transaction")

# IL / disabled-list keywords to filter OUT of Status Change transactions
_IL_KEYWORDS = (
    "injured list", "disabled list", "paternity", "bereavement",
    "restricted list", "suspended", "concussion", "covid",
)

# MLB full-name → our team abbreviation mapping
_MLB_TEAM_TO_ABBREV: Dict[str, str] = {
    "Arizona Diamondbacks": "ARI", "Atlanta Braves": "ATL", "Baltimore Orioles": "BAL",
    "Boston Red Sox": "BOS", "Chicago Cubs": "CHC", "Chicago White Sox": "CHW",
    "Cincinnati Reds": "CIN", "Cleveland Guardians": "CLE", "Cleveland Indians": "CLE",
    "Colorado Rockies": "COL", "Detroit Tigers": "DET", "Houston Astros": "HOU",
    "Kansas City Royals": "KC", "Los Angeles Angels": "LAA", "Los Angeles Dodgers": "LAD",
    "Miami Marlins": "MIA", "Florida Marlins": "MIA", "Milwaukee Brewers": "MIL",
    "Minnesota Twins": "MIN", "New York Mets": "NYM", "New York Yankees": "NYY",
    "Oakland Athletics": "ATH", "Philadelphia Phillies": "PHI", "Pittsburgh Pirates": "PIT",
    "San Diego Padres": "SD", "San Francisco Giants": "SF", "Seattle Mariners": "SEA",
    "St. Louis Cardinals": "STL", "Tampa Bay Rays": "TB", "Tampa Bay Devil Rays": "TB",
    "Texas Rangers": "TEX", "Toronto Blue Jays": "TOR", "Washington Nationals": "WSH",
    "Montreal Expos": "WSH",
}


def _build_name_index(db: Session) -> Dict[str, List[Dict[str, Any]]]:
    """Build a name→[{mlbam_id, fg_id, name}] index for matching players in trade descriptions."""
    players = db.query(
        Player.name, Player.mlbam_id
    ).filter(Player.year == CURRENT_YEAR, Player.projection_type == "ros").all()

    index: Dict[str, List[Dict[str, Any]]] = {}
    for p in players:
        if not p.name or not p.mlbam_id:
            continue
        key = p.name.lower().strip()
        index.setdefault(key, []).append({
            "name": p.name,
            "mlbam_id": p.mlbam_id,
        })
    return index


def _find_players_in_description(
    description: str, name_index: Dict[str, List[Dict[str, Any]]], exclude_mlb_id: int
) -> List[Dict[str, Any]]:
    """Parse a trade description and find referenced players in our database."""
    found = []
    seen_ids = {exclude_mlb_id}

    for _, player_list in name_index.items():
        for player in player_list:
            pname = player["name"]
            if pname in description:
                if player["mlbam_id"] not in seen_ids:
                    found.append({
                        "name": pname,
                        "mlbId": player["mlbam_id"],
                    })
                    seen_ids.add(player["mlbam_id"])

    return found


async def _fetch_transactions(mlb_id: int) -> List[Dict[str, Any]]:
    """Fetch transactions from MLB Stats API with caching."""
    if httpx is None:
        return []

    now = time.time()
    if mlb_id in _transaction_cache:
        cached_time, cached_data = _transaction_cache[mlb_id]
        if now - cached_time < _TRANSACTION_CACHE_TTL:
            return cached_data

    url = f"https://statsapi.mlb.com/api/v1/transactions?playerId={mlb_id}"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            data = resp.json()
    except Exception as e:
        logger.warning(f"Failed to fetch transactions for mlb_id={mlb_id}: {e}")
        return []

    raw = data.get("transactions", [])
    _transaction_cache[mlb_id] = (now, raw)
    return raw


@router.get("/{player_id}/team-splits")
def get_player_team_splits(player_id: str, db: Session = Depends(get_db)):
    """Return per-team MLB hitting & pitching splits for multi-team seasons."""
    from app.models.mlb_team_split import MlbTeamSplit

    try:
        mid = int(player_id)
    except (ValueError, TypeError):
        return {"hitting": [], "pitching": []}

    rows = (
        db.query(MlbTeamSplit)
        .filter(MlbTeamSplit.mlbam_id == mid)
        .order_by(MlbTeamSplit.season.asc(), MlbTeamSplit.split_order.asc())
        .all()
    )
    hitting = [r.to_dict() for r in rows if r.stat_type == "hitting"]
    pitching = [r.to_dict() for r in rows if r.stat_type == "pitching"]
    return {"hitting": hitting, "pitching": pitching}


@router.get("/{player_id}/milb-stats")
def get_player_milb_stats(player_id: str, db: Session = Depends(get_db)):
    """Return all MiLB hitting & pitching stats for a player natively by mlbam_id."""
    from app.models.milb_stats import MiLBHittingStats, MiLBPitchingStats

    try:
        mid = int(player_id)
    except (ValueError, TypeError):
        return {"hitting": [], "pitching": []}

    hitting: list[dict] = []
    pitching: list[dict] = []

    seen_h: set[tuple] = set()
    hitting_rows = (
        db.query(MiLBHittingStats)
        .filter(MiLBHittingStats.mlbam_id == mid)
        .order_by(MiLBHittingStats.season.desc(), MiLBHittingStats.level)
        .all()
    )
    for h in hitting_rows:
        key = (h.season, h.team, h.level)
        if key in seen_h:
            continue
        seen_h.add(key)
        hitting.append({
            "season": h.season,
            "team": h.team,
            "level": h.level,
            "age": h.age,
            "g": h.g,
            "pa": h.pa,
            "hr": h.hr,
            "r": h.r,
            "rbi": h.rbi,
            "sb": h.sb,
            "bb_pct": round(h.bb_pct * 100, 1) if h.bb_pct is not None else None,
            "k_pct": round(h.k_pct * 100, 1) if h.k_pct is not None else None,
            "avg": round(h.avg, 3) if h.avg is not None else None,
            "obp": round(h.obp, 3) if h.obp is not None else None,
            "slg": round(h.slg, 3) if h.slg is not None else None,
            "ops": round(h.ops, 3) if h.ops is not None else None,
            "iso": round(h.iso, 3) if h.iso is not None else None,
            "babip": round(h.babip, 3) if h.babip is not None else None,
            "woba": round(h.woba, 3) if h.woba is not None else None,
            "wrc_plus": round(h.wrc_plus, 1) if h.wrc_plus is not None else None,
            "spd": round(h.spd, 1) if h.spd is not None else None,
        })

    seen_p: set[tuple] = set()
    pitching_rows = (
        db.query(MiLBPitchingStats)
        .filter(MiLBPitchingStats.mlbam_id == mid)
        .order_by(MiLBPitchingStats.season.desc(), MiLBPitchingStats.level)
        .all()
    )
    for p in pitching_rows:
        key = (p.season, p.team, p.level)
        if key in seen_p:
            continue
        seen_p.add(key)
        pitching.append({
            "season": p.season,
            "team": p.team,
            "level": p.level,
            "age": p.age,
            "w": p.w,
            "l": p.l,
            "g": p.g,
            "gs": p.gs,
            "sv": p.sv,
            "ip": round(p.ip, 1) if p.ip is not None else None,
            "k_9": round(p.k_9, 2) if p.k_9 is not None else None,
            "bb_9": round(p.bb_9, 2) if p.bb_9 is not None else None,
            "k_bb": round(p.k_bb, 2) if p.k_bb is not None else None,
            "hr_9": round(p.hr_9, 2) if p.hr_9 is not None else None,
            "k_pct": round(p.k_pct * 100, 1) if p.k_pct is not None else None,
            "bb_pct": round(p.bb_pct * 100, 1) if p.bb_pct is not None else None,
            "avg": round(p.avg, 3) if p.avg is not None else None,
            "whip": round(p.whip, 2) if p.whip is not None else None,
            "babip": round(p.babip, 3) if p.babip is not None else None,
            "era": round(p.era, 2) if p.era is not None else None,
            "fip": round(p.fip, 2) if p.fip is not None else None,
            "xfip": round(p.xfip, 2) if p.xfip is not None else None,
        })

    return {"hitting": hitting, "pitching": pitching}


@router.get("/{player_id}/transactions")
async def get_player_transactions(player_id: str, db: Session = Depends(get_db)):
    """Return transaction history for a player, with linked players for trades.

    Merges two sources:
      1. MLB Stats API (trades, DFA, waivers, etc.)
      2. Spotrac scraped data (contract extensions, FA signings with $ details)

    Spotrac events are de-duplicated against MLB API events by date proximity
    and type to avoid showing the same signing twice.
    """
    try:
        pid = int(player_id)
        player = db.query(Player).filter(
            Player.mlbam_id == pid,
            Player.projection_type == "ros",
        ).first()
    except (ValueError, TypeError):
        player = None

    mlb_id = None
    player_name = None
    if player is not None and player.mlbam_id is not None:
        mlb_id = player.mlbam_id
        player_name = player.name
    else:
        # Fall back to historical data for MLBAM resolution
        from app.routes.historical import get_historical_player
        try:
            hist = get_historical_player(int(player_id))
            if hist and hist.get("mlbam"):
                mlb_id = hist["mlbam"]
                player_name = hist.get("name")
        except (ValueError, TypeError):
            pass

    if mlb_id is None:
        return JSONResponse([])

    raw_transactions = await _fetch_transactions(mlb_id)

    # Build name index for matching trade participants
    name_index = _build_name_index(db)

    results = []
    mlb_api_dates: set = set()  # track dates from MLB API for de-duplication

    for txn in (raw_transactions or []):
        type_code = txn.get("typeCode", "")
        if type_code not in _IMPORTANT_TYPE_CODES:
            continue

        description = txn.get("description", "")
        date = txn.get("date") or txn.get("effectiveDate", "")

        # Filter out IL stints and minor status changes
        if type_code == "SC":
            desc_lower = description.lower()
            if any(kw in desc_lower for kw in _IL_KEYWORDS):
                continue

        # Fix DFA: MLB API uses typeCode="DFA" for "Declared Free Agency"
        # (player elects FA). Remap to "FA" for correct display.
        display_type_code = type_code
        if type_code == "DFA" and "elected free agency" in description.lower():
            display_type_code = "FA"

        from_team_name = txn.get("fromTeam", {}).get("name", "") if txn.get("fromTeam") else ""
        to_team_name = txn.get("toTeam", {}).get("name", "") if txn.get("toTeam") else ""

        from_team = _MLB_TEAM_TO_ABBREV.get(from_team_name, "")
        to_team = _MLB_TEAM_TO_ABBREV.get(to_team_name, "")

        # For trades, find linked players in description
        linked_players = []
        if type_code == "TR" and description:
            linked_players = _find_players_in_description(description, name_index, mlb_id)

        results.append({
            "id": txn.get("id"),
            "date": date,
            "typeCode": display_type_code,
            "typeDesc": txn.get("typeDesc", ""),
            "description": description,
            "fromTeam": from_team,
            "fromTeamName": from_team_name,
            "toTeam": to_team,
            "toTeamName": to_team_name,
            "linkedPlayers": linked_players,
        })

        if date and display_type_code in ("SFA", "FA", "EXT"):
            mlb_api_dates.add(date[:10])  # YYYY-MM-DD

    # ── Merge Spotrac contract events ─────────────────────────────────────
    if player_name:
        spotrac_key = player_name.strip().lower()
        spotrac_rows = (
            db.query(SpotracTransaction)
            .filter(SpotracTransaction.player_name_lower == spotrac_key)
            .all()
        )

        for evt in spotrac_rows:
            evt_date = str(evt.date or "")[:10]
            desc = evt.description or ""

            # Dynamic filtering for pre-arb / arbitration / minor league (in case DB isn't refreshed)
            if evt.transaction_type in ("fa_signing", "signing"):
                desc_lower = desc.lower()
                if "arbitration" in desc_lower or "minor league" in desc_lower:
                    continue
                if "$" not in desc: # initial draft/IFA signings
                    continue
                # Pre-arb 1-year low-value checks
                if re.search(r"signed a 1 year \$[\d,]+(?:k|K)?\s+contract", desc, re.IGNORECASE):
                    sal_match = re.search(r"\$(\d{1,3}(?:,\d{3})*(?:\.\d+)?)(k|K)?", desc)
                    if sal_match:
                        try:
                            sal = float(sal_match.group(1).replace(",", ""))
                            if sal_match.group(2):
                                sal *= 1000
                            if sal <= 1500000:
                                continue
                        except ValueError:
                            pass

            # De-duplicate: skip if MLB API already has a signing on the same date
            if evt_date in mlb_api_dates and evt.transaction_type not in ("extension",):
                continue

            type_code = _spotrac_type_to_code(evt.transaction_type)
            type_desc = _spotrac_type_desc(evt.transaction_type)

            desc = evt.description or ""

            results.append({
                "id": f"spotrac-{evt_date}-{spotrac_key[:10]}",
                "date": evt_date,
                "typeCode": type_code,
                "typeDesc": type_desc,
                "description": desc,
                "fromTeam": "",
                "fromTeamName": "",
                "toTeam": evt.team or "",
                "toTeamName": "",
                "linkedPlayers": [],
            })

    # Sort by date descending (most recent first)
    results.sort(key=lambda x: x["date"], reverse=True)

    return JSONResponse(results)


# ══════════════════════════════════════════════════════════════════════════
# Exact-Parity Single-Player Revaluation Endpoints
# ══════════════════════════════════════════════════════════════════════════

_REVALUE_SNAP_LOCK = threading.Lock()
_REVALUE_SNAP_CACHE: "OrderedDict[Tuple[str, int], Dict[str, Any]]" = OrderedDict()
_REVALUE_SNAP_MAX = 256


def _load_player_revalue_snapshot(mlbam_id: int, db: Session) -> Dict[str, Any]:
    db_ver = get_active_db_version()
    key = (db_ver, int(mlbam_id))
    with _REVALUE_SNAP_LOCK:
        cached = _REVALUE_SNAP_CACHE.get(key)
        if cached is not None:
            _REVALUE_SNAP_CACHE.move_to_end(key)
            return cached

    row = (
        db.query(PlayerValuationInput)
        .filter(PlayerValuationInput.mlbam_id == int(mlbam_id))
        .first()
    )
    if row is None:
        raise HTTPException(
            status_code=404,
            detail=f"Revaluation snapshot not available for player {mlbam_id} (free agent, prospect-only, or historical).",
        )
    snap = json.loads(row.payload_json)
    with _REVALUE_SNAP_LOCK:
        _REVALUE_SNAP_CACHE[key] = snap
        _REVALUE_SNAP_CACHE.move_to_end(key)
        while len(_REVALUE_SNAP_CACHE) > _REVALUE_SNAP_MAX:
            _REVALUE_SNAP_CACHE.popitem(last=False)
    return snap


class RevalueRequest(BaseModel):
    mode: Optional[Literal["hitting", "pitching"]] = None
    # Hitting overrides
    woba: Optional[float] = Field(default=None, ge=0.180, le=0.520)
    g_bat: Optional[float] = Field(default=None, ge=1.0, le=162.0)
    pa: Optional[float] = Field(default=None, ge=1.0, le=750.0)
    position: Optional[Literal["C", "SS", "CF", "2B", "3B", "RF", "LF", "1B", "DH"]] = None
    fielding_runs: Optional[float] = Field(default=None, ge=-30.0, le=35.0)
    bsr: Optional[float] = Field(default=None, ge=-15.0, le=15.0)
    # Pitching overrides
    fip: Optional[float] = Field(default=None, ge=1.50, le=7.50)
    ip: Optional[float] = Field(default=None, ge=1.0, le=240.0)
    role: Optional[Literal["SP", "RP"]] = None
    gmli: Optional[float] = Field(default=None, ge=0.50, le=2.20)
    # Contract & control overrides
    years_control: Optional[int] = Field(default=None, ge=1, le=10)
    contract_status: Optional[Literal["current", "signed", "arb"]] = None
    annual_salary_m: Optional[float] = Field(default=None, ge=0.0, le=80.0)
    yearly_salaries_m: Optional[Dict[int, float]] = None
    yearly_statuses: Optional[Dict[int, str]] = None
    yearly_buyouts_m: Optional[Dict[int, float]] = None
    yearly_wars: Optional[Dict[int, float]] = None


@router.get("/{mlbam_id}/revalue-baseline")
def get_player_revalue_baseline(mlbam_id: int, db: Session = Depends(get_db)):
    """Return exact engine baseline inputs for the Revalue Player drawer."""
    if str(_PROJECT_ROOT) not in sys.path:
        sys.path.append(str(_PROJECT_ROOT))
    from engine.valuation.revalue import get_revalue_baseline

    snap = _load_player_revalue_snapshot(mlbam_id, db)
    return get_revalue_baseline(snap)


@router.post("/{mlbam_id}/revalue")
def post_revalue_player(
    mlbam_id: int,
    payload: RevalueRequest,
    db: Session = Depends(get_db),
):
    """Run exact production war_engine + Monte Carlo revaluation for a single player."""
    if str(_PROJECT_ROOT) not in sys.path:
        sys.path.append(str(_PROJECT_ROOT))
    from engine.valuation.revalue import revalue_single_player

    snap = _load_player_revalue_snapshot(mlbam_id, db)
    overrides = payload.model_dump(exclude_none=True)
    return revalue_single_player(snap, overrides)