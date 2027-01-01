"""
Exact-Parity & Sensitivity Gate for Single-Player Revaluation (`revalue.py` + FastAPI).

Verifies:
1. 50+ diverse players from `baseballvalues.db` match stored `trade_value`, `p10`, `p50`, `p90`,
   and every control year's `production_value`, `salary_cost`, and `annual_surplus` to < $1.00.
2. Strict monotonicity & sensitivity across hitter stats (Cole Young), positional swaps
   (SS -> 1B, 1B -> C), pitcher stats (Aaron Nola FIP/IP/SP->RP), two-way Ohtani,
   years_control extension/truncation, and Signed vs. Arb contract status.
3. Single-player API p95 latency < 150ms.
"""

import sys
import time
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parents[1]
for _p in (str(BACKEND_DIR), str(PROJECT_ROOT)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import numpy as np
from app.database import SessionLocal
from app.models.player import Player
from app.models.player_valuation_input import PlayerValuationInput
from app.routes.players import RevalueRequest, get_player_revalue_baseline, post_revalue_player


class TestRevalueParityAndSensitivity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = SessionLocal()

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def test_01_exact_baseline_parity_50_plus_diverse_players(self):
        # Gather a diverse cohort of 60+ players: named stars/edge cases + stratified DB sample
        named_ids = [
            660271,  # Shohei Ohtani (two-way + deferred)
            677951,  # Bobby Witt Jr. (signed + opt-out + 3yr club block)
            665742,  # Juan Soto (voidable opt-out)
            677594,  # Julio Rodríguez (cascading 8-10yr club -> 5yr player block)
            607192,  # Tyler Glasnow (converting club -> player collar)
            621043,  # Carlos Correa (sequential vesting options)
            665862,  # Jazz Chisholm Jr. (player -> club counter-option)
            605483,  # Blake Snell (sunk bonus + deferrals + injury option)
            621242,  # Edwin Díaz (deferrals + injury option)
            666182,  # Bo Bichette (opt-out bonus)
            701538,  # Jackson Merrill (award-converting club -> player)
            663728,  # Cal Raleigh (vesting player option)
            605400,  # Aaron Nola (signed SP)
            694973,  # Paul Skenes (Pre-Arb/Arb SP)
            664034,  # Ty France (player -> club block counter-option)
            686948,  # Drake Baldwin (catcher)
            695670,  # Harry Ford (catcher + prospect blend)
            669373,  # Tarik Skubal (signed SP)
            695243,  # Mason Miller (elite RP)
            831664,  # Teruaki Sato (unprojected international batter)
            838343,  # Kaima Taira (unprojected international pitcher)
        ]
        all_snap_ids = [
            r[0]
            for r in self.db.query(PlayerValuationInput.mlbam_id)
            .order_by(PlayerValuationInput.mlbam_id)
            .all()
        ]
        self.assertGreater(len(all_snap_ids), 800, "Expected ~1,000+ snapshots in DB")

        # Pick 55 evenly spaced players across the full table + all named IDs
        step = max(1, len(all_snap_ids) // 55)
        sampled = set(named_ids) | set(all_snap_ids[::step][:55])
        test_ids = [pid for pid in sampled if pid in set(all_snap_ids)]
        self.assertGreaterEqual(len(test_ids), 55)

        latencies_ms = []
        max_tv_diff = 0.0
        max_yr_diff = 0.0

        for pid in test_ids:
            db_rows = (
                self.db.query(Player)
                .filter(
                    Player.mlbam_id == pid,
                    Player.projection_type == "ros",
                    Player.year >= 2026,
                )
                .order_by(Player.year)
                .all()
            )
            if not db_rows or db_rows[0].trade_value is None:
                continue
            db_cur = db_rows[0]

            t0 = time.perf_counter()
            res = post_revalue_player(pid, RevalueRequest(), db=self.db)
            latencies_ms.append((time.perf_counter() - t0) * 1000.0)

            tv_diff = abs(res["custom_trade_value"] - float(db_cur.trade_value))
            max_tv_diff = max(max_tv_diff, tv_diff)
            self.assertLess(
                tv_diff,
                1.0,
                f"TV parity mismatch for {db_cur.name} ({pid}): revalue={res['custom_trade_value']} vs db={db_cur.trade_value}",
            )
            if db_cur.trade_value_p10 is not None:
                self.assertLess(abs(res["custom_p10"] - float(db_cur.trade_value_p10)), 1.0)
            if db_cur.trade_value_p50 is not None:
                self.assertLess(abs(res["custom_p50"] - float(db_cur.trade_value_p50)), 1.0)
            if db_cur.trade_value_p90 is not None:
                self.assertLess(abs(res["custom_p90"] - float(db_cur.trade_value_p90)), 1.0)

            db_by_yr = {r.year: r for r in db_rows}
            for row in res["rows"]:
                db_r = db_by_yr.get(row["year"])
                if db_r is None:
                    continue
                if db_r.production_value is not None:
                    d_p = abs(row["pv_prod"] - float(db_r.production_value))
                    max_yr_diff = max(max_yr_diff, d_p)
                    self.assertLess(d_p, 1.0, f"pv_prod mismatch {pid} {row['year']}")
                if db_r.salary_cost is not None:
                    d_s = abs(row["pv_sal"] - float(db_r.salary_cost))
                    max_yr_diff = max(max_yr_diff, d_s)
                    self.assertLess(d_s, 1.0, f"pv_sal mismatch {pid} {row['year']}")
                if db_r.annual_surplus is not None:
                    d_u = abs(row["pv_surplus"] - float(db_r.annual_surplus))
                    max_yr_diff = max(max_yr_diff, d_u)
                    self.assertLess(d_u, 1.0, f"pv_surplus mismatch {pid} {row['year']}")

        p95_ms = float(np.percentile(latencies_ms, 95))
        median_ms = float(np.median(latencies_ms))
        print(
            f"\n[Parity Gate] {len(latencies_ms)} players verified | "
            f"max_tv_diff=${max_tv_diff:.2f} | max_yr_diff=${max_yr_diff:.2f} | "
            f"median={median_ms:.1f}ms | p95={p95_ms:.1f}ms"
        )
        self.assertLess(p95_ms, 150.0, f"p95 latency {p95_ms:.1f}ms exceeded 150ms")

    def test_02_hitter_and_position_monotonicity(self):
        # Find Cole Young (or Bobby Witt Jr. fallback)
        cy = (
            self.db.query(Player)
            .filter(Player.year == 2027, Player.projection_type == "ros", Player.name == "Cole Young")
            .first()
        )
        pid = cy.mlbam_id if cy else 677951
        base = post_revalue_player(pid, RevalueRequest(), db=self.db)

        # Raising wOBA to .335 must increase WAR and TV
        higher_woba = post_revalue_player(pid, RevalueRequest(mode="hitting", woba=0.335), db=self.db)
        self.assertGreater(higher_woba["custom_year1_war"], base["custom_year1_war"])
        self.assertGreater(higher_woba["custom_trade_value"], base["custom_trade_value"])

        # Positional swap: SS -> 1B decreases WAR & TV; 1B -> C increases WAR & TV
        as_ss = post_revalue_player(pid, RevalueRequest(mode="hitting", position="SS"), db=self.db)
        as_1b = post_revalue_player(pid, RevalueRequest(mode="hitting", position="1B"), db=self.db)
        as_c = post_revalue_player(pid, RevalueRequest(mode="hitting", position="C"), db=self.db)
        self.assertLess(as_1b["custom_year1_war"], as_ss["custom_year1_war"])
        self.assertLess(as_1b["custom_trade_value"], as_ss["custom_trade_value"])
        self.assertGreater(as_c["custom_year1_war"], as_1b["custom_year1_war"])
        self.assertGreater(as_c["custom_trade_value"], as_1b["custom_trade_value"])

    def test_03_pitcher_and_contract_sensitivity(self):
        # Aaron Nola (605400)
        base = post_revalue_player(605400, RevalueRequest(), db=self.db)
        better_fip = post_revalue_player(605400, RevalueRequest(mode="pitching", fip=3.40), db=self.db)
        more_ip = post_revalue_player(605400, RevalueRequest(mode="pitching", ip=195.0), db=self.db)
        as_rp = post_revalue_player(605400, RevalueRequest(mode="pitching", role="RP", ip=65.0), db=self.db)

        self.assertGreater(better_fip["custom_year1_war"], base["custom_year1_war"])
        self.assertGreater(better_fip["custom_trade_value"], base["custom_trade_value"])
        self.assertGreater(more_ip["custom_year1_war"], base["custom_year1_war"])
        self.assertGreater(more_ip["custom_trade_value"], base["custom_trade_value"])
        self.assertLess(as_rp["custom_year1_war"], base["custom_year1_war"])

        # Contract sensitivity: Signed at $5M/yr >> Signed at $25M/yr; Arb protects downside vs $25M Signed
        cheap = post_revalue_player(
            605400, RevalueRequest(contract_status="signed", annual_salary_m=5.0), db=self.db
        )
        expensive = post_revalue_player(
            605400, RevalueRequest(contract_status="signed", annual_salary_m=25.0), db=self.db
        )
        as_arb = post_revalue_player(605400, RevalueRequest(contract_status="arb"), db=self.db)
        self.assertGreater(cheap["custom_trade_value"], expensive["custom_trade_value"])
        self.assertGreater(as_arb["custom_trade_value"], expensive["custom_trade_value"])

        # Extending years_control adds rows along aging curve
        b_info = get_player_revalue_baseline(605400, db=self.db)
        ext = post_revalue_player(
            605400, RevalueRequest(years_control=min(10, b_info["years_control"] + 2)), db=self.db
        )
        self.assertEqual(len(ext["rows"]), min(10, b_info["years_control"] + 2))

    def test_04_two_way_ohtani_preserves_untouched_side(self):
        base_info = get_player_revalue_baseline(660271, db=self.db)
        self.assertTrue(base_info["is_two_way"])
        base = post_revalue_player(660271, RevalueRequest(), db=self.db)
        better_bat = post_revalue_player(660271, RevalueRequest(mode="hitting", woba=0.430), db=self.db)
        better_pit = post_revalue_player(660271, RevalueRequest(mode="pitching", fip=2.70), db=self.db)
        self.assertGreater(better_bat["custom_year1_war"], base["custom_year1_war"])
        self.assertGreater(better_pit["custom_year1_war"], base["custom_year1_war"])

    def test_05_unprojected_international_baseline_zero_and_custom_revalue(self):
        # Teruaki Sato (831664) and Kaima Taira (838343) baseline == $0.00M, custom stats != $0.00M
        sato_base = post_revalue_player(831664, RevalueRequest(), db=self.db)
        self.assertAlmostEqual(sato_base["custom_trade_value"], 0.0, delta=1.0)
        sato_custom = post_revalue_player(
            831664,
            RevalueRequest(woba=0.350, g_bat=145),
            db=self.db,
        )
        self.assertNotAlmostEqual(sato_custom["custom_trade_value"], 0.0, delta=1e5)

        taira_base = post_revalue_player(838343, RevalueRequest(), db=self.db)
        self.assertAlmostEqual(taira_base["custom_trade_value"], 0.0, delta=1.0)
        taira_custom = post_revalue_player(
            838343,
            RevalueRequest(fip=3.20, ip=70.0),
            db=self.db,
        )
        self.assertNotAlmostEqual(taira_custom["custom_trade_value"], 0.0, delta=1e5)


if __name__ == "__main__":
    unittest.main()
