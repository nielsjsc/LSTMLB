import { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useProspects } from '../../hooks/useApi';
import { exportProspectsCsv, Prospect } from '../../services/api';
import ReferenceTable, { GlossaryItem, ReferenceColumn } from '../../components/ReferenceTable';
import TableSkeleton from '../../components/TableSkeleton';
import { PROSPECT_YEARS, PROSPECT_DEFAULT_YEAR } from '../../config';

const TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH',
];

const PAGE_SIZE = 50;

const fmtMillions = (v: number | null | undefined, signed = false) => {
  if (v === null || v === undefined || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtGrade = (g: string | number | null | undefined) => {
  if (g === null || g === undefined || g === '' || g === '—') return '—';
  return String(g);
};

const PROSPECT_GLOSSARY: GlossaryItem[] = [
  { term: 'FV', definition: 'Future Value scouting grade (20–80 scale).' },
  { term: 'TV', definition: 'Expected surplus trade value (present value, risk-adjusted).' },
  { term: 'LVL', definition: 'Highest minor-league level reached.' },
  { term: 'ETA', definition: 'Projected MLB arrival year.' },
  { term: 'Org Rk', definition: 'Prospect rank within parent organization.' },
  { term: 'P10 / P90', definition: '10th and 90th percentile valuation outcomes.' },
];

const ProspectsPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const rawYear = Number(searchParams.get('year'));
  const year = PROSPECT_YEARS.includes(rawYear) ? rawYear : PROSPECT_DEFAULT_YEAR;
  const rawType = searchParams.get('type');
  const playerType: 'all' | 'hitter' | 'pitcher' =
    rawType === 'hitter' || rawType === 'pitcher' ? rawType : 'all';
  const team = searchParams.get('team') || undefined;
  const includeGraduated = searchParams.get('grad') === '1';
  const q = searchParams.get('q') || '';
  const sortBy = searchParams.get('sort') || 'top_100';
  const sortDirection: 'asc' | 'desc' =
    searchParams.get('dir') === 'desc'
      ? 'desc'
      : searchParams.get('dir') === 'asc'
      ? 'asc'
      : sortBy === 'top_100'
      ? 'asc'
      : 'desc';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const [searchInput, setSearchInput] = useState(q);
  const [exporting, setExporting] = useState(false);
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
    }, 220);
  };

  const handleSort = (key: string) => {
    const ascByDefault =
      key === 'name' || key === 'org' || key === 'position' || key === 'top_100' || key === 'org_rank' || key === 'eta';
    const nextDir: 'asc' | 'desc' =
      sortBy === key ? (sortDirection === 'desc' ? 'asc' : 'desc') : ascByDefault ? 'asc' : 'desc';
    updateParams({
      sort: key === 'top_100' ? undefined : key,
      dir: nextDir === 'asc' && key === 'top_100' ? undefined : nextDir,
      page: undefined,
    });
  };

  const hasFilters = Boolean(
    year !== PROSPECT_DEFAULT_YEAR ||
      playerType !== 'all' ||
      team ||
      includeGraduated ||
      q ||
      sortBy !== 'top_100' ||
      sortDirection !== 'asc'
  );

  const handleReset = () => {
    setSearchInput('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const { data, isFetching: loading, error } = useProspects({
    playerType,
    team,
    search: q || undefined,
    year,
    page,
    pageSize: PAGE_SIZE,
    sortBy,
    sortDirection,
    view: 'grades',
    includeGraduated,
  });

  const columns: ReferenceColumn<Prospect>[] = useMemo(() => {
    const baseCols: ReferenceColumn<Prospect>[] = [
      {
        key: 'fv',
        label: 'FV',
        sortKey: 'fv',
        headerTitle: 'Future Value Grade',
        render: (p) => (
          <span className="font-mono font-bold text-slate-900">{p.fv || '—'}</span>
        ),
      },
      {
        key: 'trade_value',
        label: 'TV',
        sortKey: 'trade_value',
        headerTitle: 'Expected Trade Value',
        render: (p) => {
          const tv = p.trade_value;
          const cls =
            tv != null && tv > 40_000
              ? 'text-gain'
              : tv != null && tv < -40_000
              ? 'text-loss'
              : 'text-slate-600';
          return <span className={`font-mono font-bold ${cls}`}>{fmtMillions(tv, true)}</span>;
        },
      },
      {
        key: 'level',
        label: 'LVL',
        sortKey: 'level',
        align: 'center',
        headerTitle: 'Highest Minor-League Level',
        render: (p) => <span className="font-mono text-slate-700">{p.level || '—'}</span>,
      },
      {
        key: 'eta',
        label: 'ETA',
        sortKey: 'eta',
        headerTitle: 'Projected MLB ETA',
        render: (p) => <span className="font-mono text-slate-600">{p.eta ?? '—'}</span>,
      },
      {
        key: 'org_rank',
        label: 'Org Rk',
        sortKey: 'org_rank',
        headerTitle: 'Organization Rank',
        render: (p) => (
          <span className="font-mono text-slate-600">
            {p.org_rank != null ? `#${p.org_rank}` : '—'}
          </span>
        ),
      },
    ];

    const toolCols: ReferenceColumn<Prospect>[] =
      playerType === 'pitcher'
        ? [
            {
              key: 'fastball',
              label: 'FB',
              sortKey: 'fastball',
              render: (p) => <span className="font-mono text-slate-700">{fmtGrade((p as any).fastball)}</span>,
            },
            {
              key: 'slider',
              label: 'SL',
              sortKey: 'slider',
              render: (p) => <span className="font-mono text-slate-700">{fmtGrade((p as any).slider)}</span>,
            },
            {
              key: 'curve',
              label: 'CB',
              sortKey: 'curve',
              render: (p) => <span className="font-mono text-slate-700">{fmtGrade((p as any).curve)}</span>,
            },
            {
              key: 'change',
              label: 'CH',
              sortKey: 'change',
              render: (p) => (
                <span className="font-mono text-slate-700">
                  {fmtGrade((p as any).change ?? (p as any).changeup)}
                </span>
              ),
            },
            {
              key: 'command',
              label: 'CMD',
              sortKey: 'command',
              render: (p) => <span className="font-mono text-slate-700">{fmtGrade((p as any).command)}</span>,
            },
          ]
        : [
            {
              key: 'hit',
              label: 'Hit',
              sortKey: 'hit',
              render: (p) => <span className="font-mono text-slate-700">{fmtGrade((p as any).hit)}</span>,
            },
            {
              key: 'game',
              label: 'Game',
              sortKey: 'game',
              render: (p) => <span className="font-mono text-slate-700">{fmtGrade((p as any).game)}</span>,
            },
            {
              key: 'raw',
              label: 'Raw',
              sortKey: 'raw',
              render: (p) => <span className="font-mono text-slate-700">{fmtGrade((p as any).raw)}</span>,
            },
            {
              key: 'speed',
              label: 'Spd',
              sortKey: 'speed',
              render: (p) => <span className="font-mono text-slate-700">{fmtGrade((p as any).speed)}</span>,
            },
          ];

    const distCols: ReferenceColumn<Prospect>[] = [
      {
        key: 'trade_value_p10',
        label: 'P10',
        sortKey: 'trade_value_p10',
        render: (p) => (
          <span className="font-mono text-slate-500">{fmtMillions(p.trade_value_p10, true)}</span>
        ),
      },
      {
        key: 'trade_value_p90',
        label: 'P90',
        sortKey: 'trade_value_p90',
        render: (p) => (
          <span className="font-mono text-slate-600">{fmtMillions(p.trade_value_p90, true)}</span>
        ),
      },
    ];

    const desktopMetaCols: ReferenceColumn<Prospect>[] = [
      {
        key: 'org',
        label: 'Org',
        sortKey: 'org',
        align: 'center',
        desktopOnly: true,
        render: (p) => (
          <span className="font-mono font-semibold text-slate-700">
            {(p.org || '—').toUpperCase()}
          </span>
        ),
      },
      {
        key: 'position',
        label: 'Pos',
        sortKey: 'position',
        align: 'center',
        desktopOnly: true,
        render: (p) => <span className="text-slate-600">{p.position || '—'}</span>,
      },
      {
        key: 'age',
        label: 'Age',
        sortKey: 'age',
        desktopOnly: true,
        render: (p) => (
          <span className="font-mono text-slate-600">
            {p.age != null ? Math.floor(p.age) : '—'}
          </span>
        ),
      },
    ];

    return [...desktopMetaCols, ...baseCols, ...toolCols, ...distCols];
  }, [playerType]);

  return (
    <div className="bg-white">
      <div className="max-w-7xl mx-auto px-0 md:px-6 md:pt-4">
        {/* Desktop Title (hidden on mobile where Row 2 nav highlights Prospects) */}
        <h1 className="hidden md:block text-[22px] font-extrabold text-slate-900 tracking-tight font-display leading-none mb-2">
          {year} MLB Prospects
        </h1>

        {/* Utility Bar: 2 compact rows on mobile, single 1-row toolbar on desktop */}
        <div className="px-2.5 md:px-0 py-1.5 md:py-2 bg-slate-50 md:bg-white border-b border-slate-200 md:border-b-0 space-y-1.5 md:space-y-0 md:flex md:items-center md:gap-2">
          {/* Mobile Line 1 / Desktop Left Controls */}
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none md:overflow-visible">
            <div className="inline-flex h-8 rounded-sm border border-slate-300 bg-white overflow-hidden shrink-0">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'hitter', label: 'Hit' },
                  { id: 'pitcher', label: 'Pit' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    updateParams({
                      type: t.id === 'all' ? undefined : t.id,
                      page: undefined,
                    })
                  }
                  className={`px-2 py-0 text-[12px] font-semibold transition-colors ${
                    playerType === t.id
                      ? 'bg-navy-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Prospect list year"
              value={year}
              onChange={(e) => {
                const nextYr = Number(e.target.value);
                updateParams({
                  year: nextYr === PROSPECT_DEFAULT_YEAR ? undefined : String(nextYr),
                  grad: nextYr === PROSPECT_DEFAULT_YEAR ? (includeGraduated ? '1' : undefined) : undefined,
                  page: undefined,
                });
              }}
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-semibold text-slate-800 focus:outline-none focus:border-navy-600 tabular-nums shrink-0"
            >
              {PROSPECT_YEARS.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>

            <select
              aria-label="Organization"
              value={team || ''}
              onChange={(e) => updateParams({ team: e.target.value || undefined, page: undefined })}
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-medium text-slate-800 focus:outline-none focus:border-navy-600 shrink-0"
            >
              <option value="">Team</option>
              {TEAMS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            {year === PROSPECT_DEFAULT_YEAR && (
              <label className="inline-flex items-center gap-1 text-[11.5px] text-slate-700 font-medium whitespace-nowrap cursor-pointer select-none shrink-0 ml-0.5">
                <input
                  type="checkbox"
                  checked={includeGraduated}
                  onChange={(e) =>
                    updateParams({ grad: e.target.checked ? '1' : undefined, page: undefined })
                  }
                  className="h-3.5 w-3.5 rounded-sm border-slate-300 text-navy-700 focus:ring-navy-600"
                />
                Graduated
              </label>
            )}
          </div>

          {/* Mobile Line 2 / Desktop Right Controls */}
          <div className="flex items-center gap-2 md:flex-1 md:min-w-0">
            <input
              type="text"
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Filter prospect..."
              aria-label="Filter prospects by name"
              className="h-8 py-0 flex-1 min-w-0 max-w-[220px] px-2 border border-slate-300 rounded-sm bg-white text-[16px] md:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600"
            />

            <button
              type="button"
              disabled={exporting || !data || data.count === 0}
              onClick={async () => {
                if (exporting) return;
                setExporting(true);
                try {
                  await exportProspectsCsv({
                    playerType,
                    team,
                    year,
                    sortBy,
                    sortDirection,
                    search: q || undefined,
                    includeGraduated,
                  });
                } catch (err) {
                  console.error('Failed to export prospects CSV:', err);
                } finally {
                  setExporting(false);
                }
              }}
              className="h-8 px-2.5 rounded-sm border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 shrink-0 transition-colors"
            >
              {exporting ? 'Exporting…' : 'Export CSV'}
            </button>

            {data && (
              <span className="text-[11px] md:text-xs text-slate-500 tabular-nums whitespace-nowrap ml-auto">
                {loading ? '…' : `${data.count.toLocaleString()} prospects`}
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
              Failed to load prospects. Please refresh.
            </div>
          ) : !data ? (
            <div className="px-3 py-4">
              <TableSkeleton rows={14} cols={6} />
            </div>
          ) : (
            <div>
              <ReferenceTable
                rows={data.players}
                rowKey={(p, idx) => `${p.id}-${idx}`}
                frozenHeader="Rk · Prospect"
                frozenSortKey="top_100"
                renderFrozenCell={(p, idx) => {
                  const defaultSeq = (data.page - 1) * PAGE_SIZE + idx + 1;
                  const rank =
                    sortBy === 'top_100' && p.top_100 != null ? p.top_100 : defaultSeq;
                  const org = (p.org || '').toUpperCase();
                  const pos = p.position || '';
                  const age = p.age != null ? `${Math.round(p.age)}` : '';
                  const to = p.mlbam_id ? `/players/${p.mlbam_id}` : `/prospects/${p.id}`;
                  return {
                    rank,
                    name: p.name,
                    to,
                    meta: [org, pos, age].filter(Boolean).join(' · '),
                  };
                }}
                columns={columns}
                sortBy={sortBy}
                sortDirection={sortDirection}
                onSort={handleSort}
                loading={loading}
                glossaryLead={`${year} Prospect Board · Sorted by ${sortBy === 'top_100' ? 'Top 100' : sortBy}`}
                glossaryItems={PROSPECT_GLOSSARY}
                emptyMessage="No prospects match the current filters."
              />

              {data.pages > 1 && (
                <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200 bg-white text-xs text-slate-600">
                  <span className="tabular-nums">
                    Page <strong className="text-slate-900">{data.page}</strong> of {data.pages}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const prev = Math.max(1, data.page - 1);
                        updateParams({ page: prev === 1 ? undefined : String(prev) }, false);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      disabled={data.page <= 1}
                      className="px-2.5 py-1 border border-slate-300 rounded-sm bg-white text-slate-700 font-medium disabled:opacity-40 hover:bg-slate-50"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = Math.min(data.pages, data.page + 1);
                        updateParams({ page: String(next) }, false);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      disabled={data.page >= data.pages}
                      className="px-2.5 py-1 border border-slate-300 rounded-sm bg-white text-slate-700 font-medium disabled:opacity-40 hover:bg-slate-50"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ProspectsPage;
