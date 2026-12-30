import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { exportPastTradesCsv, PastTradeSummary, TradePlayerSummary } from '../../services/api';
import { usePastTrades } from '../../hooks/useApi';
import { CURRENT_YEAR } from '../../config';

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const fmtDollars = (n: number | null | undefined, signed = false) => {
  if (n == null || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : signed && n > 0 ? '+' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return '$0';
};

const MLB_TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH',
];

const YEARS = Array.from({ length: CURRENT_YEAR - 2013 }, (_, i) => CURRENT_YEAR - i);
const PAGE_SIZE = 25;

function getPlayerValue(p: TradePlayerSummary, isProjTrade: boolean): number | null {
  const anyP = p as any;
  const isPureProspect = Boolean(p.prospect_fv) && (p.seasons_with_team ?? 0) === 0 && (p.war_with_team ?? 0) === 0;
  if (isPureProspect) return anyP.prospect_value ?? p.surplus ?? null;
  if (isProjTrade) return anyP.projected_surplus ?? p.surplus ?? anyP.cumulative_value ?? null;
  return p.surplus ?? anyP.cumulative_value ?? anyP.prospect_value ?? null;
}

function getPlayerMetricTag(p: TradePlayerSummary, isProjTrade: boolean): string {
  const anyP = p as any;
  const seasons = p.seasons_with_team ?? 0;
  const realWar = p.war_with_team ?? 0;
  const projWar = anyP.projected_war as number | null | undefined;
  const fv = p.trade_prospect_fv ?? p.prospect_fv;

  // Never emit bare "0.0 WAR" for unplayed / brand-new trade players
  if (seasons === 0 && Math.abs(realWar) < 0.05) {
    if (projWar != null && Math.abs(projWar) >= 0.05) {
      return `${projWar > 0 ? '+' : ''}${Number(projWar).toFixed(1)} proj`;
    }
    if (fv) return `FV ${fv}`;
    return '';
  }
  if (isProjTrade && projWar != null && Math.abs(projWar) >= 0.05) {
    return `${Number(projWar).toFixed(1)} proj`;
  }
  return `${Number(realWar).toFixed(1)} WAR`;
}

function sortPlayersForPreview(players: TradePlayerSummary[], isProjTrade: boolean): TradePlayerSummary[] {
  return [...players].sort((a, b) => {
    const av = Math.abs(getPlayerValue(a, isProjTrade) ?? 0) / 1e6;
    const bv = Math.abs(getPlayerValue(b, isProjTrade) ?? 0) / 1e6;
    const aFv = a.trade_prospect_fv ?? a.prospect_fv ?? 0;
    const bFv = b.trade_prospect_fv ?? b.prospect_fv ?? 0;
    return (bv + Math.abs(b.war_with_team || 0) * 5 + bFv * 0.2) - (av + Math.abs(a.war_with_team || 0) * 5 + aFv * 0.2);
  });
}

function TradeRow({ trade }: { trade: PastTradeSummary }) {
  const isProj = false;
  const sides = trade.sides || [];
  const sortedSides = [...sides].sort((a, b) => {
    return (b.total_surplus || 0) - (a.total_surplus || 0);
  });

  const effDiff = trade.surplus_diff;

  return (
    <Link
      to={`/trades/${trade.trade_id}`}
      className="block py-2.5 px-2.5 md:px-0 hover:bg-slate-50/70 transition-colors group"
    >
      {/* Compact Trade Header Line */}
      <div className="flex items-baseline justify-between gap-2 pb-1">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          <span className="text-[11px] font-mono font-semibold text-slate-500 tabular-nums">
            {fmtDate(trade.date)}
          </span>
          {trade.n_teams > 2 && (
            <span className="text-[10px] font-mono text-slate-500">
              &middot; {trade.n_teams}-Team
            </span>
          )}
          {trade.has_cash && (
            <span className="text-[10px] font-mono text-slate-400">&middot; Cash</span>
          )}
          {trade.has_ptbnl && (
            <span className="text-[10px] font-mono text-slate-400">&middot; PTBNL</span>
          )}
        </div>

        <div className="flex items-center gap-1 text-[11px] font-mono tabular-nums shrink-0">
          {Math.abs(effDiff || 0) >= 500_000 && trade.winner ? (
            <span className="font-semibold text-navy-700">
              {trade.winner} +{fmtDollars(Math.abs(effDiff))}
            </span>
          ) : (
            <span className="text-slate-400">Even</span>
          )}
          <span className="text-slate-400 group-hover:text-navy-700">&rarr;</span>
        </div>
      </div>

      {/* Flat Side-by-Side / Stacked Team Columns */}
      <div
        className={`grid grid-cols-1 md:divide-x divide-slate-200/80 gap-y-1.5 md:gap-y-0 ${
          sortedSides.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
        }`}
      >
        {sortedSides.map((side, sIdx) => {
          const sideSurplus = isProj
            ? (side.projected_total_surplus ?? side.total_surplus)
            : side.total_surplus;
          const sideRealWar = side.total_war ?? 0;
          const hasAnyRealized = (side.players_received || []).some(
            (p) => (p.seasons_with_team ?? 0) > 0 || Math.abs(p.war_with_team ?? 0) >= 0.05
          );
          const preview = sortPlayersForPreview(side.players_received || [], isProj);
          const shown = preview.slice(0, 4);
          const extraCount = preview.length - shown.length;
          const showSideHeaderTotals = preview.length >= 2;

          return (
            <div
              key={side.team}
              className={sIdx > 0 ? 'md:pl-4 pt-1 md:pt-0 border-t border-slate-100 md:border-t-0' : 'md:pr-4'}
            >
              {/* Team Header Row — omit totals on 1-player sides (single player row already shows them) */}
              <div className="flex items-baseline justify-between gap-2 mb-0.5">
                <span className="text-[11.5px] font-bold text-slate-900 tracking-wide">
                  {side.team}
                </span>
                {showSideHeaderTotals && (
                  <div className="flex items-baseline gap-1.5 text-[11.5px] font-mono tabular-nums shrink-0">
                    <span
                      className={`font-bold ${
                        (sideSurplus ?? 0) > 40_000
                          ? 'text-gain'
                          : (sideSurplus ?? 0) < -40_000
                          ? 'text-loss'
                          : 'text-slate-600'
                      }`}
                    >
                      {fmtDollars(sideSurplus, true)}
                    </span>
                    {hasAnyRealized && (
                      <span className="text-[10.5px] text-slate-500">
                        {Number(sideRealWar).toFixed(1)} WAR
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Per-Player Rows with Individual Dollar Values */}
              <div className="space-y-0.5">
                {shown.map((p, idx) => {
                  const pVal = getPlayerValue(p, isProj);
                  const tag = getPlayerMetricTag(p, isProj);
                  const valCls =
                    pVal != null && pVal > 40_000
                      ? 'text-slate-800'
                      : pVal != null && pVal < -40_000
                      ? 'text-loss'
                      : 'text-slate-500';
                  return (
                    <div
                      key={`${p.mlb_id ?? idx}-${p.name}`}
                      className="flex items-baseline justify-between gap-2 text-[12px] leading-snug"
                    >
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <span className="text-slate-800 font-medium truncate">{p.name}</span>
                        {tag && (
                          <span className="text-[10.5px] font-mono text-slate-400 whitespace-nowrap shrink-0">
                            {tag}
                          </span>
                        )}
                      </div>
                      <span className={`font-mono text-[11.5px] tabular-nums whitespace-nowrap shrink-0 ${valCls}`}>
                        {pVal != null ? fmtDollars(pVal, true) : '—'}
                      </span>
                    </div>
                  );
                })}
                {extraCount > 0 && (
                  <div className="text-[10.5px] text-slate-400">
                    +{extraCount} more {extraCount === 1 ? 'player' : 'players'}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Link>
  );
}

export default function PastTrades() {
  const [searchParams, setSearchParams] = useSearchParams();

  const defaultSort = 'date';
  const sortBy = searchParams.get('sort') || defaultSort;
  const sortDir: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const teamFilter = searchParams.get('team') || '';
  const yearRaw = searchParams.get('year');
  const yearFilter: number | '' = yearRaw && !isNaN(Number(yearRaw)) ? Number(yearRaw) : '';
  const notableOnly = searchParams.get('notable') !== '0';
  const search = searchParams.get('q') || '';
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const [searchInput, setSearchInput] = useState(search);
  const [exporting, setExporting] = useState(false);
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
    }, 240);
  };

  const hasFilters = Boolean(
    teamFilter ||
      yearFilter !== '' ||
      !notableOnly ||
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
    featured: notableOnly ? true : undefined,
  });

  const trades = res?.trades ?? [];
  const total = res?.total ?? 0;
  const totalPages = res?.total_pages ?? 1;

  return (
    <div className="bg-white">
      <div className="max-w-7xl mx-auto px-0 md:px-6 md:pt-4">
        {/* Desktop Title (hidden on mobile where Row 2 nav underlines Trades) */}
        <h1 className="hidden md:block text-[22px] font-extrabold text-slate-900 tracking-tight font-display leading-none mb-2">
          Past Trades
        </h1>

        {/* Utility Bar: 2 compact rows on mobile, single 1-row toolbar on desktop */}
        <div className="px-2.5 md:px-0 py-1.5 md:py-2 bg-slate-50 md:bg-white border-b border-slate-200 md:border-b-0 space-y-1.5 md:space-y-0 md:flex md:items-center md:gap-2">
          {/* Mobile Row 1 / Desktop Left Controls */}
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none md:overflow-visible">
            <select
              aria-label="Filter by team"
              value={teamFilter}
              onChange={(e) => updateParams({ team: e.target.value || undefined, page: undefined })}
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-medium text-slate-800 focus:outline-none focus:border-navy-600 shrink-0"
            >
              <option value="">Team</option>
              {MLB_TEAMS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by year"
              value={yearFilter}
              onChange={(e) => updateParams({ year: e.target.value || undefined, page: undefined })}
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-medium text-slate-800 focus:outline-none focus:border-navy-600 tabular-nums shrink-0"
            >
              <option value="">Year</option>
              {YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <select
              aria-label="Sort trades"
              value={sortBy}
              onChange={(e) =>
                updateParams({
                  sort: e.target.value === defaultSort ? undefined : e.target.value,
                  page: undefined,
                })
              }
              className="h-8 py-0 bg-white border border-slate-300 rounded-sm px-1.5 text-[16px] md:text-xs font-medium text-slate-800 focus:outline-none focus:border-navy-600 shrink-0"
            >
              <option value="date">Recent</option>
              <option value="surplus_diff">Surplus Gap</option>
              <option value="total_trade_war">Total WAR</option>
              <option value="max_prospect_fv">Top FV</option>
            </select>

            <label className="inline-flex items-center gap-1 text-[11.5px] md:text-xs text-slate-700 font-medium whitespace-nowrap cursor-pointer select-none shrink-0 ml-0.5">
              <input
                type="checkbox"
                checked={notableOnly}
                onChange={() => updateParams({ notable: notableOnly ? '0' : undefined, page: undefined })}
                className="h-3.5 w-3.5 rounded-sm border-slate-300 text-navy-700 focus:ring-navy-600"
              />
              Notable
            </label>
          </div>

          {/* Mobile Row 2 / Desktop Right Controls */}
          <div className="flex items-center gap-2 md:flex-1 md:min-w-0">
            <input
              type="text"
              placeholder="Search player or team..."
              aria-label="Search player or team"
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
              className="h-8 py-0 flex-1 min-w-0 max-w-[240px] px-2 border border-slate-300 rounded-sm bg-white text-[16px] md:text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600"
            />

            <button
              type="button"
              disabled={exporting || total === 0}
              onClick={async () => {
                if (exporting) return;
                setExporting(true);
                try {
                  await exportPastTradesCsv({
                    sortBy,
                    sortDir,
                    team: teamFilter || undefined,
                    year: yearFilter,
                    search: search || undefined,
                    featured: notableOnly ? true : undefined,
                  });
                } catch (err) {
                  console.error('Failed to export past trades CSV:', err);
                } finally {
                  setExporting(false);
                }
              }}
              className="h-8 px-2.5 rounded-sm border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 shrink-0 transition-colors"
            >
              {exporting ? 'Exporting…' : 'Export CSV'}
            </button>

            <span className="text-[11px] md:text-xs text-slate-500 tabular-nums whitespace-nowrap ml-auto">
              {loading ? '…' : `${total.toLocaleString()} trades`}
            </span>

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

        {/* Flat Hairline-Separated Reference Feed */}
        <div className="md:mt-2 pb-6">
          {trades.length === 0 && !loading ? (
            <div className="px-3 py-8 text-center text-slate-500 text-xs border-t-2 border-navy-700 border-b border-slate-200">
              No trades match the current filters.
            </div>
          ) : (
            <div className="border-t-2 border-navy-700 divide-y divide-slate-200 border-b border-slate-200">
              {trades.map((trade) => (
                <TradeRow key={trade.trade_id} trade={trade} />
              ))}
            </div>
          )}

          {/* Compact Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between px-3 md:px-0 py-2.5 text-xs text-slate-600">
              <span className="tabular-nums">
                Page <strong className="text-slate-900">{page}</strong> of {totalPages}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => {
                    updateParams({ page: page - 1 <= 1 ? undefined : String(page - 1) }, false);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="px-2.5 py-1 border border-slate-300 rounded-sm bg-white text-slate-700 font-medium disabled:opacity-40 hover:bg-slate-50"
                >
                  Prev
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => {
                    updateParams({ page: String(page + 1) }, false);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="px-2.5 py-1 border border-slate-300 rounded-sm bg-white text-slate-700 font-medium disabled:opacity-40 hover:bg-slate-50"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
