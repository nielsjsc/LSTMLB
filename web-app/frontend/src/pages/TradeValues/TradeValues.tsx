import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTradeValues } from '../../hooks/useApi';
import { trackEvent } from '../../utils/analytics';
import TradeValuesTable from '../../components/Tables/TradeValues/TradeValuesTable';
import TableSkeleton from '../../components/TableSkeleton';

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
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.title = 'MLB Trade Value Rankings | BaseballValues';
  }, []);

  useEffect(() => {
    setSearchInput(q);
  }, [q]);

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
      {/* Page Header Band */}
      <div className="bg-slate-50 border-b border-slate-200">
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

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4">
        {error && (
          <div className="text-loss bg-red-50 mb-4 rounded-sm px-4 py-2.5 border border-red-200 text-xs">
            {error instanceof Error ? error.message : 'Failed to fetch trade values'}
          </div>
        )}

        {!data && loading && <TableSkeleton rows={15} cols={10} />}

        {data && (
          <TradeValuesTable
            data={data}
            level={level}
            currentPage={page}
            pageSize={PAGE_SIZE}
            totalPages={data.total_pages}
            onPageChange={(nextPage) =>
              updateParams({ page: nextPage > 1 ? String(nextPage) : undefined }, false)
            }
            onSort={handleSort}
            sortBy={sortBy}
            sortDirection={sortDirection}
          />
        )}
      </div>
    </div>
  );
};

export default TradeValues;
