# BaseballValues

**Live at [baseballvalues.com](https://baseballvalues.com)** · **Full Math Reference: [docs/methodology.md](docs/methodology.md)**

BaseballValues is an open-source MLB player projection and trade valuation system. It forecasts player performance 15 years into the future, prices contracts and options across 1,000 simulated career paths, and powers a web application with Trade Value rankings, player projections, prospect valuations, past trade evaluations, and a multi-player Trade Simulator.

---

## The Basic Idea

A player's value in a trade is not simply how good they are — it is how much on-field production they are expected to deliver *above* what their team has to pay them over the years they remain under club control.

A five-win superstar making $45 million a year is an incredible player, but if five wins cost roughly $45 million in free agency, his contract carries little surplus. Conversely, a three-win shortstop making the league minimum generates tens of millions of dollars of surplus every season because his club gets star-level production at a fraction of the open-market rate.

On BaseballValues, every player's Trade Value reconciles to within $1 of their expected present-value production minus their expected present-value salary or arbitration cost (plus a smooth prospect-value blend for recent debutants):

```text
Trade Value = PV(On-Field Production) − PV(Salary / Arb) + Prospect Blend
```

For example, **Bobby Witt Jr.** is projected for 8.16 WAR in 2027, 7.95 in 2028, 7.63 in 2029, and 7.24 in 2030, followed by four consecutive player opt-outs starting in 2031. Across 1,000 simulated career paths, he opts out after 2030 roughly 98% of the time, capping Kansas City's upside at four seasons while leaving the club exposed to the small downside tail where he opts in. That yields **$426.2M** in present-value production minus **$110.5M** in salary, for a Trade Value of **+$315.6M** (`P10: +$130.2M`, `P50: +$305.7M`, `P90: +$534.7M`).

---

## How It Works

### 1. Projections (Causal Kalman + Statcast + MiLB)

Traditional systems like Marcel take a weighted three-year average, regress it toward league average, and apply an aging curve. That is a strong baseline for established veterans, but it treats every stat identically and struggles with rookies, injured players, or pitchers who undergo real physical changes.

BaseballValues builds on that foundation with an era-neutral **Student-t Robust Kalman Filter** and a **Causal Ridge DAG** (replacing an earlier LSTM architecture that overfit noisy baseball rate stats):

- **Signal-aware updates:** High-stabilization skills (`K%`, `BB%`, exit velocity, pitch velocity, swinging-strike rate) update quickly, while noisy surface stats are heavily regressed with explicit stabilization floors (`BABIP >= 950 PA`, `LD% >= 700 PA`, `xBABIP >= 700 PA`). Park-distorted batting stats are neutralized upstream using Baseball Savant residual park factors (including Sutter Health Park `ATH = 109` and Coors Field `COL = 112`).
- **Rookies and regime shifts:** Every player initializes from a scouting prior based on peak `FV` and age. One-season rookies carry a `1.55x` measurement-noise floor so a single hot or cold debut does not get locked in forever, while verified `SP <-> RP` transitions or `+1.5 mph` velocity jumps reset filter variance immediately. Early-career players (`< 600 PA` / `< 150 IP`) blend with a strictly causal 50/50 Ridge + Monotonic GBDT Minor League translation model.
- **Defense, positions, and playing time:** Statcast fielding projections apply out-of-sample reliability shrinkage plus an extra `0.65x` multiplier for one-season rookies. Position profiles use fielding games played (`G`, not just `GS`) so defensive replacements are not mislabeled as DHs, and regress temporary injury-season DH spikes back toward healthy defensive shares for young defenders (`Age <= 26.5`).

### 2. Market Pricing (Why Linear $/WAR Breaks Down)

Multiplying projected WAR by a flat `$9M/WAR` implies that five 1-WAR players equal one 5-WAR superstar. Because MLB rosters are capped at 26 active spots, real free-agent contracts pay a steep scarcity premium for stars who pack five or seven wins into a single lineup or rotation slot.

BaseballValues prices each season of production on a revenue-neutral, $C^\infty$-smooth **analytical `softplus` Contender S-Curve** (`4.0%` annual inflation, anchored at `$0` for `0 WAR` and strictly decoupled from 2-year Monte Carlo washout thresholds):

| Role | Depth Floor (`m0`) | Contender Ramp (`c1`, `m_peak`) | Upper Taper (`c2`, `m_cap`) | Notes |
| :--- | :---: | :---: | :---: | :--- |
| Batters | `$1.5M/WAR` | `c1 = 2.50` (`2.15` `C`), `m_peak = $25.2M` | `c2 = 5.60`, `m_cap = $14.5M` | Priced on asymmetric `W_econ` (`0.85x` `Pos` for `C`) |
| Starters | `$1.4M/WAR` | `c1 = 2.74`, `m_peak = $25.8M` | `c2 = 5.25`, `m_cap = $13.2M` | `+$1.45M` per run below `4.05 FIP` above `2.00 WAR` |
| Relievers | `$1.2M/WAR` | `c1 = 0.58`, `m_peak = $18.5M` | `c2 = 1.45`, `m_cap = $12.5M` | `+$4.0M` per run below `3.75 FIP` (gated `0.30 -> 0.75 WAR`) |
| Two-Way (`SP/DH`) | `max(Bat, SP)` | Smooth `c1 - 0.75` midpoint shift | — | Pitching-only `FIP` kicker |

Because MLB teams pay full freight for hitting while discounting glove-only value and modestly attenuating negative defensive/DH drag, batters are priced on asymmetric economic WAR:

```text
W_econ = Off + 0.72 × max(Pos, 0) + 0.80 × min(Pos, 0) + 0.55 × max(Fld, 0) + 0.80 × min(Fld, 0)
```

### 3. Contracts, Options & 1,000-Path Monte Carlo

Every controlled player is simulated across **1,000 deterministic career paths** (`SEED = 42`):

- **Kalman means + continuous V3 batter & RP stuff spread:** Projected batter means (`K%`, `BB%`, `ISO`, `BABIP`, `HR/FB`, `wOBA`, `wRC+`, and FanGraphs park-adjusted slash lines) come directly from the injury-weighted Causal Kalman + Joint Ridge DAG + MiLB ensemble (`ν = 15`, `q² = [0.06, 0.12]`, `φ = 0.5`). For Monte Carlo uncertainty, permanent offensive spread around each batter's Kalman mean is sampled strictly zero-mean from a causal **V3 Residual Quantile Ensemble** (50/50 `QuantileRegressor` + `HistGradientBoostingRegressor` on park-neutral `wRC+`, PCHIP inverse-CDF over `q05..q95`), replacing hand-crafted Boom/Bust regimes. Starting pitchers keep their empirical permanent variance share (`0.50`) and `AR(1)` (`ρ = 0.75`) dynamics, while relievers use an empirically calibrated **zero-mean Split-Normal `Stuff` shock** (`vFA`, `SwStr%`, `K%`) so high-velocity arms carry realistic closer-breakout optionality with zero mean projection inflation.
- **Dynamic contracts:** Arbitration raises scale with simulated performance, unprofitable Arb years are non-tendered, club options are exercised only when positive-EV, player opt-outs trigger when open-market value beats remaining guaranteed salary, and deferred deals use CBA Article XVI escrow obligations.
- **Discounting & debut blending:** Production and non-tenderable Arb cash flows discount at `8.5%` (`4.33%` real), guaranteed salaries at `7.0%` (`1.5%` spread), with downside-only semi-deviation risk aversion (`λ ∈ [0.04, 0.14]`). Un-extended recent debutants blend linearly from prospect list value into MLB Monte Carlo over `600 PA` (batters), `90 IP` (SPs), or `40 IP` (RPs).

---

## Things to Remember

- **Trade Value measures surplus, not raw talent.** A superstar on a long mega-contract (like Juan Soto) can carry negative Trade Value if late-career guaranteed salary outweighs risk-discounted production.
- **Four quarters do not equal a dollar.** In the Trade Simulator, multi-player packages incur a 40-man roster consolidation adjustment (`Package Gamma = 1.45`).
- **Pure MLBAM data pipeline.** Built from the MLB Stats API, Baseball Savant, and 30-club Spotrac contract matrices, unified natively on `mlbam_id`. Full equations and 6 end-to-end worked player examples live in **[docs/methodology.md](docs/methodology.md)**.

---

## Repository Layout & Quick Start

```text
engine/
├── paths.py              # Single source of truth for repo/data/DB paths
├── projections/          # Causal Kalman, MiLB ensemble, Marcel FRV/BsR, V3 batter spread, park & position profiles
├── valuation/            # Config, playing time, fWAR, 1,000-path Monte Carlo, prospects, pipelines
├── cli/                  # predict.py, run_daily_values.py, run_valuation.py
├── configs/              # Per-model stat & feature configs
└── analysis/             # Aging curves & calibration scripts
ops_studio/               # Local BaseballValues Data Ops Studio (FastAPI + React)
scripts/                  # Standalone utility & API scrapers (IL stints, WS champions, park factors)
web-app/
├── backend/              # FastAPI + SQLAlchemy API (baseballvalues.db)
└── frontend/             # React 18 + TypeScript + Vite + TailwindCSS
docs/methodology.md       # Full mathematical specification & 6 worked player examples
tests/test_valuation.py
```

```bash
# 1. Install dependencies & editable engine package
python -m venv .venv
pip install -r requirements.txt
pip install -e . --no-deps --no-build-isolation

# 2. Generate 15-year projections (2026 cutoff)
python -m engine.cli.predict --model-type batter --cutoff-year 2026
python -m engine.cli.predict --model-type pitcher --cutoff-year 2026
python -m engine.cli.predict --model-type fielding --cutoff-year 2026

# 3. Run full ROS valuation pipeline
python -m engine.cli.run_daily_values

# 4. Run verification tests
python -m unittest discover -s tests -p "*.py" -v

# 5. Run the web app locally
cd web-app/backend && uvicorn app.main:app --reload
cd web-app/frontend && npm install && npm run dev
```

## License

MIT
