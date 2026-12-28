"""Automated SQLite Publish-Gate Data-Contract Tests."""

import sys
import unittest
from pathlib import Path

from engine.paths import DB_PATH
from engine.validation.db_contracts import validate_database


class TestDatabasePublishGate(unittest.TestCase):
    def test_all_db_publish_gate_contracts(self):
        if not DB_PATH.exists():
            self.skipTest(f"Database not present at {DB_PATH}")
        violations = validate_database(DB_PATH)
        self.assertEqual(
            violations,
            [],
            "DB publish-gate contract violations:\n  - "
            + "\n  - ".join(v.format() for v in violations),
        )

    def test_unsigned_fa_chart_endpoint_ends_at_zero(self):
        if not DB_PATH.exists():
            self.skipTest(f"Database not present at {DB_PATH}")
        import json
        backend_dir = str(Path(__file__).resolve().parents[1] / "web-app" / "backend")
        if backend_dir not in sys.path:
            sys.path.insert(0, backend_dir)
        from app.database import SessionLocal
        from app.routes.players import get_trade_value_history

        db = SessionLocal()
        try:
            # Emmanuel Clase, Zac Gallen, Brandon Woodruff — all unsigned FAs
            for mlbam_id, name in ((661403, "Emmanuel Clase"), (668678, "Zac Gallen"), (605540, "Brandon Woodruff")):
                resp = get_trade_value_history(
                    str(mlbam_id),
                    db=db,
                    granularity="auto",
                    start_date=None,
                    end_date=None,
                )
                self.assertEqual(resp.status_code, 200, f"{name} returned {resp.status_code}")
                pts = json.loads(resp.body.decode("utf-8"))
                self.assertGreater(len(pts), 0, f"{name} has empty trade-value-history")
                last_pt = pts[-1]
                self.assertAlmostEqual(
                    float(last_pt["value"]),
                    0.0,
                    delta=1.0,
                    msg=f"{name} chart ended on nonzero value: {last_pt}",
                )
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
