"""
Automated Data-Quality Validation Gate
======================================

Runs invariant checks on `longball_local.db` (or any SQLite valuation DB)
before deployment so broken Spotrac scrapes, missing UFA terminators, or
corrupted service-time control windows are caught immediately.

Usage:
    python -m value_determination.validate_data_quality [--db path/to/db] [--strict]
"""

from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path

import pandas as pd

from .config import CURRENT_YEAR

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB = PROJECT_ROOT / "web-app" / "backend" / "longball_local.db"


def validate_database(db_path: Path = DEFAULT_DB) -> tuple[list[str], list[str]]:
    """Return `(errors, warnings)` from inspecting the valuation database."""
    errors: list[str] = []
    warnings: list[str] = []

    if not db_path.exists():
        return [f"Database not found: {db_path}"], warnings

    con = sqlite3.connect(str(db_path))
    try:
        cur = pd.read_sql_query(
            """
            SELECT fg_id, mlbam_id, name, team, position, age, year, status,
                   years_control, control_through, fa_year, probable_fa_year,
                   salary_cost, trade_value
            FROM players
            WHERE projection_type = 'ros' AND year = ?
            """,
            con,
            params=(CURRENT_YEAR,),
        )

        if cur.empty:
            return [f"No ROS rows found for CURRENT_YEAR={CURRENT_YEAR}"], warnings

        # 1. Phantom 15-year contracts (missing UFA terminator)
        phantom_15y = cur[
            (cur["years_control"] >= 15)
            & (cur["trade_value"].notna())
        ]
        if not phantom_15y.empty:
            sample = ", ".join(
                f"{r['name']} ({r['team']}, {int(r['years_control'])}y)"
                for _, r in phantom_15y.head(10).iterrows()
            )
            errors.append(
                f"Found {len(phantom_15y)} players with >=15y control (likely missing UFA row): {sample}"
            )

        # 2. Zero control years while carrying significant positive trade surplus
        zero_ctrl_pos = cur[
            (cur["team"].notna())
            & (cur["team"] != "FA")
            & (cur["years_control"].fillna(0) == 0)
            & (cur["trade_value"].fillna(0) > 500_000)
        ]
        if not zero_ctrl_pos.empty:
            sample = ", ".join(
                f"{r['name']} ({r['team']}, +${r['trade_value']/1e6:.1f}M)"
                for _, r in zero_ctrl_pos.head(10).iterrows()
            )
            errors.append(
                f"Found {len(zero_ctrl_pos)} active-team players with 0y control but >$0.5M surplus: {sample}"
            )

        # 3. Extreme trade value sanity check
        extreme = cur[cur["trade_value"].abs() > 400_000_000]
        if not extreme.empty:
            sample = ", ".join(
                f"{r['name']} (${r['trade_value']/1e6:.1f}M)"
                for _, r in extreme.head(5).iterrows()
            )
            errors.append(f"Found {len(extreme)} players with |trade_value| > $400M: {sample}")

        # 4. Duplicate (mlbam_id, year) rows in ROS
        dup_df = pd.read_sql_query(
            """
            SELECT mlbam_id, year, COUNT(*) AS cnt
            FROM players
            WHERE projection_type = 'ros' AND mlbam_id IS NOT NULL
            GROUP BY mlbam_id, year
            HAVING cnt > 1
            LIMIT 10
            """,
            con,
        )
        if not dup_df.empty:
            warnings.append(f"Found {len(dup_df)}+ duplicate (mlbam_id, year) ROS rows")

        # 5. Young players (age <= 27) on MLB-minimum prorated salary (<$6K) marked
        #    Signed with 0y control (catches broken Pre-Arb Bonus Pool regex without
        #    false-positiving on 1-year veteran deals like $2M / 162 = $12K).
        signed_zero = cur[
            (cur["team"].notna())
            & (cur["team"] != "FA")
            & (cur["age"].fillna(99) <= 27)
            & (cur["years_control"].fillna(0) == 0)
            & (cur["status"] == "Signed")
            & (cur["salary_cost"].fillna(0) > 0)
            & (cur["salary_cost"].fillna(0) < 6_000)
        ]
        if not signed_zero.empty:
            sample = ", ".join(
                f"{r['name']} ({r['team']})"
                for _, r in signed_zero.head(10).iterrows()
            )
            errors.append(
                f"Found {len(signed_zero)} players with 0y control & prorated <$20K Signed status (likely broken Pre-Arb): {sample}"
            )

    finally:
        con.close()

    return errors, warnings


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate MLB valuation database invariants.")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB, help="Path to SQLite DB")
    parser.add_argument("--strict", action="store_true", help="Exit non-zero on errors")
    args = parser.parse_args()

    errors, warnings = validate_database(args.db)
    for w in warnings:
        print(f"[WARN]  {w}")
    for e in errors:
        print(f"[ERROR] {e}")

    if not errors and not warnings:
        print(f"[OK] All data-quality invariants passed for {args.db}")
    elif not errors:
        print(f"[OK] 0 errors ({len(warnings)} warnings) for {args.db}")

    return 1 if (errors and args.strict) else 0


if __name__ == "__main__":
    sys.exit(main())
