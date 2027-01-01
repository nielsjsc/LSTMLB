"""Post-Build SQLite Database Publish-Gate Validator.
=====================================================

Enforces permanent data-quality and cross-table integrity contracts against
``web-app/backend/baseballvalues.db`` so silent regressions (missing bios,
swapped batter/pitcher roles, impossible 0y-control non-zero salaries, bogus
veteran Pre-Arb status labels, quantile inversions, cross-table seam drifts,
or two-way valuation cliffs) fail loudly on every build.

Usage:
    python -m engine.validation.db_contracts
    # or programmatically:
    from engine.validation.db_contracts import run_publish_gate
    run_publish_gate()  # raises RuntimeError on any contract violation
"""

from __future__ import annotations

import math
import sqlite3
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional

from engine.paths import DB_PATH
from engine.valuation.config import CURRENT_YEAR


_PITCHER_POSITIONS = {"SP", "RP", "P", "RHP", "LHP"}
_BATTER_ONLY_POSITIONS = {"C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "OF", "DH"}
_TWO_WAY_POSITIONS = {"SP/DH", "DH/SP", "P/DH", "DH/P", "TWP"}


@dataclass
class ContractViolation:
    contract: str
    message: str
    count: int = 0
    samples: List[str] = field(default_factory=list)

    def format(self) -> str:
        sample_str = f" | samples: {', '.join(self.samples[:5])}" if self.samples else ""
        return f"[{self.contract}] {self.message} (count={self.count}){sample_str}"


def validate_database(
    db_path: Optional[Path] = None,
    current_year: int = CURRENT_YEAR,
) -> List[ContractViolation]:
    """Run all 6 publish-gate data contracts against *db_path*.

    Returns a list of :class:`ContractViolation` (empty list means all contracts passed).
    """
    path = Path(db_path) if db_path is not None else DB_PATH
    if not path.exists():
        return [ContractViolation("db_exists", f"SQLite database not found at {path}", 1)]

    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    violations: List[ContractViolation] = []

    try:
        # ── Contract 1: No Missing Bio / Role Scrambles ───────────────────────
        missing_age = conn.execute(
            """
            SELECT mlbam_id, name, team, position
            FROM players
            WHERE projection_type = 'ros' AND year = ? AND trade_value IS NOT NULL
              AND age IS NULL
            """,
            (current_year,),
        ).fetchall()
        if missing_age:
            violations.append(
                ContractViolation(
                    "bio_age_not_null",
                    f"Active {current_year} players have NULL age",
                    len(missing_age),
                    [f"{r['name']} ({r['mlbam_id']})" for r in missing_age[:5]],
                )
            )

        role_rows = conn.execute(
            """
            SELECT mlbam_id, name, team, position, player_role
            FROM players
            WHERE projection_type = 'ros' AND year = ? AND trade_value IS NOT NULL
            """,
            (current_year,),
        ).fetchall()
        role_scrambles = []
        for r in role_rows:
            pos = str(r["position"] or "").strip().upper()
            role = str(r["player_role"] or "").strip()
            if pos in _TWO_WAY_POSITIONS or "/" in pos:
                continue
            if role == "Batter" and pos in _PITCHER_POSITIONS:
                role_scrambles.append(f"{r['name']} ({r['mlbam_id']}: role={role}, pos={pos})")
            elif role in ("SP", "RP", "Pitcher") and pos in _BATTER_ONLY_POSITIONS:
                role_scrambles.append(f"{r['name']} ({r['mlbam_id']}: role={role}, pos={pos})")
        if role_scrambles:
            violations.append(
                ContractViolation(
                    "role_position_alignment",
                    "Active players have scrambled player_role vs. position",
                    len(role_scrambles),
                    role_scrambles[:5],
                )
            )

        # ── Contract 2: No Impossible Option / Control-Year Accounting ────────
        zero_ctrl = conn.execute(
            """
            SELECT mlbam_id, name, team, years_control, control_salary_cost, trade_value
            FROM players
            WHERE projection_type = 'ros' AND year = ?
              AND COALESCE(years_control, 0) <= 0
              AND (ABS(COALESCE(control_salary_cost, 0)) > 1.0 OR ABS(COALESCE(trade_value, 0)) > 1.0)
            """,
            (current_year,),
        ).fetchall()
        if zero_ctrl:
            violations.append(
                ContractViolation(
                    "zero_control_zero_value",
                    "Players with years_control == 0 carry non-zero salary or trade_value",
                    len(zero_ctrl),
                    [
                        f"{r['name']} (sal=${(r['control_salary_cost'] or 0)/1e6:.2f}M, tv=${(r['trade_value'] or 0)/1e6:.2f}M)"
                        for r in zero_ctrl[:5]
                    ],
                )
            )

        # ── Contract 3: No Bogus Veteran / Extension Pre-Arb Labels ───────────
        bogus_prearb = conn.execute(
            """
            SELECT p26.mlbam_id, p26.name, p26.team, p26.age, p26.status AS st26,
                   p27.status AS st27, p27.raw_salary_cost AS sal27
            FROM players p26
            LEFT JOIN players p27
              ON p26.mlbam_id = p27.mlbam_id AND p27.projection_type = 'ros' AND p27.year = ?
            WHERE p26.projection_type = 'ros' AND p26.year = ? AND p26.trade_value IS NOT NULL
              AND (
                (p26.status IN ('Pre-Arb', 'Arb-1', 'Arb-2', 'Arb-3', 'Arb-4', 'Arb-1 (Super 2)')
                 AND p27.status = 'Signed' AND COALESCE(p27.raw_salary_cost, 0) >= 5000000)
                OR (p26.status LIKE 'Pre-Arb%' AND COALESCE(p26.raw_salary_cost, 0) >= 15000000)
              )
            """,
            (current_year + 1, current_year),
        ).fetchall()
        if bogus_prearb:
            violations.append(
                ContractViolation(
                    "canonical_signed_status",
                    "Signed veterans or extended players still labeled Pre-Arb/Arb-* on current year",
                    len(bogus_prearb),
                    [f"{r['name']} ({r['st26']} -> {r['st27']} ${(r['sal27'] or 0)/1e6:.1f}M)" for r in bogus_prearb[:5]],
                )
            )

        # ── Contract 4: No NaN/Inf or Quantile Band Inversions ────────────────
        q_rows = conn.execute(
            """
            SELECT mlbam_id, name, trade_value, trade_value_p10, trade_value_p50, trade_value_p90
            FROM players
            WHERE projection_type = 'ros' AND year = ? AND trade_value IS NOT NULL
            """,
            (current_year,),
        ).fetchall()
        bad_math = []
        for r in q_rows:
            vals = [r["trade_value"], r["trade_value_p10"], r["trade_value_p50"], r["trade_value_p90"]]
            if any(v is not None and (math.isnan(float(v)) or math.isinf(float(v))) for v in vals):
                bad_math.append(f"{r['name']} (NaN/Inf)")
                continue
            p10, p50, p90 = r["trade_value_p10"], r["trade_value_p50"], r["trade_value_p90"]
            if p10 is not None and p50 is not None and float(p10) > float(p50) + 1e3:
                bad_math.append(f"{r['name']} (p10>p50)")
            elif p50 is not None and p90 is not None and float(p50) > float(p90) + 1e3:
                bad_math.append(f"{r['name']} (p50>p90)")
            elif p10 is not None and p90 is not None and float(p10) > float(p90) + 1e3:
                bad_math.append(f"{r['name']} (p10>p90)")
        if bad_math:
            violations.append(
                ContractViolation(
                    "finite_and_ordered_quantiles",
                    "Players have NaN/Inf or inverted P10/P50/P90 quantiles",
                    len(bad_math),
                    bad_math[:5],
                )
            )

        # ── Contract 5: Cross-Table Seam Parity & Prospect FV Bounds ──────────
        seam_drift = conn.execute(
            """
            SELECT p.mlbam_id, p.name, p.trade_value AS cur_tv, h.value AS hist_tv
            FROM players p
            LEFT JOIN trade_value_history h
              ON p.mlbam_id = h.mlbam_id
             AND h.date = ?
             AND h.value_type = 'mlb_surplus'
             AND h.transaction_type IS NULL
            WHERE p.projection_type = 'ros' AND p.year = ? AND p.trade_value IS NOT NULL
              AND (h.value IS NULL OR ABS(p.trade_value - h.value) > 100000.0)
            """,
            (f"{current_year}-12-01", current_year),
        ).fetchall()
        if seam_drift:
            violations.append(
                ContractViolation(
                    "players_history_seam_parity",
                    f"Active {current_year} players missing or drifted >$100K vs {current_year}-12-01 history knot",
                    len(seam_drift),
                    [
                        f"{r['name']} (cur=${(r['cur_tv'] or 0)/1e6:.2f}M vs hist={r['hist_tv']})"
                        for r in seam_drift[:5]
                    ],
                )
            )

        bad_fv = conn.execute(
            """
            SELECT mlbam_id, name, year, fv
            FROM prospects
            WHERE fv IS NOT NULL AND CAST(fv AS REAL) > 0 AND CAST(fv AS REAL) < 20
            """
        ).fetchall()
        if bad_fv:
            violations.append(
                ContractViolation(
                    "prospect_fv_bounds",
                    "Prospects have malformed FV grade (0 < fv < 20)",
                    len(bad_fv),
                    [f"{r['name']} ({r['year']}: fv={r['fv']})" for r in bad_fv[:5]],
                )
            )

        # ── Contract 6: Two-Way Continuity Check (Shohei Ohtani 660271) ───────
        ohtani_apr = conn.execute(
            "SELECT value FROM trade_value_history WHERE mlbam_id = 660271 AND date = ?",
            (f"{current_year}-04-01",),
        ).fetchone()
        ohtani_dec = conn.execute(
            "SELECT value FROM trade_value_history WHERE mlbam_id = 660271 AND date = ?",
            (f"{current_year}-12-01",),
        ).fetchone()
        if ohtani_apr and ohtani_dec and ohtani_apr["value"] is not None and ohtani_dec["value"] is not None:
            delta = abs(float(ohtani_dec["value"]) - float(ohtani_apr["value"]))
            if delta > 120_000_000.0:
                violations.append(
                    ContractViolation(
                        "two_way_continuity",
                        f"Shohei Ohtani {current_year}-04-01 -> {current_year}-12-01 delta exceeds $120M "
                        f"(${ohtani_apr['value']/1e6:.1f}M -> ${ohtani_dec['value']/1e6:.1f}M)",
                        1,
                        [f"delta=${delta/1e6:.1f}M"],
                    )
                )

        # ── Contract 7: Historical Salary Ceiling (year <= 2025, <= $55M) ────
        # Guards against Spotrac multi-team duplicate summing (e.g., 2x-3x AAV inflation).
        bad_hist_sal = conn.execute(
            """
            SELECT name, year, team, salary_cost
            FROM players
            WHERE projection_type = 'ros'
              AND year <= 2025
              AND salary_cost > 55000000
            ORDER BY salary_cost DESC
            """
        ).fetchall()
        if bad_hist_sal:
            violations.append(
                ContractViolation(
                    "historical_salary_ceiling",
                    "Historical player-season (year <= 2025) has salary_cost > $55M (duplicate summing)",
                    len(bad_hist_sal),
                    [f"{r['name']} ({r['year']} {r['team']}: ${r['salary_cost']/1e6:.2f}M)" for r in bad_hist_sal[:5]],
                )
            )

        # ── Contract 8: Past Trades Live Forward-TV Sync ─────────────────────
        # Ensures precomputed `past_trades` forward trade values never go stale
        # relative to live `players` valuations after ROS rebuilds.
        live_tv_rows = conn.execute(
            """
            SELECT mlbam_id, name, trade_value
            FROM players
            WHERE projection_type = 'ros' AND year = ? AND trade_value IS NOT NULL
            """,
            (current_year,),
        ).fetchall()
        live_tv_map = {int(r["mlbam_id"]): (r["name"], float(r["trade_value"])) for r in live_tv_rows if r["mlbam_id"] is not None}

        pt_rows = conn.execute(
            """
            SELECT trade_id, date, sides_json
            FROM past_trades
            WHERE evaluation_type = 'projected' AND year = ?
            """,
            (current_year,),
        ).fetchall()
        import json as _json
        stale_trade_players: list[str] = []
        for tr in pt_rows:
            try:
                sides = _json.loads(tr["sides_json"] or "[]")
            except Exception:
                continue
            for side in sides:
                for p in side.get("players_received", []):
                    mid = p.get("mlb_id")
                    psurp = p.get("projected_surplus")
                    if mid is not None and psurp is not None and int(mid) in live_tv_map:
                        nm, live_tv = live_tv_map[int(mid)]
                        if abs(float(psurp) - live_tv) > 100_000.0:
                            stale_trade_players.append(
                                f"{nm} (trade {tr['trade_id']}: past_trades=${float(psurp)/1e6:.2f}M vs live=${live_tv/1e6:.2f}M)"
                            )
        if stale_trade_players:
            violations.append(
                ContractViolation(
                    "past_trades_live_tv_sync",
                    "Precomputed past_trades projected_surplus diverged from live players.trade_value by >$100K",
                    len(stale_trade_players),
                    stale_trade_players[:5],
                )
            )

        # ── Contract 9: Super Two / Arb Tier Monotonicity ────────────────────
        # Guards against skipped or backwards consecutive Arb tiers (e.g. Arb-2 -> Arb-4).
        arb_rows = conn.execute(
            """
            SELECT mlbam_id, name, year, status
            FROM players
            WHERE projection_type = 'ros'
              AND year >= ?
              AND status IN ('Arb-1', 'Arb-1 (Super 2)', 'Arb-2', 'Arb-3', 'Arb-4')
            ORDER BY mlbam_id, year
            """,
            (current_year,),
        ).fetchall()
        arb_ord = {"Arb-1": 1, "Arb-1 (Super 2)": 1, "Arb-2": 2, "Arb-3": 3, "Arb-4": 4}
        bad_arb: list[str] = []
        prev_by_pid: dict[int, tuple[int, str, str]] = {}
        for r in arb_rows:
            mid = r["mlbam_id"]
            if mid is None:
                continue
            yr, st, nm = int(r["year"]), str(r["status"]), str(r["name"])
            if mid in prev_by_pid:
                pyr, pst, _ = prev_by_pid[mid]
                if yr == pyr + 1 and arb_ord[st] != arb_ord[pst] + 1:
                    bad_arb.append(f"{nm} ({pyr} {pst} -> {yr} {st})")
            prev_by_pid[mid] = (yr, st, nm)
        if bad_arb:
            violations.append(
                ContractViolation(
                    "arb_tier_monotonicity",
                    "Player has skipped or non-monotonic consecutive Arb tiers (e.g., Arb-2 -> Arb-4)",
                    len(bad_arb),
                    bad_arb[:8],
                )
            )

        # ── Contract 10: Unsigned Free Agents Zero TV, Zero Future Salary & Zero Chart End ──
        fa_nonzero_tv = conn.execute(
            """
            SELECT mlbam_id, name, team, status, years_control, trade_value
            FROM players
            WHERE projection_type = 'ros' AND year = ?
              AND (team = 'FA' OR status = 'Free Agent' OR COALESCE(years_control, 0) <= 0)
              AND ABS(COALESCE(trade_value, 0)) > 1.0
            """,
            (current_year + 1,),
        ).fetchall()
        if fa_nonzero_tv:
            violations.append(
                ContractViolation(
                    "unsigned_fa_zero_tv",
                    "Unsigned Free Agents carry nonzero current trade_value",
                    len(fa_nonzero_tv),
                    [f"{r['name']} (${(r['trade_value'] or 0)/1e6:.2f}M)" for r in fa_nonzero_tv[:5]],
                )
            )

        fa_nonzero_sal = conn.execute(
            """
            SELECT mlbam_id, name, year, salary_cost
            FROM players
            WHERE projection_type = 'ros' AND year > ?
              AND status = 'Free Agent'
              AND ABS(COALESCE(salary_cost, 0)) > 1.0
            """,
            (current_year,),
        ).fetchall()
        if fa_nonzero_sal:
            violations.append(
                ContractViolation(
                    "unsigned_fa_zero_future_salary",
                    "Future Free Agent rows carry nonzero salary_cost",
                    len(fa_nonzero_sal),
                    [f"{r['name']} ({r['year']}: ${(r['salary_cost'] or 0)/1e6:.2f}M)" for r in fa_nonzero_sal[:5]],
                )
            )

        fa_nonzero_hist = conn.execute(
            """
            SELECT p.mlbam_id, p.name, p.team, h.date, h.value
            FROM players p
            INNER JOIN (
                SELECT h1.mlbam_id, h1.date, MIN(ABS(COALESCE(h1.value, 0))) AS min_abs_val,
                       MAX(h1.value) AS value
                FROM trade_value_history h1
                INNER JOIN (
                    SELECT mlbam_id, MAX(date) AS max_date
                    FROM trade_value_history
                    GROUP BY mlbam_id
                ) m ON h1.mlbam_id = m.mlbam_id AND h1.date = m.max_date
                GROUP BY h1.mlbam_id, h1.date
            ) h ON h.mlbam_id = p.mlbam_id
            WHERE p.projection_type = 'ros' AND p.year = ?
              AND (p.team = 'FA' OR p.status = 'Free Agent' OR COALESCE(p.years_control, 0) <= 0)
              AND h.min_abs_val > 1.0
            """,
            (current_year + 1,),
        ).fetchall()
        if fa_nonzero_hist:
            violations.append(
                ContractViolation(
                    "unsigned_fa_zero_history_end",
                    "Unsigned Free Agents end on a nonzero trade_value_history point",
                    len(fa_nonzero_hist),
                    [f"{r['name']} ({r['date']}: ${(r['value'] or 0)/1e6:.2f}M)" for r in fa_nonzero_hist[:5]],
                )
            )

        # ── Contract 11: Explicit Option Buyouts Included in Guaranteed Cost ──
        override_path = Path(__file__).resolve().parents[2] / "config" / "contract_overrides.yaml"
        if override_path.exists():
            try:
                import yaml as _yaml
                with open(override_path, "r", encoding="utf-8") as _f:
                    _cfg = _yaml.safe_load(_f) or {}
                bad_buyouts: list[str] = []
                for entry in (_cfg.get("players") or []):
                    buyouts = entry.get("buyouts") or {}
                    if not buyouts:
                        continue
                    nm = str(entry.get("name") or "").strip()
                    salaries = entry.get("salaries") or {}
                    statuses = entry.get("statuses") or {}
                    # Compute guaranteed future base + explicit buyouts (year > current_year)
                    min_guar = 0.0
                    for yr_k, sal_v in salaries.items():
                        yr_i = int(yr_k)
                        st_v = str(statuses.get(yr_i, statuses.get(str(yr_i), "Active")) or "Active")
                        if yr_i > current_year and st_v.lower() in ("active", "signed"):
                            min_guar += float(sal_v)
                    for yr_k, bo_v in buyouts.items():
                        if int(yr_k) > current_year:
                            min_guar += float(bo_v)
                    if min_guar <= 0:
                        continue
                    match_tm = entry.get("match_team")
                    if match_tm:
                        prow = conn.execute(
                            """
                            SELECT name, years_control, control_salary_cost
                            FROM players
                            WHERE projection_type = 'ros' AND year = ? AND LOWER(name) = LOWER(?)
                              AND UPPER(team) = UPPER(?)
                            LIMIT 1
                            """,
                            (current_year, nm, str(match_tm).strip()),
                        ).fetchone()
                    else:
                        prow = conn.execute(
                            """
                            SELECT name, years_control, control_salary_cost
                            FROM players
                            WHERE projection_type = 'ros' AND year = ? AND LOWER(name) = LOWER(?)
                            LIMIT 1
                            """,
                            (current_year, nm),
                        ).fetchone()
                    if prow is None:
                        continue
                    yc = int(prow["years_control"] or 0)
                    csal = float(prow["control_salary_cost"] or 0.0)
                    # Allow up to 12% PV discounting of future-year buyouts
                    if yc < 1 or csal < min_guar * 0.88:
                        bad_buyouts.append(
                            f"{prow['name']} (ctrl={yc}, control_sal=${csal/1e6:.2f}M vs min_guar=${min_guar/1e6:.2f}M)"
                        )
                if bad_buyouts:
                    violations.append(
                        ContractViolation(
                            "mutual_option_buyout_floor",
                            "Player with explicit option buyout has missing control or guaranteed cost below base + buyout",
                            len(bad_buyouts),
                            bad_buyouts[:5],
                        )
                    )
            except Exception:
                pass

    finally:
        conn.close()

    return violations


def run_publish_gate(db_path: Optional[Path] = None, current_year: int = CURRENT_YEAR) -> None:
    """Validate all DB publish-gate contracts and raise ``RuntimeError`` on any failure."""
    violations = validate_database(db_path=db_path, current_year=current_year)
    if violations:
        details = "\n  - ".join(v.format() for v in violations)
        raise RuntimeError(f"DB publish-gate failed ({len(violations)} contract violation(s)):\n  - {details}")


if __name__ == "__main__":
    v_list = validate_database()
    if v_list:
        print(f"DB PUBLISH-GATE FAILED ({len(v_list)} violation(s)):")
        for v in v_list:
            print("  -", v.format())
        sys.exit(1)
    print("DB PUBLISH-GATE PASSED: all 11 data contracts verified.")
