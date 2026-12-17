"""
Scrape Official World Series Champions & Winning Rosters (2015-2026) from MLB Stats API.

Outputs:
    data/historic_mlb/ws_champions_2015_2026.json

Schema per year:
{
  "2026": {
    "year": 2026,
    "team_id": 158,
    "team_abbr": "MIL",
    "team_name": "Milwaukee Brewers",
    "ws_end_date": "2026-10-28",
    "roster_mlbam_ids": [ ... ]
  },
  ...
}
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
OUT_PATH = ROOT / "data" / "historic_mlb" / "ws_champions_2015_2026.json"

# Canonical team abbreviation map matching our codebase (3-letter/2-letter standard)
_MLB_ABBR_NORM: Dict[str, str] = {
    "AZ": "ARI", "ARI": "ARI",
    "ATL": "ATL", "BAL": "BAL", "BOS": "BOS",
    "CHC": "CHC", "CIN": "CIN", "CLE": "CLE", "COL": "COL",
    "CWS": "CHW", "CHW": "CHW",
    "DET": "DET", "HOU": "HOU",
    "KC": "KC", "KCR": "KC",
    "LAA": "LAA", "LAD": "LAD", "MIA": "MIA", "MIL": "MIL",
    "MIN": "MIN", "NYM": "NYM", "NYY": "NYY",
    "OAK": "ATH", "ATH": "ATH",
    "PHI": "PHI", "PIT": "PIT",
    "SD": "SD", "SDP": "SD",
    "SEA": "SEA",
    "SF": "SF", "SFG": "SF",
    "STL": "STL",
    "TB": "TB", "TBR": "TB",
    "TEX": "TEX", "TOR": "TOR",
    "WSH": "WSH", "WSN": "WSH",
}


def _fetch_json(url: str) -> dict:
    req = Request(url, headers={"User-Agent": "BaseballValues/3.0"})
    with urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_ws_champion_for_year(year: int) -> Optional[Dict[str, Any]]:
    """Query MLB Stats API postseason series schedule to find WS winner, exact end date, and fullSeason roster."""
    url = f"https://statsapi.mlb.com/api/v1/schedule/postseason/series?sportId=1&season={year}&seriesCode=W"
    data = _fetch_json(url)
    series_list = data.get("series") or []
    ws_games: List[dict] = []
    for s in series_list:
        for g in s.get("games") or []:
            if g.get("seriesDescription") == "World Series" or g.get("gameType") == "W":
                ws_games.append(g)

    if not ws_games:
        # Fallback: direct schedule endpoint for gameType=W
        url2 = f"https://statsapi.mlb.com/api/v1/schedule?sportId=1&season={year}&gameType=W"
        data2 = _fetch_json(url2)
        for d in data2.get("dates") or []:
            for g in d.get("games") or []:
                ws_games.append(g)

    final_games = [
        g for g in ws_games
        if (g.get("status") or {}).get("abstractGameState") == "Final"
    ]
    if not final_games:
        return None

    # Sort by officialDate / gameDate ascending; last final game is clincher
    final_games.sort(key=lambda g: (g.get("officialDate") or g.get("gameDate") or ""))
    clincher = final_games[-1]
    ws_end_date = str(clincher.get("officialDate") or str(clincher.get("gameDate", ""))[:10])

    teams_blk = clincher.get("teams") or {}
    winner_team = None
    for side_key in ("home", "away"):
        side = teams_blk.get(side_key) or {}
        if side.get("isWinner"):
            winner_team = side.get("team") or {}
            break
    if not winner_team:
        # Fallback by score
        h = teams_blk.get("home") or {}
        a = teams_blk.get("away") or {}
        winner_team = (h if (h.get("score") or 0) > (a.get("score") or 0) else a).get("team") or {}

    team_id = int(winner_team["id"])
    team_name = str(winner_team.get("name", ""))

    # Fetch canonical team abbreviation
    t_info = _fetch_json(f"https://statsapi.mlb.com/api/v1/teams/{team_id}?season={year}")
    raw_abbr = ""
    if t_info.get("teams"):
        raw_abbr = str(t_info["teams"][0].get("abbreviation") or "").upper()
    team_abbr = _MLB_ABBR_NORM.get(raw_abbr, raw_abbr)

    # Fetch exact World Series / Postseason active roster (using WS game dates so
    # ONLY players actually on the championship postseason roster are included —
    # excludes regular-season-only depth call-ups like 9-game cup-of-coffee players).
    roster_ids: set[int] = set()
    ws_dates = sorted({
        str(g.get("officialDate") or str(g.get("gameDate", ""))[:10])
        for g in final_games
        if (g.get("officialDate") or g.get("gameDate"))
    })
    # Check first and last WS game dates (captures any mid-series injury replacements)
    check_dates = sorted({ws_dates[0], ws_dates[-1]}) if ws_dates else [ws_end_date]
    for d_str in check_dates:
        try:
            r_data = _fetch_json(
                f"https://statsapi.mlb.com/api/v1/teams/{team_id}/roster?season={year}&rosterType=active&date={d_str}"
            )
            for p in r_data.get("roster") or []:
                pid = (p.get("person") or {}).get("id")
                if pid:
                    roster_ids.add(int(pid))
        except Exception:
            pass

    return {
        "year": year,
        "team_id": team_id,
        "team_abbr": team_abbr,
        "team_name": team_name,
        "ws_end_date": ws_end_date,
        "roster_mlbam_ids": sorted(roster_ids),
    }


def main():
    parser = argparse.ArgumentParser(description="Scrape 2015-2026 WS champions & rosters from MLB Stats API")
    parser.add_argument("--start-year", type=int, default=2015)
    parser.add_argument("--end-year", type=int, default=2026)
    args = parser.parse_args()

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    result: Dict[str, Any] = {}
    if OUT_PATH.exists():
        try:
            result = json.loads(OUT_PATH.read_text(encoding="utf-8"))
        except Exception:
            result = {}

    for yr in range(args.start_year, args.end_year + 1):
        info = fetch_ws_champion_for_year(yr)
        if info:
            result[str(yr)] = info
            print(f"  {yr}: {info['team_abbr']:<4} ({info['team_name']}) | end={info['ws_end_date']} | roster={len(info['roster_mlbam_ids'])} players")
        else:
            print(f"  {yr}: NO FINAL WS FOUND")
        time.sleep(0.2)

    OUT_PATH.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(f"Saved {len(result)} World Series champions -> {OUT_PATH}")


if __name__ == "__main__":
    main()
