"""
Contract Timeline Builder
=========================

Normalizes raw contract statuses (`Pre-Arb`, `Arb-1..4`, `Signed`, `Team Option`,
`Player Option`, `Mutual Option`, `Opt-Out`, `Free Agent`) and constructs a
complete player-year control timeline through 2040.

Key V2 Fixes:
- Backfills `CURRENT_YEAR` (and any leading pre-extension years) with service-time
  status (`Pre-Arb` / `Arb-*`) when a pre-debut or rookie extension in Spotrac
  starts in `CURRENT_YEAR + 1`, ensuring Year-1 MLB minimum salary is properly
  imputed rather than left blank.
- Uses `Config.logger` directly (removing legacy `constants.py` dependency).
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from .config import CURRENT_YEAR, logger


def normalize_contract_status(df: pd.DataFrame) -> pd.DataFrame:
    """Normalize raw contract statuses into canonical valuation status labels."""
    result_df = df.copy().sort_values(["mlbam_id", "Year"])

    contract_indicators = (
        "ACTIVE", "INJURED", "RESERVE", "RETAINED", "DEFERRED",
        "BURIED", "BUYOUT", "BONUS", "VOIDED", "SIGNING BONUS",
    )

    def _status_text(value) -> str:
        return "" if pd.isna(value) else str(value).upper().strip()

    def _is_roster_status(value) -> bool:
        status = _status_text(value)
        return status in ("", "-") or any(ind in status for ind in contract_indicators)

    def _is_guaranteed_contract_year(row, group: pd.DataFrame) -> bool:
        if pd.isna(row.get("Payroll")) or not _is_roster_status(row.get("Status")):
            return False

        row_status = _status_text(row.get("Status"))
        # Pure amateur signing bonuses / minor-league buried / pre-arb bonus pools are never
        # guaranteed multi-year MLB free-agent/extension contracts on their own
        if "SIGNING BONUS" in row_status or row_status in ("RESERVE", "BURIED", "RESERVE / BURIED", "RESERVE / MINOR-BURIED"):
            return False

        yos_val = pd.to_numeric(row.get("Years_of_Service"), errors="coerce")
        if pd.notna(yos_val) and float(yos_val) >= 6.0:
            return True

        # Exclude Pre-Arb / Pre-Arb Bonus Pool rows so "-Arb" never triggers arb_mask
        status_series = group["Status"].map(_status_text)
        arb_mask = (
            ~status_series.str.contains(r"PRE[-\s]?ARB", regex=True, na=False)
            & status_series.str.contains(r"\bARB\b|AVOIDED|BYPASSED|FILED|SETTLED", regex=True, na=False)
        )
        row_yr = pd.to_numeric(row.get("Year"), errors="coerce")
        if arb_mask.any():
            last_arb_year = pd.to_numeric(group.loc[arb_mask, "Year"], errors="coerce").max()
            if pd.notna(last_arb_year) and pd.notna(row_yr) and row_yr > last_arb_year:
                return True

        # Genuine pre-FA extensions or multi-year MLB contracts always carry explicit future
        # contract years (or options / UFA after non-bonus paid years) beyond the latest season
        non_bonus_paid = group[
            group["Payroll"].notna()
            & ~group["Status"].map(_status_text).str.contains("SIGNING BONUS|PRE-ARB|BONUS POOL|RESERVE|BURIED", regex=True, na=False)
        ]
        ref_yr = max(float(CURRENT_YEAR), float(row_yr if pd.notna(row_yr) else CURRENT_YEAR))
        future_contract_rows = non_bonus_paid[pd.to_numeric(non_bonus_paid["Year"], errors="coerce") > ref_yr]
        if not future_contract_rows.empty:
            return True

        has_future_option_or_ufa = group[
            (pd.to_numeric(group["Year"], errors="coerce") > float(row_yr if pd.notna(row_yr) else CURRENT_YEAR))
            & group["Status"].map(_status_text).str.contains("CLUB|PLAYER|MUTUAL|VESTING|OPT-OUT|OPT OUT|UFA|FA", regex=True, na=False)
        ]
        return not has_future_option_or_ufa.empty

    def _prep_group(group: pd.DataFrame) -> pd.DataFrame:
        g = group.copy().sort_values("Year")
        g["Next_Status"] = g["Status"].shift(-1)
        g["Guaranteed_Contract_Year"] = g.apply(lambda r: _is_guaranteed_contract_year(r, g), axis=1)

        # Track prior Arb/Avoided rows and Super-2 trigger within each player so
        # `Active / Arb Avoided` and `ARB * (S2)` never regress or repeat `Arb-1 (Super 2)`
        statuses_u = g["Status"].map(_status_text).tolist()
        yos_vals = pd.to_numeric(g.get("Years_of_Service"), errors="coerce").tolist()
        arb_seen = 0
        s2_triggered = any("S2" in s for s in statuses_u)
        arb_index_col = []
        s2_col = []
        for s_u, y_v in zip(statuses_u, yos_vals):
            is_arb_row = bool(
                ("PRE" not in s_u and "ARB" in s_u)
                or any(tok in s_u for tok in ("AVOIDED", "BYPASSED", "FILED", "SETTLED"))
            )
            if is_arb_row:
                arb_seen += 1
                if pd.notna(y_v) and 1.8 <= float(y_v) < 2.95 and arb_seen == 1:
                    s2_triggered = True
                arb_index_col.append(arb_seen)
            else:
                arb_index_col.append(0)
            s2_col.append(s2_triggered)
        g["_Arb_Ordinal"] = arb_index_col
        g["_Player_Super2"] = s2_col
        return g

    def _status_from_service_time(row) -> str | None:
        yos = row.get("Years_of_Service")
        if pd.isna(yos):
            return None
        try:
            yos_float = float(yos)
        except (ValueError, TypeError):
            return None
        if yos_float < 3:
            return "Pre-Arb"
        if yos_float < 4:
            return "Arb-1"
        if yos_float < 5:
            return "Arb-2"
        if yos_float < 6:
            return "Arb-3"
        return "Signed"

    def _normalize_single_status(row) -> str | None:
        if pd.isna(row["Status"]):
            if pd.notna(row["Payroll"]):
                if row.get("Guaranteed_Contract_Year", False):
                    return "Signed"
                return _status_from_service_time(row) or "Signed"
            return None

        status = str(row["Status"]).upper().strip()
        if status == "-":
            if pd.notna(row["Payroll"]):
                if row.get("Guaranteed_Contract_Year", False):
                    return "Signed"
                return _status_from_service_time(row) or "Signed"
            return None

        if status.startswith("$"):
            return "Signed"
        if "OPT-OUT" in status or "OPT OUT" in status:
            return "Opt-Out"
        if "CLUB" in status:
            return "Team Option"
        if "PLAYER" in status:
            return "Player Option"
        if "MUTUAL" in status:
            return "Mutual Option"
        if "VESTING" in status:
            return "Vesting Option"

        if status == "ESTIMATE":
            next_status = str(row["Next_Status"]).upper().strip() if pd.notna(row["Next_Status"]) else ""
            pay_v = pd.to_numeric(row.get("Payroll", row.get("Spotrac_Salary")), errors="coerce")
            if pd.notna(pay_v) and float(pay_v) >= 3_000_000.0 and not any(x in next_status for x in ("ARB", "UFA", "FA")):
                return "Signed"
            if any(x in next_status for x in ("UFA", "FA")):
                return "Arb-3"
            if "ARB 1" in next_status:
                return "Pre-Arb"
            if "ARB 2" in next_status:
                return "Arb-1"
            if "ARB 3" in next_status:
                return "Arb-2"
            if "ARB 4" in next_status:
                return "Arb-3"
            return "Pre-Arb"

        if any(tok in status for tok in ("AVOIDED", "BYPASSED", "FILED", "SETTLED")):
            next_status = str(row["Next_Status"]).upper().strip() if pd.notna(row["Next_Status"]) else ""
            is_s2_p = bool(row.get("_Player_Super2", False))
            if "ARB 2" in next_status:
                return "Arb-1 (Super 2)" if is_s2_p else "Arb-1"
            if "ARB 3" in next_status:
                return "Arb-2"
            if "ARB 4" in next_status:
                return "Arb-3"
            if "UFA" in next_status:
                return "Arb-4" if is_s2_p else "Arb-3"

            arb_ord = int(row.get("_Arb_Ordinal", 0) or 0)
            yos_v = pd.to_numeric(row.get("Years_of_Service"), errors="coerce")
            if pd.notna(yos_v) and float(yos_v) >= 6.0 and arb_ord == 0:
                return "Signed"
            if arb_ord == 1:
                if is_s2_p or (pd.notna(yos_v) and 1.8 <= float(yos_v) < 2.95):
                    return "Arb-1 (Super 2)"
                return "Arb-1"
            if arb_ord in (2, 3, 4):
                return f"Arb-{arb_ord}"
            if pd.notna(yos_v):
                if float(yos_v) < 3.0:
                    return "Arb-1 (Super 2)"
                if float(yos_v) < 4.0:
                    return "Arb-2" if is_s2_p else "Arb-1"
                if float(yos_v) < 5.0:
                    return "Arb-3" if is_s2_p else "Arb-2"
                if float(yos_v) < 6.0:
                    return "Arb-4" if is_s2_p else "Arb-3"
            return "Signed"

        if "PRE" in status and "ARB" in status:
            return "Pre-Arb"

        if "ARB" in status:
            # Always check explicit Arb tier digits (ARB 4 / ARB 3 / ARB 2) BEFORE S2,
            # because Spotrac labels later Super-2 years as "ARB 2 (S2)", "ARB 3 (S2)", etc.
            if "ARB 4" in status:
                return "Arb-4"
            if "ARB 3" in status:
                return "Arb-3"
            if "ARB 2" in status:
                return "Arb-2"
            if "S2" in status:
                return "Arb-1 (Super 2)"
            arb_ord = int(row.get("_Arb_Ordinal", 0) or 0)
            if arb_ord >= 2:
                return f"Arb-{min(4, arb_ord)}"
            return "Arb-1 (Super 2)" if bool(row.get("_Player_Super2", False)) else "Arb-1"

        if any(x in status for x in ("UFA", "RFA", "FA", "FREE AGENT")):
            return "Free Agent"

        if any(ind in status for ind in contract_indicators):
            if row.get("Guaranteed_Contract_Year", False):
                return "Signed"
            service_status = _status_from_service_time(row)
            if service_status is not None:
                return service_status
            if pd.notna(row["Payroll"]):
                return "Signed"
            return None

        if pd.notna(row["Payroll"]):
            return "Signed"
        return "Unknown"

    groups = []
    for player_id, group in result_df.groupby("mlbam_id"):
        processed = _prep_group(group)
        if "mlbam_id" not in processed.columns:
            processed["mlbam_id"] = player_id
        groups.append(processed)
    result_df = pd.concat(groups, ignore_index=True)
    result_df["Normalized_Status"] = result_df.apply(_normalize_single_status, axis=1)

    # Enforce strict monotonic Arb progression per player without gaps or backwards resets
    # (e.g. fixes Super Two Spotrac /yearly rows where 2027=Arb-2 precedes 2028=Arb-4 -> 2027=Arb-3).
    _arb_ord_map = {"Arb-1": 1, "Arb-1 (Super 2)": 1, "Arb-2": 2, "Arb-3": 3, "Arb-4": 4}
    _ord_to_label = {1: "Arb-1", 2: "Arb-2", 3: "Arb-3", 4: "Arb-4"}
    result_df = result_df.sort_values(["mlbam_id", "Year"]).reset_index(drop=True)
    for _, grp_idx in result_df.groupby("mlbam_id", sort=False).groups.items():
        idxs = list(grp_idx)
        # Backward pass: if year+1 is Arb-m (m >= 2) and year is Arb-k with k != m-1, align year -> Arb-(m-1)
        for pos in range(len(idxs) - 2, -1, -1):
            i_cur, i_nxt = idxs[pos], idxs[pos + 1]
            yr_cur = int(result_df.at[i_cur, "Year"])
            yr_nxt = int(result_df.at[i_nxt, "Year"])
            if yr_nxt != yr_cur + 1:
                continue
            st_cur = str(result_df.at[i_cur, "Normalized_Status"] or "")
            st_nxt = str(result_df.at[i_nxt, "Normalized_Status"] or "")
            if st_cur in _arb_ord_map and st_nxt in _arb_ord_map:
                o_cur, o_nxt = _arb_ord_map[st_cur], _arb_ord_map[st_nxt]
                if o_nxt > o_cur + 1 and (o_nxt - 1) in _ord_to_label:
                    result_df.at[i_cur, "Normalized_Status"] = _ord_to_label[o_nxt - 1]
                elif o_nxt < o_cur:
                    # Backwards reset (e.g. Arb-3 -> Arb-1): trust the forward Spotrac anchor if o_nxt == 1 -> Pre-Arb
                    result_df.at[i_cur, "Normalized_Status"] = "Pre-Arb" if o_nxt == 1 else _ord_to_label[o_nxt - 1]

    return result_df.drop(
        columns=["Next_Status", "Guaranteed_Contract_Year", "_Arb_Ordinal", "_Player_Super2"],
        errors="ignore",
    )


def check_none_statuses(contract_data: pd.DataFrame) -> list[dict]:
    """Identify any players still missing `Normalized_Status` on their latest row."""
    problems = []
    for player_id, player_data in contract_data.groupby("mlbam_id"):
        player_data = player_data.sort_values("Year")
        if pd.isna(player_data.iloc[-1]["Normalized_Status"]):
            problems.append({
                "mlbam_id": player_id,
                "Name": player_data.iloc[0].get("Name", "?"),
                "Latest Year": int(player_data["Year"].max()),
            })
    if problems:
        logger.warning("Found %d players with unresolved latest contract status", len(problems))
    return problems


def generate_contract_timeline(df: pd.DataFrame, current_year: int = CURRENT_YEAR) -> pd.DataFrame:
    """
    Build each player's complete year-by-year contract progression (`Pre-Arb` -> `Arb` -> `Free Agent`).
    """
    result_df = df.copy()

    def _project_yos(anchor_yos, anchor_year: int, target_year: int, partial_anchor: bool = False) -> float:
        if pd.isna(anchor_yos):
            return np.nan
        offset = int(target_year) - int(anchor_year)
        if partial_anchor and offset > 0:
            offset -= 1
        return max(0.0, float(anchor_yos) + offset)

    def _tier_from_yos(yos_val: float) -> str:
        if pd.isna(yos_val) or yos_val < 3.0:
            return "Pre-Arb"
        if yos_val < 4.0:
            return "Arb-1"
        if yos_val < 5.0:
            return "Arb-2"
        if yos_val < 6.0:
            return "Arb-3"
        return "Free Agent"

    def _process_player(group: pd.DataFrame) -> pd.DataFrame:
        player_rows = group.copy().sort_values("Year")
        is_super2 = any("Super 2" in str(s) for s in player_rows["Normalized_Status"])

        # Enforce explicit Spotrac Free Agent boundary
        explicit_fa_years = player_rows.loc[player_rows["Normalized_Status"] == "Free Agent", "Year"]
        first_explicit_fa_year = int(explicit_fa_years.min()) if len(explicit_fa_years) else None
        if first_explicit_fa_year is not None:
            player_rows.loc[player_rows["Year"] >= first_explicit_fa_year, "Normalized_Status"] = "Free Agent"

        valid_status_mask = player_rows["Normalized_Status"].notna()
        non_fa_mask = valid_status_mask & (player_rows["Normalized_Status"] != "Free Agent")

        has_active_team = (
            "Team" in player_rows.columns
            and player_rows["Team"].notna().any()
            and not player_rows["Team"].dropna().astype(str).isin(["", "FA"]).all()
        )

        # Case 1: No Spotrac contract rows at all
        if not valid_status_mask.any():
            if has_active_team:
                first_year = int(player_rows["Year"].min())
                yos_vals = player_rows.loc[
                    (player_rows["Year"] <= first_year) & player_rows["Years_of_Service"].notna(),
                    "Years_of_Service",
                ]
                partial_current = bool(
                    player_rows.loc[player_rows["Year"] == first_year, "Partial_Current_Year"].any()
                ) if "Partial_Current_Year" in player_rows.columns else False
                starting_yos = float(yos_vals.iloc[-1]) if len(yos_vals) else 0.0
                end_yos = starting_yos + (0.0 if partial_current else 1.0)

                if end_yos >= 6.0:
                    player_rows["Normalized_Status"] = "Free Agent"
                else:
                    for idx, r in player_rows.iterrows():
                        yr = int(r["Year"])
                        proj_yos = _project_yos(starting_yos, first_year, yr, partial_anchor=partial_current)
                        player_rows.loc[idx, "Normalized_Status"] = _tier_from_yos(proj_yos)

                    fa_start_year = first_year + math.ceil(max(0.0, 6.0 - starting_yos)) + (1 if partial_current else 0)
                    if fa_start_year <= 2040 and not (player_rows["Year"] == fa_start_year).any():
                        new_row = {
                            col: player_rows.iloc[0][col]
                            for col in player_rows.columns
                            if col not in ("Year", "Normalized_Status", "Status", "Payroll", "Option_Buyout")
                        }
                        new_row["Year"] = fa_start_year
                        if "Years_of_Service" in new_row:
                            new_row["Years_of_Service"] = _project_yos(
                                starting_yos, first_year, fa_start_year, partial_anchor=partial_current
                            )
                        if "Partial_Current_Year" in new_row:
                            new_row["Partial_Current_Year"] = False
                        new_row["Normalized_Status"] = "Free Agent"
                        new_row["Status"] = np.nan
                        new_row["Payroll"] = np.nan
                        player_rows = pd.concat([player_rows, pd.DataFrame([new_row])], ignore_index=True)
            else:
                player_rows["Normalized_Status"] = "Free Agent"
            return player_rows

        # Case 2: Backfill any blank years BEFORE the first Spotrac contract row
        # (e.g., pre-debut / rookie extension starting in CURRENT_YEAR + 1)
        first_valid_year = int(player_rows.loc[valid_status_mask, "Year"].min())
        leading_blank_mask = (
            player_rows["Normalized_Status"].isna()
            & (player_rows["Year"] >= current_year)
            & (player_rows["Year"] < first_valid_year)
        )
        if leading_blank_mask.any():
            for idx in player_rows.index[leading_blank_mask]:
                if has_active_team:
                    yos_val = player_rows.loc[idx, "Years_of_Service"] if "Years_of_Service" in player_rows.columns else 0.0
                    tier = _tier_from_yos(0.0 if pd.isna(yos_val) else float(yos_val))
                    player_rows.loc[idx, "Normalized_Status"] = "Pre-Arb" if tier == "Free Agent" else tier
                else:
                    player_rows.loc[idx, "Normalized_Status"] = "Free Agent"

        # Case 3: Project forward from the last valid non-FA status
        valid_status_mask = player_rows["Normalized_Status"].notna()
        non_fa_mask = valid_status_mask & (player_rows["Normalized_Status"] != "Free Agent")
        last_valid_idx = player_rows[non_fa_mask].index[-1] if non_fa_mask.any() else player_rows[valid_status_mask].index[-1]

        latest_status = player_rows.loc[last_valid_idx, "Normalized_Status"]
        latest_year = int(player_rows.loc[last_valid_idx, "Year"])

        anchor_yos = player_rows.loc[last_valid_idx, "Years_of_Service"]
        if pd.isna(anchor_yos):
            prior_yos = player_rows.loc[
                (player_rows["Year"] <= latest_year) & player_rows["Years_of_Service"].notna(),
                "Years_of_Service",
            ]
            anchor_yos = prior_yos.iloc[-1] if len(prior_yos) else np.nan
        anchor_partial = bool(
            player_rows.loc[player_rows.index == last_valid_idx, "Partial_Current_Year"].any()
        ) if "Partial_Current_Year" in player_rows.columns else False

        if latest_status == "Free Agent":
            player_rows.loc[player_rows["Normalized_Status"].isna(), "Normalized_Status"] = "Free Agent"
            return player_rows

        new_statuses: list[tuple[str, int]] = []
        if latest_status.startswith("Arb-4"):
            new_statuses = [("Free Agent", 1)]
        elif latest_status.startswith("Arb-3"):
            new_statuses = [("Arb-4", 1), ("Free Agent", 2)] if is_super2 else [("Free Agent", 1)]
        elif latest_status.startswith("Arb-2"):
            new_statuses = (
                [("Arb-3", 1), ("Arb-4", 2), ("Free Agent", 3)]
                if is_super2
                else [("Arb-3", 1), ("Free Agent", 2)]
            )
        elif latest_status.startswith("Arb-1"):
            new_statuses = (
                [("Arb-2", 1), ("Arb-3", 2), ("Arb-4", 3), ("Free Agent", 4)]
                if is_super2
                else [("Arb-2", 1), ("Arb-3", 2), ("Free Agent", 3)]
            )
        elif latest_status == "Pre-Arb":
            if pd.notna(anchor_yos):
                end_of_season_yos = float(anchor_yos) + (0.0 if anchor_partial else 1.0)
                remaining_pre_arb = math.ceil(max(0.0, 3.0 - end_of_season_yos))
            else:
                pre_arb_years = len(player_rows[player_rows["Normalized_Status"] == "Pre-Arb"])
                remaining_pre_arb = max(0, 3 - pre_arb_years)

            year_offset = 0
            for _ in range(remaining_pre_arb):
                year_offset += 1
                new_statuses.append(("Pre-Arb", year_offset))

            arb1_status = "Arb-1 (Super 2)" if is_super2 else "Arb-1"
            if is_super2:
                new_statuses.extend([
                    (arb1_status, year_offset + 1),
                    ("Arb-2", year_offset + 2),
                    ("Arb-3", year_offset + 3),
                    ("Arb-4", year_offset + 4),
                    ("Free Agent", year_offset + 5),
                ])
            else:
                new_statuses.extend([
                    (arb1_status, year_offset + 1),
                    ("Arb-2", year_offset + 2),
                    ("Arb-3", year_offset + 3),
                    ("Free Agent", year_offset + 4),
                ])
        else:
            payroll_years = player_rows[player_rows["Payroll"].notna()]["Year"]
            last_contract_year = int(payroll_years.max()) if len(payroll_years) else latest_year
            if (
                latest_status == "Signed"
                and pd.isna(player_rows.loc[last_valid_idx, "Payroll"])
                and latest_year > last_contract_year
            ):
                # Trailing unpaid Signed row after last paid year is the Free Agent boundary
                player_rows.loc[last_valid_idx, "Normalized_Status"] = "Free Agent"
                new_statuses = [("Free Agent", 1)]
            elif (
                latest_status == "Signed"
                and pd.notna(anchor_yos)
                and float(anchor_yos) + (0.0 if anchor_partial else 1.0) < 6.0
                and last_contract_year <= current_year
            ):
                # Defensive guard: a player with < 6.0 YoS on a 1-year pre-FA deal still
                # enters Arb / Pre-Arb club control rather than becoming an immediate FA.
                end_yos = float(anchor_yos) + (0.0 if anchor_partial else 1.0)
                offset = 0
                yos_cursor = end_yos
                while yos_cursor < 6.0 and offset < 6:
                    offset += 1
                    new_statuses.append((_tier_from_yos(yos_cursor), offset))
                    yos_cursor += 1.0
                new_statuses.append(("Free Agent", offset + 1))
            else:
                year_offset = max(1, int(last_contract_year - latest_year + 1))
                new_statuses = [("Free Agent", year_offset)]

        for status, year_offset in new_statuses:
            target_year = int(latest_year + year_offset)
            if first_explicit_fa_year is not None and target_year >= first_explicit_fa_year:
                continue
            year_mask = player_rows["Year"] == target_year
            if year_mask.any():
                blank_mask = year_mask & player_rows["Normalized_Status"].isna()
                player_rows.loc[blank_mask, "Normalized_Status"] = status
            elif target_year <= 2040:
                new_row = {
                    col: player_rows.iloc[0][col]
                    for col in player_rows.columns
                    if col not in ("Year", "Normalized_Status", "Status", "Payroll", "Option_Buyout")
                }
                new_row["Year"] = target_year
                if "Years_of_Service" in new_row:
                    new_row["Years_of_Service"] = _project_yos(
                        anchor_yos, latest_year, target_year, partial_anchor=anchor_partial
                    )
                if "Partial_Current_Year" in new_row:
                    new_row["Partial_Current_Year"] = False
                new_row["Normalized_Status"] = status
                new_row["Status"] = np.nan
                new_row["Payroll"] = np.nan
                player_rows = pd.concat([player_rows, pd.DataFrame([new_row])], ignore_index=True)

        # Fill any remaining interior/trailing blanks
        player_rows = player_rows.sort_values("Year")
        fa_years = player_rows[player_rows["Normalized_Status"] == "Free Agent"]["Year"]
        if len(fa_years) > 0:
            first_fa_year = int(fa_years.min())
            none_after_fa = (player_rows["Year"] >= first_fa_year) & player_rows["Normalized_Status"].isna()
            player_rows.loc[none_after_fa, "Normalized_Status"] = "Free Agent"

        still_blank = player_rows["Normalized_Status"].isna()
        if still_blank.any():
            player_rows.loc[still_blank, "Normalized_Status"] = (
                "Pre-Arb" if has_active_team else "Free Agent"
            )

        return player_rows

    groups = []
    for player_id, group in result_df.groupby("mlbam_id"):
        processed = _process_player(group)
        if "mlbam_id" not in processed.columns:
            processed["mlbam_id"] = player_id
        groups.append(processed)
    result_df = pd.concat(groups, ignore_index=True)
    result_df = result_df.sort_values(["mlbam_id", "Year"]).reset_index(drop=True)

    # Final post-synthesis monotonicity guard: ensure leading/synthesized Arb rows
    # never skip or jump backwards into an explicit Spotrac Arb anchor (e.g. 2026 Arb-3 -> 2027 Arb-1).
    _arb_ord_map = {"Arb-1": 1, "Arb-1 (Super 2)": 1, "Arb-2": 2, "Arb-3": 3, "Arb-4": 4}
    _ord_to_label = {1: "Arb-1", 2: "Arb-2", 3: "Arb-3", 4: "Arb-4"}
    for _, grp_idx in result_df.groupby("mlbam_id", sort=False).groups.items():
        idxs = list(grp_idx)
        for pos in range(len(idxs) - 2, -1, -1):
            i_cur, i_nxt = idxs[pos], idxs[pos + 1]
            yr_cur = int(result_df.at[i_cur, "Year"])
            yr_nxt = int(result_df.at[i_nxt, "Year"])
            if yr_nxt != yr_cur + 1:
                continue
            st_cur = str(result_df.at[i_cur, "Normalized_Status"] or "")
            st_nxt = str(result_df.at[i_nxt, "Normalized_Status"] or "")
            if st_cur in _arb_ord_map and st_nxt in _arb_ord_map:
                o_cur, o_nxt = _arb_ord_map[st_cur], _arb_ord_map[st_nxt]
                if o_nxt > o_cur + 1 and (o_nxt - 1) in _ord_to_label:
                    result_df.at[i_cur, "Normalized_Status"] = _ord_to_label[o_nxt - 1]
                elif o_nxt < o_cur:
                    result_df.at[i_cur, "Normalized_Status"] = "Pre-Arb" if o_nxt == 1 else _ord_to_label[o_nxt - 1]

    return result_df


def validate_fa_years(contract_timeline: pd.DataFrame) -> list[dict]:
    """Verify every player has an explicit Free Agent transition year."""
    missing_fa = []
    for idfg, group in contract_timeline.groupby("mlbam_id"):
        if not (group["Normalized_Status"] == "Free Agent").any():
            missing_fa.append({
                "mlbam_id": idfg,
                "Player": group["Name"].iloc[0] if "Name" in group.columns else "?",
                "Last Status": group.sort_values("Year")["Normalized_Status"].iloc[-1],
                "Last Year": int(group["Year"].max()),
            })
    if missing_fa:
        logger.warning("Found %d players missing Free Agent status", len(missing_fa))
    return missing_fa


def extend_fa_timeline(timeline_df: pd.DataFrame) -> pd.DataFrame:
    """Extend Free Agent rows through 2040 so 15-year projections merge cleanly."""
    timeline_df = timeline_df.copy()
    fa_years = (
        timeline_df[timeline_df["Normalized_Status"] == "Free Agent"]
        .groupby("mlbam_id")["Year"]
        .min()
        .reset_index()
    )
    if fa_years.empty:
        return timeline_df

    role_col = "player_role" if "player_role" in timeline_df.columns else "position_group"
    future_rows = []
    for _, row in fa_years.iterrows():
        idfg = row["mlbam_id"]
        p_rows = timeline_df[timeline_df["mlbam_id"] == idfg]
        player_info = p_rows.iloc[0]
        max_year = int(p_rows["Year"].max())
        role_val = player_info.get(role_col, "Batter")

        for year in range(max_year + 1, 2041):
            rec = {
                "Name": player_info.get("Name", ""),
                "mlbam_id": idfg,
                "player_role": role_val,
                "position_group": role_val,
                "Year": year,
                "Team": player_info.get("Team", np.nan),
                "Payroll": np.nan,
                "Status": np.nan,
                "Normalized_Status": "Free Agent",
            }
            if "mlbam_id" in timeline_df.columns:
                rec["mlbam_id"] = player_info.get("mlbam_id", np.nan)
            future_rows.append(rec)

    if future_rows:
        extended = pd.concat([timeline_df, pd.DataFrame(future_rows)], ignore_index=True)
    else:
        extended = timeline_df

    return (
        extended.sort_values(["mlbam_id", "Year"])
        .drop_duplicates(subset=["mlbam_id", "Year"], keep="first")
        .reset_index(drop=True)
    )
