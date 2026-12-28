"""Editorial 1200x675 trade card PNG renderer using Playwright HTML-to-PNG (supports 2, 3, and 4-team trades)."""

from __future__ import annotations

import html
import threading
from datetime import datetime
from typing import Any, Dict, List, Tuple

CARD_WIDTH = 1200
CARD_HEIGHT = 675

# Official MLB StatsAPI team IDs (mirrors web-app/frontend/src/components/TeamLogo.tsx)
MLB_TEAM_IDS: Dict[str, int] = {
    "ARI": 109, "ATL": 144, "ATH": 133, "OAK": 133, "BAL": 110, "BOS": 111,
    "CHC": 112, "CHW": 145, "CWS": 145, "CIN": 113, "CLE": 114, "COL": 115,
    "DET": 116, "HOU": 117, "KC": 118, "KCR": 118, "LAA": 108, "LAD": 119,
    "MIA": 146, "MIL": 158, "MIN": 142, "NYM": 121, "NYY": 147, "PHI": 143,
    "PIT": 134, "SD": 135, "SDP": 135, "SEA": 136, "SF": 137, "SFG": 137,
    "STL": 138, "TB": 139, "TBR": 139, "TEX": 140, "TOR": 141, "WSH": 120,
    "WSN": 120, "WAS": 120,
}

_render_lock = threading.Lock()
_png_cache: Dict[Tuple[int, str, str, int], bytes] = {}
_CACHE_MAX = 96


def _fmt_millions(v: float | None, signed: bool = False) -> str:
    if v is None:
        return "—"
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
        return dt.strftime("%B %d, %Y").replace(" 0", " ")
    except Exception:
        return iso_date


def build_trade_card_html(trade: Dict[str, Any]) -> str:
    """Build self-contained editorial HTML for a 1200x675 BaseballValues trade card (2, 3, or 4+ teams)."""
    match_type = str(trade.get("match_type") or "featured")
    eyebrow = "ON THIS DAY" if match_type == "on_this_day" else "TRADE OF THE DAY"
    eyebrow_color = "#D62839" if match_type == "on_this_day" else "#0E1F3D"
    trade_date_str = _fmt_date(str(trade.get("date") or ""))

    winner_code = (trade.get("winner") or "").upper()
    winner_name = trade.get("winner_name") or winner_code or "Even"
    edge_str = _fmt_millions(abs(float(trade.get("surplus_diff") or 0.0)))
    comb_war = float(trade.get("total_trade_war") or 0.0)

    sides: List[Dict[str, Any]] = list(trade.get("sides") or [])
    sides.sort(
        key=lambda s: (
            1 if winner_code and (s.get("team") or "").upper() == winner_code else 0,
            float(s.get("total_surplus") or -999e6),
        ),
        reverse=True,
    )

    n_sides = len(sides)
    is_multi = n_sides >= 3
    is_four = n_sides >= 4

    if is_multi:
        codes = [(s.get("team") or "").upper() for s in sides]
        headline = f"{' / '.join(codes)} — {n_sides}-Team Trade"
    else:
        team_names = [s.get("team_name") or s.get("team") or "" for s in sides]
        headline = f"{team_names[0]} – {team_names[1]}" if len(team_names) == 2 else (team_names[0] if team_names else "MLB Trade Breakdown")

    max_players = max(
        (len(s.get("headline_players") or s.get("players_received") or []) for s in sides),
        default=0,
    )
    # Dynamic typography & spacing so 3-team, 4-team, and 6+ player trades fit cleanly with zero clipping
    canvas_pad = "38px 64px 34px 64px" if is_four else ("44px 68px 38px 68px" if is_multi else "48px 68px 42px 68px")
    headline_fs = 34 if is_four else (38 if is_multi else 42)
    headline_pb = 14 if is_four else (18 if is_multi else 20)
    row_pad_y = (
        12 if is_four else (
            14 if (is_multi and max_players >= 4) else (
                19 if is_multi else (20 if max_players >= 5 else 26)
            )
        )
    )
    logo_box = 42 if is_four else (46 if is_multi else 56)
    logo_img = 38 if is_four else (42 if is_multi else 52)
    team_fs = 20 if is_four else (23 if is_multi else 26)
    players_fs = (
        15 if (is_four and max_players >= 4) else (
            17 if is_four else (
                16 if (is_multi and max_players >= 4) else (
                    19 if is_multi else (
                        18 if max_players >= 5 else (20 if max_players >= 4 else 22)
                    )
                )
            )
        )
    )
    surp_fs = 24 if is_four else (27 if is_multi else 32)
    war_fs = 15 if is_four else (17 if is_multi else 19)

    rows_html = []
    for side in sides:
        code = (side.get("team") or "").upper()
        tname = html.escape(str(side.get("team_name") or code))
        is_win = bool(winner_code and code == winner_code)
        tid = MLB_TEAM_IDS.get(code)
        if tid:
            logo_html = (
                f'<img class="logo" src="https://www.mlbstatic.com/team-logos/{tid}.svg" '
                f'onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\'" alt="{html.escape(code)}" />'
                f'<div class="logo-fb" style="display:none">{html.escape(code[:3])}</div>'
            )
        else:
            logo_html = f'<div class="logo-fb">{html.escape(code[:3])}</div>'

        raw_plist = side.get("headline_players") or side.get("players_received") or []
        plist = [p.get("name") for p in raw_plist if p.get("name")]
        players_text = ", ".join(plist) if plist else "—"

        cash_rec = float(side.get("cash_received") or 0.0)
        cash_sent = float(side.get("cash_sent") or 0.0)
        if cash_rec >= 500_000:
            players_text = f"{players_text} · +{_fmt_millions(cash_rec)} cash"
        elif cash_sent >= 500_000:
            players_text = f"{players_text} · -{_fmt_millions(cash_sent)} cash"

        surp_val = float(side.get("total_surplus") or 0.0)
        surp_str = _fmt_millions(side.get("total_surplus"), signed=True)
        surp_cls = "gain" if surp_val > 40_000 else ("loss" if surp_val < -40_000 else "neutral")
        war_val = side.get("total_war")
        war_str = f"{float(war_val):.1f} WAR" if war_val is not None else "—"

        rows_html.append(f"""
        <div class="ledger-row">
          <div class="row-left">
            <div class="logo-wrap">{logo_html}</div>
            <div class="row-meta">
              <div class="team-line">
                <span class="{'team-win' if is_win else 'team-std'}">{tname}</span>
                <span class="received-lbl">received</span>
              </div>
              <div class="players-line">{html.escape(players_text)}</div>
            </div>
          </div>
          <div class="row-right">
            <div class="surplus {surp_cls}">{html.escape(surp_str)}</div>
            <div class="war">{html.escape(war_str)}</div>
          </div>
        </div>
        """)

    leader_phrase = (
        f"{winner_name} led by +{edge_str}" if is_multi else f"{winner_name} +{edge_str} net edge"
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  html, body {{
    width: {CARD_WIDTH}px;
    height: {CARD_HEIGHT}px;
    background: #FFFFFF;
    color: #0F172A;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    overflow: hidden;
  }}
  .canvas {{
    width: {CARD_WIDTH}px;
    height: {CARD_HEIGHT}px;
    padding: {canvas_pad};
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    border-top: 6px solid #0E1F3D;
  }}
  .top-meta {{
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 12px;
  }}
  .eyebrow {{
    font-size: 16px;
    font-weight: 800;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: {eyebrow_color};
  }}
  .date-txt {{
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 16px;
    font-weight: 600;
    color: #64748B;
    margin-left: 14px;
  }}
  .brand-top {{
    font-family: Georgia, "Times New Roman", serif;
    font-size: 19px;
    font-weight: 700;
    color: #0E1F3D;
    letter-spacing: -0.01em;
  }}
  .headline {{
    font-family: Georgia, "Times New Roman", serif;
    font-size: {headline_fs}px;
    font-weight: 700;
    color: #0E1F3D;
    line-height: 1.12;
    letter-spacing: -0.02em;
    padding-bottom: {headline_pb}px;
    border-bottom: 3px solid #0E1F3D;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }}
  .ledger {{
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }}
  .ledger-row {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    padding: {row_pad_y}px 0;
    border-bottom: 1px solid #E2E8F0;
  }}
  .ledger-row:last-child {{
    border-bottom: none;
  }}
  .row-left {{
    display: flex;
    align-items: center;
    gap: 20px;
    min-width: 0;
    flex: 1;
  }}
  .logo-wrap {{
    width: {logo_box}px;
    height: {logo_box}px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }}
  .logo {{
    width: {logo_img}px;
    height: {logo_img}px;
    object-fit: contain;
  }}
  .logo-fb {{
    width: {logo_img}px;
    height: {logo_img}px;
    background: #0E1F3D;
    color: #FFFFFF;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-weight: 700;
    font-size: 15px;
    align-items: center;
    justify-content: center;
    display: flex;
  }}
  .row-meta {{
    min-width: 0;
    flex: 1;
  }}
  .team-line {{
    font-size: {team_fs}px;
    line-height: 1.22;
    color: #0F172A;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }}
  .team-win {{ font-weight: 800; color: #0E1F3D; }}
  .team-std {{ font-weight: 600; color: #334155; }}
  .received-lbl {{ font-weight: 400; color: #64748B; margin-left: 6px; }}
  .players-line {{
    margin-top: 4px;
    font-size: {players_fs}px;
    line-height: 1.32;
    color: #475569;
    white-space: normal;
    overflow-wrap: break-word;
  }}
  .row-right {{
    text-align: right;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }}
  .surplus {{
    font-size: {surp_fs}px;
    font-weight: 800;
    line-height: 1.15;
  }}
  .gain {{ color: #15803D; }}
  .loss {{ color: #B91C1C; }}
  .neutral {{ color: #334155; }}
  .war {{
    margin-top: 3px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: {war_fs}px;
    font-weight: 600;
    color: #64748B;
  }}
  .footer {{
    padding-top: 16px;
    border-top: 2px solid #E2E8F0;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-variant-numeric: tabular-nums;
  }}
  .verdict {{
    font-size: 19px;
    font-weight: 700;
    color: #0E1F3D;
  }}
  .verdict-sub {{
    font-weight: 500;
    color: #64748B;
  }}
  .watermark {{
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 16px;
    font-weight: 600;
    color: #94A3B8;
  }}
</style>
</head>
<body>
  <div class="canvas">
    <div>
      <div class="top-meta">
        <div>
          <span class="eyebrow">{html.escape(eyebrow)}</span>
          <span class="date-txt">{html.escape(trade_date_str)}</span>
        </div>
        <div class="brand-top">BaseballValues</div>
      </div>
      <div class="headline">{html.escape(headline)}</div>
    </div>

    <div class="ledger">
      {''.join(rows_html)}
    </div>

    <div class="footer">
      <div class="verdict">
        {html.escape(leader_phrase)}
        <span class="verdict-sub">&middot; {comb_war:.1f} combined WAR</span>
      </div>
      <div class="watermark">baseballvalues.com</div>
    </div>
  </div>
</body>
</html>"""


def render_trade_card_png(trade: Dict[str, Any], use_cache: bool = True) -> bytes:
    """Render a 1200x675 PNG editorial trade card via headless Chromium."""
    cache_key = (
        int(trade.get("trade_id") or 0),
        str(trade.get("match_type") or "featured"),
        str(trade.get("date_used") or trade.get("date") or ""),
        len(trade.get("sides") or []),
    )
    if use_cache and cache_key in _png_cache:
        return _png_cache[cache_key]

    html_doc = build_trade_card_html(trade)

    with _render_lock:
        if use_cache and cache_key in _png_cache:
            return _png_cache[cache_key]
        from playwright.sync_api import sync_playwright

        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                page = browser.new_page(viewport={"width": CARD_WIDTH, "height": CARD_HEIGHT})
                page.set_content(html_doc, wait_until="networkidle", timeout=15000)
                png_bytes = page.screenshot(type="png", full_page=False)
            finally:
                browser.close()

        if len(_png_cache) >= _CACHE_MAX:
            _png_cache.pop(next(iter(_png_cache)))
        _png_cache[cache_key] = png_bytes
        return png_bytes
