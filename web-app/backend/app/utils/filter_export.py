import csv
import io
import re
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_

VALID_OPS = {"gt", "gte", "lt", "lte", "eq"}

SIGNED_STATUSES = ("Signed", "Team Option", "Player Option", "Opt-Out")

_EMPTY_SENTINELS = {"", "all", "none", "null", "undefined"}


def clean_filter_str(val: Optional[str]) -> Optional[str]:
    """Normalize empty / 'All' / 'undefined' / 'null' query param strings to None."""
    if val is None:
        return None
    s = val.strip()
    if s.lower() in _EMPTY_SENTINELS:
        return None
    return s


def parse_fv_numeric(fv: Any) -> Optional[int]:
    """Parse numeric scouting grade from values like '55', '55+', 60."""
    if fv is None:
        return None
    m = re.match(r"^\s*(\d+)", str(fv))
    return int(m.group(1)) if m else None


def normalize_status_bucket(status: Optional[str], is_prospect: bool = False) -> str:
    """Map raw DB contract status into a canonical filter bucket."""
    if is_prospect:
        return "prospect"
    s = (status or "").strip()
    if not s:
        return ""
    if s == "Pre-Arb":
        return "pre_arb"
    if s.startswith("Arb"):
        return "arb"
    if s in SIGNED_STATUSES:
        return "signed"
    if s in ("Free Agent", "FA"):
        return "fa"
    return s.lower()


def apply_sql_status_filter(query: Any, status_col: Any, status: Optional[str]) -> Any:
    """Apply canonical contract status bucket filter to a SQLAlchemy query."""
    if not status:
        return query
    st = status.strip().lower()
    if st == "pre_arb":
        return query.filter(status_col == "Pre-Arb")
    if st == "arb":
        return query.filter(status_col.like("Arb%"))
    if st == "signed":
        return query.filter(status_col.in_(SIGNED_STATUSES))
    if st == "fa":
        return query.filter(or_(status_col == "Free Agent", status_col == "FA"))
    return query


def parse_filter_rules(
    rules_str: Optional[str],
    allowlist: Dict[str, Dict[str, Any]],
) -> List[Tuple[str, str, float]]:
    """
    Parse comma-separated `field:op:value` filter rules against an explicit allowlist.

    Raises ValueError on malformed rules, invalid operators, or disallowed fields.
    Transparently scales `%` fields (user enters 18 -> 0.18) and `$M` fields (user enters 20 -> 20e6).
    """
    if not rules_str or not rules_str.strip():
        return []

    parsed: List[Tuple[str, str, float]] = []
    for raw_item in rules_str.split(","):
        item = raw_item.strip()
        if not item:
            continue
        parts = item.split(":")
        if len(parts) != 3:
            raise ValueError(f"Malformed filter rule '{item}'; expected field:op:value")
        field_raw, op_raw, val_raw = (p.strip() for p in parts)
        field = field_raw.lower()
        op = op_raw.lower()

        if field not in allowlist:
            raise ValueError(f"Unsupported filter field '{field_raw}'")
        if op not in VALID_OPS:
            raise ValueError(f"Unsupported filter operator '{op_raw}'")
        try:
            num_val = float(val_raw)
        except ValueError as exc:
            raise ValueError(f"Invalid numeric value '{val_raw}' for field '{field_raw}'") from exc

        spec = allowlist[field]
        unit = spec.get("unit", "raw")
        if unit == "pct":
            # DB stores rate percentages as decimals (0.185); accept 18.5 -> 0.185
            # while still honoring explicit decimal inputs like 0.185.
            if abs(num_val) > 1.0:
                num_val = num_val / 100.0
        elif unit == "millions":
            num_val = num_val * 1_000_000.0

        parsed.append((field, op, num_val))

    return parsed


def apply_sql_rule(query: Any, col: Any, op: str, val: float) -> Any:
    """Apply a single parsed numeric rule to a SQLAlchemy column expression."""
    query = query.filter(col.isnot(None))
    if op == "gt":
        return query.filter(col > val)
    if op == "gte":
        return query.filter(col >= val)
    if op == "lt":
        return query.filter(col < val)
    if op == "lte":
        return query.filter(col <= val)
    if op == "eq":
        return query.filter(func.abs(col - val) < 1e-6)
    return query


def matches_py_rule(actual: Any, op: str, target: float) -> bool:
    """Evaluate a single parsed numeric rule against an in-memory value."""
    if actual is None:
        return False
    try:
        num = float(actual)
    except (TypeError, ValueError):
        return False
    if op == "gt":
        return num > target
    if op == "gte":
        return num >= target
    if op == "lt":
        return num < target
    if op == "lte":
        return num <= target
    if op == "eq":
        return abs(num - target) < 1e-6
    return False


def sanitize_csv_cell(val: Any) -> Any:
    """
    Sanitize text cells against spreadsheet formula injection (`=`, `+`, `@`)
    without corrupting numeric values or negative numbers like `-1.5`.
    """
    if val is None:
        return ""
    if isinstance(val, (int, float)):
        return val
    s = str(val)
    if s and s[0] in ("=", "+", "@", "\t", "\r"):
        return "'" + s
    return s


def make_csv_response(
    filename: str,
    headers: Sequence[str],
    rows: Iterable[Sequence[Any]],
) -> StreamingResponse:
    """Build an RFC-4180 UTF-8-with-BOM CSV StreamingResponse."""
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "-", filename).strip("-") or "export.csv"
    if not safe_name.lower().endswith(".csv"):
        safe_name += ".csv"

    buf = io.StringIO()
    # UTF-8 BOM so Excel opens accented player names cleanly
    buf.write("\ufeff")
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow([sanitize_csv_cell(h) for h in headers])
    for row in rows:
        writer.writerow([sanitize_csv_cell(c) for c in row])

    payload = buf.getvalue().encode("utf-8")
    return StreamingResponse(
        iter([payload]),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )
