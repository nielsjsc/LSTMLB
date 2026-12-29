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
import ReferenceTable from '../../components/ReferenceTable';
import { trackEvent } from '../../utils/analytics';

type HomeTab = 'top_surplus' | 'lowest_surplus';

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
  { id: 'lowest_surplus', label: 'Lowest Surplus', fullLink: '/tradevalues?level=mlb&dir=asc' },
];

const Home = () => {
  const [activeTab, setActiveTab] = useState<HomeTab>('top_surplus');
  const [tabRows, setTabRows] = useState<Record<HomeTab, TradeValueRankings[]>>({
    top_surplus: [],
    lowest_surplus: [],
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
      if (nextTab === 'lowest_surplus') {
        res = await getTradeValueRankings({
          level: 'mlb',
          pageSize: 10,
          sortBy: 'trade_value',
          sortDirection: 'asc',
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

  return (
    <div className="bg-white">
      {/* Full-Width Editorial Header Band */}
      <div className="bg-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 py-2.5 md:py-7 flex flex-col md:flex-row md:items-end justify-between gap-2 md:gap-5">
          <div>
            <h1 className="text-[20px] sm:text-3xl font-extrabold font-display text-slate-900 tracking-tight leading-[1.15]">
              MLB Trade Values &amp; Projections
            </h1>
            <p className="text-[12.5px] sm:text-sm text-slate-600 mt-0.5 md:mt-1 max-w-2xl leading-snug">
              Contract surplus rankings, 15-year projections, and a live MLB trade simulator.
            </p>
          </div>

          <div className="hidden md:flex items-center gap-2 shrink-0">
            <Link
              to="/tradesimulator"
              className="inline-flex items-center justify-center gap-1.5 px-4 h-[42px] rounded-sm bg-[#0E1F3D] hover:bg-navy-800 text-white text-[13px] font-semibold transition-colors whitespace-nowrap"
            >
              Trade Simulator &rarr;
            </Link>
            <Link
              to="/teams"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 h-[42px] rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[13px] font-semibold transition-colors whitespace-nowrap"
            >
              Browse Teams
            </Link>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-3.5 sm:px-6 py-3.5 md:py-8 space-y-5 md:space-y-9">
        {/* Editorial Ledger: Featured Past Trade of the Day */}
        {featuredTrade && (() => {
          const orderedSides = [...featuredTrade.sides].sort((a, b) => {
            const aWin = featuredTrade.winner && a.team.toUpperCase() === featuredTrade.winner.toUpperCase() ? 1 : 0;
            const bWin = featuredTrade.winner && b.team.toUpperCase() === featuredTrade.winner.toUpperCase() ? 1 : 0;
            if (aWin !== bWin) return bWin - aWin;
            return (b.total_surplus ?? -999e6) - (a.total_surplus ?? -999e6);
          });
          const trackFeaturedClick = () =>
            trackEvent('featured_trade_click', {
              trade_id: featuredTrade.trade_id,
              match_type: featuredTrade.match_type,
            });
          const winnerLabel = featuredTrade.winner_name || featuredTrade.winner || 'Even';
          return (
            <section>
              {/* Header Row + 2px Navy Rule */}
              <div className="flex items-baseline justify-between pb-1.5 border-b-2 border-[#0E1F3D] gap-2">
                <h2 className="text-xs sm:text-sm font-bold font-display uppercase tracking-wider flex items-baseline min-w-0 truncate">
                  <span
                    className={
                      featuredTrade.match_type === 'on_this_day'
                        ? 'text-[#D62839]'
                        : 'text-[#0E1F3D]'
                    }
                  >
                    {featuredTrade.match_type === 'on_this_day'
                      ? 'On This Day'
                      : 'Trade of the Day'}
                  </span>
                  <span className="text-slate-300 mx-1.5">&middot;</span>
                  <span className="text-slate-500 font-mono text-[11px] sm:text-xs font-medium normal-case tracking-normal tabular-nums">
                    {fmtDate(featuredTrade.date)}
                  </span>
                </h2>
                <Link
                  to={`/trades/${featuredTrade.trade_id}`}
                  onClick={trackFeaturedClick}
                  className="text-xs font-semibold text-accent-blue hover:underline shrink-0"
                >
                  Full Breakdown &rarr;
                </Link>
              </div>

              {/* Stacked Clickable Team Ledger Rows (winner first; supports 2, 3, or 4 teams) */}
              <div className="divide-y divide-slate-200">
                {orderedSides.map((side, idx) => {
                  const isWinner =
                    Boolean(featuredTrade.winner) &&
                    side.team.toUpperCase() === featuredTrade.winner!.toUpperCase();
                  const surp = side.total_surplus ?? 0;
                  const surpCls =
                    surp > 40_000
                      ? 'text-gain'
                      : surp < -40_000
                      ? 'text-loss'
                      : 'text-slate-700';
                  const playersText = side.headline_players
                    .slice(0, 3)
                    .map((p) => p.name)
                    .join(', ');
                  const extraCount = side.n_players - Math.min(3, side.headline_players.length);
                  return (
                    <Link
                      key={`${side.team}-${idx}`}
                      to={`/trades/${featuredTrade.trade_id}`}
                      onClick={trackFeaturedClick}
                      className="flex items-center justify-between gap-3 py-2.5 hover:bg-slate-50/80 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 flex-1 min-w-0">
                        <TeamLogo team={side.team} size={20} className="shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[14px] leading-snug text-slate-900 truncate">
                            <span className={isWinner ? 'font-bold' : 'font-semibold'}>
                              {side.team_name || side.team}
                            </span>{' '}
                            <span className="font-normal text-slate-500">received</span>
                          </div>
                          <div className="text-[13px] text-slate-500 truncate mt-0.5 leading-snug">
                            {playersText || '—'}
                            {extraCount > 0 ? ` +${extraCount}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums leading-snug">
                        <div className={`text-[14px] font-semibold ${surpCls}`}>
                          {fmtMillions(side.total_surplus, true)}
                        </div>
                        <div className="text-[12px] text-slate-500 mt-0.5">
                          {side.total_war != null ? `${side.total_war.toFixed(1)} WAR` : '—'}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>

              {/* Footer Summary Line */}
              <div className="pt-2 border-t border-slate-200 text-xs text-slate-500 tabular-nums">
                {winnerLabel} +{fmtMillions(Math.abs(featuredTrade.surplus_diff))} net edge &middot;{' '}
                {featuredTrade.total_trade_war.toFixed(1)} combined WAR
              </div>
            </section>
          );
        })()}

        {/* Two-Column Leaderboards */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-start">
          {/* Top Trade Values (7 cols) */}
          <section className="lg:col-span-7 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 pb-2 border-b-2 border-[#0E1F3D]">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[14px] sm:text-base font-bold text-slate-900 font-display uppercase tracking-wide whitespace-nowrap">
                  Top Trade Values
                </h2>
                <div className="inline-flex rounded-sm border border-slate-300 bg-white overflow-hidden shrink-0">
                  {HOME_TABS.map((t) => {
                    const isActive = activeTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleTabSwitch(t.id)}
                        className={`px-2 py-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-[#0E1F3D] text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t.id === 'top_surplus' ? 'Top' : 'Lowest'}
                      </button>
                    );
                  })}
                </div>
              </div>
              <Link
                to={activeTabMeta.fullLink}
                className="text-xs font-semibold text-accent-blue hover:underline shrink-0"
              >
                Full Rankings &rarr;
              </Link>
            </div>

            {loading || tabLoading ? (
              <SkeletonRows count={10} />
            ) : error ? (
              <div className="py-10 text-center text-slate-400 text-sm">
                Unable to load rankings right now.
              </div>
            ) : (
              <div className="-mx-3.5 sm:mx-0">
                <ReferenceTable
                  rows={activePlayers}
                  rowKey={(p, i) => `home-tv-${activeTab}-${p.mlbam_id ?? p.fg_id ?? i}`}
                  frozenHeader="Rk · Player"
                  renderFrozenCell={(p, i) => ({
                    rank: i + 1,
                    name: p.name,
                    to: p.mlbam_id ? `/players/${p.mlbam_id}` : `/players/${p.fg_id}`,
                    meta: [(p.team || 'FA').toUpperCase(), p.position, p.age != null ? Math.round(p.age) : null]
                      .filter(Boolean)
                      .join(' · '),
                  })}
                  columns={[
                    {
                      key: 'tv',
                      label: 'TV',
                      render: (p) => {
                        const tv = p.trade_value ?? 0;
                        const cls = tv > 40_000 ? 'text-gain' : tv < -40_000 ? 'text-loss' : 'text-slate-700';
                        return <span className={`font-mono font-bold ${cls}`}>{fmtMillions(tv, true)}</span>;
                      },
                    },
                    {
                      key: 'y1_war',
                      label: "'27 WAR",
                      render: (p) => (
                        <span className="font-mono text-slate-900">
                          {p.projected_war_y1 != null ? p.projected_war_y1.toFixed(1) : '—'}
                        </span>
                      ),
                    },
                    {
                      key: 'ctrl',
                      label: 'Ctrl',
                      render: (p) => (
                        <span className="font-mono text-slate-600">
                          {p.is_prospect
                            ? p.fv
                              ? `FV ${p.fv}`
                              : 'MiLB'
                            : p.years_control != null
                            ? p.years_control === 0
                              ? 'FA'
                              : `${p.years_control}y`
                            : '—'}
                        </span>
                      ),
                    },
                    {
                      key: 'field_val',
                      label: 'Field $',
                      render: (p) => (
                        <span className="font-mono text-slate-700">
                          {fmtMillions(p.control_production_value)}
                        </span>
                      ),
                    },
                    {
                      key: 'sal',
                      label: 'Sal $',
                      render: (p) => (
                        <span className="font-mono text-slate-600">
                          {fmtMillions(p.control_salary_cost)}
                        </span>
                      ),
                    },
                  ]}
                />
              </div>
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
              <div className="-mx-3.5 sm:mx-0">
                <ReferenceTable
                  rows={topProspects}
                  rowKey={(pr, idx) => `home-pr-${pr.id}-${idx}`}
                  frozenHeader="Rk · Prospect"
                  renderFrozenCell={(pr, idx) => ({
                    rank: pr.top_100 ?? idx + 1,
                    name: pr.name,
                    to: pr.mlbam_id ? `/players/${pr.mlbam_id}` : `/prospects/${pr.id}`,
                    meta: [(pr.org || '').toUpperCase(), pr.position, pr.age != null ? Math.round(pr.age) : null]
                      .filter(Boolean)
                      .join(' · '),
                  })}
                  columns={[
                    {
                      key: 'fv',
                      label: 'FV',
                      render: (pr) => (
                        <span className="font-mono font-bold text-slate-900">{pr.fv || '—'}</span>
                      ),
                    },
                    {
                      key: 'tv',
                      label: 'TV',
                      render: (pr) => (
                        <span className="font-mono font-bold text-gain">
                          {fmtMillions(pr.trade_value, true)}
                        </span>
                      ),
                    },
                    {
                      key: 'lvl',
                      label: 'LVL',
                      align: 'center',
                      render: (pr) => <span className="font-mono text-slate-600">{pr.level || '—'}</span>,
                    },
                    {
                      key: 'eta',
                      label: 'ETA',
                      render: (pr) => <span className="font-mono text-slate-600">{pr.eta ?? '—'}</span>,
                    },
                  ]}
                />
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

        {/* Press Attribution */}
        <div className="pt-5 border-t border-slate-200 flex items-baseline gap-2 leading-none">
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#64748B]">
            Cited in
          </span>
          <a
            href="https://www.si.com/mlb/angels/onsi/could-the-bregman-and-bichette-signings-help-the-angels-land-a-third-baseman-01kf6gjpbwve"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('press_citation_click', { source: 'sports_illustrated' })}
            className="text-[14px] font-bold font-display text-[#0E1F3D] hover:underline leading-none inline-flex items-baseline gap-0.5"
          >
            <span>Sports Illustrated</span>
            <span aria-hidden="true" className="text-[11px] font-sans text-slate-400">
              &#8599;
            </span>
          </a>
        </div>
      </div>
    </div>
  );
};

export default Home;
