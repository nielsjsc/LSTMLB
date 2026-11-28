import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useProjections } from '../../hooks/useApi';
import ProjectionsTable from '../../components/Tables/Projections/ProjectionsTable';
import { CURRENT_YEAR } from '../../config';

const YEARS = Array.from({ length: 15 }, (_, i) => CURRENT_YEAR + i);
const TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH', 'FA',
];

const HITTER_POSITIONS = ['C', '1B', '2B', '3B', 'SS', 'OF', 'LF', 'CF', 'RF', 'DH'];
const PITCHER_POSITIONS = ['SP', 'RP'];
const PAGE_SIZE = 50;

const ProjectionsPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const rawYear = Number(searchParams.get('year'));
  const year = YEARS.includes(rawYear) ? rawYear : CURRENT_YEAR;
  const playerType: 'hitter' | 'pitcher' =
    searchParams.get('type') === 'pitcher' ? 'pitcher' : 'hitter';
  const projectionType: 'ros' | 'preseason' =
    year === CURRENT_YEAR && searchParams.get('mode') === 'preseason' ? 'preseason' : 'ros';
  const team = searchParams.get('team') || undefined;
  const position = searchParams.get('pos') || undefined;
  const q = searchParams.get('q') || '';
  const defaultSort = playerType === 'hitter' ? 'war_bat' : 'war_pit';
  const sortBy = searchParams.get('sort') || defaultSort;
  const sortDirection: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const [searchInput, setSearchInput] = useState(q);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.title = `${year} MLB ${playerType === 'hitter' ? 'Hitter' : 'Pitcher'} Projections | BaseballValues`;
  }, [year, playerType]);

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

  const handleTypeSwitch = (nextType: 'hitter' | 'pitcher') => {
    if (nextType === playerType) return;
    updateParams({
      type: nextType === 'hitter' ? undefined : 'pitcher',
      pos: undefined,
      sort: undefined,
      dir: undefined,
      page: undefined,
    });
  };

  const handleSort = (key: string) => {
    const ascByDefault =
      key === 'name' || key === 'team' || key === 'position' || key === 'era' || key === 'fip';
    const nextDir: 'asc' | 'desc' =
      sortBy === key ? (sortDirection === 'desc' ? 'asc' : 'desc') : ascByDefault ? 'asc' : 'desc';
    updateParams({
      sort: key === defaultSort ? undefined : key,
      dir: nextDir === 'desc' && key === defaultSort ? undefined : nextDir,
      page: undefined,
    });
  };

  const hasFilters = Boolean(
    year !== CURRENT_YEAR ||
      projectionType !== 'ros' ||
      team ||
      position ||
      q ||
      sortBy !== defaultSort ||
      sortDirection !== 'desc'
  );

  const handleReset = () => {
    setSearchInput('');
    const next = new URLSearchParams();
    if (playerType === 'pitcher') next.set('type', 'pitcher');
    setSearchParams(next, { replace: true });
  };

  const { data, isFetching: loading, error } = useProjections({
    year,
    playerType,
    team,
    position,
    search: q || undefined,
    projectionType,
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
            MLB Player Projections
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Multi-year Causal Kalman rate forecasts, aging curves, and annual surplus estimates ({CURRENT_YEAR}&ndash;{CURRENT_YEAR + 14})
          </p>
        </div>
        {data && (
          <div className="text-xs text-gray-500 tabular-nums shrink-0">
            {loading ? 'Updating…' : `${data.total_count.toLocaleString()} ${playerType}s`}
          </div>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white border border-gray-200 rounded-md px-3.5 py-2.5 mb-4 shadow-card">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Hitter / Pitcher segmented toggle */}
          <div className="inline-flex rounded border border-gray-200 bg-gray-50 p-0.5">
            <button
              onClick={() => handleTypeSwitch('hitter')}
              className={`px-3 py-1 rounded-sm text-xs font-semibold transition-colors ${
                playerType === 'hitter'
                  ? 'bg-navy-700 text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Hitters
            </button>
            <button
              onClick={() => handleTypeSwitch('pitcher')}
              className={`px-3 py-1 rounded-sm text-xs font-semibold transition-colors ${
                playerType === 'pitcher'
                  ? 'bg-navy-700 text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Pitchers
            </button>
          </div>

          {/* Year selector */}
          <select
            value={year}
            onChange={(e) => {
              const nextYr = Number(e.target.value);
              updateParams({
                year: nextYr === CURRENT_YEAR ? undefined : String(nextYr),
                mode: nextYr !== CURRENT_YEAR ? undefined : projectionType === 'preseason' ? 'preseason' : undefined,
                page: undefined,
              });
            }}
            className="bg-white border border-gray-200 rounded px-2.5 py-1.5 text-xs font-medium text-gray-800 focus:outline-none focus:border-gray-400 tabular-nums"
          >
            {YEARS.map((yr) => (
              <option key={yr} value={yr}>
                {yr} Season
              </option>
            ))}
          </select>

          {/* Current-year ROS vs Preseason toggle */}
          {year === CURRENT_YEAR && (
            <div className="inline-flex rounded border border-gray-200 bg-gray-50 p-0.5">
              <button
                onClick={() => updateParams({ mode: undefined, page: undefined })}
                className={`px-2.5 py-1 rounded-sm text-xs font-medium transition-colors ${
                  projectionType === 'ros'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                Current / ROS
              </button>
              <button
                onClick={() => updateParams({ mode: 'preseason', page: undefined })}
                className={`px-2.5 py-1 rounded-sm text-xs font-medium transition-colors ${
                  projectionType === 'preseason'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                Preseason
              </button>
            </div>
          )}

          {/* Search */}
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
            {(playerType === 'hitter' ? HITTER_POSITIONS : PITCHER_POSITIONS).map((pos) => (
              <option key={pos} value={pos}>
                {pos}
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

      {error && (
        <div className="text-red-700 bg-red-50 mb-4 rounded-md px-4 py-2.5 border border-red-200 text-xs">
          {error instanceof Error ? error.message : 'Failed to fetch projections'}
        </div>
      )}

      {data && (
        <ProjectionsTable
          data={data}
          playerType={playerType}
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

export default ProjectionsPage;
