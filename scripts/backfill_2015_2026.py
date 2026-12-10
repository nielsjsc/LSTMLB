"""
Phase 2 Backfill: Rebuild 2015-2026 MLB, Baseball Savant, MiLB, and Prospect
mlbam_id datasets natively from official MLB endpoints (zero FanGraphs).

Steps:
  1. For each year in 2015..2026:
     - scrape_statcast(year)  -> 9 Baseball Savant CSVs (incl. baserunning_run_value)
     - scrape_standard_stats(year) -> MLB batting, pitching, fielding + team_splits
     - scrape_milb_stats(year) -> MiLB_Hitters.csv & MiLB_Pitchers.csv (full counting + rate)
  2. Assemble unified mlb_{batting,pitching,fielding}_data_*_2025.csv by concatenating
     the frozen 1950-2014 mlbam_id archive with the freshly scraped 2015-2026 seasons.
  3. Assemble cumulative 2015-2026 Statcast CSVs (incl. statcast_baserunning_run_value.csv).
  4. Run data/historic_mlb/join_statcast_data.py (pure mlbam_id join).
  5. Add explicit integer `mlbam_id` column to all data/prospect_data/prospects_*.csv.
"""
from __future__ import annotations

import logging
import re
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
if str(ROOT / "auto_train_models") not in sys.path:
    sys.path.insert(0, str(ROOT / "auto_train_models"))

from scrapers.daily.ingest import (
    CURRENT_SEASON_DIR,
    DATA_DIR,
    MILB_DIR,
    STATCAST_DIR,
    scrape_milb_stats,
    scrape_standard_stats,
    scrape_statcast,
)
from scrapers.daily.merge import STATCAST_FILES, STATCAST_YEAR_RANGE, rejoin_statcast

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("backfill_2015_2026")

ARCHIVE_DIR = DATA_DIR / "archive_1950_2014"
HISTORIC_DIR = DATA_DIR / "historic_mlb"
PROSPECT_DIR = DATA_DIR / "prospect_data"

YEARS = list(range(2015, 2027))


def scrape_all_years(years: list[int]) -> None:
    # Start fresh for MiLB_Hitters / MiLB_Pitchers so zero legacy FanGraphs/sa rows remain
    first_milb = True
    for yr in years:
        logger.info("=" * 64)
        logger.info("BACKFILL YEAR %d", yr)
        logger.info("=" * 64)
        scrape_statcast(yr)
        scrape_standard_stats(yr)
        scrape_milb_stats(yr, overwrite_all=first_milb)
        first_milb = False


def assemble_master_mlb_files(years: list[int]) -> None:
    logger.info("=== Assembling 1950-2026 Master MLB CSVs (100%% mlbam_id) ===")
    specs = [
        ("batting", ARCHIVE_DIR / "mlb_batting_1950_2014.csv", HISTORIC_DIR / "mlb_batting_data_1950_2025.csv", "mlb_batting_data_{y}_{y}.csv"),
        ("pitching", ARCHIVE_DIR / "mlb_pitching_1950_2014.csv", HISTORIC_DIR / "mlb_pitching_data_1950_2025.csv", "mlb_pitching_data_{y}_{y}.csv"),
        ("fielding", ARCHIVE_DIR / "mlb_fielding_2000_2014.csv", HISTORIC_DIR / "mlb_fielding_data_2000_2025.csv", "mlb_fielding_data_{y}_{y}.csv"),
    ]
    for name, arch_path, out_path, pat in specs:
        frames = [pd.read_csv(arch_path, low_memory=False)]
        for yr in years:
            p = CURRENT_SEASON_DIR / pat.format(y=yr)
            if p.exists():
                frames.append(pd.read_csv(p, low_memory=False))
            else:
                logger.warning("  Missing %s", p.name)
        merged = pd.concat(frames, ignore_index=True, sort=False)
        merged = merged.drop(columns=["IDfg"], errors="ignore")
        merged["mlbam_id"] = pd.to_numeric(merged["mlbam_id"], errors="coerce")
        merged = merged.dropna(subset=["mlbam_id"]).copy()
        merged["mlbam_id"] = merged["mlbam_id"].astype(int)
        # Put mlbam_id first
        cols = ["mlbam_id"] + [c for c in merged.columns if c != "mlbam_id"]
        merged = merged[cols]
        merged.to_csv(out_path, index=False)
        logger.info(
            "  ✓ %s -> %s (%d rows, %d players, seasons %d-%d)",
            name, out_path.name, len(merged), merged["mlbam_id"].nunique(),
            int(merged["Season"].min()), int(merged["Season"].max()),
        )


def assemble_cumulative_statcast(years: list[int]) -> None:
    logger.info("=== Assembling 2015-2026 Cumulative Statcast CSVs ===")
    for name, (stem, year_col) in STATCAST_FILES.items():
        frames = []
        for yr in years:
            p = STATCAST_DIR / f"{stem}_{yr}_{yr}.csv"
            if not p.exists():
                continue
            df = pd.read_csv(p, low_memory=False)
            if name == "fielding_run_value":
                df = df.rename(columns={
                    "fielding_runs_prevented": "total_runs",
                    "outs_above_average": "range_runs",
                })
            if year_col not in df.columns:
                df[year_col] = yr
            frames.append(df)
        if not frames:
            logger.warning("  No files found for statcast %s", name)
            continue
        out_path = (
            STATCAST_DIR / f"{stem}.csv"
            if name == "baserunning"
            else STATCAST_DIR / f"{stem}_{STATCAST_YEAR_RANGE}.csv"
        )
        out = pd.concat(frames, ignore_index=True, sort=False)
        out.to_csv(out_path, index=False)
        logger.info("  ✓ %s -> %s (%d rows)", name, out_path.name, len(out))


def backfill_prospect_mlbam_ids() -> None:
    logger.info("=== Adding explicit mlbam_id column to data/prospect_data/prospects_*.csv ===")
    url_rx = re.compile(r"-(\d{5,7})(?:$|[/?#])")
    for p in sorted(PROSPECT_DIR.glob("prospects_*.csv")):
        df = pd.read_csv(p, low_memory=False)
        if "prospect_url" not in df.columns:
            continue
        def _extract(u):
            if pd.isna(u):
                return pd.NA
            m = url_rx.search(str(u).strip())
            return int(m.group(1)) if m else pd.NA
        extracted = df["prospect_url"].apply(_extract)
        if "mlbam_id" in df.columns:
            df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce").fillna(extracted)
        else:
            df.insert(0, "mlbam_id", extracted)
        df["mlbam_id"] = pd.to_numeric(df["mlbam_id"], errors="coerce").astype("Int64")
        df.to_csv(p, index=False)
        logger.info("  ✓ %s: %d / %d rows with mlbam_id", p.name, int(df["mlbam_id"].notna().sum()), len(df))


def main() -> None:
    scrape_all_years(YEARS)
    assemble_master_mlb_files(YEARS)
    assemble_cumulative_statcast(YEARS)
    ok = rejoin_statcast()
    if not ok:
        raise RuntimeError("rejoin_statcast() failed!")
    backfill_prospect_mlbam_ids()
    logger.info("PHASE 2 BACKFILL COMPLETE!")


if __name__ == "__main__":
    main()
