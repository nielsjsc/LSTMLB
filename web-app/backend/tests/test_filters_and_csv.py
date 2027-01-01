import asyncio
import csv
import io
import sys
import unittest
from pathlib import Path

from fastapi import HTTPException

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import SessionLocal  # noqa: E402
from app.routes.players import get_player_details  # noqa: E402
from app.routes.projections import get_projections  # noqa: E402
from app.routes.prospects import get_prospects  # noqa: E402
from app.routes.trades import get_past_trades, get_trade_value_rankings  # noqa: E402
from app.utils.filter_export import parse_filter_rules, sanitize_csv_cell  # noqa: E402


async def _read_streaming_body(resp) -> bytes:
    chunks = []
    async for chunk in resp.body_iterator:
        chunks.append(chunk if isinstance(chunk, bytes) else chunk.encode("utf-8"))
    return b"".join(chunks)


class TestFiltersAndCsvExport(unittest.TestCase):
    def setUp(self):
        self.db = SessionLocal()

    def tearDown(self):
        self.db.close()

    def test_parse_rules_allowlist_and_unit_scaling(self):
        allowlist = {
            "hr": {"unit": "raw"},
            "k_pct": {"unit": "pct"},
            "tv": {"unit": "millions"},
        }
        parsed = parse_filter_rules("hr:gt:25,k_pct:lt:18,tv:gte:20", allowlist)
        self.assertEqual(parsed[0], ("hr", "gt", 25.0))
        self.assertAlmostEqual(parsed[1][2], 0.18, places=6)
        self.assertEqual(parsed[2], ("tv", "gte", 20_000_000.0))

        # Explicit decimal for pct also works
        parsed_dec = parse_filter_rules("k_pct:lt:0.18", allowlist)
        self.assertAlmostEqual(parsed_dec[0][2], 0.18, places=6)

        # Disallowed field rejected
        with self.assertRaises(ValueError):
            parse_filter_rules("sql_injection:gt:1", allowlist)

        # Disallowed operator rejected
        with self.assertRaises(ValueError):
            parse_filter_rules("hr:like:25", allowlist)

    def test_sanitize_csv_cell(self):
        self.assertEqual(sanitize_csv_cell("=SUM(A1:A2)"), "'=SUM(A1:A2)")
        self.assertEqual(sanitize_csv_cell("+cmd"), "'+cmd")
        self.assertEqual(sanitize_csv_cell("@evil"), "'@evil")
        # Negative numeric values must NOT be corrupted
        self.assertEqual(sanitize_csv_cell(-1.5), -1.5)
        self.assertEqual(sanitize_csv_cell("-1.5"), "-1.5")

    def test_projections_rules_and_csv_export(self):
        # Invalid field raises 400
        with self.assertRaises(HTTPException) as ctx:
            get_projections(
                year=2027,
                player_type="hitter",
                rules="bad_field:gt:10",
                page=1,
                page_size=50,
                db=self.db,
            )
        self.assertEqual(ctx.exception.status_code, 400)

        # HR > 25 + K% < 18 combo works and enforces both rules
        data = get_projections(
            year=2027,
            player_type="hitter",
            rules="hr:gt:25,k_pct:lt:18",
            page=1,
            page_size=50,
            db=self.db,
        )
        self.assertGreater(data["total_count"], 0)
        for p in data["players"]:
            self.assertGreater(p["hitting"]["hr"], 25)
            self.assertLess(p["hitting"]["k_pct_bat"], 0.18)

        # Full-list CSV export returns ALL matching rows (> page_size=50) matching JSON total_count
        json_hit = get_projections(year=2027, player_type="hitter", page=1, page_size=50, db=self.db)
        csv_resp = get_projections(year=2027, player_type="hitter", format="csv", page=1, page_size=50, db=self.db)
        body = asyncio.run(_read_streaming_body(csv_resp))
        self.assertTrue(body.startswith(b"\xef\xbb\xbf"))
        rows = list(csv.reader(io.StringIO(body.decode("utf-8-sig"))))
        self.assertGreater(len(rows) - 1, 50)
        self.assertEqual(len(rows) - 1, json_hit["total_count"])
        self.assertIn("Def", rows[0])
        self.assertIn("Prod ($M)", rows[0])
        self.assertNotIn("Fld", rows[0])

        # Default unfiltered Pitchers CSV matches JSON total_count (> 50)
        json_pit = get_projections(year=2027, player_type="pitcher", page=1, page_size=50, db=self.db)
        csv_pit = get_projections(year=2027, player_type="pitcher", format="csv", page=1, page_size=50, db=self.db)
        pit_rows = list(csv.reader(io.StringIO(asyncio.run(_read_streaming_body(csv_pit)).decode("utf-8-sig"))))
        self.assertGreater(len(pit_rows) - 1, 50)
        self.assertEqual(len(pit_rows) - 1, json_pit["total_count"])

        # Position-filtered Hitters (C, OF) CSV matches JSON total_count
        for pos in ("C", "OF"):
            j_pos = get_projections(year=2027, player_type="hitter", position=pos, page=1, page_size=50, db=self.db)
            c_pos = get_projections(year=2027, player_type="hitter", position=pos, format="csv", page=1, page_size=50, db=self.db)
            r_pos = list(csv.reader(io.StringIO(asyncio.run(_read_streaming_body(c_pos)).decode("utf-8-sig"))))
            self.assertGreater(len(r_pos) - 1, 50)
            self.assertEqual(len(r_pos) - 1, j_pos["total_count"])

        # "All" / "" / "undefined" sentinels never zero out CSV rows
        csv_all = get_projections(
            year=2027,
            player_type="hitter",
            team="All",
            position="all",
            status="All",
            surplus="undefined",
            format="csv",
            page=1,
            page_size=50,
            db=self.db,
        )
        all_rows = list(csv.reader(io.StringIO(asyncio.run(_read_streaming_body(csv_all)).decode("utf-8-sig"))))
        self.assertEqual(len(all_rows) - 1, json_hit["total_count"])

    def test_trade_values_rules_and_csv_export(self):
        with self.assertRaises(HTTPException) as ctx:
            get_trade_value_rankings(
                db=self.db,
                level="all",
                rules="not_allowed:gt:5",
                format="json",
                page=1,
                page_size=50,
                sort_by="trade_value",
                sort_direction="desc",
            )
        self.assertEqual(ctx.exception.status_code, 400)

        data = get_trade_value_rankings(
            db=self.db,
            level="all",
            min_g=100,
            rules="tv:gte:20,p90:gte:40",
            format="json",
            page=1,
            page_size=50,
            sort_by="trade_value",
            sort_direction="desc",
        )
        self.assertGreater(data["total_count"], 0)
        for p in data["players"]:
            self.assertFalse(p["is_prospect"])
            self.assertGreaterEqual(p["trade_value"], 20_000_000)
            self.assertGreaterEqual(p["trade_value_p90"], 40_000_000)
            self.assertGreaterEqual(p["g_bat_y1"], 100)

        # Full-list CSV export (> page_size=50) matches JSON total_count
        json_tv = get_trade_value_rankings(
            db=self.db,
            level="all",
            format="json",
            page=1,
            page_size=50,
            sort_by="trade_value",
            sort_direction="desc",
        )
        csv_resp = get_trade_value_rankings(
            db=self.db,
            level="all",
            format="csv",
            page=1,
            page_size=50,
            sort_by="trade_value",
            sort_direction="desc",
        )
        body = asyncio.run(_read_streaming_body(csv_resp))
        self.assertTrue(body.startswith(b"\xef\xbb\xbf"))
        rows = list(csv.reader(io.StringIO(body.decode("utf-8-sig"))))
        self.assertGreater(len(rows) - 1, 100)
        self.assertEqual(len(rows) - 1, json_tv["total_count"])
        self.assertIn("Trade Value ($M)", rows[0])
        self.assertIn("Prod ($M)", rows[0])

    def test_prospects_and_past_trades_csv_export(self):
        p_json = get_prospects(
            player_type="all",
            year=2026,
            page=1,
            page_size=25,
            sort_by=None,
            sort_direction="asc",
            slim=False,
            view="grades",
            min_pa=None,
            min_ip=None,
            min_g=None,
            include_graduated=False,
            format="json",
            db=self.db,
        )
        p_csv = get_prospects(
            player_type="all",
            year=2026,
            page=1,
            page_size=25,
            sort_by=None,
            sort_direction="asc",
            slim=False,
            view="grades",
            min_pa=None,
            min_ip=None,
            min_g=None,
            include_graduated=False,
            format="csv",
            db=self.db,
        )
        p_body = asyncio.run(_read_streaming_body(p_csv))
        self.assertTrue(p_body.startswith(b"\xef\xbb\xbf"))
        p_rows = list(csv.reader(io.StringIO(p_body.decode("utf-8-sig"))))
        self.assertGreater(len(p_rows) - 1, 100)
        self.assertEqual(len(p_rows) - 1, p_json["count"])

        t_json = get_past_trades(
            page=1,
            page_size=25,
            sort_by="date",
            sort_dir="desc",
            format="json",
            db=self.db,
        )
        t_csv = get_past_trades(
            page=1,
            page_size=25,
            sort_by="date",
            sort_dir="desc",
            format="csv",
            db=self.db,
        )
        t_body = asyncio.run(_read_streaming_body(t_csv))
        self.assertTrue(t_body.startswith(b"\xef\xbb\xbf"))
        t_rows = list(csv.reader(io.StringIO(t_body.decode("utf-8-sig"))))
        self.assertGreater(len(t_rows) - 1, 50)
        self.assertEqual(len(t_rows) - 1, t_json["total"])

    def test_player_detail_percentiles_hitters_pitchers_and_prospects(self):
        # Star hitter (Bobby Witt Jr. 677951)
        witt = get_player_details(677951, db=self.db)
        wp = witt.get("percentiles") or {}
        self.assertGreaterEqual(wp.get("trade_value_pct", 0), 95)
        self.assertGreaterEqual(wp.get("war_y1_pct", 0), 95)
        self.assertGreaterEqual(wp.get("offense_pct", 0), 85)
        self.assertIn("defense_pct", wp)

        # Underwater vet (Ty France 664034): qualified position-relative 1B fielding + signed non-projected salaries
        france = get_player_details(664034, db=self.db)
        fp = france.get("percentiles") or {}
        self.assertLessEqual(fp.get("trade_value_pct", 100), 15)
        self.assertEqual(fp.get("pool_label"), "Qual. MLB")
        self.assertIn("offense_pct", fp)
        self.assertEqual(fp.get("defense_pos"), "1B")
        self.assertGreaterEqual(fp.get("defense_pct", 0), 65)
        self.assertGreater(fp.get("defense_raw", -99), 0)
        fr_2027 = next(p for p in france["projections"] if p["year"] == 2027)
        self.assertFalse(fr_2027["value"]["salary_is_projected"])
        self.assertAlmostEqual(fr_2027["value"]["raw_salary_cost"], 5_000_000, delta=1000)

        # Star pitcher (Paul Skenes 694973): qualified SP pool + unsettled Arb-1 salary_is_projected=True
        skenes = get_player_details(694973, db=self.db)
        sp = skenes.get("percentiles") or {}
        self.assertEqual(sp.get("pool_label"), "Qual. SP")
        self.assertGreaterEqual(sp.get("trade_value_pct", 0), 90)
        self.assertGreaterEqual(sp.get("run_prevention_pct", 0), 80)
        self.assertGreaterEqual(sp.get("strikeout_pct", 0), 80)
        self.assertIn("command_pct", sp)
        sk_2027 = next(p for p in skenes["projections"] if p["year"] == 2027)
        self.assertTrue(sk_2027["value"]["salary_is_projected"])

        # Pure MiLB prospect (Jesús Made 815908)
        made = get_player_details(815908, db=self.db)
        mp = made.get("percentiles") or {}
        self.assertGreaterEqual(mp.get("trade_value_pct", 0), 90)

        # wRC+ anchored split-rank: 100 -> 50, >100 -> >50, <100 -> <50
        from app.routes.players import _get_percentile_distributions, _pct_rank_anchored

        wrc_pool = _get_percentile_distributions(self.db)["wrc_plus"]
        self.assertEqual(_pct_rank_anchored(wrc_pool, 100.0, anchor=100.0), 50)
        self.assertGreater(_pct_rank_anchored(wrc_pool, 104.0, anchor=100.0), 50)
        self.assertLess(_pct_rank_anchored(wrc_pool, 95.0, anchor=100.0), 50)
        self.assertGreater(fp.get("offense_pct", 0), 50)  # Ty France (104 wRC+)

        # True two-way player (Shohei Ohtani 660271): combined Total WAR + wRC+ + FIP
        ohtani = get_player_details(660271, db=self.db)
        op = ohtani.get("percentiles") or {}
        oh_2027 = next(p for p in ohtani["projections"] if p["year"] == 2027)
        expected_total_war = round(
            float(oh_2027["hitting"]["war_bat"]) + float(oh_2027["pitching"]["war_pit"]), 1
        )
        self.assertTrue(op.get("is_two_way"))
        self.assertEqual(op.get("pool_label"), "Qual. MLB")
        self.assertAlmostEqual(op.get("war_val"), expected_total_war, places=1)
        self.assertGreater(op.get("war_val", 0), 5.0)
        self.assertGreaterEqual(op.get("war_pct", 0), 95)
        self.assertIsNotNone(op.get("offense_val"))
        self.assertGreaterEqual(op.get("offense_pct", 0), 90)
        self.assertIsNotNone(op.get("fip_val"))
        self.assertGreaterEqual(op.get("fip_pct", 0), 60)

    def test_headshot_route_serves_webp_and_404(self):
        from fastapi import HTTPException
        from app.main import get_player_headshot

        res = get_player_headshot(664034)
        self.assertEqual(res.media_type, "image/webp")
        self.assertIn("max-age=300", res.headers.get("cache-control", ""))
        self.assertIn("must-revalidate", res.headers.get("cache-control", ""))

        with self.assertRaises(HTTPException) as ctx:
            get_player_headshot(999999999)
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
