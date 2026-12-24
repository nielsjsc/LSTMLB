"""Automated SQLite Publish-Gate Data-Contract Tests."""

import unittest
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


if __name__ == "__main__":
    unittest.main()
