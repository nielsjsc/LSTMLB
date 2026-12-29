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
    }, 220);
  };

  const handleSort = (key: string) => {
    const defaultAsc = key === 'name' || key === 'team' || key === 'position' || key === 'fip' || key === 'era';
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

  // Compact dropdown tier value combining level & playerType for single-row mobile utility
  const tierValue =
    level === 'prospects'
      ? 'prospects'
      : playerType === 'hitter'
      ? 'hitter'
      : playerType === 'pitcher'
      ? 'pitcher'
      : level === 'mlb'
      ? 'mlb'
      : 'all';

  const handleTierChange = (val: string) => {
    trackEvent('table_filter', { page: 'trade_values', filter_type: 'tier', value: val });
    if (val === 'all') {
      updateParams({ level: undefined, type: undefined, pos: undefined, page: undefined });
    } else if (val === 'mlb') {
      updateParams({ level: 'mlb', type: undefined, page: undefined });
    } else if (val === 'prospects') {
      updateParams({ level: 'prospects', type: undefined, ctrl: undefined, page: undefined });
    } else if (val === 'hitter' || val === 'pitcher') {
      updateParams({ level: level === 'prospects' ? undefined : level, type: val, pos: undefined, page: undefined });
    }
  };

  return (
    <div className="bg-white">
      <div className="max-w-7xl mx-auto px-0 md:px-6 md:pt-4">
        {/* Desktop Title Row (hidden on mobile where Row 2 nav already highlights Values) */}
        <h1 className="hidden md:block text-[22px] font-extrabold text-slate-900 tracking-tight font-display leading-none mb-2">
          Trade Values
        </h1>

        {/* Utility Bar: 2 compact rows on mobile, single 1-row toolbar on desktop */}
        <div className="px-2.5 md:px-0 py-1.5 md:py-2 bg-slate-50 md:bg-white border-b border-slate-200 md:border-b-0 space-y-1.5 md:space-y-0 md:flex md:items-center md:gap-2">
          {/* Mobile Line 1 / Desktop Left Controls */}
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none md:overflow-visible">
            <select
              aria-label="Asset type"
              value={tierValue}
              onChange={(e) => handleTierChange(e.target.value)}
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-medium text-slate-800 focus:outline-none focus:border-navy-600 shrink-0"
            >
              <option value="all">All</option>
              <option value="mlb">MLB</option>
              <option value="prospects">Prospects</option>
              <option value="hitter">Hitters</option>
              <option value="pitcher">Pitchers</option>
            </select>

            <select
              aria-label="Position"
              value={position || ''}
              onChange={(e) => {
                trackEvent('table_filter', { page: 'trade_values', filter_type: 'pos', value: e.target.value || 'all' });
                updateParams({ pos: e.target.value || undefined, page: undefined });
              }}
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-medium text-slate-800 focus:outline-none focus:border-navy-600 shrink-0"
            >
              <option value="">Pos</option>
              {visiblePositions.map((pos) => (
                <option key={pos} value={pos}>
                  {pos}
                </option>
              ))}
            </select>

            <select
              aria-label="Team"
              value={team || ''}
              onChange={(e) => {
                trackEvent('table_filter', { page: 'trade_values', filter_type: 'team', value: e.target.value || 'all' });
                updateParams({ team: e.target.value || undefined, page: undefined });
              }}
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-medium text-slate-800 focus:outline-none focus:border-navy-600 shrink-0"
            >
              <option value="">Team</option>
              {TEAMS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              aria-label="Control"
              value={control || ''}
              disabled={level === 'prospects'}
              onChange={(e) => {
                trackEvent('table_filter', { page: 'trade_values', filter_type: 'ctrl', value: e.target.value || 'all' });
                updateParams({ ctrl: e.target.value || undefined, page: undefined });
              }}
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-medium text-slate-800 focus:outline-none focus:border-navy-600 disabled:opacity-40 shrink-0"
            >
              <option value="">Ctrl</option>
              <option value="rental">≤1y</option>
              <option value="2plus">2+y</option>
              <option value="4plus">4+y</option>
              <option value="6plus">6+y</option>
            </select>
          </div>

          {/* Mobile Line 2 / Desktop Right Controls */}
          <div className="flex items-center gap-2 md:flex-1 md:min-w-0">
            <input
              type="text"
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Filter player..."
              aria-label="Filter players by name"
              className="h-8 py-0 flex-1 min-w-0 max-w-[220px] px-2 border border-slate-300 rounded-sm bg-white text-[16px] md:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600"
            />

            {data && (
              <span className="text-[11px] md:text-xs text-slate-500 tabular-nums whitespace-nowrap ml-auto">
                {loading ? '…' : `${data.total_count.toLocaleString()} players`}
              </span>
            )}

            {hasFilters && (
              <button
                type="button"
                onClick={handleReset}
                className="text-[11px] md:text-xs font-semibold text-brand-600 hover:underline whitespace-nowrap shrink-0"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Main Table */}
        <div className="md:mt-2 pb-6">
          {error ? (
            <div className="px-3 py-6 text-xs text-loss">
              Failed to load trade values. Please refresh.
            </div>
          ) : !data ? (
            <div className="px-3 py-4">
              <TableSkeleton rows={14} cols={6} />
            </div>
          ) : (
            <TradeValuesTable
              data={data}
              currentPage={data.current_page}
              pageSize={PAGE_SIZE}
              totalPages={data.total_pages}
              onPageChange={(nextPage) => {
                updateParams({ page: nextPage === 1 ? undefined : String(nextPage) }, false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onSort={handleSort}
              sortBy={sortBy}
              sortDirection={sortDirection}
              loading={loading}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default TradeValues;
