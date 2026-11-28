import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useProspects } from '../../hooks/useApi';
import ProspectsTable from '../../components/Tables/Prospects/ProspectTable';
import { PROSPECT_YEARS, PROSPECT_DEFAULT_YEAR } from '../../config';

type ViewMode = 'grades' | 'stats' | 'all_stats';

const TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH',
];

const HITTER_POSITIONS = ['C', '1B', '2B', '3B', 'SS', 'OF', 'LF', 'CF', 'RF', 'DH'];

const VIEW_LABELS: Record<ViewMode, string> = {
  grades: 'Scouting Grades',
  stats: 'Grades + MiLB Stats',
  all_stats: 'MiLB Stats Only',
};

const PAGE_SIZE = 50;

const ProspectsPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const rawYear = Number(searchParams.get('year'));
  const year = PROSPECT_YEARS.includes(rawYear) ? rawYear : PROSPECT_DEFAULT_YEAR;
  const playerType: 'hitter' | 'pitcher' =
    searchParams.get('type') === 'pitcher' ? 'pitcher' : 'hitter';
  const rawView = searchParams.get('view') as ViewMode | null;
  const viewMode: ViewMode =
    rawView === 'stats' || rawView === 'all_stats' ? rawView : 'grades';
  const team = searchParams.get('team') || undefined;
  const position = playerType === 'hitter' ? searchParams.get('pos') || undefined : undefined;
  const q = searchParams.get('q') || '';
  const minPaRaw = searchParams.get('minPa');
  const minPa = minPaRaw && !isNaN(Number(minPaRaw)) ? Number(minPaRaw) : undefined;
  const minIpRaw = searchParams.get('minIp');
  const minIp = minIpRaw && !isNaN(Number(minIpRaw)) ? Number(minIpRaw) : undefined;
  const sortBy = searchParams.get('sort') || 'trade_value';
  const sortDirection: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const [searchInput, setSearchInput] = useState(q);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.title = `${year} MLB Prospect Rankings & Values | BaseballValues`;
  }, [year]);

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
    const ascByDefault =
      key === 'name' || key === 'org' || key === 'position' || key === 'top_100' || key === 'org_rank' || key === 'era' || key === 'fip';
    const nextDir: 'asc' | 'desc' =
      sortBy === key ? (sortDirection === 'desc' ? 'asc' : 'desc') : ascByDefault ? 'asc' : 'desc';
    updateParams({
      sort: key === 'trade_value' ? undefined : key,
      dir: nextDir === 'desc' && key === 'trade_value' ? undefined : nextDir,
      page: undefined,
    });
  };

  const hasFilters = Boolean(
    year !== PROSPECT_DEFAULT_YEAR ||
      viewMode !== 'grades' ||
      team ||
      position ||
      q ||
      minPa !== undefined ||
      minIp !== undefined ||
      sortBy !== 'trade_value' ||
      sortDirection !== 'desc'
  );

  const handleReset = () => {
    setSearchInput('');
    const next = new URLSearchParams();
    if (playerType === 'pitcher') next.set('type', 'pitcher');
    setSearchParams(next, { replace: true });
  };

  const { data, isFetching: loading, error } = useProspects({
    playerType,
    team,
    position,
    search: q || undefined,
    year,
    page,
    pageSize: PAGE_SIZE,
    sortBy,
    sortDirection,
    view: viewMode,
    minPa: playerType === 'hitter' ? minPa : undefined,
    minIp: playerType === 'pitcher' ? minIp : undefined,
  });

  return (
    <div className="max-w-7xl mx-auto py-7 px-4 sm:px-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight font-display">
            Prospect Rankings &amp; Valuations
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Scouting FV grades, MiLB production lines, and risk-adjusted surplus values ({PROSPECT_YEARS[PROSPECT_YEARS.length - 1]}&ndash;{PROSPECT_YEARS[0]})
          </p>
        </div>
        {data && (
          <div className="text-xs text-gray-500 tabular-nums shrink-0">
            {loading ? 'Updating…' : `${data.count.toLocaleString()} ${playerType} prospects`}
          </div>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-gray-200 rounded-md px-3.5 py-2.5 mb-4 shadow-card space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Hitter / Pitcher segmented toggle */}
          <div className="inline-flex rounded border border-gray-200 bg-gray-50 p-0.5">
            <button
              onClick={() =>
                updateParams({ type: undefined, pos: undefined, minIp: undefined, page: undefined })
              }
              className={`px-3 py-1 rounded-sm text-xs font-semibold transition-colors ${
                playerType === 'hitter'
                  ? 'bg-navy-700 text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Hitters
            </button>
            <button
              onClick={() =>
                updateParams({ type: 'pitcher', pos: undefined, minPa: undefined, page: undefined })
              }
              className={`px-3 py-1 rounded-sm text-xs font-semibold transition-colors ${
                playerType === 'pitcher'
                  ? 'bg-navy-700 text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Pitchers
            </button>
          </div>

          <select
            value={year}
            onChange={(e) => {
              const nextYr = Number(e.target.value);
              updateParams({
                year: nextYr === PROSPECT_DEFAULT_YEAR ? undefined : String(nextYr),
                page: undefined,
              });
            }}
            className="bg-white border border-gray-200 rounded px-2.5 py-1.5 text-xs font-medium text-gray-800 focus:outline-none focus:border-gray-400 tabular-nums"
          >
            {PROSPECT_YEARS.map((y) => (
              <option key={y} value={y}>
                {y} List
              </option>
            ))}
          </select>

          <div className="relative w-full sm:w-48">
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
              placeholder="Filter by prospect..."
              className="w-full pl-8 pr-3 py-1.5 rounded border border-gray-200 bg-gray-50/60 focus:bg-white text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-400 transition-colors"
            />
          </div>

          <select
            value={team || ''}
            onChange={(e) => updateParams({ team: e.target.value || undefined, page: undefined })}
            className="bg-white border border-gray-200 rounded px-2.5 py-1.5 text-xs text-gray-700 focus:outline-none focus:border-gray-400"
          >
            <option value="">All Orgs</option>
            {TEAMS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          {playerType === 'hitter' && (
            <select
              value={position || ''}
              onChange={(e) => updateParams({ pos: e.target.value || undefined, page: undefined })}
              className="bg-white border border-gray-200 rounded px-2.5 py-1.5 text-xs text-gray-700 focus:outline-none focus:border-gray-400"
            >
              <option value="">All Positions</option>
              {HITTER_POSITIONS.map((pos) => (
                <option key={pos} value={pos}>
                  {pos}
                </option>
              ))}
            </select>
          )}

          {hasFilters && (
            <button
              onClick={handleReset}
              className="ml-auto text-xs font-medium text-gray-500 hover:text-gray-900 px-2 py-1 transition-colors"
            >
              Reset
            </button>
          )}
        </div>

        {/* Row 2: View mode & stat sample minimums */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-gray-100">
          <div className="inline-flex rounded border border-gray-200 bg-gray-50 p-0.5">
            {(Object.keys(VIEW_LABELS) as ViewMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() =>
                  updateParams({
                    view: mode === 'grades' ? undefined : mode,
                    page: undefined,
                  })
                }
                className={`px-2.5 py-1 rounded-sm text-xs font-medium transition-colors ${
                  viewMode === mode
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                {VIEW_LABELS[mode]}
              </button>
            ))}
          </div>

          {viewMode !== 'grades' && (
            <div className="flex items-center gap-2 text-xs text-gray-600">
              <span className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                Min {playerType === 'hitter' ? 'PA' : 'IP'}:
              </span>
              {playerType === 'hitter' ? (
                <input
                  type="number"
                  min="0"
                  value={minPa ?? ''}
                  onChange={(e) =>
                    updateParams({ minPa: e.target.value || undefined, page: undefined })
                  }
                  placeholder="0"
                  className="w-16 bg-white border border-gray-200 rounded px-2 py-1 text-xs text-gray-800 focus:outline-none focus:border-gray-400 tabular-nums"
                />
              ) : (
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={minIp ?? ''}
                  onChange={(e) =>
                    updateParams({ minIp: e.target.value || undefined, page: undefined })
                  }
                  placeholder="0"
                  className="w-16 bg-white border border-gray-200 rounded px-2 py-1 text-xs text-gray-800 focus:outline-none focus:border-gray-400 tabular-nums"
                />
              )}
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="text-red-700 bg-red-50 mb-4 rounded-md px-4 py-2.5 border border-red-200 text-xs">
          {error instanceof Error ? error.message : 'Failed to fetch prospects'}
        </div>
      )}

      {data && (
        <ProspectsTable
          data={data}
          playerType={playerType}
          year={year}
          currentPage={page}
          pageSize={PAGE_SIZE}
          totalPages={Math.ceil(data.count / PAGE_SIZE)}
          onPageChange={(nextPage) =>
            updateParams({ page: nextPage > 1 ? String(nextPage) : undefined }, false)
          }
          onSort={handleSort}
          sortBy={sortBy}
          sortDirection={sortDirection}
          viewMode={viewMode}
        />
      )}
    </div>
  );
};

export default ProspectsPage;
