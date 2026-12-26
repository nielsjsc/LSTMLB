"""
Dry, understated front-office baseball prose generator for X (<= 280) and Bluesky (<= 300).

Hard rules:
  - Strictly 2 short declarative sentences ending in a period.
  - Zero questions / engagement hooks (no '?').
  - Zero AI/clickbait clichés, zero emojis, zero hashtags.
  - Natural team naming ("the Diamondbacks", "the Astros"), no double "and", never "1 other".
  - X: text only (no external URL).
  - Bluesky: same text + direct link `https://baseballvalues.com/trades/{trade_id}`.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List

_TEAM_NICKNAME: Dict[str, str] = {
    "ARI": "Diamondbacks", "ATL": "Braves", "ATH": "Athletics", "OAK": "Athletics",
    "BAL": "Orioles", "BOS": "Red Sox", "CHC": "Cubs", "CHW": "White Sox", "CWS": "White Sox",
    "CIN": "Reds", "CLE": "Guardians", "COL": "Rockies", "DET": "Tigers", "HOU": "Astros",
    "KC": "Royals", "KCR": "Royals", "LAA": "Angels", "LAD": "Dodgers", "MIA": "Marlins",
    "MIL": "Brewers", "MIN": "Twins", "NYM": "Mets", "NYY": "Yankees", "PHI": "Phillies",
    "PIT": "Pirates", "SD": "Padres", "SDP": "Padres", "SEA": "Mariners", "SF": "Giants",
    "SFG": "Giants", "STL": "Cardinals", "TB": "Rays", "TBR": "Rays", "TEX": "Rangers",
    "TOR": "Blue Jays", "WSH": "Nationals", "WSN": "Nationals", "WAS": "Nationals",
}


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


def _team_prose(code: str | None, fallback_name: str | None = None, capitalize_the: bool = False, compact: bool = False) -> str:
    c = (code or "").strip().upper()
    if compact and c:
        return c
    nick = _TEAM_NICKNAME.get(c)
    if nick:
        return f"{'The' if capitalize_the else 'the'} {nick}"
    if fallback_name:
        return str(fallback_name)
    return c or "the acquiring club"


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


def _format_oxford_list(items: List[str]) -> str:
    if not items:
        return "prospects"
    if len(items) == 1:
        return items[0]
    if len(items) == 2:
        return f"{items[0]} and {items[1]}"
    return ", ".join(items[:-1]) + f", and {items[-1]}"


def _side_headliner(side: Dict[str, Any], max_players: int = 2) -> str:
    all_hl = [p.get("name") for p in (side.get("headline_players") or []) if p.get("name")]
    total_n = max(int(side.get("n_players") or 0), len(all_hl))

    # Never say "and 1 other" when we have that player's name in headline_players
    take = max_players
    if total_n == take + 1 and len(all_hl) >= total_n:
        take = total_n

    chosen = all_hl[:take]
    extra = total_n - len(chosen)
    if not chosen:
        return "prospects"

    items = list(chosen)
    if extra > 0:
        items.append("1 other" if extra == 1 else f"{extra} others")
    return _format_oxford_list(items)


def _ensure_period(sentence: str) -> str:
    s = sentence.strip().rstrip("?!;")
    if not s.endswith("."):
        s += "."
    return s


def _build_sentences(trade: Dict[str, Any], max_players: int = 2, compact_teams: bool = False) -> tuple[str, str]:
    trade_date = _fmt_date(str(trade.get("date") or ""))
    sides = _ordered_sides(trade)
    winner_code = (trade.get("winner") or "").upper()
    winner_cap = _team_prose(winner_code, trade.get("winner_name"), capitalize_the=True, compact=compact_teams)
    edge = _fmt_millions(abs(float(trade.get("surplus_diff") or 0.0)))
    comb_war = float(trade.get("total_trade_war") or 0.0)
    transfers = trade.get("cash_transfers") or []

    if len(sides) >= 3:
        parts = [
            f"{_team_prose(s.get('team'), s.get('team_name'), compact=compact_teams)} got {_side_headliner(s, max_players=1)}"
            for s in sides
        ]
        codes_str = ", ".join((s.get("team") or "").upper() for s in sides)
        s1 = f"On {trade_date}, a {len(sides)}-team trade moved players across {codes_str}: {'; '.join(parts)}."
        top = sides[0]
        top_war = float(top.get("total_war") or 0.0)
        top_surp = _fmt_millions(top.get("total_surplus"), signed=True)
        s2 = f"{winner_cap} led at {top_surp} ({top_war:.1f} WAR), +{edge} ahead across {comb_war:.1f} combined WAR."
    elif len(sides) == 2:
        s_a, s_b = sides[0], sides[1]
        a_mid = _team_prose(s_a.get("team"), s_a.get("team_name"), capitalize_the=False, compact=compact_teams)
        a_cap = _team_prose(s_a.get("team"), s_a.get("team_name"), capitalize_the=True, compact=compact_teams)
        b_mid = _team_prose(s_b.get("team"), s_b.get("team_name"), capitalize_the=False, compact=compact_teams)
        a_got = _side_headliner(s_a, max_players=max_players)
        b_got = _side_headliner(s_b, max_players=max_players)
        s1 = f"On {trade_date}, {a_mid} acquired {a_got} from {b_mid} for {b_got}."

        a_war = float(s_a.get("total_war") or 0.0)
        b_war = float(s_b.get("total_war") or 0.0)
        a_surp = _fmt_millions(s_a.get("total_surplus"), signed=True)
        b_surp = _fmt_millions(s_b.get("total_surplus"), signed=True)
        cash_clause = ""
        if transfers:
            tr = transfers[0]
            amt_m = float(tr.get("amount_m") or (float(tr.get("amount") or 0) / 1_000_000.0))
            if amt_m > 0:
                cash_clause = f" after ${amt_m:.1f}M in cash from {tr.get('from_team')}"
        s2 = (
            f"{a_cap} finished with a +{edge} net surplus edge{cash_clause} "
            f"({a_surp}, {a_war:.1f} WAR vs. {b_surp}, {b_war:.1f} WAR)."
        )
    else:
        s1 = f"On {trade_date}, MLB clubs completed Trade #{trade.get('trade_id')}."
        s2 = f"{winner_cap} posted a +{edge} net surplus edge across {comb_war:.1f} combined WAR."

    return _ensure_period(s1), _ensure_period(s2)


def _fit_two_sentences(trade: Dict[str, Any], max_chars: int) -> str:
    for compact in (False, True):
        for mp in (2, 1):
            s1, s2 = _build_sentences(trade, max_players=mp, compact_teams=compact)
            full = f"{s1}\n\n{s2}"
            if len(full) <= max_chars:
                return full
    s1, s2 = _build_sentences(trade, max_players=1, compact_teams=True)
    comb = f"{s1} {s2}"
    if len(comb) <= max_chars:
        return comb
    trimmed = comb[: max_chars - 1].rstrip(" ,;:-")
    return trimmed + "." if not trimmed.endswith(".") else trimmed


def generate_social_copy(trade: Dict[str, Any]) -> Dict[str, str]:
    """
    Generate dry, understated front-office baseball prose:
      - X (<= 280 chars): 2 declarative sentences, no URL, no questions, no clichés.
      - Bluesky (<= 300 chars): Same 2 sentences + direct clickable link.
      - Threads (<= 500 chars): Full natural team & player names + direct clickable link.
    """
    trade_id = trade.get("trade_id")
    url = f"https://baseballvalues.com/trades/{trade_id}" if trade_id else "https://baseballvalues.com/trades"

    x_text = _fit_two_sentences(trade, 280)
    bsky_budget = 300 - len(url) - 2
    bsky_body = _fit_two_sentences(trade, bsky_budget)
    bsky_text = f"{bsky_body}\n\n{url}"

    threads_budget = 500 - len(url) - 2
    threads_body = _fit_two_sentences(trade, threads_budget)
    threads_text = f"{threads_body}\n\n{url}"

    return {"x_text": x_text, "bsky_text": bsky_text, "threads_text": threads_text}
