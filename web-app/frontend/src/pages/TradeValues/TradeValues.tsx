import { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTradeValues } from '../../hooks/useApi';
import { exportTradeValuesCsv, TradeValueFilterParams } from '../../services/api';
import { trackEvent } from '../../utils/analytics';
import TradeValuesTable from '../../components/Tables/TradeValues/TradeValuesTable';
import TableSkeleton from '../../components/TableSkeleton';
import CustomFilterBuilder, {
  StatRuleDef,
  parseRulesParam,
  serializeRulesParam,
  formatRuleChip,
} from '../../components/CustomFilterBuilder';

const TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH', 'FA',
];

const HITTER_POS = ['C', '1B', '2B', '3B', 'SS', 'OF', 'DH'];
const PITCHER_POS = ['SP', 'RP'];
const ALL_POS = [...HITTER_POS, ...PITCHER_POS];
const FV_OPTIONS = [40, 45, 50, 55, 60, 65];
const PAGE_SIZE = 50;

const TV_RULE_STATS: StatRuleDef[] = [
  { field: 'tv', label: 'Trade Value', unit: 'millions', step: '1', placeholder: '20' },
  { field: 'war_y1', label: "'27 WAR", step: '0.5', placeholder: '2.5' },
  { field: 'ctrl_yrs', label: 'Ctrl Yrs', step: '1', placeholder: '3' },
  { field: 'ctrl_war', label: 'Ctrl WAR', step: '1', placeholder: '10' },
  { field: 'war_per_yr', label: 'WAR/yr', step: '0.5', placeholder: '2.5' },
  { field: 'prod', label: 'Prod $', unit: 'millions', step: '5', placeholder: '50' },
  { field: 'sal', label: 'Sal $', unit: 'millions', step: '5', placeholder: '30' },
  { field: 'p10', label: 'P10', unit: 'millions', step: '5', placeholder: '10' },
  { field: 'p90', label: 'P90', unit: 'millions', step: '5', placeholder: '40' },
  { field: 'age', label: 'Age', step: '1', placeholder: '26' },
  { field: 'wrc_plus', label: "'27 wRC+", step: '5', placeholder: '115' },
  { field: 'fip', label: "'27 FIP", step: '0.1', placeholder: '3.50' },
  { field: 'g', label: "'27 G", step: '10', placeholder: '100' },
  { field: 'ip', label: "'27 IP", step: '10', placeholder: '120' },
  { field: 'fv', label: 'FV', step: '5', placeholder: '50' },
];

const STATUS_LABELS: Record<string, string> = {
  pre_arb: 'Pre-Arb',
  arb: 'Arb',
  signed: 'Signed',
  prospect: 'Prospect',
};

const CTRL_LABELS: Record<string, string> = {
  rental: 'Rental (1y)',
  '2_3': '2–3y Ctrl',
  '2plus': '2+y Ctrl',
  '4plus': '4+y Ctrl',
  '6plus': '6+y Ctrl',
};

const parseOptNum = (raw: string | null): number | undefined => {
  if (!raw || raw.trim() === '') return undefined;
  const n = Number(raw);
  return isNaN(n) ? undefined : n;
};

const TradeValues = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const rawLevel = searchParams.get('level');
  const level: 'all' | 'mlb' | 'prospects' =
    rawLevel === 'mlb' || rawLevel === 'prospects' ? rawLevel : 'all';
  const team = searchParams.get('team') || undefined;
  const rawType = searchParams.get('type');
  const playerType: 'hitter' | 'pitcher' | undefined =
    rawType === 'hitter' || rawType === 'pitcher' ? rawType : undefined;
  const position = searchParams.get('pos') || undefined;
  const control = searchParams.get('ctrl') || undefined;
  const status = searchParams.get('status') || undefined;
  const minCtrl = parseOptNum(searchParams.get('minCtrl'));
  const maxCtrl = parseOptNum(searchParams.get('maxCtrl'));
  const surplus = searchParams.get('surplus') || undefined;
  const minAge = parseOptNum(searchParams.get('minAge'));
  const maxAge = parseOptNum(searchParams.get('maxAge'));
  const minTv = parseOptNum(searchParams.get('minTv'));
  const maxTv = parseOptNum(searchParams.get('maxTv'));
  const minWarY1 = parseOptNum(searchParams.get('minWar27'));
  const minCtrlWar = parseOptNum(searchParams.get('minCtrlWar'));
  const maxCtrlSalary = parseOptNum(searchParams.get('maxSal'));
  const minFv = parseOptNum(searchParams.get('minFv'));
  const minG = parseOptNum(searchParams.get('minG'));
  const minIp = parseOptNum(searchParams.get('minIp'));

  const q = searchParams.get('q') || '';
  const sortBy = searchParams.get('sort') || 'trade_value';
  const sortDirection: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const rulesRaw = searchParams.get('rules');
  const activeRules = useMemo(() => parseRulesParam(rulesRaw, TV_RULE_STATS), [rulesRaw]);
  const serializedRules = serializeRulesParam(activeRules);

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

  // Dismissible active chips for secondary filters & custom rules
  const activeChips: Array<{ key: string; label: string; onRemove: () => void }> = [];
  if (status) {
    activeChips.push({
      key: 'status',
      label: STATUS_LABELS[status] || status,
      onRemove: () => updateParams({ status: undefined, page: undefined }),
    });
  }
  if (control) {
    activeChips.push({
      key: 'ctrl',
      label: CTRL_LABELS[control] || control,
      onRemove: () => updateParams({ ctrl: undefined, page: undefined }),
    });
  }
  if (minCtrl !== undefined || maxCtrl !== undefined) {
    const lbl =
      minCtrl !== undefined && maxCtrl !== undefined
        ? `Ctrl ${minCtrl}–${maxCtrl}y`
        : minCtrl !== undefined
        ? `Ctrl ≥ ${minCtrl}y`
        : `Ctrl ≤ ${maxCtrl}y`;
    activeChips.push({
      key: 'ctrlRange',
      label: lbl,
      onRemove: () => updateParams({ minCtrl: undefined, maxCtrl: undefined, page: undefined }),
    });
  }
  if (minAge !== undefined || maxAge !== undefined) {
    const lbl =
      minAge !== undefined && maxAge !== undefined
        ? `Age ${minAge}–${maxAge}`
        : minAge !== undefined
        ? `Age ≥ ${minAge}`
        : `Age ≤ ${maxAge}`;
    activeChips.push({
      key: 'age',
      label: lbl,
      onRemove: () => updateParams({ minAge: undefined, maxAge: undefined, page: undefined }),
    });
  }
  if (surplus) {
    activeChips.push({
      key: 'surplus',
      label: surplus === 'positive' ? 'Positive TV (> $0)' : 'Underwater (< $0)',
      onRemove: () => updateParams({ surplus: undefined, page: undefined }),
    });
  }
  if (minTv !== undefined || maxTv !== undefined) {
    const lbl =
      minTv !== undefined && maxTv !== undefined
        ? `TV $${minTv}M–$${maxTv}M`
        : minTv !== undefined
        ? `TV ≥ $${minTv}M`
        : `TV ≤ $${maxTv}M`;
    activeChips.push({
      key: 'tvRange',
      label: lbl,
      onRemove: () => updateParams({ minTv: undefined, maxTv: undefined, page: undefined }),
    });
  }
  if (minWarY1 !== undefined) {
    activeChips.push({
      key: 'minWar27',
      label: `'27 WAR ≥ ${minWarY1}`,
      onRemove: () => updateParams({ minWar27: undefined, page: undefined }),
    });
  }
  if (minCtrlWar !== undefined) {
    activeChips.push({
      key: 'minCtrlWar',
      label: `Ctrl WAR ≥ ${minCtrlWar}`,
      onRemove: () => updateParams({ minCtrlWar: undefined, page: undefined }),
    });
  }
  if (maxCtrlSalary !== undefined) {
    activeChips.push({
      key: 'maxSal',
      label: `Ctrl Sal ≤ $${maxCtrlSalary}M`,
      onRemove: () => updateParams({ maxSal: undefined, page: undefined }),
    });
  }
  if (minG !== undefined) {
    activeChips.push({
      key: 'minG',
      label: `'27 G ≥ ${minG}`,
      onRemove: () => updateParams({ minG: undefined, page: undefined }),
    });
  }
  if (minIp !== undefined) {
    activeChips.push({
      key: 'minIp',
      label: `'27 IP ≥ ${minIp}`,
      onRemove: () => updateParams({ minIp: undefined, page: undefined }),
    });
  }
  if (minFv !== undefined) {
    activeChips.push({
      key: 'minFv',
      label: `FV ≥ ${minFv}`,
      onRemove: () => updateParams({ minFv: undefined, page: undefined }),
    });
  }
  activeRules.forEach((rule, idx) => {
    activeChips.push({
      key: `rule-${rule.field}-${rule.op}-${idx}`,
      label: formatRuleChip(rule, TV_RULE_STATS),
      onRemove: () => {
        const next = activeRules.filter((_, i) => i !== idx);
        updateParams({ rules: serializeRulesParam(next), page: undefined });
      },
    });
  });

  const secondaryCount = activeChips.length;

  const hasFilters = Boolean(
    level !== 'all' ||
      team ||
      playerType ||
      position ||
      q ||
      secondaryCount > 0 ||
      sortBy !== 'trade_value' ||
      sortDirection !== 'desc'
  );

  const handleReset = () => {
    setSearchInput('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const visiblePositions =
    playerType === 'hitter' ? HITTER_POS : playerType === 'pitcher' ? PITCHER_POS : ALL_POS;

  const queryParams: TradeValueFilterParams = {
    level,
    team,
    position,
    playerType,
    control,
    status,
    minCtrl,
    maxCtrl,
    surplus,
    search: q || undefined,
    minAge,
    maxAge,
    minTv,
    maxTv,
    minWarY1,
    minCtrlWar,
    maxCtrlSalary,
    minFv,
    minG,
    minIp,
    rules: serializedRules,
    page,
    pageSize: PAGE_SIZE,
    sortBy,
    sortDirection,
  };

  const { data, isFetching: loading, error } = useTradeValues(queryParams);

  const handleExportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await exportTradeValuesCsv(queryParams);
    } catch (err) {
      console.error('Failed to export trade values CSV:', err);
    } finally {
      setExporting(false);
    }
  };

  // Combined scope value for pills (desktop) and compact select (mobile)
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
      updateParams({ level: 'mlb', type: undefined, minFv: undefined, page: undefined });
    } else if (val === 'prospects') {
      updateParams({
        level: 'prospects',
        type: undefined,
        ctrl: undefined,
        minCtrl: undefined,
        maxCtrl: undefined,
        minG: undefined,
        minIp: undefined,
        page: undefined,
      });
    } else if (val === 'hitter' || val === 'pitcher') {
      updateParams({
        level: level === 'prospects' ? undefined : level,
        type: val,
        pos: undefined,
        page: undefined,
      });
    }
  };

  const showProspectFilters = level !== 'mlb' && status !== 'pre_arb' && status !== 'arb' && status !== 'signed';

  return (
    <div className="bg-slate-100 min-h-screen">
      <div className="max-w-7xl mx-auto px-0 md:px-6 md:pt-4">
        {/* Desktop Title Row (hidden on mobile where Row 2 nav already highlights Values) */}
        <h1 className="hidden md:block text-[20px] font-extrabold text-slate-900 tracking-tight font-display leading-none mb-2">
          Trade Values
        </h1>

        {/* Primary Utility Bar: 2 compact rows on mobile, single 1-row toolbar on desktop */}
        <div className="px-2.5 md:px-3 py-1.5 md:py-2 bg-white border-b md:border border-slate-200/90 md:rounded-lg md:shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-1.5 md:space-y-0 md:flex md:flex-wrap md:items-center md:gap-2">
          {/* Mobile Line 1 / Desktop Left Controls */}
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none md:overflow-visible">
            {/* Mobile Scope Select */}
            <select
              aria-label="Asset type"
              value={tierValue}
              onChange={(e) => handleTierChange(e.target.value)}
              className="md:hidden h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] font-medium text-slate-800 focus:outline-none focus:border-navy-600 shrink-0"
            >
              <option value="all">All</option>
              <option value="mlb">MLB</option>
              <option value="hitter">Hitters</option>
              <option value="pitcher">Pitchers</option>
              <option value="prospects">Prospects</option>
            </select>

            {/* Desktop Scope Pills */}
            <div className="hidden md:inline-flex h-8 rounded-sm border border-slate-300 bg-white overflow-hidden shrink-0 divide-x divide-slate-200">
              {[
                { key: 'all', label: 'All' },
                { key: 'hitter', label: 'Hitters' },
                { key: 'pitcher', label: 'Pitchers' },
                { key: 'prospects', label: 'Prospects' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => handleTierChange(opt.key)}
                  className={`px-2.5 py-0 text-xs font-semibold transition-colors ${
                    tierValue === opt.key
                      ? 'bg-navy-700 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Position Select (mobile) / Strip (desktop) */}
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

        {/* Collapsible Secondary Filter Panel */}
        {filtersOpen && (
          <div className="px-2.5 md:px-3 py-2.5 bg-slate-50/80 border-b md:border border-slate-200 md:rounded-sm md:mt-1 space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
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
                  <option value="prospect">Prospect</option>
                </select>
              </div>

              {/* Control Years + Quick Chips */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Ctrl</span>
                <div className="inline-flex h-7 rounded-sm border border-slate-300 bg-white overflow-hidden divide-x divide-slate-200">
                  {[
                    { key: 'rental', label: '1y' },
                    { key: '2_3', label: '2–3y' },
                    { key: '4plus', label: '4+y' },
                  ].map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      disabled={level === 'prospects'}
                      onClick={() =>
                        updateParams({
                          ctrl: control === c.key ? undefined : c.key,
                          minCtrl: undefined,
                          maxCtrl: undefined,
                          page: undefined,
                        })
                      }
                      className={`px-2 text-[11px] font-semibold disabled:opacity-40 transition-colors ${
                        control === c.key
                          ? 'bg-navy-700 text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={0}
                  max={15}
                  disabled={level === 'prospects'}
                  value={minCtrl ?? ''}
                  onChange={(e) =>
                    updateParams({ minCtrl: e.target.value.trim() || undefined, ctrl: undefined, page: undefined })
                  }
                  placeholder="Min"
                  aria-label="Minimum years of control"
                  className="h-7 w-[50px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums disabled:opacity-40"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="number"
                  min={0}
                  max={15}
                  disabled={level === 'prospects'}
                  value={maxCtrl ?? ''}
                  onChange={(e) =>
                    updateParams({ maxCtrl: e.target.value.trim() || undefined, ctrl: undefined, page: undefined })
                  }
                  placeholder="Max"
                  aria-label="Maximum years of control"
                  className="h-7 w-[50px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums disabled:opacity-40"
                />
              </div>

              {/* Age Range */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Age</span>
                <input
                  type="number"
                  min={16}
                  max={45}
                  value={minAge ?? ''}
                  onChange={(e) => updateParams({ minAge: e.target.value.trim() || undefined, page: undefined })}
                  placeholder="Min"
                  aria-label="Minimum age"
                  className="h-7 w-[52px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="number"
                  min={16}
                  max={45}
                  value={maxAge ?? ''}
                  onChange={(e) => updateParams({ maxAge: e.target.value.trim() || undefined, page: undefined })}
                  placeholder="Max"
                  aria-label="Maximum age"
                  className="h-7 w-[52px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                />
              </div>

              {/* Trade Value Range + Quick Chips */}
              <div className="flex items-center gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">TV ($M)</span>
                <div className="inline-flex h-7 rounded-sm border border-slate-300 bg-white overflow-hidden divide-x divide-slate-200">
                  <button
                    type="button"
                    onClick={() =>
                      updateParams({ surplus: surplus === 'positive' ? undefined : 'positive', page: undefined })
                    }
                    className={`px-2 text-[11px] font-semibold transition-colors ${
                      surplus === 'positive' ? 'bg-navy-700 text-white' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    &gt; $0
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateParams({ surplus: surplus === 'negative' ? undefined : 'negative', page: undefined })
                    }
                    className={`px-2 text-[11px] font-semibold transition-colors ${
                      surplus === 'negative' ? 'bg-navy-700 text-white' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    &lt; $0
                  </button>
                </div>
                <input
                  type="number"
                  step="5"
                  value={minTv ?? ''}
                  onChange={(e) => updateParams({ minTv: e.target.value.trim() || undefined, page: undefined })}
                  placeholder="Min"
                  aria-label="Minimum trade value in millions"
                  className="h-7 w-[58px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="number"
                  step="5"
                  value={maxTv ?? ''}
                  onChange={(e) => updateParams({ maxTv: e.target.value.trim() || undefined, page: undefined })}
                  placeholder="Max"
                  aria-label="Maximum trade value in millions"
                  className="h-7 w-[58px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                />
              </div>

              {/* Playing Time (Year-1) */}
              {level !== 'prospects' && (
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">'27 PT</span>
                  {playerType !== 'pitcher' && (
                    <input
                      type="number"
                      min={0}
                      value={minG ?? ''}
                      onChange={(e) => updateParams({ minG: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="Min G"
                      aria-label="Minimum 2027 games"
                      className="h-7 w-[62px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                  )}
                  {playerType !== 'hitter' && (
                    <input
                      type="number"
                      min={0}
                      value={minIp ?? ''}
                      onChange={(e) => updateParams({ minIp: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="Min IP"
                      aria-label="Minimum 2027 innings pitched"
                      className="h-7 w-[62px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                  )}
                </div>
              )}

              {/* Min WAR & Max Ctrl Sal */}
              {level !== 'prospects' && (
                <>
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">'27 WAR ≥</span>
                    <input
                      type="number"
                      step="0.5"
                      value={minWarY1 ?? ''}
                      onChange={(e) => updateParams({ minWar27: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="2.0"
                      aria-label="Minimum 2027 WAR"
                      className="h-7 w-[58px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Ctrl WAR ≥</span>
                    <input
                      type="number"
                      step="1"
                      value={minCtrlWar ?? ''}
                      onChange={(e) => updateParams({ minCtrlWar: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="10"
                      aria-label="Minimum control WAR"
                      className="h-7 w-[58px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Ctrl Sal ≤</span>
                    <input
                      type="number"
                      min={0}
                      step="5"
                      value={maxCtrlSalary ?? ''}
                      onChange={(e) => updateParams({ maxSal: e.target.value.trim() || undefined, page: undefined })}
                      placeholder="$M"
                      aria-label="Maximum remaining salary in millions"
                      className="h-7 w-[60px] px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs tabular-nums"
                    />
                  </div>
                </>
              )}

              {/* Min FV (when prospects in scope) */}
              {showProspectFilters && (
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Min FV</span>
                  <select
                    aria-label="Minimum FV grade"
                    value={minFv ?? ''}
                    onChange={(e) => updateParams({ minFv: e.target.value || undefined, page: undefined })}
                    className="h-7 px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs font-medium text-slate-800"
                  >
                    <option value="">Any</option>
                    {FV_OPTIONS.map((fv) => (
                      <option key={fv} value={fv}>
                        {fv}+
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Custom Rule Builder */}
            <div className="pt-2 border-t border-slate-200/80">
              <CustomFilterBuilder
                stats={TV_RULE_STATS}
                rules={activeRules}
                onChange={(nextRules) =>
                  updateParams({ rules: serializeRulesParam(nextRules), page: undefined })
                }
              />
            </div>
          </div>
        )}

        {/* Dismissible Active Filter Chips */}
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
