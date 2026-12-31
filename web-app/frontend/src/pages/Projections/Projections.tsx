import { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useProjections } from '../../hooks/useApi';
import { exportProjectionsCsv, ProjectionsFilterParams } from '../../services/api';
import { trackEvent } from '../../utils/analytics';
import ProjectionsTable from '../../components/Tables/Projections/ProjectionsTable';
import TableSkeleton from '../../components/TableSkeleton';
import CustomFilterBuilder, {
  StatRuleDef,
  parseRulesParam,
  serializeRulesParam,
  formatRuleChip,
} from '../../components/CustomFilterBuilder';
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

const HITTER_RULE_STATS: StatRuleDef[] = [
  { field: 'war', label: 'WAR', step: '0.1', placeholder: '2.0' },
  { field: 'wrc_plus', label: 'wRC+', step: '1', placeholder: '115' },
  { field: 'g', label: 'G', step: '1', placeholder: '100' },
  { field: 'hr', label: 'HR', step: '1', placeholder: '25' },
  { field: 'r', label: 'R', step: '1', placeholder: '70' },
  { field: 'rbi', label: 'RBI', step: '1', placeholder: '75' },
  { field: 'sb', label: 'SB', step: '1', placeholder: '15' },
  { field: 'avg', label: 'AVG', step: '0.005', placeholder: '.270' },
  { field: 'obp', label: 'OBP', step: '0.005', placeholder: '.340' },
  { field: 'slg', label: 'SLG', step: '0.005', placeholder: '.450' },
  { field: 'ops', label: 'OPS', step: '0.01', placeholder: '.800' },
  { field: 'woba', label: 'wOBA', step: '0.005', placeholder: '.340' },
  { field: 'bb_pct', label: 'BB%', unit: 'pct', step: '0.5', placeholder: '10' },
  { field: 'k_pct', label: 'K%', unit: 'pct', step: '0.5', placeholder: '18' },
  { field: 'bat', label: 'Bat', step: '0.5', placeholder: '10' },
  { field: 'bsr', label: 'BsR', step: '0.5', placeholder: '2' },
  { field: 'def', label: 'Def', step: '0.5', placeholder: '5' },
  { field: 'age', label: 'Age', step: '1', placeholder: '26' },
  { field: 'prod', label: 'Prod $', unit: 'millions', step: '1', placeholder: '15' },
  { field: 'sal', label: 'Sal $', unit: 'millions', step: '1', placeholder: '10' },
  { field: 'surp', label: 'Surp', unit: 'millions', step: '1', placeholder: '10' },
];

const PITCHER_RULE_STATS: StatRuleDef[] = [
  { field: 'war', label: 'WAR', step: '0.1', placeholder: '2.0' },
  { field: 'ip', label: 'IP', step: '5', placeholder: '140' },
  { field: 'g', label: 'G', step: '1', placeholder: '25' },
  { field: 'gs', label: 'GS', step: '1', placeholder: '20' },
  { field: 'era', label: 'ERA', step: '0.1', placeholder: '3.50' },
  { field: 'fip', label: 'FIP', step: '0.1', placeholder: '3.50' },
  { field: 'k_pct', label: 'K%', unit: 'pct', step: '0.5', placeholder: '25' },
  { field: 'bb_pct', label: 'BB%', unit: 'pct', step: '0.5', placeholder: '7' },
  { field: 'gb_pct', label: 'GB%', unit: 'pct', step: '1', placeholder: '45' },
  { field: 'fb_pct', label: 'FB%', unit: 'pct', step: '1', placeholder: '35' },
  { field: 'hr_9', label: 'HR/9', step: '0.1', placeholder: '1.0' },
  { field: 'hr_fb', label: 'HR/FB', unit: 'pct', step: '0.5', placeholder: '12' },
  { field: 'age', label: 'Age', step: '1', placeholder: '27' },
  { field: 'prod', label: 'Prod $', unit: 'millions', step: '1', placeholder: '15' },
  { field: 'sal', label: 'Sal $', unit: 'millions', step: '1', placeholder: '10' },
  { field: 'surp', label: 'Surp', unit: 'millions', step: '1', placeholder: '10' },
];

const STATUS_LABELS: Record<string, string> = {
  pre_arb: 'Pre-Arb',
  arb: 'Arb',
  signed: 'Signed',
  fa: 'FA',
};

const parseOptNum = (raw: string | null): number | undefined => {
  if (!raw || raw.trim() === '') return undefined;
  const n = Number(raw);
  return isNaN(n) ? undefined : n;
};

const ProjectionsPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const rawYear = Number(searchParams.get('year'));
  const year = YEARS.includes(rawYear) ? rawYear : FIRST_PROJECTION_YEAR;
  const playerType: 'hitter' | 'pitcher' =
    searchParams.get('type') === 'pitcher' ? 'pitcher' : 'hitter';
  const team = searchParams.get('team') || undefined;
  const position = searchParams.get('pos') || undefined;
  const q = searchParams.get('q') || '';
  const defaultSort = playerType === 'hitter' ? 'war_bat' : 'war_pit';
  const sortBy = searchParams.get('sort') || defaultSort;
  const sortDirection: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  // Secondary filters (URL-synced)
  const minG = parseOptNum(searchParams.get('minG'));
  const maxG = playerType === 'hitter' ? parseOptNum(searchParams.get('maxG')) : undefined;
  const minIp = playerType === 'pitcher' ? parseOptNum(searchParams.get('minIp')) : undefined;
  const minGs = playerType === 'pitcher' ? parseOptNum(searchParams.get('minGs')) : undefined;
  const minAge = parseOptNum(searchParams.get('minAge'));
  const maxAge = parseOptNum(searchParams.get('maxAge'));
  const status = searchParams.get('status') || undefined;
  const minWar = parseOptNum(searchParams.get('minWar'));
  const minWrcPlus = playerType === 'hitter' ? parseOptNum(searchParams.get('minWrc')) : undefined;
  const maxFip = playerType === 'pitcher' ? parseOptNum(searchParams.get('maxFip')) : undefined;
  const surplus = searchParams.get('surplus') || undefined;
  const maxSalary = parseOptNum(searchParams.get('maxSal'));

  const ruleDefs = playerType === 'hitter' ? HITTER_RULE_STATS : PITCHER_RULE_STATS;
  const rulesRaw = searchParams.get('rules');
  const activeRules = useMemo(() => parseRulesParam(rulesRaw, ruleDefs), [rulesRaw, ruleDefs]);
  const serializedRules = serializeRulesParam(activeRules);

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
      maxG: undefined,
      minIp: undefined,
      minGs: undefined,
      minWrc: undefined,
      maxFip: undefined,
      rules: undefined,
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

  // Build dismissible chips for active secondary filters & custom rules
  const activeChips: Array<{ key: string; label: string; onRemove: () => void }> = [];
  if (minG !== undefined) {
    activeChips.push({
      key: 'minG',
      label: `G ≥ ${minG}`,
      onRemove: () => updateParams({ minG: undefined, page: undefined }),
    });
  }
  if (maxG !== undefined) {
    activeChips.push({
      key: 'maxG',
      label: `G ≤ ${maxG}`,
      onRemove: () => updateParams({ maxG: undefined, page: undefined }),
    });
  }
  if (minIp !== undefined) {
    activeChips.push({
      key: 'minIp',
      label: `IP ≥ ${minIp}`,
      onRemove: () => updateParams({ minIp: undefined, page: undefined }),
    });
  }
  if (minGs !== undefined) {
    activeChips.push({
      key: 'minGs',
      label: `GS ≥ ${minGs}`,
      onRemove: () => updateParams({ minGs: undefined, page: undefined }),
    });
  }
  if (minAge !== undefined || maxAge !== undefined) {
    const ageLabel =
      minAge !== undefined && maxAge !== undefined
        ? `Age ${minAge}–${maxAge}`
        : minAge !== undefined
        ? `Age ≥ ${minAge}`
        : `Age ≤ ${maxAge}`;
    activeChips.push({
      key: 'age',
      label: ageLabel,
      onRemove: () => updateParams({ minAge: undefined, maxAge: undefined, page: undefined }),
    });
  }
  if (status) {
    activeChips.push({
      key: 'status',
      label: STATUS_LABELS[status] || status,
      onRemove: () => updateParams({ status: undefined, page: undefined }),
    });
  }
  if (minWar !== undefined) {
    activeChips.push({
      key: 'minWar',
      label: `WAR ≥ ${minWar}`,
      onRemove: () => updateParams({ minWar: undefined, page: undefined }),
    });
  }
  if (minWrcPlus !== undefined) {
    activeChips.push({
      key: 'minWrc',
      label: `wRC+ ≥ ${minWrcPlus}`,
      onRemove: () => updateParams({ minWrc: undefined, page: undefined }),
    });
  }
  if (maxFip !== undefined) {
    activeChips.push({
      key: 'maxFip',
      label: `FIP ≤ ${maxFip}`,
      onRemove: () => updateParams({ maxFip: undefined, page: undefined }),
    });
  }
  if (surplus) {
    activeChips.push({
      key: 'surplus',
      label: surplus === 'positive' ? 'Surp > $0' : 'Surp < $0',
      onRemove: () => updateParams({ surplus: undefined, page: undefined }),
    });
  }
  if (maxSalary !== undefined) {
    activeChips.push({
      key: 'maxSal',
      label: `Sal ≤ $${maxSalary}M`,
      onRemove: () => updateParams({ maxSal: undefined, page: undefined }),
    });
  }
  activeRules.forEach((rule, idx) => {
    activeChips.push({
      key: `rule-${rule.field}-${rule.op}-${idx}`,
      label: formatRuleChip(rule, ruleDefs),
      onRemove: () => {
        const next = activeRules.filter((_, i) => i !== idx);
        updateParams({ rules: serializeRulesParam(next), page: undefined });
      },
    });
  });

  const secondaryCount = activeChips.length;

  const hasFilters = Boolean(
    year !== FIRST_PROJECTION_YEAR ||
      team ||
      position ||
      q ||
      secondaryCount > 0 ||
      sortBy !== defaultSort ||
      sortDirection !== 'desc'
  );

  const handleReset = () => {
    setSearchInput('');
    const next = new URLSearchParams();
    if (playerType === 'pitcher') next.set('type', 'pitcher');
    setSearchParams(next, { replace: true });
  };

  const queryParams: ProjectionsFilterParams = {
    year,
    playerType,
    team,
    position,
    search: q || undefined,
    minG,
    maxG,
    minIp,
    minGs,
    minAge,
    maxAge,
    status,
    minWar,
    minWrcPlus,
    maxFip,
    surplus,
    maxSalary,
    rules: serializedRules,
    projectionType: 'ros',
    page,
    pageSize: PAGE_SIZE,
    sortBy,
    sortDirection,
  };

  const { data, isFetching: loading, error } = useProjections(queryParams);

  const handleExportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportProjectionsCsv(queryParams);
    } catch (err) {
      console.error('Failed to export projections CSV:', err);
    } finally {
      setExporting(false);
    }
  };

  const positions = playerType === 'hitter' ? HITTER_POSITIONS : PITCHER_POSITIONS;

  return (
    <div className="bg-slate-100 min-h-screen">
      <div className="max-w-7xl mx-auto px-0 md:px-6 md:pt-4">
        {/* Desktop Title (hidden on mobile where Row 2 nav highlights Projections) */}
        <h1 className="hidden md:block text-[20px] font-extrabold text-slate-900 tracking-tight font-display leading-none mb-2">
          {year} MLB Projections
        </h1>

        {/* Primary Utility Bar: 2 compact rows on mobile, single 1-row toolbar on desktop */}
        <div className="px-2.5 md:px-3 py-1.5 md:py-2 bg-white border-b md:border border-slate-200/90 md:rounded-lg md:shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-1.5 md:space-y-0 md:flex md:flex-wrap md:items-center md:gap-2">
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
              className="h-8 py-0 flex-1 min-w-0 max-w-[190px] px-2 border border-slate-300 rounded-sm bg-white text-[16px] md:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600"
            />

            <button
              type="button"
              onClick={() => setFiltersOpen((o) => !o)}
              aria-expanded={filtersOpen}
              className={`h-8 px-2.5 rounded-sm border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                filtersOpen || secondaryCount > 0
                  ? 'border-navy-700 bg-navy-50 text-navy-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>Filters</span>
              {secondaryCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] leading-none rounded-full bg-navy-700 text-white tabular-nums">
                  {secondaryCount}
                </span>
              )}
              <span className="text-[10px] text-slate-400">{filtersOpen ? '▴' : '▾'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exporting || !data || data.total_count === 0}
              className="h-8 px-2.5 rounded-sm border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 shrink-0 transition-colors"
            >
              {exporting ? 'Exporting…' : 'Export CSV'}
            </button>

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

        {/* Collapsible Secondary Filter Panel */}
        {filtersOpen && (
          <div className="px-2.5 md:px-3 py-2.5 bg-slate-50/80 border-b md:border border-slate-200 md:rounded-sm md:mt-1 space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
              {/* Playing Time */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {playerType === 'hitter' ? 'G' : 'PT'}
                </span>
                {playerType === 'hitter' ? (
                  <>
                    <input
                      type="number"
                      min={0}
                      value={minG ?? ''}
                      onChange={(e) => updateParams({ minG: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="Min G"
                      aria-label="Minimum games"
                      className="h-7 w-[66px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                    <span className="text-slate-400">–</span>
                    <input
                      type="number"
                      min={0}
                      value={maxG ?? ''}
                      onChange={(e) => updateParams({ maxG: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="Max G"
                      aria-label="Maximum games"
                      className="h-7 w-[66px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                  </>
                ) : (
                  <>
                    <input
                      type="number"
                      min={0}
                      value={minIp ?? ''}
                      onChange={(e) => updateParams({ minIp: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="Min IP"
                      aria-label="Minimum innings pitched"
                      className="h-7 w-[66px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                    <input
                      type="number"
                      min={0}
                      value={minGs ?? ''}
                      onChange={(e) => updateParams({ minGs: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="Min GS"
                      aria-label="Minimum games started"
                      className="h-7 w-[66px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                    <input
                      type="number"
                      min={0}
                      value={minG ?? ''}
                      onChange={(e) => updateParams({ minG: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="Min G"
                      aria-label="Minimum appearances"
                      className="h-7 w-[62px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                  </>
                )}
              </div>

              {/* Age Range */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Age</span>
                <input
                  type="number"
                  min={18}
                  max={45}
                  value={minAge ?? ''}
                  onChange={(e) => updateParams({ minAge: e.target.value.trim() || undefined, page: undefined })}
                  placeholder="Min"
                  aria-label="Minimum age"
                  className="h-7 w-[56px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="number"
                  min={18}
                  max={45}
                  value={maxAge ?? ''}
                  onChange={(e) => updateParams({ maxAge: e.target.value.trim() || undefined, page: undefined })}
                  placeholder="Max"
                  aria-label="Maximum age"
                  className="h-7 w-[56px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                />
              </div>

              {/* Contract Status */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Status</span>
                <select
                  aria-label="Contract status"
                  value={status || ''}
                  onChange={(e) => updateParams({ status: e.target.value || undefined, page: undefined })}
                  className="h-7 px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs font-medium text-slate-800"
                >
                  <option value="">All</option>
                  <option value="pre_arb">Pre-Arb</option>
                  <option value="arb">Arb</option>
                  <option value="signed">Signed</option>
                  <option value="fa">Free Agent</option>
                </select>
              </div>

              {/* Min WAR */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">WAR ≥</span>
                <input
                  type="number"
                  step="0.5"
                  value={minWar ?? ''}
                  onChange={(e) => updateParams({ minWar: e.target.value.trim() || undefined, page: undefined })}
                  placeholder="e.g. 2.0"
                  aria-label="Minimum WAR"
                  className="h-7 w-[66px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                />
              </div>

              {/* Min wRC+ or Max FIP */}
              {playerType === 'hitter' ? (
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">wRC+ ≥</span>
                  <input
                    type="number"
                    step="5"
                    value={minWrcPlus ?? ''}
                    onChange={(e) => updateParams({ minWrc: e.target.value.trim() || undefined, page: undefined })}
                    placeholder="110"
                    aria-label="Minimum wRC+"
                    className="h-7 w-[62px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                  />
                </div>
              ) : (
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">FIP ≤</span>
                  <input
                    type="number"
                    step="0.1"
                    value={maxFip ?? ''}
                    onChange={(e) => updateParams({ maxFip: e.target.value.trim() || undefined, page: undefined })}
                    placeholder="3.50"
                    aria-label="Maximum FIP"
                    className="h-7 w-[62px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                  />
                </div>
              )}

              {/* Surplus */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Surp</span>
                <select
                  aria-label="Surplus filter"
                  value={surplus || ''}
                  onChange={(e) => updateParams({ surplus: e.target.value || undefined, page: undefined })}
                  className="h-7 px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs font-medium text-slate-800"
                >
                  <option value="">All</option>
                  <option value="positive">Positive (&gt; $0)</option>
                  <option value="negative">Negative (&lt; $0)</option>
                </select>
              </div>

              {/* Max Salary */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Sal ≤</span>
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={maxSalary ?? ''}
                  onChange={(e) => updateParams({ maxSal: e.target.value.trim() || undefined, page: undefined })}
                  placeholder="$M"
                  aria-label="Maximum salary in millions"
                  className="h-7 w-[62px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                />
              </div>
            </div>

            {/* Custom Rule Builder */}
            <div className="pt-2 border-t border-slate-200/80">
              <CustomFilterBuilder
                stats={ruleDefs}
                rules={activeRules}
                onChange={(nextRules) =>
                  updateParams({ rules: serializeRulesParam(nextRules), page: undefined })
                }
              />
            </div>
          </div>
        )}

        {/* Dismissible Active Filter Chips (always shown when secondary filters / rules are active) */}
        {activeChips.length > 0 && (
          <div className="px-2.5 md:px-0 py-1.5 flex flex-wrap items-center gap-1.5 border-b border-slate-200 md:border-b-0">
            {activeChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={chip.onRemove}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-navy-50 border border-navy-200 text-[11px] font-medium text-navy-800 hover:bg-navy-100 transition-colors tabular-nums"
              >
                <span>{chip.label}</span>
                <span className="text-navy-500 font-bold" aria-label={`Remove ${chip.label}`}>
                  ×
                </span>
              </button>
            ))}
          </div>
        )}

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
