import csv
import json
import math
import sys
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import desc, asc, func, or_
from typing import Any, Dict, List, Optional, Tuple
from pydantic import BaseModel, model_validator
import logging

backend_dir = Path(__file__).resolve().parent.parent.parent
if str(backend_dir) not in sys.path:
    sys.path.append(str(backend_dir))

from app.database import get_db
from app.models.player import Player
from app.models.prospect import Prospect
from app.config import CURRENT_YEAR, PROSPECT_DEFAULT_YEAR, PROSPECT_YEAR_START, PROSPECT_YEAR_END
from app.utils.filter_export import (
    clean_filter_str,
    make_csv_response,
    matches_py_rule,
    normalize_status_bucket,
    parse_filter_rules,
    parse_fv_numeric,
)

router = APIRouter()
logger = logging.getLogger(__name__)

_CALIBRATION_FILE = (
    Path(__file__).resolve().parents[4] / "data" / "generated" / "valuation_calibration.json"
)


def _get_package_gamma() -> float:
    """Load empirically calibrated package consolidation exponent (default 1.18)."""
    if _CALIBRATION_FILE.exists():
        try:
            with open(_CALIBRATION_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            return float(data.get("package_gamma", 1.18))
        except Exception:
            pass
    return 1.18


_ROSTER_SLOT_SHADOW_COST = 500_000.0


def _consolidate_package(
    asset_values: List[float],
    gamma: float,
    mlb_asset_count: Optional[int] = None,
) -> Tuple[float, float, float]:
    """Sub-additive L_gamma norm for positive-surplus assets + 40-man displacement cost for extra MLB pieces."""
    clean = [float(v) for v in asset_values if v is not None and not math.isnan(float(v))]
    if not clean:
        return 0.0, 0.0, 0.0
    raw_sum = sum(clean)
    pos = [v for v in clean if v > 0.0]
    neg = [v for v in clean if v <= 0.0]
    if len(pos) <= 1:
        pos_c = sum(pos)
    else:
        g = max(1.0, float(gamma))
        pos_c = sum(v ** g for v in pos) ** (1.0 / g)
    disp_cost = max(0, int(mlb_asset_count) - 1) * _ROSTER_SLOT_SHADOW_COST if mlb_asset_count is not None else 0.0
    consolidated = pos_c + sum(neg) - disp_cost
    penalty = consolidated - raw_sum
    return consolidated, raw_sum, penalty


class TradeAsset(BaseModel):
    name: str
    isProspect: bool
    team: Optional[str] = None
    fg_id: Optional[int] = None
    mlbam_id: Optional[int] = None
    prospect_id: Optional[int] = None


class MultiTeamSideRequest(BaseModel):
    team: str
    receiving_assets: List[TradeAsset] = []
    sending_assets: List[TradeAsset] = []
    cash_received: float = 0.0
    cash_sent: float = 0.0


class TradeRequest(BaseModel):
    side_a_assets: List[TradeAsset] = []
    side_b_assets: List[TradeAsset] = []
    side_a_cash: float = 0.0
    side_b_cash: float = 0.0
    sides: Optional[List[MultiTeamSideRequest]] = None

    @model_validator(mode="before")
    @classmethod
    def _accept_legacy_keys(cls, data: Any) -> Any:
        if isinstance(data, dict):
            if "side_a_assets" not in data and "team1_assets" in data:
                data = {**data, "side_a_assets": data["team1_assets"]}
            if "side_b_assets" not in data and "team2_assets" in data:
                data = {**data, "side_b_assets": data["team2_assets"]}
        return data


def get_player_values(asset: TradeAsset, db: Session) -> Dict[str, Any]:
    q = db.query(Player).filter(
        Player.year == CURRENT_YEAR,
        Player.projection_type == "ros",
    )
    base_player = None
    if asset.mlbam_id is not None:
        base_player = q.filter(Player.mlbam_id == asset.mlbam_id).first()
    if base_player is None:
        matches = q.filter(Player.name == asset.name).all()
        if len(matches) == 1:
            base_player = matches[0]
        elif len(matches) > 1:
            if asset.team:
                t_up = asset.team.upper()
                base_player = next((m for m in matches if (m.team or "").upper() == t_up), matches[0])
            else:
                base_player = matches[0]

    if not base_player:
        raise HTTPException(status_code=404, detail=f"Player {asset.name} not found")

    timeline_rows = (
        db.query(Player.year, Player.status)
        .filter(
            Player.mlbam_id == base_player.mlbam_id,
            Player.year >= CURRENT_YEAR,
            Player.projection_type == "ros",
        )
        .order_by(Player.year.asc())
        .all()
    )
    projections_data = [{"year": r.year, "status": r.status or ""} for r in timeline_rows]
    fa_year = base_player.fa_year or ((base_player.control_through + 1) if base_player.control_through else None)

    return {
        "type": "player",
        "id": base_player.mlbam_id,
        "mlbam_id": base_player.mlbam_id,
        "name": base_player.name,
        "team": base_player.team,
        "position": base_player.position,
        "control_war": base_player.control_war or 0,
        "trade_value": base_player.trade_value or 0,
        "trade_value_p10": base_player.trade_value_p10,
        "trade_value_p90": base_player.trade_value_p90,
        "control_salary_cost": base_player.control_salary_cost or 0,
        "control_production_value": base_player.control_production_value or 0,
        "years_control": base_player.years_control or 0,
        "probable_fa_year": base_player.probable_fa_year or fa_year,
        "fa_year": fa_year,
        "projections": projections_data,
    }


def get_prospect_values(asset: TradeAsset, db: Session) -> Dict[str, Any]:
    q = db.query(Prospect).filter(Prospect.year == PROSPECT_DEFAULT_YEAR)
    prospect = None
    if asset.prospect_id is not None:
        prospect = q.filter(Prospect.id == asset.prospect_id).first()
    if prospect is None and asset.mlbam_id is not None:
        prospect = q.filter(Prospect.mlbam_id == asset.mlbam_id).first()
    if prospect is None:
        matches = q.filter(Prospect.name == asset.name).all()
        if len(matches) == 1:
            prospect = matches[0]
        elif len(matches) > 1:
            if asset.team:
                t_up = asset.team.upper()
                prospect = next((m for m in matches if (m.org or "").upper() == t_up), matches[0])
            else:
                prospect = matches[0]

    if not prospect:
        raise HTTPException(status_code=404, detail=f"Prospect {asset.name} not found")

    val = prospect.get_value(PROSPECT_DEFAULT_YEAR) or 0

    return {
        "type": "prospect",
        "id": prospect.mlbam_id or prospect.id,
        "prospect_id": prospect.id,
        "mlbam_id": prospect.mlbam_id,
        "name": prospect.name,
        "team": prospect.org,
        "position": prospect.position,
        "level": prospect.level,
        "eta": prospect.eta,
        "fv": prospect.fv,
        "trade_value": val,
        "trade_value_p10": prospect.trade_value_p10,
        "trade_value_p90": prospect.trade_value_p90,
        "control_salary_cost": 0,
        "control_production_value": val,
        "years_control": 6,
        "probable_fa_year": None,
        "fa_year": None,
        "projections": [],
    }


def _summarize_trade_side(
    assets: List[Dict[str, Any]], gamma: float, cash_received: float = 0.0
) -> Dict[str, Any]:
    surpluses = [a["trade_value"] or 0.0 for a in assets]
    mlb_cnt = sum(1 for a in assets if a.get("type") == "player")
    consolidated, raw_sum, penalty = _consolidate_package(surpluses, gamma, mlb_asset_count=mlb_cnt)

    p10_vals = [a["trade_value_p10"] if a.get("trade_value_p10") is not None else (a["trade_value"] or 0.0) for a in assets]
    p90_vals = [a["trade_value_p90"] if a.get("trade_value_p90") is not None else (a["trade_value"] or 0.0) for a in assets]
    c_p10, _, _ = _consolidate_package(p10_vals, gamma, mlb_asset_count=mlb_cnt)
    c_p90, _, _ = _consolidate_package(p90_vals, gamma, mlb_asset_count=mlb_cnt)

    cash = float(cash_received or 0.0)
    base_salary = sum(a["control_salary_cost"] or 0 for a in assets)

    return {
        "consolidated_surplus": round(consolidated + cash),
        "raw_surplus_sum": round(raw_sum + cash),
        "consolidation_penalty": round(penalty),
        "cash_received": round(cash),
        "surplus_p10": round(c_p10 + cash),
        "surplus_p90": round(c_p90 + cash),
        "control_salary_cost": round(base_salary - cash),
        "control_production_value": round(sum(a["control_production_value"] or 0 for a in assets)),
        "assets": assets,
    }


@router.post("/analyze")
def analyze_trade(trade: TradeRequest, db: Session = Depends(get_db)):
    try:
        gamma = _get_package_gamma()

        # Multi-team (3+ team) trade mode
        if trade.sides and len(trade.sides) >= 2:
            evaluated_sides = []
            for side in trade.sides:
                rec_assets = [
                    get_prospect_values(a, db) if a.isProspect else get_player_values(a, db)
                    for a in side.receiving_assets
                ]
                snd_assets = [
                    get_prospect_values(a, db) if a.isProspect else get_player_values(a, db)
                    for a in side.sending_assets
                ]
                rec_summary = _summarize_trade_side(rec_assets, gamma, side.cash_received)
                snd_summary = _summarize_trade_side(snd_assets, gamma, side.cash_sent)
                rec_war = sum(float(a.get("control_war") or 0.0) for a in rec_assets)
                snd_war = sum(float(a.get("control_war") or 0.0) for a in snd_assets)
                evaluated_sides.append({
                    "team": side.team.upper(),
                    "receiving": rec_summary,
                    "sending": snd_summary,
                    "net_surplus": round(rec_summary["consolidated_surplus"] - snd_summary["consolidated_surplus"]),
                    "net_salary": round(rec_summary["control_salary_cost"] - snd_summary["control_salary_cost"]),
                    "net_war": round(rec_war - snd_war, 1),
                    "receiving_war": round(rec_war, 1),
                    "sending_war": round(snd_war, 1),
                })
            return {
                "sides": evaluated_sides,
                "package_gamma": gamma,
            }

        side_a_assets = [
            get_prospect_values(a, db) if a.isProspect else get_player_values(a, db)
            for a in trade.side_a_assets
        ]
        side_b_assets = [
            get_prospect_values(a, db) if a.isProspect else get_player_values(a, db)
            for a in trade.side_b_assets
        ]

        return {
            "side_a": _summarize_trade_side(side_a_assets, gamma, trade.side_a_cash),
            "side_b": _summarize_trade_side(side_b_assets, gamma, trade.side_b_cash),
            "package_gamma": gamma,
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error analyzing trade: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/prospects")
async def get_all_prospects(
    player_type: str = Query(..., description="Either 'hitter' or 'pitcher'"),
    year: int = Query(PROSPECT_DEFAULT_YEAR, ge=PROSPECT_YEAR_START, le=PROSPECT_YEAR_END),
    db: Session = Depends(get_db),
):
    from app.routes.prospects import get_prospects
    result = await get_prospects(
        player_type=player_type, year=year,
        page=1, page_size=500, slim=True, db=db,
    )
    return {"players": result["players"]}


def _matches_position_filter(pos_str: Optional[str], role_str: Optional[str], target_pos: str) -> bool:
    """Match MLB or prospect positions (including slash combos and LHP/RHP -> SP/RP via role)."""
    t = target_pos.upper().strip()
    pos_u = (pos_str or "").upper().strip()
    role_u = (role_str or "").upper().strip()
    tokens = [tok.strip() for tok in pos_u.split("/") if tok.strip()]

    if t == "OF":
        return any(tok in ("OF", "LF", "CF", "RF") for tok in tokens)
    if t in ("SP", "RP"):
        if role_u == t:
            return True
        return t in tokens
    return t in tokens


def _matches_age_filter(age_val: Optional[float], op: Optional[str], target: Optional[int]) -> bool:
    if target is None or not op:
        return True
    if age_val is None:
        return False
    if op == ">=":
        return float(age_val) >= target
    if op == "<=":
        return float(age_val) <= target
    if op == "=":
        return int(float(age_val)) == target
    return True


_TRADE_VAL_RULE_ALLOWLIST: Dict[str, Dict[str, Any]] = {
    "tv": {"key": "trade_value", "unit": "millions"},
    "war_y1": {"key": "projected_war_y1", "unit": "raw"},
    "ctrl_yrs": {"key": "years_control", "unit": "raw"},
    "ctrl_war": {"key": "control_war", "unit": "raw"},
    "war_per_yr": {"key": "avg_war", "unit": "raw"},
    "wrc_plus": {"key": "wrc_plus", "unit": "raw"},
    "fip": {"key": "fip", "unit": "raw"},
    "era": {"key": "era", "unit": "raw"},
    "prod": {"key": "control_production_value", "unit": "millions"},
    "sal": {"key": "control_salary_cost", "unit": "millions"},
    "p10": {"key": "trade_value_p10", "unit": "millions"},
    "p90": {"key": "trade_value_p90", "unit": "millions"},
    "age": {"key": "age", "unit": "raw"},
    "fv": {"key": "fv_num", "unit": "raw"},
    "g": {"key": "g_bat_y1", "unit": "raw"},
    "ip": {"key": "ip_y1", "unit": "raw"},
}


@router.get("/trade-val-rank")
def get_trade_value_rankings(
    db: Session = Depends(get_db),
    level: str = Query("all", pattern="^(all|mlb|prospects)$"),
    team: Optional[str] = None,
    position: Optional[str] = None,
    player_type: Optional[str] = None,
    control: Optional[str] = None,
    status: Optional[str] = None,
    min_ctrl: Optional[int] = None,
    max_ctrl: Optional[int] = None,
    surplus: Optional[str] = None,
    search: Optional[str] = None,
    age_operator: Optional[str] = None,
    age_value: Optional[int] = None,
    min_age: Optional[int] = None,
    max_age: Optional[int] = None,
    min_tv: Optional[float] = None,
    max_tv: Optional[float] = None,
    min_war_y1: Optional[float] = None,
    min_ctrl_war: Optional[float] = None,
    max_ctrl_salary: Optional[float] = None,
    min_fv: Optional[int] = None,
    min_g: Optional[int] = None,
    min_ip: Optional[float] = None,
    rules: Optional[str] = None,
    format: str = Query("json", pattern="^(json|csv)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=100),
    sort_by: str = Query(
        "trade_value",
        pattern="^(name|team|position|age|trade_value|trade_value_p10|trade_value_p90|variance_spread|projected_war_y1|wrc_plus|fip|era|control_war|avg_war|control_salary_cost|avg_salary_cost|control_through|years_control|projected_15yr_war|projected_15yr_value|past_career_war|past_career_value|control_production_value)$",
    ),
    sort_direction: str = Query("desc", pattern="^(asc|desc)$"),
):
    try:
        from app.database import fold_text

        team = clean_filter_str(team)
        position = clean_filter_str(position)
        player_type = clean_filter_str(player_type)
        control = clean_filter_str(control)
        status = clean_filter_str(status)
        surplus = clean_filter_str(surplus)
        search = clean_filter_str(search)
        rules = clean_filter_str(rules)

        parsed_rules: List[Tuple[str, str, float]] = []
        if rules:
            try:
                parsed_rules = parse_filter_rules(rules, _TRADE_VAL_RULE_ALLOWLIST)
            except ValueError as ve:
                raise HTTPException(status_code=400, detail=str(ve))

        search_folded = fold_text(search.strip()) if (search and search.strip()) else None
        team_upper = team.upper().strip() if team else None
        status_norm = status.strip().lower() if status else None

        # Always collect active MLB mlbam_ids first so strict 1-row-per-mlbam_id
        # deduplication matches the Trade Simulator regardless of `level` filter.
        mlb_rows_all = (
            db.query(Player)
            .filter(
                Player.year == CURRENT_YEAR,
                Player.projection_type == "ros",
                Player.trade_value.isnot(None),
            )
            .all()
        )
        mlb_ids: set[int] = {int(p.mlbam_id) for p in mlb_rows_all if p.mlbam_id is not None}

        # Pull Year-1 (CURRENT_YEAR + 1 = 2027) ROS projections for '27 WAR, wRC+, FIP, ERA, status, G, IP
        y1_year = CURRENT_YEAR + 1
        y1_rows = (
            db.query(
                Player.mlbam_id,
                Player.war_bat,
                Player.war_pit,
                Player.wrc_plus,
                Player.fip,
                Player.era,
                Player.status,
                Player.g_bat,
                Player.ip,
            )
            .filter(
                Player.year == y1_year,
                Player.projection_type == "ros",
                Player.mlbam_id.isnot(None),
            )
            .all()
        )
        y1_map: Dict[int, Dict[str, Any]] = {}
        for r in y1_rows:
            mid_y1 = int(r.mlbam_id)
            y1_w = (
                (float(r.war_bat or 0.0) + float(r.war_pit or 0.0))
                if (r.war_bat is not None or r.war_pit is not None)
                else None
            )
            y1_map[mid_y1] = {
                "projected_war_y1": round(y1_w, 2) if y1_w is not None else None,
                "wrc_plus": r.wrc_plus,
                "fip": r.fip,
                "era": r.era,
                "status": r.status,
                "g_bat_y1": r.g_bat,
                "ip_y1": r.ip,
            }

        combined: List[Dict[str, Any]] = []
        mlb_only_filter = (
            status_norm in ("pre_arb", "arb", "signed", "fa")
            or bool(control)
            or min_ctrl is not None
            or max_ctrl is not None
            or min_war_y1 is not None
            or min_ctrl_war is not None
            or max_ctrl_salary is not None
            or (min_g is not None and min_g > 0)
            or (min_ip is not None and min_ip > 0)
        )
        prospect_only_filter = (status_norm == "prospect") or (min_fv is not None)

        if level in ("all", "mlb") and not prospect_only_filter:
            seen_mlb: set[int] = set()
            for p in mlb_rows_all:
                mid = int(p.mlbam_id) if p.mlbam_id is not None else None
                if mid is not None:
                    if mid in seen_mlb:
                        continue
                    seen_mlb.add(mid)

                if search_folded and search_folded not in fold_text(p.name or ""):
                    continue

                is_pit = (p.war_pit is not None) or ((p.position or "").upper() in ("SP", "RP", "P", "CL"))
                is_hit = (p.war_bat is not None) or ((p.position or "").upper() not in ("SP", "RP", "P", "CL"))
                if player_type == "hitter" and not is_hit:
                    continue
                if player_type == "pitcher" and not is_pit:
                    continue

                yc = p.years_control
                if control == "rental" and yc != 1:
                    continue
                if control == "2_3" and (yc is None or yc < 2 or yc > 3):
                    continue
                if control == "2plus" and (yc is None or yc < 2):
                    continue
                if control == "4plus" and (yc is None or yc < 4):
                    continue
                if control == "6plus" and (yc is None or yc < 6):
                    continue
                if min_ctrl is not None and (yc is None or yc < min_ctrl):
                    continue
                if max_ctrl is not None and (yc is None or yc > max_ctrl):
                    continue

                tv = p.trade_value
                if surplus == "positive" and (tv is None or tv <= 0):
                    continue
                if surplus == "negative" and (tv is None or tv >= 0):
                    continue
                if min_tv is not None and (tv is None or tv < min_tv * 1_000_000.0):
                    continue
                if max_tv is not None and (tv is None or tv > max_tv * 1_000_000.0):
                    continue

                p_team = (p.team or "FA").upper()
                if team_upper and p_team != team_upper:
                    continue

                if position and not _matches_position_filter(p.position, p.player_role, position):
                    continue

                if not _matches_age_filter(p.age, age_operator, age_value):
                    continue
                if min_age is not None and (p.age is None or p.age < min_age):
                    continue
                if max_age is not None and (p.age is None or p.age > max_age):
                    continue

                y1 = y1_map.get(mid) if mid is not None else None
                eff_status = (y1["status"] if (y1 and y1.get("status")) else p.status)
                if status_norm and normalize_status_bucket(eff_status, False) != status_norm:
                    continue

                y1_war = y1["projected_war_y1"] if y1 else None
                if min_war_y1 is not None and (y1_war is None or y1_war < min_war_y1):
                    continue
                if min_ctrl_war is not None and (p.control_war is None or p.control_war < min_ctrl_war):
                    continue
                if max_ctrl_salary is not None and (p.control_salary_cost is None or p.control_salary_cost > max_ctrl_salary * 1_000_000.0):
                    continue

                g_y1 = y1["g_bat_y1"] if y1 else None
                ip_y1 = y1["ip_y1"] if y1 else None
                if min_g is not None and min_g > 0 and (g_y1 is None or g_y1 < min_g):
                    continue
                if min_ip is not None and min_ip > 0 and (ip_y1 is None or ip_y1 < min_ip):
                    continue

                row_dict = {
                    "id": p.mlbam_id,
                    "mlbam_id": p.mlbam_id,
                    "name": p.name,
                    "team": p.team,
                    "position": p.position,
                    "player_role": p.player_role,
                    "status": eff_status,
                    "age": p.age,
                    "trade_value": p.trade_value,
                    "trade_value_p10": p.trade_value_p10,
                    "trade_value_p50": p.trade_value_p50,
                    "trade_value_p90": p.trade_value_p90,
                    "variance_spread": (
                        float(p.trade_value_p90) - float(p.trade_value_p10)
                        if (p.trade_value_p90 is not None and p.trade_value_p10 is not None)
                        else None
                    ),
                    "projected_war_y1": y1_war,
                    "g_bat_y1": g_y1,
                    "ip_y1": ip_y1,
                    "wrc_plus": y1["wrc_plus"] if y1 else p.wrc_plus,
                    "fip": y1["fip"] if y1 else p.fip,
                    "era": y1["era"] if y1 else p.era,
                    "control_war": p.control_war,
                    "avg_war": p.avg_war,
                    "control_salary_cost": p.control_salary_cost,
                    "avg_salary_cost": p.avg_salary_cost,
                    "control_production_value": p.control_production_value,
                    "control_surplus": p.control_surplus,
                    "control_through": p.control_through,
                    "years_control": p.years_control,
                    "projected_15yr_war": p.projected_15yr_war,
                    "projected_15yr_value": p.projected_15yr_value,
                    "past_career_war": p.past_career_war,
                    "past_career_value": p.past_career_value,
                    "asset_type": "mlb",
                    "is_prospect": False,
                    "fv": None,
                    "fv_num": None,
                    "top_100": None,
                    "org_rank": None,
                    "eta": None,
                    "prospect_level": None,
                }
                if parsed_rules and not all(
                    matches_py_rule(row_dict.get(_TRADE_VAL_RULE_ALLOWLIST[f]["key"]), op, val)
                    for f, op, val in parsed_rules
                ):
                    continue
                combined.append(row_dict)

        if level in ("all", "prospects") and not mlb_only_filter:
            # Pre-debut prospects (`has_mlb == False`, excluding any mlbam_id already in MLB pool)
            pros_rows = (
                db.query(Prospect)
                .filter(
                    Prospect.year == PROSPECT_DEFAULT_YEAR,
                    Prospect.has_mlb == False,  # noqa: E712
                    Prospect.trade_value.isnot(None),
                    Prospect.trade_value > 0,
                )
                .order_by(desc(Prospect.trade_value))
                .all()
            )
            seen_pros: set[int] = set()
            for pr in pros_rows:
                mid = int(pr.mlbam_id) if pr.mlbam_id is not None else None
                if mid is not None:
                    if mid in mlb_ids or mid in seen_pros:
                        continue
                    seen_pros.add(mid)

                if search_folded and search_folded not in fold_text(pr.name or ""):
                    continue

                pos_l = (pr.position or "").lower()
                is_pit = (pr.player_role in ("SP", "RP")) or ("p" in pos_l)
                if player_type == "hitter" and is_pit:
                    continue
                if player_type == "pitcher" and not is_pit:
                    continue

                tv = pr.trade_value
                if surplus == "positive" and (tv is None or tv <= 0):
                    continue
                if surplus == "negative" and (tv is None or tv >= 0):
                    continue
                if min_tv is not None and (tv is None or tv < min_tv * 1_000_000.0):
                    continue
                if max_tv is not None and (tv is None or tv > max_tv * 1_000_000.0):
                    continue

                p_org = (pr.org or "").upper()
                if team_upper and p_org != team_upper:
                    continue

                if position and not _matches_position_filter(pr.position, pr.player_role, position):
                    continue

                if not _matches_age_filter(pr.age, age_operator, age_value):
                    continue
                if min_age is not None and (pr.age is None or pr.age < min_age):
                    continue
                if max_age is not None and (pr.age is None or pr.age > max_age):
                    continue

                fv_num = parse_fv_numeric(pr.fv)
                if min_fv is not None and (fv_num is None or fv_num < min_fv):
                    continue

                row_dict = {
                    "id": pr.mlbam_id or pr.id,
                    "mlbam_id": pr.mlbam_id,
                    "name": pr.name,
                    "team": pr.org,
                    "position": pr.position,
                    "player_role": pr.player_role,
                    "status": None,
                    "age": int(pr.age) if pr.age is not None else None,
                    "trade_value": pr.trade_value,
                    "trade_value_p10": pr.trade_value_p10,
                    "trade_value_p50": pr.trade_value_p50,
                    "trade_value_p90": pr.trade_value_p90,
                    "variance_spread": (
                        float(pr.trade_value_p90) - float(pr.trade_value_p10)
                        if (pr.trade_value_p90 is not None and pr.trade_value_p10 is not None)
                        else None
                    ),
                    "projected_war_y1": None,
                    "g_bat_y1": None,
                    "ip_y1": None,
                    "wrc_plus": None,
                    "fip": None,
                    "era": None,
                    "control_war": None,
                    "avg_war": None,
                    "control_salary_cost": None,
                    "avg_salary_cost": None,
                    "control_production_value": None,
                    "control_surplus": None,
                    "control_through": None,
                    "years_control": None,
                    "projected_15yr_war": None,
                    "projected_15yr_value": None,
                    "past_career_war": None,
                    "past_career_value": None,
                    "asset_type": "prospect",
                    "is_prospect": True,
                    "fv": pr.fv,
                    "fv_num": fv_num,
                    "top_100": int(pr.top_100) if pr.top_100 is not None else None,
                    "org_rank": int(pr.org_rank) if pr.org_rank is not None else None,
                    "eta": int(pr.eta) if pr.eta is not None else None,
                    "prospect_level": pr.level,
                }
                if parsed_rules and not all(
                    matches_py_rule(row_dict.get(_TRADE_VAL_RULE_ALLOWLIST[f]["key"]), op, val)
                    for f, op, val in parsed_rules
                ):
                    continue
                combined.append(row_dict)

        # Sort with nulls ALWAYS last regardless of asc/desc
        reverse = sort_direction == "desc"
        non_null = [r for r in combined if r.get(sort_by) is not None]
        is_null = [r for r in combined if r.get(sort_by) is None]

        if sort_by in ("name", "team", "position"):
            non_null.sort(key=lambda r: (str(r.get(sort_by) or "").lower(), -(r.get("trade_value") or 0)), reverse=reverse)
        else:
            non_null.sort(key=lambda r: (float(r.get(sort_by) or 0), float(r.get("trade_value") or 0)), reverse=reverse)
        is_null.sort(key=lambda r: float(r.get("trade_value") or 0), reverse=True)

        ordered = non_null + is_null

        if format == "csv":
            def _m(v: Any) -> Any:
                return round(float(v) / 1_000_000.0, 2) if v is not None else ""

            def _r(v: Any, d: int = 1) -> Any:
                return round(float(v), d) if v is not None else ""

            headers = [
                "Rank", "Player", "MLBAM ID", "Asset Type", "Team", "Pos", "Age",
                "Trade Value ($M)", "2027 WAR", "Ctrl Yrs", "Ctrl WAR", "WAR/yr",
                "2027 wRC+", "2027 FIP", "2027 G", "2027 IP",
                "Prod ($M)", "Salary ($M)", "P10 ($M)", "P90 ($M)", "Status", "FV", "ETA",
            ]
            csv_rows = [
                [
                    idx, r["name"], r["mlbam_id"] or "", r["asset_type"],
                    (r["team"] or "FA").upper(), r["position"] or "",
                    r["age"] if r["age"] is not None else "",
                    _m(r["trade_value"]), _r(r["projected_war_y1"], 2),
                    r["years_control"] if r["years_control"] is not None else "",
                    _r(r["control_war"], 1), _r(r["avg_war"], 2),
                    int(round(r["wrc_plus"])) if r["wrc_plus"] is not None else "",
                    _r(r["fip"], 2),
                    int(round(r["g_bat_y1"])) if r["g_bat_y1"] is not None else "",
                    _r(r["ip_y1"], 1),
                    _m(r["control_production_value"]), _m(r["control_salary_cost"]),
                    _m(r["trade_value_p10"]), _m(r["trade_value_p90"]),
                    r["status"] or ("Prospect" if r["is_prospect"] else ""),
                    r["fv"] or "", r["eta"] or "",
                ]
                for idx, r in enumerate(ordered, start=1)
            ]
            return make_csv_response("baseballvalues-trade-values.csv", headers, csv_rows)

        total_count = len(ordered)
        start = (page - 1) * page_size
        results = ordered[start : start + page_size]

        return {
            "players": results,
            "total_count": total_count,
            "total_pages": (total_count + page_size - 1) // page_size if total_count > 0 else 0,
            "current_page": page,
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting trade value rankings: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/teams-summary")
def get_teams_summary(db: Session = Depends(get_db)):
    """Aggregate MLB surplus, control WAR, payroll, and farm value across all 30 MLB clubs."""
    try:
        mlb_rows = (
            db.query(
                Player.team,
                Player.mlbam_id,
                Player.trade_value,
                Player.control_war,
                Player.control_salary_cost,
            )
            .filter(
                Player.year == CURRENT_YEAR,
                Player.projection_type == "ros",
                Player.trade_value.isnot(None),
                Player.team.isnot(None),
            )
            .all()
        )
        teams_agg: Dict[str, Dict[str, Any]] = {}
        seen_mlb: set[int] = set()
        for r in mlb_rows:
            code = str(r.team or "").strip().upper()
            if not code or code == "FA":
                continue
            mid = int(r.mlbam_id) if r.mlbam_id is not None else None
            if mid is not None:
                if mid in seen_mlb:
                    continue
                seen_mlb.add(mid)
            slot = teams_agg.setdefault(
                code,
                {
                    "team": code,
                    "net_surplus": 0.0,
                    "farm_value": 0.0,
                    "control_war": 0.0,
                    "payroll": 0.0,
                    "mlb_count": 0,
                    "farm_count": 0,
                },
            )
            slot["net_surplus"] += float(r.trade_value or 0.0)
            slot["control_war"] += float(r.control_war or 0.0)
            slot["payroll"] += float(r.control_salary_cost or 0.0)
            slot["mlb_count"] += 1

        pros_rows = (
            db.query(Prospect.org, Prospect.mlbam_id, Prospect.trade_value, Prospect.has_mlb, Prospect.org_rank)
            .filter(
                Prospect.year == PROSPECT_DEFAULT_YEAR,
                Prospect.trade_value.isnot(None),
                Prospect.trade_value > 0,
            )
            .all()
        )
        seen_pros: set[int] = set()
        for pr in pros_rows:
            code = str(pr.org or "").strip().upper()
            if not code:
                continue
            if pr.has_mlb and pr.org_rank is None:
                continue
            mid = int(pr.mlbam_id) if pr.mlbam_id is not None else None
            if mid is not None:
                if mid in seen_pros:
                    continue
                seen_pros.add(mid)
            slot = teams_agg.setdefault(
                code,
                {
                    "team": code,
                    "net_surplus": 0.0,
                    "farm_value": 0.0,
                    "control_war": 0.0,
                    "payroll": 0.0,
                    "mlb_count": 0,
                    "farm_count": 0,
                },
            )
            slot["farm_value"] += float(pr.trade_value or 0.0)
            slot["farm_count"] += 1

        teams_list = sorted(
            teams_agg.values(),
            key=lambda x: x["net_surplus"],
            reverse=True,
        )
        for item in teams_list:
            item["net_surplus"] = round(item["net_surplus"], 1)
            item["farm_value"] = round(item["farm_value"], 1)
            item["control_war"] = round(item["control_war"], 1)
            item["payroll"] = round(item["payroll"], 1)

        return {"teams": teams_list}
    except Exception as e:
        logger.error(f"Error getting teams summary: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


# ═══════════════════════════════════════════════════════════════════════════════
#  PAST TRADES — Pre-computed trade evaluations
# ═══════════════════════════════════════════════════════════════════════════════

_PAST_TRADES_FILE = (
    Path(__file__).resolve().parents[4] / "data" / "generated" / "past_trades" / "trades.json"
)

_SALARY_BY_YEAR_DIR = (
    Path(__file__).resolve().parents[4] / "data" / "salary" / "by_year"
)

_past_trades_cache: Optional[List[Dict[str, Any]]] = None

# ── Surplus projection data (live V2 player_values_complete.csv) ─────────────

_LIVE_VALUES_FILE = (
    Path(__file__).resolve().parents[4] / "data" / "generated" / "value_by_year" / "player_values_complete.csv"
)
_SURPLUS_FILE = (
    Path(__file__).resolve().parents[4] / "data" / "generated" / "historical_values" / "surplus" / f"surplus_{CURRENT_YEAR}.csv"
)

_PROJECTION_CUTOFF = f"{CURRENT_YEAR - 1}-10-01"  # trades after this may not have actual WAR yet

_DOLLAR_PER_WAR = {
    2025: 8_500_000, 2026: 8_800_000, 2027: 9_200_000, 2028: 9_600_000,
    2029: 10_000_000, 2030: 10_400_000, 2031: 10_800_000, 2032: 11_200_000,
    2033: 11_600_000, 2034: 12_100_000, 2035: 12_600_000, 2036: 13_100_000,
    2037: 13_600_000, 2038: 14_100_000, 2039: 14_700_000,
}


def _load_surplus_projections() -> Dict[int, Dict[str, Any]]:
    """
    Load live future control projections from `player_values_complete.csv`
    -> `{mlbam_id: projection_dict}` (falling back to `surplus_{CURRENT_YEAR}.csv`).

    Only emits genuinely future control seasons (`year > CURRENT_YEAR`, or
    `year == CURRENT_YEAR` when remaining in-season WAR is non-zero) so completed
    seasons like 2025/2026 never appear as `2025p`/`2026p` on offseason trades.
    """
    if _LIVE_VALUES_FILE.exists():
        by_mlbam: Dict[int, Dict[str, Any]] = {}
        with open(_LIVE_VALUES_FILE, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            for row in reader:
                try:
                    mlbam_raw = row.get("mlbam_id", "")
                    if not mlbam_raw or mlbam_raw == "nan":
                        continue
                    mlbam_id = int(float(mlbam_raw))
                    yr = int(float(row.get("year", 0) or 0))
                except (ValueError, TypeError):
                    continue

                if yr < CURRENT_YEAR:
                    continue

                entry = by_mlbam.setdefault(mlbam_id, {
                    "name": row.get("player_name", ""),
                    "current_team": "",
                    "control_war": 0.0,
                    "control_production_value": 0.0,
                    "control_salary_cost": 0.0,
                    "trade_value": 0.0,
                    "years_control": 0,
                    "control_through": None,
                    "yearly_rows": [],
                })

                if yr == CURRENT_YEAR + 1:
                    tm_next = str(row.get("team", "") or "").strip().upper()
                    if tm_next and tm_next != "NAN":
                        entry["current_team"] = tm_next

                if yr == CURRENT_YEAR:
                    if not entry["current_team"]:
                        tm_cur = str(row.get("team", "") or "").strip().upper()
                        if tm_cur and tm_cur != "NAN":
                            entry["current_team"] = tm_cur
                    try:
                        entry["control_war"] = float(row.get("control_war") or 0.0)
                        entry["control_production_value"] = float(row.get("control_production_value") or 0.0)
                        entry["control_salary_cost"] = float(row.get("control_salary_cost") or 0.0)
                        tv_raw = row.get("trade_value", "")
                        entry["trade_value"] = float(tv_raw) if (tv_raw and tv_raw != "nan") else 0.0
                        entry["years_control"] = int(round(float(row.get("years_control") or 0)))
                        ct_raw = row.get("control_through", "")
                        entry["control_through"] = int(float(ct_raw)) if (ct_raw and ct_raw != "nan") else None
                    except (ValueError, TypeError):
                        pass

                war_raw = row.get("war", "")
                status_str = str(row.get("status", "") or "").strip()
                if war_raw and war_raw != "nan" and status_str != "Free Agent":
                    try:
                        w_val = float(war_raw)
                        # In offseason (when CURRENT_YEAR remaining WAR == 0.0), skip CURRENT_YEAR
                        if yr == CURRENT_YEAR and abs(w_val) < 0.05:
                            continue
                        entry["yearly_rows"].append({"year": yr, "war": round(w_val, 1)})
                    except ValueError:
                        pass

        projections: Dict[int, Dict[str, Any]] = {}
        for mlbam_id, entry in by_mlbam.items():
            ct = entry["control_through"]
            yearly = sorted(
                [yw for yw in entry["yearly_rows"] if ct is None or yw["year"] <= ct],
                key=lambda x: x["year"],
            )
            # Keep displayed projected_war consistent with the sum of yearly_war chips
            sum_war = round(sum(yw["war"] for yw in yearly), 1) if yearly else round(entry["control_war"], 1)
            projections[mlbam_id] = {
                "name": entry["name"],
                "current_team": entry["current_team"],
                "projected_war": sum_war,
                "projected_war_value": int(round(entry["control_production_value"])),
                "projected_salary": int(round(entry["control_salary_cost"])),
                "projected_surplus": int(round(entry["trade_value"])),
                "projected_yearly_war": yearly,
                "years_control": entry["years_control"],
                "control_through": ct,
            }
        logger.info(f"Loaded {len(projections)} live projections from {_LIVE_VALUES_FILE.name} for trade augmentation")
        return projections

    if not _SURPLUS_FILE.exists():
        logger.warning(f"Surplus file not found: {_SURPLUS_FILE}")
        return {}

    projections = {}
    with open(_SURPLUS_FILE, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            try:
                mlbam_raw = row.get("mlbam_id", "")
                if not mlbam_raw or mlbam_raw == "nan":
                    continue
                mlbam_id = int(float(mlbam_raw))
            except (ValueError, TypeError):
                continue

            yearly_war = []
            for yr in range(CURRENT_YEAR, 2041):
                col = f"WAR_{yr}"
                val = row.get(col, "")
                if val and val != "nan":
                    try:
                        yearly_war.append({"year": yr, "war": round(float(val), 1)})
                    except ValueError:
                        pass

            try:
                total_war = float(row.get("control_war", row.get("total_future_WAR", 0)) or 0)
                total_war_value = float(row.get("control_production_value", row.get("total_future_WAR_value", 0)) or 0)
                total_salary = float(row.get("control_salary_cost", row.get("total_future_salary", 0)) or 0)
                surplus = float(row.get("trade_value", row.get("surplus", 0)) or 0)
                years_control = int(round(float(row.get("years_control", 0) or 0)))
                snap_yr = int(float(row.get("snapshot_year", CURRENT_YEAR) or CURRENT_YEAR))
                control_through = (snap_yr + years_control - 1) if years_control > 0 else 0
            except (ValueError, TypeError):
                total_war = total_war_value = total_salary = surplus = 0.0
                years_control = 0
                control_through = 0

            projections[mlbam_id] = {
                "name": row.get("player_name", row.get("Name", "")),
                "projected_war": round(total_war, 1),
                "projected_war_value": int(total_war_value),
                "projected_salary": int(total_salary),
                "projected_surplus": int(surplus),
                "projected_yearly_war": yearly_war,
                "years_control": years_control,
                "control_through": control_through or None,
            }

    logger.info(f"Loaded {len(projections)} surplus projections for trade augmentation")
    return projections


def _augment_with_projections(trades: List[Dict[str, Any]]) -> None:
    """
    Augment recent trades (post-cutoff, zero WAR) with projected future values.
    Modifies trades in-place.
    """
    projections = _load_surplus_projections()
    if not projections:
        for t in trades:
            t["evaluation_type"] = "actual"
        return

    augmented_count = 0

    for trade in trades:
        trade_date = trade.get("date", "")
        total_war = trade.get("total_trade_war", 0)

        # Classify the trade
        if trade_date >= _PROJECTION_CUTOFF and abs(total_war) < 0.5:
            trade["evaluation_type"] = "projected"
        else:
            trade["evaluation_type"] = "actual"
            continue  # no augmentation needed

        # Determine earliest valid projected season for this trade
        trade_year = int(trade.get("year") or CURRENT_YEAR)
        try:
            trade_month = int(trade_date.split("-")[1]) if "-" in trade_date else 0
        except (IndexError, ValueError):
            trade_month = 0
        min_proj_yr = trade_year + 1 if trade_month >= 10 else trade_year

        # Augment each side with projected values
        for side in trade.get("sides", []):
            side_proj_war = 0.0
            side_proj_war_value = 0.0
            side_proj_salary = 0.0
            side_proj_surplus = 0.0

            for player in side.get("players_received", []):
                mlb_id = player.get("mlb_id")
                proj = projections.get(mlb_id) if mlb_id else None

                if proj:
                    filt_yearly = [yw for yw in proj["projected_yearly_war"] if yw["year"] >= min_proj_yr]
                    p_war = round(sum(yw["war"] for yw in filt_yearly), 1) if filt_yearly else proj["projected_war"]
                    player["projected_war"] = p_war
                    player["projected_war_value"] = proj["projected_war_value"]
                    player["projected_salary"] = proj["projected_salary"]
                    player["projected_surplus"] = proj["projected_surplus"]
                    player["projected_yearly_war"] = filt_yearly
                    player["years_control"] = proj.get("years_control")
                    player["control_through"] = proj.get("control_through")
                    player["has_projection"] = True

                    side_proj_war += p_war
                    side_proj_war_value += proj["projected_war_value"]
                    side_proj_salary += proj["projected_salary"]
                    side_proj_surplus += proj["projected_surplus"]
                else:
                    player["projected_war"] = None
                    player["projected_war_value"] = None
                    player["projected_salary"] = None
                    player["projected_surplus"] = None
                    player["projected_yearly_war"] = []
                    player["has_projection"] = False

            side["projected_total_war"] = round(side_proj_war, 1)
            side["projected_total_war_value"] = int(side_proj_war_value)
            side["projected_total_salary"] = int(side_proj_salary)
            side["projected_total_surplus"] = int(side_proj_surplus)

        # Re-determine winner/loser for projected trades using projected surplus
        sides = trade.get("sides", [])
        if len(sides) >= 2:
            sorted_sides = sorted(sides, key=lambda s: s.get("projected_total_surplus", 0), reverse=True)
            trade["projected_winner"] = sorted_sides[0]["team"]
            trade["projected_winner_name"] = sorted_sides[0]["team_name"]
            trade["projected_loser"] = sorted_sides[-1]["team"]
            trade["projected_loser_name"] = sorted_sides[-1]["team_name"]
            trade["projected_surplus_diff"] = (
                sorted_sides[0].get("projected_total_surplus", 0) -
                sorted_sides[-1].get("projected_total_surplus", 0)
            )
            trade["projected_total_war"] = round(
                sum(s.get("projected_total_war", 0) for s in sides), 1
            )

            # Override the "winner" fields to use projected for display
            trade["winner"] = trade["projected_winner"]
            trade["winner_name"] = trade["projected_winner_name"]
            trade["loser"] = trade["projected_loser"]
            trade["loser_name"] = trade["projected_loser_name"]
            trade["surplus_diff"] = trade["projected_surplus_diff"]

        augmented_count += 1

    logger.info(f"Augmented {augmented_count} recent trades with projected values")


_HIST_TEAM_ALIASES: Dict[str, str] = {
    "ANA": "LAA", "CAL": "LAA", "FLA": "MIA", "MON": "WSN", "TBD": "TBR",
}


def _augment_with_historical_war(trades: List[Dict[str, Any]]) -> None:
    """
    Fill in missing WAR data for trade players using the 13k-player historical
    dataset.  The pre-computed trades.json has gaps because the offline pipeline
    uses a limited crosswalk; the historical JSON has 12,999 MLBAM → IDfg
    mappings which covers most of them.

    IMPORTANT: This function ONLY fills missing data. It does NOT override
    correctly calculated fields from the offline pipeline (trades.json).

    Modifies trades in-place.
    """
    from app.routes import historical as _hist_mod
    from app.config import CURRENT_YEAR

    _hist_mod._load_historical()
    if not _hist_mod._mlbam_to_idfg or not _hist_mod._players:
        return

    mlbam_to_idfg = _hist_mod._mlbam_to_idfg
    players_db = _hist_mod._players

    augmented = 0
    for trade in trades:
        trade_year = trade.get("year", 0)
        sides_changed = False

        for side in trade.get("sides", []):
            for player in side.get("players_received", []):
                mlb_id = player.get("mlb_id")
                if not mlb_id or int(player.get("seasons_with_team") or 0) <= 0:
                    continue

                # Look up historical data via MLBAM crosswalk
                idfg = mlbam_to_idfg.get(str(mlb_id))
                if idfg is None:
                    continue
                hp = players_db.get(str(idfg))
                if hp is None:
                    continue

                to_team = player.get("to_team", "")

                # Aggregate batting + pitching WAR by year for matching team
                # Include "- - -" (multi-team split) seasons as potential matches
                war_by_year: Dict[int, float] = {}
                salary_by_year: Dict[int, int] = {}
                for season in hp.get("batting", []) + hp.get("pitching", []):
                    raw_team = season.get("team", "")
                    st = _HIST_TEAM_ALIASES.get(raw_team, raw_team)
                    is_match = (st == to_team) or (raw_team == "- - -")
                    if is_match and season["year"] >= trade_year:
                        yr = season["year"]
                        war_by_year[yr] = war_by_year.get(yr, 0) + (season.get("war") or 0)
                        salary_by_year[yr] = salary_by_year.get(yr, 0) + int(season.get("salary") or 0)

                # Check if player already has correct data from offline pipeline
                has_existing_war = bool(player.get("yearly_war")) or abs(player.get("war_with_team", 0)) > 0.01
                has_existing_seasons = (player.get("seasons_with_team", 0) or 0) > 0

                if war_by_year:
                    if not has_existing_war:
                        # Only fill if data was missing
                        # Build yearly_war list sorted by year with each year rounded to 1 decimal
                        yearly = sorted(
                            [{"year": yr, "war": round(w, 1)} for yr, w in war_by_year.items()],
                            key=lambda x: x["year"],
                        )
                        # Calculate total from rounded yearly values (not raw values)
                        # This ensures war_with_team matches sum of yearly_war display
                        total_war = round(sum(yw["war"] for yw in yearly), 1)
                        total_salary = sum(salary_by_year.values())

                        player["war_with_team"] = total_war
                        player["yearly_war"] = yearly
                        player["salary_with_team"] = total_salary
                        player["seasons_with_team"] = len(yearly)

                        # Recalculate individual WAR value (floored at $0 per season) and surplus
                        war_value = 0
                        for yr, w in war_by_year.items():
                            dpw = _DOLLAR_PER_WAR.get(yr, 8_500_000)
                            war_value += max(0.0, w) * dpw
                        player["war_value"] = max(0, int(war_value))
                        player["surplus"] = int(player["war_value"] - total_salary)

                        augmented += 1
                        sides_changed = True
                    else:
                        # Player has correct war_with_team from offline pipeline
                        # Only need to check and fix still_on_team/departure_year if needed
                        # NEVER override seasons_with_team if it's already set
                        sides_changed = False

        if sides_changed:
            # Recalculate side totals
            for side in trade.get("sides", []):
                players_list = side.get("players_received", [])
                side["total_war"] = round(sum(p.get("war_with_team", 0) for p in players_list), 1)
                side["total_salary"] = sum(p.get("salary_with_team", 0) for p in players_list)
                side["total_war_value"] = sum(p.get("war_value", 0) for p in players_list)
                side["total_surplus"] = sum(p.get("surplus", 0) for p in players_list)

            # Recalculate winner/loser for actual (non-projected) trades
            if trade.get("evaluation_type") != "projected":
                sides = trade.get("sides", [])
                if len(sides) >= 2:
                    sorted_sides = sorted(sides, key=lambda s: s.get("total_surplus", 0), reverse=True)
                    trade["winner"] = sorted_sides[0]["team"]
                    trade["winner_name"] = sorted_sides[0]["team_name"]
                    trade["loser"] = sorted_sides[-1]["team"]
                    trade["loser_name"] = sorted_sides[-1]["team_name"]
                    trade["surplus_diff"] = (
                        sorted_sides[0].get("total_surplus", 0) - sorted_sides[-1].get("total_surplus", 0)
                    )
                trade["total_trade_war"] = round(
                    sum(s.get("total_war", 0) for s in trade.get("sides", [])), 1
                )

    logger.info(f"Augmented {augmented} trade players with historical WAR data")


_TEAM_NORM_MAP: Dict[str, str] = {
    "AZ": "ARI", "ARI": "ARI", "ATL": "ATL", "BAL": "BAL", "BOS": "BOS",
    "CHC": "CHC", "CIN": "CIN", "CLE": "CLE", "COL": "COL",
    "CWS": "CHW", "CHW": "CHW", "DET": "DET", "HOU": "HOU",
    "KC": "KC", "KCR": "KC", "LAA": "LAA", "LAD": "LAD", "MIA": "MIA",
    "MIL": "MIL", "MIN": "MIN", "NYM": "NYM", "NYY": "NYY",
    "OAK": "ATH", "ATH": "ATH", "PHI": "PHI", "PIT": "PIT",
    "SD": "SD", "SDP": "SD", "SEA": "SEA", "SF": "SF", "SFG": "SF",
    "STL": "STL", "TB": "TB", "TBR": "TB", "TEX": "TEX", "TOR": "TOR",
    "WSH": "WSH", "WSN": "WSH", "FA": "FA",
}


def _norm_team_code(tm: Any) -> str:
    s = str(tm or "").strip().upper()
    return _TEAM_NORM_MAP.get(s, s)


def _attach_future_projections(trades: List[Dict[str, Any]]) -> None:
    """
    For actual (non-projected) trades, enforce acquiring-team stint boundaries
    and attach projected future WAR ONLY to players still with `to_team`.
    """
    projections = _load_surplus_projections()
    if not projections:
        return

    attached = 0
    stints_closed = 0
    for trade in trades:
        if trade.get("evaluation_type") == "projected":
            continue  # already handled by _augment_with_projections
        for side in trade.get("sides", []):
            to_tm = _norm_team_code(side.get("team"))
            for player in side.get("players_received", []):
                if not player.get("still_on_team"):
                    continue
                mlb_id = player.get("mlb_id")
                proj = projections.get(mlb_id) if mlb_id else None
                if not proj:
                    continue

                # Strict stint boundary: if live 2027 club != acquiring team (e.g. FA / re-trade),
                # close the stint and zero out forward projected WAR on this trade.
                cur_tm = _norm_team_code(proj.get("current_team"))
                if cur_tm and to_tm and cur_tm != to_tm:
                    player["still_on_team"] = False
                    actual_years = [int(yw["year"]) for yw in player.get("yearly_war", []) if yw.get("year")]
                    player["departure_year"] = max(actual_years) if actual_years else CURRENT_YEAR
                    player["projected_yearly_war"] = []
                    player["has_projection"] = False
                    player["forward_trade_value"] = 0
                    stints_closed += 1
                    continue

                if not proj.get("projected_yearly_war"):
                    continue
                actual_years_set = {yw["year"] for yw in player.get("yearly_war", [])}
                control_through = proj.get("control_through") or player.get("control_through")
                if not control_through:
                    continue

                max_proj_year = int(control_through)
                future = [
                    yw for yw in proj["projected_yearly_war"]
                    if yw["year"] not in actual_years_set
                    and yw["year"] <= max_proj_year
                ]
                if future:
                    player["projected_yearly_war"] = future
                    player["years_control"] = proj.get("years_control")
                    player["control_through"] = max_proj_year
                    player["has_projection"] = True
                    attached += 1

    if stints_closed:
        logger.info(f"Closed {stints_closed} departed-player stints (current_team != to_team)")
    if attached:
        logger.info(f"Attached future projections to {attached} still-under-control players")


# ── Contract remaining at time of trade (from Cot's by-year CSVs) ────────────

_FG_TO_COTS_TEAM: Dict[str, str] = {
    "KCR": "KC", "SDP": "SD", "SFG": "SF", "TBR": "TB", "WSN": "WSH",
}

_cots_salary_cache: Optional[Dict[tuple, int]] = None
_cots_by_name_year: Optional[Dict[tuple, int]] = None


def _load_cots_salary() -> Dict[tuple, int]:
    """Build (name_lower, team_cots, year) → total_future_salary lookup.

    For duplicate entries (same player/team/year), take the MAX value which
    represents the full contract obligation.
    Also builds a secondary index: (name_lower, year) → max total_future_salary
    for team-agnostic fallback.
    """
    global _cots_salary_cache, _cots_by_name_year
    if _cots_salary_cache is not None:
        return _cots_salary_cache

    lookup: Dict[tuple, int] = {}
    name_year: Dict[tuple, int] = {}
    if not _SALARY_BY_YEAR_DIR.exists():
        logger.warning(f"Cot's salary directory not found: {_SALARY_BY_YEAR_DIR}")
        _cots_salary_cache = lookup
        _cots_by_name_year = name_year
        return lookup

    for year in range(2014, CURRENT_YEAR):
        fpath = _SALARY_BY_YEAR_DIR / f"{year}.csv"
        if not fpath.exists():
            continue
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                reader = csv.DictReader(f)
                for row in reader:
                    name = (row.get("player") or "").strip()
                    team = (row.get("team") or "").strip()
                    tfs_raw = row.get("total_future_salary", "")
                    if not name or not team or not tfs_raw:
                        continue
                    # Skip aggregate rows
                    if "payroll" in name.lower() or "projected" in name.lower():
                        continue
                    try:
                        tfs = int(float(tfs_raw))
                    except (ValueError, TypeError):
                        continue
                    if tfs <= 0:
                        continue
                    # Cot's CSVs store league-minimum / sub-$1M salaries in $K (e.g., 555 -> $555,000)
                    if tfs < 50_000:
                        tfs *= 1_000
                    name_lc = name.lower()
                    key = (name_lc, team, year)
                    # Keep the maximum (main contract, not deferred splits)
                    if key not in lookup or tfs > lookup[key]:
                        lookup[key] = tfs
                    # Secondary index: max across all teams
                    ny_key = (name_lc, year)
                    if ny_key not in name_year or tfs > name_year[ny_key]:
                        name_year[ny_key] = tfs
        except Exception as e:
            logger.warning(f"Could not load Cot's {year}: {e}")

    logger.info(f"Loaded {len(lookup)} Cot's salary entries for contract lookup")
    _cots_salary_cache = lookup
    _cots_by_name_year = name_year
    return lookup


def _attach_contract_remaining(trades: List[Dict[str, Any]]) -> None:
    """
    Attach ``contract_remaining`` to each non-prospect player in a trade.
    Uses the Cot's by-year data to find the total remaining salary obligation
    at the time the player was traded.  The lookup checks the sending team
    (``from_team``) in the trade year, falling back to next year for
    off-season trades (Nov/Dec).
    """
    cots = _load_cots_salary()
    if not cots:
        return
    name_year_idx = _cots_by_name_year or {}

    attached = 0
    for trade in trades:
        trade_year = trade.get("year")
        trade_date = trade.get("date", "")
        if not trade_year:
            continue
        # For off-season trades, the contract data may be under next year
        trade_month = 0
        try:
            trade_month = int(trade_date.split("-")[1]) if "-" in trade_date else 0
        except (IndexError, ValueError):
            pass
        is_offseason = trade_month >= 11 or trade_month <= 2

        for side in trade.get("sides", []):
            for player in side.get("players_received", []):
                name = (player.get("name") or "").strip().lower()
                from_team_fg = player.get("from_team", "")
                if not name or not from_team_fg:
                    continue
                # Convert FG team abbreviation to Cot's format
                from_team_cots = _FG_TO_COTS_TEAM.get(from_team_fg, from_team_fg)
                # Also handle OAK→ATH for 2025+
                if from_team_fg == "OAK" and trade_year >= 2025:
                    from_team_cots = "ATH"

                # Primary lookup: trade year, from-team
                key = (name, from_team_cots, trade_year)
                val = cots.get(key)

                # Fallback: next year for off-season trades
                if val is None and is_offseason:
                    key2 = (name, from_team_cots, trade_year + 1)
                    val = cots.get(key2)

                # Fallback: any team for this name+year (covers team abbreviation mismatches)
                if val is None:
                    val = name_year_idx.get((name, trade_year))
                if val is None and is_offseason:
                    val = name_year_idx.get((name, trade_year + 1))

                if val is not None and val > 0:
                    player["contract_remaining"] = val
                    attached += 1

    if attached:
        logger.info(f"Attached contract_remaining to {attached} trade players")


# ── FV → dollar value fallback (median by FV grade from prospect model) ──────

_FV_VALUE_MAP: Dict[int, int] = {
    30: 150_000,
    35: 400_000,
    40: 1_200_000,
    45: 3_500_000,
    50: 8_500_000,
    55: 19_000_000,
    60: 38_000_000,
    65: 56_000_000,
    70: 78_000_000,
    75: 98_000_000,
    80: 120_000_000,
}


def _estimate_prospect_value(fv: int) -> int:
    """Return a dollar value estimate for a prospect based on FV grade."""
    if fv in _FV_VALUE_MAP:
        return _FV_VALUE_MAP[fv]
    # Interpolate between nearest known grades
    grades = sorted(_FV_VALUE_MAP.keys())
    if fv <= grades[0]:
        return _FV_VALUE_MAP[grades[0]]
    if fv >= grades[-1]:
        return _FV_VALUE_MAP[grades[-1]]
    for lo, hi in zip(grades, grades[1:]):
        if lo <= fv <= hi:
            frac = (fv - lo) / (hi - lo)
            return int(_FV_VALUE_MAP[lo] + frac * (_FV_VALUE_MAP[hi] - _FV_VALUE_MAP[lo]))
    return _FV_VALUE_MAP.get(50, 30_000_000)


def _augment_with_prospect_values(trades: List[Dict[str, Any]], db=None) -> None:
    """
    Enrich trade players with prospect dollar values and fix prospect_top_100.
    
    For players with prospect_fv:
      - Attempt DB lookup by name + trade year for exact value
      - Fall back to FV-based estimate
      - Fix prospect_top_100 (offline pipeline bug: bool(NaN) == True)
      - Clear salary for prospects with 0 MLB seasons (pre-arb, not rostered)
    """
    from app.database import SessionLocal

    # Build a (name_lower, year) → value lookup from the prospect DB
    close_db = False
    if db is None:
        db = SessionLocal()
        close_db = True
    try:
        all_prospects = db.query(Prospect).all()
    finally:
        if close_db:
            db.close()

    prospect_db: Dict[Tuple[str, int], Dict[str, Any]] = {}
    for p in all_prospects:
        name_lower = p.name.strip().lower() if p.name else ""
        year = p.year
        val = p.get_value(year)
        fv_str = p.fv
        prospect_db[(name_lower, year)] = {
            "value": val,
            "fv": fv_str,
            "top_100": p.top_100 is not None,
        }

    enriched = 0
    t100_fixed = 0

    for trade in trades:
        trade_year = trade.get("year", 0)
        for side in trade.get("sides", []):
            for player in side.get("players_received", []):
                prospect_fv = player.get("prospect_fv")
                if not prospect_fv:
                    continue

                name_lower = player.get("name", "").strip().lower()
                db_entry = None
                for yr_offset in [0, -1, 1, -2, 2]:
                    lookup_year = trade_year + yr_offset
                    db_entry = prospect_db.get((name_lower, lookup_year))
                    if db_entry and db_entry["value"]:
                        break

                if db_entry is not None:
                    player["prospect_top_100"] = bool(db_entry.get("top_100"))
                    t100_fixed += 1

                if db_entry and db_entry["value"]:
                    player["prospect_value"] = int(db_entry["value"])
                else:
                    player["prospect_value"] = _estimate_prospect_value(int(prospect_fv))

                # ------- Clear salary for non-rostered prospects -------
                if player.get("seasons_with_team", 0) == 0 and player.get("war_with_team", 0) == 0:
                    player["salary_with_team"] = 0
                    player["war_value"] = 0
                    # Surplus for a pure prospect = prospect_value
                    player["surplus"] = player["prospect_value"]

                enriched += 1

    # Recalculate side totals after prospect enrichment
    for trade in trades:
        for side in trade.get("sides", []):
            players_list = side.get("players_received", [])
            side["total_salary"] = sum(p.get("salary_with_team", 0) for p in players_list)
            side["total_war_value"] = sum(p.get("war_value", 0) for p in players_list)
            side["total_surplus"] = sum(p.get("surplus", 0) for p in players_list)

        # Recalculate winner/loser
        if trade.get("evaluation_type") != "projected":
            sides = trade.get("sides", [])
            if len(sides) >= 2:
                sorted_sides = sorted(sides, key=lambda s: s.get("total_surplus", 0), reverse=True)
                trade["winner"] = sorted_sides[0]["team"]
                trade["winner_name"] = sorted_sides[0]["team_name"]
                trade["loser"] = sorted_sides[-1]["team"]
                trade["loser_name"] = sorted_sides[-1]["team_name"]
                trade["surplus_diff"] = (
                    sorted_sides[0].get("total_surplus", 0) - sorted_sides[-1].get("total_surplus", 0)
                )

    logger.info(
        f"Enriched {enriched} trade players with prospect values, "
        f"fixed {t100_fixed} false top-100 flags"
    )


def _load_trade_cash_overrides() -> Dict[int, List[Dict[str, Any]]]:
    """Load curated salary-retention cash transfers from `data/past_trades/trade_cash_overrides.json`."""
    import json as _json
    from pathlib import Path as _Path

    candidates = [
        _Path(__file__).resolve().parents[4] / "data" / "past_trades" / "trade_cash_overrides.json",
        _Path("data/past_trades/trade_cash_overrides.json"),
    ]
    for p in candidates:
        if p.exists():
            try:
                raw = _json.loads(p.read_text(encoding="utf-8"))
                out: Dict[int, List[Dict[str, Any]]] = {}
                for k, v in raw.items():
                    if str(k).isdigit() and isinstance(v, dict):
                        transfers = v.get("cash_transfers") or []
                        if transfers:
                            out[int(k)] = transfers
                return out
            except Exception as exc:
                logger.warning(f"Failed to parse trade_cash_overrides.json: {exc}")
    return {}


def _load_fa_stint_breaks() -> Tuple[Dict[int, List[Tuple[str, int, str]]], Dict[str, List[Tuple[str, int, str]]]]:
    """Build player -> list of (event_date, eff_post_fa_year, event_type) for true Free Agency /
    control-terminating events so post-FA same-team re-signings (e.g., Cody Bellinger opting out
    of NYY after 2025 and signing a 5y/$162.5M FA deal with NYY in Jan 2026) do not bleed into
    the original trade stint.

    Combines `trade_value_history.csv` and `spotrac_transactions.csv` while explicitly excluding:
      - Pre-FA extensions (`extension` or Spring Training multi-year extensions)
      - Arbitration settlements (including any player with a *later* arbitration transaction)
      - Declined Early Termination Options (where the player remained on the same contract)
      - COVID-19 opt-outs
    """
    from collections import defaultdict as _dd
    from pathlib import Path as _Path

    root = _Path(__file__).resolve().parents[4]
    st_csv = root / "data" / "salary" / "spotrac_transactions.csv"
    tvh_csv = root / "data" / "generated" / "value_by_year" / "trade_value_history.csv"

    # Track latest arbitration year per player name so we never misclassify pre-FA arb deals
    # or declined club options that sent a player to arbitration (e.g., William Contreras) as FA.
    max_arb_yr_by_name: Dict[str, int] = {}
    all_spotrac_by_name: Dict[str, List[Tuple[str, int, str, str, float, float]]] = _dd(list)

    if st_csv.exists():
        try:
            with open(st_csv, "r", encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    pname = (r.get("player_name") or "").strip().lower()
                    dt = str(r.get("date") or "").strip()
                    ttype = (r.get("transaction_type") or "").strip().lower()
                    desc = str(r.get("description") or "")
                    if not pname or len(dt) < 7 or not dt[:4].isdigit():
                        continue
                    yr = int(dt[:4])
                    if ttype == "arbitration" or "avoiding arbitration" in desc.lower():
                        if yr > max_arb_yr_by_name.get(pname, 0):
                            max_arb_yr_by_name[pname] = yr
                    try:
                        yrs_val = float(r.get("years") or 0)
                    except (ValueError, TypeError):
                        yrs_val = 0.0
                    try:
                        tot_val = float(r.get("total_value") or 0)
                    except (ValueError, TypeError):
                        tot_val = 0.0
                    all_spotrac_by_name[pname].append((dt, yr, ttype, desc, yrs_val, tot_val))
        except Exception as exc:
            logger.warning(f"Failed to read spotrac_transactions.csv for FA breaks: {exc}")

    # Helper to compute the first season belonging to the *new* post-FA contract
    def _eff_yr(dt: str, yr: int, ttype: str) -> int:
        try:
            m = int(dt[5:7])
        except (ValueError, IndexError):
            m = 1
        if ttype in ("fa_signing", "signing"):
            return yr + 1 if m >= 10 else yr
        return yr + 1 if m >= 9 else yr

    by_id: Dict[int, List[Tuple[str, int, str]]] = _dd(list)
    by_name: Dict[str, List[Tuple[str, int, str]]] = _dd(list)

    # 1. Spotrac transactions
    for pname, evs in all_spotrac_by_name.items():
        evs.sort(key=lambda x: x[0])
        max_arb_yr = max_arb_yr_by_name.get(pname, 0)
        # Pre-index non-arb signings & FA breaks for lookahead on declined club options
        signing_dates = [
            dt for dt, yr, tt, desc, yv, tv in evs
            if tt in ("fa_signing", "signing")
            and "extension" not in desc.lower()
            and "arbitration" not in desc.lower()
            and "avoided" not in desc.lower()
            and "minor league" not in desc.lower()
            and tv >= 1_500_000
        ]
        break_dates = [
            dt for dt, yr, tt, desc, yv, tv in evs
            if tt in ("option_declined", "elected_fa", "non_tendered", "released")
            and "early termination" not in desc.lower()
        ]
        for dt, yr, tt, desc, yv, tv in evs:
            dl = desc.lower()
            if tt in ("elected_fa", "non_tendered"):
                by_name[pname].append((dt, _eff_yr(dt, yr, tt), tt))
            elif tt == "opt_out":
                if "covid" not in dl:
                    by_name[pname].append((dt, _eff_yr(dt, yr, tt), tt))
            elif tt == "option_declined":
                if "early termination" in dl:
                    continue
                eff = _eff_yr(dt, yr, tt)
                if max_arb_yr >= eff:
                    continue
                is_player_or_mutual = ("player option" in dl or "mutual option" in dl)
                # Club option declined -> only FA if followed by a non-arb signing within ~10 months
                followed_by_fa = any(dt <= sd <= f"{yr + 1}-08-31" for sd in signing_dates)
                if is_player_or_mutual or followed_by_fa:
                    by_name[pname].append((dt, eff, tt))
            elif tt == "fa_signing":
                if any(w in dl for w in ("arbitration", "avoided", "extension", "minor league", "pre-arb")):
                    continue
                eff = _eff_yr(dt, yr, tt)
                if max_arb_yr >= eff:
                    continue
                by_name[pname].append((dt, eff, tt))
            elif tt == "signing":
                if any(w in dl for w in ("arbitration", "avoided", "extension", "minor league", "pre-arb")):
                    continue
                if tv < 1_500_000:
                    continue
                eff = _eff_yr(dt, yr, tt)
                if max_arb_yr >= eff:
                    continue
                try:
                    m = int(dt[5:7])
                except (ValueError, IndexError):
                    m = 1
                preceded_by_break = any(f"{yr - 1}-09-01" <= bd <= dt for bd in break_dates)
                # Classic offseason FA window (Nov–Feb, <= 6y) or preceded by option decline/release
                if preceded_by_break or (m in (10, 11, 12, 1, 2) and (yv == 0 or yv <= 6)):
                    by_name[pname].append((dt, eff, "fa_signing"))

    # 2. trade_value_history.csv (carries mlbam_id directly)
    if tvh_csv.exists():
        try:
            with open(tvh_csv, "r", encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    tt = (r.get("transaction_type") or "").strip().lower()
                    if tt not in ("fa_signing", "elected_fa", "opt_out", "non_tendered", "option_declined"):
                        continue
                    dt = str(r.get("date") or "").strip()
                    lbl = str(r.get("label") or "")
                    ll = lbl.lower()
                    if len(dt) < 7 or not dt[:4].isdigit():
                        continue
                    yr = int(dt[:4])
                    pname = (r.get("player_name") or "").strip().lower()
                    eff = _eff_yr(dt, yr, tt)
                    max_arb_yr = max_arb_yr_by_name.get(pname, 0)

                    if tt == "opt_out" and "covid" in ll:
                        continue
                    if tt == "option_declined":
                        if "early termination" in ll or max_arb_yr >= eff:
                            continue
                        if not ("player option" in ll or "mutual option" in ll):
                            # Club option declined handled by Spotrac lookahead above
                            continue
                    if tt == "fa_signing":
                        if any(w in ll for w in ("arbitration", "avoided", "extension", "minor league", "pre-arb")):
                            continue
                        if max_arb_yr >= eff:
                            continue

                    mid_raw = r.get("mlbam_id")
                    if mid_raw and str(mid_raw).strip().isdigit():
                        by_id[int(mid_raw)].append((dt, eff, tt))
                    if pname:
                        by_name[pname].append((dt, eff, tt))
        except Exception as exc:
            logger.warning(f"Failed to read trade_value_history.csv for FA breaks: {exc}")

    for d in (by_id, by_name):
        for k in d:
            d[k] = sorted(set(d[k]), key=lambda x: x[0])

    return dict(by_id), dict(by_name)


def _load_extension_stint_data() -> Tuple[
    Dict[int, List[Tuple[str, str]]],
    Dict[str, List[Tuple[str, str]]],
    Dict[int, Dict[int, List[Tuple[str, float]]]],
]:
    """Load pre-FA extension events + full MLB season WAR by (mlbam_id, year) so Option A
    (trade stints run continuously through pre-FA extensions, stopping only on departure
    or Free Agency) restores extensions prematurely cut off by pre-extension control_through
    (e.g., Mookie Betts, Fernando Tatis Jr., Yordan Alvarez, Ketel Marte, Chris Sale).
    """
    from collections import defaultdict as _dd
    from pathlib import Path as _Path
    from app.database import SessionLocal
    from app.models.historical import HistoricalPlayer
    from app.models.mlb_team_split import MlbTeamSplit as MLBTeamSplit

    root = _Path(__file__).resolve().parents[4]
    st_csv = root / "data" / "salary" / "spotrac_transactions.csv"
    tvh_csv = root / "data" / "generated" / "value_by_year" / "trade_value_history.csv"

    ext_by_id: Dict[int, List[Tuple[str, str]]] = _dd(list)
    ext_by_name: Dict[str, List[Tuple[str, str]]] = _dd(list)

    if st_csv.exists():
        try:
            with open(st_csv, "r", encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    tt = (r.get("transaction_type") or "").strip().lower()
                    desc = str(r.get("description") or "")
                    if tt == "extension" or (tt == "signing" and "extension" in desc.lower()):
                        nm = (r.get("player_name") or "").strip().lower()
                        dt = str(r.get("date") or "").strip()
                        tm = _norm_team_code(r.get("team"))
                        if nm and len(dt) >= 7:
                            ext_by_name[nm].append((dt, tm))
        except Exception as exc:
            logger.warning(f"Failed to read spotrac_transactions.csv for extensions: {exc}")

    if tvh_csv.exists():
        try:
            with open(tvh_csv, "r", encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    if (r.get("transaction_type") or "").strip().lower() != "extension":
                        continue
                    dt = str(r.get("date") or "").strip()
                    if len(dt) < 7:
                        continue
                    mid_raw = r.get("mlbam_id")
                    nm = (r.get("player_name") or "").strip().lower()
                    if mid_raw and str(mid_raw).strip().isdigit():
                        ext_by_id[int(mid_raw)].append((dt, ""))
                    if nm:
                        ext_by_name[nm].append((dt, ""))
        except Exception as exc:
            logger.warning(f"Failed to read trade_value_history.csv for extensions: {exc}")

    # Load season-by-season (team, war) from HistoricalPlayer + MLBTeamSplit
    war_by_id_yr: Dict[int, Dict[int, List[Tuple[str, float]]]] = _dd(lambda: _dd(list))
    splits_by_id_yr: Dict[Tuple[int, int], Dict[str, float]] = _dd(dict)

    db = SessionLocal()
    try:
        for mid, season, tm, war in db.query(
            MLBTeamSplit.mlbam_id, MLBTeamSplit.season, MLBTeamSplit.team, MLBTeamSplit.war
        ).filter(MLBTeamSplit.mlbam_id.isnot(None)).all():
            tcode = _norm_team_code(tm)
            if tcode:
                splits_by_id_yr[(int(mid), int(season))][tcode] = (
                    splits_by_id_yr[(int(mid), int(season))].get(tcode, 0.0) + float(war or 0.0)
                )

        for mid, bat_list, pit_list in db.query(
            HistoricalPlayer.mlbam, HistoricalPlayer.batting, HistoricalPlayer.pitching
        ).filter(HistoricalPlayer.mlbam.isnot(None)).all():
            mid_i = int(mid)
            yr_team_war: Dict[Tuple[int, str], float] = _dd(float)
            for blob in (bat_list, pit_list):
                if not blob:
                    continue
                for row in blob:
                    yr_v = row.get("year") or row.get("season")
                    tm_raw = str(row.get("team") or "").strip()
                    if not yr_v or not tm_raw:
                        continue
                    yr_i = int(yr_v)
                    if "/" in tm_raw or tm_raw.upper() in ("2TM", "3TM", "4TM", "TOT"):
                        sp = splits_by_id_yr.get((mid_i, yr_i), {})
                        for st_tm, st_w in sp.items():
                            yr_team_war[(yr_i, st_tm)] = st_w
                    else:
                        yr_team_war[(yr_i, _norm_team_code(tm_raw))] += float(row.get("war") or 0.0)
            for (yr_i, tcode), w_sum in yr_team_war.items():
                war_by_id_yr[mid_i][yr_i].append((tcode, round(w_sum, 2)))
    except Exception as exc:
        logger.warning(f"Failed to load historical season WAR for extension restore: {exc}")
    finally:
        db.close()

    return dict(ext_by_id), dict(ext_by_name), dict(war_by_id_yr)


def _finalize_cumulative_and_stints(trades: List[Dict[str, Any]]) -> None:
    """
    1. Enforce strict acquiring-team stint boundaries across ALL trades, including
       terminating stints when a traded player hits Free Agency (opt-out, declined
       option, non-tender, or FA signing) and later re-signs with the same club.
    2. Apply global 2020 COVID proration (60/162) AND mid-season trade-year proration
       to realized MLB salaries; charge $0 MLB salary for 0-MLB-game MiLB players.
    3. Apply curated `trade_cash_overrides.json` salary-retention transfers (+amount
       to receiving club surplus, -amount to sending club surplus).
    4. Compute Cumulative Acquisition Value per player & per side:
       cumulative_value = realized_surplus + (forward_trade_value if still_on_team else 0)
       so PastTrades and TradeDetail display identical totals.
    """
    from datetime import date as _date
    import sys as _sys
    from app.routes.historical import _load_universal_salary, _salary_name_variants
    _repo_root_str = str(Path(__file__).resolve().parents[4])
    if _repo_root_str not in _sys.path:
        _sys.path.insert(0, _repo_root_str)
    from engine.valuation.realized_valuation import (
        calculate_trade_season_value,
        load_historical_role_lookup,
    )

    COVID_2020_FRAC = 60.0 / 162.0
    role_lookup = load_historical_role_lookup()
    projections = _load_surplus_projections()
    univ_sal = _load_universal_salary() or {}
    cash_overrides = _load_trade_cash_overrides()
    fa_breaks_by_id, fa_breaks_by_name = _load_fa_stint_breaks()
    ext_by_id, ext_by_name, hist_war_by_id_yr = _load_extension_stint_data()
    ext_restored_count = 0
    fa_trimmed_count = 0
    recomputed_sal_count = 0
    cash_applied_count = 0
    cum_count = 0

    for trade in trades:
        t_date_str = str(trade.get("date") or "")
        trade_yr = int(trade.get("year") or (int(t_date_str[:4]) if len(t_date_str) >= 4 else 0))
        post_frac: Optional[float] = None
        if len(t_date_str) >= 10 and trade_yr > 0:
            try:
                td = _date.fromisoformat(t_date_str[:10])
                if trade_yr == 2020:
                    season_start = _date(2020, 7, 23)
                    season_end = _date(2020, 9, 27)
                else:
                    season_start = _date(trade_yr, 3, 28)
                    season_end = _date(trade_yr, 9, 28)
                if season_start < td < season_end:
                    post_frac = max(0.0, min(1.0, (season_end - td).days / float((season_end - season_start).days)))
            except ValueError:
                pass

        for side in trade.get("sides", []):
            to_tm = _norm_team_code(side.get("team"))
            for player in side.get("players_received", []):
                mlb_id = player.get("mlb_id")
                mlb_int = int(mlb_id) if mlb_id else None
                proj = projections.get(mlb_int) if mlb_int else None
                seasons_wt = int(player.get("seasons_with_team") or 0)
                yearly_war = player.get("yearly_war") or []

                # 0a. Option A: Restore continuous acquiring-club seasons under pre-FA extensions
                #     that were prematurely truncated at the player's pre-extension control_through
                #     (e.g., Mookie Betts 2021–2026+, Fernando Tatis Jr. 2025–2026+, Yordan Alvarez).
                if mlb_int and to_tm and t_date_str and yearly_war and not player.get("still_on_team"):
                    pname_lc_ext = (player.get("name") or "").strip().lower()
                    max_cred_yr = max((int(yw.get("year") or 0) for yw in yearly_war), default=0)
                    cand_exts = []
                    if mlb_int in ext_by_id:
                        cand_exts.extend(ext_by_id[mlb_int])
                    if pname_lc_ext and pname_lc_ext in ext_by_name:
                        cand_exts.extend(ext_by_name[pname_lc_ext])
                    valid_exts = [
                        e for e in cand_exts
                        if e[0] >= t_date_str
                        and int(e[0][:4]) <= max_cred_yr + 1
                        and (not e[1] or e[1] == to_tm)
                    ]
                    if valid_exts and max_cred_yr > 0:
                        id_hist = hist_war_by_id_yr.get(mlb_int, {})
                        added_any = False
                        y_cursor = max_cred_yr + 1
                        while y_cursor <= CURRENT_YEAR:
                            yr_entries = id_hist.get(y_cursor, [])
                            tm_matches = [w for tm_c, w in yr_entries if tm_c == to_tm]
                            if not tm_matches:
                                # Allow a single full-season injury gap (0 MLB games anywhere) if
                                # player returned to the exact same club the following year.
                                if not yr_entries and (y_cursor + 1) <= CURRENT_YEAR and any(
                                    tm_c == to_tm for tm_c, _ in id_hist.get(y_cursor + 1, [])
                                ):
                                    y_cursor += 1
                                    continue
                                break
                            yearly_war = list(yearly_war) + [{"year": y_cursor, "war": round(sum(tm_matches), 1)}]
                            added_any = True
                            # Stop if player was traded away mid-season (played for another club in y_cursor)
                            if any(tm_c != to_tm for tm_c, _ in yr_entries):
                                break
                            y_cursor += 1
                        if added_any:
                            player["yearly_war"] = yearly_war
                            seasons_wt = len(yearly_war)
                            player["seasons_with_team"] = seasons_wt
                            player["war_with_team"] = round(
                                sum(float(yw.get("war") or 0.0) for yw in yearly_war), 1
                            )
                            last_yr = max(int(yw["year"]) for yw in yearly_war if yw.get("year"))
                            cur_tm_ext = _norm_team_code(proj.get("current_team")) if proj else ""
                            if last_yr >= CURRENT_YEAR and cur_tm_ext == to_tm:
                                player["still_on_team"] = True
                                player["departure_year"] = None
                                player["control_expired"] = False
                                ctrl_thru = proj.get("control_through") if proj else None
                                if ctrl_thru:
                                    player["control_through"] = int(ctrl_thru)
                                    player["years_control"] = proj.get("years_control")
                                    actual_yrs_set = {int(yw["year"]) for yw in yearly_war if yw.get("year")}
                                    fut = [
                                        yw for yw in (proj.get("projected_yearly_war") or [])
                                        if yw["year"] not in actual_yrs_set and yw["year"] <= int(ctrl_thru)
                                    ]
                                    if fut:
                                        player["projected_yearly_war"] = fut
                                        player["has_projection"] = True
                            else:
                                player["departure_year"] = last_yr
                                player["control_through"] = last_yr
                            ext_restored_count += 1

                # 0b. Enforce post-trade Free Agency stint boundary (prevents same-team FA
                #    re-signings like Cody Bellinger 2026–2030 from bleeding into a prior trade).
                if t_date_str and (yearly_war or player.get("still_on_team")):
                    pname_lc = (player.get("name") or "").strip().lower()
                    cand_breaks: List[Tuple[str, int, str]] = []
                    if mlb_int and mlb_int in fa_breaks_by_id:
                        cand_breaks.extend(fa_breaks_by_id[mlb_int])
                    if pname_lc and pname_lc in fa_breaks_by_name:
                        cand_breaks.extend(fa_breaks_by_name[pname_lc])
                    # Keep only FA breaks strictly after the trade date (and skip immediate
                    # offseason arb settlements within 60 days of a Nov/Dec trade).
                    post_breaks = []
                    for b_dt, b_eff_yr, b_type in cand_breaks:
                        if b_dt <= t_date_str:
                            continue
                        if b_type == "fa_signing" and len(t_date_str) >= 10 and len(b_dt) >= 10:
                            try:
                                delta_days = (_date.fromisoformat(b_dt[:10]) - _date.fromisoformat(t_date_str[:10])).days
                                if delta_days <= 60 and int(b_dt[5:7]) in (1, 2):
                                    continue
                            except ValueError:
                                pass
                        post_breaks.append((b_dt, b_eff_yr, b_type))
                    if post_breaks:
                        post_breaks.sort(key=lambda x: x[0])
                        first_b_dt, first_eff_yr, _ = post_breaks[0]
                        trimmed_yw = [
                            yw for yw in yearly_war
                            if int(yw.get("year") or 0) < first_eff_yr
                        ]
                        had_bleed = (len(trimmed_yw) < len(yearly_war)) or bool(player.get("still_on_team"))
                        if had_bleed:
                            yearly_war = trimmed_yw
                            player["yearly_war"] = yearly_war
                            seasons_wt = len(yearly_war)
                            player["seasons_with_team"] = seasons_wt
                            player["war_with_team"] = round(
                                sum(float(yw.get("war") or 0.0) for yw in yearly_war), 1
                            )
                            player["still_on_team"] = False
                            player["control_expired"] = True
                            last_pre_yr = max((int(yw["year"]) for yw in yearly_war if yw.get("year")), default=first_eff_yr - 1)
                            player["departure_year"] = last_pre_yr
                            player["control_through"] = last_pre_yr
                            player["projected_yearly_war"] = []
                            player["has_projection"] = False
                            player["forward_trade_value"] = 0
                            fa_trimmed_count += 1

                # 1. Recompute realized WAR value with historical-inflation-adjusted S-curve
                #    (2020 60/162 schedule scaling + mid-season acquisition post_frac scaling, $0 floor)
                if yearly_war:
                    war_val = 0
                    for yw in yearly_war:
                        yr_v = yw.get("year")
                        if not yr_v:
                            continue
                        yr_i = int(yr_v)
                        w_i = float(yw.get("war") or 0.0)
                        sf_i = float(post_frac) if (yr_i == trade_yr and post_frac is not None) else 1.0
                        yv = calculate_trade_season_value(
                            mlbam_id=mlb_int,
                            year=yr_i,
                            war=w_i,
                            sched_frac=sf_i,
                            role_lookup=role_lookup,
                        )
                        yw["war_value"] = yv
                        war_val += yv
                else:
                    war_val = max(0, int(round(player.get("war_value") or 0)))
                player["war_value"] = war_val

                # 2. Recompute realized salary across all seasons in yearly_war using canonical universal_salary
                #    (fixes hyphenated/accented/nickname mismatches like Dee Strange-Gordon and pre-trade Spotrac
                #    rows like Luis Arraez), prorating ONLY the trade year for mid-season acquisitions.
                sal_wt = int(round(player.get("salary_with_team") or 0))
                if seasons_wt == 0 and abs(player.get("war_with_team") or 0) < 0.01:
                    sal_wt = 0
                    player["salary_with_team"] = 0
                elif yearly_war:
                    nm_variants = _salary_name_variants(str(player.get("name") or ""))
                    total_looked_up = 0
                    matched_any = False
                    for yw in yearly_war:
                        yr_v = yw.get("year")
                        if not yr_v:
                            continue
                        yr_i = int(yr_v)
                        yr_sal = univ_sal.get(("__mlbam__", mlb_int, yr_i)) if mlb_int else None
                        if yr_sal is None:
                            for nv in nm_variants:
                                yr_sal = univ_sal.get((nv, to_tm, yr_i))
                                if yr_sal is not None:
                                    break
                        if yr_sal is None:
                            for nv in nm_variants:
                                yr_sal = univ_sal.get((nv, yr_i))
                                if yr_sal is not None:
                                    break
                        if yr_sal is not None and yr_sal > 0:
                            matched_any = True
                            eff_yr_sal = float(yr_sal)
                            if yr_i == 2020:
                                eff_yr_sal *= COVID_2020_FRAC
                            if yr_i == trade_yr and post_frac is not None:
                                eff_yr_sal *= post_frac
                            yr_sal_int = int(round(eff_yr_sal))
                            yw["salary"] = yr_sal_int
                            total_looked_up += yr_sal_int
                        else:
                            # Fallback to MLB minimum for that year (prorated for 2020 COVID & mid-season)
                            min_s = float(780_000 if yr_i >= 2026 else (760_000 if yr_i == 2025 else (740_000 if yr_i == 2024 else 700_000)))
                            if yr_i == 2020:
                                min_s *= COVID_2020_FRAC
                            if yr_i == trade_yr and post_frac is not None:
                                min_s *= post_frac
                            min_s_int = int(round(min_s))
                            yw["salary"] = min_s_int
                            total_looked_up += min_s_int
                    if matched_any:
                        sal_wt = total_looked_up
                        player["salary_with_team"] = sal_wt
                        recomputed_sal_count += 1
                    elif post_frac is not None and seasons_wt == 1 and sal_wt in (507500, 535000, 545000, 555000, 563500, 570500, 700000, 720000, 740000, 760000, 780000):
                        sal_wt = int(round(sal_wt * post_frac))
                        player["salary_with_team"] = sal_wt
                        recomputed_sal_count += 1

                # Recompute realized surplus strictly from realized WAR value - realized salary
                realized_surplus = int(war_val - sal_wt)

                # 3. Verify still_on_team against live 2027 club
                still_on = bool(player.get("still_on_team"))
                if still_on and proj:
                    cur_tm = _norm_team_code(proj.get("current_team"))
                    if cur_tm and to_tm and cur_tm != to_tm:
                        still_on = False
                        player["still_on_team"] = False
                        actual_years = [int(yw["year"]) for yw in player.get("yearly_war", []) if yw.get("year")]
                        player["departure_year"] = max(actual_years) if actual_years else CURRENT_YEAR
                        player["projected_yearly_war"] = []
                        player["has_projection"] = False

                # 4. Forward Trade Value (if still_on_team with acquiring club):
                #    player_values_complete.csv first, fallback to prospect_values.csv
                forward_tv = 0
                if still_on:
                    if proj is not None and proj.get("current_team") and _norm_team_code(proj.get("current_team")) == to_tm:
                        forward_tv = int(round(proj.get("projected_surplus") or 0))
                    elif player.get("prospect_value") is not None and (player.get("prospect_value") or 0) > 0:
                        forward_tv = int(round(player["prospect_value"]))

                cumulative_val = realized_surplus + forward_tv
                player["realized_surplus"] = realized_surplus
                player["forward_trade_value"] = forward_tv
                player["cumulative_value"] = cumulative_val
                player["surplus"] = cumulative_val
                cum_count += 1

            plist = side.get("players_received", [])
            side["total_war"] = round(sum(float(p.get("war_with_team") or 0.0) for p in plist), 1)
            side["total_war_value"] = sum(max(0, int(p.get("war_value") or 0)) for p in plist)
            side["total_salary"] = sum(int(p.get("salary_with_team") or 0) for p in plist)
            side["total_realized_surplus"] = sum(int(p.get("realized_surplus") or 0) for p in plist)
            side["total_forward_tv"] = sum(int(p.get("forward_trade_value") or 0) for p in plist)
            side["total_surplus"] = sum(int(p.get("cumulative_value") or 0) for p in plist)
            side["cash_received"] = 0
            side["cash_sent"] = 0
            side["cash_transfers"] = []

        # Apply curated salary-retention cash overrides (credit receiver, debit sender)
        tid_int = int(trade.get("trade_id") or 0)
        transfers = cash_overrides.get(tid_int, [])
        sides = trade.get("sides", [])
        if sides:
            trade["total_trade_war"] = round(sum(float(s.get("total_war") or 0.0) for s in sides), 1)
        if transfers and sides:
            trade["has_cash"] = True
            cash_applied_count += 1
            for tr in transfers:
                amt = int(round(float(tr.get("amount_m") or 0.0) * 1_000_000))
                if amt <= 0:
                    continue
                frm = _norm_team_code(tr.get("from_team"))
                to = _norm_team_code(tr.get("to_team"))
                note = tr.get("note") or ""
                for side in sides:
                    s_tm = _norm_team_code(side.get("team"))
                    if s_tm == to:
                        side["cash_received"] = int(side.get("cash_received") or 0) + amt
                        side["total_surplus"] = int(side.get("total_surplus") or 0) + amt
                        side["total_realized_surplus"] = int(side.get("total_realized_surplus") or 0) + amt
                        side["cash_transfers"].append({
                            "from_team": frm,
                            "to_team": to,
                            "amount": amt,
                            "amount_m": float(tr.get("amount_m") or 0.0),
                            "direction": "received",
                            "note": note,
                        })
                    elif s_tm == frm:
                        side["cash_sent"] = int(side.get("cash_sent") or 0) + amt
                        side["total_surplus"] = int(side.get("total_surplus") or 0) - amt
                        side["total_realized_surplus"] = int(side.get("total_realized_surplus") or 0) - amt
                        side["cash_transfers"].append({
                            "from_team": frm,
                            "to_team": to,
                            "amount": amt,
                            "amount_m": float(tr.get("amount_m") or 0.0),
                            "direction": "sent",
                            "note": note,
                        })

        if len(sides) >= 2:
            sorted_sides = sorted(sides, key=lambda s: s.get("total_surplus", 0), reverse=True)
            trade["winner"] = sorted_sides[0]["team"]
            trade["winner_name"] = sorted_sides[0].get("team_name", sorted_sides[0]["team"])
            trade["loser"] = sorted_sides[-1]["team"]
            trade["loser_name"] = sorted_sides[-1].get("team_name", sorted_sides[-1]["team"])
            trade["surplus_diff"] = int(sorted_sides[0].get("total_surplus", 0) - sorted_sides[-1].get("total_surplus", 0))

    logger.info(
        f"Finalized cumulative trade values for {cum_count:,} players "
        f"({ext_restored_count:,} extended stints restored; {fa_trimmed_count:,} post-FA stints closed; "
        f"{recomputed_sal_count:,} trade salaries recomputed from universal_salary; "
        f"{cash_applied_count} curated cash overrides applied)"
    )


def _attach_ws_championships(trades: List[Dict[str, Any]], db=None) -> None:
    """
    Flag acquired players with `ws_championships: [year, ...]` when the acquiring
    team won a World Series while the player was continuously with the acquiring club
    (`trade_date <= ws_end_date[yr]`, played on the WS postseason roster, and did not
    play for another MLB club between `trade_year` and `ws_year` — so extended players
    like Austin Barnes get [2020, 2024], while players who left and later returned in a
    different trade like Enrique Hernández get [2020] on the 2014 trade and [2024, 2025]
    on the 2023 trade).
    """
    from engine.paths import WS_CHAMPIONS_JSON as ws_path
    if not ws_path.exists():
        logger.warning(f"WS champions file not found: {ws_path}")
        return

    try:
        ws_raw = json.loads(ws_path.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning(f"Could not read WS champions JSON: {exc}")
        return

    # Build mlbam_id -> {year: set(teams)} from HistoricalPlayer so we know if a player
    # ever left the acquiring club for another team before a subsequent WS title.
    player_teams_by_yr: Dict[int, Dict[int, set[str]]] = {}
    if db is not None:
        try:
            from app.models.historical import HistoricalPlayer
            for mid, bat_j, pit_j in db.query(HistoricalPlayer.mlbam, HistoricalPlayer.batting, HistoricalPlayer.pitching).all():
                if not mid:
                    continue
                yr_map: Dict[int, set[str]] = {}
                for sec in (bat_j, pit_j):
                    if not sec:
                        continue
                    if isinstance(sec, str):
                        try:
                            sec = json.loads(sec)
                        except Exception:
                            continue
                    for row in sec:
                        yr_v = row.get("year")
                        tm_v = str(row.get("team") or "")
                        if yr_v and tm_v:
                            for part in tm_v.split("/"):
                                p_norm = _norm_team_code(part)
                                if p_norm and p_norm not in ("2TM", "3TM", "TOT", "FA"):
                                    yr_map.setdefault(int(yr_v), set()).add(p_norm)
                if yr_map:
                    player_teams_by_yr[int(mid)] = yr_map
        except Exception:
            pass

    ws_by_team: Dict[str, List[Dict[str, Any]]] = {}
    for yr_str, info in ws_raw.items():
        abbr = _norm_team_code(info.get("team_abbr"))
        if not abbr:
            continue
        ws_by_team.setdefault(abbr, []).append({
            "year": int(info["year"]),
            "ws_end_date": str(info.get("ws_end_date") or f"{info['year']}-11-05"),
            "roster": set(int(x) for x in (info.get("roster_mlbam_ids") or [])),
        })

    rings_attached = 0
    for trade in trades:
        t_date = str(trade.get("date") or "")[:10]
        if len(t_date) < 10:
            continue
        trade_yr = int(t_date[:4])
        for side in trade.get("sides", []):
            to_tm = _norm_team_code(side.get("team"))
            team_titles = ws_by_team.get(to_tm)
            if not team_titles:
                continue
            for player in side.get("players_received", []):
                mlb_id = player.get("mlb_id")
                if not mlb_id or int(player.get("seasons_with_team") or 0) <= 0:
                    continue
                mid = int(mlb_id)
                dep_yr = player.get("departure_year")
                yr_map = player_teams_by_yr.get(mid, {})
                rings: List[int] = []
                for title in team_titles:
                    yr = title["year"]
                    if t_date > title["ws_end_date"] or mid not in title["roster"]:
                        continue
                    # Within acquired control window OR stayed continuously with `to_tm` without leaving
                    within_ctrl = dep_yr is None or int(dep_yr) >= yr
                    continuous_stay = False
                    if not within_ctrl and yr_map:
                        left_team = any(
                            any(t != to_tm for t in tms)
                            for y_check, tms in yr_map.items()
                            if trade_yr < y_check <= yr
                        )
                        continuous_stay = not left_team
                    if within_ctrl or continuous_stay:
                        rings.append(yr)
                if rings:
                    player["ws_championships"] = sorted(rings)
                    rings_attached += len(rings)

    logger.info(f"Attached {rings_attached} World Series championship indicators across trades")


def _compute_confidence_and_featured(trades: List[Dict[str, Any]], db=None) -> None:
    """
    Add evaluation_confidence tiers and Notable (`is_featured`) flags to trades.
    Notable rule: involves at least one actual MLB player (`seasons_with_team > 0`
    or `abs(war_with_team) > 0.01` or MLB games played in `historical_players`)
    OR at least one Top-100 prospect (`<= 100`).
    """
    mlb_hist_ids: set[int] = set()
    hist_t100_pairs: set[tuple[int, int]] = set()
    if db is not None:
        try:
            from app.models.historical import HistoricalPlayer
            for (mid,) in db.query(HistoricalPlayer.mlbam).filter(HistoricalPlayer.mlbam.isnot(None)).all():
                if str(mid).isdigit():
                    mlb_hist_ids.add(int(mid))
        except Exception:
            pass
        try:
            from app.models.prospect import Prospect
            for p_yr, p_mid in (
                db.query(Prospect.year, Prospect.mlbam_id)
                .filter(Prospect.mlbam_id.isnot(None), Prospect.top_100.isnot(None), Prospect.top_100 <= 100)
                .all()
            ):
                if p_yr and p_mid:
                    hist_t100_pairs.add((int(p_yr), int(p_mid)))
        except Exception:
            pass

    for trade in trades:
        trade_year = int(trade.get("year") or 0)
        eval_type = trade.get("evaluation_type", "actual")

        if eval_type == "projected":
            trade["evaluation_confidence"] = "projected"
        elif trade_year <= CURRENT_YEAR - 4:
            trade["evaluation_confidence"] = "definitive"
        elif trade_year <= CURRENT_YEAR - 2:
            trade["evaluation_confidence"] = "maturing"
        else:
            trade["evaluation_confidence"] = "early"

        total_w = abs(float(trade.get("total_trade_war") or 0))
        proj_w = abs(float(trade.get("projected_total_war") or 0))
        is_notable = (total_w >= 2.0) or (proj_w >= 5.0)
        if not is_notable:
            for side in trade.get("sides", []):
                for p in side.get("players_received", []):
                    if p.get("is_cash") or p.get("is_ptbnl") or p.get("is_draft_pick"):
                        continue
                    mid = p.get("mlb_id")
                    mid_int = int(mid) if mid else None
                    t100 = p.get("prospect_top_100")
                    is_t100 = (
                        (t100 is True)
                        or (isinstance(t100, (int, float)) and 1 <= t100 <= 100)
                        or bool(mid_int and ((trade_year, mid_int) in hist_t100_pairs or (trade_year + 1, mid_int) in hist_t100_pairs))
                    )
                    max_val = max(
                        abs(float(p.get("cumulative_value") or 0)),
                        abs(float(p.get("forward_trade_value") or 0)),
                        abs(float(p.get("surplus") or 0)),
                        abs(float(p.get("prospect_value") or 0)),
                    )
                    if is_t100 or max_val >= 5_000_000.0:
                        is_notable = True
                        break
                if is_notable:
                    break
        trade["is_featured"] = is_notable

    featured_count = sum(1 for t in trades if t.get("is_featured"))
    logger.info(
        f"Computed confidence tiers and Notable flags "
        f"({featured_count} notable out of {len(trades)} trades)"
    )


def _add_has_data_flags(trades: List[Dict[str, Any]]) -> None:
    """
    Mark trade players with has_data=False when we have no meaningful
    information about their value — no WAR data, no projection, no prospect
    value.  This lets the frontend show "No Data" instead of misleading zeros.

    Modifies trades in-place.
    """
    flagged = 0
    for trade in trades:
        for side in trade.get("sides", []):
            for player in side.get("players_received", []):
                has_war = abs(player.get("war_with_team", 0)) > 0.01
                has_projection = player.get("has_projection", False)
                has_prospect_val = player.get("prospect_value") is not None and player.get("prospect_value", 0) > 0
                has_seasons = player.get("seasons_with_team", 0) > 0
                has_absorbed = bool(player.get("contract_absorbed"))

                if has_war or has_projection or has_prospect_val or has_seasons or has_absorbed:
                    player["has_data"] = True
                else:
                    player["has_data"] = False
                    flagged += 1

    logger.info(f"Flagged {flagged} trade players with has_data=False")


def _link_prospect_ids(trades: List[Dict[str, Any]], db=None) -> None:
    """
    Cross-reference trade players against:
      1. Active current-year pre-debut prospects ONLY (`year == PROSPECT_DEFAULT_YEAR` & `has_mlb == False`)
         so graduated MLB stars (Tatis Jr., Maikel Garcia, Bryce Miller, etc.) never display stale FV grades
         or get misclassified as pure prospects.
      2. Active `players` table (`has_player_page`) so we don't emit broken `/players/{id}` links.
      3. `milb_hitting_stats` / `milb_pitching_stats` fallback (`milb_summary`) so non-Top-30 minor leaguers
         (e.g. L.P. Langevin) display their latest MiLB level & stat line instead of "Unrated".

    Modifies trades in-place.
    """
    from app.database import SessionLocal
    from app.config import PROSPECT_DEFAULT_YEAR
    from app.models.milb_stats import MiLBHittingStats, MiLBPitchingStats

    close_db = False
    if db is None:
        db = SessionLocal()
        close_db = True
    try:
        from app.models.historical import HistoricalPlayer

        active_prospects = (
            db.query(Prospect)
            .filter(Prospect.year == PROSPECT_DEFAULT_YEAR, Prospect.has_mlb == False)  # noqa: E712
            .all()
        )
        mlb_player_ids = {
            int(r[0]) for r in db.query(Player.mlbam_id).filter(Player.mlbam_id.isnot(None)).distinct().all()
        } | {
            int(r[0]) for r in db.query(HistoricalPlayer.mlbam).filter(HistoricalPlayer.mlbam.isnot(None)).distinct().all()
        }
        milb_hit_rows = db.query(MiLBHittingStats).order_by(MiLBHittingStats.season.desc(), MiLBHittingStats.pa.desc()).all()
        milb_pit_rows = db.query(MiLBPitchingStats).order_by(MiLBPitchingStats.season.desc(), MiLBPitchingStats.ip.desc()).all()
    finally:
        if close_db:
            db.close()

    # Build active-only prospect lookups (by mlbam_id and exact lowercase name)
    name_lookup: Dict[str, Any] = {}
    mlbam_lookup: Dict[int, Any] = {}
    for p in active_prospects:
        nl = p.name.strip().lower() if p.name else ""
        if nl and nl not in name_lookup:
            name_lookup[nl] = p
        if p.mlbam_id:
            mlbam_lookup[int(p.mlbam_id)] = p

    # Build latest MiLB stat-line lookup (by integer mlbam_id and exact lowercase name)
    milb_by_mlbam: Dict[int, Dict[str, Any]] = {}
    milb_by_name: Dict[str, Dict[str, Any]] = {}

    for h in milb_hit_rows:
        if not h.pa or h.pa <= 0:
            continue
        avg_s = f"{h.avg:.3f}".lstrip("0") if h.avg is not None else "—"
        obp_s = f"{h.obp:.3f}".lstrip("0") if h.obp is not None else "—"
        slg_s = f"{h.slg:.3f}".lstrip("0") if h.slg is not None else "—"
        wrc_s = f", {int(round(h.wrc_plus))} wRC+" if h.wrc_plus is not None else ""
        summary = {
            "season": int(h.season),
            "level": str(h.level or "MiLB"),
            "team": str(h.team or ""),
            "stat_line": f"{int(h.pa)} PA, {avg_s}/{obp_s}/{slg_s}{wrc_s}",
        }
        mid_k = int(h.mlbam_id) if h.mlbam_id else None
        nm_k = (h.name or "").strip().lower()
        if mid_k and mid_k not in milb_by_mlbam:
            milb_by_mlbam[mid_k] = summary
        if nm_k and nm_k not in milb_by_name:
            milb_by_name[nm_k] = summary

    for pit in milb_pit_rows:
        if not pit.ip or pit.ip <= 0:
            continue
        era_s = f"{pit.era:.2f} ERA" if pit.era is not None else ""
        fip_s = f", {pit.fip:.2f} FIP" if pit.fip is not None else ""
        summary = {
            "season": int(pit.season),
            "level": str(pit.level or "MiLB"),
            "team": str(pit.team or ""),
            "stat_line": f"{pit.ip:.1f} IP{', ' + era_s if era_s else ''}{fip_s}",
        }
        mid_k = int(pit.mlbam_id) if pit.mlbam_id else None
        nm_k = (pit.name or "").strip().lower()
        if mid_k and mid_k not in milb_by_mlbam:
            milb_by_mlbam[mid_k] = summary
        if nm_k and nm_k not in milb_by_name:
            milb_by_name[nm_k] = summary

    linked = 0
    enriched = 0
    milb_enriched = 0

    # Load ALL historical prospects (2014-present) for trade-year `max_prospect_fv`
    hist_fv_by_id: Dict[tuple, int] = {}
    hist_fv_by_name: Dict[tuple, int] = {}
    for p_yr, p_mid, p_name, p_fv in (
        db.query(Prospect.year, Prospect.mlbam_id, Prospect.name, Prospect.fv)
        .filter(Prospect.fv.isnot(None))
        .all()
    ):
        try:
            fv_val = int(p_fv)
        except (ValueError, TypeError):
            continue
        if p_mid:
            k_id = (int(p_yr), int(p_mid))
            if fv_val > hist_fv_by_id.get(k_id, 0):
                hist_fv_by_id[k_id] = fv_val
        if p_name:
            k_nm = (int(p_yr), p_name.strip().lower())
            if fv_val > hist_fv_by_name.get(k_nm, 0):
                hist_fv_by_name[k_nm] = fv_val

    for trade in trades:
        trade_yr = int(trade.get("year") or 0)
        trade_max_fv: Optional[int] = None
        for side in trade.get("sides", []):
            for player in side.get("players_received", []):
                name_lower = player.get("name", "").strip().lower()
                mlb_id = player.get("mlb_id")

                # Historical prospect FV at time of trade (for all-time top-FV sorting)
                hist_fv: Optional[int] = None
                if trade_yr > 0:
                    for y_try in (trade_yr, trade_yr + 1):
                        if mlb_id and (y_try, int(mlb_id)) in hist_fv_by_id:
                            hist_fv = hist_fv_by_id[(y_try, int(mlb_id))]
                            break
                        if name_lower and (y_try, name_lower) in hist_fv_by_name:
                            hist_fv = hist_fv_by_name[(y_try, name_lower)]
                            break
                if hist_fv is not None:
                    trade_max_fv = hist_fv if trade_max_fv is None else max(trade_max_fv, hist_fv)
                player["trade_prospect_fv"] = hist_fv

                player["has_player_page"] = bool(mlb_id)

                has_mlb_proj = bool(
                    player.get("has_projection")
                    or (player.get("projected_yearly_war") and len(player.get("projected_yearly_war")) > 0)
                )
                has_mlb_actual = (player.get("seasons_with_team", 0) or 0) > 0 or abs(player.get("war_with_team", 0) or 0) > 0

                # Match ONLY against active current-year pre-debut prospects
                prospect = None
                if not has_mlb_proj and not has_mlb_actual:
                    if mlb_id:
                        prospect = mlbam_lookup.get(int(mlb_id))
                    if not prospect and name_lower:
                        prospect = name_lookup.get(name_lower)

                if prospect:
                    player["prospect_id"] = prospect.id
                    player["prospect_rank"] = prospect.org_rank
                    player["prospect_top_100"] = bool(prospect.top_100)
                    player["prospect_level"] = prospect.level
                    linked += 1

                    if prospect.fv:
                        try:
                            fv_int = int(prospect.fv)
                            player["prospect_fv"] = fv_int
                            val = prospect.get_value(prospect.year)
                            player["prospect_value"] = int(val) if val else _estimate_prospect_value(fv_int)
                            player["salary_with_team"] = 0
                            player["war_value"] = 0
                            player["surplus"] = player["prospect_value"]
                            player["trade_prospect_fv"] = (
                                fv_int
                                if player.get("trade_prospect_fv") is None
                                else max(int(player["trade_prospect_fv"]), fv_int)
                            )
                            trade_max_fv = fv_int if trade_max_fv is None else max(trade_max_fv, fv_int)
                            enriched += 1
                        except (ValueError, TypeError):
                            pass
                else:
                    # Not an active pre-debut prospect today: clear any historical/stale FV tags
                    player["prospect_fv"] = None
                    player["prospect_id"] = None
                    player["prospect_rank"] = None
                    player["prospect_top_100"] = None
                    player["prospect_level"] = None
                    player["prospect_value"] = None

                    if not has_mlb_proj and not has_mlb_actual:
                        owed = int(player.get("contract_remaining") or 0)
                        if player["has_player_page"] and owed >= 1_000_000:
                            # MLB salary dump: club absorbed guaranteed contract with 0 MLB games played
                            player["salary_with_team"] = owed
                            player["war_value"] = 0
                            player["surplus"] = -owed
                            player["contract_absorbed"] = True
                            enriched += 1
                        else:
                            # Never appeared in MLB for this club and no guaranteed salary dump:
                            # do not charge a phantom $780K MLB minimum salary
                            if player.get("salary_with_team", 0) > 0:
                                player["salary_with_team"] = 0
                                player["war_value"] = 0
                                player["surplus"] = 0
                                enriched += 1
                            # Only attach MiLB stat line to true minor leaguers (no MLB career)
                            if not player["has_player_page"]:
                                milb_info = (milb_by_mlbam.get(int(mlb_id)) if mlb_id else None) or milb_by_name.get(name_lower)
                                if milb_info:
                                    player["milb_summary"] = milb_info
                                    milb_enriched += 1

        trade["max_prospect_fv"] = trade_max_fv

    # Recalculate side totals after prospect enrichment
    if enriched > 0:
        for trade in trades:
            for side in trade.get("sides", []):
                players_list = side.get("players_received", [])
                side["total_salary"] = sum(p.get("salary_with_team", 0) for p in players_list)
                side["total_war_value"] = sum(p.get("war_value", 0) for p in players_list)
                side["total_surplus"] = sum(p.get("surplus", 0) for p in players_list)

            # Recalculate winner/loser
            if trade.get("evaluation_type") != "projected":
                sides = trade.get("sides", [])
                if len(sides) >= 2:
                    sorted_sides = sorted(sides, key=lambda s: s.get("total_surplus", 0), reverse=True)
                    trade["winner"] = sorted_sides[0]["team"]
                    trade["winner_name"] = sorted_sides[0]["team_name"]
                    trade["loser"] = sorted_sides[-1]["team"]
                    trade["loser_name"] = sorted_sides[-1]["team_name"]
                    trade["surplus_diff"] = (
                        sorted_sides[0].get("total_surplus", 0) - sorted_sides[-1].get("total_surplus", 0)
                    )

    logger.info(
        f"Linked {linked} active prospects, enriched {enriched} FV values, "
        f"attached {milb_enriched} MiLB summaries"
    )


# ═══════════════════════════════════════════════════════════════════════════════
#  DB-backed past-trade endpoints
# ═══════════════════════════════════════════════════════════════════════════════

from app.models.past_trade import PastTrade

_SORT_COLUMN_MAP = {
    "date": PastTrade.date,
    "surplus_diff": PastTrade.surplus_diff,
    "total_trade_war": PastTrade.total_trade_war,
    "max_prospect_fv": PastTrade.max_prospect_fv,
    "n_players": PastTrade.n_players,
}


@router.get("/past-trades")
def get_past_trades(
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    sort_by: str = Query("date", pattern="^(date|surplus_diff|total_trade_war|max_prospect_fv|n_players)$"),
    sort_dir: str = Query("desc", pattern="^(asc|desc)$"),
    team: Optional[str] = None,
    year: Optional[int] = None,
    min_war: Optional[float] = None,
    search: Optional[str] = None,
    featured: Optional[bool] = None,
    confidence: Optional[str] = None,
    format: str = Query("json", pattern="^(json|csv)$"),
    db: Session = Depends(get_db),
):
    """List all evaluated past trades with sorting, filtering, and pagination."""
    query = db.query(PastTrade)

    # ── Filtering ────────────────────────────────────────────────────────
    if team:
        team_upper = team.upper()
        query = query.filter(PastTrade.teams_csv.contains(team_upper))

    if year:
        query = query.filter(PastTrade.year == year)

    if min_war is not None:
        query = query.filter(PastTrade.total_trade_war >= min_war)

    if featured is not None:
        query = query.filter(PastTrade.is_featured == featured)

    if confidence:
        query = query.filter(PastTrade.evaluation_confidence == confidence)

    if search:
        from app.database import fold_text
        search_folded = fold_text(search.strip())
        query = query.filter(
            func.FOLD_TEXT(PastTrade.player_names_lower).like(f"%{search_folded}%")
            | func.FOLD_TEXT(PastTrade.description).like(f"%{search_folded}%")
        )

    # ── Sorting ──────────────────────────────────────────────────────────
    col = _SORT_COLUMN_MAP.get(sort_by, PastTrade.date)
    order_fn = desc if sort_dir == "desc" else asc
    if sort_by == "max_prospect_fv":
        query = query.order_by(
            order_fn(col).nullslast(),
            desc(PastTrade.total_trade_war),
            desc(PastTrade.date),
        )
    else:
        query = query.order_by(order_fn(col), desc(PastTrade.date))

    # ── CSV Export (full filtered list) ──────────────────────────────────
    if format == "csv":
        all_trades = query.all()
        headers = [
            "Trade ID", "Date", "Year", "Teams", "Winner",
            "Net Surplus Diff ($M)", "Total Trade WAR", "Players", "Max Prospect FV",
            "Summary",
        ]
        csv_rows = []
        for t in all_trades:
            s = t.to_summary_dict()
            side_parts = []
            for side in (s.get("sides") or []):
                pnames = ", ".join(p.get("name", "") for p in (side.get("players") or []) if p.get("name"))
                surp_m = round(float(side.get("total_surplus") or 0) / 1_000_000.0, 2)
                side_parts.append(f"{side.get('team')}: {pnames} ({surp_m:+.2f}M)")
            csv_rows.append([
                t.trade_id,
                t.date,
                t.year,
                t.teams_csv or "",
                t.winner or "",
                round(float(t.surplus_diff or 0) / 1_000_000.0, 2) if t.surplus_diff is not None else "",
                round(float(t.total_trade_war or 0), 2) if t.total_trade_war is not None else "",
                t.n_players or "",
                t.max_prospect_fv or "",
                " | ".join(side_parts),
            ])
        fname = f"baseballvalues-past-trades{f'-{team.upper()}' if team else ''}{f'-{year}' if year else ''}.csv"
        return make_csv_response(fname, headers, csv_rows)

    # ── Pagination ───────────────────────────────────────────────────────
    total = query.count()
    offset = (page - 1) * page_size
    page_items = query.offset(offset).limit(page_size).all()

    return {
        "trades": [t.to_summary_dict() for t in page_items],
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": (total + page_size - 1) // page_size,
    }


def _format_featured_trade_payload(
    chosen: PastTrade,
    match_type: str,
    date_str: str,
    is_overridden: bool = False,
    override_note: Optional[str] = None,
) -> Dict[str, Any]:
    """Serialize a PastTrade into the featured-daily / calendar payload."""
    full = chosen.to_full_dict()
    is_proj = full.get("evaluation_type") == "projected"
    eff_war = float((chosen.projected_total_war if is_proj else chosen.total_trade_war) or 0.0)
    eff_diff = float((chosen.projected_surplus_diff if is_proj else chosen.surplus_diff) or 0.0)

    sides_out = []
    for s in full.get("sides", []):
        plist = s.get("players_received", []) or []

        def _player_score(p: Dict[str, Any]) -> tuple[float, float]:
            surp = float((p.get("projected_surplus") if is_proj else p.get("surplus")) or p.get("prospect_value") or 0.0)
            w = float((p.get("projected_war") if is_proj else p.get("war_with_team")) or 0.0)
            return (abs(surp), abs(w))

        top_players = sorted(plist, key=_player_score, reverse=True)
        headline_players = []
        for p in top_players:
            surp_v = p.get("projected_surplus") if is_proj else (p.get("surplus") if p.get("surplus") is not None else p.get("prospect_value"))
            war_v = p.get("projected_war") if is_proj else p.get("war_with_team")
            headline_players.append({
                "name": p.get("name"),
                "mlb_id": p.get("mlb_id"),
                "surplus": surp_v,
                "war": war_v,
            })
        sides_out.append({
            "team": s.get("team"),
            "team_name": s.get("team_name"),
            "total_surplus": s.get("projected_total_surplus") if is_proj else s.get("total_surplus"),
            "total_war": s.get("projected_total_war") if is_proj else s.get("total_war"),
            "n_players": len(plist),
            "headline_players": headline_players,
            "cash_received": int(s.get("cash_received") or 0),
            "cash_sent": int(s.get("cash_sent") or 0),
            "cash_transfers": s.get("cash_transfers") or [],
        })

    all_transfers = []
    seen_tr = set()
    for s in full.get("sides", []):
        for tr in (s.get("cash_transfers") or []):
            key = (tr.get("from_team"), tr.get("to_team"), tr.get("amount"))
            if key not in seen_tr:
                seen_tr.add(key)
                all_transfers.append({
                    "from_team": tr.get("from_team"),
                    "to_team": tr.get("to_team"),
                    "amount": tr.get("amount"),
                    "amount_m": tr.get("amount_m"),
                    "note": tr.get("note"),
                })

    has_cash = bool(full.get("has_cash"))
    has_unquantified_cash = bool(has_cash and not all_transfers)
    has_big_sal = any(
        float(p.get("salary_with_team") or 0) >= 15_000_000
        for s in full.get("sides", [])
        for p in (s.get("players_received") or [])
    )
    has_unquantified_big_cash = bool(has_unquantified_cash and has_big_sal)

    return {
        "match_type": match_type,
        "is_overridden": is_overridden,
        "override_note": override_note,
        "date_used": date_str,
        "trade_id": full["trade_id"],
        "date": full["date"],
        "year": full["year"],
        "evaluation_type": full.get("evaluation_type", "actual"),
        "has_cash": has_cash,
        "has_unquantified_cash": has_unquantified_cash,
        "has_unquantified_big_cash": has_unquantified_big_cash,
        "cash_transfers": all_transfers,
        "winner": full.get("projected_winner") if is_proj else full.get("winner"),
        "winner_name": full.get("projected_winner_name") if is_proj else full.get("winner_name"),
        "loser": full.get("projected_loser") if is_proj else full.get("loser"),
        "loser_name": full.get("projected_loser_name") if is_proj else full.get("loser_name"),
        "surplus_diff": eff_diff,
        "total_trade_war": round(eff_war, 1),
        "sides": sides_out,
    }


def resolve_featured_trade_for_date(
    db: Session,
    date_str: str,
    all_trades: Optional[List[PastTrade]] = None,
) -> Dict[str, Any]:
    """
    Resolve the Featured Past Trade for a calendar date (YYYY-MM-DD, America/Los_Angeles).
    Priority 0 ("pinned"): explicit entry in `featured_trade_overrides`.
    Priority 1 ("on_this_day"): trades matching MM-DD with combined WAR >= 3.0 or |surplus_diff| >= $15M.
    Priority 2 ("featured"): deterministic hash rotation over high-impact trades.
    """
    import hashlib
    from sqlalchemy import text as _sa_text

    # Priority 0: check persistent featured_trade_overrides table
    try:
        ov_row = db.execute(
            _sa_text(
                "SELECT trade_id, note FROM featured_trade_overrides WHERE trade_date = :d"
            ),
            {"d": date_str},
        ).fetchone()
        if ov_row is not None:
            pinned_id = int(ov_row[0])
            pinned_note = ov_row[1]
            pinned_trade = db.query(PastTrade).filter(PastTrade.trade_id == pinned_id).first()
            if pinned_trade is not None:
                return _format_featured_trade_payload(
                    pinned_trade,
                    match_type="pinned",
                    date_str=date_str,
                    is_overridden=True,
                    override_note=pinned_note,
                )
    except Exception:
        # Table may not exist yet in legacy DB snapshots; fall through cleanly
        pass

    if all_trades is None:
        all_trades = db.query(PastTrade).order_by(PastTrade.trade_id.asc()).all()
    if not all_trades:
        raise HTTPException(status_code=404, detail="No past trades available")

    mm_dd = date_str[5:]  # "MM-DD"

    def _eff_metrics(t: PastTrade) -> tuple[float, float]:
        is_proj = t.evaluation_type == "projected"
        war = float((t.projected_total_war if is_proj else t.total_trade_war) or 0.0)
        diff = float((t.projected_surplus_diff if is_proj else t.surplus_diff) or 0.0)
        return war, diff

    def _is_unquantified_cash(t: PastTrade) -> bool:
        if not t.has_cash:
            return False
        sides = t.sides_json if isinstance(t.sides_json, list) else []
        return not any(s.get("cash_transfers") for s in sides)

    on_this_day = []
    high_impact = []
    for t in all_trades:
        if (t.n_teams or 0) < 2:
            continue
        is_proj = t.evaluation_type == "projected"
        win_team = t.projected_winner if is_proj else t.winner
        if not win_team:
            continue
        if _is_unquantified_cash(t):
            continue
        war, diff = _eff_metrics(t)
        if t.date and len(t.date) >= 10 and t.date[5:10] == mm_dd:
            if war >= 3.0 or abs(diff) >= 15_000_000:
                on_this_day.append(t)
        if war > 0.0 and (war >= 5.0 or abs(diff) >= 20_000_000):
            high_impact.append(t)

    if on_this_day:
        pool = sorted(on_this_day, key=lambda x: (-_eff_metrics(x)[0], -abs(_eff_metrics(x)[1]), x.trade_id))
        match_type = "on_this_day"
    elif high_impact:
        pool = sorted(high_impact, key=lambda x: x.trade_id)
        match_type = "featured"
    else:
        pool = all_trades
        match_type = "featured"

    digest = int(hashlib.sha256(date_str.encode("utf-8")).hexdigest(), 16)
    chosen = pool[digest % len(pool)]
    return _format_featured_trade_payload(chosen, match_type=match_type, date_str=date_str)


@router.get("/past-trades/featured-daily")
def get_featured_daily_trade(
    date: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    db: Session = Depends(get_db),
):
    """
    Deterministically select 1 notable past trade per calendar day (America/Los_Angeles),
    honoring manual pins in `featured_trade_overrides` first.
    """
    from datetime import datetime as _dt
    try:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo("America/Los_Angeles")
    except Exception:
        tz = None

    date_str = date or (_dt.now(tz).strftime("%Y-%m-%d") if tz else _dt.now().strftime("%Y-%m-%d"))
    return resolve_featured_trade_for_date(db, date_str)


@router.get("/past-trades/{trade_id}")
def get_past_trade_detail(trade_id: int, db: Session = Depends(get_db)):
    """Get full details for a single past trade, including yearly WAR."""
    trade = db.query(PastTrade).filter(PastTrade.trade_id == trade_id).first()
    if not trade:
        raise HTTPException(status_code=404, detail="Trade not found")
    return trade.to_full_dict()


@router.get("/player-trades/{mlb_id}")
def get_player_past_trades(mlb_id: int, db: Session = Depends(get_db)):
    """Get all past trades involving a specific player (by mlb_id)."""
    mlb_str = str(mlb_id)
    trades = (
        db.query(PastTrade)
        .filter(PastTrade.player_mlb_ids_csv.contains(mlb_str))
        .order_by(PastTrade.date.desc())
        .all()
    )
    return {"trades": [t.to_full_dict() for t in trades]}