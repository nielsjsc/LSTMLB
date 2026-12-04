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
import { CURRENT_YEAR, PROSPECT_DEFAULT_YEAR } from '../../config';

const fmtMillions = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtWar = (w: number) => (w >= 0 ? `+${w.toFixed(1)}` : w.toFixed(1));

const fmtDate = (d: string) => {
  const date = new Date(d + 'T12:00:00');
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const SkeletonRows = ({ count = 6 }: { count?: number }) => (
  <div className="animate-pulse divide-y divide-gray-100">
    {Array.from({ length: count }).map((_, i) => (
      <div key={i} className="flex items-center gap-3 px-4 py-2.5">
        <div className="h-3 w-5 bg-gray-200 rounded shrink-0" />
        <div className="h-3 flex-1 bg-gray-200 rounded" />
        <div className="h-3 w-14 bg-gray-200 rounded shrink-0" />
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
          getTradeValueRankings({ pageSize: 10, sortBy: 'trade_value', sortDirection: 'desc' }),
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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Compact Editorial Masthead */}
      <div className="bg-white rounded-md border border-gray-200 shadow-card px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <h1 className="text-lg sm:text-xl font-extrabold font-display text-gray-900 tracking-tight">
              MLB Surplus Valuations &amp; Multi-Year Projections
            </h1>
            <span className="text-[10px] font-mono font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-navy-50 text-navy-700 border border-navy-100">
              {CURRENT_YEAR} Actuals &middot; {CURRENT_YEAR + 1}&ndash;{CURRENT_YEAR + 14} Forecasts
            </span>
          </div>
          <p className="text-xs text-gray-500 max-w-2xl leading-relaxed">
            Causal Kalman true-talent projections paired with Sattinger-Rosen scarcity pricing and Monte Carlo contract/option simulations across all 30 clubs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            to="/tradesimulator"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-navy-700 hover:bg-navy-800 text-white text-xs font-semibold shadow-sm transition-colors"
          >
            Simulate a Trade &rarr;
          </Link>
          <Link
            to="/teams"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-gray-300 bg-white hover:bg-gray-50 text-gray-800 text-xs font-semibold transition-colors"
          >
            30 Club Hubs
          </Link>
          <Link
            to="/about"
            className="inline-flex items-center px-2.5 py-2 text-xs font-medium text-gray-500 hover:text-gray-900 transition-colors"
          >
            Methodology
          </Link>
        </div>
      </div>

      {/* Main Grid: Top Trade Values + Top Prospects */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 items-start">
        <div className="lg:col-span-3 bg-white rounded-md border border-gray-200 shadow-card overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 border-b border-gray-200">
            <h2 className="text-xs font-bold text-gray-900 font-display uppercase tracking-wider">
              Top Trade Values
            </h2>
            <Link to="/tradevalues" className="text-xs text-accent-blue hover:underline font-medium">
              View All &rarr;
            </Link>
          </div>

          {loading ? (
            <SkeletonRows count={10} />
          ) : error ? (
            <div className="px-4 py-10 text-center text-gray-400 text-xs">
              Unable to load rankings right now.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="text-[10px] text-gray-500 uppercase tracking-wider border-b border-gray-200 bg-[#FAF9F6]">
                    <th className="text-right pl-3 pr-2 py-2 font-semibold w-8">#</th>
                    <th className="text-left px-2.5 py-2 font-semibold">Player</th>
                    <th className="text-left px-2 py-2 font-semibold">Pos</th>
                    <th className="text-right px-2 py-2 font-semibold hidden sm:table-cell">Ctrl</th>
                    <th className="text-right px-2 py-2 font-semibold hidden sm:table-cell">WAR</th>
                    <th className="text-right pl-2 pr-4 py-2 font-semibold">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {topPlayers.map((p, i) => (
                    <tr
                      key={p.fg_id}
                      className="hover:bg-gray-50 even:bg-[#FAF9F6] transition-colors"
                    >
                      <td className="pl-3 pr-2 py-2 text-right font-mono text-[11px] text-gray-400 tabular-nums">
                        {i + 1}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <Link
                          to={`/players/${p.mlbam_id || p.fg_id}`}
                          className="text-accent-blue hover:underline font-semibold text-[13px]"
                        >
                          {p.name}
                        </Link>
                        {p.team && p.team !== 'FA' ? (
                          <Link
                            to={`/teams/${p.team.toUpperCase()}`}
                            className="text-gray-400 hover:text-accent-blue hover:underline text-[11px] ml-2"
                          >
                            {p.team}
                          </Link>
                        ) : (
                          <span className="text-gray-400 text-[11px] ml-2">{p.team}</span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-gray-600">{p.position}</td>
                      <td className="px-2 py-2 text-right text-gray-600 tabular-nums hidden sm:table-cell">
                        {p.years_control}y
                      </td>
                      <td className="px-2 py-2 text-right font-medium text-gray-900 tabular-nums hidden sm:table-cell">
                        {p.control_war.toFixed(1)}
                      </td>
                      <td className="pl-2 pr-4 py-2 text-right font-semibold text-gray-900 tabular-nums text-[13px]">
                        {fmtMillions(p.trade_value, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Top Prospects */}
        <div className="lg:col-span-2 bg-white rounded-md border border-gray-200 shadow-card overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 border-b border-gray-200">
            <h2 className="text-xs font-bold text-gray-900 font-display uppercase tracking-wider">
              Top Prospects
            </h2>
            <Link to="/prospects" className="text-xs text-accent-blue hover:underline font-medium">
              View All &rarr;
            </Link>
          </div>
          {loading ? (
            <SkeletonRows count={10} />
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="text-[10px] text-gray-500 uppercase tracking-wider border-b border-gray-200 bg-[#FAF9F6]">
                  <th className="text-right pl-3 pr-1.5 py-2 font-semibold w-7">#</th>
                  <th className="text-left px-2 py-2 font-semibold">Prospect</th>
                  <th className="text-left px-2 py-2 font-semibold">Pos</th>
                  <th className="text-right px-2 py-2 font-semibold">FV</th>
                  <th className="text-right pl-2 pr-4 py-2 font-semibold">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {topProspects.map((pr, idx) => {
                  const href = pr.mlbam_id
                    ? `/players/${pr.mlbam_id}`
                    : `/prospects/${pr.id}`;
                  return (
                    <tr
                      key={`${pr.id}-${idx}`}
                      className="hover:bg-gray-50 even:bg-[#FAF9F6] transition-colors"
                    >
                      <td className="pl-3 pr-1.5 py-2 text-right font-mono text-[11px] text-gray-400 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <Link to={href} className="text-accent-blue hover:underline font-semibold">
                          {pr.name}
                        </Link>
                        {pr.org ? (
                          <Link
                            to={`/teams/${pr.org.toUpperCase()}`}
                            className="text-gray-400 hover:text-accent-blue hover:underline text-[11px] ml-1.5"
                          >
                            {pr.org}
                          </Link>
                        ) : null}
                      </td>
                      <td className="px-2 py-2 text-gray-600">{pr.position}</td>
                      <td className="px-2 py-2 text-right font-mono font-medium text-gray-700 tabular-nums">
                        {pr.fv}
                      </td>
                      <td className="pl-2 pr-4 py-2 text-right font-semibold text-gray-900 tabular-nums">
                        {fmtMillions(pr.trade_value)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Bottom Module: Recent Trades */}
      <div className="bg-white rounded-md border border-gray-200 shadow-card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 border-b border-gray-200">
          <h2 className="text-xs font-bold text-gray-900 font-display uppercase tracking-wider">
            Notable Trades
          </h2>
          <Link to="/trades" className="text-xs text-accent-blue hover:underline font-medium">
            View All &rarr;
          </Link>
        </div>
        {loading ? (
          <SkeletonRows count={5} />
        ) : recentTrades.length === 0 ? (
          <div className="px-4 py-8 text-center text-gray-400 text-xs">No trades available</div>
        ) : (
          <div className="divide-y divide-gray-100">
            {recentTrades.map((t) => (
              <Link
                key={t.trade_id}
                to={`/trades/${t.trade_id}`}
                className="flex items-center gap-4 px-4 py-2.5 hover:bg-gray-50 transition-colors"
              >
                <div className="text-xs text-gray-400 w-24 shrink-0 tabular-nums">
                  {fmtDate(t.date)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium text-gray-900 truncate">{t.description}</div>
                </div>
                <div className="hidden sm:block text-xs text-gray-500 tabular-nums shrink-0">
                  {fmtWar(t.total_trade_war)} WAR
                </div>
                {t.winner && (
                  <div className="text-xs shrink-0 w-20 text-right">
                    <span className="text-gray-900 font-semibold">{t.winner}</span>
                    <span className="text-gray-300 mx-1">/</span>
                    <span className="text-gray-400">{t.loser}</span>
                  </div>
                )}
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default Home;
