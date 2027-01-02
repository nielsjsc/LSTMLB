"""
Unit & Economic Invariant Tests for the V2 Monte Carlo Trade Valuation System
=============================================================================

Verifies:
1. Contract Option Monotonicity (Player Option <= Signed; in-the-money Team Option > FA;
   Non-tendered Arb/Pre-Arb downside protection vs guaranteed salary).
2. Quantile Ordering (`trade_value_p10 <= trade_value_p50 <= trade_value_p90`) across
   both synthetic cases and live generated MLB & Prospect datasets.
3. Package Consolidation Sub-Additivity (`L_gamma` norm strictly penalizes multi-piece
   positive packages while subtracting salary dumps linearly).
4. Hard MLB Debut Boundary (zero `mlbam_id` overlap between 2026 MLB players and
   2026 pre-debut `has_mlb=False` prospects; zero `'FA'` players with non-null `trade_value`).
5. Spotrac Multi-Span Dollar Parsing (`"$11,885,591$114,409" -> 12_000_000.0`).
"""

from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from engine.paths import PROJECT_ROOT as ROOT_DIR
from engine.valuation.config import Config
from engine.valuation.monte_carlo import (
    analyze_contract_options,
    calculate_trade_values,
)
from engine.valuation.salary_cleaner import _parse_dollar_col


def _make_timeline(rows: list[dict]) -> pd.DataFrame:
    df = pd.DataFrame(rows)
    out = analyze_contract_options(df, current_year=2026)
    out = calculate_trade_values(out, current_year=2026, apply_ros_fraction=False)
    return out[out["Year"] == 2026].set_index("mlbam_id")


def test_player_option_never_increases_club_value():
    """Giving a player a Player Option / Opt-Out cannot increase club trade_value vs Signed."""
    rows = [
        # Player 1: 2-year guaranteed Signed deal ($22M/yr, 3.5 WAR/yr)
        {"mlbam_id": 1, "Name": "SignedStar", "Team": "NYY", "Year": 2026, "Age": 27, "player_role": "Batter",
         "Normalized_Status": "Signed", "WAR": 3.5, "PA": 600, "Payroll": 22_000_000,
         "salary_cost": 22_000_000, "production_value": 38_000_000, "annual_surplus": 16_000_000},
        {"mlbam_id": 1, "Name": "SignedStar", "Team": "NYY", "Year": 2027, "Age": 28, "player_role": "Batter",
         "Normalized_Status": "Signed", "WAR": 3.5, "PA": 600, "Payroll": 22_000_000,
         "salary_cost": 22_000_000, "production_value": 39_500_000, "annual_surplus": 17_500_000},
        # Player 2: Identical, except 2027 is a Player Option
        {"mlbam_id": 2, "Name": "OptOutStar", "Team": "NYY", "Year": 2026, "Age": 27, "player_role": "Batter",
         "Normalized_Status": "Signed", "WAR": 3.5, "PA": 600, "Payroll": 22_000_000,
         "salary_cost": 22_000_000, "production_value": 38_000_000, "annual_surplus": 16_000_000},
        {"mlbam_id": 2, "Name": "OptOutStar", "Team": "NYY", "Year": 2027, "Age": 28, "player_role": "Batter",
         "Normalized_Status": "Player Option", "WAR": 3.5, "PA": 600, "Payroll": 22_000_000,
         "salary_cost": 22_000_000, "production_value": 39_500_000, "annual_surplus": 17_500_000},
    ]
    res = _make_timeline(rows)
    assert res.loc[2, "trade_value"] < res.loc[1, "trade_value"]


def test_team_option_adds_positive_optionality():
    """Adding an affordable Team Option strictly raises club trade_value vs immediate FA."""
    rows = [
        # Player 1: 1-year Signed then Free Agent
        {"mlbam_id": 10, "Name": "OneYr", "Team": "LAD", "Year": 2026, "Age": 28, "player_role": "SP",
         "Normalized_Status": "Signed", "WAR": 3.0, "IP": 175, "Payroll": 18_000_000,
         "salary_cost": 18_000_000, "production_value": 31_000_000, "annual_surplus": 13_000_000},
        {"mlbam_id": 10, "Name": "OneYr", "Team": "LAD", "Year": 2027, "Age": 29, "player_role": "SP",
         "Normalized_Status": "Free Agent", "WAR": 2.8, "IP": 170, "Payroll": np.nan,
         "salary_cost": np.nan, "production_value": 29_000_000, "annual_surplus": np.nan},
        # Player 2: Identical, plus $18M Team Option in 2027
        {"mlbam_id": 11, "Name": "WithClubOpt", "Team": "LAD", "Year": 2026, "Age": 28, "player_role": "SP",
         "Normalized_Status": "Signed", "WAR": 3.0, "IP": 175, "Payroll": 18_000_000,
         "salary_cost": 18_000_000, "production_value": 31_000_000, "annual_surplus": 13_000_000},
        {"mlbam_id": 11, "Name": "WithClubOpt", "Team": "LAD", "Year": 2027, "Age": 29, "player_role": "SP",
         "Normalized_Status": "Team Option", "WAR": 2.8, "IP": 170, "Payroll": 18_000_000,
         "salary_cost": 18_000_000, "production_value": 29_000_000, "annual_surplus": 11_000_000},
    ]
    res = _make_timeline(rows)
    assert res.loc[11, "trade_value"] > res.loc[10, "trade_value"]


def test_nontender_protects_arb_downside_vs_guaranteed_deal():
    """Arb non-tender optionality strictly bounds P10 downside vs an equal-salary guaranteed deal."""
    rows = []
    for pid, status in ((20, "Signed"), (21, "Arb-3")):
        for yr in (2026, 2027, 2028):
            rows.append({
                "mlbam_id": pid, "Name": f"P{pid}", "Team": "CHC", "Year": yr, "Age": 29 + (yr - 2026),
                "player_role": "Batter", "Normalized_Status": status if yr > 2026 else "Signed",
                "WAR": 0.6, "PA": 450, "Payroll": 12_000_000 if status == "Signed" or yr == 2026 else np.nan,
                "salary_cost": 12_000_000, "production_value": 5_500_000, "annual_surplus": -6_500_000,
            })
    res = _make_timeline(rows)
    assert res.loc[21, "trade_value"] > res.loc[20, "trade_value"]
    assert res.loc[21, "trade_value_p10"] > res.loc[20, "trade_value_p10"]


def test_package_consolidation_subadditivity():
    """Multi-asset positive packages consolidate strictly below their raw linear sum."""
    c1, raw1, pen1 = Config.Market.consolidate_package([40_000_000.0])
    assert math.isclose(c1, 40_000_000.0, rel_tol=1e-6)
    assert math.isclose(pen1, 0.0, abs_tol=1e-6)

    c2, raw2, pen2 = Config.Market.consolidate_package([20_000_000.0, 15_000_000.0, 10_000_000.0])
    assert math.isclose(raw2, 45_000_000.0, rel_tol=1e-6)
    assert c2 < raw2
    assert pen2 < 0.0

    # Negative salary dump subtracts linearly
    c3, raw3, _ = Config.Market.consolidate_package([30_000_000.0, -12_000_000.0])
    assert math.isclose(c3, 18_000_000.0, rel_tol=1e-6)
    assert math.isclose(raw3, 18_000_000.0, rel_tol=1e-6)


def test_spotrac_multispan_dollar_parser():
    """Spotrac cells with multiple concatenated $ spans must be summed, never digit-concatenated."""
    s = pd.Series(["$11,885,591$114,409", "$15,000,000$2,000,000", "$25,000,000", "-", None])
    parsed = _parse_dollar_col(s)
    assert math.isclose(parsed.iloc[0], 12_000_000.0, rel_tol=1e-6)
    assert math.isclose(parsed.iloc[1], 17_000_000.0, rel_tol=1e-6)
    assert math.isclose(parsed.iloc[2], 25_000_000.0, rel_tol=1e-6)
    assert pd.isna(parsed.iloc[3])
    assert pd.isna(parsed.iloc[4])


def test_generated_datasets_invariants():
    """Verify quantile ordering, zero FA trade_value, and zero 2026 MLB/Prospect overlap."""
    pv_path = Config.Paths.OUTPUT_DIR / "player_values_complete.csv"
    pr_path = Config.Paths.PROSPECT_VALUES_FILE
    assert pv_path.exists(), f"Missing {pv_path}"
    assert pr_path.exists(), f"Missing {pr_path}"

    pv = pd.read_csv(pv_path, low_memory=False)
    cur_pv = pv[pv["year"] == 2026].copy()
    assert not cur_pv.empty

    # 1. Zero Free Agents with non-null trade_value
    fa_rows = cur_pv[cur_pv["team"] == "FA"]
    assert fa_rows["trade_value"].isna().all(), "Free Agents must have NaN trade_value"

    # 2. Quantile ordering on all valued MLB players
    valued_mlb = cur_pv.dropna(subset=["trade_value", "trade_value_p10", "trade_value_p50", "trade_value_p90"])
    assert len(valued_mlb) > 500
    assert (valued_mlb["trade_value_p10"] <= valued_mlb["trade_value_p50"] + 1.0).all()
    assert (valued_mlb["trade_value_p50"] <= valued_mlb["trade_value_p90"] + 1.0).all()

    # 3. Top MLB trade_value is economically anchored (well below V1's $738M)
    max_tv = valued_mlb["trade_value"].max()
    assert 130_000_000 <= max_tv <= 375_000_000, f"Unexpected top MLB trade_value: ${max_tv/1e6:.1f}M"

    # 4. Quantile ordering & zero overlap on 2026 pre-debut prospects
    pr = pd.read_csv(pr_path, low_memory=False)
    cur_pr = pr[pr["year"] == 2026].copy()
    assert not cur_pr.empty
    assert (cur_pr["trade_value_p10"] <= cur_pr["trade_value_p50"] + 1.0).all()
    assert (cur_pr["trade_value_p50"] <= cur_pr["trade_value_p90"] + 1.0).all()

    pre_debut = cur_pr[cur_pr["has_mlb"] == False]  # noqa: E712
    mlb_ids = set(cur_pv["mlbam_id"].dropna().astype(int))
    pre_debut_ids = set(pre_debut["mlbam_id"].dropna().astype(int))
    overlap = mlb_ids & pre_debut_ids
    assert overlap == set(), f"Found MLB/Prospect overlap IDs: {overlap}"


def test_martingale_no_vega_bias_on_low_or_negative_war():
    """Martingale + WORP must never manufacture millions of trade value out of 0/negative WAR."""
    rows = []
    for yr in range(2026, 2031):
        # Player 100: -0.3 WAR/yr Pre-Arb 27yo unpedigreed depth
        rows.append({
            "mlbam_id": 999100, "Name": "NegWarDepth", "Team": "SEA", "Year": yr, "Age": 27 + (yr - 2026),
            "player_role": "Batter", "Normalized_Status": "Pre-Arb" if yr < 2029 else "Arb-1",
            "WAR": -0.3, "PA": 180, "Payroll": np.nan,
            "salary_cost": 780_000, "production_value": 0.0, "annual_surplus": -780_000,
        })
        # Player 101: +0.15 WAR/yr mop-up Pre-Arb 26yo unpedigreed RP (below 0.35 WORP hurdle)
        rows.append({
            "mlbam_id": 999101, "Name": "MopUpRP", "Team": "SEA", "Year": yr, "Age": 26 + (yr - 2026),
            "player_role": "RP", "Normalized_Status": "Pre-Arb" if yr < 2029 else "Arb-1",
            "WAR": 0.15, "IP": 30, "Payroll": np.nan,
            "salary_cost": 780_000, "production_value": 330_000, "annual_surplus": -450_000,
        })
    res = _make_timeline(rows)
    assert math.isclose(res.loc[999100, "trade_value"], 0.0, abs_tol=1.0), (
        f"Negative-WAR Pre-Arb player had non-zero trade_value: {res.loc[999100, 'trade_value']}"
    )
    assert 0.0 <= res.loc[999101, "trade_value"] <= 1_500_000.0, (
        f"0.15-WAR mop-up RP had inflated trade_value: {res.loc[999101, 'trade_value']}"
    )


def test_v3_low_end_two_way_and_mariners_invariants():
    """Verify V3 low-end discipline, zero fake mop-up two-way players, and Mariners ordering."""
    from engine.projections.player_utils import load_recent_prospect_info

    pv_path = Config.Paths.OUTPUT_DIR / "player_values_complete.csv"
    pv = pd.read_csv(pv_path, low_memory=False)
    cur = pv[pv["year"] == 2026].copy()

    # 1. Zero mop-up position-player reliever hybrids (RP/C, RP/1B, RP/RF, etc.)
    pos_series = cur["position"].fillna("").astype(str)
    fake_tw = cur[
        pos_series.str.contains("RP/", regex=False)
        | pos_series.str.contains("/RP", regex=False)
    ]
    assert fake_tw.empty, (
        f"Found fake mop-up two-way RP hybrids: {fake_tw[['player_name', 'team', 'position']].to_dict('records')}"
    )

    # 2. Low-end discipline across all 30 teams (excluding pedigreed recent FV>=45/Top-100 rookies)
    recent_pros = load_recent_prospect_info(as_of_year=2026, recency_years=Config.Prospects.RECENCY_YEARS)
    pedigreed_fg = {
        fg for fg, info in recent_pros.items()
        if float(info.get("fv") or 0.0) >= 45.0 or pd.notna(info.get("top_100"))
    }
    valued = cur.dropna(subset=["trade_value"]).copy()
    # Role-appropriate low-end scrub ceiling: <= 0.45 avg_war for Batters/SPs, <= 0.20 avg_war for RPs
    # (0.35-0.44 WAR/yr Pre-Arb high-stuff relievers carry legitimate setup/closer optionality).
    low_war_thresh = np.where(valued["player_role"] == "RP", 0.20, 0.45)
    unped_low = valued[
        (~valued["mlbam_id"].isin(pedigreed_fg))
        & (valued["avg_war"] <= low_war_thresh)
        & (valued["years_control"] >= 1.0)
    ]
    over_3_5m = unped_low[unped_low["trade_value"] > 3_500_000]
    assert over_3_5m.empty, (
        f"Unpedigreed <=0.45 avg_war players valued >$3.5M:\n"
        f"{over_3_5m[['player_name', 'team', 'position', 'avg_war', 'control_war', 'trade_value']].to_string()}"
    )

    neg_prearb = valued[
        (~valued["mlbam_id"].isin(pedigreed_fg))
        & (valued["control_war"] <= 0.0)
        & (valued["status"] == "Pre-Arb")
    ]
    over_min_sal = neg_prearb[neg_prearb["trade_value"] > 780_000]
    assert over_min_sal.empty, (
        f"Non-positive control_war Pre-Arb players valued >$0.78M (1x MLB min):\n"
        f"{over_min_sal[['player_name', 'team', 'control_war', 'trade_value']].to_string()}"
    )

    # 3. Seattle Mariners ordering invariants
    sea = valued[valued["team"] == "SEA"].set_index("player_name")
    munoz_tv = float(sea.loc[sea.index.str.contains("Muñoz|Munoz", case=False), "trade_value"].iloc[0])
    wilcox_rows = sea.loc[sea.index.str.contains("Cole Wilcox", case=False), "trade_value"]
    wilcox_tv = float(wilcox_rows.iloc[0]) if not wilcox_rows.empty else 0.0
    # Muñoz (high-leverage closer under rate-weighted SCURVE_RP) must clearly outvalue depth RP Wilcox
    assert munoz_tv > wilcox_tv + 10_000_000, f"Expected Muñoz (${munoz_tv/1e6:.1f}M) >> Wilcox (${wilcox_tv/1e6:.1f}M)"

    bliss_rows = sea.loc[sea.index.str.contains("Ryan Bliss", case=False), "trade_value"]
    bliss_tv = float(bliss_rows.iloc[0]) if not bliss_rows.empty else 0.0
    kirby_tv = float(sea.loc[sea.index.str.contains("George Kirby", case=False), "trade_value"].iloc[0])
    gilbert_tv = float(sea.loc[sea.index.str.contains("Logan Gilbert", case=False), "trade_value"].iloc[0])
    assert kirby_tv > bliss_tv + 5_000_000, f"Expected Kirby (${kirby_tv/1e6:.1f}M) >> Bliss (${bliss_tv/1e6:.1f}M)"
    assert gilbert_tv > bliss_tv, f"Expected Gilbert (${gilbert_tv/1e6:.1f}M) > Bliss (${bliss_tv/1e6:.1f}M)"

    woo_tv = float(sea.loc[sea.index.str.contains("Bryan Woo", case=False), "trade_value"].iloc[0])
    evans_rows = sea.loc[sea.index.str.contains("Logan Evans", case=False), "trade_value"]
    evans_tv = float(evans_rows.iloc[0]) if not evans_rows.empty else 0.0
    assert woo_tv > evans_tv + 15_000_000, f"Expected Woo (${woo_tv/1e6:.1f}M) >> Evans (${evans_tv/1e6:.1f}M)"

    pereda_rows = cur[cur["player_name"].str.contains("Jhonny Pereda", case=False, na=False)]
    if not pereda_rows.empty:
        p_tv = float(pereda_rows["trade_value"].fillna(0.0).iloc[0])
        p_pos = str(pereda_rows["position"].iloc[0])
        assert "RP" not in p_pos, f"Jhonny Pereda still classified as pitcher: {p_pos}"
        assert p_tv <= 1_500_000, f"Jhonny Pereda trade_value still inflated: ${p_tv/1e6:.2f}M"


def test_v4_hedonic_super2_and_reliever_invariants():
    """Verify Super-2 sequential Arb numbering, decomposed batter/RP pricing, and veteran aging."""
    pv_path = Config.Paths.OUTPUT_DIR / "player_values_complete.csv"
    pv = pd.read_csv(pv_path, low_memory=False)

    # 1. Super-2 Arb progression must never repeat 'Arb-1 (Super 2)' in 2028-2029
    p_turang = pv[(pv["player_name"] == "Brice Turang") & (pv["year"].between(2027, 2030))].sort_values("year")
    assert list(p_turang["status"]) == ["Arb-2", "Arb-3", "Arb-4", "Free Agent"], (
        f"Unexpected Super-2 timeline for Brice Turang: {list(zip(p_turang['year'], p_turang['status']))}"
    )
    # Mason Miller's 6y/$83M extension: 2027-2030 Signed + 2031-2032 Player Option + 2033 Free Agent
    p_miller = pv[(pv["player_name"] == "Mason Miller") & (pv["year"].between(2027, 2033))].sort_values("year")
    assert list(p_miller["status"]) == ["Signed", "Signed", "Signed", "Signed", "Player Option", "Player Option", "Free Agent"], (
        f"Unexpected extension timeline for Mason Miller: {list(zip(p_miller['year'], p_miller['status']))}"
    )

    cur = pv[pv["year"] == 2026].set_index("player_name")
    # 2. Elite high-leverage reliever Mason Miller strictly outvalues middle-relief Carlos Vargas
    miller_tv = float(cur.loc["Mason Miller", "trade_value"])
    vargas_tv = float(cur.loc["Carlos Vargas", "trade_value"])
    assert miller_tv >= vargas_tv * 1.5 and miller_tv > vargas_tv + 1_000_000, f"Expected Mason Miller (${miller_tv/1e6:.1f}M) >= 1.5x Vargas (${vargas_tv/1e6:.1f}M)"

    # 3. Decomposed DH bat Yordan Alvarez & veteran 2B Ketel Marte retain strong positive surplus
    yordan_tv = float(cur.loc["Yordan Alvarez", "trade_value"])
    marte_tv = float(cur.loc["Ketel Marte", "trade_value"])
    assert yordan_tv >= 40_000_000, f"Expected Yordan Alvarez >= $40M, got ${yordan_tv/1e6:.1f}M"
    assert marte_tv >= 10_000_000, f"Expected Ketel Marte >= $10M, got ${marte_tv/1e6:.1f}M"


def test_flat_offseason_and_contract_step_invariants():
    """Verify 0 clean-offseason Oct->Apr drifts, 0 2026-04-01 1y collapses, and zero extension lookahead."""
    tvh_path = Config.Paths.TRADE_VALUE_HISTORY_FILE
    assert tvh_path.exists(), f"Missing {tvh_path}"
    df = pd.read_csv(tvh_path, low_memory=False)
    contract_txns = {
        "extension", "fa_signing", "signing", "opt_out",
        "option_declined", "non_tendered", "released", "designated", "elected_fa",
    }

    drifts = 0
    ctrl_jumps = 0
    for mid, grp in df.groupby("mlbam_id", sort=False):
        mlb = grp[grp["value_type"] == "mlb_surplus"]
        if mlb.empty:
            continue
        by_date = {}
        for _, r in mlb.iterrows():
            ds = str(r["date"])
            if ds.endswith("-10-01") or ds.endswith("-04-01"):
                if ds not in by_date or pd.isna(r.get("transaction_type")):
                    by_date[ds] = r
        for ds in list(by_date):
            if not ds.endswith("-10-01"):
                continue
            yr = int(ds[:4])
            apr_d = f"{yr + 1}-04-01"
            if apr_d not in by_date:
                continue
            in_win = grp[(grp["date"] > ds) & (grp["date"] <= apr_d)]
            if in_win["transaction_type"].astype(str).isin(contract_txns).any():
                continue
            r_oct, r_apr = by_date[ds], by_date[apr_d]
            if abs(float(r_oct["value"]) - float(r_apr["value"])) > 10_000:
                drifts += 1
            if pd.notna(r_oct["years_control"]) and pd.notna(r_apr["years_control"]):
                if abs(float(r_oct["years_control"]) - float(r_apr["years_control"])) > 0.1:
                    ctrl_jumps += 1

    assert drifts == 0, f"Found {drifts} clean-offseason Oct->Apr value drifts (>$10K)"
    assert ctrl_jumps == 0, f"Found {ctrl_jumps} clean-offseason Oct->Apr years_control jumps"

    # Verify zero lookahead on Cristopher Sánchez (650911): 2026-03-22 extension must NOT copy 2026-12-01
    sanchez = df[df["mlbam_id"] == 650911]
    ext_rows = sanchez[(sanchez["date"] == "2026-03-22") & (sanchez["transaction_type"] == "extension")]
    dec_rows = sanchez[sanchez["date"] == "2026-12-01"]
    assert not ext_rows.empty and not dec_rows.empty, "Missing Cristopher Sánchez 2026 rows"
    assert abs(float(ext_rows["value"].iloc[0]) - float(dec_rows["value"].iloc[0])) > 1_000_000, (
        f"Cristopher Sánchez 2026-03-22 ({ext_rows['value'].iloc[0]}) copied 2026-12-01 ({dec_rows['value'].iloc[0]})!"
    )

    # Verify PCA (691718) 2026-04-01 does NOT collapse to 1.0y control
    pca_apr = df[(df["mlbam_id"] == 691718) & (df["date"] == "2026-04-01")]
    assert not pca_apr.empty and float(pca_apr["years_control"].iloc[0]) >= 6.0, (
        f"PCA 2026-04-01 control collapsed: {pca_apr[['date', 'years_control', 'value']].to_dict('records')}"
    )


def test_in_season_extensions_and_offseason_trade_invariants():
    """Verify 0 overnight WAR/yr jumps & 0 control zigzags on Apr 2–Sep 30 extensions, and flat offseason trades."""
    tvh_path = Config.Paths.TRADE_VALUE_HISTORY_FILE
    assert tvh_path.exists(), f"Missing {tvh_path}"
    df = pd.read_csv(tvh_path, low_memory=False)
    df["_dt"] = pd.to_datetime(df["date"], errors="coerce")
    df = df.sort_values(["mlbam_id", "date"]).reset_index(drop=True)

    in_ext = df[
        (df["transaction_type"] == "extension")
        & df["_dt"].notna()
        & (((df["_dt"].dt.month == 4) & (df["_dt"].dt.day >= 2)) | df["_dt"].dt.month.between(5, 9))
    ]
    by_pid = {int(mid): grp.reset_index(drop=True) for mid, grp in df.groupby("mlbam_id", sort=False)}

    wpy_jumps = []
    zigzags = []
    for _, er in in_ext.iterrows():
        mid = int(er["mlbam_id"])
        yr = int(er["_dt"].year)
        ev_d = str(er["date"])
        grp = by_pid[mid]
        apr = grp[(grp["date"] == f"{yr}-04-01") & (grp["value_type"] == "mlb_surplus")]
        oct_ = grp[(grp["date"] == f"{yr}-10-01") & (grp["value_type"] == "mlb_surplus")]
        prev = grp[grp["date"] < ev_d]
        pr = prev.iloc[-1] if not prev.empty else None

        if not apr.empty and pr is not None and pd.notna(pr["war_per_year"]) and pd.notna(er["war_per_year"]):
            delta = abs(float(er["war_per_year"]) - float(pr["war_per_year"]))
            if delta >= 0.05:
                wpy_jumps.append((er["player_name"], ev_d, float(pr["war_per_year"]), float(er["war_per_year"])))

        c_ext = float(er["years_control"]) if pd.notna(er["years_control"]) else None
        c_oct = float(oct_["years_control"].iloc[0]) if not oct_.empty and pd.notna(oct_["years_control"].iloc[0]) else None
        c_pre = float(pr["years_control"]) if pr is not None and pd.notna(pr["years_control"]) else None
        if c_ext is not None and c_oct is not None and c_oct > c_ext + 0.05:
            zigzags.append((er["player_name"], ev_d, c_pre, c_ext, c_oct))
        elif c_pre is not None and c_ext is not None and c_ext + 0.05 < c_pre:
            zigzags.append((er["player_name"], ev_d, c_pre, c_ext, c_oct))

    assert not wpy_jumps, f"Overnight WAR/yr jumps on in-season extensions: {wpy_jumps}"
    assert not zigzags, f"Control-year zigzags/drops on in-season extensions: {zigzags}"

    # Verify offseason trade prior to same-winter extension stays flat at Oct 1 (Francisco Lindor 2021-01-07)
    lindor = by_pid[596019]
    oct20 = float(lindor.loc[lindor["date"] == "2020-10-01", "value"].iloc[0])
    trd21 = float(lindor.loc[(lindor["date"] == "2021-01-07") & (lindor["transaction_type"] == "traded"), "value"].iloc[0])
    assert abs(trd21 - oct20) < 1.0, f"Lindor offseason trade drifted from Oct 1: {oct20} -> {trd21}"


def test_low_end_calibration_invariants():
    """Verify dropped non-graduated prospects, unranked low-WAR batters, and pre-arb RP option value."""
    pv_path = Config.Paths.OUTPUT_DIR / "player_values_complete.csv"
    pv = pd.read_csv(pv_path, low_memory=False)
    cur = pv[pv["year"] == 2026].set_index("mlbam_id")
    yr1 = pv[pv["year"] == 2027].set_index("mlbam_id")

    # 1. Dropped non-graduated prospect (Jack Brannigan, 687394) must NOT receive stale FV 45 ($3.3M) floor
    if 687394 in cur.index:
        brannigan_tv = float(cur.loc[687394, "trade_value"])
        assert brannigan_tv < 1_000_000, f"Jack Brannigan still inflated by stale FV blend: ${brannigan_tv/1e6:.2f}M"

    # 2. Controllable pre-arb RP with >= 0.15 yr1 WAR (Nolan Hoffman, 676510) carries realistic non-zero option value
    if 676510 in cur.index:
        hoffman_tv = float(cur.loc[676510, "trade_value"])
        assert hoffman_tv >= 20_000, f"Nolan Hoffman option value still crushed: ${hoffman_tv:,.0f}"

    # 3. Unranked low-WAR (<2.5 ctrl WAR) pre-arb batters must NOT receive free FV 42.5 (~$2M) floor
    from engine.projections.player_utils import load_recent_prospect_info
    bat_26 = cur[(cur["player_role"] == "Batter") & (cur["status"] == "Pre-Arb")].join(
        yr1[["war"]], rsuffix="_27", how="inner"
    )
    low_bat = bat_26[(bat_26["war_27"] < 0.75) & (bat_26["control_war"] < 2.5)]
    recent_pros = load_recent_prospect_info(as_of_year=2026, recency_years=Config.Prospects.RECENCY_YEARS)
    pedigreed_ids = {
        mid for mid, info in recent_pros.items()
        if float(info.get("fv") or 0.0) >= 45.0 or pd.notna(info.get("top_100"))
    }
    unranked_low_bat = low_bat[~low_bat.index.isin(pedigreed_ids)]
    if not unranked_low_bat.empty:
        max_unranked_tv = float(unranked_low_bat["trade_value"].max())
        assert max_unranked_tv < 1_500_000, (
            f"Unranked low-WAR pre-arb batter still inflated: ${max_unranked_tv/1e6:.2f}M"
        )

    # 4. Pre-arb RPs in [0.15, 0.25) 2027 WAR bucket should stay well below legacy 74.1% P90==$0
    rp_26 = cur[(cur["player_role"] == "RP") & (cur["status"] == "Pre-Arb")]
    rp_15_25 = rp_26.join(yr1[["war"]], rsuffix="_27", how="inner")
    rp_15_25 = rp_15_25[(rp_15_25["war_27"] >= 0.15) & (rp_15_25["war_27"] < 0.25)]
    if not rp_15_25.empty:
        pct_zero_p90 = float((rp_15_25["trade_value_p90"].fillna(0) <= 0).mean())
        assert pct_zero_p90 < 0.60, f"Too many [0.15, 0.25) pre-arb RPs still have P90==$0: {100*pct_zero_p90:.1f}%"


def test_aaa_demotion_and_stalled_graduate_invariants():
    """Post-debut AAA-demoted players must not receive full-time starter PA/IP or inflated stale FV grades."""
    pv_path = Path(__file__).resolve().parents[1] / "data" / "generated" / "value_by_year" / "player_values_complete.csv"
    if not pv_path.exists():
        return
    pv = pd.read_csv(pv_path, low_memory=False)
    cur = pv[pv["year"] == 2026].drop_duplicates("mlbam_id").set_index("mlbam_id")
    yr1 = pv[pv["year"] == 2027].drop_duplicates("mlbam_id").set_index("mlbam_id")

    # 1. Healthy AAA-demoted batters must not project for full-time starter PA (>= 380 PA) in Year 1
    for mid, name in [(690291, "Jace Jung"), (682617, "Marco Luciano"), (669261, "Jack Suwinski")]:
        if mid in yr1.index:
            pa27 = float(yr1.loc[mid, "pa"])
            assert pa27 < 380.0, f"{name} ({mid}) AAA-demoted batter still projected for {pa27:.0f} PA"

    # 2. Healthy AAA-demoted SP (Joe Boyle, 671212) must sit in realistic depth-SP/swingman range (65-115 IP)
    if 671212 in yr1.index:
        ip27 = float(yr1.loc[671212, "ip"])
        assert 60.0 <= ip27 <= 120.0, f"Joe Boyle (671212) 2027 IP out of depth-SP range: {ip27:.1f} IP"

    # 3. Stalled graduate (Carson Williams, 700246: 146 MLB + 476 AAA in 2026) must decay well below
    #    stale 2025 FV 55 (#9, $24.6M) while retaining native Rate-Space 5yr Pre-Arb SS option value.
    if 700246 in cur.index:
        cw_tv = float(cur.loc[700246, "trade_value"])
        assert 25_000 <= cw_tv <= 3_000_000, f"Carson Williams out of bounded option-value band: ${cw_tv:,.0f}"

    # 4. Low-PA bounded option-value & upstream PA cleanup invariants
    for mid, name, lo, hi in [
        (690291, "Jace Jung", 25_000, 750_000),
        (677595, "Ronny Mauricio", -100_000, 750_000),
        (687394, "Jack Brannigan", 0, 1_000_000),
        (669261, "Jack Suwinski", 0, 250_000),
    ]:
        if mid in cur.index:
            tv = float(cur.loc[mid, "trade_value"])
            assert lo <= tv <= hi, f"{name} ({mid}) TV ${tv:,.0f} outside [${lo:,.0f}, ${hi:,.0f}]"
    if 664770 in yr1.index:
        lukes_pa = float(yr1.loc[664770, "pa"])
        assert lukes_pa >= 350.0, f"Nathan Lukes 2027 PA still hit by sub-90 wRC+ cliff: {lukes_pa:.0f} PA"
    if 676356 in yr1.index:
        deluca_pa = float(yr1.loc[676356, "pa"])
        assert deluca_pa >= 300.0, f"Jonny DeLuca 2027 PA still over-penalized by 2025 IL year: {deluca_pa:.0f} PA"

    # 5. Genuine 2026 debuts (Héctor Rodríguez 699302, Tommy Troy 694371) keep positive prospect blend intact
    if 699302 in cur.index:
        hr_tv = float(cur.loc[699302, "trade_value"])
        assert hr_tv >= 4_000_000, f"2026 debut Héctor Rodríguez unfairly penalized: ${hr_tv/1e6:.2f}M"


class TestV2ValuationSuite(unittest.TestCase):
    def test_01_player_option_never_increases_club_value(self):
        test_player_option_never_increases_club_value()

    def test_02_team_option_adds_positive_optionality(self):
        test_team_option_adds_positive_optionality()

    def test_03_nontender_protects_arb_downside_vs_guaranteed_deal(self):
        test_nontender_protects_arb_downside_vs_guaranteed_deal()

    def test_04_package_consolidation_subadditivity(self):
        test_package_consolidation_subadditivity()

    def test_05_spotrac_multispan_dollar_parser(self):
        test_spotrac_multispan_dollar_parser()

    def test_06_generated_datasets_invariants(self):
        test_generated_datasets_invariants()

    def test_07_martingale_no_vega_bias_on_low_or_negative_war(self):
        test_martingale_no_vega_bias_on_low_or_negative_war()

    def test_08_v3_low_end_two_way_and_mariners_invariants(self):
        test_v3_low_end_two_way_and_mariners_invariants()

    def test_09_v4_hedonic_super2_and_reliever_invariants(self):
        test_v4_hedonic_super2_and_reliever_invariants()

    def test_10_flat_offseason_and_contract_step_invariants(self):
        test_flat_offseason_and_contract_step_invariants()

    def test_11_in_season_extensions_and_offseason_trade_invariants(self):
        test_in_season_extensions_and_offseason_trade_invariants()

    def test_12_low_end_calibration_invariants(self):
        test_low_end_calibration_invariants()

    def test_13_aaa_demotion_and_stalled_graduate_invariants(self):
        test_aaa_demotion_and_stalled_graduate_invariants()


if __name__ == "__main__":
    unittest.main(verbosity=2)
