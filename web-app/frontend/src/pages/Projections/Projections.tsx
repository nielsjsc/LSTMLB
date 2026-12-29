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
    }, 220);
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
      <div className="max-w-7xl mx-auto px-0 md:px-6 md:pt-4">
        {/* Desktop Title (hidden on mobile where Row 2 nav highlights Projections) */}
        <h1 className="hidden md:block text-[22px] font-extrabold text-slate-900 tracking-tight font-display leading-none mb-2">
          {year} MLB Projections
        </h1>

        {/* Utility Bar: 2 compact rows on mobile, single 1-row toolbar on desktop */}
        <div className="px-2.5 md:px-0 py-1.5 md:py-2 bg-slate-50 md:bg-white border-b border-slate-200 md:border-b-0 space-y-1.5 md:space-y-0 md:flex md:flex-wrap md:items-center md:gap-2">
          {/* Mobile Line 1 / Desktop Left Controls */}
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none md:overflow-visible">
            <div className="inline-flex h-8 rounded-sm border border-slate-300 bg-white overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() => handleTypeSwitch('hitter')}
                className={`px-2 md:px-2.5 py-0 text-[12px] font-semibold transition-colors ${
                  playerType === 'hitter'
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Hitters
              </button>
              <button
                type="button"
                onClick={() => handleTypeSwitch('pitcher')}
                className={`px-2 md:px-2.5 py-0 text-[12px] font-semibold transition-colors ${
                  playerType === 'pitcher'
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Pitchers
              </button>
            </div>

            <select
              aria-label="Projection year"
              value={year}
              onChange={(e) => {
                const nextYr = Number(e.target.value);
                trackEvent('table_filter', { page: 'projections', filter_type: 'year', value: nextYr });
                updateParams({
                  year: nextYr === FIRST_PROJECTION_YEAR ? undefined : String(nextYr),
                  page: undefined,
                });
              }}
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-semibold text-slate-800 focus:outline-none focus:border-navy-600 tabular-nums shrink-0"
            >
              {YEARS.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>

            {/* Mobile Position Select */}
            <select
              aria-label="Position"
              value={position || ''}
              onChange={(e) => {
                trackEvent('table_filter', { page: 'projections', filter_type: 'pos', value: e.target.value || 'all' });
                updateParams({ pos: e.target.value || undefined, page: undefined });
              }}
              className="md:hidden h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] font-medium text-slate-800 focus:outline-none focus:border-navy-600 shrink-0"
            >
              <option value="">Pos</option>
              {positions.map((pos) => (
                <option key={pos} value={pos}>
                  {pos}
                </option>
              ))}
            </select>

            {/* Desktop 1-Click Position Strip */}
            <div className="hidden md:inline-flex h-8 rounded-sm border border-slate-300 bg-white overflow-hidden shrink-0 divide-x divide-slate-200">
              <button
                type="button"
                onClick={() => {
                  trackEvent('table_filter', { page: 'projections', filter_type: 'pos', value: 'all' });
                  updateParams({ pos: undefined, page: undefined });
                }}
                className={`px-2 py-0 text-xs font-semibold transition-colors ${
                  !position ? 'bg-navy-700 text-white' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                All
              </button>
              {positions.map((pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => {
                    trackEvent('table_filter', { page: 'projections', filter_type: 'pos', value: pos });
                    updateParams({ pos: position === pos ? undefined : pos, page: undefined });
                  }}
                  className={`px-2 py-0 text-xs font-semibold transition-colors ${
                    position === pos
                      ? 'bg-navy-700 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  {pos}
                </button>
              ))}
            </div>

            <select
              aria-label="Team"
              value={team || ''}
              onChange={(e) => {
                trackEvent('table_filter', { page: 'projections', filter_type: 'team', value: e.target.value || 'all' });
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
          </div>

          {/* Mobile Line 2 / Desktop Right Controls */}
          <div className="flex items-center gap-1.5 md:flex-1 md:min-w-0">
            <input
              type="text"
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Filter player..."
              aria-label="Filter players by name"
              className="h-8 py-0 flex-1 min-w-0 max-w-[200px] px-2 border border-slate-300 rounded-sm bg-white text-[16px] md:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600"
            />

            <input
              type="number"
              inputMode="numeric"
              min={0}
              value={playerType === 'hitter' ? minG ?? '' : minIp ?? ''}
              onChange={(e) => {
                const raw = e.target.value.trim();
                const paramKey = playerType === 'hitter' ? 'minG' : 'minIp';
                updateParams({ [paramKey]: raw || undefined, page: undefined });
              }}
              placeholder={playerType === 'hitter' ? 'Min G' : 'Min IP'}
              aria-label={playerType === 'hitter' ? 'Minimum games' : 'Minimum innings pitched'}
              className="h-8 py-0 w-[78px] px-2 border border-slate-300 rounded-sm bg-white text-[16px] md:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600 tabular-nums shrink-0"
            />

            {data && (
              <span className="text-[11px] md:text-xs text-slate-500 tabular-nums whitespace-nowrap ml-auto">
                {loading ? '…' : `${data.total_count.toLocaleString()} ${playerType === 'hitter' ? 'hitters' : 'pitchers'}`}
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
              Failed to load projections. Please refresh.
            </div>
          ) : !data ? (
            <div className="px-3 py-4">
              <TableSkeleton rows={14} cols={6} />
            </div>
          ) : (
            <ProjectionsTable
              data={data}
              playerType={playerType}
              currentPage={data.page}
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

export default ProjectionsPage;
