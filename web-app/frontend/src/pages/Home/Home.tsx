import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  getTradeValueRankings,
  getPastTrades,
  getProspects,
  type TradeValueRankings,
  type PastTradeSummary,
  type Prospect,
} from '../../services/api';
import { PROSPECT_DEFAULT_YEAR } from '../../config';
import TeamLogo from '../../components/TeamLogo';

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

const Home = () => {
  const [topPlayers, setTopPlayers] = useState<TradeValueRankings[]>([]);
  const [topProspects, setTopProspects] = useState<Prospect[]>([]);
  const [recentTrades, setRecentTrades] = useState<PastTradeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    document.title = 'BaseballValues — MLB Trade Values & Projections';
  }, []);

  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      try {
        const [tvTop, hitPros, pitPros, tradeRes] = await Promise.all([
          getTradeValueRankings({ level: 'all', pageSize: 10, sortBy: 'trade_value', sortDirection: 'desc' }),
          getProspects('hitter', undefined, undefined, PROSPECT_DEFAULT_YEAR, 1, 8, 'trade_value', 'desc'),
          getProspects('pitcher', undefined, undefined, PROSPECT_DEFAULT_YEAR, 1, 8, 'trade_value', 'desc'),
          getPastTrades({ page_size: 6, sort_by: 'date', sort_dir: 'desc', featured: true }),
        ]);
        if (!cancelled) {
          setTopPlayers(tvTop.players);
          const mergedPros = [...hitPros.players, ...pitPros.players]
            .sort((a, b) => (b.trade_value ?? 0) - (a.trade_value ?? 0))
            .slice(0, 10);
          setTopProspects(mergedPros);
          setRecentTrades(tradeRes.trades);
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

  const maxTopVal = Math.max(
    1,
    ...topPlayers.map((p) => Math.max(0, p.trade_value ?? 0))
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

          <div className="flex items-center gap-2.5 shrink-0">
            <Link
              to="/tradesimulator"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-navy-700 hover:bg-navy-800 text-white text-[13px] font-semibold transition-colors"
            >
              Trade Simulator &rarr;
            </Link>
            <Link
              to="/teams"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[13px] font-semibold transition-colors"
            >
              Browse Teams
            </Link>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-10">
        {/* Two-Column Leaderboards */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
          {/* Top Trade Values (7 cols) */}
          <section className="lg:col-span-7">
            <div className="flex items-baseline justify-between pb-2.5 border-b-2 border-navy-700">
              <h2 className="text-base font-bold text-slate-900 font-display uppercase tracking-wide">
                Top Trade Values
              </h2>
              <Link
                to="/tradevalues"
                className="text-xs font-semibold text-accent-blue hover:underline"
              >
                Full Rankings &rarr;
              </Link>
            </div>

            {loading ? (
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
                      <th className="text-right pr-3 py-2.5 font-semibold w-8">#</th>
                      <th className="text-left px-2 py-2.5 font-semibold">Player</th>
                      <th className="text-left px-2 py-2.5 font-semibold">Pos</th>
                      <th className="text-right px-2 py-2.5 font-semibold hidden sm:table-cell">Ctrl</th>
                      <th className="text-right px-2 py-2.5 font-semibold hidden sm:table-cell">WAR</th>
                      <th className="text-right pl-3 py-2.5 font-semibold whitespace-nowrap">Surplus</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {topPlayers.map((p, i) => {
                      const pct = Math.max(4, Math.min(100, ((p.trade_value ?? 0) / maxTopVal) * 100));
                      return (
                        <tr
                          key={p.mlbam_id ?? p.fg_id ?? i}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          <td className="pr-3 py-2.5 text-right font-mono text-xs text-slate-400 tabular-nums">
                            {i + 1}
                          </td>
                          <td className="px-2 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-2.5">
                              <TeamLogo team={p.team} size={20} />
                              <div className="flex items-baseline gap-2 min-w-0">
                                <Link
                                  to={`/players/${p.mlbam_id || p.fg_id}`}
                                  className="text-slate-900 hover:text-accent-blue font-semibold transition-colors"
                                >
                                  {p.name}
                                </Link>
                                {p.team && p.team !== 'FA' ? (
                                  <Link
                                    to={`/teams/${p.team.toUpperCase()}`}
                                    className="text-slate-400 hover:text-accent-blue text-xs font-medium"
                                  >
                                    {p.team}
                                  </Link>
                                ) : (
                                  <span className="text-slate-400 text-xs">{p.team}</span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-slate-600 text-xs">{p.position}</td>
                          <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums hidden sm:table-cell">
                            {p.is_prospect
                              ? p.fv
                                ? `FV ${p.fv}`
                                : 'MiLB'
                              : p.years_control != null
                              ? `${p.years_control}y`
                              : '—'}
                          </td>
                          <td className="px-2 py-2.5 text-right font-medium text-slate-800 tabular-nums hidden sm:table-cell">
                            {p.control_war != null ? p.control_war.toFixed(1) : '—'}
                          </td>
                          <td className="pl-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                            <div className="flex items-center justify-end gap-2.5">
                              <div className="hidden sm:block w-12 h-1.5 bg-slate-100 rounded-[1px] overflow-hidden shrink-0">
                                <div
                                  className="h-full bg-gain/80 rounded-[1px]"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="font-bold text-slate-900 whitespace-nowrap shrink-0 min-w-[4.75rem] text-right">
                                {fmtMillions(p.trade_value, true)}
                              </span>
                            </div>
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
          <section className="lg:col-span-5">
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
                          <td className="px-2 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <TeamLogo team={pr.org} size={18} />
                              <Link
                                to={href}
                                className="text-slate-900 hover:text-accent-blue font-semibold transition-colors"
                              >
                                {pr.name}
                              </Link>
                              {pr.org ? (
                                <Link
                                  to={`/teams/${pr.org.toUpperCase()}`}
                                  className="text-slate-400 hover:text-accent-blue text-xs font-medium"
                                >
                                  {pr.org}
                                </Link>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-slate-600 text-xs">{pr.position}</td>
                          <td className="px-2 py-2.5 text-right font-mono font-semibold text-slate-700 tabular-nums">
                            {pr.fv}
                          </td>
                          <td className="pl-2 py-2.5 text-right font-bold text-slate-900 tabular-nums">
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
                  className="flex items-center gap-4 py-3 hover:bg-slate-50/80 transition-colors group"
                >
                  <div className="text-xs text-slate-400 w-24 shrink-0 tabular-nums">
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
