import sys
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, desc, asc, or_
from sqlalchemy.orm import Session
from typing import Any, Dict, Optional, Literal
import logging

backend_dir = Path(__file__).resolve().parent.parent.parent
if str(backend_dir) not in sys.path:
    sys.path.append(str(backend_dir))

from app.database import get_db
from app.models.player import Player
from app.utils.filter_export import (
    apply_sql_rule,
    apply_sql_status_filter,
    clean_filter_str,
    make_csv_response,
    parse_filter_rules,
)

logger = logging.getLogger(__name__)
router = APIRouter()


def _hitter_rule_allowlist() -> Dict[str, Dict[str, Any]]:
    eff_sal = func.coalesce(Player.raw_salary_cost, Player.salary_cost)
    return {
        "war": {"col": Player.war_bat, "unit": "raw"},
        "wrc_plus": {"col": Player.wrc_plus, "unit": "raw"},
        "g": {"col": Player.g_bat, "unit": "raw"},
        "pa": {"col": Player.pa, "unit": "raw"},
        "avg": {"col": Player.avg, "unit": "raw"},
        "obp": {"col": Player.obp, "unit": "raw"},
        "slg": {"col": Player.slg, "unit": "raw"},
        "ops": {"col": Player.ops, "unit": "raw"},
        "woba": {"col": Player.woba, "unit": "raw"},
        "hr": {"col": Player.hr, "unit": "raw"},
        "r": {"col": Player.r, "unit": "raw"},
        "rbi": {"col": Player.rbi, "unit": "raw"},
        "sb": {"col": Player.sb, "unit": "raw"},
        "bb_pct": {"col": Player.bb_pct_bat, "unit": "pct"},
        "k_pct": {"col": Player.k_pct_bat, "unit": "pct"},
        "bat": {"col": Player.bat, "unit": "raw"},
        "bsr": {"col": Player.bsr, "unit": "raw"},
        "def": {"col": Player.def_value, "unit": "raw"},
        "age": {"col": Player.age, "unit": "raw"},
        "prod": {"col": Player.production_value, "unit": "millions"},
        "sal": {"col": eff_sal, "unit": "millions"},
        "surp": {"col": Player.annual_surplus, "unit": "millions"},
    }


def _pitcher_rule_allowlist() -> Dict[str, Dict[str, Any]]:
    eff_sal = func.coalesce(Player.raw_salary_cost, Player.salary_cost)
    return {
        "war": {"col": Player.war_pit, "unit": "raw"},
        "g": {"col": Player.g_pit, "unit": "raw"},
        "gs": {"col": Player.gs, "unit": "raw"},
        "ip": {"col": Player.ip, "unit": "raw"},
        "era": {"col": Player.era, "unit": "raw"},
        "fip": {"col": Player.fip, "unit": "raw"},
        "k_pct": {"col": Player.k_pct_pit, "unit": "pct"},
        "bb_pct": {"col": Player.bb_pct_pit, "unit": "pct"},
        "gb_pct": {"col": Player.gb_pct, "unit": "pct"},
        "fb_pct": {"col": Player.fb_pct, "unit": "pct"},
        "hr9": {"col": Player.hr_9, "unit": "raw"},
        "hr_9": {"col": Player.hr_9, "unit": "raw"},
        "hr_fb": {"col": Player.hr_fb, "unit": "pct"},
        "age": {"col": Player.age, "unit": "raw"},
        "prod": {"col": Player.production_value, "unit": "millions"},
        "sal": {"col": eff_sal, "unit": "millions"},
        "surp": {"col": Player.annual_surplus, "unit": "millions"},
    }


def _fmt_num(v: Any, decimals: int) -> Any:
    if v is None:
        return ""
    return round(float(v), decimals)


def _fmt_pct_num(v: Any) -> Any:
    if v is None:
        return ""
    return round(float(v) * 100.0, 1)


def _fmt_m_num(v: Any) -> Any:
    if v is None:
        return ""
    return round(float(v) / 1_000_000.0, 2)


@router.get("/")
def get_projections(
    year: int,
    player_type: Literal["hitter", "pitcher"],
    team: Optional[str] = None,
    position: Optional[str] = None,
    search: Optional[str] = None,
    min_g: Optional[int] = None,
    max_g: Optional[int] = None,
    min_ip: Optional[float] = None,
    min_gs: Optional[int] = None,
    min_age: Optional[int] = None,
    max_age: Optional[int] = None,
    status: Optional[str] = None,
    min_war: Optional[float] = None,
    min_wrc_plus: Optional[float] = None,
    max_fip: Optional[float] = None,
    surplus: Optional[str] = None,
    max_salary: Optional[float] = None,
    rules: Optional[str] = None,
    format: Optional[Literal["json", "csv"]] = "json",
    projection_type: Optional[Literal["ros", "preseason"]] = "ros",
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=100),
    sort_by: Optional[str] = None,
    sort_direction: Optional[Literal["asc", "desc"]] = "desc",
    db: Session = Depends(get_db),
):
    try:
        team = clean_filter_str(team)
        position = clean_filter_str(position)
        status = clean_filter_str(status)
        surplus = clean_filter_str(surplus)
        search = clean_filter_str(search)
        rules = clean_filter_str(rules)

        query = db.query(Player).filter(
            Player.year == year,
            Player.projection_type == projection_type,
        )

        if search and search.strip():
            from app.database import fold_text
            query = query.filter(func.FOLD_TEXT(Player.name).like(f"%{fold_text(search.strip())}%"))

        if player_type == "hitter":
            query = query.filter(Player.war_bat.isnot(None))
            if min_g is not None and min_g > 0:
                query = query.filter(Player.g_bat >= min_g)
            if max_g is not None and max_g > 0:
                query = query.filter(Player.g_bat <= max_g)
            if min_war is not None:
                query = query.filter(Player.war_bat >= min_war)
            if min_wrc_plus is not None:
                query = query.filter(Player.wrc_plus >= min_wrc_plus)
        else:
            query = query.filter(Player.war_pit.isnot(None))
            if min_g is not None and min_g > 0:
                query = query.filter(Player.g_pit >= min_g)
            if min_ip is not None and min_ip > 0:
                query = query.filter(Player.ip >= min_ip)
            if min_gs is not None and min_gs > 0:
                query = query.filter(Player.gs >= min_gs)
            if min_war is not None:
                query = query.filter(Player.war_pit >= min_war)
            if max_fip is not None:
                query = query.filter(Player.fip <= max_fip)

        if min_age is not None:
            query = query.filter(Player.age >= min_age)
        if max_age is not None:
            query = query.filter(Player.age <= max_age)

        if status:
            query = apply_sql_status_filter(query, Player.status, status)

        if surplus == "positive":
            query = query.filter(Player.annual_surplus > 0)
        elif surplus == "negative":
            query = query.filter(Player.annual_surplus < 0)

        if max_salary is not None:
            eff_sal = func.coalesce(Player.raw_salary_cost, Player.salary_cost)
            query = query.filter(eff_sal <= max_salary * 1_000_000.0)

        if rules:
            allowlist = _hitter_rule_allowlist() if player_type == "hitter" else _pitcher_rule_allowlist()
            try:
                parsed_rules = parse_filter_rules(rules, allowlist)
            except ValueError as ve:
                raise HTTPException(status_code=400, detail=str(ve))
            for field, op, val in parsed_rules:
                query = apply_sql_rule(query, allowlist[field]["col"], op, val)

        if team:
            if team.upper() == "FA":
                query = query.filter(Player.team == "FA")
            else:
                query = query.filter(func.upper(Player.team) == team.upper())

        if position:
            if position == "OF":
                query = query.filter(or_(
                    Player.position.in_(["LF", "CF", "RF"]),
                    Player.position.like("%/LF%"),
                    Player.position.like("%/CF%"),
                    Player.position.like("%/RF%"),
                    Player.position.like("LF/%"),
                    Player.position.like("CF/%"),
                    Player.position.like("RF/%"),
                ))
            else:
                query = query.filter(or_(
                    Player.position == position,
                    Player.position.like(f"{position}/%"),
                    Player.position.like(f"%/{position}"),
                ))

        if sort_by:
            sort_column = getattr(Player, sort_by, None)
            if sort_column is not None:
                query = query.order_by(desc(sort_column) if sort_direction == "desc" else asc(sort_column))

        if format == "csv":
            all_players = query.all()
            if player_type == "hitter":
                headers = [
                    "Rank", "Player", "MLBAM ID", "Team", "Pos", "Age", "Status",
                    "G", "PA", "WAR", "AVG", "OBP", "SLG", "OPS", "HR", "R", "RBI", "SB",
                    "wOBA", "wRC+", "BB%", "K%", "Bat", "BsR", "Def",
                    "Prod ($M)", "Salary ($M)", "Surplus ($M)",
                ]
                rows = [
                    [
                        idx, p.name, p.mlbam_id or "", (p.team or "FA").upper(), p.position or "",
                        int(round(p.age)) if p.age is not None else "", p.status or "",
                        int(round(p.g_bat)) if p.g_bat is not None else "",
                        int(round(p.pa)) if p.pa is not None else "",
                        _fmt_num(p.war_bat, 2), _fmt_num(p.avg, 3), _fmt_num(p.obp, 3),
                        _fmt_num(p.slg, 3), _fmt_num(p.ops, 3),
                        int(round(p.hr)) if p.hr is not None else "",
                        int(round(p.r)) if p.r is not None else "",
                        int(round(p.rbi)) if p.rbi is not None else "",
                        int(round(p.sb)) if p.sb is not None else "",
                        _fmt_num(p.woba, 3),
                        int(round(p.wrc_plus)) if p.wrc_plus is not None else "",
                        _fmt_pct_num(p.bb_pct_bat), _fmt_pct_num(p.k_pct_bat),
                        _fmt_num(p.bat, 1), _fmt_num(p.bsr, 1), _fmt_num(p.def_value, 1),
                        _fmt_m_num(p.production_value),
                        _fmt_m_num(p.raw_salary_cost if p.raw_salary_cost is not None else p.salary_cost),
                        _fmt_m_num(p.annual_surplus),
                    ]
                    for idx, p in enumerate(all_players, start=1)
                ]
                fname = f"baseballvalues-projections-hitters-{year}.csv"
            else:
                headers = [
                    "Rank", "Player", "MLBAM ID", "Team", "Pos", "Age", "Status",
                    "G", "GS", "IP", "WAR", "ERA", "FIP", "K%", "BB%", "GB%", "FB%", "HR/9", "HR/FB%",
                    "Prod ($M)", "Salary ($M)", "Surplus ($M)",
                ]
                rows = [
                    [
                        idx, p.name, p.mlbam_id or "", (p.team or "FA").upper(), p.position or "",
                        int(round(p.age)) if p.age is not None else "", p.status or "",
                        int(round(p.g_pit)) if p.g_pit is not None else "",
                        int(round(p.gs)) if p.gs is not None else "",
                        _fmt_num(p.ip, 1), _fmt_num(p.war_pit, 2), _fmt_num(p.era, 2),
                        _fmt_num(p.fip, 2), _fmt_pct_num(p.k_pct_pit), _fmt_pct_num(p.bb_pct_pit),
                        _fmt_pct_num(p.gb_pct), _fmt_pct_num(p.fb_pct), _fmt_num(p.hr_9, 2),
                        _fmt_pct_num(p.hr_fb),
                        _fmt_m_num(p.production_value),
                        _fmt_m_num(p.raw_salary_cost if p.raw_salary_cost is not None else p.salary_cost),
                        _fmt_m_num(p.annual_surplus),
                    ]
                    for idx, p in enumerate(all_players, start=1)
                ]
                fname = f"baseballvalues-projections-pitchers-{year}.csv"
            return make_csv_response(fname, headers, rows)

        total_count = query.count()
        offset = (page - 1) * page_size
        players = query.offset(offset).limit(page_size).all()
        total_pages = (total_count + page_size - 1) // page_size

        return {
            "total_count": total_count,
            "total_pages": total_pages,
            "page": page,
            "page_size": page_size,
            "players": [
                {
                                        "mlbam_id": p.mlbam_id,
                    "name": p.name,
                    "team": p.team,
                    "position": p.position,
                    "player_role": p.player_role,
                    "status": p.status,
                    "age": p.age,
                    "fa_year": p.fa_year,
                    "probable_fa_year": p.probable_fa_year,
                    "earliest_fa_year": p.earliest_fa_year,
                    "value": {
                        "production_value": p.production_value,
                        "salary_cost": p.salary_cost,
                        "raw_salary_cost": p.raw_salary_cost,
                        "annual_surplus": p.annual_surplus,
                        "trade_value": p.trade_value,
                        "trade_value_p10": p.trade_value_p10,
                        "trade_value_p90": p.trade_value_p90,
                    },
                    **(
                        {
                            "hitting": {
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
                                "cs": p.cs,
                            }
                        }
                        if player_type == "hitter"
                        else {
                            "pitching": {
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
                                "hr_9": p.hr_9,
                            }
                        }
                    ),
                }
                for p in players
            ],
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error in get_projections: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))
