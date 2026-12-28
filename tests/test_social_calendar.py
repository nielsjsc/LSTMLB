"""Unit tests for Social & Trade Calendar, featured_trade_overrides, 1200x675 card PNG, and Buffer GraphQL/TUS client."""

from __future__ import annotations

import io
import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from ops_studio.services.social_calendar import (
    DEFAULT_DB_PATH,
    ensure_social_tables,
    get_featured_calendar,
    get_trade_card_png,
    pin_featured_trade,
    schedule_batch_to_buffer,
    schedule_day_to_buffer,
    unpin_featured_trade,
)
from ops_studio.social.auto_refill import run_auto_refill
from ops_studio.social.buffer_client import (
    BUFFER_GRAPHQL_URL,
    BUFFER_UPLOADS_URL,
    BufferAPIError,
    BufferClient,
)
from ops_studio.social.copy_generator import generate_social_copy


def _make_mock_buffer_http(
    *,
    x_queued: int = 2,
    bsky_queued: int = 2,
    threads_queued: int = 2,
    existing_dates: list[str] | None = None,
    upload_status: int = 200,
    calls: list[dict] | None = None,
):
    existing_dates = existing_dates or []
    calls = calls if calls is not None else []
    post_counter = {"n": 0}

    def _http(url: str, method: str, headers: dict, body: bytes, timeout: int):
        calls.append({"url": url, "method": method, "headers": dict(headers), "len": len(body)})
        if url == BUFFER_UPLOADS_URL:
            if upload_status != 200:
                return upload_status, b'{"error":"forbidden"}'
            return 200, json.dumps({"id": "asset_test_123"}).encode("utf-8")

        assert url == BUFFER_GRAPHQL_URL
        req = json.loads(body.decode("utf-8"))
        q = req.get("query", "")
        if "organizations" in q:
            return 200, json.dumps({
                "data": {"account": {"organizations": [{"id": "org_1", "name": "BaseballValues"}]}}
            }).encode("utf-8")
        if "GetChannels" in q:
            return 200, json.dumps({
                "data": {
                    "channels": [
                        {"id": "ch_x", "name": "bbvalues", "displayName": "@bbvalues", "service": "twitter", "isQueuePaused": False},
                        {"id": "ch_bsky", "name": "bbvalues.bsky.social", "displayName": "@bbvalues", "service": "bluesky", "isQueuePaused": False},
                        {"id": "ch_th", "name": "bbvalues", "displayName": "@bbvalues", "service": "threads", "isQueuePaused": False},
                    ]
                }
            }).encode("utf-8")
        if "GetQueue" in q:
            edges = []
            for i in range(x_queued):
                due = f"{existing_dates[i]}T17:00:00Z" if i < len(existing_dates) else f"2099-01-{i+1:02d}T17:00:00Z"
                edges.append({"node": {"id": f"px_{i}", "text": "x", "dueAt": due, "channelId": "ch_x", "status": "scheduled"}})
            for i in range(bsky_queued):
                due = f"{existing_dates[i]}T17:00:00Z" if i < len(existing_dates) else f"2099-01-{i+1:02d}T17:00:00Z"
                edges.append({"node": {"id": f"pb_{i}", "text": "b", "dueAt": due, "channelId": "ch_bsky", "status": "scheduled"}})
            for i in range(threads_queued):
                due = f"{existing_dates[i]}T17:00:00Z" if i < len(existing_dates) else f"2099-01-{i+1:02d}T17:00:00Z"
                edges.append({"node": {"id": f"pt_{i}", "text": "t", "dueAt": due, "channelId": "ch_th", "status": "scheduled"}})
            return 200, json.dumps({"data": {"posts": {"edges": edges}}}).encode("utf-8")
        if "CreatePost" in q:
            post_counter["n"] += 1
            inp = req["variables"]["input"]
            return 200, json.dumps({
                "data": {
                    "createPost": {
                        "post": {
                            "id": f"buf_post_{post_counter['n']}",
                            "status": "draft" if inp.get("saveToDraft") else "scheduled",
                            "dueAt": inp.get("dueAt"),
                        }
                    }
                }
            }).encode("utf-8")
        return 400, b'{"errors":[{"message":"unknown query"}]}'

    return _http


class TestSocialCalendarAndBuffer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmpdir = tempfile.TemporaryDirectory()
        cls.tmp_db = Path(cls._tmpdir.name) / "test_bv.db"
        shutil.copy2(DEFAULT_DB_PATH, cls.tmp_db)
        ensure_social_tables(cls.tmp_db)

    @classmethod
    def tearDownClass(cls):
        cls._tmpdir.cleanup()

    def test_01_override_pin_unpin_and_persistence(self):
        # Pick a valid trade_id from past_trades
        conn = sqlite3.connect(str(self.tmp_db))
        tid = int(conn.execute("SELECT trade_id FROM past_trades LIMIT 1").fetchone()[0])
        conn.close()

        pinned = pin_featured_trade("2027-07-04", tid, note="July 4 blockbuster", db_path=self.tmp_db)
        self.assertEqual(pinned["match_type"], "pinned")
        self.assertTrue(pinned["is_overridden"])
        self.assertEqual(pinned["trade_id"], tid)

        # Verify override survives clearing/reloading past_trades-adjacent tables
        conn = sqlite3.connect(str(self.tmp_db))
        row = conn.execute(
            "SELECT trade_id, note FROM featured_trade_overrides WHERE trade_date = ?",
            ("2027-07-04",),
        ).fetchone()
        conn.close()
        self.assertEqual(row, (tid, "July 4 blockbuster"))

        unpinned = unpin_featured_trade("2027-07-04", db_path=self.tmp_db)
        self.assertIn(unpinned["match_type"], ("on_this_day", "featured"))
        self.assertFalse(unpinned["is_overridden"])

    def test_02_copy_generator_limits_and_url_rules(self):
        banned_phrases = (
            "heist", "steal", "fleeced", "masterclass", "blockbuster",
            "aged like", "let's break it down", "unpack", "who won", "thoughts",
            "what do you think",
        )
        cal = get_featured_calendar(days=5, include_buffer=False, db_path=self.tmp_db)
        self.assertEqual(len(cal["days"]), 5)
        for day in cal["days"]:
            copy = generate_social_copy(day)
            x_t = copy["x_text"]
            b_t = copy["bsky_text"]
            th_t = copy["threads_text"]
            self.assertLessEqual(len(x_t), 280)
            self.assertNotIn("http://", x_t)
            self.assertNotIn("https://", x_t)
            self.assertNotIn("?", x_t)
            self.assertNotIn("#", x_t)
            self.assertNotIn(" other", x_t.lower(), f"Must never emit 'and X others': {x_t!r}")
            self.assertNotIn(" other", th_t.lower(), f"Must never emit 'and X others': {th_t!r}")
            self.assertTrue(
                "net surplus" in x_t or "Even trade" in x_t,
                f"X copy must use roster verdict format: {x_t!r}",
            )
            for bad in banned_phrases:
                self.assertNotIn(bad, x_t.lower())
                self.assertNotIn(bad, b_t.lower())
                self.assertNotIn(bad, th_t.lower())
            self.assertLessEqual(len(b_t), 300)
            self.assertIn(f"https://baseballvalues.com/trades/{day['trade_id']}", b_t)
            self.assertLessEqual(len(th_t), 500)
            self.assertNotIn("?", th_t)
            self.assertNotIn("#", th_t)
            self.assertIn(f"https://baseballvalues.com/trades/{day['trade_id']}", th_t)

        # Verify large 6-player side lists EVERY player in full on copy + card HTML (zero "+N" or "others")
        from ops_studio.social.card_renderer import build_trade_card_html
        big_trade = {
            "trade_id": 642337,
            "date": "2022-08-02",
            "winner": "WSH",
            "winner_name": "Washington Nationals",
            "surplus_diff": 82_400_000,
            "total_trade_war": 24.5,
            "match_type": "featured",
            "sides": [
                {
                    "team": "WSH",
                    "team_name": "Washington Nationals",
                    "total_surplus": 95_200_000,
                    "total_war": 15.2,
                    "n_players": 6,
                    "headline_players": [
                        {"name": "CJ Abrams"},
                        {"name": "MacKenzie Gore"},
                        {"name": "James Wood"},
                        {"name": "Robert Hassell III"},
                        {"name": "Jarlin Susana"},
                        {"name": "Luke Voit"},
                    ],
                },
                {
                    "team": "SD",
                    "team_name": "San Diego Padres",
                    "total_surplus": 12_800_000,
                    "total_war": 9.3,
                    "n_players": 2,
                    "headline_players": [
                        {"name": "Juan Soto"},
                        {"name": "Josh Bell"},
                    ],
                },
            ],
        }
        big_copy = generate_social_copy(big_trade)
        self.assertLessEqual(len(big_copy["x_text"]), 280)
        self.assertLessEqual(len(big_copy["threads_text"]), 500)
        for last in ("Abrams", "Gore", "Wood", "Hassell", "Susana", "Voit", "Soto", "Bell"):
            self.assertIn(last, big_copy["x_text"])
            self.assertIn(last, big_copy["threads_text"])
        self.assertNotIn("other", big_copy["x_text"].lower())
        big_html = build_trade_card_html(big_trade)
        for full_name in (
            "CJ Abrams", "MacKenzie Gore", "James Wood",
            "Robert Hassell III", "Jarlin Susana", "Luke Voit",
            "Juan Soto", "Josh Bell",
        ):
            self.assertIn(full_name, big_html)
        self.assertNotIn("+3", big_html)

    def test_03_card_renderer_exact_1200x675_png_and_3team_alvarado(self):
        from ops_studio.social.card_renderer import build_trade_card_html
        # Verify 3-team Jose Alvarado trade (459079: PHI / TB / LAD) renders all 3 teams cleanly
        png_3 = get_trade_card_png(459079, match_type="featured", date_str="2020-12-29", db_path=self.tmp_db)
        self.assertTrue(png_3.startswith(b"\x89PNG\r\n\x1a\n"))
        img_3 = Image.open(io.BytesIO(png_3))
        self.assertEqual(img_3.size, (1200, 675))
        # Verify all 3 clubs appear in the generated HTML (no sides[:2] truncation)
        conn = sqlite3.connect(str(self.tmp_db))
        r = conn.execute("SELECT sides_json, date, winner, winner_name, surplus_diff, total_trade_war FROM past_trades WHERE trade_id = 459079").fetchone()
        conn.close()
        sides = json.loads(r[0])
        html_doc = build_trade_card_html({
            "trade_id": 459079, "date": r[1], "winner": r[2], "winner_name": r[3],
            "surplus_diff": r[4], "total_trade_war": r[5], "sides": sides, "match_type": "featured",
        })
        self.assertIn("Philadelphia", html_doc)
        self.assertIn("Tampa Bay", html_doc)
        self.assertIn("Los Angeles", html_doc)
        self.assertIn("3-Team Trade", html_doc)

    def test_04_buffer_graphql_tus_upload_and_single_asset_reuse(self):
        calls: list[dict] = []
        client = BufferClient(api_key="test_key", http_fn=_make_mock_buffer_http(x_queued=2, bsky_queued=2, threads_queued=2, calls=calls))
        res = schedule_day_to_buffer(
            date_str="2027-08-15",
            channels=["twitter", "threads"],
            publish_time_pt="09:00",
            save_to_draft=False,
            db_path=self.tmp_db,
            client=client,
            png_renderer=lambda _t: b"\x89PNG\r\n\x1a\nFAKEPNG",
        )
        self.assertFalse(res["dry_run"])
        self.assertEqual(res["asset_id"], "asset_test_123")
        self.assertIn("x", res["posts"])
        self.assertIn("threads", res["posts"])
        # Verify single TUS upload reused across both channels (X, Threads)
        upload_calls = [c for c in calls if c["url"] == BUFFER_UPLOADS_URL]
        self.assertEqual(len(upload_calls), 1)
        self.assertEqual(upload_calls[0]["headers"]["Tus-Resumable"], "1.0.0")
        self.assertEqual(upload_calls[0]["headers"]["Content-Type"], "application/offset+octet-stream")

    def test_05_buffer_403_scope_error_and_duplicate_date_and_cap(self):
        # 403 upload scope error
        c403 = BufferClient(api_key="test_key", http_fn=_make_mock_buffer_http(upload_status=403))
        with self.assertRaises(BufferAPIError) as ctx403:
            c403.upload_image(b"PNG", "test.png", "org_1")
        self.assertEqual(ctx403.exception.status_code, 403)
        self.assertIn("assets:write", str(ctx403.exception))

        # Duplicate date protection
        c_dup = BufferClient(api_key="test_key", http_fn=_make_mock_buffer_http(x_queued=1, threads_queued=1, existing_dates=["2027-09-01"]))
        with self.assertRaises(BufferAPIError) as ctx_dup:
            schedule_day_to_buffer(
                date_str="2027-09-01",
                channels=["x", "threads"],
                db_path=self.tmp_db,
                client=c_dup,
                png_renderer=lambda _t: b"PNG",
            )
        self.assertIn("already has", str(ctx_dup.exception))

        # 10-post Free queue cap enforcement on single day
        c_full = BufferClient(api_key="test_key", http_fn=_make_mock_buffer_http(x_queued=10, threads_queued=3))
        with self.assertRaises(BufferAPIError) as ctx_full:
            schedule_day_to_buffer(
                date_str="2027-09-02",
                channels=["x", "threads"],
                db_path=self.tmp_db,
                client=c_full,
                png_renderer=lambda _t: b"PNG",
            )
        self.assertIn("10/10", str(ctx_full.exception))

        # Batch scheduling auto-caps to remaining Free tier slots (10 - 8 = 2)
        c_cap = BufferClient(api_key="test_key", http_fn=_make_mock_buffer_http(x_queued=8, threads_queued=5))
        batch_res = schedule_batch_to_buffer(
            count=7,
            channels=["x", "threads"],
            db_path=self.tmp_db,
            client=c_cap,
            png_renderer=lambda _t: b"PNG",
        )
        self.assertEqual(batch_res["capped_to"], 2)
        self.assertEqual(batch_res["scheduled_count"], 2)

    def test_06_auto_refill_dry_run_and_live_cap_and_pins(self):
        # 1. Dry-run mode previews 7 days without contacting Buffer
        dry = run_auto_refill(
            horizon_days=7,
            publish_time_pt="23:55",
            channels=["twitter", "threads"],
            dry_run=True,
            db_path=self.tmp_db,
            client=BufferClient(api_key=""),
            png_renderer=lambda _t: b"PNG",
        )
        self.assertTrue(dry["dry_run"])
        self.assertEqual(dry["errors"], 0)
        self.assertEqual(len(dry["rows"]), 7)
        self.assertTrue(all(r["status"] == "Dry-Run" for r in dry["rows"]))

        # 2. Pin day 1 to Greinke (421037), mark day 0 as already queued, and enforce 10-post cap (8/10 -> 2 slots)
        day0 = dry["rows"][0]["date"]
        day1 = dry["rows"][1]["date"]
        pin_featured_trade(day1, 421037, note="Pinned test", db_path=self.tmp_db)
        try:
            c_live = BufferClient(
                api_key="test_key",
                http_fn=_make_mock_buffer_http(x_queued=8, bsky_queued=8, threads_queued=8, existing_dates=[day0]),
            )
            live = run_auto_refill(
                horizon_days=5,
                publish_time_pt="23:55",
                channels=["twitter", "threads"],
                dry_run=False,
                db_path=self.tmp_db,
                client=c_live,
                png_renderer=lambda _t: b"PNG",
            )
            self.assertEqual(live["errors"], 0)
            self.assertEqual(live["rows"][0]["status"], "Already Queued")
            self.assertEqual(live["rows"][1]["trade_id"], 421037)
            self.assertEqual(live["rows"][1]["status"], "Scheduled")
            self.assertEqual(live["rows"][2]["status"], "Scheduled")
            self.assertEqual(live["rows"][3]["status"], "Skipped - Cap Reached")
            self.assertEqual(live["rows"][4]["status"], "Skipped - Cap Reached")
        finally:
            unpin_featured_trade(day1, db_path=self.tmp_db)

    def test_07_year_boundary_drafts_and_dry_run_isolation(self):
        from ops_studio.services.social_calendar import save_social_draft

        # Clear queue in temp DB so we test cleanly from Dec 26 -> Jan 5
        conn = sqlite3.connect(str(self.tmp_db))
        conn.execute("DELETE FROM social_post_queue")
        conn.commit()
        conn.close()

        # 1. Dry-run must NOT insert draft rows into social_post_queue
        dry_batch = schedule_batch_to_buffer(
            count=7,
            channels=["x", "threads"],
            publish_time_pt="09:00",
            dry_run=True,
            db_path=self.tmp_db,
            client=BufferClient(api_key=""),
            png_renderer=lambda _t: b"PNG",
        )
        conn = sqlite3.connect(str(self.tmp_db))
        cnt_after_dry = conn.execute("SELECT COUNT(*) FROM social_post_queue").fetchone()[0]
        conn.close()
        self.assertEqual(cnt_after_dry, 0, "Dry-run must not pollute social_post_queue")

        # 2. Local edited drafts on upcoming Dec/Jan dates MUST still be scheduled (not skipped!)
        cal = get_featured_calendar(days=30, include_buffer=False, db_path=self.tmp_db)
        self.assertEqual(
            sum(1 for d in cal["days"] if d.get("has_unquantified_cash") and not d.get("is_overridden")),
            0,
            "Auto-rotation must exclude all unquantified-cash trades",
        )
        future_days = [d for d in cal["days"] if d["calendar_date"] > cal["days"][0]["calendar_date"]][:7]
        for d in future_days[:3]:
            save_social_draft(d["calendar_date"], d["trade_id"], d["x_text"], "", d["threads_text"], db_path=self.tmp_db)

        c_ok = BufferClient(api_key="test_key", http_fn=_make_mock_buffer_http(x_queued=0, threads_queued=0))
        res = schedule_batch_to_buffer(
            count=7,
            channels=["x", "threads"],
            publish_time_pt="09:00",
            dry_run=False,
            db_path=self.tmp_db,
            client=c_ok,
            png_renderer=lambda _t: b"PNG",
        )
        scheduled_dates = [r["date"] for r in res["results"]]
        self.assertEqual(scheduled_dates, sorted(scheduled_dates))
        # Must include the locally drafted dates (not skip them to Jan 2+)
        for d in future_days[:3]:
            self.assertIn(d["calendar_date"], scheduled_dates)
        # Verify exact customScheduled UTC due_at timestamps (09:00 PST = 17:00 UTC)
        for r in res["results"]:
            self.assertEqual(r["due_at_utc"], f"{r['date']}T17:00:00Z")


if __name__ == "__main__":
    unittest.main()
