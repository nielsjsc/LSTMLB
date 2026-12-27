import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useProjections } from '../../hooks/useApi';
import { trackEvent } from '../../utils/analytics';
import ProjectionsTable from '../../components/Tables/Projections/ProjectionsTable';
import TableSkeleton from '../../components/TableSkeleton';
import { CURRENT_YEAR } from '../../config';

const FIRST_PROJECTION_YEAR = CURRENT_YEAR + 1; // 2027+
const YEARS = Array.from({ length: 14 }, (_, i) => FIRST_PROJECTION_YEAR + i);
const TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH', 'FA',
];

const HITTER_POSITIONS = ['C', '1B', '2B', '3B', 'SS', 'OF', 'DH'];
const PITCHER_POSITIONS = ['SP', 'RP'];
const PAGE_SIZE = 50;

const ProjectionsPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const rawYear = Number(searchParams.get('year'));
  const year = YEARS.includes(rawYear) ? rawYear : FIRST_PROJECTION_YEAR;
  const playerType: 'hitter' | 'pitcher' =
    searchParams.get('type') === 'pitcher' ? 'pitcher' : 'hitter';
  const team = searchParams.get('team') || undefined;
  const position = searchParams.get('pos') || undefined;
  const minGRaw = searchParams.get('minG');
  const minG = playerType === 'hitter' && minGRaw && !isNaN(Number(minGRaw)) ? Number(minGRaw) : undefined;
  const minIpRaw = searchParams.get('minIp');
  const minIp = playerType === 'pitcher' && minIpRaw && !isNaN(Number(minIpRaw)) ? Number(minIpRaw) : undefined;
  const q = searchParams.get('q') || '';
  const defaultSort = playerType === 'hitter' ? 'war_bat' : 'war_pit';
  const sortBy = searchParams.get('sort') || defaultSort;
  const sortDirection: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const [searchInput, setSearchInput] = useState(q);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.title = `${year} Projections | BaseballValues`;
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

  const handleTypeSwitch = (nextType: 'hitter' | 'pitcher') => {
    if (nextType === playerType) return;
    trackEvent('table_filter', {
      page: 'projections',
      filter_type: 'player_type',
      value: nextType,
    });
    updateParams({
      type: nextType === 'hitter' ? undefined : 'pitcher',
      pos: undefined,
      minG: undefined,
      minIp: undefined,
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
    trackEvent('table_filter', {
      page: 'projections',
      filter_type: 'sort',
      value: `${key}:${nextDir}`,
    });
    updateParams({
      sort: key === defaultSort ? undefined : key,
      dir: nextDir === 'desc' && key === defaultSort ? undefined : nextDir,
      page: undefined,
    });
  };

  const hasFilters = Boolean(
    year !== FIRST_PROJECTION_YEAR ||
      team ||
      position ||
      minG !== undefined ||
      minIp !== undefined ||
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
    minG,
    minIp,
    projectionType: 'ros',
    page,
    pageSize: PAGE_SIZE,
    sortBy,
    sortDirection,
  });

  const positions = playerType === 'hitter' ? HITTER_POSITIONS : PITCHER_POSITIONS;

  return (
    <div className="bg-white">
      {/* Page Header Band */}
      <div className="bg-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-3.5">
            <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight font-display leading-none">
              {year} Projections
            </h1>
            {data && (
              <div className="text-xs text-slate-500 tabular-nums shrink-0">
                {loading ? 'Updating…' : `${data.total_count.toLocaleString()} players`}
              </div>
            )}
          </div>

          {/* Filter Row 1: Hitters/Pitchers, Year, Search, Team, Playing-Time Qualifier */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-sm border border-slate-300 bg-white p-0.5">
              <button
                onClick={() => handleTypeSwitch('hitter')}
                className={`min-h-[34px] px-3 py-1.5 rounded-sm text-xs font-semibold transition-colors ${
                  playerType === 'hitter'
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Hitters
              </button>
              <button
                onClick={() => handleTypeSwitch('pitcher')}
                className={`min-h-[34px] px-3 py-1.5 rounded-sm text-xs font-semibold transition-colors ${
                  playerType === 'pitcher'
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Pitchers
              </button>
            </div>

            <select
              value={year}
              onChange={(e) => {
                const nextYr = Number(e.target.value);
                trackEvent('table_filter', {
                  page: 'projections',
                  filter_type: 'year',
                  value: nextYr,
                });
                updateParams({
                  year: nextYr === FIRST_PROJECTION_YEAR ? undefined : String(nextYr),
                  page: undefined,
                });
              }}
              className="bg-white border border-slate-300 rounded-sm px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:border-navy-600 tabular-nums"
            >
              {YEARS.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>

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
                  page: 'projections',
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

            <div className="flex items-center gap-1.5 border border-slate-300 rounded-sm bg-white px-2 py-1">
              <span className="text-[11px] font-semibold text-slate-500">
                Min {playerType === 'hitter' ? 'G' : 'IP'}:
              </span>
              {playerType === 'hitter' ? (
                <input
                  type="number"
                  min="0"
                  max="162"
                  value={minG ?? ''}
                  onChange={(e) => updateParams({ minG: e.target.value || undefined, page: undefined })}
                  placeholder="0"
                  className="w-12 text-xs text-slate-800 focus:outline-none tabular-nums"
                />
              ) : (
                <input
                  type="number"
                  min="0"
                  max="250"
                  step="1"
                  value={minIp ?? ''}
                  onChange={(e) => updateParams({ minIp: e.target.value || undefined, page: undefined })}
                  placeholder="0"
                  className="w-12 text-xs text-slate-800 focus:outline-none tabular-nums"
                />
              )}
            </div>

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
            {positions.map((pos) => (
              <button
                key={pos}
                onClick={() => {
                  const nextPos = position === pos ? undefined : pos;
                  trackEvent('table_filter', {
                    page: 'projections',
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
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4">
        {error && (
          <div className="text-loss bg-red-50 mb-4 rounded-sm px-4 py-2.5 border border-red-200 text-xs">
            {error instanceof Error ? error.message : 'Failed to fetch projections'}
          </div>
        )}

        {!data && loading && <TableSkeleton rows={15} cols={10} />}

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
    </div>
  );
};

export default ProjectionsPage;
