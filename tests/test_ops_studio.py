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
        from datetime import datetime
        cur_yr = datetime.now().year
        existing = pd.DataFrame({"Season": [cur_yr] * 500, "PA": [100.0] * 500})
        incoming = pd.DataFrame({"Season": [cur_yr] * 520, "PA": [105.0] * 520})

        ok, _ = _validate_season_merge("batting", cur_yr, existing, incoming, force_overwrite=False)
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


    def test_06_blue_green_sqlite_hotswap(self):
        import sqlite3
        import tempfile
        from sqlalchemy import text as sa_text

        backend_dir = PROJECT_ROOT / "web-app" / "backend"
        if str(backend_dir) not in sys.path:
            sys.path.insert(0, str(backend_dir))
        import app.database as db_mod

        orig_dir = db_mod.BACKEND_DIR
        orig_ptr = db_mod.ACTIVE_DB_POINTER
        orig_engine = db_mod.engine
        orig_name = db_mod._active_db_name

        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            legacy_db = tdir / "longball_20261207_010000.db"
            db1 = tdir / "baseballvalues_20261208_010000.db"
            db2 = tdir / "baseballvalues_20261208_020000.db"
            for db_file, marker in ((legacy_db, "v0"), (db1, "v1"), (db2, "v2")):
                c = sqlite3.connect(str(db_file))
                c.execute("CREATE TABLE meta (ver TEXT)")
                c.execute("INSERT INTO meta VALUES (?)", (marker,))
                c.commit()
                c.close()

            try:
                db_mod.BACKEND_DIR = tdir
                db_mod.ACTIVE_DB_POINTER = tdir / "active_db.txt"

                db_mod.ACTIVE_DB_POINTER.write_text(db1.name, encoding="utf-8")
                self.assertTrue(db_mod.check_and_reload_sqlite(force=True))
                with db_mod.SessionLocal() as s:
                    self.assertEqual(s.execute(sa_text("SELECT ver FROM meta")).scalar(), "v1")

                db_mod.ACTIVE_DB_POINTER.write_text(db2.name, encoding="utf-8")
                self.assertTrue(db_mod.check_and_reload_sqlite(force=True))
                with db_mod.SessionLocal() as s:
                    self.assertEqual(s.execute(sa_text("SELECT ver FROM meta")).scalar(), "v2")
                # Legacy longball_20*.db should be auto-pruned when > 2 snapshots exist
                self.assertFalse(legacy_db.exists())
            finally:
                db_mod.engine.dispose()
                db_mod.BACKEND_DIR = orig_dir
                db_mod.ACTIVE_DB_POINTER = orig_ptr
                db_mod.engine = orig_engine
                db_mod._active_db_name = orig_name
                db_mod.SessionLocal.configure(bind=orig_engine)

    def test_07_admin_chunked_https_db_deploy(self):
        import asyncio
        import gzip
        import hashlib
        import os
        import sqlite3
        import tempfile
        from fastapi import HTTPException

        backend_dir = PROJECT_ROOT / "web-app" / "backend"
        if str(backend_dir) not in sys.path:
            sys.path.insert(0, str(backend_dir))
        import app.database as db_mod
        import app.routes.admin as admin_mod

        class _FakeStreamRequest:
            def __init__(self, payload: bytes):
                self._payload = payload

            async def stream(self):
                yield self._payload

        orig_env = os.environ.get("DB_DEPLOY_TOKEN")
        orig_dir = db_mod.BACKEND_DIR
        orig_ptr = db_mod.ACTIVE_DB_POINTER
        orig_engine = db_mod.engine
        orig_name = db_mod._active_db_name
        orig_admin_dir = admin_mod.BACKEND_DIR
        orig_admin_ptr = admin_mod.ACTIVE_DB_POINTER
        orig_upload_dir = admin_mod._UPLOAD_DIR

        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            src_db = tdir / "src.db"
            conn = sqlite3.connect(str(src_db))
            conn.execute("CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT)")
            conn.executemany("INSERT INTO players VALUES (?, ?)", [(i, f"P{i}") for i in range(15)])
            conn.commit()
            conn.close()

            raw_bytes = src_db.read_bytes()
            sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
            gz_bytes = gzip.compress(raw_bytes)
            mid = len(gz_bytes) // 2

            async def _run():
                # 1. Fail-closed when DB_DEPLOY_TOKEN is unset -> 503
                os.environ.pop("DB_DEPLOY_TOKEN", None)
                with self.assertRaises(HTTPException) as ctx:
                    await admin_mod.require_deploy_token("anything")
                self.assertEqual(ctx.exception.status_code, 503)

                # 2. Wrong token -> 401
                os.environ["DB_DEPLOY_TOKEN"] = "super-secret-test-token"
                with self.assertRaises(HTTPException) as ctx:
                    await admin_mod.require_deploy_token("wrong")
                self.assertEqual(ctx.exception.status_code, 401)
                tok = await admin_mod.require_deploy_token("super-secret-test-token")

                # 3. Bad SHA-256 rejected -> 400
                uid_bad = (await admin_mod.init_db_upload(tok))["upload_id"]
                await admin_mod.upload_db_chunk(_FakeStreamRequest(gz_bytes), uid_bad, 0, tok)
                with self.assertRaises(HTTPException) as ctx:
                    await admin_mod.commit_db_upload(uid_bad, 10, "0" * 64, tok)
                self.assertEqual(ctx.exception.status_code, 400)

                # 4. Full chunked upload + commit + hot-swap
                uid = (await admin_mod.init_db_upload(tok))["upload_id"]
                r1 = await admin_mod.upload_db_chunk(_FakeStreamRequest(gz_bytes[:mid]), uid, 0, tok)
                r2 = await admin_mod.upload_db_chunk(_FakeStreamRequest(gz_bytes[mid:]), uid, 1, tok)
                self.assertEqual(r1["bytes_received"], mid)
                self.assertEqual(r2["total_bytes"], len(gz_bytes))

                body = await admin_mod.commit_db_upload(uid, 10, sha256_hex, tok)
                self.assertEqual(body["status"], "deployed")
                self.assertEqual(body["players_count"], 15)
                self.assertTrue(body["hot_swapped"])
                self.assertEqual((tdir / "active_db.txt").read_text(encoding="utf-8").strip(), body["active_db"])

                # 5. Status reflects deployed snapshot
                st = await admin_mod.get_db_status(tok)
                self.assertEqual(st["active_db"], body["active_db"])
                self.assertEqual(st["players_count"], 15)

            try:
                db_mod.BACKEND_DIR = tdir
                db_mod.ACTIVE_DB_POINTER = tdir / "active_db.txt"
                admin_mod.BACKEND_DIR = tdir
                admin_mod.ACTIVE_DB_POINTER = tdir / "active_db.txt"
                admin_mod._UPLOAD_DIR = tdir / "_db_uploads"
                asyncio.run(_run())
            finally:
                db_mod.engine.dispose()
                db_mod.BACKEND_DIR = orig_dir
                db_mod.ACTIVE_DB_POINTER = orig_ptr
                db_mod.engine = orig_engine
                db_mod._active_db_name = orig_name
                db_mod.SessionLocal.configure(bind=orig_engine)
                admin_mod.BACKEND_DIR = orig_admin_dir
                admin_mod.ACTIVE_DB_POINTER = orig_admin_ptr
                admin_mod._UPLOAD_DIR = orig_upload_dir
                if orig_env is None:
                    os.environ.pop("DB_DEPLOY_TOKEN", None)
                else:
                    os.environ["DB_DEPLOY_TOKEN"] = orig_env


if __name__ == "__main__":
    unittest.main(verbosity=2)
