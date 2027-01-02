import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  getTradeValueRankings,
  getPastTrades,
  getPastTradeDetail,
  getFeaturedDailyTrade,
  type TradeValueRankings,
  type PastTradeSummary,
  type PastTradeDetail,
  type FeaturedDailyTrade,
} from '../../services/api';
import TeamLogo from '../../components/TeamLogo';
import PlayerSearch from '../../components/Search/PlayerSearch';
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

const detailToFeatured = (detail: PastTradeDetail): FeaturedDailyTrade => {
  const isProjected = detail.evaluation_type === 'projected';
  return {
    match_type: 'featured',
    date_used: detail.date,
    trade_id: detail.trade_id,
    date: detail.date,
    year: detail.year,
    evaluation_type: detail.evaluation_type,
    winner: detail.winner || null,
    winner_name: detail.winner_name || null,
    loser: detail.loser || null,
    loser_name: detail.loser_name || null,
    surplus_diff:
      isProjected && detail.projected_surplus_diff != null
        ? detail.projected_surplus_diff
        : detail.surplus_diff,
    total_trade_war:
      isProjected && detail.projected_total_war != null
        ? detail.projected_total_war
        : detail.total_trade_war,
    sides: detail.sides.map((s) => {
      const sortedPlayers = [...(s.players_received || [])].sort(
        (a, b) => Math.abs(b.surplus ?? 0) - Math.abs(a.surplus ?? 0)
      );
      return {
        team: s.team,
        team_name: s.team_name,
        total_surplus:
          isProjected && s.projected_total_surplus != null
            ? s.projected_total_surplus
            : s.total_surplus,
        total_war:
          isProjected && s.projected_total_war != null
            ? s.projected_total_war
            : s.total_war,
        n_players: sortedPlayers.length,
        headline_players: sortedPlayers.slice(0, 3).map((p) => ({
          name: p.name,
          mlb_id: p.mlb_id ?? null,
          surplus: p.surplus ?? null,
          war: p.projected_war ?? null,
        })),
      };
    }),
  };
};

const SkeletonRows = ({ count = 8 }: { count?: number }) => (
  <div className="animate-pulse divide-y divide-[#E2E8F0]">
    {Array.from({ length: count }).map((_, i) => (
      <div key={i} className="flex items-center justify-between gap-3 py-2.5">
        <div className="flex items-center gap-3 flex-1">
          <div className="h-3.5 w-4 bg-slate-200 rounded-sm shrink-0" />
          <div className="space-y-1 flex-1 max-w-[200px]">
            <div className="h-3.5 w-36 bg-slate-200 rounded-sm" />
            <div className="h-2.5 w-24 bg-slate-100 rounded-sm" />
          </div>
        </div>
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
  { id: 'top_surplus', label: 'Top', fullLink: '/tradevalues' },
  { id: 'lowest_surplus', label: 'Lowest', fullLink: '/tradevalues?level=mlb&dir=asc' },
];

const Home = () => {
  const [activeTab, setActiveTab] = useState<HomeTab>('top_surplus');
  const [tabRows, setTabRows] = useState<Record<HomeTab, TradeValueRankings[]>>({
    top_surplus: [],
    lowest_surplus: [],
  });
  const [tabLoading, setTabLoading] = useState(false);
  const [featuredTrade, setFeaturedTrade] = useState<FeaturedDailyTrade | null>(null);
  const [notablePool, setNotablePool] = useState<PastTradeSummary[]>([]);
  const [cyclingTrade, setCyclingTrade] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const tradeCacheRef = useRef<Map<number, FeaturedDailyTrade>>(new Map());
  const poolIndexRef = useRef<number>(0);

  useEffect(() => {
    document.title = 'BaseballValues — MLB Trade Values & Projections';
  }, []);

  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      try {
        const [tvTop, tradePoolRes, dailyTrade] = await Promise.all([
          getTradeValueRankings({ level: 'all', pageSize: 10, sortBy: 'trade_value', sortDirection: 'desc' }),
          getPastTrades({ page_size: 40, sort_by: 'date', sort_dir: 'desc', featured: true }).catch(() => ({
            trades: [],
            total: 0,
            page: 1,
            page_size: 40,
            total_pages: 1,
          })),
          getFeaturedDailyTrade().catch((err) => {
            if (import.meta.env.DEV) console.warn('[Home] featured-daily failed:', err);
            return null;
          }),
        ]);
        if (!cancelled) {
          setTabRows((prev) => ({ ...prev, top_surplus: tvTop.players }));
          if (dailyTrade) {
            tradeCacheRef.current.set(dailyTrade.trade_id, dailyTrade);
            setFeaturedTrade(dailyTrade);
          }
          setNotablePool(tradePoolRes.trades || []);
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

  const handleCycleTrade = async () => {
    if (cyclingTrade || notablePool.length === 0) return;
    const currentId = featuredTrade?.trade_id;
    const candidates = notablePool.filter((t) => t.trade_id !== currentId);
    if (candidates.length === 0) return;

    const nextSummary = candidates[poolIndexRef.current % candidates.length];
    poolIndexRef.current = (poolIndexRef.current + 1) % candidates.length;

    trackEvent('featured_trade_cycle', { trade_id: nextSummary.trade_id });

    const cached = tradeCacheRef.current.get(nextSummary.trade_id);
    if (cached) {
      setFeaturedTrade(cached);
      return;
    }

    setCyclingTrade(true);
    try {
      const detail = await getPastTradeDetail(nextSummary.trade_id);
      const converted = detailToFeatured(detail);
      tradeCacheRef.current.set(converted.trade_id, converted);
      setFeaturedTrade(converted);
    } catch {
      // keep current trade cleanly if fetch fails
    } finally {
      setCyclingTrade(false);
    }
  };

  const handleTabSwitch = async (nextTab: HomeTab) => {
    setActiveTab(nextTab);
    trackEvent('home_tab_switch', { tab: nextTab });
    if (tabRows[nextTab].length > 0) return;

    setTabLoading(true);
    try {
      const res =
        nextTab === 'lowest_surplus'
          ? await getTradeValueRankings({
              level: 'mlb',
              pageSize: 10,
              sortBy: 'trade_value',
              sortDirection: 'asc',
            })
          : await getTradeValueRankings({
              level: 'all',
              pageSize: 10,
              sortBy: 'trade_value',
              sortDirection: 'desc',
            });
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
    <div className="bg-white min-h-screen">
      {/* Centered Single-Column Editorial Container */}
      <div className="max-w-[900px] mx-auto px-4 sm:px-6 pt-5 sm:pt-7 pb-10 space-y-6 sm:space-y-7">
        {/* 1. Compact Single-Row Editorial Header + Search */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h1 className="text-[26px] sm:text-[28px] font-bold font-display text-[#111827] tracking-[-0.02em] leading-none">
            MLB Trade Values
          </h1>
          <div className="w-full sm:w-[320px] md:w-[360px] shrink-0">
            <PlayerSearch
              variant="hero"
              enableShortcut
              placeholder="Search players or teams..."
            />
          </div>
        </header>

        {/* 2. Trade of the Day — Sharp Editorial Box-Score Rules */}
        {featuredTrade && (() => {
          const orderedSides = [...featuredTrade.sides].sort((a, b) => {
            const aWin =
              featuredTrade.winner && a.team.toUpperCase() === featuredTrade.winner.toUpperCase()
                ? 1
                : 0;
            const bWin =
              featuredTrade.winner && b.team.toUpperCase() === featuredTrade.winner.toUpperCase()
                ? 1
                : 0;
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
              {/* Header Row + Sharp 2px Top Rule */}
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-1.5 border-b-2 border-[#111827]">
                <h2 className="text-[12px] sm:text-[13px] font-bold uppercase tracking-[0.06em] flex items-baseline min-w-0">
                  <span
                    className={
                      featuredTrade.match_type === 'on_this_day'
                        ? 'text-[#B4232C]'
                        : 'text-[#111827]'
                    }
                  >
                    {featuredTrade.match_type === 'on_this_day'
                      ? 'On This Day'
                      : 'Trade of the Day'}
                  </span>
                  <span className="text-[#CBD5E1] mx-1.5">&middot;</span>
                  <span className="text-[#475467] text-[12px] font-medium normal-case tracking-normal tabular-nums">
                    {fmtDate(featuredTrade.date)}
                  </span>
                </h2>

                <div className="flex items-center gap-4 shrink-0">
                  {notablePool.length > 1 && (
                    <button
                      type="button"
                      onClick={handleCycleTrade}
                      disabled={cyclingTrade}
                      className="text-[12px] font-medium text-[#374151] hover:text-[#111827] hover:underline disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {cyclingTrade ? 'Loading…' : 'Another Trade ↻'}
                    </button>
                  )}
                  <Link
                    to={`/trades/${featuredTrade.trade_id}`}
                    onClick={trackFeaturedClick}
                    className="text-[12px] font-semibold text-[#111827] hover:underline"
                  >
                    Full Breakdown &rarr;
                  </Link>
                </div>
              </div>

              {/* Stacked Team Ledger Rows */}
              <div
                className={`divide-y divide-[#E2E8F0] transition-opacity ${
                  cyclingTrade ? 'opacity-60' : 'opacity-100'
                }`}
              >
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
                      : 'text-[#374151]';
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
                          <div className="text-[13.5px] leading-snug text-[#111827] truncate">
                            <span className={isWinner ? 'font-bold' : 'font-semibold'}>
                              {side.team_name || side.team}
                            </span>{' '}
                            <span className="font-normal text-[#475467]">received</span>
                          </div>
                          <div className="text-[12.5px] text-[#475467] truncate mt-0.5 leading-snug">
                            {playersText || '—'}
                            {extraCount > 0 ? ` +${extraCount}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums leading-snug">
                        <div className={`text-[13.5px] font-bold ${surpCls}`}>
                          {fmtMillions(side.total_surplus, true)}
                        </div>
                        <div className="text-[12px] text-[#475467] mt-0.5">
                          {side.total_war != null ? `${side.total_war.toFixed(1)} WAR` : '—'}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>

              {/* Thin Bottom Hairline Summary */}
              <div className="pt-2 border-t border-[#E2E8F0] text-[12px] text-[#475467] tabular-nums">
                {winnerLabel} +{fmtMillions(Math.abs(featuredTrade.surplus_diff))} net edge &middot;{' '}
                {featuredTrade.total_trade_war.toFixed(1)} combined WAR
              </div>
            </section>
          );
        })()}

        {/* 3. Single Stripped-Down Rankings Table (3 Columns, Sharp Editorial Chrome) */}
        <section>
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b-2 border-[#111827]">
            <div className="flex items-center gap-3">
              <h2 className="text-[12px] sm:text-[13px] font-bold uppercase tracking-[0.06em] text-[#111827]">
                Trade Value Rankings
              </h2>
              <div className="inline-flex border border-[#CBD5E1] rounded-[3px] overflow-hidden bg-white">
                {HOME_TABS.map((t) => {
                  const isActive = activeTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleTabSwitch(t.id)}
                      className={`px-2.5 py-0.5 text-[11.5px] font-semibold transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-[#111827] text-white'
                          : 'text-[#374151] hover:text-[#111827] hover:bg-slate-50'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <Link
              to={activeTabMeta.fullLink}
              className="text-[12px] font-semibold text-[#111827] hover:underline shrink-0"
            >
              Full Rankings &rarr;
            </Link>
          </div>

          {loading || tabLoading ? (
            <SkeletonRows count={10} />
          ) : error ? (
            <div className="py-10 text-center text-[#475467] text-sm">
              Unable to load rankings right now.
            </div>
          ) : (
            <table className="w-full border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-[#CBD5E1] text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#475467]">
                  <th scope="col" className="py-2 text-left">
                    Rk &middot; Player
                  </th>
                  <th scope="col" className="py-2 px-3 text-right w-16">
                    Ctrl
                  </th>
                  <th scope="col" className="py-2 pl-3 text-right w-24">
                    TV
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {activePlayers.map((p, idx) => {
                  const tv = p.trade_value ?? 0;
                  const tvCls =
                    tv > 40_000
                      ? 'text-gain'
                      : tv < -40_000
                      ? 'text-loss'
                      : 'text-[#374151]';
                  const to = p.mlbam_id ? `/players/${p.mlbam_id}` : `/players/${p.fg_id}`;
                  const meta = [
                    (p.team || 'FA').toUpperCase(),
                    p.position,
                    p.age != null ? Math.round(p.age) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  const ctrlLabel = p.is_prospect
                    ? p.fv
                      ? `FV ${p.fv}`
                      : 'MiLB'
                    : p.years_control != null
                    ? p.years_control === 0
                      ? 'FA'
                      : `${p.years_control}y`
                    : '—';

                  return (
                    <tr
                      key={`home-tv-${activeTab}-${p.mlbam_id ?? p.fg_id ?? idx}`}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="py-2 pr-3 align-middle">
                        <div className="flex items-baseline gap-2.5 min-w-0">
                          <span className="text-[12px] font-medium text-[#475467] w-5 shrink-0">
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex flex-col sm:flex-row sm:items-baseline sm:gap-2">
                            <Link
                              to={to}
                              className="text-[13.5px] font-semibold text-[#111827] hover:text-navy-700 hover:underline leading-snug truncate"
                            >
                              {p.name}
                            </Link>
                            {meta && (
                              <span className="text-[11.5px] text-[#475467] leading-snug truncate">
                                {meta}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-2 px-3 text-right align-middle text-[12.5px] font-medium text-[#374151] whitespace-nowrap">
                        {ctrlLabel}
                      </td>
                      <td className={`py-2 pl-3 text-right align-middle text-[13.5px] font-bold whitespace-nowrap ${tvCls}`}>
                        {fmtMillions(tv, true)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        {/* Quiet Press Attribution */}
        <div className="pt-4 border-t border-[#E2E8F0] flex items-baseline gap-2 leading-none">
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#475467]">
            Cited in
          </span>
          <a
            href="https://www.si.com/mlb/angels/onsi/could-the-bregman-and-bichette-signings-help-the-angels-land-a-third-baseman-01kf6gjpbwve"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent('press_citation_click', { source: 'sports_illustrated' })}
            className="text-[14px] font-bold font-display text-[#111827] hover:underline leading-none inline-flex items-baseline gap-0.5"
          >
            <span>Sports Illustrated</span>
            <span aria-hidden="true" className="text-[11px] font-sans text-[#475467]">
              &#8599;
            </span>
          </a>
        </div>
      </div>
    </div>
  );
};

export default Home;
