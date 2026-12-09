import { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PastTradeSummary, TradePlayerSummary, EvaluationConfidence } from '../../services/api';
import { usePastTrades } from '../../hooks/useApi';
import { CURRENT_YEAR } from '../../config';
import TeamLogo from '../../components/TeamLogo';

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const fmtWar = (n: number | null | undefined) => (n == null ? '—' : Number(n).toFixed(1));

const fmtDollars = (n: number | null | undefined, signed = false) => {
  if (n == null || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : signed && n > 0 ? '+' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return `${sign}$${Math.round(abs)}`;
};

const STAGE_META: Record<EvaluationConfidence, { label: string; cls: string }> = {
  definitive: { label: 'Final', cls: 'text-slate-600 border-slate-300 bg-white' },
  maturing: { label: 'Developing', cls: 'text-slate-600 border-slate-300 bg-white' },
  early: { label: 'Early', cls: 'text-slate-600 border-slate-300 bg-white' },
  projected: { label: 'Projected', cls: 'text-slate-600 border-slate-300 border-dashed bg-paper' },
};

const MLB_TEAMS = [
  'ARI', 'ATL', 'ATH', 'BAL', 'BOS', 'CHC', 'CHW', 'CIN', 'CLE', 'COL',
  'DET', 'HOU', 'KC', 'LAA', 'LAD', 'MIA', 'MIL', 'MIN', 'NYM', 'NYY',
  'PHI', 'PIT', 'SD', 'SEA', 'SF', 'STL', 'TB', 'TEX', 'TOR', 'WSH',
];

const YEARS = Array.from({ length: CURRENT_YEAR - 2013 }, (_, i) => CURRENT_YEAR - i);
const PAGE_SIZE = 25;

function sortPlayersForPreview(players: TradePlayerSummary[]): TradePlayerSummary[] {
  return [...players].sort((a, b) => {
    const aScore = Math.abs(a.surplus || 0) / 1e6 + Math.abs(a.war_with_team || 0) * 5 + (a.prospect_fv || 0) * 0.25;
    const bScore = Math.abs(b.surplus || 0) / 1e6 + Math.abs(b.war_with_team || 0) * 5 + (b.prospect_fv || 0) * 0.25;
    return bScore - aScore;
  });
}

function TradeCard({ trade }: { trade: PastTradeSummary }) {
  const isProjected = trade.evaluation_type === 'projected';
  const stage = STAGE_META[trade.evaluation_confidence || 'definitive'] || STAGE_META.definitive;
  const sides = trade.sides || [];

  const sortedSides = [...sides].sort((a, b) => {
    if (a.team === trade.winner) return -1;
    if (b.team === trade.winner) return 1;
    const aSurp = isProjected ? (a.projected_total_surplus ?? a.total_surplus) : a.total_surplus;
    const bSurp = isProjected ? (b.projected_total_surplus ?? b.total_surplus) : b.total_surplus;
    return (bSurp || 0) - (aSurp || 0);
  });

  const surplusGap = isProjected
    ? (trade.projected_surplus_diff ?? trade.surplus_diff ?? 0)
    : (trade.surplus_diff ?? 0);
  const absSurplusGap = Math.abs(surplusGap);
  const isClose = absSurplusGap < 2_500_000;

  return (
    <Link
      to={`/trades/${trade.trade_id}`}
      className="block bg-white border border-slate-200 hover:border-slate-300 transition-colors overflow-hidden group"
    >
      {/* Card Header */}
      <div className="px-4 py-2 bg-paper border-b border-hairline flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-ink tabular-nums">
            {fmtDate(trade.date)}
          </span>
          <span className={`text-[10px] font-mono uppercase tracking-wider px-1.5 py-px border ${stage.cls}`}>
            {stage.label}
          </span>
          {trade.n_teams > 2 && (
            <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-px border border-slate-300 text-slate-600 bg-white">
              {trade.n_teams}-Team
            </span>
          )}
          {trade.has_cash && (
            <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-px border border-slate-200 text-slate-500">
              Cash
            </span>
          )}
          {trade.has_ptbnl && (
            <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-px border border-slate-200 text-slate-500">
              PTBNL
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs tabular-nums">
          {!isClose && trade.winner ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="font-semibold text-ink">{trade.winner}</span>
              <span className="font-mono font-semibold text-gain">
                +{fmtDollars(absSurplusGap)}
              </span>
            </span>
          ) : (
            <span className="text-slate-500 font-medium">Even value</span>
          )}
          <span className="text-slate-300">|</span>
          <span className="text-slate-500 font-mono text-[11px]">
            {fmtWar(isProjected ? (trade.projected_total_war ?? trade.total_trade_war) : trade.total_trade_war)}{' '}
            {isProjected ? 'proj WAR' : 'WAR'}
          </span>
          <span className="text-slate-300 group-hover:text-ink transition-colors">&rarr;</span>
        </div>
      </div>

      {/* Sides Grid */}
      <div
        className={`grid grid-cols-1 divide-y md:divide-y-0 md:divide-x divide-gray-100 ${
          sortedSides.length >= 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
        }`}
      >
        {sortedSides.map((side) => {
          const sideWar = isProjected ? (side.projected_total_war ?? side.total_war) : side.total_war;
          const sideSurplus = isProjected ? (side.projected_total_surplus ?? side.total_surplus) : side.total_surplus;
          const isLeader = !isClose && side.team === trade.winner;
          const preview = sortPlayersForPreview(side.players_received || []);
          const shown = preview.slice(0, 4);
          const extraCount = preview.length - shown.length;

          return (
            <div key={side.team} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-2 mb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <TeamLogo team={side.team} size={18} />
                  <span className="text-xs font-bold text-slate-900 tracking-wide">
                    {side.team}
                  </span>
                  <span className="text-[11px] text-slate-400">acquired</span>
                  {isLeader && (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                      Edge
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-xs tabular-nums shrink-0">
                  <span
                    className={`font-semibold ${
                      sideSurplus > 500_000
                        ? 'text-emerald-700'
                        : sideSurplus < -500_000
                        ? 'text-rose-700'
                        : 'text-gray-600'
                    }`}
                  >
                    {fmtDollars(sideSurplus, true)}
                  </span>
                  <span className="text-gray-400 text-[11px]">
                    {fmtWar(sideWar)} WAR
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                {shown.map((p, idx) => {
                  const isPureProspect = !!p.prospect_fv && (p.war_with_team === 0 || p.war_with_team == null) && !p.has_projection;
                  const pWar = isProjected ? (p.projected_war ?? p.war_with_team) : p.war_with_team;
                  return (
                    <div
                      key={`${p.mlb_id ?? idx}-${p.name}`}
                      className="flex items-center justify-between gap-2 text-[13px]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-gray-800 font-medium truncate">{p.name}</span>
                        {p.prospect_fv && (
                          <span className="text-[10px] font-mono font-medium px-1 py-px border border-slate-300 text-slate-600 shrink-0">
                            FV {p.prospect_fv}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-gray-500 tabular-nums shrink-0">
                        {isPureProspect && p.prospect_value ? (
                          <span>{fmtDollars(p.prospect_value)}</span>
                        ) : p.has_data === false ? (
                          <span className="text-gray-400">—</span>
                        ) : (
                          <span>{fmtWar(pWar)} WAR</span>
                        )}
                      </span>
                    </div>
                  );
                })}
                {extraCount > 0 && (
                  <div className="text-[11px] text-gray-400 pt-0.5">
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

  // Default to All Trades sorted by Most Recent; Notable also defaults to Most Recent
  const viewMode: 'all' | 'notable' = searchParams.get('view') === 'notable' ? 'notable' : 'all';
  const defaultSort = 'date';
  const sortBy = searchParams.get('sort') || defaultSort;
  const sortDir: 'asc' | 'desc' = searchParams.get('dir') === 'asc' ? 'asc' : 'desc';
  const teamFilter = searchParams.get('team') || '';
  const yearRaw = searchParams.get('year');
  const yearFilter: number | '' = yearRaw && !isNaN(Number(yearRaw)) ? Number(yearRaw) : '';
  const confidenceFilter = searchParams.get('stage') || '';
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

  const hasFilters = Boolean(
    viewMode !== 'all' ||
      teamFilter ||
      yearFilter !== '' ||
      confidenceFilter ||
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
    confidence: confidenceFilter || undefined,
    search,
    ...(viewMode === 'notable' ? { featured: true } : {}),
  });

  const trades = res?.trades ?? [];
  const total = res?.total ?? 0;
  const totalPages = res?.total_pages ?? 1;
  const rankOffset = (page - 1) * PAGE_SIZE;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-3 mb-4 border-b-2 border-navy-700">
        <h1 className="text-[28px] font-bold text-ink tracking-tight font-display leading-none">
          Past Trades
        </h1>
        <div className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
          {loading ? 'Updating…' : `${total.toLocaleString()} trades`}
        </div>
      </div>

      {/* Filter Toolbar — flat architectural strip */}
      <div className="bg-paper border border-hairline px-3.5 py-2.5 mb-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex border border-slate-300 bg-white">
            <button
              onClick={() =>
                updateParams({ view: undefined, sort: undefined, dir: undefined, page: undefined })
              }
              className={`px-3 py-1 text-xs font-semibold transition-colors ${
                viewMode === 'all'
                  ? 'bg-navy-700 text-white'
                  : 'text-slate-600 hover:text-ink'
              }`}
            >
              All Trades
            </button>
            <button
              onClick={() =>
                updateParams({ view: 'notable', sort: undefined, dir: undefined, page: undefined })
              }
              className={`px-3 py-1 text-xs font-semibold border-l border-slate-300 transition-colors ${
                viewMode === 'notable'
                  ? 'bg-navy-700 text-white'
                  : 'text-slate-600 hover:text-ink'
              }`}
            >
              Notable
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

          <select
            value={confidenceFilter}
            onChange={(e) => updateParams({ stage: e.target.value || undefined, page: undefined })}
            className="px-2.5 py-1.5 rounded bg-white border border-gray-200 text-xs text-gray-700 focus:outline-none focus:border-gray-400"
          >
            <option value="">All Stages</option>
            <option value="definitive">Final</option>
            <option value="maturing">Developing</option>
            <option value="early">Early</option>
            <option value="projected">Projected</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) =>
              updateParams({
                sort: e.target.value === defaultSort ? undefined : e.target.value,
                page: undefined,
              })
            }
            className="px-2.5 py-1.5 rounded bg-white border border-gray-200 text-xs text-gray-700 focus:outline-none focus:border-gray-400"
          >
            <option value="surplus_diff">Sort: Surplus Gap</option>
            <option value="total_trade_war">Sort: Total WAR</option>
            <option value="date">Sort: Most Recent</option>
            <option value="max_prospect_fv">Sort: Top Prospect FV</option>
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

      {/* Trade Cards */}
      {trades.length === 0 && !loading ? (
        <div className="bg-white rounded-md border border-gray-200 p-12 text-center text-gray-500 text-sm">
          No trades match the current filters.
        </div>
      ) : (
        <div className="space-y-3">
          {trades.map((trade) => (
            <TradeCard key={trade.trade_id} trade={trade} />
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between px-4 py-3 mt-4 bg-white rounded-md border border-gray-200 text-xs text-gray-600 shadow-card">
          <div className="tabular-nums">
            Showing <span className="font-semibold text-gray-900">{rankOffset + 1}</span>–
            <span className="font-semibold text-gray-900">
              {Math.min(rankOffset + trades.length, total)}
            </span>{' '}
            of <span className="font-semibold text-gray-900">{total.toLocaleString()}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              disabled={page <= 1}
              onClick={() => updateParams({ page: page - 1 <= 1 ? undefined : String(page - 1) }, false)}
              className="px-2.5 py-1 rounded border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium transition-colors"
            >
              Previous
            </button>
            <span className="px-2 tabular-nums text-gray-500">
              Page {page} / {totalPages}
            </span>
            <button
              disabled={page >= totalPages}
              onClick={() => updateParams({ page: String(page + 1) }, false)}
              className="px-2.5 py-1 rounded border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium transition-colors"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
