# BaseballValues

**Free, open-source, mathematically transparent MLB trade value and 15-year player projection system.**

[![Live Site](https://img.shields.io/badge/Live-baseballvalues.com-0C2340?style=flat-square)](https://baseballvalues.com)
[![Trade Simulator](https://img.shields.io/badge/Tool-Trade%20Simulator-E8384F?style=flat-square)](https://baseballvalues.com/tradesimulator)
[![Technical Reference](https://img.shields.io/badge/Docs-Full%20Methodology-1E3A8A?style=flat-square)](docs/methodology.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981?style=flat-square)](LICENSE)

Live at **[baseballvalues.com](https://baseballvalues.com)** · Full mathematical specification in **[docs/methodology.md](docs/methodology.md)**.

---

## What Makes BaseballValues Different

- **Exact `$1` Transparent Surplus Bridge:** Every player's Trade Value reconciles to within `$1` across their control window: `PV(Production) − PV(Salary / Arb) + Prospect Blend = Trade Value`, with `Expected`, `P10`, `P50`, and `P90` career distributions.
- **Causal State-Space Projections (Not Black-Box Neural Nets):** Replaces the legacy LSTM architecture (which overfit noisy baseball rate stats) with an era-neutral **Student-t Robust Kalman Filter**, a **Causal Ridge DAG** with stabilization floors (`BABIP`, `LD%`, `xBABIP`), a **50/50 Ridge + Monotonic GBDT MiLB-to-MLB ensemble**, and reliability-shrunk Marcel fielding/baserunning.
- **Sattinger-Rosen Scarcity Pricing:** Prices WAR on empirically calibrated convex scarcity curves anchored to 30-club payrolls — asymmetric hedonic `W_econ` (`0.78×` positive positional value, `0.55×` positive fielding, `1.0×` on all negative defense/DH penalties), separate Batter (`$11.2M`, `γ = 1.15`) and SP (`$10.5M`, `γ = 1.13` + `$1.55M` FIP ace kicker) curves, RP leverage/closer convexity, and a smooth two-way (`SP/DH`) roster-slot bonus.
- **1,000-Path Vectorized Career Monte Carlo (`SEED = 42`):** Simulates correlated career paths using 2015–2026 empirical permanent variance (`w_perm = 0.54` Batters / `0.50` SPs), probabilistic `FV >= 55` 3-regime Boom/Regular/Bust tails calibrated via exact vectorized Newton-Raphson Martingale shifts, `0.0x` pre-arb washout, non-anticipative dynamic arbitration, non-tenders, club options, and asymmetric player opt-outs.
- **Pure MLBAM Pipeline:** Built directly from MLB Stats API, Baseball Savant Statcast, and 30-club Spotrac contract matrices (with CBA Article XVI escrow accounting for deferred contracts).

---

## System Architecture

```mermaid
flowchart LR
    A["MLB Stats API + Statcast<br/>MiLB + Spotrac Contracts"] --> B["Causal Kalman Filter<br/>+ Ridge DAG + MiLB GBDT<br/>+ Marcel FRV / BsR"]
    B --> C["Individualized Playing Time<br/>G-Based Injury-DH Profiles<br/>+ Park-Neutral fWAR"]
    C --> D["Sattinger-Rosen Scarcity<br/>Asymmetric W_econ<br/>SP FIP & Two-Way Bonus"]
    D --> E["1,000-Path Monte Carlo<br/>Empirical w_perm + FV Boom/Bust<br/>Dynamic Arb, Options & Opt-Outs"]
    E --> F["baseballvalues.com<br/>Rankings, Projections,<br/>Trade Simulator & Past Trades"]
```

---

## Repository Structure

```text
auto_train_models/
├── core/
│   ├── causal_kalman_projections.py  # Era-neutral Student-t Kalman + Causal Ridge DAG
│   ├── milb_translations.py          # 50/50 Ridge + Monotonic GBDT MiLB->MLB ensemble
│   ├── marcel_projections.py         # Reliability-shrunk fielding (0.65x 1-yr) & BsR
│   ├── position_profiles.py          # G-based multi-position & injury-aware DH profiles
│   └── park_factors.py               # Savant residual wOBA PF (incl. ATH Sutter Health Park)
├── value_determination/
│   ├── config.py                     # All Market, Contract, Monte Carlo & WAR parameters
│   ├── playing_time.py               # Individualized PA/IP, durability & 1-yr rookie caps
│   ├── war_engine.py                 # Park-neutral fWAR, wRC+, FIP/ERA & components
│   ├── monte_carlo_valuation.py      # 1,000-path vectorized career simulator & option solver
│   ├── prospect_valuation.py         # Closed-form FV x Rank x ETA + zero-inflated lognormal
│   └── pipelines/                    # Production ROS & historical backtest orchestrators
└── scripts/
    └── predict_models.py             # CLI generator for batter, pitcher & fielding projections
web-app/
├── backend/                          # FastAPI + SQLAlchemy API
└── frontend/                         # React 18 + TypeScript + Vite + TailwindCSS
docs/
└── methodology.md                    # Complete mathematical specification & worked examples
tests/
└── test_v2_valuation.py              # Valuation invariants, option monotonicity & Martingale tests
```

---

## Quick Start & Reproducibility

### 1. Environment Setup

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Regenerate Projections & ROS Valuations

```bash
# Generate 15-year batter, pitcher, and fielding projections (2026 cutoff)
python auto_train_models/scripts/predict_models.py --model-type batter --cutoff-year 2026
python auto_train_models/scripts/predict_models.py --model-type pitcher --cutoff-year 2026
python auto_train_models/scripts/predict_models.py --model-type fielding --cutoff-year 2026

# Run full ROS valuation pipeline (fWAR, contracts, 1,000-path Monte Carlo, prospects)
python -c "import sys; sys.path.insert(0, 'auto_train_models'); from value_determination.pipelines.valuation_pipeline import run_valuation_pipeline; run_valuation_pipeline(mode='ros')"
```

### 3. Run Verification Tests

```bash
python -m unittest discover -s tests -p "test_v2_valuation.py" -v
```

### 4. Run the Web App Locally

```bash
# Backend (FastAPI)
cd web-app/backend
uvicorn app.main:app --reload

# Frontend (React + Vite)
cd web-app/frontend
npm install && npm run dev
```

---

## Key Model Parameters (Live)

| Component | Live Value |
| :--- | :--- |
| Discount Rates (`r_prod` / `r_sal`) | `7.0%` production & Arb / `5.5%` guaranteed salary (`4.0%` inflation) |
| Batter Sattinger-Rosen Curve | `Base = $11.2M`, `γ = 1.15`, `W_slot = 1.15 WAR` |
| SP Sattinger-Rosen Curve | `Base = $10.5M`, `γ = 1.13`, `W_slot = 1.15 WAR`, FIP ace kicker `$1.55M` below `4.05` |
| Asymmetric Hedonic `W_econ` | `Off + 0.78·max(Pos, 0) + min(Pos, 0) + 0.55·max(Fld, 0) + min(Fld, 0)` |
| Two-Way (`SP/DH`) Slot Bonus | Higher of Bat/SP curve + smooth `0.75 WAR` roster-slot reduction |
| Monte Carlo Paths / Seed | `M = 1,000` (`SEED = 42`), `AR(1) ρ = 0.75`, `λ ∈ [0.04, 0.14]` |
| Empirical Permanent Share (`w_perm`) | `0.54 -> 0.44` (Batters), `0.50 -> 0.46` (SPs), `0.336` (RPs) |
| Prospect Debut Blend Window | Linear `w_MLB = clip(vol / V, 0, 1)` over `375 PA` (Bat), `90 IP` (SP), `40 IP` (RP) |
| Trade Package Consolidation | `Package Gamma = 1.45` (40-man roster consolidation adjustment) |

See **[docs/methodology.md](docs/methodology.md)** for full equations, empirical calibration tables, and 6 complete end-to-end worked player examples reconciling to `$1`.

---

## License

MIT
