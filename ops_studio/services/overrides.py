"""
Visual Contract Override & Pipeline Config Editor Service
=========================================================
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List

import pandas as pd
import yaml

from ..engine.registry import DATA_DIR, PROJECT_ROOT

OVERRIDES_FILE = PROJECT_ROOT / "config" / "contract_overrides.yaml"
PIPELINE_CONFIG_FILE = PROJECT_ROOT / "config" / "pipeline.yaml"
SALARY_FILE = DATA_DIR / "salary" / "mlb_salary_data.csv"

OVERRIDES_HEADER = """# ==============================================================================
# BaseballValues — Permanent Contract & Team Overrides
# ==============================================================================
# Managed via BaseballValues Data Ops Studio (or manual edit).
# Scrapers NEVER overwrite this file; overrides are applied automatically after
# Spotrac cleaning inside `salary_cleaner.py`.
# ==============================================================================

"""


def get_overrides() -> Dict[str, Any]:
    if not OVERRIDES_FILE.exists():
        return {"players": []}
    with open(OVERRIDES_FILE, "r", encoding="utf-8") as f:
        data = yaml.safe_load(f) or {}
    players = data.get("players") or []
    return {"players": players}


def save_overrides(players: List[Dict[str, Any]]) -> Dict[str, Any]:
    cleaned: List[Dict[str, Any]] = []
    for p in players:
        name = str(p.get("name", "")).strip()
        if not name:
            continue
        entry: Dict[str, Any] = {"name": name}
        if p.get("team"):
            entry["team"] = str(p["team"]).strip().upper()
        if p.get("fa_year") not in (None, ""):
            entry["fa_year"] = int(p["fa_year"])
        if p.get("years_of_service") not in (None, ""):
            entry["years_of_service"] = float(p["years_of_service"])
        if p.get("salaries"):
            sal_map = {}
            for yr, amt in p["salaries"].items():
                if amt not in (None, ""):
                    sal_map[int(yr)] = int(round(float(amt)))
            if sal_map:
                entry["salaries"] = dict(sorted(sal_map.items()))
        if p.get("statuses"):
            st_map = {}
            for yr, st in p["statuses"].items():
                if st not in (None, ""):
                    st_map[int(yr)] = str(st).strip()
            if st_map:
                entry["statuses"] = dict(sorted(st_map.items()))
        cleaned.append(entry)

    OVERRIDES_FILE.parent.mkdir(parents=True, exist_ok=True)
    body = yaml.safe_dump({"players": cleaned}, sort_keys=False, default_flow_style=False)
    OVERRIDES_FILE.write_text(OVERRIDES_HEADER + body, encoding="utf-8")
    return {"saved": len(cleaned), "players": cleaned}


def get_player_contract_template(player_name: str) -> Dict[str, Any]:
    """Build an editable override template pre-filled from Spotrac for a player."""
    cur_year = datetime.now().year
    existing = next(
        (p for p in get_overrides()["players"] if str(p.get("name", "")).strip().lower() == player_name.strip().lower()),
        None,
    )
    if existing:
        return {"source": "existing_override", "entry": existing}

    entry: Dict[str, Any] = {
        "name": player_name.strip(),
        "team": "",
        "fa_year": None,
        "years_of_service": None,
        "salaries": {},
        "statuses": {},
    }

    if SALARY_FILE.exists():
        try:
            df = pd.read_csv(SALARY_FILE, low_memory=False)
            name_col = "Player Name" if "Player Name" in df.columns else ("player_name" if "player_name" in df.columns else None)
            if name_col:
                sub = df[df[name_col].astype(str).str.strip().str.lower() == player_name.strip().lower()]
                if not sub.empty:
                    yr_col = "Year" if "Year" in sub.columns else "year"
                    team_col = "Team" if "Team" in sub.columns else "team"
                    pay_col = "Payroll" if "Payroll" in sub.columns else "payroll_annual"
                    st_col = "Status" if "Status" in sub.columns else "status"
                    sub = sub.sort_values(yr_col)
                    if team_col in sub.columns and not sub[team_col].dropna().empty:
                        entry["team"] = str(sub[team_col].dropna().iloc[-1]).strip()
                    for _, r in sub.iterrows():
                        yr = int(r[yr_col])
                        if yr < cur_year:
                            continue
                        st_val = str(r.get(st_col, "")).strip() if pd.notna(r.get(st_col)) else ""
                        if st_val.upper() in ("UFA", "FA", "FREE AGENT") and entry["fa_year"] is None:
                            entry["fa_year"] = yr
                            continue
                        if pd.notna(r.get(pay_col)):
                            try:
                                raw_p = str(r[pay_col]).replace("$", "").replace(",", "").strip()
                                if raw_p:
                                    entry["salaries"][yr] = int(round(float(raw_p)))
                            except ValueError:
                                pass
                        if st_val:
                            entry["statuses"][yr] = st_val
        except Exception:
            pass

    return {"source": "spotrac_template", "entry": entry}


def get_pipeline_config() -> Dict[str, Any]:
    if not PIPELINE_CONFIG_FILE.exists():
        return {}
    with open(PIPELINE_CONFIG_FILE, "r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def save_pipeline_config(cfg: Dict[str, Any]) -> Dict[str, Any]:
    PIPELINE_CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    header = "# BaseballValues — Central Pipeline Configuration (managed via Data Ops Studio)\n\n"
    PIPELINE_CONFIG_FILE.write_text(header + yaml.safe_dump(cfg, sort_keys=False), encoding="utf-8")
    return cfg
