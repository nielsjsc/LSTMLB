"""
One-time migration: Freeze 1950-2014 historical MLB Batting, Pitching, and
Fielding archives and convert their primary player key from IDfg -> mlbam_id
using the local Chadwick Bureau Register (data/register/data/people-*.csv).

Also backs up the original FanGraphs-sourced CSVs to
data/backups/pre_mlbam_migration/ before any files are overwritten.
"""
from __future__ import annotations

import glob
import shutil
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
ARCHIVE_DIR = DATA / "archive_1950_2014"
BACKUP_DIR = DATA / "backups" / "pre_mlbam_migration"


def load_chadwick_fg_to_mlbam() -> dict[str, int]:
    reg_files = sorted(glob.glob(str(DATA / "register" / "data" / "people-*.csv")))
    if not reg_files:
        raise FileNotFoundError("Chadwick Register files not found in data/register/data/")
    frames = [
        pd.read_csv(f, usecols=["key_mlbam", "key_fangraphs"], low_memory=False)
        for f in reg_files
    ]
    reg = pd.concat(frames, ignore_index=True).dropna(subset=["key_mlbam", "key_fangraphs"])
    return dict(
        zip(
            reg["key_fangraphs"].astype(int).astype(str),
            reg["key_mlbam"].astype(int),
        )
    )


def backup_originals() -> None:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    targets = [
        DATA / "historic_mlb" / "mlb_batting_data_1950_2025_with_statcast.csv",
        DATA / "historic_mlb" / "mlb_pitching_data_1950_2025_with_statcast.csv",
        DATA / "historic_mlb" / "mlb_fielding_data_2000_2025_with_statcast.csv",
        DATA / "MiLB" / "MiLB_Hitters.csv",
        DATA / "MiLB" / "MiLB_Pitchers.csv",
    ]
    for src in targets:
        if src.exists():
            dst = BACKUP_DIR / src.name
            if not dst.exists():
                shutil.copy2(src, dst)
                print(f"Backed up {src.name} -> {dst}")
            else:
                print(f"Backup already exists: {dst}")


def convert_archive(
    src_path: Path,
    dst_path: Path,
    fg_to_mlb: dict[str, int],
    max_season: int = 2014,
) -> None:
    df = pd.read_csv(src_path, low_memory=False)
    df = df[df["Season"] <= max_season].copy()

    # Map IDfg -> mlbam_id
    id_str = df["IDfg"].astype(str).str.replace(r"\.0$", "", regex=True)
    df["mlbam_id"] = id_str.map(fg_to_mlb)

    unmapped = df["mlbam_id"].isna().sum()
    if unmapped > 0:
        print(f"WARNING: {unmapped} unmapped rows in {src_path.name} — dropping")
        df = df.dropna(subset=["mlbam_id"]).copy()

    df["mlbam_id"] = df["mlbam_id"].astype(int)
    df = df.drop(columns=["IDfg"], errors="ignore")

    # Place mlbam_id as first column
    cols = ["mlbam_id"] + [c for c in df.columns if c != "mlbam_id"]
    df = df[cols]

    # Drop duplicate (mlbam_id, Season, Pos/Team) if any
    ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
    df.to_csv(dst_path, index=False)
    print(
        f"Wrote {dst_path.name}: {len(df):,} rows, "
        f"{df['mlbam_id'].nunique():,} unique players, "
        f"seasons {int(df['Season'].min())}-{int(df['Season'].max())}"
    )


def main() -> None:
    backup_originals()
    fg_to_mlb = load_chadwick_fg_to_mlbam()
    print(f"Loaded {len(fg_to_mlb):,} Chadwick fg -> mlbam mappings.")

    convert_archive(
        DATA / "historic_mlb" / "mlb_batting_data_1950_2025_with_statcast.csv",
        ARCHIVE_DIR / "mlb_batting_1950_2014.csv",
        fg_to_mlb,
    )
    convert_archive(
        DATA / "historic_mlb" / "mlb_pitching_data_1950_2025_with_statcast.csv",
        ARCHIVE_DIR / "mlb_pitching_1950_2014.csv",
        fg_to_mlb,
    )
    convert_archive(
        DATA / "historic_mlb" / "mlb_fielding_data_2000_2025_with_statcast.csv",
        ARCHIVE_DIR / "mlb_fielding_2000_2014.csv",
        fg_to_mlb,
    )
    print("Phase 1 complete!")


if __name__ == "__main__":
    main()
