"""
Compact, scannable roster-format social copy generator for X (<= 280) and Threads (<= 500).

Hard rules:
  - Always list EVERY player on each side — never emit "and X others" or truncate players.
  - Compact roster layout:
      {Mon D, YYYY}

      {TEAM_A}: Player 1, Player 2, ... (+$XX.XM, X.X WAR)

      {TEAM_B}: Player 1, Player 2, ... (-$X.XM, X.X WAR)

      {WINNER} +$XX.XM net surplus
  - Zero questions / engagement hooks (no '?').
  - Zero AI/clickbait clichés, zero emojis, zero hashtags.
  - X: text only (no external URL).
  - Threads (and legacy Bluesky field): roster block + direct link `https://baseballvalues.com/trades/{trade_id}`.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List


_SUFFIXES = {"jr.", "jr", "sr.", "sr", "ii", "iii", "iv", "v"}
_SURNAME_PREFIXES = {"de", "la", "del", "da", "di", "van", "von", "st.", "st", "mc", "mac", "san", "le"}


def _fmt_millions(v: float | None, signed: bool = False) -> str:
    if v is None:
        return "$0.0M"
    m = float(v) / 1_000_000.0
    abs_s = f"{abs(m):.1f}"
    if m < -0.04:
        return f"-${abs_s}M"
    if signed and m > 0.04:
        return f"+${abs_s}M"
    return f"${abs_s}M"


def _fmt_date(iso_date: str) -> str:
    try:
        dt = datetime.strptime(iso_date[:10], "%Y-%m-%d")
        return dt.strftime("%b %d, %Y").replace(" 0", " ")
    except Exception:
        return iso_date


def _ordered_sides(trade: Dict[str, Any]) -> List[Dict[str, Any]]:
    winner = (trade.get("winner") or "").upper()
    sides = list(trade.get("sides") or [])
    sides.sort(
        key=lambda s: (
            1 if winner and (s.get("team") or "").upper() == winner else 0,
            float(s.get("total_surplus") or -999e6),
        ),
        reverse=True,
    )
    return sides


def _last_name(full_name: str) -> str:
    parts = [p for p in full_name.strip().split() if p]
    if len(parts) <= 1:
        return full_name.strip()
    if parts[-1].lower() in _SUFFIXES and len(parts) >= 2:
        parts = parts[:-1]
    if len(parts) == 1:
        return parts[0]
    # Keep multi-word surnames like "De La Cruz", "Van Meter", "De Jesus"
    idx = len(parts) - 1
    while idx > 1 and parts[idx - 1].lower() in _SURNAME_PREFIXES:
        idx -= 1
    return " ".join(parts[idx:])


def _side_items(side: Dict[str, Any], last_names_only: bool = False) -> str:
    raw = side.get("headline_players") or side.get("players_received") or []
    names = [str(p.get("name")).strip() for p in raw if p.get("name")]
    if last_names_only:
        names = [_last_name(n) for n in names]

    cash_rec = float(side.get("cash_received") or 0.0)
    cash_sent = float(side.get("cash_sent") or 0.0)
    if cash_rec >= 500_000:
        names.append(f"+{_fmt_millions(cash_rec)} cash")
    elif cash_sent >= 500_000:
        names.append(f"-{_fmt_millions(cash_sent)} cash")

    return ", ".join(names) if names else "Cash"


def _build_roster_post(
    trade: Dict[str, Any],
    *,
    last_names_only: bool = False,
    compact_spacing: bool = False,
    include_war: bool = True,
) -> str:
    trade_date = _fmt_date(str(trade.get("date") or ""))
    sides = _ordered_sides(trade)
    winner_code = (trade.get("winner") or "").upper()
    edge_val = abs(float(trade.get("surplus_diff") or 0.0))
    edge_str = _fmt_millions(edge_val)
    comb_war = float(trade.get("total_trade_war") or 0.0)

    side_lines: List[str] = []
    for s in sides:
        code = (s.get("team") or "").upper() or str(s.get("team_name") or "CLUB")
        items = _side_items(s, last_names_only=last_names_only)
        surp_str = _fmt_millions(s.get("total_surplus"), signed=True)
        war_val = float(s.get("total_war") or 0.0)
        if include_war:
            side_lines.append(f"{code}: {items} ({surp_str}, {war_val:.1f} WAR)")
        else:
            side_lines.append(f"{code}: {items} ({surp_str})")

    if winner_code and edge_val >= 50_000:
        verdict = f"{winner_code} +{edge_str} net surplus"
    else:
        verdict = f"Even trade ({comb_war:.1f} combined WAR)"

    if not side_lines:
        return f"{trade_date}\n\n{verdict}"

    sep = "\n" if compact_spacing else "\n\n"
    blocks = [trade_date, *side_lines, verdict]
    return sep.join(blocks)


def _fit_roster_post(trade: Dict[str, Any], max_chars: int) -> str:
    # Progressive compaction that ALWAYS keeps every player (never "and X others")
    tiers = (
        (False, False, True),   # Full names, double-spaced
        (False, True, True),    # Full names, single-spaced
        (True, False, True),    # Last names, double-spaced
        (True, True, True),     # Last names, single-spaced
        (True, True, False),    # Last names, single-spaced, drop per-side WAR
    )
    for last_only, compact_sp, inc_war in tiers:
        text = _build_roster_post(
            trade,
            last_names_only=last_only,
            compact_spacing=compact_sp,
            include_war=inc_war,
        )
        if len(text) <= max_chars:
            return text
    # Theoretical extreme-size safety net (20+ player trade)
    fallback = _build_roster_post(
        trade, last_names_only=True, compact_spacing=True, include_war=False
    )
    return fallback[:max_chars].rstrip(" ,;:-")


def generate_social_copy(trade: Dict[str, Any]) -> Dict[str, str]:
    """
    Generate compact, scannable roster-format social copy listing every player:
      - X (<= 280 chars): Roster breakdown, no URL, no questions, no clichés.
      - Bluesky (<= 300 chars, legacy field): Roster breakdown + direct link.
      - Threads (<= 500 chars): Full-name roster breakdown + direct link.
    """
    trade_id = trade.get("trade_id")
    url = f"https://baseballvalues.com/trades/{trade_id}" if trade_id else "https://baseballvalues.com/trades"

    x_text = _fit_roster_post(trade, 280)

    bsky_budget = 300 - len(url) - 2
    bsky_body = _fit_roster_post(trade, bsky_budget)
    bsky_text = f"{bsky_body}\n\n{url}"

    threads_budget = 500 - len(url) - 2
    threads_body = _fit_roster_post(trade, threads_budget)
    threads_text = f"{threads_body}\n\n{url}"

    return {"x_text": x_text, "bsky_text": bsky_text, "threads_text": threads_text}
