import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTradeValues } from '../../hooks/useApi';
import TradeValuesTable from '../../components/Tables/TradeValues/TradeValuesTable';

const TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH', 'FA',
];

const POSITIONS = ['C', '1B', '2B', '3B', 'SS', 'OF', 'LF', 'CF', 'RF', 'DH', 'SP', 'RP'];

const PAGE_SIZE = 50;

const TradeValues = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const team = searchParams.get('team') || undefined;
  const position = searchParams.get('pos') || undefined;
  const q = searchParams.get('q') || '';
  const ageOpParam = searchParams.get('ageOp');
  const ageOperator: '>=' | '<=' | '=' =
    ageOpParam === '>=' || ageOpParam === '<=' || ageOpParam === '=' ? ageOpParam : '<=';
  const ageRaw = searchParams.get('age');
  const ageValue = ageRaw && !isNaN(Number(ageRaw)) ? Number(ageRaw) : undefined;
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

  const handleSort = (key: string) => {
    const defaultAsc = key === 'name' || key === 'team' || key === 'position';
    const nextDir: 'asc' | 'desc' =
      sortBy === key ? (sortDirection === 'desc' ? 'asc' : 'desc') : defaultAsc ? 'asc' : 'desc';
    updateParams({
      sort: key === 'trade_value' ? undefined : key,
      dir: nextDir === 'desc' && key === 'trade_value' ? undefined : nextDir,
      page: undefined,
    });
  };

  const hasFilters = Boolean(team || position || q || ageValue !== undefined || sortBy !== 'trade_value' || sortDirection !== 'desc');

  const handleReset = () => {
    setSearchInput('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const { data, isFetching: loading, error } = useTradeValues({
    team,
    position,
    search: q || undefined,
    ageOperator: ageValue !== undefined ? ageOperator : undefined,
    ageValue,
    page,
    pageSize: PAGE_SIZE,
    sortBy,
    sortDirection,
  });

  return (
    <div className="max-w-7xl mx-auto py-7 px-4 sm:px-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight font-display">
            MLB Trade Value Rankings
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Net contract surplus over remaining club control, priced via Causal Kalman projections &amp; Monte Carlo option valuation
          </p>
        </div>
        {data && (
          <div className="text-xs text-gray-500 tabular-nums shrink-0">
            {loading ? 'Updating…' : `${data.total_count.toLocaleString()} controlled MLB players`}
          </div>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-gray-200 rounded-md px-3.5 py-2.5 mb-4 shadow-card">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Inline player search */}
          <div className="relative w-full sm:w-52">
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
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Filter by player..."
              className="w-full pl-8 pr-3 py-1.5 rounded border border-gray-200 bg-gray-50/60 focus:bg-white text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-400 transition-colors"
            />
          </div>

          <select
            value={team || ''}
            onChange={(e) => updateParams({ team: e.target.value || undefined, page: undefined })}
            className="bg-white border border-gray-200 rounded px-2.5 py-1.5 text-xs text-gray-700 focus:outline-none focus:border-gray-400"
          >
            <option value="">All Teams</option>
            {TEAMS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={position || ''}
            onChange={(e) => updateParams({ pos: e.target.value || undefined, page: undefined })}
            className="bg-white border border-gray-200 rounded px-2.5 py-1.5 text-xs text-gray-700 focus:outline-none focus:border-gray-400"
          >
            <option value="">All Positions</option>
            {POSITIONS.map((pos) => (
              <option key={pos} value={pos}>
                {pos}
              </option>
            ))}
          </select>

          <div className="flex items-center border border-gray-200 rounded overflow-hidden bg-white">
            <select
              value={ageOperator}
              onChange={(e) =>
                updateParams({
                  ageOp: e.target.value,
                  page: undefined,
                })
              }
              className="bg-gray-50 border-r border-gray-200 px-2 py-1.5 text-xs text-gray-600 focus:outline-none"
            >
              <option value="<=">Age &le;</option>
              <option value=">=">Age &ge;</option>
              <option value="=">Age =</option>
            </select>
            <input
              type="number"
              min="18"
              max="45"
              value={ageValue ?? ''}
              onChange={(e) =>
                updateParams({
                  age: e.target.value || undefined,
                  ageOp: e.target.value ? ageOperator : undefined,
                  page: undefined,
                })
              }
              placeholder="Any"
              className="px-2.5 py-1.5 text-xs text-gray-800 w-16 focus:outline-none tabular-nums"
            />
          </div>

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

      {error && (
        <div className="text-red-700 bg-red-50 mb-4 rounded-md px-4 py-2.5 border border-red-200 text-xs">
          {error instanceof Error ? error.message : 'Failed to fetch trade values'}
        </div>
      )}

      {data && (
        <TradeValuesTable
          data={data}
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
  );
};

export default TradeValues;
