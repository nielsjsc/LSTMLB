import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  getPastTradeDetail,
  PastTradeDetail as PastTradeDetailType,
  TradeSideDetail,
  TradePlayerDetail,
} from '../../services/api';
import { getTeamColors } from '../../utils/teamColors';

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
};

const fmtSalary = (n: number) => {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(0)}K`;
  return `$${n}`;
};

const fmtWar = (n: number) => Number(n ?? 0).toFixed(1);

const parseCashReceiver = (description: string, sides: TradeSideDetail[]): string | null => {
  const cashMatch = description.match(/and cash to ([A-Z][A-Za-z .]+?)(?:\s+for\b|\.$)/i);
  if (!cashMatch) return null;
  const receiverName = cashMatch[1].trim();
  for (const side of sides) {
    if (side.team_name === receiverName || receiverName.startsWith(side.team_name)) {
      return side.team;
    }
  }
  return null;
};

function PlayerCard({ player }: { player: TradePlayerDetail }) {
  const isProspect = !!player.prospect_fv;
  const isPureProspect = isProspect && player.seasons_with_team === 0 && player.war_with_team === 0;
  const noData = player.has_data === false;
  const linkTo = player.mlb_id ? `/players/${player.mlb_id}` : null;

  const actualYears = player.yearly_war || [];
  const lastActualYear =
    actualYears.length > 0 ? Math.max(...actualYears.map((yw) => yw.year)) : null;
  const projectedYears = (player.projected_yearly_war || []).filter((yw) => {
    if (lastActualYear != null && yw.year <= lastActualYear) return false;
    if (player.control_through != null) return yw.year <= player.control_through;
    return true;
  });

  return (
    <div className="py-3 border-b border-gray-100 last:border-b-0">
      <div className="flex items-center gap-2 mb-1 min-w-0 flex-wrap">
        {linkTo ? (
          <Link
            to={linkTo}
            className="text-[13px] font-semibold text-accent-blue hover:underline truncate"
          >
            {player.name}
          </Link>
        ) : (
          <span className="text-[13px] font-semibold text-gray-900 truncate">{player.name}</span>
        )}
        {player.prospect_fv && (
          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
            FV {player.prospect_fv}
          </span>
        )}
        {player.prospect_top_100 && (
          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 shrink-0">
            #{player.prospect_top_100} T100
          </span>
        )}
        {player.prospect_level && isPureProspect && (
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 border border-gray-200 shrink-0">
            {player.prospect_level}
          </span>
        )}
        {noData && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 shrink-0">
            Unrated
          </span>
        )}
      </div>

      {noData ? (
        <div className="text-xs text-gray-400">
          No MLB service or tracked prospect grade on file.
        </div>
      ) : isPureProspect ? (
        <div className="flex items-center gap-3 text-xs text-gray-600 tabular-nums">
          {player.prospect_rank && (
            <span>
              Org Rank <strong className="text-gray-900">#{player.prospect_rank}</strong>
            </span>
          )}
          {player.prospect_value != null && player.prospect_value > 0 && (
            <span>
              Est. Value{' '}
              <strong className="text-emerald-700">{fmtSalary(player.prospect_value)}</strong>
            </span>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 tabular-nums">
            <span>
              WAR w/ Club <strong className="text-gray-900">{fmtWar(player.war_with_team)}</strong>
            </span>
            <span>
              Seasons <strong className="text-gray-900">{player.seasons_with_team}</strong>
            </span>
            {player.salary_with_team != null && player.salary_with_team > 0 && (
              <span>
                Salary Paid{' '}
                <strong className="text-gray-800">{fmtSalary(player.salary_with_team)}</strong>
              </span>
            )}
          </div>

          {(actualYears.length > 0 || projectedYears.length > 0) && (
            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
              {actualYears.map((yw) => (
                <span
                  key={yw.year}
                  className="text-[10px] px-1.5 py-0.5 rounded font-mono tabular-nums bg-gray-100 text-gray-800 border border-gray-200"
                >
                  {yw.year}: {yw.war > 0 ? '+' : ''}
                  {yw.war}
                </span>
              ))}

              {projectedYears.length > 0 && actualYears.length > 0 && (
                <span className="text-[10px] text-gray-300 mx-0.5">|</span>
              )}

              {projectedYears.map((yw) => (
                <span
                  key={`proj-${yw.year}`}
                  className="text-[10px] px-1.5 py-0.5 rounded font-mono tabular-nums border border-dashed border-gray-300 text-gray-500 bg-[#FAF9F6]"
                  title="Projected remaining control WAR"
                >
                  {yw.year}p: {yw.war > 0 ? '+' : ''}
                  {yw.war}
                </span>
              ))}
            </div>
          )}

          {!player.still_on_team && player.departure_year && (
            <div className="mt-1 text-[11px] text-gray-400">
              Departed club after {player.departure_year - 1}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function SidePanel({ side, receivedCash }: { side: TradeSideDetail; receivedCash: boolean }) {
  const colors = getTeamColors(side.team);
  const sortedPlayers = [...side.players_received].sort((a, b) => {
    const aPure = !!a.prospect_fv && a.seasons_with_team === 0 && a.war_with_team === 0;
    const bPure = !!b.prospect_fv && b.seasons_with_team === 0 && b.war_with_team === 0;
    if (aPure !== bPure) return aPure ? 1 : -1;
    if (aPure && bPure) return (b.prospect_value ?? 0) - (a.prospect_value ?? 0);
    return b.war_with_team - a.war_with_team;
  });

  return (
    <div className="bg-white rounded-md border border-gray-200 shadow-card overflow-hidden flex flex-col">
      <div
        className="px-4 py-3 bg-gray-50 border-b border-gray-200 flex items-center justify-between"
        style={{ borderTop: `3px solid ${colors.primary}` }}
      >
        <div>
          <h3 className="text-sm font-bold text-gray-900 font-display uppercase tracking-wide">
            {side.team_name}
          </h3>
          <p className="text-[11px] text-gray-500">
            Acquired {side.players_received.length}{' '}
            {side.players_received.length === 1 ? 'player' : 'players'}
            {receivedCash ? ' + cash' : ''}
          </p>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-[10px] uppercase tracking-wider text-gray-400">Realized WAR</div>
          <div className="text-base font-bold text-gray-900">{fmtWar(side.total_war)}</div>
        </div>
      </div>

      <div className="px-4 py-1 flex-1">
        {sortedPlayers.map((p) => (
          <PlayerCard key={`${p.mlb_id}-${p.name}`} player={p} />
        ))}
        {receivedCash && (
          <div className="py-2.5 flex items-center gap-2 text-xs text-amber-800 font-medium">
            <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 font-mono text-[10px]">
              $
            </span>
            <span>Cash considerations received</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function TradeDetail() {
  const { tradeId } = useParams<{ tradeId: string }>();
  const navigate = useNavigate();
  const [trade, setTrade] = useState<PastTradeDetailType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!tradeId) return;
    setLoading(true);
    getPastTradeDetail(Number(tradeId))
      .then((res) => {
        setTrade(res);
        document.title = `${res.sides.map((s) => s.team).join(' / ')} Trade (${res.date}) | BaseballValues`;
      })
      .catch(() => setError('Trade not found'))
      .finally(() => setLoading(false));
  }, [tradeId]);

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[60vh]">
        <div className="w-6 h-6 border-2 border-gray-200 border-t-navy-700 rounded-full animate-spin" />
      </div>
    );
  }

  if (error || !trade) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center">
        <h2 className="text-lg font-bold text-gray-900 mb-2">Trade Not Found</h2>
        <p className="text-gray-500 text-sm mb-4">{error || 'This trade could not be loaded.'}</p>
        <Link to="/trades" className="text-accent-blue hover:underline text-sm font-medium">
          &larr; Return to Historical Trades
        </Link>
      </div>
    );
  }

  const cashReceiver = trade.has_cash ? parseCashReceiver(trade.description, trade.sides) : null;

  const sortedSides = [...trade.sides].sort((a, b) => {
    if (a.team === trade.winner) return -1;
    if (b.team === trade.winner) return 1;
    return 0;
  });

  const warAdv = (sortedSides[0]?.total_war ?? 0) - (sortedSides[1]?.total_war ?? 0);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7">
      <button
        onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/trades'))}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-900 mb-5 transition-colors"
      >
        <span>&larr;</span> Back to Trade History
      </button>

      {/* Trade Summary Banner */}
      <div className="bg-white rounded-md border border-gray-200 shadow-card p-5 mb-5">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <span className="text-xs font-semibold text-gray-800">{fmtDate(trade.date)}</span>
          {trade.has_ptbnl && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 border border-gray-200">
              PTBNL
            </span>
          )}
          {trade.n_teams > 2 && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
              {trade.n_teams}-Club Deal
            </span>
          )}
        </div>

        <p className="text-sm text-gray-700 leading-relaxed mb-4 max-w-4xl">{trade.description}</p>

        <div className="grid grid-cols-3 gap-4 pt-3.5 border-t border-gray-100">
          <div>
            <div className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">
              {trade.evaluation_confidence === 'early'
                ? 'Early Leader'
                : trade.evaluation_confidence === 'maturing'
                ? 'Current Leader'
                : 'Trade Winner'}
            </div>
            <div className="text-sm sm:text-base font-bold text-gray-900 mt-0.5">
              {trade.winner_name || 'Even'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">
              WAR Differential
            </div>
            <div className="text-sm sm:text-base font-bold text-emerald-700 tabular-nums mt-0.5">
              +{warAdv.toFixed(1)} WAR
            </div>
          </div>
          <div>
            <div className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">
              Combined Trade WAR
            </div>
            <div className="text-sm sm:text-base font-bold text-gray-900 tabular-nums mt-0.5">
              {fmtWar(trade.total_trade_war)} WAR
            </div>
          </div>
        </div>
      </div>

      {/* Side-by-Side Breakdown Cards */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          sortedSides.length >= 3 ? 'lg:grid-cols-3' : 'md:grid-cols-2'
        }`}
      >
        {sortedSides.map((side) => (
          <SidePanel
            key={side.team}
            side={side}
            receivedCash={cashReceiver === side.team}
          />
        ))}
      </div>
    </div>
  );
}
