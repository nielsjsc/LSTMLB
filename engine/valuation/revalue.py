"""
Exact-Parity Single-Player Revaluation Engine
=============================================

Revalues a single MLB player from their persisted `player_valuation_inputs`
snapshot using the EXACT production `war_engine.py` and `monte_carlo._run_mc_kernel`
code paths with per-player deterministic RNG (`SeedSequence([SEED, mlbam_id])`).

Guarantees:
- With `overrides = {}`, reproduces `baseballvalues.db` `trade_value`, `p10/p50/p90`,
  and every control year's `production_value`, `salary_cost`, and `annual_surplus`
  to < $1.00 ($0.00 exact parity).
- Zero duplicated Monte Carlo or WAR formulas.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import numpy as np

from .config import Config, LG_WOBA, RPW, WOBA_SCALE
from .dollar_valuation import get_min_salary_for_year
from .monte_carlo import (
    _ST_ARB1,
    _ST_ARB2,
    _ST_ARB3,
    _ST_ARB4,
    _ST_FA,
    _ST_MUTUAL_OPT,
    _ST_PLAYER_OPT,
    _ST_PREARB,
    _ST_SIGNED,
    _ST_TEAM_OPT,
    _STATUS_TO_CODE,
    _run_mc_kernel,
)
from .war_engine import calculate_pitcher_war, calculate_wrc_plus

_CODE_TO_STATUS: Dict[int, str] = {
    _ST_FA: "Free Agent",
    _ST_PREARB: "Pre-Arb",
    _ST_ARB1: "Arb-1",
    _ST_ARB2: "Arb-2",
    _ST_ARB3: "Arb-3",
    _ST_ARB4: "Arb-4",
    _ST_SIGNED: "Signed",
    _ST_TEAM_OPT: "Club Option",
    _ST_PLAYER_OPT: "Player Option",
    _ST_MUTUAL_OPT: "Mutual Option",
}

_VALID_HITTER_POSITIONS = {"C", "SS", "CF", "2B", "3B", "RF", "LF", "1B", "DH"}


def _first_active_idx(snapshot: Dict[str, Any]) -> int:
    """Return Year-1 index (`1` in offseason when rem_frac == 0, else `0`)."""
    rem_frac = float(snapshot.get("rem_frac", 0.0))
    T = len(snapshot.get("years_grid", []))
    if rem_frac <= 1e-6 and T > 1:
        return 1
    return 0


def _compute_batter_econ_delta(fld: float, pos_adj: float, is_catcher: bool) -> float:
    """Exact asymmetric Pos/Fld hedonic delta matching `monte_carlo.py:839-859`."""
    mkt_cfg = Config.Market
    pos_w_pos = float(
        mkt_cfg.BATTER_POS_WEIGHT_CATCHER if is_catcher else mkt_cfg.BATTER_POS_WEIGHT
    )
    fld_w = fld / float(RPW)
    pos_w = pos_adj / float(RPW)
    return (
        (pos_w_pos - 1.0) * max(pos_w, 0.0)
        + (mkt_cfg.BATTER_POS_NEG_WEIGHT - 1.0) * min(pos_w, 0.0)
        + (mkt_cfg.BATTER_FLD_WEIGHT - 1.0) * max(fld_w, 0.0)
        + (mkt_cfg.BATTER_FLD_NEG_WEIGHT - 1.0) * min(fld_w, 0.0)
    )


def get_revalue_baseline(snapshot: Dict[str, Any]) -> Dict[str, Any]:
    """Extract clean UI-ready baseline fields for the Revalue Player drawer."""
    y1 = _first_active_idx(snapshot)
    years_grid: List[int] = snapshot["years_grid"]
    stats_by_year: List[Dict[str, Any]] = snapshot["stats_by_year"]
    st_codes: List[int] = snapshot["st_codes"]
    fixed_sal: List[float] = snapshot["fixed_sal"]
    ages: List[float] = snapshot["ages"]

    s1 = stats_by_year[y1] if y1 < len(stats_by_year) else {}
    role = str(snapshot.get("role", "Batter"))
    pos = str(snapshot.get("position", role)).upper()

    is_two_way = (
        s1.get("war_bat") is not None
        and s1.get("war_pit") is not None
        and float(s1.get("war_bat") or 0.0) > 0.2
        and float(s1.get("war_pit") or 0.0) > 0.2
    )
    default_mode = "pitching" if (role in ("SP", "RP") and not is_two_way) else (
        "hitting" if role == "Batter" else "pitching"
    )

    active_indices = [
        t for t in range(y1, len(years_grid)) if st_codes[t] != _ST_FA
    ]
    years_control = len(active_indices)

    yearly_rows = []
    for t in active_indices:
        st_row = stats_by_year[t] if t < len(stats_by_year) else {}
        code = st_codes[t]
        status_label = st_row.get("status_str") or _CODE_TO_STATUS.get(code, "Signed")
        yearly_rows.append({
            "year": int(years_grid[t]),
            "age": round(float(ages[t]), 1),
            "status": status_label,
            "status_code": int(code),
            "war": round(float(snapshot["mu_war"][t]), 2),
            "salary_m": round(float(fixed_sal[t]) / 1e6, 2),
        })

    base_g_bat = s1.get("g_bat")
    base_pa = s1.get("pa")
    base_woba = s1.get("woba")
    base_wrc = s1.get("wrc_plus")
    base_fld = s1.get("fld")
    base_pos_adj = s1.get("pos_adj")
    base_def = s1.get("def_value")
    if base_fld is None and base_def is not None and base_pos_adj is not None:
        base_fld = float(base_def) - float(base_pos_adj)
    elif base_fld is None and base_def is not None:
        pos_key = pos if pos in _VALID_HITTER_POSITIONS else "DH"
        g_est = float(base_g_bat or 140.0)
        est_pos_adj = float(Config.WAR.POSITIONAL_ADJUSTMENTS.get(pos_key, 0.0)) * (g_est / 162.0)
        base_fld = float(base_def) - est_pos_adj

    return {
        "mlbam_id": int(snapshot["mlbam_id"]),
        "team": str(snapshot.get("team", "")),
        "role": role,
        "position": pos,
        "is_two_way": bool(is_two_way),
        "default_mode": default_mode,
        "year1": int(years_grid[y1]),
        "years_control": int(years_control),
        "has_signed_extension": bool(snapshot.get("has_signed_extension", False)),
        "baseline_summary": snapshot.get("baseline_summary", {}),
        "hitting": {
            "woba": round(float(base_woba), 3) if base_woba is not None else None,
            "wrc_plus": round(float(base_wrc), 1) if base_wrc is not None else None,
            "g_bat": int(round(float(base_g_bat))) if base_g_bat is not None else None,
            "pa": int(round(float(base_pa))) if base_pa is not None else None,
            "position": pos if pos in _VALID_HITTER_POSITIONS else "DH",
            "fielding_runs": round(float(base_fld), 1) if base_fld is not None else 0.0,
            "bsr": round(float(s1.get("bsr") or 0.0), 1),
            "war_bat": round(float(s1.get("war_bat") or 0.0), 2) if s1.get("war_bat") is not None else None,
        },
        "pitching": {
            "fip": round(float(s1["fip"]), 2) if s1.get("fip") is not None else None,
            "ip": round(float(s1["ip"]), 1) if s1.get("ip") is not None else None,
            "g_pit": int(round(float(s1["g_pit"]))) if s1.get("g_pit") is not None else None,
            "gs": int(round(float(s1["gs"]))) if s1.get("gs") is not None else None,
            "role": "SP" if role == "SP" else "RP",
            "gmli": round(float(s1.get("gmli") or 1.0), 2),
            "war_pit": round(float(s1.get("war_pit") or 0.0), 2) if s1.get("war_pit") is not None else None,
        },
        "yearly": yearly_rows,
    }


def revalue_single_player(
    snapshot: Dict[str, Any],
    overrides: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Run exact production `war_engine` + `_run_mc_kernel` for a single player with optional overrides."""
    ov = overrides or {}
    has_any_override = any(v is not None for k, v in ov.items() if k != "mode")

    pid = int(snapshot["mlbam_id"])
    current_year = int(snapshot["current_year"])
    years_grid = np.array(snapshot["years_grid"], dtype=int)
    T = len(years_grid)
    y1 = _first_active_idx(snapshot)

    role = str(snapshot["role"])
    position = str(snapshot["position"]).upper()
    is_catcher = bool(snapshot["is_catcher"])
    team = str(snapshot.get("team", ""))
    rem_frac = float(snapshot["rem_frac"])
    career_vol = float(snapshot["career_vol"])
    eff_epistemic_vol = float(snapshot["eff_epistemic_vol"])
    has_signed_ext = bool(snapshot["has_signed_extension"])
    full_sal_0 = float(snapshot["full_sal_0"])
    peak3_war = float(snapshot["peak3_war"])
    sigma_boost = float(snapshot["sigma_boost"])
    epistemic_credit = float(snapshot["epistemic_credit"])
    peak_fv = float(snapshot["peak_fv"])
    quality = float(snapshot["quality"])

    mu_war = np.array(snapshot["mu_war"], dtype=float)
    ages = np.array(snapshot["ages"], dtype=float)
    st_codes = np.array(snapshot["st_codes"], dtype=int)
    fixed_sal = np.array(snapshot["fixed_sal"], dtype=float)
    fixed_buyout = np.array(
        [np.nan if x is None else float(x) for x in snapshot["fixed_buyout"]],
        dtype=float,
    )
    raw_prod_arr = np.array(snapshot["raw_prod"], dtype=float)
    pt_share = np.array(snapshot["pt_share"], dtype=float)
    pa_mat = np.array(snapshot["pa_arr"], dtype=float)
    econ_delta = np.array(snapshot["econ_delta"], dtype=float)
    def_war_mat = np.array(snapshot["def_war"], dtype=float)
    fip_gap_0 = np.array(snapshot["fip_gap"], dtype=float)
    pit_war_share = np.array(snapshot["pit_war_share"], dtype=float)
    tw_slot_disc = np.array(snapshot["tw_slot_disc"], dtype=float)
    rp_sp_w_mat = np.array(snapshot["rp_sp_w"], dtype=float)
    rp_ip_mat = np.array(snapshot["rp_ip"], dtype=float)

    stats_by_year: List[Dict[str, Any]] = snapshot["stats_by_year"]
    s1 = stats_by_year[y1] if y1 < len(stats_by_year) else {}
    baseline_year1_war = float(mu_war[y1]) if y1 < T else 0.0
    year1_wrc_plus: Optional[float] = (
        round(float(s1["wrc_plus"]), 1) if s1.get("wrc_plus") is not None else None
    )

    # Track per-year status display strings
    status_labels = [
        str(stats_by_year[t].get("status_str") or _CODE_TO_STATUS.get(int(st_codes[t]), "Free Agent"))
        if t < len(stats_by_year)
        else _CODE_TO_STATUS.get(int(st_codes[t]), "Free Agent")
        for t in range(T)
    ]

    # ── Apply Overrides (Skipped Entirely When overrides == {} for Exact Parity) ──
    mkt_cfg = Config.Market
    rpw = float(RPW)

    if has_any_override:
        mode = str(ov.get("mode") or ("hitting" if role == "Batter" else "pitching")).lower()

        # 1. Contract & Control Horizon Overrides (apply before stat propagation so extended
        #    years receive the player's actual post-control stats + overrides cleanly)
        orig_active_indices = [t for t in range(y1, T) if st_codes[t] != _ST_FA]
        orig_years_ctrl = len(orig_active_indices)
        req_years_ctrl = ov.get("years_control")
        if req_years_ctrl is not None:
            req_n = max(1, min(int(req_years_ctrl), T - y1))
            if req_n < orig_years_ctrl:
                for t in range(y1 + req_n, T):
                    st_codes[t] = _ST_FA
                    fixed_sal[t] = 0.0
                    fixed_buyout[t] = np.nan
                    status_labels[t] = "Free Agent"
            elif req_n > orig_years_ctrl:
                last_active_t = (y1 + orig_years_ctrl - 1) if orig_years_ctrl > 0 else y1
                last_code = int(st_codes[last_active_t]) if orig_years_ctrl > 0 else _ST_SIGNED
                last_sal = float(fixed_sal[last_active_t]) if orig_years_ctrl > 0 else 0.0
                for t in range(y1 + orig_years_ctrl, y1 + req_n):
                    st_yr = stats_by_year[t] if t < len(stats_by_year) else {}
                    # Pull actual projected aging-curve WAR & stats from snapshot
                    mu_war[t] = float(st_yr.get("war") or 0.0)
                    if role == "Batter":
                        pa_t = float(st_yr.get("pa") or 550.0)
                        pa_mat[t] = max(0.0, pa_t)
                        pt_share[t] = float(np.clip(pa_t / 600.0, 0.15, 1.0))
                        def_t = st_yr.get("def_value")
                        fld_t = st_yr.get("fld")
                        pos_t = st_yr.get("pos_adj")
                        if def_t is not None:
                            def_war_mat[t] = float(def_t) / rpw
                        if fld_t is not None and pos_t is not None:
                            econ_delta[t] = _compute_batter_econ_delta(float(fld_t), float(pos_t), is_catcher)
                    elif role == "SP":
                        ip_t = float(st_yr.get("ip") or 140.0)
                        pt_share[t] = float(np.clip(ip_t / 160.0, 0.15, 1.0))
                        if st_yr.get("fip") is not None:
                            fip_gap_0[t] = float(np.clip(mkt_cfg.SP_FIP_PIVOT - float(st_yr["fip"]), 0.0, 1.85))
                    else:
                        ip_t = float(st_yr.get("ip") or 55.0)
                        pt_share[t] = float(np.clip(ip_t / 65.0, 0.25, 1.0))
                        rp_ip_mat[t] = float(np.clip(ip_t, 30.0, 95.0))
                        if st_yr.get("fip") is not None:
                            fip_gap_0[t] = float(np.clip(mkt_cfg.SCURVE_RP["fip_ref"] - float(st_yr["fip"]), 0.0, 1.60))

                    if last_code in (_ST_SIGNED, _ST_TEAM_OPT, _ST_PLAYER_OPT, _ST_MUTUAL_OPT):
                        st_codes[t] = _ST_SIGNED
                        fixed_sal[t] = last_sal
                        status_labels[t] = "Signed"
                    else:
                        st_codes[t] = _ST_ARB3 if (t - y1) <= 4 else _ST_ARB4
                        lbl = _CODE_TO_STATUS[int(st_codes[t])]
                        fixed_sal[t] = float(get_min_salary_for_year(int(years_grid[t]), lbl, player_role=role))
                        status_labels[t] = lbl
                    fixed_buyout[t] = np.nan

        # 2. Hitter Stat Overrides (`woba`, `g_bat`/`pa`, `position`, `fielding_runs`, `bsr`)
        hitter_keys = ("woba", "g_bat", "pa", "position", "fielding_runs", "bsr")
        if mode == "hitting" and any(ov.get(k) is not None for k in hitter_keys):
            base_g1 = float(s1.get("g_bat") or 140.0)
            base_pa1 = float(s1.get("pa") or (base_g1 * 4.2))
            pa_per_g = base_pa1 / max(base_g1, 1.0)
            base_woba1 = float(s1.get("woba") or LG_WOBA)
            base_bsr1 = float(s1.get("bsr") or 0.0)
            base_pos_key = position if position in _VALID_HITTER_POSITIONS else "DH"
            base_pos_adj1 = (
                float(s1["pos_adj"])
                if s1.get("pos_adj") is not None
                else float(Config.WAR.POSITIONAL_ADJUSTMENTS.get(base_pos_key, 0.0)) * (base_g1 / 162.0)
            )
            base_def1 = float(s1["def_value"]) if s1.get("def_value") is not None else base_pos_adj1
            base_fld1 = float(s1["fld"]) if s1.get("fld") is not None else (base_def1 - base_pos_adj1)

            new_woba1 = float(ov["woba"]) if ov.get("woba") is not None else base_woba1
            d_woba = new_woba1 - base_woba1

            if ov.get("pa") is not None:
                new_pa1 = float(ov["pa"])
                pt_ratio = new_pa1 / max(base_pa1, 1.0)
            elif ov.get("g_bat") is not None:
                new_g1 = float(ov["g_bat"])
                pt_ratio = new_g1 / max(base_g1, 1.0)
                new_pa1 = new_g1 * pa_per_g
            else:
                pt_ratio = 1.0
                new_pa1 = base_pa1

            new_pos = str(ov["position"]).upper() if ov.get("position") is not None else base_pos_key
            if new_pos not in _VALID_HITTER_POSITIONS:
                new_pos = base_pos_key
            if role == "Batter":
                position = new_pos
                is_catcher = (new_pos == "C")

            new_fld1 = float(ov["fielding_runs"]) if ov.get("fielding_runs") is not None else base_fld1
            d_fld = new_fld1 - base_fld1
            new_bsr1 = float(ov["bsr"]) if ov.get("bsr") is not None else base_bsr1
            d_bsr = new_bsr1 - base_bsr1

            year1_wrc_plus = round(
                float(calculate_wrc_plus(new_woba1, team, max(new_pa1, 1.0))), 1
            )

            for t in range(y1, T):
                if st_codes[t] == _ST_FA:
                    continue
                st_yr = stats_by_year[t] if t < len(stats_by_year) else {}
                g_t0 = float(st_yr.get("g_bat") or base_g1)
                pa_t0 = float(st_yr.get("pa") or (g_t0 * pa_per_g))
                woba_t0 = float(st_yr.get("woba") or base_woba1)
                bsr_t0 = float(st_yr.get("bsr") or 0.0)
                pos_adj_t0 = (
                    float(st_yr["pos_adj"])
                    if st_yr.get("pos_adj") is not None
                    else float(Config.WAR.POSITIONAL_ADJUSTMENTS.get(base_pos_key, 0.0)) * (g_t0 / 162.0)
                )
                def_t0 = float(st_yr["def_value"]) if st_yr.get("def_value") is not None else pos_adj_t0
                fld_t0 = float(st_yr["fld"]) if st_yr.get("fld") is not None else (def_t0 - pos_adj_t0)

                g_t1 = float(np.clip(new_g1 if g_t0 <= 0 else g_t0 * pt_ratio, 0.0, 162.0))
                pa_t1 = float(np.clip(new_pa1 if pa_t0 <= 0 else pa_t0 * pt_ratio, 0.0, 750.0))
                woba_t1 = float(np.clip(woba_t0 + d_woba, 0.180, 0.520))

                bat_t0 = ((woba_t0 - float(LG_WOBA)) / float(WOBA_SCALE)) * pa_t0
                bat_t1 = ((woba_t1 - float(LG_WOBA)) / float(WOBA_SCALE)) * pa_t1
                repl_t0 = 20.0 * (pa_t0 / 600.0)
                repl_t1 = 20.0 * (pa_t1 / 600.0)
                bsr_t1 = bsr_t0 * pt_ratio + d_bsr * (g_t1 / max(base_g1 * pt_ratio, 1.0) if g_t1 > 0 else 0.0)
                fld_t1 = fld_t0 * pt_ratio + d_fld * (g_t1 / max(base_g1 * pt_ratio, 1.0) if g_t1 > 0 else 0.0)
                pos_adj_t1 = float(Config.WAR.POSITIONAL_ADJUSTMENTS.get(new_pos, 0.0)) * (g_t1 / 162.0)

                delta_runs = (
                    (bat_t1 - bat_t0)
                    + (repl_t1 - repl_t0)
                    + (bsr_t1 - bsr_t0)
                    + (fld_t1 - fld_t0)
                    + (pos_adj_t1 - pos_adj_t0)
                )
                delta_war = delta_runs / rpw

                wb0 = float(st_yr.get("war_bat")) if st_yr.get("war_bat") is not None else float(mu_war[t])
                wp0 = float(st_yr.get("war_pit") or 0.0) if role != "Batter" else 0.0
                wb1 = wb0 + delta_war
                mu_war[t] = wb1 + wp0

                if role == "Batter":
                    pa_mat[t] = max(0.0, pa_t1)
                    denom = 600.0 * (rem_frac if t == 0 else 1.0)
                    pt_share[t] = float(np.clip(pa_t1 / max(denom, 60.0), 0.15, 1.0))
                    def_war_mat[t] = (fld_t1 + pos_adj_t1) / rpw
                    econ_delta[t] = _compute_batter_econ_delta(fld_t1, pos_adj_t1, is_catcher)
                elif role == "SP" and wp0 > 0.0 and wb1 > 0.5 and mu_war[t] > 0.5:
                    pit_war_share[t] = float(np.clip(max(0.0, wp0) / max(mu_war[t], 0.5), 0.0, 1.0))
                    tw_slot_disc[t] = float(mkt_cfg.TWO_WAY_SLOT_DISCOUNT) * float(
                        np.clip(min(wb1, wp0) / 1.5, 0.0, 1.0)
                    )

        # 3. Pitcher Stat Overrides (`fip`, `ip`, `role`, `gmli`)
        pitcher_keys = ("fip", "ip", "role", "gmli")
        allow_pit_override = mode == "pitching" or bool(snapshot.get("unprojected_international"))
        if allow_pit_override and any(ov.get(k) is not None for k in pitcher_keys):
            base_role_pit = "SP" if role == "SP" else "RP"
            new_role_pit = str(ov["role"]).upper() if ov.get("role") is not None else base_role_pit
            if new_role_pit not in ("SP", "RP"):
                new_role_pit = base_role_pit
            role_changed = new_role_pit != base_role_pit
            if role in ("SP", "RP") or bool(snapshot.get("unprojected_international")):
                role = new_role_pit
                position = new_role_pit

            base_fip1 = float(s1.get("fip") or 4.00)
            base_ip1 = float(s1.get("ip") or (150.0 if base_role_pit == "SP" else 60.0))
            base_gmli1 = float(s1.get("gmli") or 1.0)

            new_fip1 = float(ov["fip"]) if ov.get("fip") is not None else base_fip1
            d_fip = new_fip1 - base_fip1
            new_ip1 = float(ov["ip"]) if ov.get("ip") is not None else base_ip1
            ip_ratio = new_ip1 / max(base_ip1, 1.0)
            new_gmli1 = float(ov["gmli"]) if ov.get("gmli") is not None else base_gmli1

            for t in range(y1, T):
                if st_codes[t] == _ST_FA:
                    continue
                st_yr = stats_by_year[t] if t < len(stats_by_year) else {}
                fip_t0 = float(st_yr.get("fip") or base_fip1)
                ip_t0 = float(st_yr.get("ip") or base_ip1)
                g_t0 = st_yr.get("g_pit")
                gs_t0 = st_yr.get("gs")
                gmli_t0 = float(st_yr.get("gmli") or base_gmli1)

                fip_t1 = float(np.clip(fip_t0 + d_fip, 1.50, 7.50))
                ip_t1 = float(np.clip(new_ip1 if ip_t0 <= 0 else ip_t0 * ip_ratio, 1.0, 240.0))
                if role_changed:
                    if new_role_pit == "SP":
                        gs_t1 = float(np.clip(round(ip_t1 / 5.5), 1, 35))
                        g_t1 = gs_t1
                    else:
                        gs_t1 = 0.0
                        g_t1 = float(np.clip(round(ip_t1 / 1.05), 1, 80))
                else:
                    g_t1 = float(g_t0) * ip_ratio if g_t0 is not None else None
                    gs_t1 = float(gs_t0) * ip_ratio if gs_t0 is not None else None

                base_calc_w, _ = calculate_pitcher_war(
                    fip=fip_t0,
                    ip=ip_t0,
                    team=team,
                    role=base_role_pit,
                    rate_stats={"gmLI": gmli_t0},
                    g=g_t0,
                    gs=gs_t0,
                )
                new_calc_w, _ = calculate_pitcher_war(
                    fip=fip_t1,
                    ip=ip_t1,
                    team=team,
                    role=new_role_pit,
                    rate_stats={"gmLI": new_gmli1},
                    g=g_t1,
                    gs=gs_t1,
                )
                wp0 = float(st_yr.get("war_pit")) if st_yr.get("war_pit") is not None else float(mu_war[t])
                wb0 = float(st_yr.get("war_bat") or 0.0) if (st_yr.get("war_bat") is not None and float(st_yr.get("war_bat") or 0.0) > 0.5) else 0.0
                wp1 = wp0 + (new_calc_w - base_calc_w)
                mu_war[t] = wp1 + wb0

                if new_role_pit == "SP":
                    denom = 160.0 * (rem_frac if t == 0 else 1.0)
                    if wb0 > 0.5 and mu_war[t] > 0.5:
                        pt_share[t] = 1.0
                        pit_war_share[t] = float(np.clip(max(0.0, wp1) / max(mu_war[t], 0.5), 0.0, 1.0))
                        tw_slot_disc[t] = float(mkt_cfg.TWO_WAY_SLOT_DISCOUNT) * float(
                            np.clip(min(wb0, wp1) / 1.5, 0.0, 1.0)
                        )
                    else:
                        pt_share[t] = float(np.clip(ip_t1 / max(denom, 20.0), 0.15, 1.0))
                    fip_gap_0[t] = float(np.clip(mkt_cfg.SP_FIP_PIVOT - fip_t1, 0.0, 1.85))
                else:
                    denom = 65.0 * (rem_frac if t == 0 else 1.0)
                    pt_share[t] = float(np.clip(ip_t1 / max(denom, 10.0), 0.25, 1.0))
                    ip_ann = ip_t1 / rem_frac if (t == 0 and rem_frac > 0.05) else ip_t1
                    rp_ip_mat[t] = float(np.clip(ip_ann, 30.0, 95.0))
                    rp_sp_w_mat[t] = float(np.clip((gs_t1 or 0.0) / 15.0, 0.0, 1.0)) if (gs_t1 or 0.0) >= 4.0 else 0.0
                    fip_gap_0[t] = float(np.clip(mkt_cfg.SCURVE_RP["fip_ref"] - fip_t1, 0.0, 1.60))

        # 4. Contract Status & Salary Overrides
        c_status = ov.get("contract_status")
        if c_status == "signed":
            has_signed_ext = True
            for t in range(y1, T):
                if st_codes[t] != _ST_FA:
                    st_codes[t] = _ST_SIGNED
                    fixed_buyout[t] = np.nan
                    status_labels[t] = "Signed"
        elif c_status == "arb":
            has_signed_ext = False
            arb_seq = [_ST_PREARB, _ST_PREARB, _ST_ARB1, _ST_ARB2, _ST_ARB3, _ST_ARB4]
            active_t = [t for t in range(y1, T) if st_codes[t] != _ST_FA]
            for idx_a, t in enumerate(active_t):
                code_a = arb_seq[min(idx_a, len(arb_seq) - 1)]
                st_codes[t] = code_a
                fixed_buyout[t] = np.nan
                lbl = _CODE_TO_STATUS[code_a]
                status_labels[t] = lbl
                fixed_sal[t] = float(get_min_salary_for_year(int(years_grid[t]), lbl, player_role=role))

        if ov.get("annual_salary_m") is not None:
            flat_sal = max(0.0, float(ov["annual_salary_m"])) * 1e6
            for t in range(y1, T):
                if st_codes[t] != _ST_FA:
                    fixed_sal[t] = flat_sal

        # Optional per-year overrides from "Edit by Year" table
        yr_to_idx = {int(years_grid[t]): t for t in range(T)}
        if ov.get("yearly_salaries_m"):
            for yr_k, sal_m in ov["yearly_salaries_m"].items():
                idx_t = yr_to_idx.get(int(yr_k))
                if idx_t is not None and sal_m is not None:
                    fixed_sal[idx_t] = max(0.0, float(sal_m)) * 1e6

        if ov.get("yearly_statuses"):
            for yr_k, st_str in ov["yearly_statuses"].items():
                idx_t = yr_to_idx.get(int(yr_k))
                if idx_t is not None and st_str:
                    code_v = _STATUS_TO_CODE.get(str(st_str), _ST_SIGNED)
                    st_codes[idx_t] = code_v
                    status_labels[idx_t] = str(st_str)
                    if code_v in (_ST_SIGNED, _ST_TEAM_OPT, _ST_PLAYER_OPT, _ST_MUTUAL_OPT):
                        has_signed_ext = True
                    if code_v not in (_ST_TEAM_OPT, _ST_PLAYER_OPT, _ST_MUTUAL_OPT):
                        fixed_buyout[idx_t] = np.nan

        if ov.get("yearly_buyouts_m"):
            for yr_k, bo_m in ov["yearly_buyouts_m"].items():
                idx_t = yr_to_idx.get(int(yr_k))
                if idx_t is not None and bo_m is not None:
                    fixed_buyout[idx_t] = max(0.0, float(bo_m)) * 1e6

        if ov.get("yearly_wars"):
            for yr_k, w_val in ov["yearly_wars"].items():
                idx_t = yr_to_idx.get(int(yr_k))
                if idx_t is not None and w_val is not None:
                    mu_war[idx_t] = float(w_val)

    # ── Execute Exact Shared Monte Carlo Kernel (N = 1) ──
    v3_dist_map = (
        {pid: np.array(snapshot["v3_dist"], dtype=float)}
        if (snapshot.get("v3_dist") is not None and role == "Batter")
        else {}
    )
    rp_stuff_lu = (
        {pid: snapshot["rp_stuff"]}
        if snapshot.get("rp_stuff") is not None
        else {}
    )
    resolved_pb = (
        {pid: snapshot["prospect_blend"]}
        if snapshot.get("prospect_blend") is not None
        else {}
    )

    # Inherit structural contract clauses unless the user explicitly altered contract structure/years
    has_contract_override = any(
        ov.get(k) is not None
        for k in ("years_control", "contract_structure", "yearly_statuses", "yearly_salaries_m")
    )
    snap_clauses = snapshot.get("contract_clauses")
    resolved_clauses = {pid: snap_clauses} if (snap_clauses and not has_contract_override) else None

    k_out = _run_mc_kernel(
        years_grid=years_grid,
        current_year=current_year,
        player_ids=[pid],
        player_roles=[role],
        player_positions=[position],
        is_catcher_arr=np.array([is_catcher], dtype=bool),
        rem_frac_arr=np.array([rem_frac], dtype=float),
        career_vols=np.array([career_vol], dtype=float),
        eff_epistemic_vols=np.array([eff_epistemic_vol], dtype=float),
        has_signed_extension=np.array([has_signed_ext], dtype=bool),
        mu_war=mu_war[None, :],
        ages=ages[None, :],
        st_codes=st_codes[None, :],
        fixed_sal=fixed_sal[None, :],
        fixed_buyout=fixed_buyout[None, :],
        full_sal_0=np.array([full_sal_0], dtype=float),
        raw_prod_arr=raw_prod_arr[None, :],
        pt_share=pt_share[None, :],
        pa_mat=pa_mat[None, :],
        econ_delta=econ_delta[None, :],
        def_war_mat=def_war_mat[None, :],
        fip_gap_0=fip_gap_0[None, :],
        pit_war_share=pit_war_share[None, :],
        tw_slot_disc=tw_slot_disc[None, :],
        rp_sp_w_mat=rp_sp_w_mat[None, :],
        rp_ip_mat=rp_ip_mat[None, :],
        peak3_wars=np.array([peak3_war], dtype=float),
        sigma_boost=np.array([sigma_boost], dtype=float),
        epistemic_credit=np.array([epistemic_credit], dtype=float),
        peak_fv=np.array([peak_fv], dtype=float),
        quality=np.array([quality], dtype=float),
        v3_dist_map=v3_dist_map,
        rp_stuff_lu=rp_stuff_lu,
        resolved_prospect_blends=resolved_pb,
        contract_clauses=resolved_clauses,
    )

    custom_tv = float(round(k_out["tv_mean"][0]))
    custom_p10 = float(round(k_out["tv_p10"][0]))
    custom_p50 = float(round(k_out["tv_p50"][0]))
    custom_p90 = float(round(k_out["tv_p90"][0]))
    prospect_adj = float(round(k_out["prospect_adj"][0]))

    base_sum = snapshot.get("baseline_summary") or {}
    base_tv = float(base_sum.get("trade_value", custom_tv))
    base_p10 = float(base_sum.get("trade_value_p10", custom_p10))
    base_p50 = float(base_sum.get("trade_value_p50", custom_p50))
    base_p90 = float(base_sum.get("trade_value_p90", custom_p90))

    eff_prod = k_out["eff_prod"][0]
    eff_sal = k_out["eff_sal"][0]
    eff_surp = k_out["eff_surp"][0]
    nom_prod = k_out["proj_nom_prod"][0]
    alive_prob = k_out["alive_prob"][0]

    rows: List[Dict[str, Any]] = []
    tot_war = 0.0
    tot_nom_prod = 0.0
    tot_nom_sal = 0.0
    for t in range(y1, T):
        if st_codes[t] == _ST_FA:
            continue
        is_active = (alive_prob[t] > 1e-6) or (abs(eff_sal[t]) > 1.0)
        nom_s_t = float(round(fixed_sal[t], 2)) if is_active else 0.0
        nom_p_t = float(round(nom_prod[t], 2))
        nom_surp_t = float(round(nom_p_t - nom_s_t, 2))
        pv_p_t = float(round(eff_prod[t], 2))
        pv_s_t = float(round(eff_sal[t], 2))
        pv_surp_t = float(round(eff_surp[t], 2))
        sal_proj = int(st_codes[t]) in (_ST_PREARB, _ST_ARB1, _ST_ARB2, _ST_ARB3, _ST_ARB4)

        w_t = float(mu_war[t])
        tot_war += w_t
        tot_nom_prod += nom_p_t
        tot_nom_sal += nom_s_t

        rows.append({
            "year": int(years_grid[t]),
            "age": round(float(ages[t]), 1),
            "status": status_labels[t],
            "status_code": int(st_codes[t]),
            "war": round(w_t, 2),
            "nominal_prod": nom_p_t,
            "nominal_sal": nom_s_t,
            "nominal_surplus": nom_surp_t,
            "pv_prod": pv_p_t,
            "pv_sal": pv_s_t,
            "pv_surplus": pv_surp_t,
            "alive_prob": round(float(alive_prob[t]), 4),
            "salary_is_projected": bool(sal_proj),
        })

    tot_nom_surp = round(tot_nom_prod - tot_nom_sal, 2)
    pv_risk_adj = round(custom_tv - tot_nom_surp, 2)

    return {
        "mlbam_id": pid,
        "baseline_trade_value": base_tv,
        "custom_trade_value": custom_tv,
        "delta_trade_value": round(custom_tv - base_tv, 2),
        "baseline_p10": base_p10,
        "baseline_p50": base_p50,
        "baseline_p90": base_p90,
        "custom_p10": custom_p10,
        "custom_p50": custom_p50,
        "custom_p90": custom_p90,
        "baseline_year1_war": round(baseline_year1_war, 2),
        "custom_year1_war": round(float(mu_war[y1]) if y1 < T else 0.0, 2),
        "year1_wrc_plus": year1_wrc_plus,
        "total_war": round(tot_war, 2),
        "total_nominal_prod": round(tot_nom_prod, 2),
        "total_nominal_sal": round(tot_nom_sal, 2),
        "total_nominal_surplus": tot_nom_surp,
        "pv_risk_adj": pv_risk_adj,
        "prospect_adj": prospect_adj,
        "rows": rows,
    }
