# Contributing to BaseballValues

## Areas for Contribution

### Projection Methodology

The projection engine lives in `engine/projections/causal_kalman.py` (batting/pitching), `engine/projections/milb_translations.py` (MiLB-to-MLB), `engine/projections/batter_spread.py` (V3 batter distributions), and `engine/projections/projection_engine.py` (fielding/baserunning).

Key files:
- `engine/configs/` — Per-model configuration (features, regression targets, aging parameters)
- `engine/projections/projection_engine.py` — Marcel weighting, regression, aging application
- `engine/analysis/marcel_aging_curves.json` — Aging curve parameters by stat

### Value Determination

The trade value pipeline converts projected WAR into dollar values:
- `engine/valuation/config.py` — Contender S-curve parameters, WAR constants, contract tables
- `engine/valuation/pipelines/` — Surplus calculation, contract processing, history timeline

### Web Application

- `web-app/backend/` — FastAPI routes and data loading (`baseballvalues.db`)
- `web-app/frontend/` — React 18 + TypeScript + TailwindCSS

## Getting Started

```bash
git clone https://github.com/your-username/LSTMLB.git
cd LSTMLB
pip install -r requirements.txt
pip install -e . --no-deps --no-build-isolation
```

Run the pipeline:
```bash
python manage.py daily
```

Run the web app:
```bash
cd web-app/backend && uvicorn app.main:app --reload
cd web-app/frontend && npm install && npm run dev
```

## Submitting Changes

1. Create a feature branch
2. Document what you changed and why
3. Include before/after comparisons for any methodology changes
4. Submit a pull request

## Code Conventions

- Follow existing naming and structure
- Python `logging` module for all output (one logger per module)
- Config classes use class attributes, not instances
- Frontend uses TanStack React Query for data fetching
