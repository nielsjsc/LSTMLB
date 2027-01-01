"""
Spotrac Salary Cleaner & Player ID Matcher
==========================================

Cleans raw Spotrac contract data (`mlb_salary_data.csv`), computes accurate
CBA annual cash/escrow obligations, deduplicates using `spotrac_id` (never
confusing Spotrac's internal ID with FanGraphs `mlbam_id`), and matches contracts
to MLB player IDs with automatic team-based homonym disambiguation.

CBA Annual Obligation Rules:
1. **Contracts WITH post-FA deferred cash rows** (e.g., Ohtani, Betts, Snell,
   Tucker, where `cash_annual > 0` rows appear at/after the UFA year with
   `payroll_annual = NaN` and `luxury_tax = NaN`):
   - Drop post-FA deferral payout rows so they never extend team control.
   - Use `luxury_tax` on active playing years (= base salary + mandatory MLB
     CBA Art. XVI annual present-value deferral escrow funding).
2. **All other contracts** (~98% of MLB):
   - Use `cash_annual.fillna(payroll_annual).fillna(luxury_tax)` so frontloaded
     signing bonuses already paid (e.g., Vlad Jr.) are not re-charged, backloaded
     escalators (e.g., PCA) reflect actual future cash owed, and Club/Player
     options (`cash_annual = NaN`) use their exact option exercise salary (`payroll_annual`).
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd

from engine.projections.player_utils import normalize_team_code
from engine.projections.name_utils import (
    _SUFFIX_RE as _SUFFIXES,
    normalize_name,
    strip_middle_initials,
)
from .config import CURRENT_YEAR, Config, logger

_FA_KEYWORDS = ("UFA", "RFA", "FA", "FREE AGENT")
_DOLLAR_TOKEN_RE = re.compile(r"\$\s*([\d,]+(?:\.\d+)?)")

# Canonical nickname groups for Spotrac <-> MLB Stats API first-name matching
# (only used when last name + team already match uniquely).
_NICKNAME_GROUPS: tuple[frozenset[str], ...] = (
    frozenset({"louis", "louie"}),
    frozenset({"michael", "mike", "mikey"}),
    frozenset({"richard", "richie", "rick", "ricky"}),
    frozenset({"donovan", "donnie", "donny"}),
    frozenset({"nicholas", "nick", "nicky"}),
    frozenset({"zachary", "zach", "zack"}),
    frozenset({"matthew", "matt", "matty"}),
    frozenset({"joshua", "josh"}),
    frozenset({"jacob", "jake"}),
    frozenset({"benjamin", "ben", "benny"}),
    frozenset({"daniel", "dan", "danny"}),
    frozenset({"anthony", "tony"}),
    frozenset({"alexander", "alex"}),
    frozenset({"christopher", "chris"}),
    frozenset({"joseph", "joe", "joey"}),
    frozenset({"william", "will", "willie", "billy", "bill"}),
    frozenset({"robert", "rob", "robbie", "bob", "bobby"}),
    frozenset({"thomas", "tom", "tommy"}),
    frozenset({"james", "jim", "jimmy", "jamie"}),
    frozenset({"charles", "charlie", "chuck"}),
    frozenset({"edward", "eduardo", "ed", "eddie"}),
    frozenset({"nathan", "nathaniel", "nate"}),
    frozenset({"andrew", "drew", "andy"}),
    frozenset({"peter", "pete"}),
    frozenset({"patrick", "pat"}),
    frozenset({"gregory", "greg"}),
    frozenset({"jeffrey", "jeff"}),
    frozenset({"jonathan", "jon", "johnny", "john"}),
    frozenset({"timothy", "tim", "timmy"}),
    frozenset({"steven", "stephen", "steve"}),
    frozenset({"david", "dave"}),
    frozenset({"frederick", "freddy", "freddie"}),
    frozenset({"franklin", "frankie", "frank"}),
    frozenset({"manuel", "manny"}),
    frozenset({"enrique", "kike"}),
    frozenset({"giovanny", "giovanni", "gio"}),
    frozenset({"samuel", "sam", "sammy"}),
    frozenset({"leonardo", "leo"}),
    frozenset({"cameron", "cam"}),
    frozenset({"daxton", "dax"}),
)
_NICKNAME_LOOKUP: dict[str, frozenset[str]] = {}
for _grp in _NICKNAME_GROUPS:
    for _tok in _grp:
        _NICKNAME_LOOKUP[_tok] = _grp


def _damerau_levenshtein_le_1(a: str, b: str) -> bool:
    """Return True if strings *a* and *b* are within 1 edit (insert/delete/sub/adjacent swap)."""
    if a == b:
        return True
    la, lb = len(a), len(b)
    if abs(la - lb) > 1:
        return False
    if la == lb:
        diffs = [i for i in range(la) if a[i] != b[i]]
        if len(diffs) == 1:
            return True
        if len(diffs) == 2 and diffs[1] == diffs[0] + 1:
            i, j = diffs
            return a[i] == b[j] and a[j] == b[i]
        return False
    short, long_ = (a, b) if la < lb else (b, a)
    i = j = 0
    skipped = False
    while i < len(short) and j < len(long_):
        if short[i] == long_[j]:
            i += 1
            j += 1
        elif not skipped:
            skipped = True
            j += 1
        else:
            return False
    return True


def _first_names_compatible(fn1: str, fn2: str) -> bool:
    """Return True if two normalized first names are nicknames, prefixes, or 1-edit spelling variants."""
    if not fn1 or not fn2:
        return False
    if fn1 == fn2:
        return True
    grp = _NICKNAME_LOOKUP.get(fn1)
    if grp is not None and fn2 in grp:
        return True
    # Short prefix (e.g. 'cam'/'cameron', 'leo'/'leonardo', 'dax'/'daxton')
    if min(len(fn1), len(fn2)) >= 3 and (fn1.startswith(fn2) or fn2.startswith(fn1)):
        return True
    # 1-edit spelling variant / adjacent swap with same initial (e.g. 'tayron'/'tyron', 'khalil'/'kahlil')
    if min(len(fn1), len(fn2)) >= 5 and fn1[0] == fn2[0] and _damerau_levenshtein_le_1(fn1, fn2):
        return True
    return False


def _normalize_name_no_suffix(name: str) -> str:
    normalized = normalize_name(name)
    if pd.isna(normalized):
        return normalized
    return _SUFFIXES.sub("", normalized).strip()


def _parse_dollar_col(series: pd.Series) -> pd.Series:
    """Parse Spotrac dollar strings, summing multi-span cells like ``'$15,000,000$2,000,000'``."""
    def _parse_one(val) -> float:
        if val is None or (isinstance(val, float) and np.isnan(val)):
            return np.nan
        if isinstance(val, (int, float)):
            return float(val) if 0 <= float(val) <= 120_000_000 else np.nan
        txt = str(val).split("(")[0].strip()
        if not txt or txt in ("-", "nan", "None", "NaN"):
            return np.nan
        tokens = _DOLLAR_TOKEN_RE.findall(txt)
        if tokens:
            total = sum(float(tok.replace(",", "")) for tok in tokens)
            return total if 0 <= total <= 120_000_000 else np.nan
        cleaned = txt.replace("$", "").replace(",", "").strip()
        try:
            num = float(cleaned)
            return num if 0 <= num <= 120_000_000 else np.nan
        except ValueError:
            return np.nan

    return series.map(_parse_one)


def _has_fa_status(status_val) -> bool:
    if pd.isna(status_val):
        return False
    text = str(status_val).upper().strip()
    return any(kw == text or f" {kw}" in f" {text} " for kw in _FA_KEYWORDS)


def clean_salary_data(df: pd.DataFrame) -> pd.DataFrame:
    """
    Clean raw Spotrac salary data and compute CBA-accurate annual salary obligations.

    Returns:
        DataFrame with columns:
        `['spotrac_id', 'Player Name', 'Year', 'Team', 'Payroll', 'Status', 'Years_of_Service']`
    """
    logger.info("Cleaning Spotrac salary data (%d raw rows)...", len(df))
    cleaned = df.copy()

    name_col = "player_name" if "player_name" in cleaned.columns else "Player Name"
    payroll_col = "payroll_annual" if "payroll_annual" in cleaned.columns else "Payroll"
    ltax_col = "luxury_tax" if "luxury_tax" in cleaned.columns else None
    cash_col = "cash_annual" if "cash_annual" in cleaned.columns else None
    status_col = "status" if "status" in cleaned.columns else "Status"
    year_col = "year" if "year" in cleaned.columns else "Year"
    team_col = "team" if "team" in cleaned.columns else "Team"
    raw_id_col = "player_id" if "player_id" in cleaned.columns else None

    # Drop summary / non-player rows
    cleaned = cleaned[
        ~cleaned[name_col].astype(str).str.contains(
            "OPT-OUT|UFA|PLAYER OPT|CLUB OPT|RUNNING PAYROLL",
            na=False,
            case=False,
        )
    ].copy()

    cleaned["Year"] = pd.to_numeric(cleaned[year_col], errors="coerce")
    cleaned = cleaned.dropna(subset=["Year"]).copy()
    cleaned["Year"] = cleaned["Year"].astype(int)

    # Scoped strictly to salary cleaning — never named mlbam_id!
    if raw_id_col and raw_id_col in cleaned.columns:
        cleaned["spotrac_id"] = pd.to_numeric(cleaned[raw_id_col], errors="coerce")
        fallback_mask = cleaned["spotrac_id"].isna()
        if fallback_mask.any():
            # Deterministic negative IDs for any rows lacking numeric player_id
            cleaned.loc[fallback_mask, "spotrac_id"] = -(
                pd.factorize(cleaned.loc[fallback_mask, name_col])[0] + 1
            )
        cleaned["spotrac_id"] = cleaned["spotrac_id"].astype(int)
    else:
        cleaned["spotrac_id"] = -(pd.factorize(cleaned[name_col])[0] + 1)

    payroll_str = cleaned[payroll_col].astype(str)
    is_fa_in_payroll = payroll_str.str.contains(
        r"\b(?:UFA|RFA|FA)\b", case=False, na=False, regex=True
    )

    cleaned["_payroll_annual"] = _parse_dollar_col(cleaned[payroll_col])
    cleaned["_luxury_tax"] = (
        _parse_dollar_col(cleaned[ltax_col]) if ltax_col else pd.Series(np.nan, index=cleaned.index)
    )
    cleaned["_cash_annual"] = (
        _parse_dollar_col(cleaned[cash_col]) if cash_col else pd.Series(np.nan, index=cleaned.index)
    )

    cleaned["Status"] = cleaned[status_col] if status_col in cleaned.columns else None
    cleaned.loc[is_fa_in_payroll, "Status"] = "UFA"

    # Drop amateur draft / international 'Signing Bonus' rows and 'Voided' rows
    # (e.g. Justin Martinez 2032 Voided row alongside UFA — never an active contract year).
    _st_low = cleaned["Status"].astype(str).str.strip().str.lower()
    is_signing_bonus = _st_low == "signing bonus"
    if is_signing_bonus.any():
        logger.info("Dropped %d amateur 'Signing Bonus' rows from Spotrac data", int(is_signing_bonus.sum()))
        cleaned = cleaned[~is_signing_bonus].copy()
        _st_low = cleaned["Status"].astype(str).str.strip().str.lower()
    is_voided = _st_low == "voided"
    if is_voided.any():
        logger.info("Dropped %d 'Voided' contract rows from Spotrac data", int(is_voided.sum()))
        cleaned = cleaned[~is_voided].copy()

    yos_col = "years_of_service" if "years_of_service" in cleaned.columns else "Years of Service"
    if yos_col in cleaned.columns:
        cleaned["Years_of_Service"] = pd.to_numeric(
            cleaned[yos_col].astype(str).str.replace("-", "", regex=False).str.strip(),
            errors="coerce",
        )
    else:
        cleaned["Years_of_Service"] = np.nan

    cleaned["Player Name"] = cleaned[name_col]
    cleaned["Team"] = cleaned[team_col].map(normalize_team_code)

    # ── Identify post-FA deferred cash payout rows per spotrac_id ────────────
    # A post-FA deferral row has cash_annual > 0 while both payroll_annual and
    # luxury_tax are NaN (and Status is not an FA marker), occurring at or after
    # the player's UFA year (or after their last active payroll/ltax year).
    is_fa_row = cleaned["Status"].map(_has_fa_status)
    fa_min_by_player = cleaned.loc[is_fa_row].groupby("spotrac_id")["Year"].min()
    active_max_by_player = (
        cleaned.loc[cleaned["_payroll_annual"].notna() | cleaned["_luxury_tax"].notna()]
        .groupby("spotrac_id")["Year"]
        .max()
    )

    cleaned["_first_fa_yr"] = cleaned["spotrac_id"].map(fa_min_by_player)
    cleaned["_last_active_yr"] = cleaned["spotrac_id"].map(active_max_by_player)

    is_deferral_payout_row = (
        ~is_fa_row
        & cleaned["_cash_annual"].notna()
        & (cleaned["_cash_annual"] > 0)
        & cleaned["_payroll_annual"].isna()
        & cleaned["_luxury_tax"].isna()
        & (
            (cleaned["_first_fa_yr"].notna() & (cleaned["Year"] >= cleaned["_first_fa_yr"]))
            | (cleaned["_last_active_yr"].notna() & (cleaned["Year"] > cleaned["_last_active_yr"]))
        )
    )

    deferred_spotrac_ids = set(cleaned.loc[is_deferral_payout_row, "spotrac_id"].unique())
    n_deferral_rows = int(is_deferral_payout_row.sum())
    if n_deferral_rows:
        cleaned = cleaned[~is_deferral_payout_row].copy()
        logger.info(
            "Dropped %d post-FA deferral payout rows across %d deferred-money contracts "
            "(using CBA luxury_tax escrow obligation for those contracts)",
            n_deferral_rows,
            len(deferred_spotrac_ids),
        )

    # ── Normalize Spotrac 'Buyout' rows (declined option buyouts != Signed) ──
    # A Buyout row means the club declined the option and paid a buyout:
    #   - If 0 < Years_of_Service < 6.0 (e.g. Joe Ryan 5.033), the player reverts
    #     to Arbitration / Pre-Arb eligibility with Payroll=NaN (estimated by Arb model).
    #   - If Years_of_Service >= 6.0 or unknown/0 (expired FA deal), the player is UFA.
    is_buyout_row = cleaned["Status"].astype(str).str.contains("buyout", case=False, na=False)
    if is_buyout_row.any():
        yos_vals = cleaned.loc[is_buyout_row, "Years_of_Service"]
        n_arb_conv = 0
        n_ufa_conv = 0
        for idx, yos in yos_vals.items():
            if pd.notna(yos) and 0.0 < float(yos) < 6.0:
                if float(yos) >= 5.0:
                    cleaned.at[idx, "Status"] = "ARB 3"
                elif float(yos) >= 4.0:
                    cleaned.at[idx, "Status"] = "ARB 2"
                elif float(yos) >= 3.0:
                    cleaned.at[idx, "Status"] = "ARB 1"
                else:
                    cleaned.at[idx, "Status"] = "Pre-Arb"
                n_arb_conv += 1
            else:
                cleaned.at[idx, "Status"] = "UFA"
                n_ufa_conv += 1
        cleaned.loc[is_buyout_row, ["_cash_annual", "_payroll_annual", "_luxury_tax"]] = np.nan
        logger.info(
            "Converted %d Spotrac Buyout rows (%d -> Arb/Pre-Arb, %d -> UFA)",
            int(is_buyout_row.sum()), n_arb_conv, n_ufa_conv,
        )

    # ── Detect missing Spotrac base salaries (luxury_tax >> payroll/cash) ────
    # On newly signed multi-year deals (e.g. Adrian Morejon 5yr/$115M), Spotrac
    # often populates `luxury_tax` ($23M AAV) before entering annual base salaries,
    # leaving `payroll_annual` as just signing-bonus proration ($3M) or NaN.
    from .config import CURRENT_YEAR as _CUR_YR
    _is_opt_check = cleaned["Status"].astype(str).str.contains(
        "CLUB|PLAYER|MUTUAL|VESTING", case=False, na=False
    )
    _fut_ltax = cleaned[
        (cleaned["Year"] >= _CUR_YR)
        & ~cleaned["Status"].map(_has_fa_status)
        & ~_is_opt_check
        & cleaned["_luxury_tax"].notna()
        & (cleaned["_luxury_tax"] > 0)
    ].copy()
    incomplete_base_ids: set = set()
    implicit_deferred_ids: set = set()
    if not _fut_ltax.empty:
        _fut_ltax["_eff"] = _fut_ltax[["_payroll_annual", "_cash_annual"]].max(axis=1).fillna(0.0)
        _fut_ltax["_cash_fill"] = _fut_ltax["_cash_annual"].fillna(_fut_ltax["_payroll_annual"]).fillna(0.0)
        _grp_lt = _fut_ltax.groupby("spotrac_id").agg(
            lux_sum=("_luxury_tax", "sum"),
            eff_sum=("_eff", "sum"),
            cash_sum=("_cash_fill", "sum"),
            has_cash_cnt=("_cash_annual", lambda s: int(s.notna().sum())),
        )
        incomplete_base_ids = set(
            _grp_lt[
                (_grp_lt["eff_sum"] < _grp_lt["lux_sum"] * 0.70)
                & ((_grp_lt["lux_sum"] - _grp_lt["eff_sum"]) >= 3_000_000.0)
            ].index
        )
        # Detect deferred-money deals whose post-FA payout rows were omitted from the CSV
        # (e.g. Snell $12.8M cash vs $31.3M ltax, Will Smith $4.5M vs $12.2M, Edman $6M vs $13M):
        # cash_annual is systematically < 70% of luxury_tax while payroll_annual reflects CBT/base.
        implicit_deferred_ids = set(
            _grp_lt[
                (_grp_lt["has_cash_cnt"] > 0)
                & (_grp_lt["cash_sum"] < _grp_lt["lux_sum"] * 0.70)
                & ((_grp_lt["lux_sum"] - _grp_lt["cash_sum"]) >= 3_000_000.0)
            ].index
        )
        if incomplete_base_ids:
            logger.info(
                "Using CBA luxury_tax AAV for %d contracts with incomplete Spotrac base salaries",
                len(incomplete_base_ids),
            )
        if implicit_deferred_ids - deferred_spotrac_ids:
            logger.info(
                "Detected %d additional deferred-money contracts via cash << luxury_tax (using CBA luxury_tax escrow)",
                len(implicit_deferred_ids - deferred_spotrac_ids),
            )

    # ── Compute CBA-accurate annual Payroll obligation ───────────────────────
    use_ltax_contract = cleaned["spotrac_id"].isin(
        deferred_spotrac_ids | incomplete_base_ids | implicit_deferred_ids
    )
    is_option_row = _is_opt_check

    # Standard active contracts: actual remaining cash -> payroll -> ltax
    standard_obligation = (
        cleaned["_cash_annual"]
        .fillna(cleaned["_payroll_annual"])
        .fillna(cleaned["_luxury_tax"])
    )
    # Option rows (Club/Player/Mutual/Vesting): Spotrac puts option exercise salary in
    # payroll_annual and puts the declined-option buyout in cash_annual (e.g. Carroll $28M vs $5M).
    option_obligation = (
        cleaned["_payroll_annual"]
        .fillna(cleaned["_cash_annual"])
        .fillna(cleaned["_luxury_tax"])
    )
    # Post-FA deferred contracts & incomplete-base-salary deals: CBA AAV = luxury_tax
    deferred_obligation = (
        cleaned["_luxury_tax"]
        .fillna(cleaned["_payroll_annual"])
        .fillna(cleaned["_cash_annual"])
    )

    cleaned["Payroll"] = np.where(
        is_option_row,
        option_obligation,
        np.where(use_ltax_contract, deferred_obligation, standard_obligation),
    )
    # Auto-extract exact option buyouts from Spotrac cash_annual on Club/Mutual/Vesting rows
    # (e.g. Kristian Campbell $4M, Corbin Carroll $5M, Tyler Rogers $1M) instead of falling back to 10%.
    _is_club_mut_vest = cleaned["Status"].astype(str).str.contains(
        "CLUB|MUTUAL|VESTING", case=False, na=False
    )
    _auto_bo_mask = (
        _is_club_mut_vest
        & cleaned["_cash_annual"].notna()
        & (cleaned["_cash_annual"] > 0)
        & cleaned["_payroll_annual"].notna()
        & (cleaned["_cash_annual"] < 0.50 * cleaned["_payroll_annual"])
    )
    cleaned["Option_Buyout"] = np.where(_auto_bo_mask, cleaned["_cash_annual"], np.nan)
    n_auto_bo = int(_auto_bo_mask.sum())
    if n_auto_bo:
        logger.info("Auto-extracted %d exact option buyouts from Spotrac cash_annual", n_auto_bo)
    # Ensure pure FA marker rows never carry salary or buyout
    cleaned.loc[cleaned["Status"].map(_has_fa_status), ["Payroll", "Option_Buyout"]] = np.nan

    # Spotrac frequently emits a trailing row after the last paid contract year
    # with Status="Active" and Payroll=NaN (representing the player's UFA year).
    # Convert those trailing unpaid Active rows to explicit "UFA" so they never
    # get misclassified as an unbounded "Signed" contract running to 2041.
    _is_opt_or_fa = cleaned["Status"].astype(str).str.contains(
        r"CLUB|PLAYER|MUTUAL|VESTING|OPT-OUT|OPT OUT|UFA|RFA|\bFA\b|FREE AGENT|PRE|ARB",
        case=False,
        na=False,
        regex=True,
    )
    _trailing_unpaid_ufa = (
        ~_is_opt_or_fa
        & cleaned["Payroll"].isna()
        & cleaned["_last_active_yr"].notna()
        & (cleaned["Year"] > cleaned["_last_active_yr"])
    )
    if _trailing_unpaid_ufa.any():
        cleaned.loc[_trailing_unpaid_ufa, "Status"] = "UFA"
        logger.info(
            "Converted %d trailing unpaid Active rows to explicit UFA markers",
            int(_trailing_unpaid_ufa.sum()),
        )

    # ── Deduplicate cross-team scrape duplicates & merge same-year components ─
    pre_dedup = len(cleaned)
    cleaned["_payroll_key"] = cleaned["Payroll"].fillna(-9999.0)
    cleaned["_fa_key"] = cleaned["Status"].map(_has_fa_status)
    cleaned = cleaned.drop_duplicates(
        subset=["spotrac_id", "Year", "_payroll_key", "_fa_key"],
        keep="first",
    )

    def _agg_components(g: pd.DataFrame) -> pd.Series:
        non_fa = g[~g["Status"].map(_has_fa_status)]
        primary = non_fa if len(non_fa) > 0 else g
        bo_vals = primary["Option_Buyout"].dropna() if "Option_Buyout" in primary.columns else pd.Series(dtype=float)
        return pd.Series({
            "Player Name": g["Player Name"].dropna().iloc[0] if g["Player Name"].notna().any() else np.nan,
            "Team": g["Team"].dropna().iloc[0] if g["Team"].notna().any() else "FA",
            "Payroll": primary["Payroll"].sum() if primary["Payroll"].notna().any() else np.nan,
            "Status": primary["Status"].dropna().iloc[0] if primary["Status"].notna().any() else np.nan,
            "Years_of_Service": g["Years_of_Service"].dropna().iloc[0] if g["Years_of_Service"].notna().any() else np.nan,
            "Option_Buyout": float(bo_vals.iloc[0]) if len(bo_vals) > 0 else np.nan,
            "_has_fa_marker": bool(g["Status"].map(_has_fa_status).any()),
        })

    cleaned = (
        cleaned.groupby(["spotrac_id", "Year"])
        .apply(_agg_components, include_groups=False)
        .reset_index()
    )

    # Re-emit dual-row same-year UFA markers shifted +1 year (e.g., PCA 2032 Active + 2032 UFA -> 2033 UFA)
    dual_fa = cleaned[cleaned["_has_fa_marker"] & ~cleaned["Status"].map(_has_fa_status)]
    if not dual_fa.empty:
        # Only emit Year + 1 UFA if that player doesn't already have a row at Year + 1
        existing_pairs = set(zip(cleaned["spotrac_id"], cleaned["Year"]))
        extra_fa_rows = []
        for _, frow in dual_fa.iterrows():
            next_yr = int(frow["Year"]) + 1
            if (int(frow["spotrac_id"]), next_yr) not in existing_pairs:
                extra_fa_rows.append({
                    "spotrac_id": int(frow["spotrac_id"]),
                    "Year": next_yr,
                    "Player Name": frow["Player Name"],
                    "Team": frow["Team"],
                    "Payroll": np.nan,
                    "Status": "UFA",
                    "Years_of_Service": np.nan,
                })
        if extra_fa_rows:
            cleaned = pd.concat([cleaned, pd.DataFrame(extra_fa_rows)], ignore_index=True)

    cleaned = cleaned.drop(columns=["_has_fa_marker"], errors="ignore")

    # Project Years_of_Service ONLY forward from the latest explicit MLB row
    # (never backward onto pre-debut Draft/Signing-Bonus rows, which would stamp
    # 0.000 onto draft year 2018 and corrupt later forward extrapolation).
    for sp_id, grp in cleaned.groupby("spotrac_id"):
        grp_sorted = grp.sort_values("Year")
        valid_yos = grp_sorted[grp_sorted["Years_of_Service"].notna()]
        if not valid_yos.empty:
            last_yr = int(valid_yos.iloc[-1]["Year"])
            last_yos = float(valid_yos.iloc[-1]["Years_of_Service"])
            fwd_missing = grp_sorted.index[
                grp_sorted["Years_of_Service"].isna() & (grp_sorted["Year"] > last_yr)
            ]
            if len(fwd_missing):
                cleaned.loc[fwd_missing, "Years_of_Service"] = (
                    last_yos + (cleaned.loc[fwd_missing, "Year"] - last_yr)
                ).clip(lower=0.0)

    logger.info(
        "Cleaned Spotrac salary data: %d -> %d deduplicated player-year rows",
        pre_dedup,
        len(cleaned),
    )
    output_cols = ["spotrac_id", "Player Name", "Year", "Team", "Payroll", "Status", "Years_of_Service", "Option_Buyout"]
    result = cleaned[output_cols].copy()
    return apply_contract_overrides(result)


def apply_contract_overrides(cleaned: pd.DataFrame) -> pd.DataFrame:
    """Apply permanent manual overrides from `config/contract_overrides.yaml`."""
    override_path = Path(__file__).resolve().parents[2] / "config" / "contract_overrides.yaml"
    if not override_path.exists():
        return cleaned

    try:
        import yaml
        with open(override_path, "r", encoding="utf-8") as f:
            cfg = yaml.safe_load(f) or {}
    except Exception as exc:
        logger.warning("Could not read %s: %s", override_path, exc)
        return cleaned

    entries = cfg.get("players") or []
    if not entries:
        return cleaned

    df = cleaned.copy()
    if "Option_Buyout" not in df.columns:
        df["Option_Buyout"] = np.nan
    applied = 0

    for entry in entries:
        if not isinstance(entry, dict) or not entry.get("name"):
            continue
        target_name = str(entry["name"]).strip()
        target_norm = _normalize_name_no_suffix(target_name)
        name_norms = df["Player Name"].astype(str).map(_normalize_name_no_suffix)
        mask = name_norms == target_norm

        # Homonym-safe matching (e.g. Max Muncy LAD vs ATH)
        match_team_raw = entry.get("match_team")
        if match_team_raw:
            mt = normalize_team_code(match_team_raw)
            tm_mask = mask & (df["Team"].astype(str).map(normalize_team_code) == mt)
            if tm_mask.any():
                mask = tm_mask
        elif mask.any() and df.loc[mask, "spotrac_id"].nunique() > 1 and entry.get("team"):
            mt = normalize_team_code(entry["team"])
            tm_mask = mask & (df["Team"].astype(str).map(normalize_team_code) == mt)
            if tm_mask.any():
                mask = tm_mask

        if mask.any():
            sp_id = int(df.loc[mask, "spotrac_id"].iloc[0])
            canonical_name = str(df.loc[mask, "Player Name"].iloc[0])
            base_team = str(df.loc[mask, "Team"].iloc[-1])
        else:
            # Allow adding a brand-new override entry even if Spotrac missed the player
            sp_id = -abs(hash(target_name.lower()) % 10_000_000) - 100_000
            canonical_name = target_name
            base_team = "FA"

        team_ovr = normalize_team_code(entry["team"]) if entry.get("team") else base_team
        if entry.get("team") and mask.any():
            df.loc[mask, "Team"] = team_ovr

        fa_year = entry.get("fa_year")
        if fa_year is not None:
            fa_yr_int = int(fa_year)
            # Remove any stale rows at or after fa_year and emit a clean UFA marker
            drop_mask = (df["spotrac_id"] == sp_id) & (df["Year"] >= fa_yr_int)
            df = df[~drop_mask].copy()
            df = pd.concat(
                [
                    df,
                    pd.DataFrame([{
                        "spotrac_id": sp_id,
                        "Player Name": canonical_name,
                        "Year": fa_yr_int,
                        "Team": team_ovr,
                        "Payroll": np.nan,
                        "Status": "UFA",
                        "Years_of_Service": np.nan,
                    }]),
                ],
                ignore_index=True,
            )

        salaries = entry.get("salaries") or {}
        statuses = entry.get("statuses") or {}
        buyouts = entry.get("buyouts") or {}
        all_ovr_years = sorted(
            {int(y) for y in salaries.keys()}
            | {int(y) for y in statuses.keys()}
            | {int(y) for y in buyouts.keys()}
        )
        for yr in all_ovr_years:
            sal_val = salaries.get(yr, salaries.get(str(yr)))
            st_val = statuses.get(yr, statuses.get(str(yr)))
            bo_val = buyouts.get(yr, buyouts.get(str(yr)))
            yr_mask = (df["spotrac_id"] == sp_id) & (df["Year"] == yr)
            if yr_mask.any():
                if sal_val is not None:
                    df.loc[yr_mask, "Payroll"] = float(sal_val)
                if st_val is not None:
                    df.loc[yr_mask, "Status"] = str(st_val)
                if bo_val is not None:
                    df.loc[yr_mask, "Option_Buyout"] = float(bo_val)
                if entry.get("team"):
                    df.loc[yr_mask, "Team"] = team_ovr
            else:
                df = pd.concat(
                    [
                        df,
                        pd.DataFrame([{
                            "spotrac_id": sp_id,
                            "Player Name": canonical_name,
                            "Year": yr,
                            "Team": team_ovr,
                            "Payroll": float(sal_val) if sal_val is not None else np.nan,
                            "Status": str(st_val) if st_val is not None else "Active",
                            "Years_of_Service": np.nan,
                            "Option_Buyout": float(bo_val) if bo_val is not None else np.nan,
                        }]),
                    ],
                    ignore_index=True,
                )

        if entry.get("years_of_service") is not None:
            yos_mask = (df["spotrac_id"] == sp_id) & (df["Year"] == CURRENT_YEAR)
            if yos_mask.any():
                df.loc[yos_mask, "Years_of_Service"] = float(entry["years_of_service"])

        applied += 1

    if applied:
        logger.info("Applied %d manual contract overrides from %s", applied, override_path.name)
    return df


def load_contract_clauses() -> list[dict]:
    """Load structural `clauses` entries from `config/contract_overrides.yaml` for Monte Carlo valuation."""
    override_path = Path(__file__).resolve().parents[2] / "config" / "contract_overrides.yaml"
    if not override_path.exists():
        return []
    try:
        import yaml
        with open(override_path, "r", encoding="utf-8") as f:
            cfg = yaml.safe_load(f) or {}
    except Exception as exc:
        logger.warning("Could not read contract clauses from %s: %s", override_path, exc)
        return []
    out: list[dict] = []
    for entry in (cfg.get("players") or []):
        if not isinstance(entry, dict) or not entry.get("name"):
            continue
        clauses = entry.get("clauses")
        if not clauses:
            continue
        out.append({
            "name": str(entry["name"]).strip(),
            "norm_name": _normalize_name_no_suffix(str(entry["name"]).strip()),
            "match_team": normalize_team_code(entry.get("match_team") or entry.get("team"))
            if (entry.get("match_team") or entry.get("team"))
            else None,
            "clauses": list(clauses),
        })
    return out


def _resolve_spotrac_to_fg_id(
    salary_df: pd.DataFrame,
    player_ref: pd.DataFrame,
    org_data: Optional[pd.DataFrame] = None,
) -> dict[int, tuple[int, str, str]]:
    """
    Map `spotrac_id -> (mlbam_id, Name, player_role)` using normalized names,
    suffix-stripping, roster alias fallback, and automatic team disambiguation
    for same-name players (e.g. Max Muncy, Luis Garcia, Will Smith, Logan Allen).
    """
    # Build candidate pool from predictions: mlbam_id -> {name, role, team, name_variants}
    roster_team_by_fg: dict[int, str] = {}
    roster_variants_by_fg: dict[int, set[str]] = {}

    if org_data is not None and not org_data.empty:
        for _, r in org_data.iterrows():
            if pd.notna(r.get("mlbam_id")):
                fg = int(r["mlbam_id"])
                roster_team_by_fg[fg] = normalize_team_code(r.get("Team"))

    if Config.Paths.ROSTER_FILE.exists():
        try:
            roster_raw = pd.read_csv(Config.Paths.ROSTER_FILE, low_memory=False)
            for _, r in roster_raw.iterrows():
                fg_val = pd.to_numeric(r.get("mlbam_id"), errors="coerce")
                if pd.isna(fg_val) or fg_val <= 0:
                    continue
                fg = int(fg_val)
                if fg not in roster_team_by_fg and pd.notna(r.get("team_name")):
                    roster_team_by_fg[fg] = normalize_team_code(r.get("team_name"))
                variants = roster_variants_by_fg.setdefault(fg, set())
                for col in ("mapped_name", "player_name"):
                    val = r.get(col)
                    if pd.notna(val) and str(val).strip():
                        n1 = normalize_name(str(val))
                        n2 = strip_middle_initials(n1)
                        n3 = _normalize_name_no_suffix(str(val))
                        n4 = strip_middle_initials(n3)
                        variants.update(x for x in (n1, n2, n3, n4) if x)
        except Exception as exc:
            logger.debug("Could not read roster variants: %s", exc)

    pred_players = player_ref[["mlbam_id", "Name", "player_role"]].drop_duplicates("mlbam_id")
    name_to_candidates: dict[str, list[tuple[int, str, str, str]]] = {}
    last_team_to_candidates: dict[tuple[str, str], list[tuple[int, str, str, str, str]]] = {}

    for _, prow in pred_players.iterrows():
        fg = int(prow["mlbam_id"])
        pname = str(prow["Name"])
        prole = str(prow["player_role"])
        pteam = roster_team_by_fg.get(fg, "FA")

        n1 = normalize_name(pname)
        n2 = strip_middle_initials(n1)
        n3 = _normalize_name_no_suffix(pname)
        n4 = strip_middle_initials(n3)
        all_keys = {x for x in (n1, n2, n3, n4) if x} | roster_variants_by_fg.get(fg, set())

        for k in all_keys:
            name_to_candidates.setdefault(k, []).append((fg, pname, prole, pteam))

        # Index by (last_name, team) for safe nickname/spelling fallback
        parts = n3.split() if n3 else []
        if len(parts) >= 2 and pteam != "FA":
            last_team_to_candidates.setdefault((parts[-1], pteam), []).append(
                (fg, pname, prole, pteam, parts[0])
            )

    # Also allow roster-only players (not in predictions) as fallback
    roster_only_lookup: dict[str, list[tuple[int, str, str]]] = {}
    for fg, variants in roster_variants_by_fg.items():
        if fg in set(pred_players["mlbam_id"].astype(int)):
            continue
        rteam = roster_team_by_fg.get(fg, "FA")
        for k in variants:
            roster_only_lookup.setdefault(k, []).append((fg, k.title(), rteam))

    mapping: dict[int, tuple[int, str, str]] = {}
    spotrac_players = (
        salary_df.sort_values("Year")
        .groupby("spotrac_id", as_index=False)
        .last()[["spotrac_id", "Player Name", "Team"]]
    )

    for _, srow in spotrac_players.iterrows():
        sp_id = int(srow["spotrac_id"])
        raw_name = str(srow["Player Name"] or "")
        sp_team = normalize_team_code(srow.get("Team"))

        k1 = strip_middle_initials(normalize_name(raw_name))
        k2 = normalize_name(raw_name)
        k3 = strip_middle_initials(_normalize_name_no_suffix(raw_name))
        k4 = _normalize_name_no_suffix(raw_name)

        cands: list[tuple[int, str, str, str]] = []
        for k in (k1, k2, k3, k4):
            if k and k in name_to_candidates:
                # Deduplicate by mlbam_id while preserving order
                seen_fg = set()
                cands = [
                    c for c in name_to_candidates[k]
                    if c[0] not in seen_fg and not seen_fg.add(c[0])
                ]
                break

        if len(cands) == 1:
            fg, pname, prole, _ = cands[0]
            mapping[sp_id] = (fg, pname, prole)
        elif len(cands) > 1:
            # Disambiguate homonyms by matching Spotrac team against active roster team
            team_matches = [c for c in cands if sp_team != "FA" and c[3] == sp_team]
            if len(team_matches) == 1:
                fg, pname, prole, _ = team_matches[0]
                mapping[sp_id] = (fg, pname, prole)
            else:
                active_matches = [c for c in cands if c[3] != "FA"]
                chosen = active_matches[0] if len(active_matches) == 1 else cands[0]
                mapping[sp_id] = (chosen[0], chosen[1], chosen[2])
        else:
            # 1) Safe nickname / 1-edit spelling fallback (requires exact last name + same team + unique match)
            matched_nick = False
            sp_parts = k4.split() if k4 else []
            if len(sp_parts) >= 2 and sp_team != "FA":
                sp_first, sp_last = sp_parts[0], sp_parts[-1]
                lt_cands = last_team_to_candidates.get((sp_last, sp_team), [])
                compat = [c for c in lt_cands if _first_names_compatible(sp_first, c[4])]
                if len(compat) == 1:
                    fg, pname, prole, _, _ = compat[0]
                    mapping[sp_id] = (fg, pname, prole)
                    matched_nick = True

            # 2) Roster-only fallback
            if not matched_nick:
                for k in (k1, k2, k3, k4):
                    if k and k in roster_only_lookup:
                        rcands = roster_only_lookup[k]
                        tmatch = [c for c in rcands if sp_team != "FA" and c[2] == sp_team]
                        chosen = tmatch[0] if tmatch else rcands[0]
                        mapping[sp_id] = (chosen[0], raw_name, "Batter")
                        break

    return mapping


def merge_salary_with_ids(
    salary_df: pd.DataFrame,
    sp_df: pd.DataFrame,
    rp_df: pd.DataFrame,
    batter_df: pd.DataFrame,
    org_data: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """
    Resolve Spotrac contracts to `mlbam_id` and outer-merge with prediction player-years.

    Unlike V1's name-based outer join, resolving `spotrac_id -> mlbam_id` up front
    prevents homonym Cartesian collisions (e.g., Max Muncy LAD vs Max Muncy ATH).
    """
    def _prep_ref(df: pd.DataFrame, default_role: str) -> pd.DataFrame:
        if df.empty:
            return pd.DataFrame(columns=["Name", "mlbam_id", "player_role", "Year"])
        role_col = "player_role" if "player_role" in df.columns else "position_group"
        out = df[["Name", "mlbam_id", "Year"]].copy()
        if role_col in df.columns:
            out["player_role"] = df[role_col].replace({"POS": "Batter", "batter": "Batter", "hitter": "Batter"})
        else:
            out["player_role"] = default_role
        return out

    player_ref = pd.concat(
        [
            _prep_ref(sp_df, "SP"),
            _prep_ref(rp_df, "RP"),
            _prep_ref(batter_df, "Batter"),
        ],
        ignore_index=True,
    )
    # Collapse two-way players to one reference row per (mlbam_id, Year) for contract timeline building
    player_ref = player_ref.drop_duplicates(subset=["mlbam_id", "Year"], keep="first")

    sp_to_fg = _resolve_spotrac_to_fg_id(salary_df, player_ref, org_data=org_data)

    sal = salary_df.copy()
    sal["mlbam_id"] = sal["spotrac_id"].map(lambda sid: sp_to_fg[sid][0] if sid in sp_to_fg else np.nan)
    sal["_matched_name"] = sal["spotrac_id"].map(lambda sid: sp_to_fg[sid][1] if sid in sp_to_fg else np.nan)
    sal["_matched_role"] = sal["spotrac_id"].map(lambda sid: sp_to_fg[sid][2] if sid in sp_to_fg else np.nan)

    matched_sal = sal[sal["mlbam_id"].notna()].copy()
    matched_sal["mlbam_id"] = matched_sal["mlbam_id"].astype(int)
    # If two Spotrac entries mapped to the same (mlbam_id, Year), keep the one with valid Payroll
    matched_sal = (
        matched_sal.sort_values(["Payroll"], ascending=False, na_position="last")
        .drop_duplicates(subset=["mlbam_id", "Year"], keep="first")
    )

    unmatched_count = sal["spotrac_id"].nunique() - matched_sal["spotrac_id"].nunique()
    if unmatched_count > 0 and Config.Pipeline.LOG_UNMATCHED_PLAYERS:
        logger.info(
            "Spotrac ID resolution: matched %d/%d unique players (%d retired/minors/unmatched skipped)",
            matched_sal["spotrac_id"].nunique(),
            sal["spotrac_id"].nunique(),
            unmatched_count,
        )

    merge_cols = ["mlbam_id", "Year", "Payroll", "Status", "Years_of_Service", "_matched_name", "_matched_role"]
    if "Option_Buyout" in matched_sal.columns:
        merge_cols.append("Option_Buyout")
    merged = player_ref.merge(matched_sal[merge_cols], on=["mlbam_id", "Year"], how="outer")

    merged["Name"] = merged["Name"].fillna(merged["_matched_name"])
    merged["player_role"] = merged["player_role"].fillna(merged["_matched_role"]).fillna("Batter")
    merged["position_group"] = merged["player_role"]  # Keep alias for downstream callers during transition
    merged = merged.drop(columns=["_matched_name", "_matched_role"], errors="ignore")

    merged = merged[merged["mlbam_id"].notna()].copy()
    merged["mlbam_id"] = merged["mlbam_id"].astype(int)
    logger.info(
        "Salary merge complete: %d player-year rows across %d unique MLB players",
        len(merged),
        merged["mlbam_id"].nunique(),
    )
    return merged


def complete_years_of_service(
    df: pd.DataFrame,
    batting_history: Optional[pd.DataFrame] = None,
    pitching_history: Optional[pd.DataFrame] = None,
    current_year: int = CURRENT_YEAR,
) -> pd.DataFrame:
    """
    Complete missing `Years_of_Service` values after salary/prediction merging.

    1. Preserve valid Spotrac values and project them linearly across missing years.
    2. Otherwise estimate service seasons from MLB history strictly prior to `current_year`.
    3. Mark fresh debutants (`0` prior seasons) with `Partial_Current_Year = True`.
    """
    result = df.copy()
    if "Years_of_Service" not in result.columns:
        result["Years_of_Service"] = np.nan
    result["Years_of_Service"] = pd.to_numeric(result["Years_of_Service"], errors="coerce")

    if "Partial_Current_Year" not in result.columns:
        result["Partial_Current_Year"] = False
    result["Partial_Current_Year"] = result["Partial_Current_Year"].fillna(False).astype(bool)

    if "mlbam_id" not in result.columns or "Year" not in result.columns:
        return result

    historical_yos: dict[int, int] = {}
    for history in (batting_history, pitching_history):
        if history is None or not {"mlbam_id", "Season"}.issubset(history.columns):
            continue
        h_ids = pd.to_numeric(history["mlbam_id"], errors="coerce")
        h_seasons = pd.to_numeric(history["Season"], errors="coerce")
        h_frame = pd.DataFrame({"mlbam_id": h_ids, "Season": h_seasons}).dropna()
        h_frame = h_frame[h_frame["Season"] < current_year]
        for pid, seasons in h_frame.groupby("mlbam_id")["Season"].nunique().items():
            key = int(pid)
            historical_yos[key] = max(historical_yos.get(key, 0), int(seasons))

    # Load official MLB debut dates (`player_bios.csv`) to determine whether a current-year
    # 0.0-YOS debutant could mathematically reach 172 MLB service days (debut <= April 10).
    debut_dates: dict[int, pd.Timestamp] = {}
    bios_path = Path(__file__).resolve().parents[2] / "data" / "active_roster" / "player_bios.csv"
    if bios_path.exists():
        try:
            bdf = pd.read_csv(bios_path, usecols=["mlbam_id", "mlb_debut_date"], low_memory=False)
            bdf["mlbam_id"] = pd.to_numeric(bdf["mlbam_id"], errors="coerce")
            bdf["mlb_debut_date"] = pd.to_datetime(bdf["mlb_debut_date"], errors="coerce")
            bdf = bdf.dropna(subset=["mlbam_id", "mlb_debut_date"])
            for _, br in bdf.iterrows():
                debut_dates[int(br["mlbam_id"])] = br["mlb_debut_date"]
        except Exception:
            pass
    cutoff_172_date = pd.Timestamp(year=int(current_year), month=4, day=10)
    season_end_date = pd.Timestamp(year=int(current_year), month=9, day=28)

    partial_fixed = 0
    for player_id, group_indices in result.groupby("mlbam_id", dropna=True).groups.items():
        group = result.loc[group_indices].sort_values("Year")
        valid = group.dropna(subset=["Years_of_Service", "Year"])

        if not valid.empty:
            # Always anchor on the LATEST valid Spotrac service-time row so early
            # draft/minor-league or partial pre-arb years never undercount future YoS.
            anchor = valid.iloc[-1]
            anchor_year = float(anchor["Year"])
            anchor_yos = float(anchor["Years_of_Service"])
            missing_indices = group.index[group["Years_of_Service"].isna()]
            if len(missing_indices):
                miss_years = pd.to_numeric(result.loc[missing_indices, "Year"], errors="coerce")
                # If Spotrac only has `current_year` at YOS == 0.0 (no next-year row yet),
                # check official `mlb_debut_date`: debuting after April 10 makes 172 service
                # days impossible, so next season starts at partial YOS (< 1.0 -> 6 yrs left).
                is_partial_rookie = False
                partial_yos = 0.0
                if anchor_year == float(current_year) and anchor_yos == 0.0 and historical_yos.get(int(player_id), 0) == 0:
                    debut_ts = debut_dates.get(int(player_id))
                    if debut_ts is not None and debut_ts.year == int(current_year) and debut_ts > cutoff_172_date:
                        days_rem = max(1, min(171, int((season_end_date - debut_ts).days)))
                        partial_yos = round(days_rem / 1000.0, 3)
                        is_partial_rookie = True
                    elif debut_ts is None:
                        partial_yos = 0.020
                        is_partial_rookie = True

                if is_partial_rookie:
                    partial_fixed += 1
                    result.loc[
                        group.index[result.loc[group.index, "Year"].eq(current_year)],
                        "Partial_Current_Year",
                    ] = True
                    result.loc[missing_indices, "Years_of_Service"] = np.where(
                        miss_years > anchor_year,
                        (partial_yos + (miss_years - anchor_year - 1.0)).clip(lower=0.0),
                        0.0,
                    )
                else:
                    result.loc[missing_indices, "Years_of_Service"] = (
                        miss_years - anchor_year + anchor_yos
                    ).clip(lower=0.0)
            continue

        estimated_yos = historical_yos.get(int(player_id), 0)
        years = pd.to_numeric(group["Year"], errors="coerce")
        if estimated_yos == 0:
            result.loc[
                group.index[result.loc[group.index, "Year"].eq(current_year)],
                "Partial_Current_Year",
            ] = True
            future_years = (years - current_year - 1).clip(lower=0)
        else:
            future_years = (years - current_year).clip(lower=0)
        result.loc[group.index, "Years_of_Service"] = (estimated_yos + future_years).clip(lower=0.0)

    return result
