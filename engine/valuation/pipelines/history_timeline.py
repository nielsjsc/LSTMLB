"""
Historical Values — Unified Trade-Value Timeline Generator (V2)
===============================================================

Combines three V2 sources into `data/generated/value_by_year/trade_value_history.csv`:
  1. **Unified Prospect Valuations** (`prospect_values.csv` — pre-debut prospects only!)
  2. **V2 Monte Carlo Surplus Snapshots** (`surplus_2014..2026.csv` + `_eoy` + live `2026`)
  3. **Spotrac Contract & Trade Events** (`spotrac_transactions.csv`)

Output Schema (`snake_case`):
    `mlbam_id, fg_id, player_name, date, year, value, value_p10, value_p90,
     value_type, transaction_type, label, years_control, projected_war,
     projected_salary, war_per_year`
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd

from engine.projections.name_utils import name_key as _normalise_name
from engine.valuation.config import CURRENT_YEAR, Config, logger
from engine.valuation.dollar_valuation import calculate_production_value
from engine.valuation.prospect_valuation import generate_prospect_values

SURPLUS_DIR = Config.Paths.SURPLUS_DIR
OUTPUT_FILE = Config.Paths.TRADE_VALUE_HISTORY_FILE
PROSPECT_VALUES_FILE = Config.Paths.PROSPECT_VALUES_FILE
ROSTER_FILE = Config.Paths.DATA_DIR / "active_roster" / "current_rosters.csv"
PLAYER_VALUES_FILE = Config.Paths.PLAYER_VALUES_FILE
SPOTRAC_TRANSACTIONS_FILE = Config.Paths.SPOTRAC_TRANSACTIONS_FILE
SNAPSHOT_DIR = Config.Paths.OUTPUT_DIR / "snapshots"

_ZERO_VALUE_TYPES = {"elected_fa", "released", "designated", "non_tendered", "opt_out", "option_declined", "minor_league"}


def _clean_spotrac_desc(desc: str) -> str:
    """Fix missing spaces in scraped Spotrac HTML descriptions (e.g. 'withJosh BellforMacKenzie Gore')."""
    if not desc:
        return ""
    s = desc.strip()
    # Add space after commas missing one
    s = re.sub(r",(?!\s)", ", ", s)
    # Add space before/after glued 'with', 'for', 'and' around capitalized names
    s = re.sub(r"\b(with|for|and)([A-Z])", r"\1 \2", s)
    s = re.sub(r"([a-z])(for|and|with)([A-Z])", r"\1 \2 \3", s)
    s = re.sub(r"\s{2,}", " ", s)
    return s.strip()


def _build_name_maps(
    player_values: Optional[pd.DataFrame],
) -> tuple[dict[int, str], dict[str, int]]:
    """Return `(mlbam_to_name, name_key_to_mlbam)`."""
    mlb_to_name: dict[int, str] = {}
    name_to_mlb: dict[str, int] = {}

    # Seed from historic MLB batting/pitching + active roster
    for src, id_c, nm_c in (
        (Config.Paths.HISTORIC_BATTING_FILE_CLASSIC, "mlbam_id", "Name"),
        (Config.Paths.HISTORIC_PITCHING_FILE_CLASSIC, "mlbam_id", "Name"),
        (ROSTER_FILE, "mlbam_id", "name"),
    ):
        if src.exists():
            try:
                df = pd.read_csv(src, usecols=[id_c, nm_c], low_memory=False).dropna()
                df = df.drop_duplicates(id_c, keep="last")
                for m, nm in zip(df[id_c], df[nm_c]):
                    try:
                        mid = int(float(m))
                    except (TypeError, ValueError):
                        continue
                    nms = str(nm).strip()
                    if nms:
                        mlb_to_name[mid] = nms
                        nk = _normalise_name(nms)
                        if nk:
                            name_to_mlb[nk] = mid
            except Exception:
                pass

    if player_values is not None and not player_values.empty:
        mlb_col = "mlbam_id" if "mlbam_id" in player_values.columns else "mlb_id"
        nm_col = "player_name" if "player_name" in player_values.columns else (
            "Player_Name" if "Player_Name" in player_values.columns else "name"
        )
        sub = player_values.dropna(subset=[mlb_col]).drop_duplicates(mlb_col)
        for _, r in sub.iterrows():
            mid = int(r[mlb_col])
            nm = str(r.get(nm_col, "")).strip()
            if nm:
                mlb_to_name[mid] = nm
                nk = _normalise_name(nm)
                if nk:
                    name_to_mlb[nk] = mid

    return mlb_to_name, name_to_mlb


# =============================================================================
# 1. Prospect Timeline (`prospect_values.csv`)
# =============================================================================

def build_prospect_timeline(player_values: Optional[pd.DataFrame]) -> pd.DataFrame:
    """Build pre-debut prospect timeline entries directly from `prospect_values.csv`."""
    if not PROSPECT_VALUES_FILE.exists():
        generate_prospect_values()
    if not PROSPECT_VALUES_FILE.exists():
        return pd.DataFrame()

    pv_df = pd.read_csv(PROSPECT_VALUES_FILE, low_memory=False)
    mlb_to_name, _ = _build_name_maps(player_values)

    pre_debut = pv_df[pv_df["mlbam_id"].notna()].copy()

    rows: list[dict] = []
    for _, p in pre_debut.iterrows():
        mid = int(p["mlbam_id"])
        val = float(p.get("trade_value", 0) or 0)
        if val <= 0:
            continue

        yr = int(p["year"])
        fv_str = str(p.get("fv") or "?").replace(".0", "")
        label_parts = [f"FV {fv_str}"]
        if pd.notna(p.get("top_100")):
            label_parts.append(f"#{int(p['top_100'])}")

        rows.append({
            "mlbam_id": mid,
            "player_name": mlb_to_name.get(mid, str(p.get("player_name", ""))),
            "date": f"{yr}-03-01",
            "year": yr,
            "value": round(val),
            "value_p10": round(float(p["trade_value_p10"])) if pd.notna(p.get("trade_value_p10")) else pd.NA,
            "value_p90": round(float(p["trade_value_p90"])) if pd.notna(p.get("trade_value_p90")) else pd.NA,
            "value_type": "prospect",
            "transaction_type": pd.NA,
            "label": ", ".join(label_parts),
            "years_control": pd.NA,
            "projected_war": pd.NA,
            "projected_salary": pd.NA,
            "war_per_year": pd.NA,
        })

    result = pd.DataFrame(rows)
    if not result.empty:
        result = result.sort_values("value", ascending=False).drop_duplicates(["mlbam_id", "year"])
    logger.info("Built %d pre-debut prospect timeline entries", len(result))
    return result


# =============================================================================
# 2. MLB Surplus Timeline (`surplus_*.csv` + `player_values_complete.csv`)
# =============================================================================

def _load_surplus_files() -> tuple[dict[int, pd.DataFrame], dict[int, pd.DataFrame]]:
    reg_by_yr: dict[int, pd.DataFrame] = {}
    eoy_by_yr: dict[int, pd.DataFrame] = {}
    if not SURPLUS_DIR.exists():
        return reg_by_yr, eoy_by_yr

    for path in sorted(SURPLUS_DIR.glob("surplus_*.csv")):
        try:
            parts = path.stem.split("_")
            yr = int(parts[1])
            is_eoy = len(parts) > 2 and parts[2] == "eoy"
            df = pd.read_csv(path, low_memory=False)
            if is_eoy:
                eoy_by_yr[yr] = df
            else:
                reg_by_yr[yr] = df
        except Exception as exc:
            logger.warning("Failed to load %s: %s", path.name, exc)
    return reg_by_yr, eoy_by_yr


def build_mlb_timeline(
    player_values: Optional[pd.DataFrame],
    current_anchor_date: Optional[str] = None,
) -> pd.DataFrame:
    surplus_by_year, surplus_eoy_by_year = _load_surplus_files()
    mlb_to_name, _ = _build_name_maps(player_values)

    rows: list[dict] = []

    def _process_sdf(sdf: pd.DataFrame, date_str: str, year_val: int) -> None:
        nm_col = "player_name" if "player_name" in sdf.columns else "Name"
        yrs_col = "years_control" if "years_control" in sdf.columns else "years_of_control"
        war_col = "control_war" if "control_war" in sdf.columns else "total_future_WAR"
        sal_col = "control_salary_cost" if "control_salary_cost" in sdf.columns else "total_future_salary"

        for _, pr in sdf.iterrows():
            mid = None
            if pd.notna(pr.get("mlbam_id")):
                try:
                    mid = int(pr["mlbam_id"])
                except (TypeError, ValueError):
                    mid = None
            if mid is None:
                continue

            tv = pr.get("trade_value", np.nan)
            if pd.isna(tv):
                continue

            yrs_ctrl = float(pr.get(yrs_col, 0) or 0)
            total_war = float(pr.get(war_col, 0) or 0)
            total_sal = float(pr.get(sal_col, 0) or 0)
            if total_war <= 0 and float(tv) == 0:
                continue

            war_per_yr = total_war / yrs_ctrl if yrs_ctrl > 0 else 0.0
            label = (
                f"{round(yrs_ctrl)}yr control, {total_war:.1f} WAR"
                if yrs_ctrl > 0
                else f"{total_war:.1f} WAR projected"
            )

            rows.append({
                "mlbam_id": mid,
                "player_name": mlb_to_name.get(mid, str(pr.get(nm_col, ""))),
                "date": date_str,
                "year": year_val,
                "value": round(float(tv)),
                "value_p10": round(float(pr["trade_value_p10"])) if pd.notna(pr.get("trade_value_p10")) else pd.NA,
                "value_p90": round(float(pr["trade_value_p90"])) if pd.notna(pr.get("trade_value_p90")) else pd.NA,
                "value_type": "mlb_surplus",
                "transaction_type": pd.NA,
                "label": label,
                "years_control": round(yrs_ctrl, 1),
                "projected_war": round(total_war, 1),
                "projected_salary": round(total_sal),
                "war_per_year": round(war_per_yr, 2),
            })

    for snap_year in sorted(surplus_by_year):
        if snap_year <= CURRENT_YEAR:
            _process_sdf(surplus_by_year[snap_year], f"{snap_year}-04-01", snap_year)

    for snap_year in sorted(surplus_eoy_by_year):
        eoy_year = snap_year - 1
        if Config.History.CUTOFF_START <= eoy_year < CURRENT_YEAR:
            _process_sdf(surplus_eoy_by_year[snap_year], f"{eoy_year}-10-01", eoy_year)

    # Current-year monthly snapshots from `snapshots/YYYY-MM.csv` (deduped per month)
    snapshot_frames: list[tuple[str, pd.DataFrame]] = []
    if SNAPSHOT_DIR.is_dir():
        monthly_files: dict[str, Path] = {}
        for snap_file in sorted(SNAPSHOT_DIR.glob("*.csv")):
            m = re.match(r"^(\d{4}-\d{2})(?:-\d{2})?\.csv$", snap_file.name)
            if not m:
                continue
            month_key = m.group(1)
            if not month_key.startswith(f"{CURRENT_YEAR}-"):
                continue
            monthly_files[month_key] = snap_file  # sorted order keeps latest file per month
        for month_key, snap_file in sorted(monthly_files.items()):
            try:
                snapshot_frames.append((f"{month_key}-01", pd.read_csv(snap_file, low_memory=False)))
            except Exception as exc:
                logger.warning("Failed to load snapshot %s: %s", snap_file.name, exc)

    if not snapshot_frames and player_values is not None and not player_values.empty:
        from datetime import date as _date
        fallback_date = current_anchor_date or f"{_date.today().strftime('%Y-%m')}-01"
        snapshot_frames.append((fallback_date, player_values))

    for snap_date, snap_df in snapshot_frames:
        yr_col = "year" if "year" in snap_df.columns else "Year"
        mlb_col = "mlbam_id" if "mlbam_id" in snap_df.columns else "mlb_id"
        nm_col = "player_name" if "player_name" in snap_df.columns else "Player_Name"

        pv = snap_df[
            (snap_df[yr_col] == CURRENT_YEAR)
            & snap_df[mlb_col].notna()
            & snap_df["trade_value"].notna()
        ].copy()

        for _, row in pv.iterrows():
            mid = int(row[mlb_col])
            yrs = float(row.get("years_control", 0) or 0)
            cwar = float(row.get("control_war", row.get("total_future_war", 0)) or 0)
            csal = float(row.get("control_salary_cost", row.get("total_contract", 0)) or 0)
            wpy = cwar / yrs if yrs > 0 else 0.0
            label = f"{round(yrs)}yr control, {cwar:.1f} WAR" if yrs > 0 else f"{cwar:.1f} WAR projected"

            rows.append({
                "mlbam_id": mid,
                "player_name": row[nm_col],
                "date": snap_date,
                "year": CURRENT_YEAR,
                "value": round(float(row["trade_value"])),
                "value_p10": round(float(row["trade_value_p10"])) if pd.notna(row.get("trade_value_p10")) else pd.NA,
                "value_p90": round(float(row["trade_value_p90"])) if pd.notna(row.get("trade_value_p90")) else pd.NA,
                "value_type": "mlb_surplus",
                "transaction_type": pd.NA,
                "label": label,
                "years_control": round(yrs, 1),
                "projected_war": round(cwar, 1),
                "projected_salary": round(csal),
                "war_per_year": round(wpy, 2),
            })

    result = pd.DataFrame(rows)
    if not result.empty:
        result = result.sort_values("value", ascending=False).drop_duplicates(["mlbam_id", "date"], keep="first")
    logger.info("Built %d MLB surplus timeline entries", len(result))
    return result


# =============================================================================
# 3. Spotrac Transaction Overlay & Monthly Interpolation
# =============================================================================

_PRE_ARB_SALARY_RE = re.compile(r"Signed a 1 year \$[\d,]+(?:k|K)?\s+contract with", re.IGNORECASE)
_KEEP_OTHER_PATTERNS = re.compile(
    r"non.?tendered|option\s+for|player\s+option|termination\s+option|opted?\s+out",
    re.IGNORECASE,
)


def _build_cots_lookup(name_to_mlb: dict[str, int]) -> dict[tuple[int, int], dict]:
    lookup: dict[tuple[int, int], dict] = {}
    cots_dir = Config.Paths.COTS_BY_YEAR_DIR
    if not cots_dir.exists():
        return lookup

    for cots_file in sorted(cots_dir.glob("*.csv")):
        try:
            year = int(cots_file.stem)
            cots = pd.read_csv(cots_file, low_memory=False)
            if "player" not in cots.columns or "years_of_control" not in cots.columns:
                continue
            for _, row in cots.iterrows():
                nk = _normalise_name(str(row.get("player", "")))
                yoc = row.get("years_of_control")
                svc = row.get("service_time")
                if not nk or pd.isna(yoc):
                    continue
                mid = name_to_mlb.get(nk)
                if mid:
                    lookup[(mid, year)] = {
                        "years_control": int(float(yoc)),
                        "service_time": float(svc) if pd.notna(svc) else 0.0,
                    }
        except Exception:
            continue
    return lookup


_STEP_ANCHOR_TYPES = {
    "extension", "fa_signing", "signing",
    "opt_out", "non_tendered", "released", "designated", "option_declined",
}
_CONTRACT_TXN_TYPES = _STEP_ANCHOR_TYPES | {"elected_fa"}
_FLAT_SYNC_COLS = (
    "value", "value_p10", "value_p90", "label",
    "years_control", "projected_war", "projected_salary", "war_per_year",
)


def _is_in_season(dt: pd.Timestamp) -> bool:
    """Return True for regular-season dates Apr 2 through Sep 30."""
    return (dt.month == 4 and dt.day >= 2) or (5 <= dt.month <= 9)


def _enforce_flat_offseasons(
    df: pd.DataFrame,
    contract_txn_offseasons: Optional[set[tuple[int, int]]] = None,
) -> pd.DataFrame:
    """Lock clean offseason `YYYY-10-01 -> (YYYY+1)-04-01` pairs to identical values.

    When a player has NO contract-altering transaction in `(Y-10-01, (Y+1)-04-01]`,
    their `Y-10-01` snapshot is locked to `(Y+1)-04-01` (`surplus_{Y+1}.csv`), and
    any non-contract row (e.g., an offseason trade) between them is snapped to that
    same flat value — guaranteeing 0.0% offseason drift with zero games played.
    """
    if df.empty:
        return df

    out = df.copy()
    has_txn_col = "transaction_type" in out.columns
    updated = 0

    for mid, grp in out.groupby("mlbam_id", sort=False):
        mlb_rows = grp[grp["value_type"] == "mlb_surplus"]
        if mlb_rows.empty:
            continue
        date_to_idx: dict[str, int] = {}
        for idx, d in zip(mlb_rows.index, mlb_rows["date"]):
            ds = str(d)
            if ds.endswith("-10-01") or ds.endswith("-04-01"):
                # Keep non-transaction snapshot row if duplicate date exists
                if ds not in date_to_idx or (has_txn_col and pd.isna(out.at[idx, "transaction_type"])):
                    date_to_idx[ds] = idx

        oct_years = sorted({int(ds[:4]) for ds in date_to_idx if ds.endswith("-10-01")})
        for yr in oct_years:
            oct_d = f"{yr}-10-01"
            apr_d = f"{yr + 1}-04-01"
            if oct_d not in date_to_idx or apr_d not in date_to_idx:
                continue

            # Check whether any contract-altering transaction occurred in (oct_d, apr_d]
            has_contract_txn = bool(contract_txn_offseasons and (int(mid), yr) in contract_txn_offseasons)
            if not has_contract_txn and has_txn_col:
                in_win = grp[(grp["date"] > oct_d) & (grp["date"] <= apr_d)]
                has_contract_txn = in_win["transaction_type"].astype(str).isin(_CONTRACT_TXN_TYPES).any()

            if has_contract_txn:
                continue

            apr_idx = date_to_idx[apr_d]
            oct_idx = date_to_idx[oct_d]
            for col in _FLAT_SYNC_COLS:
                if col in out.columns:
                    out.at[oct_idx, col] = out.at[apr_idx, col]

            # Snap any non-contract rows (e.g., offseason trades) inside (oct_d, apr_d) to the flat value
            in_between = grp[(grp["date"] > oct_d) & (grp["date"] < apr_d) & (grp["value_type"] == "mlb_surplus")]
            for b_idx in in_between.index:
                for col in ("value", "value_p10", "value_p90", "years_control", "projected_war", "projected_salary", "war_per_year"):
                    if col in out.columns:
                        out.at[b_idx, col] = out.at[apr_idx, col]
            updated += 1

    if updated:
        logger.info("Locked %d clean offseason Oct->Apr pairs to 0.0%% drift", updated)
    return out


def _build_trade_transfer_lookup() -> dict[int, list[tuple[pd.Timestamp, str, str]]]:
    """Load `(date, from_team, to_team)` per `mlbam_id` from `trades.csv` + `trade_players.csv`."""
    lookup: dict[int, list[tuple[pd.Timestamp, str, str]]] = {}
    trades_csv = Config.Paths.DATA_DIR / "transactions" / "trades.csv"
    tp_csv = Config.Paths.DATA_DIR / "transactions" / "trade_players.csv"
    if not trades_csv.exists() or not tp_csv.exists():
        return lookup
    try:
        tr = pd.read_csv(trades_csv, usecols=["trade_id", "date"], low_memory=False)
        tp = pd.read_csv(tp_csv, usecols=["trade_id", "mlbam_id", "from_team", "to_team"], low_memory=False)
        merged = tp.merge(tr, on="trade_id", how="inner")
        merged["mlbam_id"] = pd.to_numeric(merged["mlbam_id"], errors="coerce")
        merged["_dt"] = pd.to_datetime(merged["date"], errors="coerce")
        merged = merged.dropna(subset=["mlbam_id", "_dt"])
        for _, r in merged.iterrows():
            mid = int(r["mlbam_id"])
            ft = str(r.get("from_team") or "").strip().upper()
            tt = str(r.get("to_team") or "").strip().upper()
            if ft and tt:
                lookup.setdefault(mid, []).append((r["_dt"], ft, tt))
    except Exception as exc:
        logger.debug("Could not load trade transfer lookup: %s", exc)
    return lookup


def _load_cleaned_spotrac_transactions(
    player_values: Optional[pd.DataFrame],
) -> tuple[pd.DataFrame, dict[int, str], dict[str, int]]:
    """Load and classify Spotrac transactions once so pre-pass offseason locking and overlay stay in sync."""
    mlb_to_name, name_to_mlb = _build_name_maps(player_values)
    if not SPOTRAC_TRANSACTIONS_FILE.exists():
        return pd.DataFrame(), mlb_to_name, name_to_mlb

    txn = pd.read_csv(SPOTRAC_TRANSACTIONS_FILE, parse_dates=["date"], low_memory=False)
    cots_lookup = _build_cots_lookup(name_to_mlb)

    # Reclassify arb / pre-arb / minor-league / initial signings & QOs
    arb_mask = txn["transaction_type"].isin(["fa_signing", "signing"]) & txn["description"].str.contains(
        "avoiding arbitration|settling in arbitration", case=False, na=False, regex=True
    )
    txn.loc[arb_mask, "transaction_type"] = "arbitration"

    min_sal_map = Config.History.HISTORICAL_MIN_SALARY
    for idx in txn.index[txn["transaction_type"].isin(["fa_signing", "signing"])]:
        desc = str(txn.at[idx, "description"])
        ev_date = txn.at[idx, "date"]
        pname = str(txn.at[idx, "player_name"])
        try:
            ts = pd.Timestamp(ev_date)
            yr = ts.year + (1 if ts.month >= 10 else 0)
        except Exception:
            continue
        mid = name_to_mlb.get(_normalise_name(pname))
        cots_svc = cots_lookup.get((mid, yr), {}).get("service_time") if mid else None
        if cots_svc is not None:
            if cots_svc < 3.0:
                txn.at[idx, "transaction_type"] = "pre_arb"
                continue
            if cots_svc < 6.0:
                txn.at[idx, "transaction_type"] = "arbitration"
                continue
        if _PRE_ARB_SALARY_RE.search(desc):
            sal_m = re.search(r"\$([\d,]+(?:\.\d+)?)(k|K)?\s", desc)
            if sal_m:
                sval = float(sal_m.group(1).replace(",", "")) * (1000.0 if sal_m.group(2) else 1.0)
                if sval <= min_sal_map.get(yr, 800_000) * 1.5:
                    txn.at[idx, "transaction_type"] = "pre_arb"

    txn.loc[
        txn["transaction_type"].isin(["fa_signing", "signing"])
        & txn["description"].str.contains("minor league", case=False, na=False),
        "transaction_type",
    ] = "minor_league_signing"

    txn.loc[
        txn["transaction_type"].isin(["fa_signing", "signing"])
        & ~txn["description"].str.contains(r"\$", na=False, regex=True),
        "transaction_type",
    ] = "initial_signing"

    qo_ext = txn["description"].str.contains(r"extended.*Qualifying Offer", case=False, na=False, regex=True)
    qo_dec = txn["description"].str.contains(r"Declined.*Qualifying Offer", case=False, na=False, regex=True)
    txn.loc[qo_ext, "transaction_type"] = "elected_fa"
    txn = txn[~qo_dec].copy()

    skip_types = {"pre_arb", "arbitration", "option_exercised", "minor_league_signing", "initial_signing"}
    txn = txn[~txn["transaction_type"].isin(skip_types)].copy()
    txn = txn[
        ~(
            (txn["transaction_type"] == "other")
            & txn["description"].str.contains(r"exercised.*option|option\s+for", case=False, na=False, regex=True)
        )
    ].copy()
    if "other" in txn["transaction_type"].values:
        other_m = txn["transaction_type"] == "other"
        keep_o = txn.loc[other_m, "description"].str.contains(_KEEP_OTHER_PATTERNS, na=False)
        txn = txn[~(other_m & ~keep_o)].copy()

    return txn, mlb_to_name, name_to_mlb


def _find_contract_txn_offseasons(
    txn: pd.DataFrame,
    name_to_mlb: dict[str, int],
) -> set[tuple[int, int]]:
    """Return `(mlbam_id, offseason_oct_year)` for every offseason containing a contract event."""
    out: set[tuple[int, int]] = set()
    if txn.empty:
        return out
    for _, ev in txn.iterrows():
        ev_type = str(ev.get("transaction_type", ""))
        desc_l = str(ev.get("description", "") or "").lower()
        if ev_type == "other":
            if "non" in desc_l and "tender" in desc_l:
                ev_type = "non_tendered"
            elif "termination" in desc_l or "opted out" in desc_l or "opt out" in desc_l:
                ev_type = "opt_out"
        if ev_type not in _CONTRACT_TXN_TYPES:
            continue
        ev_date = pd.to_datetime(ev.get("date"), errors="coerce")
        if pd.isna(ev_date) or _is_in_season(ev_date):
            continue
        mid = name_to_mlb.get(_normalise_name(str(ev.get("player_name", ""))))
        if mid is None:
            continue
        # Offseason window is (Y-10-01, (Y+1)-04-01]
        if ev_date.month >= 10 and not (ev_date.month == 10 and ev_date.day == 1):
            out.add((mid, int(ev_date.year)))
        elif ev_date.month <= 4 and (ev_date.month < 4 or ev_date.day == 1):
            out.add((mid, int(ev_date.year) - 1))
    return out


def build_transaction_entries(
    player_values: Optional[pd.DataFrame],
    value_timeline: pd.DataFrame,
    cleaned_bundle: Optional[tuple[pd.DataFrame, dict[int, str], dict[str, int]]] = None,
) -> pd.DataFrame:
    if not SPOTRAC_TRANSACTIONS_FILE.exists() or value_timeline.empty:
        return pd.DataFrame()

    if cleaned_bundle is not None:
        txn, mlb_to_name, name_to_mlb = cleaned_bundle
    else:
        txn, mlb_to_name, name_to_mlb = _load_cleaned_spotrac_transactions(player_values)
    if txn.empty:
        return pd.DataFrame()

    trade_transfers = _build_trade_transfer_lookup()

    valid = value_timeline[value_timeline["value_type"].isin(["prospect", "mlb_surplus"])].copy()
    valid["_dt"] = pd.to_datetime(valid["date"], errors="coerce")
    valid = valid.dropna(subset=["_dt"]).sort_values("_dt")
    value_map = {int(m): g for m, g in valid.groupby("mlbam_id")}

    rows: list[dict] = []
    for _, p_txns in txn.groupby("spotrac_id"):
        pname = p_txns.iloc[0]["player_name"]
        mid = name_to_mlb.get(_normalise_name(str(pname)))
        if mid is None or mid not in value_map:
            continue

        canon_name = mlb_to_name.get(mid, str(pname))
        p_tl = value_map[mid]
        emitted_for_player: list[tuple[pd.Timestamp, dict]] = []

        for _, ev in p_txns.sort_values("date").iterrows():
            ev_type = str(ev["transaction_type"])
            ev_date = pd.to_datetime(ev["date"], errors="coerce")
            if pd.isna(ev_date) or ev_date.year < Config.History.CUTOFF_START:
                continue
            desc = _clean_spotrac_desc(str(ev.get("description", "") or ""))

            if ev_type == "other":
                dl = desc.lower()
                if "non" in dl and "tender" in dl:
                    ev_type = "non_tendered"
                elif "termination" in dl or "opted out" in dl or "opt out" in dl:
                    ev_type = "opt_out"

            # Enrich traded descriptions with FROM -> TO team transfer if missing
            if ev_type == "traded" and mid in trade_transfers:
                if "from " not in desc.lower() or "to " not in desc.lower():
                    for t_dt, ft, tt in trade_transfers[mid]:
                        if abs((ev_date - t_dt).days) <= 3:
                            desc = f"Traded from {ft} to {tt}" + (f" — {desc}" if desc else "")
                            break

            emitted_custom_pre = False
            if ev_type in _ZERO_VALUE_TYPES:
                val, p10, p90 = 0, 0, 0
                vtype = "free_agent"
                yrs_ctrl = proj_war = proj_sal = war_yr = pd.NA
            elif ev_type == "traded":
                # Time-interpolate ONLY for in-season trades (Apr 2 - Sep 30).
                # Offseason trades (Oct 2 - Apr 1) stay strictly flat at the latest preceding valuation
                # so they never smear toward a subsequent same-winter extension (e.g. Lindor 2021-01-07).
                mlb_tl_p = p_tl[p_tl["value_type"] == "mlb_surplus"]
                before = mlb_tl_p[mlb_tl_p["_dt"] <= ev_date]
                after = mlb_tl_p[mlb_tl_p["_dt"] > ev_date]
                if _is_in_season(ev_date) and not before.empty and not after.empty:
                    ra = before.iloc[-1]
                    rb = after.iloc[0]
                    span_days = (rb["_dt"] - ra["_dt"]).days
                    if 0 < span_days <= 220:
                        frac = (ev_date - ra["_dt"]).days / span_days
                        val = float(ra["value"]) + frac * (float(rb["value"]) - float(ra["value"]))
                        p10 = (
                            float(ra["value_p10"]) + frac * (float(rb["value_p10"]) - float(ra["value_p10"]))
                            if pd.notna(ra.get("value_p10")) and pd.notna(rb.get("value_p10"))
                            else ra.get("value_p10", pd.NA)
                        )
                        p90 = (
                            float(ra["value_p90"]) + frac * (float(rb["value_p90"]) - float(ra["value_p90"]))
                            if pd.notna(ra.get("value_p90")) and pd.notna(rb.get("value_p90"))
                            else ra.get("value_p90", pd.NA)
                        )
                        vtype = ra["value_type"]
                        yrs_ctrl = ra.get("years_control")
                        proj_war = ra.get("projected_war")
                        proj_sal = ra.get("projected_salary")
                        war_yr = ra.get("war_per_year")
                    else:
                        ref = ra
                        val, p10, p90 = ref["value"], ref.get("value_p10", pd.NA), ref.get("value_p90", pd.NA)
                        vtype = ref["value_type"]
                        yrs_ctrl, proj_war, proj_sal, war_yr = (
                            ref.get("years_control"), ref.get("projected_war"),
                            ref.get("projected_salary"), ref.get("war_per_year"),
                        )
                else:
                    prior_opts: list[tuple[pd.Timestamp, dict]] = []
                    cand = before if not before.empty else p_tl[p_tl["_dt"] <= ev_date]
                    if not cand.empty:
                        r_c = cand.iloc[-1]
                        prior_opts.append((r_c["_dt"], r_c.to_dict()))
                    for e_dt, e_row in emitted_for_player:
                        if e_dt <= ev_date:
                            prior_opts.append((e_dt, e_row))
                    if not prior_opts:
                        continue
                    prior_opts.sort(key=lambda item: item[0])
                    ref = prior_opts[-1][1]
                    val, p10, p90 = ref["value"], ref.get("value_p10", pd.NA), ref.get("value_p90", pd.NA)
                    vtype = ref["value_type"]
                    yrs_ctrl, proj_war, proj_sal, war_yr = (
                        ref.get("years_control"), ref.get("projected_war"),
                        ref.get("projected_salary"), ref.get("war_per_year"),
                    )
            elif ev_type == "extension" and _is_in_season(ev_date):
                # Separate in-season performance ramp from the 1-day contract step so WAR/yr never
                # teleports overnight and control years never zigzag (Apr 1 -> ext -> Oct 1).
                yr = ev_date.year
                apr_dt = pd.Timestamp(yr, 4, 1)
                oct_dt = pd.Timestamp(yr, 10, 1)
                f = float(np.clip((ev_date - apr_dt).days / (oct_dt - apr_dt).days, 0.005, 0.995))

                mlb_tl_p = p_tl[p_tl["value_type"] == "mlb_surplus"]
                apr_m = mlb_tl_p[mlb_tl_p["_dt"] == apr_dt]
                oct_m = mlb_tl_p[mlb_tl_p["_dt"] == oct_dt]
                if oct_m.empty:
                    oct_m = mlb_tl_p[mlb_tl_p["_dt"] == pd.Timestamp(yr + 1, 4, 1)]

                if not apr_m.empty and not oct_m.empty:
                    # Case A: Established MLB player with both Apr 1 and Oct 1/next-Apr-1 anchors
                    ra = apr_m.iloc[0]
                    rb = oct_m.iloc[0]
                    ctrl_apr = float(ra.get("years_control") or 0.0)
                    ctrl_oct = float(rb.get("years_control") or 0.0)
                    wpy_apr = float(ra.get("war_per_year") or 0.0)
                    wpy_oct = float(rb.get("war_per_year") or 0.0)
                    war_apr = float(ra.get("projected_war") or 0.0)
                    war_oct = float(rb.get("projected_war") or 0.0)
                    sal_apr = float(ra.get("projected_salary") or 0.0)
                    sal_oct = float(rb.get("projected_salary") or 0.0)
                    val_apr = float(ra["value"])
                    val_oct = float(rb["value"])

                    wpy_mid = (1.0 - f) * wpy_apr + f * wpy_oct
                    vpw_apr = (val_apr + sal_apr) / war_apr if war_apr > 0.5 else 0.0
                    vpw_oct = (val_oct + sal_oct) / war_oct if war_oct > 0.5 else 0.0
                    if war_apr > 0.5 and war_oct > 0.5:
                        vpw_mid = (1.0 - f) * vpw_apr + f * vpw_oct
                    else:
                        vpw_mid = vpw_oct if war_oct > 0.5 else vpw_apr

                    lo_apr = (val_apr - float(ra["value_p10"])) if pd.notna(ra.get("value_p10")) else None
                    lo_oct = (val_oct - float(rb["value_p10"])) if pd.notna(rb.get("value_p10")) else None
                    hi_apr = (float(ra["value_p90"]) - val_apr) if pd.notna(ra.get("value_p90")) else None
                    hi_oct = (float(rb["value_p90"]) - val_oct) if pd.notna(rb.get("value_p90")) else None
                    spread_lo = (
                        ((1.0 - f) * lo_apr + f * lo_oct)
                        if (lo_apr is not None and lo_oct is not None)
                        else (lo_oct if lo_oct is not None else lo_apr)
                    )
                    spread_hi = (
                        ((1.0 - f) * hi_apr + f * hi_oct)
                        if (hi_apr is not None and hi_oct is not None)
                        else (hi_oct if hi_oct is not None else hi_apr)
                    )

                    # Pre-extension anchor on ev_date - 1 day (skip if ev_date == Apr 2 since Apr 1 is adjacent)
                    ctrl_pre = round(max(1.0 - f, ctrl_apr - f), 1)
                    war_pre = round(wpy_mid * ctrl_pre, 1)
                    base_sal_pre = sal_apr * (ctrl_pre / ctrl_apr) if ctrl_apr > 0 else sal_apr
                    # Scale pre-arb/arb future salary projection with mid-season talent breakouts
                    # (fixed guaranteed veteran contracts >= $8M/yr AAV do not re-price mid-season)
                    avg_sal_apr = sal_apr / max(ctrl_apr, 1.0)
                    if avg_sal_apr < 8_000_000.0 and wpy_apr > 0.25 and wpy_mid > wpy_apr:
                        arb_scale = float(np.clip(wpy_mid / wpy_apr, 1.0, 2.5))
                        sal_pre = round(base_sal_pre * arb_scale)
                    else:
                        sal_pre = round(base_sal_pre)
                    val_pre = round(vpw_mid * war_pre - sal_pre)
                    p10_pre = round(val_pre - spread_lo) if spread_lo is not None else pd.NA
                    p90_pre = round(val_pre + spread_hi) if spread_hi is not None else pd.NA

                    pre_date = ev_date - pd.Timedelta(days=1)
                    if pre_date > apr_dt:
                        pre_row = {
                            "mlbam_id": mid,
                            "player_name": canon_name,
                            "date": pre_date.strftime("%Y-%m-%d"),
                            "year": pre_date.year,
                            "value": val_pre,
                            "value_p10": p10_pre,
                            "value_p90": p90_pre,
                            "value_type": "mlb_surplus",
                            "transaction_type": pd.NA,
                            "label": f"{ctrl_pre:.1f}yr control, {war_pre:.1f} WAR",
                            "years_control": ctrl_pre,
                            "projected_war": war_pre,
                            "projected_salary": sal_pre,
                            "war_per_year": round(wpy_mid, 2),
                        }
                        rows.append(pre_row)
                        emitted_for_player.append((pre_date, pre_row))
                    emitted_custom_pre = True

                    # Post-extension knot on ev_date (identical wpy_mid and V3 pricing curve)
                    ctrl_post = round(ctrl_oct + (1.0 - f), 1)
                    war_post = round(wpy_mid * ctrl_post, 1)
                    sal_post = round(sal_oct + (1.0 - f) * (sal_apr / max(ctrl_apr, 1.0)))
                    val = round(vpw_mid * war_post - sal_post)
                    p10 = round(val - spread_lo) if spread_lo is not None else pd.NA
                    p90 = round(val + spread_hi) if spread_hi is not None else pd.NA
                    vtype = "mlb_surplus"
                    yrs_ctrl = ctrl_post
                    proj_war = war_post
                    proj_sal = sal_post
                    war_yr = round(wpy_mid, 2)
                elif not oct_m.empty:
                    # Case B: Rookie mid-season debut (no Apr 1 MLB row; prior row is prospect)
                    rb = oct_m.iloc[0]
                    ctrl_oct = float(rb.get("years_control") or 0.0)
                    wpy_oct = float(rb.get("war_per_year") or 0.0)
                    ctrl_post = round(ctrl_oct + (1.0 - f), 1)
                    war_post = round(wpy_oct * ctrl_post, 1)
                    val = rb["value"]
                    p10 = rb.get("value_p10", pd.NA)
                    p90 = rb.get("value_p90", pd.NA)
                    vtype = rb["value_type"]
                    yrs_ctrl = ctrl_post
                    proj_war = war_post
                    proj_sal = rb.get("projected_salary")
                    war_yr = round(wpy_oct, 2)
                else:
                    cand = mlb_tl_p[(mlb_tl_p["_dt"] > ev_date) & ((mlb_tl_p["_dt"] - ev_date).dt.days <= 400)]
                    if cand.empty:
                        cand = mlb_tl_p[mlb_tl_p["_dt"] <= ev_date]
                    if cand.empty:
                        continue
                    ref = cand.iloc[0] if (cand["_dt"] > ev_date).any() else cand.iloc[-1]
                    val = ref["value"]
                    p10 = ref.get("value_p10", pd.NA)
                    p90 = ref.get("value_p90", pd.NA)
                    vtype = ref["value_type"]
                    yrs_ctrl = ref.get("years_control")
                    proj_war = ref.get("projected_war")
                    proj_sal = ref.get("projected_salary")
                    war_yr = ref.get("war_per_year")
            else:
                if ev_type in ("extension", "fa_signing", "signing"):
                    cand = p_tl[(p_tl["_dt"] > ev_date) & (p_tl["value_type"] == "mlb_surplus")]
                    if cand.empty:
                        cand = p_tl[(p_tl["_dt"] <= ev_date) & (p_tl["value_type"] == "mlb_surplus")]
                elif ev_type == "drafted":
                    cand = p_tl[(p_tl["_dt"] <= ev_date) & (p_tl["value_type"] == "prospect")]
                    if cand.empty:
                        cand = p_tl[p_tl["value_type"] == "prospect"]
                else:
                    cand = p_tl[(p_tl["_dt"] <= ev_date) & (p_tl["value_type"] == "mlb_surplus")]
                    if cand.empty:
                        cand = p_tl[p_tl["_dt"] <= ev_date]

                if cand.empty:
                    continue
                use_earliest_future = (
                    ev_type in ("extension", "fa_signing", "signing", "drafted")
                    and (cand["_dt"] > ev_date).any()
                )
                ref = cand.iloc[0] if use_earliest_future else cand.iloc[-1]

                val = ref["value"]
                p10 = ref.get("value_p10", pd.NA)
                p90 = ref.get("value_p90", pd.NA)
                vtype = ref["value_type"]
                yrs_ctrl = ref.get("years_control")
                proj_war = ref.get("projected_war")
                proj_sal = ref.get("projected_salary")
                war_yr = ref.get("war_per_year")

            if (
                ev_type == "fa_signing"
                and pd.notna(yrs_ctrl)
                and float(yrs_ctrl) > 1
                and "1 year" in desc.lower()
            ):
                continue

            # Emit explicit pre-event step anchor (date - 1 day) for discontinuous contract events
            if ev_type in _STEP_ANCHOR_TYPES and not emitted_custom_pre:
                # Find the latest prior knot across both valuation snapshots and prior events
                prior_candidates: list[tuple[pd.Timestamp, dict]] = []
                tl_prior = p_tl[p_tl["_dt"] < ev_date]
                if not tl_prior.empty:
                    r_prev = tl_prior.iloc[-1]
                    prior_candidates.append((r_prev["_dt"], r_prev.to_dict()))
                for e_dt, e_row in emitted_for_player:
                    if e_dt < ev_date:
                        prior_candidates.append((e_dt, e_row))
                if prior_candidates:
                    prior_candidates.sort(key=lambda item: item[0])
                    prev_dt, prev_row = prior_candidates[-1]
                    prev_val = float(prev_row["value"])
                    prev_vtype = prev_row["value_type"]
                    if (ev_date - prev_dt).days > 2 and (
                        abs(float(val) - prev_val) > 500_000 or vtype != prev_vtype
                    ):
                        pre_date = ev_date - pd.Timedelta(days=1)
                        pre_row = {
                            "mlbam_id": mid,
                            "player_name": canon_name,
                            "date": pre_date.strftime("%Y-%m-%d"),
                            "year": pre_date.year,
                            "value": round(prev_val),
                            "value_p10": round(float(prev_row["value_p10"])) if pd.notna(prev_row.get("value_p10")) else pd.NA,
                            "value_p90": round(float(prev_row["value_p90"])) if pd.notna(prev_row.get("value_p90")) else pd.NA,
                            "value_type": prev_vtype,
                            "transaction_type": pd.NA,
                            "label": prev_row.get("label", pd.NA),
                            "years_control": prev_row.get("years_control", pd.NA),
                            "projected_war": prev_row.get("projected_war", pd.NA),
                            "projected_salary": prev_row.get("projected_salary", pd.NA),
                            "war_per_year": prev_row.get("war_per_year", pd.NA),
                        }
                        rows.append(pre_row)
                        emitted_for_player.append((pre_date, pre_row))

            ev_row_out = {
                "mlbam_id": mid,
                "player_name": canon_name,
                "date": ev_date.strftime("%Y-%m-%d"),
                "year": ev_date.year,
                "value": round(float(val)),
                "value_p10": round(float(p10)) if pd.notna(p10) else pd.NA,
                "value_p90": round(float(p90)) if pd.notna(p90) else pd.NA,
                "value_type": vtype,
                "transaction_type": "fa_signing" if ev_type == "signing" else ev_type,
                "label": desc.strip() or ("Elected Free Agency" if ev_type == "elected_fa" else ev_type.replace("_", " ").title()),
                "years_control": yrs_ctrl,
                "projected_war": proj_war,
                "projected_salary": proj_sal,
                "war_per_year": war_yr,
            }
            rows.append(ev_row_out)
            emitted_for_player.append((ev_date, ev_row_out))

    out = pd.DataFrame(rows)
    if not out.empty:
        out = out.drop_duplicates(["mlbam_id", "date", "transaction_type"])
    logger.info("Built %d Spotrac transaction timeline entries", len(out))
    return out


def _interpolate_monthly(combined: pd.DataFrame) -> pd.DataFrame:
    if combined.empty:
        return combined

    combined = combined.copy()
    combined["_dt"] = pd.to_datetime(combined["date"], errors="coerce")
    combined = combined.sort_values(["mlbam_id", "_dt"]).reset_index(drop=True)

    def _season_days(start: pd.Timestamp, end: pd.Timestamp) -> int:
        if start >= end:
            return 0
        total = 0
        for y in range(start.year, end.year + 1):
            lo = max(start, pd.Timestamp(y, 4, 1))
            hi = min(end, pd.Timestamp(y, 10, 1))
            if lo < hi:
                total += (hi - lo).days
        return total

    interp_rows: list[dict] = []
    for mid, grp in combined.groupby("mlbam_id", sort=False):
        grp = grp.sort_values("_dt").reset_index(drop=True)
        if len(grp) < 2:
            continue
        for idx in range(len(grp) - 1):
            ra, rb = grp.iloc[idx], grp.iloc[idx + 1]
            dt_a, dt_b = ra["_dt"], rb["_dt"]
            if pd.isna(dt_a) or pd.isna(dt_b) or (dt_b - dt_a).days <= 32:
                continue

            total_days = (dt_b - dt_a).days
            val_a, val_b = float(ra["value"]), float(rb["value"])
            b_txn = pd.notna(rb.get("transaction_type")) and str(rb.get("transaction_type")) != ""
            b_fa_exit = str(rb.get("transaction_type", "")) == "elected_fa"
            total_season = _season_days(dt_a, dt_b)

            cur = pd.Timestamp((dt_a + pd.DateOffset(months=1)).year, (dt_a + pd.DateOffset(months=1)).month, 1)
            while cur < dt_b:
                if b_txn and not b_fa_exit:
                    frac = 0.0
                elif b_fa_exit:
                    frac = min((cur - dt_a).days / total_days, 1.0)
                elif total_season > 0:
                    frac = min(_season_days(dt_a, cur) / total_season, 1.0)
                else:
                    frac = 0.0

                iv = val_a + frac * (val_b - val_a)
                p10_a, p10_b = ra.get("value_p10"), rb.get("value_p10")
                p90_a, p90_b = ra.get("value_p90"), rb.get("value_p90")
                ip10 = round(float(p10_a) + frac * (float(p10_b) - float(p10_a))) if pd.notna(p10_a) and pd.notna(p10_b) else p10_a
                ip90 = round(float(p90_a) + frac * (float(p90_b) - float(p90_a))) if pd.notna(p90_a) and pd.notna(p90_b) else p90_a

                interp_rows.append({
                    "mlbam_id": mid,
                            "player_name": ra["player_name"],
                    "date": cur.strftime("%Y-%m-%d"),
                    "year": cur.year,
                    "value": round(iv),
                    "value_p10": ip10,
                    "value_p90": ip90,
                    "value_type": "mlb_surplus",
                    "transaction_type": pd.NA,
                    "label": ra.get("label", ""),
                    "years_control": ra.get("years_control"),
                    "projected_war": ra.get("projected_war"),
                    "projected_salary": ra.get("projected_salary"),
                    "war_per_year": ra.get("war_per_year"),
                })
                cur = pd.Timestamp((cur + pd.DateOffset(months=1)).year, (cur + pd.DateOffset(months=1)).month, 1)

    combined = combined.drop(columns=["_dt"])
    if interp_rows:
        combined = pd.concat([combined, pd.DataFrame(interp_rows)], ignore_index=True)
    return combined.sort_values(["mlbam_id", "date"]).reset_index(drop=True)


def generate_timeline() -> pd.DataFrame:
    """Build and write `trade_value_history.csv` on the V2 Monte Carlo scale."""
    pv = pd.read_csv(PLAYER_VALUES_FILE, low_memory=False) if PLAYER_VALUES_FILE.exists() else None
    current_anchor_date = f"{CURRENT_YEAR}-03-01"

    prospect_tl = build_prospect_timeline(pv)
    mlb_tl = build_mlb_timeline(pv, current_anchor_date=current_anchor_date)

    # Keep only prospect rows strictly BEFORE a player's first MLB surplus observation
    first_mlb_date: dict[int, str] = {}
    if not mlb_tl.empty:
        first_mlb_date = mlb_tl.groupby("mlbam_id")["date"].min().to_dict()
        if not prospect_tl.empty:
            keep_mask = prospect_tl.apply(
                lambda r: (r["mlbam_id"] not in first_mlb_date) or (str(r["date"]) < str(first_mlb_date[r["mlbam_id"]])),
                axis=1,
            )
            prospect_tl = prospect_tl[keep_mask].copy()

    pre_combined = pd.concat([prospect_tl, mlb_tl], ignore_index=True)
    if not pre_combined.empty:
        pri = {"prospect": 0, "mlb_surplus": 1}
        pre_combined["_p"] = pre_combined["value_type"].map(pri).fillna(2)
        pre_combined = (
            pre_combined.sort_values("_p")
            .drop_duplicates(["mlbam_id", "date"], keep="first")
            .drop(columns=["_p"])
        )

    cleaned_bundle = _load_cleaned_spotrac_transactions(pv)
    contract_txn_offseasons = _find_contract_txn_offseasons(cleaned_bundle[0], cleaned_bundle[2])

    # Reconcile clean offseasons FIRST so Y-10-01 already carries canonical post-extension
    # club-option horizons from surplus_{Y+1}.csv before in-season extension knots are computed.
    if not pre_combined.empty:
        pre_combined = _enforce_flat_offseasons(pre_combined, contract_txn_offseasons=contract_txn_offseasons)

    txn_entries = build_transaction_entries(pv, pre_combined, cleaned_bundle=cleaned_bundle)
    combined = pd.concat([pre_combined, txn_entries], ignore_index=True)
    if not combined.empty and first_mlb_date:
        # Never allow a post-debut prospect/draft name-collision row after MLB debut
        post_debut_prospect = (combined["value_type"] == "prospect") & combined.apply(
            lambda r: (r["mlbam_id"] in first_mlb_date) and (str(r["date"]) >= str(first_mlb_date[r["mlbam_id"]])),
            axis=1,
        )
        combined = combined[~post_debut_prospect].copy()
    if not combined.empty:
        combined = _enforce_flat_offseasons(combined)
        combined = combined.sort_values(["mlbam_id", "date"]).reset_index(drop=True)
        # Preserve elected_fa with a clean label instead of wiping it
        qo_mask = (combined["transaction_type"] == "elected_fa") & (
            combined["label"].isna() | (combined["label"].astype(str).str.strip() == "")
        )
        combined.loc[qo_mask, "label"] = "Elected Free Agency"

        # Ensure every currently unsigned Free Agent (team == 'FA' or 0 yrs control & NaN/0 TV)
        # drops cleanly to $0 at the latest snapshot anchor so no FA chart ends on a stale value.
        if pv is not None and not pv.empty:
            yr_col = "year" if "year" in pv.columns else "Year"
            mlb_col = "mlbam_id" if "mlbam_id" in pv.columns else "mlb_id"
            nm_col = "player_name" if "player_name" in pv.columns else ("Player_Name" if "Player_Name" in pv.columns else "name")
            tm_col = "team" if "team" in pv.columns else "Team"
            st_col = "status" if "status" in pv.columns else "Status"

            pv_cur = pv[pv[yr_col] == CURRENT_YEAR].dropna(subset=[mlb_col]).drop_duplicates(mlb_col)
            # Also inspect next-season row for offseason Free Agents
            pv_nxt = pv[pv[yr_col] == CURRENT_YEAR + 1].dropna(subset=[mlb_col]).drop_duplicates(mlb_col)
            nxt_status_map = {int(r[mlb_col]): str(r.get(st_col, "") or "") for _, r in pv_nxt.iterrows()}

            fa_anchor_date = f"{CURRENT_YEAR}-12-01"
            latest_by_mid = combined.groupby("mlbam_id", sort=False).tail(1).set_index("mlbam_id")
            fa_zero_rows: list[dict] = []

            for _, prow in pv_cur.iterrows():
                mid = int(prow[mlb_col])
                if mid not in latest_by_mid.index:
                    continue
                tm = str(prow.get(tm_col, "") or "").strip().upper()
                yc = float(prow.get("years_control", 0) or 0)
                tv = prow.get("trade_value", np.nan)
                nxt_st = nxt_status_map.get(mid, "")
                is_unsigned_fa = (
                    tm == "FA"
                    or (yc <= 0 and (pd.isna(tv) or abs(float(tv)) <= 1e-6) and nxt_st == "Free Agent")
                )
                if not is_unsigned_fa:
                    continue

                last_row = latest_by_mid.loc[mid]
                last_date = str(last_row["date"])
                last_val = float(last_row["value"]) if pd.notna(last_row["value"]) else 0.0
                if abs(last_val) <= 0.5 and last_date >= fa_anchor_date:
                    continue

                # Place the $0 Free Agency knot at Dec 1 (or 1 day after a later nonzero event)
                knot_date = fa_anchor_date if last_date < fa_anchor_date else (
                    (pd.Timestamp(last_date) + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
                    if abs(last_val) > 0.5
                    else fa_anchor_date
                )
                fa_zero_rows.append({
                    "mlbam_id": mid,
                    "player_name": str(prow.get(nm_col, last_row.get("player_name", ""))),
                    "date": knot_date,
                    "year": int(knot_date[:4]),
                    "value": 0,
                    "value_p10": 0,
                    "value_p90": 0,
                    "value_type": "mlb_surplus",
                    "transaction_type": "elected_fa" if abs(last_val) > 0.5 else pd.NA,
                    "label": "Free Agent",
                    "years_control": 0.0,
                    "projected_war": 0.0,
                    "projected_salary": 0,
                    "war_per_year": 0.0,
                })

            if fa_zero_rows:
                combined = pd.concat([combined, pd.DataFrame(fa_zero_rows)], ignore_index=True)
                combined = combined.sort_values(["mlbam_id", "date"]).reset_index(drop=True)
                logger.info("Appended %d $0 Free Agency terminal knots for unsigned FAs", len(fa_zero_rows))

    col_order = [
        "mlbam_id", "player_name", "date", "year",
        "value", "value_p10", "value_p90",
        "value_type", "transaction_type", "label",
        "years_control", "projected_war", "projected_salary", "war_per_year",
    ]
    for c in col_order:
        if c not in combined.columns:
            combined[c] = pd.NA
    combined = combined[col_order]

    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    combined.to_csv(OUTPUT_FILE, index=False, na_rep="")
    logger.info(
        "Wrote %d V2 timeline entries across %d players -> %s",
        len(combined),
        combined["mlbam_id"].nunique() if not combined.empty else 0,
        OUTPUT_FILE,
    )
    return combined


if __name__ == "__main__":
    generate_timeline()
