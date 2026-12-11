"""Compute venue-aware rolling 5-year Basic Park Factors (2015–present) from official MLB Stats API schedules."""
from __future__ import annotations

import time
from pathlib import Path
import pandas as pd
import requests

ROOT = Path(__file__).resolve().parents[1]
OUT_FILE = ROOT / "data" / "historic_mlb" / "park_factors_by_year.csv"

MLB_TEAM_ID_TO_ABBR = {
    108: "LAA", 109: "ARI", 110: "BAL", 111: "BOS", 112: "CHC",
    113: "CIN", 114: "CLE", 115: "COL", 116: "DET", 117: "HOU",
    118: "KC",  119: "LAD", 120: "WSH", 121: "NYM", 133: "ATH",
    134: "PIT", 135: "SD",  136: "SEA", 137: "SF",  138: "STL",
    139: "TB",  140: "TEX", 141: "TOR", 142: "MIN", 143: "PHI",
    144: "ATL", 145: "CHW", 146: "MIA", 147: "NYY", 158: "MIL",
}


def fetch_season_games(year: int) -> list[dict]:
    resp = requests.get(
        "https://statsapi.mlb.com/api/v1/schedule",
        params={"sportId": 1, "season": year, "gameType": "R"},
        timeout=30,
    )
    resp.raise_for_status()
    rows = []
    for d in resp.json().get("dates", []):
        for g in d.get("games", []):
            if g.get("status", {}).get("codedGameState") not in ("F", "O", "FR"):
                continue
            teams = g.get("teams", {})
            h = teams.get("home", {})
            a = teams.get("away", {})
            hs = h.get("score")
            as_ = a.get("score")
            hid = h.get("team", {}).get("id")
            aid = a.get("team", {}).get("id")
            vid = g.get("venue", {}).get("id")
            if hs is None or as_ is None or hid not in MLB_TEAM_ID_TO_ABBR or aid not in MLB_TEAM_ID_TO_ABBR:
                continue
            rows.append({
                "season": year,
                "home_team": MLB_TEAM_ID_TO_ABBR[hid],
                "away_team": MLB_TEAM_ID_TO_ABBR[aid],
                "venue_id": int(vid or 0),
                "total_runs": int(hs) + int(as_),
            })
    return rows


def compute_park_factors(start_year: int = 2015, end_year: int = 2026) -> pd.DataFrame:
    all_games = []
    for yr in range(start_year - 4, end_year + 1):
        games = fetch_season_games(yr)
        all_games.extend(games)
        print(f"  {yr}: {len(games)} completed regular-season games")
        time.sleep(0.15)

    gdf = pd.DataFrame(all_games)
    # Identify each team's primary home venue per season
    primary_venue = (
        gdf.groupby(["season", "home_team", "venue_id"])
        .size()
        .reset_index(name="n")
        .sort_values("n", ascending=False)
        .drop_duplicates(["season", "home_team"])
        .set_index(["season", "home_team"])["venue_id"]
        .to_dict()
    )

    # Precompute team-season home (at primary venue) and road runs/games
    out_rows = []
    for yr in range(start_year, end_year + 1):
        window = gdf[(gdf["season"] >= yr - 4) & (gdf["season"] <= yr)]
        for tm in sorted(MLB_TEAM_ID_TO_ABBR.values()):
            vid = primary_venue.get((yr, tm))
            if vid is None:
                continue
            # Only pool prior years from the same primary venue (handles new stadiums / temp venues!)
            tm_home = window[(window["home_team"] == tm) & (window["venue_id"] == vid)]
            valid_seasons = set(tm_home["season"].unique())
            tm_road = window[(window["away_team"] == tm) & (window["season"].isin(valid_seasons))]
            hg = len(tm_home)
            rg = len(tm_road)
            if hg < 20 or rg < 20:
                pf_half = 1.0
            else:
                h_rpg = tm_home["total_runs"].sum() / hg
                r_rpg = tm_road["total_runs"].sum() / rg
                # Official FanGraphs Basic PF: raw_pf = home_rpg / road_rpg; half-season PF = 0.5 + 0.5*raw_pf
                # Slight 30-team opponent adjustment + small-sample regression (equivalent to ~100 neutral games)
                raw_pf = h_rpg / max(r_rpg, 0.1)
                # Convert home/road ratio to half-season (50% home / 50% road) with 29/30 opponent adjustment
                pf_unreg = 1.0 + 0.5 * (raw_pf - 1.0) * (29.0 / 30.0)
                reg_w = hg / (hg + 120.0)
                pf_half = 1.0 + reg_w * (pf_unreg - 1.0)
            out_rows.append({
                "season": yr,
                "team": tm,
                "venue_id": vid,
                "home_games_5yr": hg,
                "pf_half": round(pf_half, 4),
            })

    out_df = pd.DataFrame(out_rows)
    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    out_df.to_csv(OUT_FILE, index=False)
    print(f"Saved {len(out_df)} team-season park factors -> {OUT_FILE}")
    print("\n2025 & 2026 sample (COL, SEA, TB, ATH, CIN, BOS):")
    print(out_df[(out_df["season"].isin([2025, 2026])) & (out_df["team"].isin(["COL", "SEA", "TB", "ATH", "CIN", "BOS"]))].to_string(index=False))
    return out_df


if __name__ == "__main__":
    compute_park_factors(2015, 2026)
