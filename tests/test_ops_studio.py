"""
Automated Tests for BaseballValues Data Ops Studio & Merge Guardrails
=====================================================================
"""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path

import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from scrapers.daily.merge import _validate_season_merge
from ops_studio.backend.app import (
    api_health_matrix,
    api_overview,
    api_tasks,
    api_xray_player,
    serve_spa,
)


class TestOpsStudioAndGuardrails(unittest.TestCase):
    def test_01_merge_shrinkage_guardrail_blocks_partial_scrape(self):
        existing = pd.DataFrame({"Season": [2025] * 870, "IP": [50.0] * 870})
        partial = pd.DataFrame({"Season": [2025] * 407, "IP": [50.0] * 407})

        ok, msg = _validate_season_merge("pitching", 2025, existing, partial, force_overwrite=False)
        self.assertFalse(ok)
        self.assertIn("Shrinkage guardrail blocked", msg)

        ok_forced, _ = _validate_season_merge("pitching", 2025, existing, partial, force_overwrite=True)
        self.assertTrue(ok_forced)

    def test_02_merge_guardrail_allows_normal_growth(self):
        existing = pd.DataFrame({"Season": [2026] * 500, "PA": [100.0] * 500})
        incoming = pd.DataFrame({"Season": [2026] * 520, "PA": [105.0] * 520})

        ok, _ = _validate_season_merge("batting", 2026, existing, incoming, force_overwrite=False)
        self.assertTrue(ok)

    def test_03_studio_api_endpoints_and_spa(self):
        async def _verify():
            spa = await serve_spa("")
            self.assertTrue(Path(spa.path).exists())

            tasks = await api_tasks()
            self.assertEqual(len(tasks["stages"]), 6)
            self.assertGreaterEqual(len(tasks["tasks"]), 20)
            self.assertGreaterEqual(len(tasks["presets"]), 4)

            ov = await api_overview()
            self.assertIn("db_counts", ov)
            self.assertGreater(ov["db_counts"]["players"], 0)

            mat = await api_health_matrix(start_year=2022)
            pit = next(d for d in mat["datasets"] if d["key"] == "mlb_pitching")
            self.assertEqual(pit["cells"]["2025"]["rows"], 873)
            self.assertEqual(pit["cells"]["2025"]["status"], "healthy")

            xray = await api_xray_player(676979)
            self.assertEqual(xray["identity"]["name"], "Garrett Crochet")
            pit_seasons = {int(r["Season"]) for r in xray["historic"]["pitching"]}
            self.assertIn(2025, pit_seasons)
            self.assertEqual(xray["gap_warnings"], [])

        asyncio.run(_verify())


    def test_04_mlb_calendar_context(self):
        from datetime import datetime
        from ops_studio.services.health import get_mlb_calendar_context

        dec = get_mlb_calendar_context(datetime(2026, 12, 8))
        self.assertEqual(dec["phase"], "offseason")
        self.assertEqual(dec["target_season"], 2027)
        self.assertEqual(dec["default_cutoff_year"], 2026)

        feb = get_mlb_calendar_context(datetime(2027, 2, 15))
        self.assertEqual(feb["phase"], "offseason")
        self.assertEqual(feb["target_season"], 2027)
        self.assertEqual(feb["default_cutoff_year"], 2026)

        jul = get_mlb_calendar_context(datetime(2027, 7, 10))
        self.assertEqual(jul["phase"], "in_season")
        self.assertEqual(jul["target_season"], 2027)
        self.assertEqual(jul["default_cutoff_year"], 2027)


    def test_05_all_registry_inline_commands_compile(self):
        from ops_studio.engine.registry import TASKS, build_task_command

        for t in TASKS:
            argv, _, _ = build_task_command(t.id, {"cutoff_year": 2026, "hist_start_year": 2014, "hist_end_year": 2025})
            if len(argv) >= 3 and argv[1] == "-c":
                compile(argv[2], f"<task:{t.id}>", "exec")


if __name__ == "__main__":
    unittest.main(verbosity=2)
