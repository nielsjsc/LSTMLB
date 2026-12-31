"""
Core modules for MLB Marcel projection engine.

Provides data processing utilities and Marcel projection logic
for batter, pitcher, fielding, and baserunning projections.
"""

__all__ = [
    'calculate_rate_stats',
    'generate_batter_names',
    'generate_pitcher_names',
    'marcel_batter_projections',
    'marcel_pitcher_projections',
    'marcel_fielding_projections',
    'marcel_baserunning_projections',
]

_LAZY_EXPORTS = {
    'calculate_rate_stats': '.data_processing',
    'generate_batter_names': '.data_processing',
    'generate_pitcher_names': '.data_processing',
    'marcel_batter_projections': '.projection_engine',
    'marcel_pitcher_projections': '.projection_engine',
    'marcel_fielding_projections': '.projection_engine',
    'marcel_baserunning_projections': '.projection_engine',
}


def __getattr__(name: str):
    if name in _LAZY_EXPORTS:
        import importlib
        mod = importlib.import_module(_LAZY_EXPORTS[name], __name__)
        return getattr(mod, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
