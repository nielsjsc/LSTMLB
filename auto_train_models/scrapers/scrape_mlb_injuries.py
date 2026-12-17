import argparse
import os
import re
import sys
import time
import calendar
from datetime import date, datetime, timedelta
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed
import requests
import pandas as pd

ROOT = str(Path(__file__).resolve().parents[2])
OUT_PATH = os.path.join(ROOT, "data", "injury", "mlb_api_il_stints_2015_2026.csv")

# 1. Fetch official 30 MLB team IDs and exact regular-season windows
def fetch_mlb_metadata(years):
    r = requests.get("https://statsapi.mlb.com/api/v1/teams?sportId=1", timeout=20).json()
    mlb_team_ids = {int(t["id"]) for t in r.get("teams", [])}
    season_windows = {}
    for yr in years:
        rs = requests.get(f"https://statsapi.mlb.com/api/v1/seasons?sportId=1&season={yr}", timeout=20).json()
        seasons = rs.get("seasons", [])
        if seasons:
            s = seasons[0]
            s_start = date.fromisoformat(s["regularSeasonStartDate"])
            s_end = date.fromisoformat(s["regularSeasonEndDate"])
            season_windows[yr] = (s_start, s_end)
        else:
            season_windows[yr] = (date(yr, 3, 28), date(yr, 9, 30))
    return mlb_team_ids, season_windows


def fetch_month(yr, mo):
    last_day = calendar.monthrange(yr, mo)[1]
    start_s = f"{yr:04d}-{mo:02d}-01"
    end_s = f"{yr:04d}-{mo:02d}-{last_day:02d}"
    url = f"https://statsapi.mlb.com/api/v1/transactions?startDate={start_s}&endDate={end_s}"
    for attempt in range(3):
        try:
            resp = requests.get(url, timeout=30)
            resp.raise_for_status()
            return resp.json().get("transactions", [])
        except Exception as e:
            if attempt == 2:
                print(f"WARN failed {start_s}: {e}")
                return []
            time.sleep(1.0 * (attempt + 1))


# Injury taxonomy regexes
RE_HITTING_POWER = re.compile(
    r"\b(wrist|hand|finger|thumb|hamate|oblique|rib|ribcage|shoulder|back|lumbar|spine|"
    r"abdominal|abdomen|core|torso|side|intercostal|forearm|elbow|pectoral|pec|clavicle|collarbone|lat)\b",
    re.I,
)
RE_LOWER_BODY = re.compile(
    r"\b(knee|acl|mcl|meniscus|hamstring|quad|quadricep|calf|groin|adductor|ankle|foot|feet|"
    r"hip|achilles|toe|shin|tibia|fibula|heel|plantar|thigh|leg|patella)\b",
    re.I,
)
RE_PITCHING_ARM = re.compile(
    r"\b(ucl|tommy john|elbow|flexor|shoulder|rotator|labrum|lat|forearm|bicep|biceps|tricep|triceps|"
    r"ulnar|thoracic|nerve|impingement|capsule|arm)\b",
    re.I,
)
RE_EXCLUDED_LIST = re.compile(
    r"\b(paternity|bereavement|restricted|suspended|suspension|military|temporarily inactive|family medical)\b",
    re.I,
)
RE_IL_MENTION = re.compile(r"\b(injured list|disabled list)\b", re.I)
RE_PLACEMENT = re.compile(r"\bplaced\b.*\b(injured list|disabled list)\b", re.I)
RE_TRANSFER = re.compile(r"\btransferred\b.*\b(injured list|disabled list)\b", re.I)
RE_ACTIVATION = re.compile(r"\b(activated|reinstated)\b.*\b(injured list|disabled list)\b", re.I)
RE_60DAY = re.compile(r"\b60-day\b", re.I)


def classify_taxonomy(desc: str):
    return {
        "hitting_power": bool(RE_HITTING_POWER.search(desc)),
        "lower_body": bool(RE_LOWER_BODY.search(desc)),
        "pitching_arm": bool(RE_PITCHING_ARM.search(desc)),
    }


def merge_intervals(intervals):
    """Merge overlapping/adjacent (start_date, end_date) inclusive intervals and return total days & max stint."""
    if not intervals:
        return 0, 0, []
    sorted_iv = sorted(intervals, key=lambda x: (x[0], x[1]))
    merged = [list(sorted_iv[0])]
    for s, e in sorted_iv[1:]:
        if s <= merged[-1][1] + timedelta(days=1):
            if e > merged[-1][1]:
                merged[-1][1] = e
        else:
            merged.append([s, e])
    lengths = [(e - s).days + 1 for s, e in merged]
    return sum(lengths), max(lengths), merged


def main():
    parser = argparse.ArgumentParser(description="Scrape MLB Stats API IL/DL stints (2015+).")
    parser.add_argument("--year", type=int, default=None, help="Incremental upsert for a single season YYYY.")
    parser.add_argument("--start-year", type=int, default=2015, help="Start season for full scrape (default: 2015).")
    parser.add_argument("--end-year", type=int, default=date.today().year, help="End season for full scrape.")
    args = parser.parse_args()

    t0 = time.time()
    incremental = args.year is not None
    years = [args.year] if incremental else list(range(args.start_year, args.end_year + 1))

    mlb_team_ids, season_windows = fetch_mlb_metadata(years)
    print(f"Loaded {len(mlb_team_ids)} MLB team IDs and {len(season_windows)} season windows ({min(years)}-{max(years)}).")

    # Build monthly chunks: Feb through Nov for each requested year
    today = date.today()
    months = []
    for yr in years:
        max_mo = min(11, today.month) if yr == today.year else 11
        for mo in range(2, max_mo + 1):
            months.append((yr, mo))

    all_events = []
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(fetch_month, yr, mo): (yr, mo) for yr, mo in months}
        for fut in as_completed(futs):
            txs = fut.result()
            for t in txs:
                if t.get("typeCode") != "SC":
                    continue
                to_id = (t.get("toTeam") or {}).get("id")
                from_id = (t.get("fromTeam") or {}).get("id")
                if (to_id not in mlb_team_ids) and (from_id not in mlb_team_ids):
                    continue
                desc = str(t.get("description") or "")
                if not RE_IL_MENTION.search(desc):
                    continue
                if RE_EXCLUDED_LIST.search(desc):
                    continue
                person = t.get("person") or {}
                pid = person.get("id")
                if not pid:
                    continue
                eff_s = t.get("effectiveDate") or t.get("date")
                if not eff_s:
                    continue
                try:
                    eff_d = date.fromisoformat(eff_s[:10])
                except Exception:
                    continue
                ev_type = None
                if RE_ACTIVATION.search(desc):
                    ev_type = "ACT"
                elif RE_TRANSFER.search(desc):
                    ev_type = "XFER"
                elif RE_PLACEMENT.search(desc):
                    ev_type = "PLACE"
                else:
                    continue
                all_events.append({
                    "mlbam_id": int(pid),
                    "player_name": str(person.get("fullName") or ""),
                    "Season": eff_d.year,
                    "eff_date": eff_d,
                    "ev_type": ev_type,
                    "is_60day": bool(RE_60DAY.search(desc)),
                    "desc": desc,
                })

    print(f"Fetched {len(all_events)} MLB IL/DL events in {time.time() - t0:.1f}s.")
    ev_df = pd.DataFrame(all_events).drop_duplicates(
        subset=["mlbam_id", "Season", "eff_date", "ev_type", "desc"]
    )
    # Sort so PLACE < XFER < ACT on the same date
    order_map = {"PLACE": 0, "XFER": 1, "ACT": 2}
    ev_df["_ord"] = ev_df["ev_type"].map(order_map)
    ev_df = ev_df.sort_values(["mlbam_id", "Season", "eff_date", "_ord"])

    rows = []
    for (pid, yr), grp in ev_df.groupby(["mlbam_id", "Season"]):
        if yr not in season_windows:
            continue
        reg_start, reg_end = season_windows[yr]
        pname = grp["player_name"].iloc[-1]

        # Build raw stints: pair PLACE (or orphan XFER) with next ACT (or reg_end)
        stints = []  # list of dicts: {start, end, is_60, descs, activated_early}
        cur_stint = None
        sept20 = date(yr, 9, 20)
        for _, r in grp.iterrows():
            d = r["eff_date"]
            et = r["ev_type"]
            desc = r["desc"]
            is60 = bool(r["is_60day"])
            if et == "PLACE":
                if cur_stint is None:
                    cur_stint = {"start": d, "end": None, "is_60": is60, "descs": [desc], "act_date": None}
                else:
                    # Already on IL; merge description/60-day flag
                    cur_stint["is_60"] = cur_stint["is_60"] or is60
                    cur_stint["descs"].append(desc)
            elif et == "XFER":
                if cur_stint is None:
                    cur_stint = {"start": d, "end": None, "is_60": is60, "descs": [desc], "act_date": None}
                else:
                    cur_stint["is_60"] = cur_stint["is_60"] or is60
                    cur_stint["descs"].append(desc)
            elif et == "ACT":
                if cur_stint is not None:
                    cur_stint["end"] = d - timedelta(days=1)
                    cur_stint["act_date"] = d
                    cur_stint["descs"].append(desc)
                    stints.append(cur_stint)
                    cur_stint = None
                else:
                    # Activation without prior placement in same calendar year (e.g. carried over from Feb/prior yr)
                    stints.append({
                        "start": reg_start,
                        "end": d - timedelta(days=1),
                        "is_60": is60,
                        "descs": [desc],
                        "act_date": d,
                    })

        if cur_stint is not None:
            # Clamp open in-progress stints to today if scraping an active season
            cur_stint["end"] = min(reg_end, today) if yr == today.year else reg_end
            stints.append(cur_stint)

        # Clamp every stint strictly to [reg_start, reg_end]
        clamped_all = []
        clamped_hp = []
        clamped_lb = []
        clamped_pa = []
        had_60 = False
        ret_mid = False
        all_descs = []

        for st in stints:
            s = max(st["start"], reg_start)
            e = min(st["end"], reg_end)
            if e < s:
                # Stint was entirely in offseason / spring training before Opening Day or after reg_end
                continue
            clamped_all.append((s, e))
            if st["is_60"]:
                had_60 = True
            if st["act_date"] is not None and reg_start <= st["act_date"] < sept20:
                ret_mid = True
            st_desc = " | ".join(st["descs"])
            all_descs.append(st_desc)
            tax = classify_taxonomy(st_desc)
            if tax["hitting_power"]:
                clamped_hp.append((s, e))
            if tax["lower_body"]:
                clamped_lb.append((s, e))
            if tax["pitching_arm"]:
                clamped_pa.append((s, e))

        if not clamped_all:
            continue

        tot_days, max_days, merged_all = merge_intervals(clamped_all)
        hp_days, _, _ = merge_intervals(clamped_hp)
        lb_days, _, _ = merge_intervals(clamped_lb)
        pa_days, _, _ = merge_intervals(clamped_pa)

        rows.append({
            "mlbam_id": int(pid),
            "player_name": pname,
            "Season": int(yr),
            "il_days_total": int(tot_days),
            "max_stint_days": int(max_days),
            "n_il_stints": int(len(merged_all)),
            "had_60day_il": bool(had_60),
            "hitting_power_il_days": int(hp_days),
            "lower_body_il_days": int(lb_days),
            "pitching_arm_il_days": int(pa_days),
            "returned_midseason": bool(ret_mid),
            "injury_descriptions": " || ".join(all_descs),
        })

    new_df = pd.DataFrame(rows)
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    if incremental and os.path.exists(OUT_PATH):
        existing = pd.read_csv(OUT_PATH)
        existing = existing[existing["Season"] != args.year]
        out_df = pd.concat([existing, new_df], ignore_index=True)
    else:
        out_df = new_df
    out_df = out_df.sort_values(["Season", "il_days_total"], ascending=[True, False])
    out_df.to_csv(OUT_PATH, index=False)
    print(f"\nSaved {len(out_df)} player-season IL records ({out_df['Season'].min()}-{out_df['Season'].max()}) to {OUT_PATH} in {time.time() - t0:.1f}s")
    if incremental:
        print(f"  Upserted {len(new_df)} IL records for Season {args.year}.")
    else:
        print("\nCounts by Season:")
        print(out_df.groupby("Season").agg(players=("mlbam_id", "count"), mean_days=("il_days_total", "mean"), n_60d=("had_60day_il", "sum")).to_string())

    # Verification: 2024-2026 IL records for the 6 named players
    print("\n=== VERIFICATION: 2024-2026 PARSED IL RECORDS ===")
    targets = ["Roman Anthony", "Cal Raleigh", "Ronald Acuña Jr.", "Yordan Alvarez", "Corbin Carroll", "Mike Trout"]
    sub = out_df[(out_df["Season"] >= 2024) & (out_df["player_name"].isin(targets))].sort_values(["player_name", "Season"])
    for nm in targets:
        p_sub = sub[sub["player_name"] == nm]
        if p_sub.empty:
            print(f"  {nm}: 0 IL stints in 2024-2026")
            continue
        for _, r in p_sub.iterrows():
            print(
                f"  {r['player_name']:18s} {r['Season']} | days={r['il_days_total']:3d} (max={r['max_stint_days']:3d}, n={r['n_il_stints']}) "
                f"| 60d={str(r['had_60day_il']):5s} | hp={r['hitting_power_il_days']:3d} lb={r['lower_body_il_days']:3d} "
                f"ret_mid={str(r['returned_midseason']):5s} | {r['injury_descriptions'][:110]}"
            )


if __name__ == "__main__":
    main()
