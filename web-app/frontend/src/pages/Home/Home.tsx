import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  getTradeValueRankings,
  getPastTrades,
  getProspects,
  getFeaturedDailyTrade,
  type TradeValueRankings,
  type PastTradeSummary,
  type Prospect,
  type FeaturedDailyTrade,
} from '../../services/api';
import { PROSPECT_DEFAULT_YEAR } from '../../config';
import TeamLogo from '../../components/TeamLogo';
import { trackEvent } from '../../utils/analytics';

type HomeTab = 'top_surplus' | 'underwater' | 'high_variance' | 'prospects';

const fmtMillions = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtDate = (d: string) => {
  const date = new Date(d + 'T12:00:00');
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const SkeletonRows = ({ count = 8 }: { count?: number }) => (
  <div className="animate-pulse divide-y divide-slate-100">
    {Array.from({ length: count }).map((_, i) => (
      <div key={i} className="flex items-center gap-3 py-3">
        <div className="h-3.5 w-5 bg-slate-200 rounded-sm shrink-0" />
        <div className="h-5 w-5 bg-slate-200 rounded-sm shrink-0" />
        <div className="h-3.5 flex-1 bg-slate-200 rounded-sm" />
        <div className="h-3.5 w-16 bg-slate-200 rounded-sm shrink-0" />
      </div>
    ))}
  </div>
);

const HOME_TABS: Array<{
  id: HomeTab;
  label: string;
  fullLink: string;
  fullLabel: string;
}> = [
  { id: 'top_surplus', label: 'Top Surplus', fullLink: '/tradevalues', fullLabel: 'Full Rankings' },
  {
    id: 'underwater',
    label: 'Most Underwater',
    fullLink: '/tradevalues?level=mlb&dir=asc',
    fullLabel: 'Full Rankings',
  },
  {
    id: 'high_variance',
    label: 'High Variance',
    fullLink: '/tradevalues?level=mlb&sort=variance_spread',
    fullLabel: 'Full Rankings',
  },
  { id: 'prospects', label: 'Top Prospects', fullLink: '/prospects', fullLabel: 'All Prospects' },
];

const Home = () => {
  const [activeTab, setActiveTab] = useState<HomeTab>('top_surplus');
  const [tabRows, setTabRows] = useState<Record<HomeTab, TradeValueRankings[]>>({
    top_surplus: [],
    underwater: [],
    high_variance: [],
    prospects: [],
  });
  const [tabLoading, setTabLoading] = useState(false);
  const [topProspects, setTopProspects] = useState<Prospect[]>([]);
  const [recentTrades, setRecentTrades] = useState<PastTradeSummary[]>([]);
  const [featuredTrade, setFeaturedTrade] = useState<FeaturedDailyTrade | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    document.title = 'BaseballValues — MLB Trade Values & Projections';
  }, []);

  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      try {
        const [tvTop, hitPros, pitPros, tradeRes, dailyTrade] = await Promise.all([
          getTradeValueRankings({ level: 'all', pageSize: 10, sortBy: 'trade_value', sortDirection: 'desc' }),
          getProspects('hitter', undefined, undefined, PROSPECT_DEFAULT_YEAR, 1, 8, 'trade_value', 'desc'),
          getProspects('pitcher', undefined, undefined, PROSPECT_DEFAULT_YEAR, 1, 8, 'trade_value', 'desc'),
          getPastTrades({ page_size: 6, sort_by: 'date', sort_dir: 'desc', featured: true }),
          getFeaturedDailyTrade().catch(() => null),
        ]);
        if (!cancelled) {
          setTabRows((prev) => ({ ...prev, top_surplus: tvTop.players }));
          const mergedPros = [...hitPros.players, ...pitPros.players]
            .sort((a, b) => (b.trade_value ?? 0) - (a.trade_value ?? 0))
            .slice(0, 10);
          setTopProspects(mergedPros);
          setRecentTrades(tradeRes.trades);
          setFeaturedTrade(dailyTrade);
        }
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchData();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTabSwitch = async (nextTab: HomeTab) => {
    setActiveTab(nextTab);
    trackEvent('home_tab_switch', { tab: nextTab });
    if (tabRows[nextTab].length > 0) return;

    setTabLoading(true);
    try {
      let res;
      if (nextTab === 'underwater') {
        res = await getTradeValueRankings({
          level: 'mlb',
          pageSize: 10,
          sortBy: 'trade_value',
          sortDirection: 'asc',
        });
      } else if (nextTab === 'high_variance') {
        res = await getTradeValueRankings({
          level: 'mlb',
          pageSize: 10,
          sortBy: 'variance_spread',
          sortDirection: 'desc',
        });
      } else if (nextTab === 'prospects') {
        res = await getTradeValueRankings({
          level: 'prospects',
          pageSize: 10,
          sortBy: 'trade_value',
          sortDirection: 'desc',
        });
      } else {
        res = await getTradeValueRankings({
          level: 'all',
          pageSize: 10,
          sortBy: 'trade_value',
          sortDirection: 'desc',
        });
      }
      setTabRows((prev) => ({ ...prev, [nextTab]: res.players }));
    } catch {
      // keep existing state cleanly
    } finally {
      setTabLoading(false);
    }
  };

  const activePlayers = tabRows[activeTab];
  const activeTabMeta = HOME_TABS.find((t) => t.id === activeTab) || HOME_TABS[0];
  const maxBarVal = Math.max(
    1,
    ...activePlayers.map((p) =>
      activeTab === 'high_variance'
        ? Math.abs(p.variance_spread ?? 0)
        : Math.abs(p.trade_value ?? 0)
    )
  );

  return (
    <div className="bg-white">
      {/* Full-Width Editorial Header Band */}
      <div className="bg-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 flex flex-col md:flex-row md:items-end justify-between gap-5">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-slate-900 tracking-tight leading-tight">
              MLB Trade Values &amp; Projections
            </h1>
            <p className="text-sm text-slate-600 mt-1.5 max-w-2xl">
              Contract surplus rankings, 15-year player projections, prospect values, and a live MLB trade simulator.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              to="/tradesimulator"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[40px] rounded-sm bg-navy-700 hover:bg-navy-800 text-white text-[13px] font-semibold transition-colors"
            >
              Trade Simulator &rarr;
            </Link>
            <Link
              to="/teams"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[40px] rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[13px] font-semibold transition-colors"
            >
              Browse Teams
            </Link>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-9">
        {/* Featured Past Trade of the Day */}
        {featuredTrade && (
          <section className="border border-slate-200 rounded-sm bg-slate-50/70 overflow-hidden">
            <div className="px-4 sm:px-5 py-3 bg-[#0E1F3D] text-white flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={`inline-block px-2 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider rounded-[2px] ${
                    featuredTrade.match_type === 'on_this_day'
                      ? 'bg-[#D62839] text-white'
                      : 'bg-white/15 text-slate-100'
                  }`}
                >
                  {featuredTrade.match_type === 'on_this_day'
                    ? 'On This Day'
                    : 'Featured Past Trade'}
                </span>
                <span className="text-xs font-mono text-slate-300 tabular-nums">
                  {fmtDate(featuredTrade.date)}
                </span>
              </div>
              <span className="text-[11px] font-mono text-slate-300/80 select-none">
                baseballvalues.com &middot; @bbvalues
              </span>
            </div>

            <div className="p-4 sm:p-5">
              {/* Top Verdict Row */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div className="flex flex-wrap items-center gap-2.5">
                  {featuredTrade.sides.map((side, idx) => (
                    <div key={side.team} className="inline-flex items-center gap-1.5">
                      {idx > 0 && <span className="text-xs font-mono text-slate-400 mr-1">&harr;</span>}
                      <TeamLogo team={side.team} size={22} />
                      <span className="text-sm sm:text-base font-bold text-slate-900 font-display">
                        {side.team_name || side.team}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-4 sm:gap-6 shrink-0">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                      Winner
                    </div>
                    <div className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5 truncate">
                      {featuredTrade.winner || 'Even'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                      Surplus Edge
                    </div>
                    <div className="text-xs sm:text-sm font-mono font-semibold text-gain tabular-nums mt-0.5">
                      +{fmtMillions(Math.abs(featuredTrade.surplus_diff))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                      Trade WAR
                    </div>
                    <div className="text-xs sm:text-sm font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                      {featuredTrade.total_trade_war.toFixed(1)} WAR
                    </div>
                  </div>
                </div>
              </div>

              {/* Headline Players per Side */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3.5">
                {featuredTrade.sides.slice(0, 2).map((side) => (
                  <div key={side.team} className="bg-white border border-slate-200/80 rounded-sm px-3.5 py-2.5">
                    <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-slate-100">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <TeamLogo team={side.team} size={16} />
                        <span className="text-xs font-semibold text-slate-800 truncate">
                          {side.team} Received
                        </span>
                      </div>
                      <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums shrink-0">
                        {fmtMillions(side.total_surplus, true)}
                      </span>
                    </div>
                    <div className="space-y-1">
                      {side.headline_players.map((pl, idx) => (
                        <div key={`${pl.name}-${idx}`} className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-800 truncate">{pl.name}</span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                            {pl.war != null ? `${Number(pl.war).toFixed(1)} WAR` : '—'}
                            {pl.surplus != null ? ` · ${fmtMillions(pl.surplus, true)}` : ''}
                          </span>
                        </div>
                      ))}
                      {side.n_players > side.headline_players.length && (
                        <div className="text-[11px] text-slate-400">
                          +{side.n_players - side.headline_players.length} more{' '}
                          {side.n_players - side.headline_players.length === 1 ? 'player' : 'players'}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-3.5 flex justify-end">
                <Link
                  to={`/trades/${featuredTrade.trade_id}`}
                  onClick={() =>
                    trackEvent('featured_trade_click', {
                      trade_id: featuredTrade.trade_id,
                      match_type: featuredTrade.match_type,
                    })
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E1F3D] hover:text-[#D62839] transition-colors py-1"
                >
                  Full Trade Breakdown &rarr;
                </Link>
              </div>
            </div>
          </section>
        )}

        {/* Two-Column Leaderboards */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
          {/* Top Trade Values (7 cols) */}
          <section className="lg:col-span-7 min-w-0">
            <div className="flex items-baseline justify-between pb-2 border-b-2 border-navy-700 gap-2">
              <h2 className="text-base font-bold text-slate-900 font-display uppercase tracking-wide">
                Top Trade Values
              </h2>
              <Link
                to={activeTabMeta.fullLink}
                className="text-xs font-semibold text-accent-blue hover:underline shrink-0"
              >
                {activeTabMeta.fullLabel} &rarr;
              </Link>
            </div>

            {/* 4 Switchable Editorial Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 pt-2.5 pb-2">
              {HOME_TABS.map((t) => {
                const isActive = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleTabSwitch(t.id)}
                    className={`px-3 py-1.5 min-h-[36px] sm:min-h-[30px] rounded-sm text-xs font-semibold border transition-colors ${
                      isActive
                        ? 'bg-[#0E1F3D] text-white border-[#0E1F3D]'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] text-slate-500 pb-2">
              <span className="font-semibold text-slate-700">Surplus:</span> Projected on-field value minus remaining contract cost.
            </p>

            {loading || tabLoading ? (
              <SkeletonRows count={10} />
            ) : error ? (
              <div className="py-10 text-center text-slate-400 text-sm">
                Unable to load rankings right now.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr className="text-[11px] text-slate-500 uppercase tracking-wider border-b border-slate-200">
                      <th className="text-right pr-2.5 py-2.5 font-semibold w-7">#</th>
                      <th className="text-left px-2 py-2.5 font-semibold">Player</th>
                      <th className="text-left px-2 py-2.5 font-semibold w-12">Pos</th>
                      {activeTab === 'high_variance' ? (
                        <th className="text-right px-2 py-2.5 font-semibold hidden sm:table-cell whitespace-nowrap">
                          P10–P90
                        </th>
                      ) : (
                        <>
                          <th className="text-right px-2 py-2.5 font-semibold hidden sm:table-cell">
                            {activeTab === 'prospects' ? 'FV' : 'Ctrl'}
                          </th>
                          <th className="text-right px-2 py-2.5 font-semibold hidden sm:table-cell">
                            {activeTab === 'prospects' ? 'ETA' : 'WAR'}
                          </th>
                        </>
                      )}
                      <th className="text-right pl-2.5 py-2.5 font-semibold whitespace-nowrap">
                        {activeTab === 'high_variance' ? 'Spread / Surp' : 'Surplus'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activePlayers.map((p, i) => {
                      const metric =
                        activeTab === 'high_variance'
                          ? Math.abs(p.variance_spread ?? 0)
                          : Math.abs(p.trade_value ?? 0);
                      const pct = Math.max(4, Math.min(100, (metric / maxBarVal) * 100));
                      const isNeg = (p.trade_value ?? 0) < -40_000;
                      const playerHref = p.mlbam_id ? `/players/${p.mlbam_id}` : `/players/${p.fg_id}`;
                      return (
                        <tr
                          key={`${activeTab}-${p.mlbam_id ?? p.fg_id ?? i}`}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          <td className="pr-2.5 py-2.5 text-right font-mono text-xs text-slate-400 tabular-nums">
                            {i + 1}
                          </td>
                          <td className="px-2 py-2.5 max-w-[175px] sm:max-w-none">
                            <div className="flex items-center gap-2 min-w-0">
                              <TeamLogo team={p.team} size={20} className="shrink-0" />
                              <div className="flex items-baseline gap-1.5 min-w-0 overflow-hidden">
                                <Link
                                  to={playerHref}
                                  className="text-slate-900 hover:text-accent-blue font-semibold transition-colors truncate"
                                  title={p.name}
                                >
                                  {p.name}
                                </Link>
                                {p.team && p.team !== 'FA' ? (
                                  <Link
                                    to={`/teams/${p.team.toUpperCase()}`}
                                    className="text-slate-400 hover:text-accent-blue text-xs font-medium shrink-0"
                                  >
                                    {p.team}
                                  </Link>
                                ) : (
                                  <span className="text-slate-400 text-xs shrink-0">{p.team}</span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-slate-600 text-xs whitespace-nowrap">
                            {p.position}
                          </td>
                          {activeTab === 'high_variance' ? (
                            <td className="px-2 py-2.5 text-right font-mono text-xs text-slate-600 tabular-nums hidden sm:table-cell whitespace-nowrap">
                              {fmtMillions(p.trade_value_p10, true)} to {fmtMillions(p.trade_value_p90, true)}
                            </td>
                          ) : (
                            <>
                              <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums hidden sm:table-cell whitespace-nowrap">
                                {p.is_prospect
                                  ? p.fv
                                    ? `FV ${p.fv}`
                                    : 'MiLB'
                                  : p.years_control != null
                                  ? `${p.years_control}y`
                                  : '—'}
                              </td>
                              <td className="px-2 py-2.5 text-right font-medium text-slate-800 tabular-nums hidden sm:table-cell whitespace-nowrap">
                                {p.is_prospect
                                  ? p.eta ?? '—'
                                  : p.control_war != null
                                  ? p.control_war.toFixed(1)
                                  : '—'}
                              </td>
                            </>
                          )}
                          <td className="pl-2.5 py-2.5 text-right tabular-nums whitespace-nowrap">
                            {activeTab === 'high_variance' ? (
                              <div className="flex flex-col items-end leading-tight">
                                <span className="font-bold text-slate-900">
                                  {fmtMillions(p.variance_spread)}
                                </span>
                                <span className={`text-[11px] font-mono ${isNeg ? 'text-loss' : 'text-slate-500'}`}>
                                  {fmtMillions(p.trade_value, true)}
                                </span>
                              </div>
                            ) : (
                              <div className="flex items-center justify-end gap-2">
                                <div className="hidden sm:block w-12 h-1.5 bg-slate-100 rounded-[1px] overflow-hidden shrink-0">
                                  <div
                                    className={`h-full rounded-[1px] ${isNeg ? 'bg-loss/80' : 'bg-gain/80'}`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <span
                                  className={`font-bold whitespace-nowrap shrink-0 min-w-[4.5rem] text-right ${
                                    isNeg ? 'text-loss' : 'text-slate-900'
                                  }`}
                                >
                                  {fmtMillions(p.trade_value, true)}
                                </span>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Top Prospects (5 cols) */}
          <section className="lg:col-span-5 min-w-0">
            <div className="flex items-baseline justify-between pb-2.5 border-b-2 border-navy-700">
              <h2 className="text-base font-bold text-slate-900 font-display uppercase tracking-wide">
                Top Prospects
              </h2>
              <Link
                to="/prospects"
                className="text-xs font-semibold text-accent-blue hover:underline"
              >
                All Prospects &rarr;
              </Link>
            </div>

            {loading ? (
              <SkeletonRows count={10} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr className="text-[11px] text-slate-500 uppercase tracking-wider border-b border-slate-200">
                      <th className="text-right pr-2.5 py-2.5 font-semibold w-7">#</th>
                      <th className="text-left px-2 py-2.5 font-semibold">Prospect</th>
                      <th className="text-left px-2 py-2.5 font-semibold">Pos</th>
                      <th className="text-right px-2 py-2.5 font-semibold">FV</th>
                      <th className="text-right pl-2 py-2.5 font-semibold">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {topProspects.map((pr, idx) => {
                      const href = pr.mlbam_id
                        ? `/players/${pr.mlbam_id}`
                        : `/prospects/${pr.id}`;
                      return (
                        <tr
                          key={`${pr.id}-${idx}`}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          <td className="pr-2.5 py-2.5 text-right font-mono text-xs text-slate-400 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="px-2 py-2.5 max-w-[165px] sm:max-w-none">
                            <div className="flex items-center gap-2 min-w-0">
                              <TeamLogo team={pr.org} size={18} className="shrink-0" />
                              <div className="flex items-baseline gap-1.5 min-w-0 overflow-hidden">
                                <Link
                                  to={href}
                                  className="text-slate-900 hover:text-accent-blue font-semibold transition-colors truncate"
                                  title={pr.name}
                                >
                                  {pr.name}
                                </Link>
                                {pr.org ? (
                                  <Link
                                    to={`/teams/${pr.org.toUpperCase()}`}
                                    className="text-slate-400 hover:text-accent-blue text-xs font-medium shrink-0"
                                  >
                                    {pr.org}
                                  </Link>
                                ) : null}
                              </div>
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-slate-600 text-xs whitespace-nowrap">{pr.position}</td>
                          <td className="px-2 py-2.5 text-right font-mono font-semibold text-slate-700 tabular-nums">
                            {pr.fv}
                          </td>
                          <td className="pl-2 py-2.5 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {fmtMillions(pr.trade_value)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Notable Trades */}
        <section>
          <div className="flex items-baseline justify-between pb-2.5 border-b-2 border-slate-900">
            <h2 className="text-base font-bold text-slate-900 font-display uppercase tracking-wide">
              Notable Trades
            </h2>
            <Link
              to="/trades"
              className="text-xs font-semibold text-accent-blue hover:underline"
            >
              Trade Archive &rarr;
            </Link>
          </div>

          {loading ? (
            <SkeletonRows count={5} />
          ) : recentTrades.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-sm">No trades available</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentTrades.map((t) => (
                <Link
                  key={t.trade_id}
                  to={`/trades/${t.trade_id}`}
                  className="flex items-center gap-3 sm:gap-4 py-3 hover:bg-slate-50/80 transition-colors group"
                >
                  <div className="text-xs text-slate-400 w-20 sm:w-24 shrink-0 tabular-nums">
                    {fmtDate(t.date)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium text-slate-900 group-hover:text-accent-blue truncate transition-colors">
                      {t.description}
                    </div>
                  </div>
                  {t.winner && (
                    <div className="flex items-center gap-1.5 text-xs shrink-0">
                      <TeamLogo team={t.winner} size={16} />
                      <span className="text-slate-900 font-semibold">{t.winner}</span>
                      {t.loser && (
                        <>
                          <span className="text-slate-300">/</span>
                          <span className="text-slate-400">{t.loser}</span>
                        </>
                      )}
                    </div>
                  )}
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default Home;
