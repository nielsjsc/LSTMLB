import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTradeValues } from '../../hooks/useApi';
import { trackEvent } from '../../utils/analytics';
import TradeValuesTable from '../../components/Tables/TradeValues/TradeValuesTable';
import TableSkeleton from '../../components/TableSkeleton';

const MOBILE_SORT_OPTIONS: Array<{ label: string; sort: string; dir: 'asc' | 'desc' }> = [
  { label: 'Top Surplus (High → Low)', sort: 'trade_value', dir: 'desc' },
  { label: 'Most Underwater (Low → High)', sort: 'trade_value', dir: 'asc' },
  { label: 'High Variance (P10–P90 Spread)', sort: 'variance_spread', dir: 'desc' },
  { label: 'Control WAR (High → Low)', sort: 'control_war', dir: 'desc' },
  { label: 'Age (Youngest First)', sort: 'age', dir: 'asc' },
];

const TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH', 'FA',
];

const HITTER_POS = ['C', '1B', '2B', '3B', 'SS', 'OF', 'DH'];
const PITCHER_POS = ['SP', 'RP'];
const ALL_POS = [...HITTER_POS, ...PITCHER_POS];

const PAGE_SIZE = 50;

const TradeValues = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const rawLevel = searchParams.get('level');
  const level: 'all' | 'mlb' | 'prospects' =
    rawLevel === 'mlb' || rawLevel === 'prospects' ? rawLevel : 'all';
  const team = searchParams.get('team') || undefined;
  const rawType = searchParams.get('type');
  const playerType: 'hitter' | 'pitcher' | undefined =
    rawType === 'hitter' || rawType === 'pitcher' ? rawType : undefined;
  const position = searchParams.get('pos') || undefined;
  const control = searchParams.get('ctrl') || undefined;
  const surplus = searchParams.get('surplus') || undefined;
  const q = searchParams.get('q') || '';
  const sortBy = searchParams.get('sort') || 'trade_value';
  const sortDirection: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const [searchInput, setSearchInput] = useState(q);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.title = 'MLB Trade Value Rankings | BaseballValues';
  }, []);

  useEffect(() => {
    setSearchInput(q);
  }, [q]);

  useEffect(() => {
    if (!drawerOpen && !sortSheetOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [drawerOpen, sortSheetOpen]);

  const activeFilterChips: Array<{ key: string; label: string; onRemove: () => void }> = [];
  if (level !== 'all') {
    activeFilterChips.push({
      key: 'level',
      label: level === 'mlb' ? 'MLB' : 'Prospects',
      onRemove: () => updateParams({ level: undefined, page: undefined }),
    });
  }
  if (playerType) {
    activeFilterChips.push({
      key: 'type',
      label: playerType === 'hitter' ? 'Hitters' : 'Pitchers',
      onRemove: () => updateParams({ type: undefined, pos: undefined, page: undefined }),
    });
  }
  if (position) {
    activeFilterChips.push({
      key: 'pos',
      label: position,
      onRemove: () => updateParams({ pos: undefined, page: undefined }),
    });
  }
  if (team) {
    activeFilterChips.push({
      key: 'team',
      label: team,
      onRemove: () => updateParams({ team: undefined, page: undefined }),
    });
  }
  if (control) {
    const ctrlLabel =
      control === 'rental' ? 'Expiring ≤1y' : control === '2plus' ? '2+y Ctrl' : control === '4plus' ? '4+y Ctrl' : '6+y Ctrl';
    activeFilterChips.push({
      key: 'ctrl',
      label: ctrlLabel,
      onRemove: () => updateParams({ ctrl: undefined, page: undefined }),
    });
  }
  if (surplus) {
    activeFilterChips.push({
      key: 'surplus',
      label: surplus === 'positive' ? 'Positive' : 'Underwater',
      onRemove: () => updateParams({ surplus: undefined, page: undefined }),
    });
  }
  const activeFilterCount = activeFilterChips.length;

  const updateParams = (updates: Record<string, string | undefined>, replace = true) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (v === undefined || v === '') next.delete(k);
      else next.set(k, v);
    }
    setSearchParams(next, { replace });
  };

  const handleSearchChange = (val: string) => {
    setSearchInput(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      updateParams({ q: val.trim() || undefined, page: undefined });
    }, 240);
  };

  const handleTypeSwitch = (nextType: 'hitter' | 'pitcher' | undefined) => {
    trackEvent('table_filter', {
      page: 'trade_values',
      filter_type: 'player_type',
      value: nextType || 'all',
    });
    updateParams({
      type: nextType,
      pos: undefined,
      page: undefined,
    });
  };

  const handleSort = (key: string) => {
    const defaultAsc = key === 'name' || key === 'team' || key === 'position';
    const nextDir: 'asc' | 'desc' =
      sortBy === key ? (sortDirection === 'desc' ? 'asc' : 'desc') : defaultAsc ? 'asc' : 'desc';
    trackEvent('table_filter', {
      page: 'trade_values',
      filter_type: 'sort',
      value: `${key}:${nextDir}`,
    });
    updateParams({
      sort: key === 'trade_value' ? undefined : key,
      dir: nextDir === 'desc' && key === 'trade_value' ? undefined : nextDir,
      page: undefined,
    });
  };

  const hasFilters = Boolean(
    level !== 'all' ||
      team ||
      playerType ||
      position ||
      control ||
      surplus ||
      q ||
      sortBy !== 'trade_value' ||
      sortDirection !== 'desc'
  );

  const handleReset = () => {
    setSearchInput('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const visiblePositions =
    playerType === 'hitter' ? HITTER_POS : playerType === 'pitcher' ? PITCHER_POS : ALL_POS;

  const { data, isFetching: loading, error } = useTradeValues({
    level,
    team,
    position,
    playerType,
    control,
    surplus,
    search: q || undefined,
    page,
    pageSize: PAGE_SIZE,
    sortBy,
    sortDirection,
  });

  return (
    <div className="bg-white">
      {/* Mobile Header + Sticky Utility Bar (< 768px) */}
      <div className="md:hidden bg-slate-50 border-b border-slate-200 px-3.5 pt-3.5 pb-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <h1 className="text-[22px] font-extrabold text-slate-900 tracking-tight font-display leading-none">
            Trade Values
          </h1>
          {data && (
            <span className="text-xs text-slate-500 tabular-nums shrink-0">
              {loading
                ? 'Updating…'
                : `${data.total_count.toLocaleString()} ${
                    level === 'prospects'
                      ? data.total_count === 1
                        ? 'prospect'
                        : 'prospects'
                      : data.total_count === 1
                      ? 'player'
                      : 'players'
                  }`}
            </span>
          )}
        </div>
      </div>

      <div className="md:hidden sticky top-[55px] z-20 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="flex items-center gap-2 px-3.5 py-2">
          <div className="relative flex-1 min-w-0">
            <svg
              className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Search players..."
              className="w-full h-10 pl-8 pr-8 rounded-sm border border-slate-300 bg-white text-base text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0E1F3D]"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => handleSearchChange('')}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-700"
              >
                &times;
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSortSheetOpen(true)}
            className="h-10 px-2.5 rounded-sm border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0 inline-flex items-center gap-1"
          >
            Sort
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className={`h-10 px-2.5 rounded-sm border text-xs font-semibold shrink-0 inline-flex items-center gap-1.5 ${
              activeFilterCount > 0
                ? 'bg-[#0E1F3D] border-[#0E1F3D] text-white'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span>Filters</span>
            {activeFilterCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-white/20 text-[11px] font-mono">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {activeFilterCount > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto px-3.5 pb-2">
            {activeFilterChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={chip.onRemove}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0"
              >
                <span>{chip.label}</span>
                <span className="text-slate-400">&times;</span>
              </button>
            ))}
            <button
              type="button"
              onClick={handleReset}
              className="px-2 py-0.5 text-xs font-semibold text-[#D62839] whitespace-nowrap shrink-0"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {/* Desktop Page Header Band (>= 768px) */}
      <div className="hidden md:block bg-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-3.5">
            <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight font-display leading-none">
              Trade Values
            </h1>
            {data && (
              <div className="text-xs text-slate-500 tabular-nums shrink-0">
                {loading
                  ? 'Updating…'
                  : `${data.total_count.toLocaleString()} ${
                      level === 'prospects'
                        ? data.total_count === 1
                          ? 'prospect'
                          : 'prospects'
                        : data.total_count === 1
                        ? 'player'
                        : 'players'
                    }`}
              </div>
            )}
          </div>

          {/* Filter Row 1: Level, Type, Search, Team, Control Window, Surplus */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-sm border border-slate-300 bg-white p-0.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'mlb', label: 'MLB' },
                  { id: 'prospects', label: 'Prospects' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => {
                    trackEvent('table_filter', {
                      page: 'trade_values',
                      filter_type: 'level',
                      value: opt.id,
                    });
                    updateParams({
                      level: opt.id === 'all' ? undefined : opt.id,
                      ctrl: opt.id === 'prospects' ? undefined : control,
                      page: undefined,
                    });
                  }}
                  className={`px-2.5 py-1 rounded-sm text-xs font-semibold transition-colors ${
                    level === opt.id
                      ? 'bg-navy-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-sm border border-slate-300 bg-white p-0.5">
              {(
                [
                  { id: undefined, label: 'All' },
                  { id: 'hitter', label: 'Hitters' },
                  { id: 'pitcher', label: 'Pitchers' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.label}
                  onClick={() => handleTypeSwitch(opt.id)}
                  className={`px-2.5 py-1 rounded-sm text-xs font-semibold transition-colors ${
                    playerType === opt.id
                      ? 'bg-navy-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-52">
              <svg
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="text"
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Filter by player..."
                className="w-full pl-8 pr-3 py-1.5 rounded-sm border border-slate-300 bg-white text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600 transition-colors"
              />
            </div>

            <select
              value={team || ''}
              onChange={(e) => {
                trackEvent('table_filter', {
                  page: 'trade_values',
                  filter_type: 'team',
                  value: e.target.value || 'all',
                });
                updateParams({ team: e.target.value || undefined, page: undefined });
              }}
              className="bg-white border border-slate-300 rounded-sm px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-navy-600"
            >
              <option value="">All Teams</option>
              {TEAMS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              value={control || ''}
              onChange={(e) => {
                trackEvent('table_filter', {
                  page: 'trade_values',
                  filter_type: 'control',
                  value: e.target.value || 'any',
                });
                updateParams({ ctrl: e.target.value || undefined, page: undefined });
              }}
              className="bg-white border border-slate-300 rounded-sm px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-navy-600"
            >
              <option value="">Any Control</option>
              <option value="rental">Rental (1y)</option>
              <option value="2plus">2+ Years Control</option>
              <option value="4plus">4+ Years Control</option>
              <option value="6plus">6+ Years Control</option>
            </select>

            <select
              value={surplus || ''}
              onChange={(e) => {
                trackEvent('table_filter', {
                  page: 'trade_values',
                  filter_type: 'surplus',
                  value: e.target.value || 'all',
                });
                updateParams({ surplus: e.target.value || undefined, page: undefined });
              }}
              className="bg-white border border-slate-300 rounded-sm px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-navy-600"
            >
              <option value="">All Surplus</option>
              <option value="positive">Positive Surplus</option>
              <option value="negative">Negative Surplus</option>
            </select>

            {hasFilters && (
              <button
                onClick={handleReset}
                className="ml-auto text-xs font-semibold text-slate-500 hover:text-slate-900 px-2 py-1 transition-colors"
              >
                Reset
              </button>
            )}
          </div>

          {/* Filter Row 2: 1-Click Position Strip */}
          <div className="flex flex-wrap items-center gap-1 mt-2.5 pt-2.5 border-t border-slate-200/80">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mr-1.5">
              Pos:
            </span>
            <button
              onClick={() => updateParams({ pos: undefined, page: undefined })}
              className={`px-2 py-0.5 rounded-sm text-xs font-semibold transition-colors ${
                !position
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
              }`}
            >
              All
            </button>
            {visiblePositions.map((pos) => (
              <button
                key={pos}
                onClick={() => {
                  const nextPos = position === pos ? undefined : pos;
                  trackEvent('table_filter', {
                    page: 'trade_values',
                    filter_type: 'position',
                    value: nextPos || 'all',
                  });
                  updateParams({ pos: nextPos, page: undefined });
                }}
                className={`px-2 py-0.5 rounded-sm text-xs font-semibold transition-colors ${
                  position === pos
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                }`}
              >
                {pos}
              </button>
            ))}
            {position && !visiblePositions.includes(position) && (
              <button
                onClick={() => updateParams({ pos: undefined, page: undefined })}
                className="px-2 py-0.5 rounded-sm text-xs font-semibold bg-slate-900 text-white transition-colors"
                title={`Clear ${position} filter`}
              >
                {position} ×
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-0 md:px-6 py-0 md:py-4">
        {error && (
          <div className="text-loss bg-red-50 mx-3.5 md:mx-0 my-3 md:mb-4 rounded-sm px-4 py-2.5 border border-red-200 text-xs">
            {error instanceof Error ? error.message : 'Failed to fetch trade values'}
          </div>
        )}

        {!data && loading && (
          <div className="px-3.5 md:px-0 py-4">
            <TableSkeleton rows={15} cols={10} />
          </div>
        )}

        {data && (
          <TradeValuesTable
            data={data}
            level={level}
            currentPage={page}
            pageSize={PAGE_SIZE}
            totalPages={data.total_pages}
            onPageChange={(nextPage) => {
              updateParams({ page: nextPage > 1 ? String(nextPage) : undefined }, false);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onSort={handleSort}
            sortBy={sortBy}
            sortDirection={sortDirection}
          />
        )}
      </div>

      {/* Mobile Slide-Up Filters Bottom Sheet */}
      {drawerOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative z-10 bg-white rounded-t-2xl max-h-[82dvh] flex flex-col shadow-xl">
            <div className="flex flex-col items-center pt-2.5 pb-2 px-4 border-b border-slate-200 shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-300 mb-2" />
              <div className="w-full flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
                  Filters
                </h2>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="w-8 h-8 flex items-center justify-center text-slate-500 text-lg"
                  aria-label="Close filters"
                >
                  &times;
                </button>
              </div>
            </div>

            <div className="overflow-y-auto px-4 py-4 space-y-5 flex-1">
              <div>
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">
                  Player Pool
                </div>
                <div className="grid grid-cols-3 rounded-sm border border-slate-300 bg-slate-100/80 p-0.5">
                  {(['all', 'mlb', 'prospects'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => {
                        trackEvent('table_filter', { page: 'trade_values', filter_type: 'level', value: lvl });
                        updateParams({
                          level: lvl === 'all' ? undefined : lvl,
                          ctrl: lvl === 'prospects' ? undefined : control,
                          page: undefined,
                        });
                      }}
                      className={`h-10 rounded-[2px] text-xs font-semibold ${
                        level === lvl ? 'bg-[#0E1F3D] text-white' : 'text-slate-600'
                      }`}
                    >
                      {lvl === 'all' ? 'All' : lvl === 'mlb' ? 'MLB' : 'Prospects'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">
                  Player Type
                </div>
                <div className="grid grid-cols-3 rounded-sm border border-slate-300 bg-slate-100/80 p-0.5">
                  {(
                    [
                      { id: undefined, label: 'All' },
                      { id: 'hitter', label: 'Hitters' },
                      { id: 'pitcher', label: 'Pitchers' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => handleTypeSwitch(opt.id)}
                      className={`h-10 rounded-[2px] text-xs font-semibold ${
                        playerType === opt.id ? 'bg-[#0E1F3D] text-white' : 'text-slate-600'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">
                  Position
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateParams({ pos: undefined, page: undefined })}
                    className={`h-10 rounded-sm border text-xs font-semibold ${
                      !position
                        ? 'bg-[#0E1F3D] border-[#0E1F3D] text-white'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    All
                  </button>
                  {visiblePositions.map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => {
                        const nextPos = position === pos ? undefined : pos;
                        trackEvent('table_filter', { page: 'trade_values', filter_type: 'position', value: nextPos || 'all' });
                        updateParams({ pos: nextPos, page: undefined });
                      }}
                      className={`h-10 rounded-sm border text-xs font-semibold ${
                        position === pos
                          ? 'bg-[#0E1F3D] border-[#0E1F3D] text-white'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">
                  Team
                </div>
                <select
                  value={team || ''}
                  onChange={(e) => {
                    trackEvent('table_filter', { page: 'trade_values', filter_type: 'team', value: e.target.value || 'all' });
                    updateParams({ team: e.target.value || undefined, page: undefined });
                  }}
                  className="w-full h-11 bg-white border border-slate-300 rounded-sm px-3 text-base text-slate-800 focus:outline-none focus:border-[#0E1F3D]"
                >
                  <option value="">All Teams</option>
                  {TEAMS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">
                  Control &amp; Surplus
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'rental', label: 'Expiring ≤1y' },
                    { id: '2plus', label: '2+y Ctrl' },
                    { id: '4plus', label: '4+y Ctrl' },
                    { id: '6plus', label: '6+y Ctrl' },
                  ].map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        updateParams({ ctrl: control === c.id ? undefined : c.id, page: undefined })
                      }
                      className={`h-9 px-3 rounded-sm border text-xs font-semibold ${
                        control === c.id
                          ? 'bg-[#0E1F3D] border-[#0E1F3D] text-white'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                  {[
                    { id: 'positive', label: 'Positive Surplus' },
                    { id: 'negative', label: 'Underwater' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() =>
                        updateParams({ surplus: surplus === s.id ? undefined : s.id, page: undefined })
                      }
                      className={`h-9 px-3 rounded-sm border text-xs font-semibold ${
                        surplus === s.id
                          ? 'bg-[#0E1F3D] border-[#0E1F3D] text-white'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 px-4 pt-3 safe-bottom border-t border-slate-200 bg-white shrink-0">
              <button
                type="button"
                onClick={handleReset}
                className="h-11 rounded-sm border border-slate-300 bg-white text-sm font-semibold text-slate-700"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="h-11 rounded-sm bg-[#0E1F3D] text-white text-sm font-semibold"
              >
                Show {data ? data.total_count.toLocaleString() : '—'} Players
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Sort Bottom Sheet */}
      {sortSheetOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setSortSheetOpen(false)} />
          <div className="relative z-10 bg-white rounded-t-2xl px-4 pt-3 safe-bottom shadow-xl">
            <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mb-3" />
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Sort By
            </div>
            <div className="divide-y divide-slate-100">
              {MOBILE_SORT_OPTIONS.map((opt) => {
                const active = sortBy === opt.sort && sortDirection === opt.dir;
                return (
                  <button
                    key={`${opt.sort}-${opt.dir}`}
                    type="button"
                    onClick={() => {
                      trackEvent('table_filter', {
                        page: 'trade_values',
                        filter_type: 'sort',
                        value: `${opt.sort}:${opt.dir}`,
                      });
                      updateParams({
                        sort: opt.sort === 'trade_value' ? undefined : opt.sort,
                        dir: opt.dir === 'desc' && opt.sort === 'trade_value' ? undefined : opt.dir,
                        page: undefined,
                      });
                      setSortSheetOpen(false);
                    }}
                    className={`w-full h-11 flex items-center justify-between text-sm ${
                      active ? 'font-bold text-[#0E1F3D]' : 'text-slate-700'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && <span className="text-[#D62839] font-bold">&#10003;</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TradeValues;
