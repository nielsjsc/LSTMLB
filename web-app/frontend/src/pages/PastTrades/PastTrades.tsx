import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PastTradeSummary } from '../../services/api';
import { usePastTrades } from '../../hooks/useApi';
import { CURRENT_YEAR } from '../../config';
import { getTeamColors } from '../../utils/teamColors';

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const fmtWar = (n: number | null | undefined) => (n == null ? '—' : Number(n).toFixed(1));

const MLB_TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH',
];

const YEARS = Array.from({ length: CURRENT_YEAR - 2013 }, (_, i) => CURRENT_YEAR - i);
const PAGE_SIZE = 40;

function SortTh({
  label,
  field,
  sortBy,
  sortDir,
  onSort,
  align = 'left',
  className = '',
}: {
  label: string;
  field: string;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  onSort: (f: string) => void;
  align?: 'left' | 'right';
  className?: string;
}) {
  const active = sortBy === field;
  return (
    <th
      onClick={() => onSort(field)}
      className={`cursor-pointer select-none text-[11px] font-semibold uppercase tracking-wider px-3 py-2.5 transition-colors whitespace-nowrap ${
        align === 'right' ? 'text-right' : 'text-left'
      } ${
        active ? 'text-gray-900 bg-gray-100/70' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100/50'
      } ${className}`}
    >
      <span className="inline-flex items-center gap-1">
        {align === 'right' && active && (
          <span className="text-brand-500">{sortDir === 'desc' ? '↓' : '↑'}</span>
        )}
        <span>{label}</span>
        {align === 'left' && active && (
          <span className="text-brand-500">{sortDir === 'desc' ? '↓' : '↑'}</span>
        )}
      </span>
    </th>
  );
}

function SideSummary({ side }: { side: PastTradeSummary['sides'][0] | undefined }) {
  if (!side) return <span className="text-gray-400">—</span>;
  const names = side.players_received.slice(0, 3).map((p) => p.name);
  const suffix = side.players_received.length > 3 ? ` +${side.players_received.length - 3}` : '';
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{ backgroundColor: getTeamColors(side.team).primary }}
      />
      <span className="text-gray-900 font-semibold shrink-0">{side.team}</span>
      <span className="text-gray-300 shrink-0">&larr;</span>
      <span className="text-gray-600 truncate">
        {names.join(', ')}
        {suffix}
      </span>
    </span>
  );
}

export default function PastTrades() {
  const [searchParams, setSearchParams] = useSearchParams();

  const viewMode: 'notable' | 'all' = searchParams.get('view') === 'all' ? 'all' : 'notable';
  const defaultSort = viewMode === 'notable' ? 'total_trade_war' : 'date';
  const sortBy = searchParams.get('sort') || defaultSort;
  const sortDir: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const teamFilter = searchParams.get('team') || '';
  const yearRaw = searchParams.get('year');
  const yearFilter: number | '' = yearRaw && !isNaN(Number(yearRaw)) ? Number(yearRaw) : '';
  const search = searchParams.get('q') || '';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const [searchInput, setSearchInput] = useState(search);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.title = 'MLB Past Trades & Evaluations | BaseballValues';
  }, []);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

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
    }, 260);
  };

  const handleSort = (field: string) => {
    const nextDir: 'asc' | 'desc' =
      sortBy === field ? (sortDir === 'desc' ? 'asc' : 'desc') : 'desc';
    updateParams({
      sort: field === defaultSort ? undefined : field,
      dir: nextDir === 'desc' && field === defaultSort ? undefined : nextDir,
      page: undefined,
    });
  };

  const hasFilters = Boolean(
    viewMode !== 'notable' ||
      teamFilter ||
      yearFilter !== '' ||
      search ||
      sortBy !== defaultSort ||
      sortDir !== 'desc'
  );

  const handleReset = () => {
    setSearchInput('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const { data: res, isFetching: loading } = usePastTrades({
    page,
    pageSize: PAGE_SIZE,
    sortBy,
    sortDir,
    team: teamFilter,
    year: yearFilter,
    search,
    ...(viewMode === 'notable' ? { featured: true } : {}),
  });

  const trades = res?.trades ?? [];
  const total = res?.total ?? 0;
  const totalPages = res?.total_pages ?? 1;
  const rankOffset = (page - 1) * PAGE_SIZE;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight font-display">
            Historical MLB Trades
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Retrospective &amp; projected WAR outcomes for MLB trades from 2014 to present
          </p>
        </div>
        <div className="text-xs text-gray-500 tabular-nums shrink-0">
          {loading ? 'Updating…' : `${total.toLocaleString()} trades`}
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-gray-200 rounded-md px-3.5 py-2.5 mb-4 shadow-card">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded border border-gray-200 bg-gray-50 p-0.5">
            <button
              onClick={() =>
                updateParams({ view: undefined, sort: undefined, dir: undefined, page: undefined })
              }
              className={`px-3 py-1 rounded-sm text-xs font-semibold transition-colors ${
                viewMode === 'notable'
                  ? 'bg-navy-700 text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Notable Trades
            </button>
            <button
              onClick={() =>
                updateParams({ view: 'all', sort: undefined, dir: undefined, page: undefined })
              }
              className={`px-3 py-1 rounded-sm text-xs font-semibold transition-colors ${
                viewMode === 'all'
                  ? 'bg-navy-700 text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              All Trades
            </button>
          </div>

          <div className="relative w-full sm:w-56">
            <svg
              className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              placeholder="Search player or team..."
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 rounded border border-gray-200 bg-gray-50/60 focus:bg-white text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-400 transition-colors"
            />
          </div>

          <select
            value={teamFilter}
            onChange={(e) => updateParams({ team: e.target.value || undefined, page: undefined })}
            className="px-2.5 py-1.5 rounded bg-white border border-gray-200 text-xs text-gray-700 focus:outline-none focus:border-gray-400"
          >
            <option value="">All Teams</option>
            {MLB_TEAMS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={yearFilter}
            onChange={(e) => updateParams({ year: e.target.value || undefined, page: undefined })}
            className="px-2.5 py-1.5 rounded bg-white border border-gray-200 text-xs text-gray-700 focus:outline-none focus:border-gray-400 tabular-nums"
          >
            <option value="">All Years</option>
            {YEARS.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          {hasFilters && (
            <button
              onClick={handleReset}
              className="ml-auto text-xs font-medium text-gray-500 hover:text-gray-900 px-2 py-1 transition-colors"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      {trades.length === 0 && !loading ? (
        <div className="bg-white rounded-md border border-gray-200 p-12 text-center text-gray-500 text-sm">
          No trades match the current filters.
        </div>
      ) : (
        <div className="bg-white rounded-md border border-gray-200 shadow-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50">
                  <SortTh
                    label="Date"
                    field="date"
                    sortBy={sortBy}
                    sortDir={sortDir}
                    onSort={handleSort}
                    className="w-28 pl-4"
                  />
                  <th className="text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 px-3 py-2.5">
                    Side 1 Acquired
                  </th>
                  <th className="text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 px-3 py-2.5">
                    Side 2 Acquired
                  </th>
                  <th className="text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 px-3 py-2.5 hidden lg:table-cell w-28">
                    Leader
                  </th>
                  <SortTh
                    label="Side WAR"
                    field="total_trade_war"
                    sortBy={sortBy}
                    sortDir={sortDir}
                    onSort={handleSort}
                    align="right"
                    className="w-32 pr-4"
                  />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {trades.map((trade) => {
                  const sides = trade.sides || [];
                  const s0War = sides[0]?.total_war ?? 0;
                  const s1War = sides[1]?.total_war ?? 0;
                  return (
                    <tr
                      key={trade.trade_id}
                      className="hover:bg-amber-50/40 even:bg-[#FAF9F6] transition-colors text-[13px]"
                    >
                      <td className="pl-4 pr-3 py-2.5 text-xs text-gray-500 tabular-nums whitespace-nowrap">
                        <Link
                          to={`/trades/${trade.trade_id}`}
                          className="hover:text-accent-blue hover:underline"
                        >
                          {fmtDate(trade.date)}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 max-w-[300px]">
                        <Link to={`/trades/${trade.trade_id}`} className="block truncate">
                          <SideSummary side={sides[0]} />
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 max-w-[300px]">
                        <Link to={`/trades/${trade.trade_id}`} className="block truncate">
                          <SideSummary side={sides[1]} />
                          {trade.n_teams > 2 &&
                            sides.slice(2).map((s, idx) => (
                              <span key={idx} className="block mt-0.5 truncate">
                                <SideSummary side={s} />
                              </span>
                            ))}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-xs hidden lg:table-cell whitespace-nowrap">
                        {trade.winner ? (
                          <span className="font-semibold text-emerald-700">{trade.winner}</span>
                        ) : (
                          <span className="text-gray-400">Even</span>
                        )}
                      </td>
                      <td className="pl-3 pr-4 py-2.5 text-xs tabular-nums whitespace-nowrap text-right">
                        <Link to={`/trades/${trade.trade_id}`} className="block">
                          <span className={s0War >= s1War ? 'text-gray-900 font-semibold' : 'text-gray-500'}>
                            {fmtWar(sides[0]?.total_war)}
                          </span>
                          <span className="text-gray-300 mx-1">/</span>
                          <span className={s1War >= s0War ? 'text-gray-900 font-semibold' : 'text-gray-500'}>
                            {fmtWar(sides[1]?.total_war)}
                          </span>
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 bg-gray-50/70 border-t border-gray-200 text-xs">
              <span className="text-gray-500 tabular-nums">
                Showing <strong className="font-semibold text-gray-800">{rankOffset + 1}</strong>&ndash;
                <strong className="font-semibold text-gray-800">
                  {Math.min(rankOffset + PAGE_SIZE, total)}
                </strong>{' '}
                of <strong className="font-semibold text-gray-800">{total.toLocaleString()}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => updateParams({ page: page - 1 > 1 ? String(page - 1) : undefined }, false)}
                  disabled={page <= 1}
                  className="px-2.5 py-1 rounded border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-35 disabled:cursor-not-allowed font-medium transition-colors"
                >
                  &larr; Prev
                </button>
                <span className="px-2 text-gray-500 tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <button
                  onClick={() => updateParams({ page: String(page + 1) }, false)}
                  disabled={page >= totalPages}
                  className="px-2.5 py-1 rounded border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-35 disabled:cursor-not-allowed font-medium transition-colors"
                >
                  Next &rarr;
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
