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
import MobilePlayerRow from '../../components/MobilePlayerRow';
import { trackEvent } from '../../utils/analytics';

type HomeTab = 'top_surplus' | 'underwater' | 'high_variance';

const fmtMillions = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtWholeMillions = (v: number | null | undefined) => {
  if (v == null || isNaN(v)) return '—';
  const m = Math.round(v / 1_000_000);
  if (m < 0) return `-$${Math.abs(m)}M`;
  return `$${m}M`;
};

const fmtDate = (d: string) => {
  const date = new Date(d + 'T12:00:00');
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const SkeletonRows = ({ count = 8 }: { count?: number }) => (
  <div className="animate-pulse divide-y divide-slate-100">
    {Array.from({ length: count }).map((_, i) => (
      <div key={i} className="flex items-center gap-3 py-3 px-3 md:px-0">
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
}> = [
  { id: 'top_surplus', label: 'Top Surplus', fullLink: '/tradevalues' },
  { id: 'underwater', label: 'Underwater', fullLink: '/tradevalues?level=mlb&dir=asc' },
  { id: 'high_variance', label: 'High Variance', fullLink: '/tradevalues?level=mlb&sort=variance_spread' },
];

const getSpread = (p: TradeValueRankings): number | null => {
  if (p.variance_spread != null) return p.variance_spread;
  if (p.trade_value_p90 != null && p.trade_value_p10 != null) {
    return p.trade_value_p90 - p.trade_value_p10;
  }
  return null;
};

const Home = () => {
  const [activeTab, setActiveTab] = useState<HomeTab>('top_surplus');
  const [tabRows, setTabRows] = useState<Record<HomeTab, TradeValueRankings[]>>({
    top_surplus: [],
    underwater: [],
    high_variance: [],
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
          getFeaturedDailyTrade().catch((err) => {
            if (import.meta.env.DEV) console.warn('[Home] featured-daily failed:', err);
            return null;
          }),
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
        ? Math.abs(getSpread(p) ?? 0)
        : Math.abs(p.trade_value ?? 0)
    )
  );

  return (
    <div className="bg-white">
      {/* Full-Width Editorial Header Band (compact <=145px on mobile) */}
      <div className="bg-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 py-4 md:py-7 flex flex-col md:flex-row md:items-end justify-between gap-3.5 md:gap-5">
          <div>
            <h1 className="text-[24px] sm:text-3xl font-extrabold font-display text-slate-900 tracking-tight leading-[1.15]">
              MLB Trade Values &amp; Projections
            </h1>
            <p className="text-[13px] sm:text-sm text-slate-600 mt-1 max-w-2xl leading-snug">
              Contract surplus rankings, 15-year projections, and a live MLB trade simulator.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
            <Link
              to="/tradesimulator"
              className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 h-[42px] rounded-sm bg-[#0E1F3D] hover:bg-navy-800 text-white text-[13px] font-semibold transition-colors whitespace-nowrap"
            >
              Trade Simulator &rarr;
            </Link>
            <Link
              to="/teams"
              className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 h-[42px] rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[13px] font-semibold transition-colors whitespace-nowrap"
            >
              Browse Teams
            </Link>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-3.5 sm:px-6 py-5 md:py-8 space-y-7 md:space-y-9">
        {/* Compact 3-Row Featured Past Trade of the Day */}
        {featuredTrade && (
          <section className="border border-slate-200 rounded-sm bg-slate-50/70 overflow-hidden">
            {/* Row 1: Eyebrow + Date on left; Winner + Surplus Edge pill on right */}
            <div className="px-3.5 sm:px-5 py-2.5 bg-[#0E1F3D] text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`inline-block px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider rounded-[2px] shrink-0 leading-none ${
                    featuredTrade.match_type === 'on_this_day'
                      ? 'bg-[#D62839] text-white'
                      : 'bg-white/15 text-slate-100'
                  }`}
                >
                  {featuredTrade.match_type === 'on_this_day' ? 'On This Day' : 'Featured Trade'}
                </span>
                <span className="text-[11px] sm:text-xs font-mono text-slate-300 tabular-nums truncate">
                  {fmtDate(featuredTrade.date)}
                </span>
              </div>
              <span className="px-2 py-0.5 rounded-[2px] bg-white/10 text-[11px] font-mono font-semibold text-emerald-300 tabular-nums shrink-0 leading-tight">
                {featuredTrade.winner || 'Even'} +{fmtMillions(Math.abs(featuredTrade.surplus_diff))}
              </span>
            </div>

            {/* Row 2: Team A + top players <-> Team B + top players */}
            <div className="px-3.5 sm:px-5 py-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 md:gap-4">
                {featuredTrade.sides.slice(0, 2).map((side) => (
                  <div
                    key={side.team}
                    className="bg-white border border-slate-200/80 rounded-sm px-3 py-2 flex items-center justify-between gap-2 min-w-0"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <TeamLogo team={side.team} size={20} className="shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 leading-tight">
                          {side.team}{' '}
                          <span className="font-normal text-slate-500">received</span>
                        </div>
                        <div className="text-xs text-slate-700 truncate mt-0.5">
                          {side.headline_players.map((p) => p.name).join(', ')}
                          {side.n_players > side.headline_players.length
                            ? ` +${side.n_players - side.headline_players.length}`
                            : ''}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-mono font-semibold text-slate-800 tabular-nums shrink-0">
                      {fmtMillions(side.total_surplus, true)}
                    </span>
                  </div>
                ))}
              </div>

              {/* Row 3: Combined WAR + watermark + Full Breakdown -> */}
              <div className="mt-2.5 pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-slate-600 tabular-nums">
                  <span className="font-mono font-semibold text-slate-800">
                    {featuredTrade.total_trade_war.toFixed(1)} WAR
                  </span>
                  <span className="hidden sm:inline text-slate-300">&middot;</span>
                  <span className="hidden sm:inline text-[11px] font-mono text-slate-400 select-none">
                    baseballvalues.com &middot; @bbvalues
                  </span>
                </div>
                <Link
                  to={`/trades/${featuredTrade.trade_id}`}
                  onClick={() =>
                    trackEvent('featured_trade_click', {
                      trade_id: featuredTrade.trade_id,
                      match_type: featuredTrade.match_type,
                    })
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E1F3D] hover:text-[#D62839] transition-colors shrink-0"
                >
                  Full Breakdown &rarr;
                </Link>
              </div>
            </div>
          </section>
        )}

        {/* Two-Column Leaderboards */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-start">
          {/* Top Trade Values (7 cols) */}
          <section className="lg:col-span-7 min-w-0">
            <div className="flex items-baseline justify-between pb-1.5 border-b-2 border-[#0E1F3D] gap-2">
              <h2 className="text-base font-bold text-slate-900 font-display uppercase tracking-wide">
                Top Trade Values
              </h2>
              <Link
                to={activeTabMeta.fullLink}
                className="text-xs font-semibold text-accent-blue hover:underline shrink-0"
              >
                Full Rankings &rarr;
              </Link>
            </div>

            <p className="text-xs text-slate-500 pt-1.5 pb-2">
              Projected on-field value minus remaining contract cost.
            </p>

            {/* 3-Tab Full-Width Segmented Control (never wraps on 360px) */}
            <div className="grid grid-cols-3 rounded-sm border border-slate-300 bg-slate-100/80 p-0.5 mb-2">
              {HOME_TABS.map((t) => {
                const isActive = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleTabSwitch(t.id)}
                    className={`h-[38px] md:h-[32px] px-1.5 rounded-[2px] text-xs font-semibold transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[#0E1F3D] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            {loading || tabLoading ? (
              <SkeletonRows count={10} />
            ) : error ? (
              <div className="py-10 text-center text-slate-400 text-sm">
                Unable to load rankings right now.
              </div>
            ) : (
              <>
                {/* Mobile 2-Line Stacked Rows (< 768px) */}
                <div className="block md:hidden divide-y divide-slate-200/80 border-y border-slate-200 -mx-3.5 sm:mx-0">
                  {activePlayers.map((p, i) => (
                    <MobilePlayerRow
                      key={`m-${activeTab}-${p.mlbam_id ?? p.fg_id ?? i}`}
                      variant={activeTab === 'high_variance' ? 'high_variance' : activeTab === 'underwater' ? 'underwater' : 'default'}
                      player={{
                        href: p.mlbam_id ? `/players/${p.mlbam_id}` : `/players/${p.fg_id}`,
                        rank: i + 1,
                        name: p.name,
                        team: p.team,
                        position: p.position,
                        age: p.age,
                        yearsControl: p.years_control,
                        tradeValue: p.trade_value,
                        tradeValueP10: p.trade_value_p10,
                        tradeValueP90: p.trade_value_p90,
                        varianceSpread: getSpread(p),
                        controlWar: p.control_war,
                        controlSalaryCost: p.control_salary_cost,
                        isProspect: Boolean(p.is_prospect || p.asset_type === 'prospect'),
                        fv: p.fv,
                        top100: p.top_100,
                        eta: p.eta,
                      }}
                    />
                  ))}
                </div>

                {/* Desktop Table (>= 768px) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full border-collapse text-[13px]">
                    <thead>
                      <tr className="text-[11px] text-slate-500 uppercase tracking-wider border-b border-slate-200">
                        <th className="text-right pr-2.5 py-2.5 font-semibold w-7">#</th>
                        <th className="text-left px-2 py-2.5 font-semibold">Player</th>
                        <th className="text-left px-2 py-2.5 font-semibold w-12">Pos</th>
                        {activeTab === 'high_variance' ? (
                          <th className="text-right px-2 py-2.5 font-semibold whitespace-nowrap">
                            P10–P90
                          </th>
                        ) : (
                          <>
                            <th className="text-right px-2 py-2.5 font-semibold">Ctrl</th>
                            <th className="text-right px-2 py-2.5 font-semibold">WAR</th>
                          </>
                        )}
                        <th className="text-right pl-2.5 py-2.5 font-semibold whitespace-nowrap">
                          {activeTab === 'high_variance' ? 'Spread / Surp' : 'Surplus'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activePlayers.map((p, i) => {
                        const spreadVal = getSpread(p);
                        const metric =
                          activeTab === 'high_variance'
                            ? Math.abs(spreadVal ?? 0)
                            : Math.abs(p.trade_value ?? 0);
                        const pct = Math.max(4, Math.min(100, (metric / maxBarVal) * 100));
                        const isNeg = (p.trade_value ?? 0) < -40_000;
                        const playerHref = p.mlbam_id ? `/players/${p.mlbam_id}` : `/players/${p.fg_id}`;
                        return (
                          <tr
                            key={`d-${activeTab}-${p.mlbam_id ?? p.fg_id ?? i}`}
                            className="hover:bg-slate-50/80 transition-colors"
                          >
                            <td className="pr-2.5 py-2.5 text-right font-mono text-xs text-slate-400 tabular-nums">
                              {i + 1}
                            </td>
                            <td className="px-2 py-2.5">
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
                              <td className="px-2 py-2.5 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                {fmtWholeMillions(p.trade_value_p10)} to {fmtWholeMillions(p.trade_value_p90)}
                              </td>
                            ) : (
                              <>
                                <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums whitespace-nowrap">
                                  {p.is_prospect
                                    ? p.fv
                                      ? `FV ${p.fv}`
                                      : 'MiLB'
                                    : p.years_control != null
                                    ? `${p.years_control}y`
                                    : '—'}
                                </td>
                                <td className="px-2 py-2.5 text-right font-medium text-slate-800 tabular-nums whitespace-nowrap">
                                  {p.control_war != null ? p.control_war.toFixed(1) : '—'}
                                </td>
                              </>
                            )}
                            <td className="pl-2.5 py-2.5 text-right tabular-nums whitespace-nowrap">
                              {activeTab === 'high_variance' ? (
                                <div className="flex flex-col items-end leading-tight">
                                  <span className="font-bold text-slate-900">
                                    {fmtMillions(spreadVal)}
                                  </span>
                                  <span className={`text-[11px] font-mono ${isNeg ? 'text-loss' : 'text-slate-500'}`}>
                                    {fmtMillions(p.trade_value, true)}
                                  </span>
                                </div>
                              ) : (
                                <div className="flex items-center justify-end gap-2">
                                  <div className="w-12 h-1.5 bg-slate-100 rounded-[1px] overflow-hidden shrink-0">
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
              </>
            )}
          </section>

          {/* Top Prospects (5 cols) */}
          <section className="lg:col-span-5 min-w-0">
            <div className="flex items-baseline justify-between pb-2.5 border-b-2 border-[#0E1F3D]">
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
              <>
                {/* Mobile 2-Line Stacked Rows (< 768px) */}
                <div className="block md:hidden divide-y divide-slate-200/80 border-b border-slate-200 -mx-3.5 sm:mx-0">
                  {topProspects.map((pr, idx) => (
                    <MobilePlayerRow
                      key={`mp-${pr.id}-${idx}`}
                      player={{
                        href: pr.mlbam_id ? `/players/${pr.mlbam_id}` : `/prospects/${pr.id}`,
                        rank: idx + 1,
                        name: pr.name,
                        team: pr.org,
                        position: pr.position,
                        age: pr.age,
                        tradeValue: pr.trade_value,
                        isProspect: true,
                        fv: pr.fv,
                        top100: pr.top_100,
                        eta: pr.eta,
                      }}
                    />
                  ))}
                </div>

                {/* Desktop Table (>= 768px) */}
                <div className="hidden md:block overflow-x-auto">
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
                            key={`dp-${pr.id}-${idx}`}
                            className="hover:bg-slate-50/80 transition-colors"
                          >
                            <td className="pr-2.5 py-2.5 text-right font-mono text-xs text-slate-400 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="px-2 py-2.5">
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
              </>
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
