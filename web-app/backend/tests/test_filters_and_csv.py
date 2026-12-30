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

        # Full-list CSV export returns ALL matching rows (> page_size=50) with UTF-8 BOM
        csv_resp = get_projections(
            year=2027,
            player_type="hitter",
            format="csv",
            page=1,
            page_size=50,
            db=self.db,
        )
        body = asyncio.run(_read_streaming_body(csv_resp))
        self.assertTrue(body.startswith(b"\xef\xbb\xbf"))
        rows = list(csv.reader(io.StringIO(body.decode("utf-8-sig"))))
        self.assertGreater(len(rows), 100)
        self.assertIn("Def", rows[0])
        self.assertIn("Prod ($M)", rows[0])
        self.assertNotIn("Fld", rows[0])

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

        # Full-list CSV export (> page_size=50)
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
        self.assertGreater(len(rows), 100)
        self.assertIn("Trade Value ($M)", rows[0])
        self.assertIn("Prod ($M)", rows[0])

    def test_prospects_and_past_trades_csv_export(self):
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
        self.assertGreater(len(p_rows), 100)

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
        self.assertGreater(len(t_rows), 50)


if __name__ == "__main__":
    unittest.main()
