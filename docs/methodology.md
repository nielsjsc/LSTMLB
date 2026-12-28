# BaseballValues: Projection & Valuation Technical Reference

**Live Site:** [baseballvalues.com](https://baseballvalues.com) · **Repository:** [github.com/nielsjsc/LSTMLB](https://github.com/nielsjsc/LSTMLB)  
**Model Version:** V3 (Restored Kalman + `softplus` Contender S-Curve, 2026 ROS Cutoff) · **Deterministic Seed:** `SEED = 42`

---

## 1. End-to-End Architecture

```mermaid
flowchart TD
    A["MLB Stats API + Baseball Savant<br/>MiLB + 30-Club Spotrac Contracts"] --> B["Stage 1: Causal Kalman State-Space<br/>Era/Park Neutralization + Fay-Herriot FV Priors<br/>Student-t Updates + Regime Shift Resets"]
    B --> C["Stage 2: Causal Ridge DAG + MiLB Blend<br/>BABIP/LD%/xBABIP Stabilization Floors<br/>50/50 Ridge + Monotonic GBDT MiLB Ensemble"]
    C --> D["Stage 3: Defense, Baserunning & Playing Time<br/>Marcel FRV (0.65x 1-yr) + G-Based Injury-DH Profiles<br/>Individualized PA/IP + Park-Neutral fWAR"]
    D --> E["Stage 4: Softplus Contender S-Curve Pricing<br/>Batters, SPs & Leverage-Adjusted RPs<br/>Asymmetric W_econ + FIP Kickers + Two-Way Slot"]
    E --> F["Stage 5: 1,000-Path Vectorized Monte Carlo<br/>Empirical w_perm + FV>=55 Boom/Bust Mixture<br/>Newton-Raphson Martingale + Dynamic Arb/Options"]
    F --> G["Exact $1 Bridge & Outputs<br/>Expected, P10, P50, P90 + Pre-Debut Prospects"]
```

---

## 2. Projection Engine (`engine/projections/`)

### 2.1 Era-Neutral Centering & Upstream Park Neutralization
- **Era Centering:** Every historical MLB season is centered against its league-year mean (`d_{i,t} = y_{i,t} - \bar{y}_t`) before entering the Kalman filter so dead-ball, juiced-ball (2019), and modern run environments share a stationary scale.
- **Upstream Park Neutralization (`causal_kalman.py`):** Historical batting `ISO`, `BABIP`, and `HR/FB` are divided unconditionally by Baseball Savant residual park factors `get_woba_residual_factor(Team)` from `engine/projections/park_factors.py` (including Sutter Health Park `'ATH': 109`, Coors Field `'COL': 112`, T-Mobile Park `'SEA': 94`). Because Causal Kalman outputs are park-neutral, `war_engine.py` computes `wRC+` and batting runs directly without double-adjusting (`ENABLE_PARK_FACTOR_ADJUSTMENT = False`).

### 2.2 Hierarchical Fay-Herriot Priors & Student-t Robust Kalman Filter
- **Fay-Herriot Prior:** Each player initializes at debut from a hierarchical prior conditioned on scouting peak `FV` and age:
  $$x_i = \left[1,\; \mathbf{1}_{\text{FV}},\; \frac{\text{FV}-50}{10},\; \frac{\text{clip}(24 - \text{Age}, -4, 5)}{3},\; \frac{\text{FV}-50}{10}\cdot \max\!\left(0, \frac{24 - \text{Age}}{3}\right)\right]$$
- **Measurement Noise & Student-t Damping:** For observed volume $n_k$ (`PA` or `IP`):
  $$R_{\text{base}} = \sigma_{\text{season}}^2 + \frac{\sigma_{\text{obs}}^2}{n_k}, \qquad z^2 = \frac{(y_k - m_k)^2}{P_k + R_{\text{base}}}$$
  - **Established seasons** (`is_established_step` and no physical regime shift):
    $$R = R_{\text{base}} \cdot \max\!\left(1.0,\; \frac{\nu + z^2}{\nu + 1}\right)$$
  - **1-season rookie debuts** (`not is_established_step` and no physical regime shift, $\nu_{\text{rookie}} = 7.0$):
    $$R = R_{\text{base}} \cdot \max\!\left(1.55,\; \frac{7.0 + z^2}{8.0}\right)$$
    Flooring established updates at `1.0x` prevents `|z| < 1` from artificially shrinking noise, while the `1.55x` 1-season rookie floor ensures single-season surges or slumps regress appropriately toward the player's youth/`FV` prior.
  - **Physical Regime Shifts:** Verified `SP <-> RP` transitions or fastball velocity jumps (`>= +1.5 mph`) reset state variance `P` and bypass Student-t damping so real physical breakouts update immediately.

### 2.3 Causal Ridge DAG, Stabilization Floors & Multi-Year Rollout
- **Batter Stabilization Floors:** To prevent 1-year batted-ball luck from bypassing regression through DAG covariates, minimum stabilization priors are enforced on `BABIP` (`n_0 >= 950 PA`), `LD%` (`n_0 >= 700 PA`), and `xBABIP_imp` (`n_0 >= 700 PA`).
- **MiLB-to-MLB Translation Ensemble (`milb_translations.py`):** For early-career MLB players (`< 600 PA` batters, `< 150 IP` pitchers), filtered states blend with a strictly causal **50/50 Ridge + Monotonic `HistGradientBoosting`** ensemble trained on 2014–2025 upper-MiLB (`AAA`, `AA`, `A+`) to MLB transitions using level-adjusted rates and age-to-level.
- **Multi-Year Epistemic Persistence (`year_offset >= 2`):**
  $$d_{t+1} = d_{\text{prior}} + \kappa \cdot (d_t - d_{\text{prior}}) + \Delta_{\text{age}}(\text{Age}_{t+1})$$
  - Standard Batters: $\kappa = 0.850 + 0.135 \cdot \text{clip}(\text{c\_pa} / 1500, 0, 1)$
  - Low-sample `FV <= 45` / unranked Batters (`c_pa < 600`): $\kappa = 0.780 + 0.205 \cdot \text{clip}(\text{c\_pa} / 1500, 0, 1)$
  - Pitchers: $\kappa = 0.850 + 0.135 \cdot \text{clip}(\text{c\_ip} / V_{\text{stab}}, 0, 1)$ with $V_{\text{stab}} = 350\text{ IP}$ (SP) / $140\text{ IP}$ (RP).

### 2.4 Fielding, Baserunning, Position Profiles & Playing Time
- **Marcel Fielding & Sprint-Speed Baserunning (`projection_engine.py`):** Fielding uses 5/4/3 season weighting with Statcast reliability shrinkage (`OAA`, framing, arm, blocking) plus an additional **`0.65x`** reliability multiplier when `len(seasons_data) == 1`. Baserunning (`BsR`) regresses toward a causal Statcast sprint-speed prior (`-0.265 + 1.391 * (sprint_speed - 27.0)` per `150G`, falling back to `0.0` if missing).
- **`G`-Based Injury-Aware Position Profiles (`position_profiles.py`):** Trailing 1–2 qualifying seasons blended `0.65 / 0.35`, with duplicate `(mlbam_id, Season, Pos)` rows deduplicated. DH games are inferred via fielding **games played (`G`)** (`dh_games = max(0, total_games - total_field_g)`) while field splits weight by `GS`. For young primary defenders (`Age <= 26.5`, primary pos not in `{C, 1B, DH}`, defensive share `>= 45%`, `DH > 12%`) with `il_days >= 20` or `total_games <= 105`, temporary injury-DH inflation regresses toward `10%`: `new_dh = 0.10 + 0.15 * (dh - 0.10)`.
- **Individualized Playing Time (`playing_time.py`):** Combines 3-year revealed usage, durability recovery, a symmetric **`0.50x` run-equivalent glove & baserunning adjustment** (`clip(0.50 * 1.38 * (Fld/150 + BsR/150), -15, +15)` wRC+ pts), post-debut Triple-A demotion guards, catcher workload rules, and 1-season rookie caps (`515 PA` for `FV <= 45` / unranked; `635 PA` general) with no league-wide conservation distortion.

---

## 3. Market Pricing & Monte Carlo Valuation (`engine/valuation/`)

### 3.1 Asymmetric Hedonic `W_econ` & Analytical `softplus` Contender S-Curve
For batters, open-market pricing rewards offense at `1.0x`, discounts positive glove-only value (`0.72x` `Pos` non-`C`, `0.85x` `Pos` primary `C`, `0.55x` `Fld`), and applies `0.80x` to negative defensive/DH adjustments:
$$W_{\text{econ}} = \text{Off\_WAR} + w_{\text{pos}} \cdot \max(\text{Pos\_WAR}, 0) + 0.80 \cdot \min(\text{Pos\_WAR}, 0) + 0.55 \cdot \max(\text{Fld\_WAR}, 0) + 0.80 \cdot \min(\text{Fld\_WAR}, 0)$$

For Batters and Starting Pitchers, single-season production value (`BASE_YEAR = 2026`, `4.0%/yr` inflation) is the exact closed-form integral of a $C^\infty$-smooth two-sigmoid marginal `$/WAR` schedule anchored at $V(0) = 0$:
$$F(w) = m_0 w + \frac{m_{\text{peak}} - m_0}{k_1}\operatorname{softplus}\!\big(k_1(w - c_1)\big) - \frac{m_{\text{peak}} - m_{\text{cap}}}{k_2}\operatorname{softplus}\!\big(k_2(w - c_2)\big), \qquad V(w) = \big(F(\max(w, 0)) - F(0)\big)\cdot\text{inflation}$$

This pays a modest depth floor (`m0`) below `2.0 WAR`, ramps steeply through the `2.0 -> 4.0 WAR` playoff-leverage zone (`m_peak`), and tapers smoothly above `c2` (`m_cap`) so elite seasons stay grounded in MLB free-agent reality. Roster washout thresholds (`1.35 WAR` Batters / `0.95 WAR` SPs / `0.60 WAR` RPs) remain strictly decoupled from economic pricing. Swingmen with `GS >= 10` (or `GS/G >= 0.40`) are priced as SPs; multi-inning swingmen with `4 <= GS < 10` blend SP and RP pricing smoothly by `GS / 10`.

| Parameter | Batter | SP | RP (Rate-Weighted) |
| :--- | :---: | :---: | :---: |
| Curve Form | `softplus` S-Curve on `W_econ` | `softplus` S-Curve on `WAR` | `softplus` S-Curve on `w_eff = max(WAR,0)·(60/clip(IP,30,95))^0.70` |
| Depth Floor (`m0`) | `\$1.5M/WAR` | `\$3.8M/WAR` | `\$1.4M/WAR` |
| Contender Ramp (`c1`, `k1`, `m_peak`) | `c1 = 2.50` (`2.15` `C`), `k1 = 2.55`, `\$25.2M` | `c1 = 2.72`, `k1 = 2.45`, `\$21.0M` | `c1 = 0.58`, `k1 = 6.50`, `\$20.0M` |
| Upper Taper (`c2`, `k2`, `m_cap`) | `c2 = 5.60`, `k2 = 1.90`, `\$14.5M` | `c2 = 5.05`, `k2 = 1.95`, `\$12.2M` | `c2 = 1.45`, `k2 = 3.20`, `\$11.5M` |
| FIP / Dominance Kicker | — | `+\$1.20M` per run below `4.05 FIP` above `2.00 WAR` | `+\$5.50M` per run below `3.82 FIP` (gated `0.48 -> 0.73 w_eff`) |
| Two-Way (`SP/DH`) | Priced on `max(Batter, SP)` with smooth `c1` shift `0.75 * clip(min(WAR_bat, WAR_pit) / 1.5, 0, 1)` and pitching-only `FIP` kicker | | |

### 3.2 1,000-Path Vectorized Monte Carlo (`monte_carlo.py`, `SEED = 42`)
- **Strict Mean Alignment:** `career_prior` mean overwrite is disabled (`alpha0 = 0.0`). Simulated expected WAR matches displayed projected WAR.
- **Empirical Permanent Variance Share (`w_perm`, 2015–2026 ICC study):**
  - Batters: `0.54` through age 28, tapering linearly to `0.44` at age 34.
  - SPs: `0.50` through age 28, tapering linearly to `0.46` at age 34.
  - RPs: Empirically calibrated **zero-mean Split-Normal `Stuff` permanent shock** (`stuff_z = 0.45·z(vFA) + 0.35·z(SwStr%) + 0.20·z(K%)`, `sigma_dn = 0.36–0.44`, `sigma_up = 0.28–0.64`, centered by `1 / sqrt(2π)` so `E[perm] == 0.0` strictly, tapered past Age 30). Transitory `AR(1)` (`ρ = 0.75`) scales by `sqrt(1 - w_perm)`.
- **Probabilistic `FV >= 55` 3-Regime Boom/Regular/Bust Mixture:**
  - Active for young unproven Batters & SPs (`Age <= 24`, fading to `25.5`; gated `0% -> 100%` across `FV 52.5 -> 55.0`), blended **probabilistically per path** with `mix_prob = unproven_feat * age_blend * fv_gate * boom_scale`.
  - `boom_scale = clip((5.2 - mu_yr) / 2.5, 0.0, 1.0)` (Batters) / `clip((4.5 - mu_yr) / 2.0, 0.0, 1.0)` (SPs) smoothly transitions `5+ WAR` rookies onto the standard split-normal without centering distortion.
  - Centered knots: `FV >= 65` (`p_boom = 0.23`, `+2.6 Bat / +1.8 SP`; `p_bust = 0.20`, `-1.6`), `FV 60` (`0.16`, `+2.3 / +1.5`; `0.25`, `-1.6`), `FV 55` (`0.08`, `+1.9 / +1.2`; `0.28`, `-1.6`), ramped across future horizons `[0.35, 0.35, 0.70, 0.90, 1.0, ...]`.
  - **Exact Empirical Martingale Shift:** For mixture-active players, `m_loc` is solved directly on simulated draws via 12 vectorized Newton-Raphson iterations so `mean(max(m + Z, 0)) == mu_+` to machine precision.
- **Low-FV Unproven Skew Calibration:** For unproven players (`<= 52.5 FV` / unranked, blended by `unproven_w`), `sig_up` scales down (`0.55x -> 1.0x`) and `sig_dn` scales up (`1.12x -> 1.0x`) across `FV 45 -> 55` to reflect empirical downside skew.
- **Endogenous Washout (`0.0x`):** Non-guaranteed pre-arb/unproven paths that finish below threshold (`1.15 WAR` Bat/SP, `0.40 WAR` RP) for two consecutive seasons suffer permanent `0.0x` DFA/demotion washout.
- **V3 Continuous Batter Offensive Distributions (`batter_spread.py`):**
  - Batter Kalman filter uses validated `ν = 15.0` Student-t df, `q² ∈ [0.06, 0.12] · cov1`, and Stage-1 MLB Stats API IL observation-noise inflation (`φ = 1 + 0.5 · excess`).
  - **Kalman Means + Zero-Mean V3 Uncertainty Spread:** Projected batter means (`K%`, `BB%`, `ISO`, `BABIP`, `HR/FB`, `wOBA`, `wRC+`) come directly from the injury-weighted Causal Kalman + Joint Ridge DAG + MiLB ensemble (`ν = 15`, `q² ∈ [0.06, 0.12]`, `φ = 0.5`). Strictly for Monte Carlo uncertainty spread, a causal 50/50 `QuantileRegressor(α=0.008)` + `HistGradientBoostingRegressor(depth=4, leaf=22)` residual ensemble predicts monotone non-crossing park-neutral `wRC+` quantiles (`q05..q95`; `79.8%` overall / `78.9%` young-prospect `[q10, q90]` coverage), centered strictly to zero mean (`F_i^{-1}(u) - mean_v3_i`) around each batter's Kalman mean.
  - Inside Monte Carlo, each batter path draws `u ~ Uniform(0.01, 0.99)` through the PCHIP `[0.05, 0.95]` + monotone linear-tail inverse CDF (`delta_bat_war = (delta_wrc / 100) * 0.117 * PA / 9.774`) plus zero-mean permanent defensive uncertainty (`0.35 * pt_full`) and transitory `AR(1)` (`ρ = 0.75`), completely replacing legacy batter `upside_calibration.json` and 3-regime Boom/Bust heuristics (with exact Newton-Raphson Martingale calibration).
- **Dynamic Contracts, Discounting, Risk Aversion & Debut Blending:**
  - Non-anticipative Arb scaling with Super Two 4-year monotonicity and CBA prior-salary anchoring (`20%` max-cut floor), non-tenders, club options (`10%` buyout default), player opt-outs (compare remaining open-market PV vs. remaining salary PV), and CBA Article XVI escrow accounting for deferrals.
  - Discount rates: `r_prod = 8.5%` (production & non-tenderable Arb; `4.33%` real vs. `4.0%` inflation), `r_sal = 7.0%` (guaranteed obligations; `1.5%` risk spread), `EPISTEMIC_RATE_SPREAD = 0.0%`.
  - Downside-only certainty-equivalent penalty: `λ = 0.04 + 0.10 * unproven_w ∈ [0.04, 0.14]` applied strictly to downside semi-deviation (`sqrt(E[max(E[NPV] - NPV, 0)^2])`) so high-upside `P90` tails are never penalized.
  - Debut prospect blend: linear `w_MLB = clip(c_vol / V_blend, 0, 1)` over `600 PA` (Batters, with an `FV 42.5` baseline anchor for unranked rookies), `90 IP` (SP), `40 IP` (RP) — zero cliff; signed rookies with `< 600 PA` blend horizon-scaled gross production value against their gross prospect prior so early extensions do not overshoot on small-sample convexity.
- **Exact `$1` Bridge:** Every controlled player satisfies `|control_production_value - control_salary_cost + tv_prospect_adj - trade_value| <= $1.00`.

### 3.3 Pre-Debut Prospects (`prospect_valuation.py`)
Closed-form `FV × Rank × Role × ETA × MiLB Age-Perf` expected value paired with an exact mean-preserving **zero-inflated lognormal** distribution (`P10`, `P50`, `P90`).

### 3.4 Trade Simulator & Past Trades Grading (`web-app/backend/app/routes/trades.py`)
- **Trade Simulator (2- and 3-Team Deals):** Package consolidation uses `PACKAGE_GAMMA = 1.18` plus a `ROSTER_SLOT_SHADOW_COST = \$0.5M` per additional MLB roster spot beyond 1. Cash considerations and salary retention adjust net value 1:1.
- **Past Trades Grading (`2,676` trades, `2014–2026`):** `Cumulative Value = Realized Surplus + Forward Trade Value (if still on acquiring club)`. Realized single-season WAR is valued on the same historical-inflation-adjusted nonlinear S-curves (`SCURVE_BAT` / `SCURVE_SP` / `SCURVE_RP`, floored at `\$0` per season, with `60/162` 2020 and mid-season acquisition-year schedule pace scaling) across both `past_trades` and `historical_players`. Mid-season trade-year salaries are prorated by remaining regular-season days; `2020` salaries are prorated by `60/162`. Pre-FA extensions continue the acquiring-club stint while post-trade Free Agency breaks close it. `11` curated blockbuster cash-retention overrides (`data/past_trades/trade_cash_overrides.json`) are applied 1:1; undisclosed cash trades carry an explicit footnote.

---

## 4. Six Complete End-to-End Player Walkthroughs (Live 2026 ROS Outputs)

Every figure below is pulled directly from live `baseballvalues.db` (`2026` ROS cutoff, December 2026) and reconciles to within `\$1`.

### 1. Elite Batter + Asymmetric Player Opt-Out: Bobby Witt Jr. (`#2`, KC, SS, Age 26)
- **Control Window:** 4 effective years (`2027–2030`, plus 2031–2034 Player Opt-Outs)
- **Projected 2027–2030 Line:** `7.93 -> 7.75 -> 7.48 -> 7.14 WAR` (`142.1 -> 134.9 wRC+`; `30.3 Ctrl WAR`)
- **Bridge Reconciliation:**
  - `PV Production:` `\$392.81M` (`2027: \$109.73M`, `2028: \$102.55M`, `2029: \$94.53M`, `2030: \$86.01M`)
  - `PV Salary:` `-\$106.18M` (`2027: \$19.00M`, `2028: \$28.04M`, `2029: \$30.57M`, `2030: \$28.57M`)
  - **Trade Value:** **`+\$286.63M`** (`P10: +\$191.5M` · `P50: +\$292.6M` · `P90: +\$385.5M`)

### 2. Extended Young `FV 70` Star (Signed-Rookie Blend): Konnor Griffin (`#15`, PIT, SS, Age 20)
- **Control Window:** 8 years (`2027–2034` extension, `100%` alive)
- **Projected Trajectory:** `3.50 (2027) -> 3.70 -> 3.88 -> 3.97 -> 3.97 (2031 peak) -> 3.70 (2034)` (`106.9 -> 110.3 wRC+`, `30.5 Ctrl WAR`)
- **Mechanics Highlighted:** With `< 600` career MLB PA, his 8-year gross production value blends smoothly with his `FV 70` prospect prior (`tv_prospect_adj = -\$38.30M`), preserving a `+\$351.2M` `P90` ceiling while preventing small-sample extension overshoot.
- **Bridge Reconciliation:** `PV Prod \$260.94M − PV Sal \$101.05M + Prospect Blend (-\$38.30M) =` **`+\$121.59M`** (`P10: -\$55.8M` · `P50: +\$102.0M` · `P90: +\$351.2M`)

### 3. Frontline Starting Pitcher (FIP Ace Kicker + Dynamic Arb): Paul Skenes (`#25`, PIT, SP, Age 24)
- **Control Window:** 3 Arb years (`2027–2029`, `100.0% -> 98.0%` alive)
- **Projected Trajectory:** `175.2 IP, 3.23 FIP, 4.52 WAR (2027)` · `175.0 IP, 3.26 FIP, 4.44 WAR (2028)` · `174.2 IP, 3.31 FIP, 4.29 WAR (2029)` (`13.2 Ctrl WAR`)
- **Mechanics Highlighted:** Priced on `SCURVE_SP` (`m0 = \$3.8M`, `m_peak = \$21.0M`, `m_cap = \$12.2M`) plus `+\$1.20M` per run below `4.05 FIP` above `2.00 WAR`, with dynamic Arb scaling (`\$8.38M -> \$12.97M -> \$18.43M` PV).
- **Bridge Reconciliation:** `PV Prod \$129.31M − PV Sal \$39.78M =` **`+\$89.53M`** (`P10: +\$19.0M` · `P50: +\$82.7M` · `P90: +\$173.7M`)

### 4. High-Leverage Relief Pitcher (Rate-Weighted `w_eff` + Super Two): Louis Varland (`#140`, TOR, RP, Age 28)
- **Control Window:** 4 years (`2027 Arb-1 (Super 2)`, `2028–2030 Arb-2..4`; `99.4% -> 72.5%` alive due to non-tender protection)
- **Projected Trajectory:** `83.0 IP, 3.26 FIP, 1.47 WAR (2027)` tapering to `78.1 IP, 3.57 FIP, 1.02 WAR (2030)` (`5.0 Ctrl WAR`)
- **Mechanics Highlighted:** Priced on rate-weighted `w_eff` + `SCURVE_RP` (`m_peak = \$20.0M`, `+\$5.50M` FIP kicker below `3.82 FIP`) with 4-year Super Two arbitration progression.
- **Bridge Reconciliation:** `PV Prod \$45.40M − PV Sal \$21.22M =` **`+\$24.18M`** (`P10: -\$0.1M` · `P50: +\$21.6M` · `P90: +\$55.3M`)

### 5. MiLB-Blended MLB Debutant: Michael Arroyo (`#146`, SEA, 2B, Age 21)
- **Control Window:** 5 years (`2027–2028 Pre-Arb`, `2029–2031 Arb-1..3`; `91.0% -> 57.7%` alive reflecting `0.0x` pre-arb washout and non-tenders)
- **Projected Trajectory:** `105.4 wRC+, 1.91 WAR (2027)` ramping to `107.0 wRC+, 2.33 WAR (2030)` (`11.0 Ctrl WAR`)
- **Mechanics Highlighted:** Combines MiLB-to-MLB GBDT/Ridge translation with linear `600 PA` debut blending (`tv_prospect_adj = -\$26.63M`), smoothly anchoring his pure MC value (`\$50.03M`) toward his prospect list value.
- **Bridge Reconciliation:** `PV Prod \$63.53M − PV Sal \$13.50M + Prospect Blend (-\$26.63M) =` **`+\$23.40M`** (`P10: +\$0.0M` · `P50: +\$18.7M` · `P90: +\$54.5M`)

### 6. Full Pre-Debut Prospect: Jesús Made (MIL, SS, Age 19.1, AA)
- **Scouting Profile:** `FV 65`, `#1` Overall (`Top 100 #1`, Org `#1`), ETA `2027`.
- **Zero-Inflated Lognormal Valuation:**
  - **Expected Trade Value:** **`+\$77.55M`**
  - **Quantiles:** `P10: \$0.0M` (non-zero bust mass) · `P50: +\$61.62M` · `P90: +\$164.23M`

---

## 5. Strictly Causal Multi-Horizon Backtest (2018–2026)

Evaluated across **28,853 player-seasons** (`2018–2025` cutoffs vs. `2019–2026` MLB outcomes, excluding 60-game `2020`, strictly sliced to `Season <= C` with zero future data, unconditional WAR assigning `0.0` to injured/washed-out players) against a vanilla 3-year Marcel baseline on the exact same player cohorts:

### 5.1 Qualified Rate-Stat Accuracy Decay (`>= 300 PA` Batters, `>= 100 IP` SP)
| Stat | `t+1` (MAE / RMSE / `r`) | `t+3` (MAE / RMSE) | `t+5` (MAE / RMSE) | `t+7/8` (MAE / RMSE) | RMSE Lift vs. Marcel |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Batter `wOBA`** | `.022 / .028` (`r=0.566`, `+.001` bias) | `.024 / .030` | `.025 / .032` | `.025 / .033` | **+14.0% to +16.5%** |
| **Batter `OPS`** | `.057 / .072` (`r=0.577`) | `.060 / .076` | `.065 / .084` | `.065 / .086` | **+19.5% to +21.0%** |
| **Batter `ISO`** | `.030 / .039` (`r=0.675`) | `.034 / .043` | `.036 / .045` | `.036 / .046` | **+29.0% to +33.0%** |
| **Batter `K%`** | `.025 / .032` (`r=0.833`) | `.030 / .038` | `.035 / .044` | `.033 / .042` | **+4.9% to +7.3%** (Y1–3) |
| **SP `FIP`** | `0.52 / 0.65` (`r=0.511`, `+0.01` bias) | `0.61 / 0.76` | `0.67 / 0.82` | `0.80 / 0.92` | Parity (`+1.5%` at `t+2`) |
| **SP `ERA`** | `0.70 / 0.88` (`r=0.389`, `+0.07` bias) | `0.78 / 0.98` | `0.88 / 1.07` | `1.11 / 1.30` | Parity (`+1.5%` at `t+2`) |

### 5.2 Cumulative Multi-Year WAR Signal (Unconditional, Washouts = `0.0`)
- **Batters:** 3-year `r = 0.716` (`N=1,495`), 5-year `r = 0.739` (`N=493`), **+6.5% RMSE vs. Marcel** on young rookies (`Age <= 25`, `< 600 PA`).
- **Starting Pitchers:** 3-year `r = 0.586` (`N=777`, **+6.8% vs. Marcel**; **+16.0%** on young SP rookies `< 150 IP`), 5-year `r = 0.601` (`N=240`, **+12.6% vs. Marcel**; **+17.4%** on `Age <= 24`).

### 5.3 Display-Layer Uncertainty Calibration (`[war_p10, war_p90]` & `proj_accuracy_prob`)
Calibrated strictly post-pricing (`rng_disp` isolated from Trade Value simulation, `\$0.00` impact on all Trade Values):
- **Batters (`±1.0 WAR`):** `t+1` coverage **82.5%** (`9.1% < P10`, `8.4% > P90`); `proj_accuracy_prob` `60.2%` vs. `55.9%` realized (`t+2`: `58.6%` vs. `58.9%`).
- **SP (`±1.0 WAR`):** `t+1` coverage **91.0%** (`4.0% < P10`, `5.0% > P90`); `proj_accuracy_prob` `51.7%` vs. `46.7%` realized (`t+2`: `51.6%` vs. `50.9%`).
- **RP (`±0.5 WAR`):** `t+1` coverage **79.7%** (`8.2% < P10`, `12.1% > P90`); `proj_accuracy_prob` `70.9%` vs. `69.5%` realized (`t+2`: `70.8%` vs. `75.9%`).

### 5.4 Candid Limitations
- Unconditional WAR carries higher error than rate stats due to unforecastable IL / Tommy John attrition.
- Single-season RP FIP is inherently volatile (`t+1 r = 0.344`), reflected in tighter horizons and lower ceiling multiples.
- Late-30s (`Age 33+`) playing-time and retirement cliffs widen out-year uncertainty, captured via wider `P10–P90` bands.
