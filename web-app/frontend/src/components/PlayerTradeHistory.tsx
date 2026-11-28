import { Link } from 'react-router-dom';
import { PastTradeDetail, TradeSideDetail } from '../services/api';
import { getTeamColors } from '../utils/teamColors';

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const fmtMoney = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return `${sign}$${abs}`;
};

const fmtWar = (n: number) => Number(n ?? 0).toFixed(1);

function PlayerTradeCard({
  trade,
  playerMlbId,
}: {
  trade: PastTradeDetail;
  playerMlbId: number;
}) {
  let playerSide: TradeSideDetail | null = null;
  let otherSide: TradeSideDetail | null = null;

  for (const side of trade.sides) {
    const isOnThisSide = side.players_received.some((p) => p.mlb_id === playerMlbId);
    if (isOnThisSide) {
      playerSide = side;
    } else {
      otherSide = side;
    }
  }

  const playerData = playerSide?.players_received.find((p) => p.mlb_id === playerMlbId);
  const isWinner = playerSide?.team === trade.winner;
  const isProjected = trade.evaluation_type === 'projected';
  const displaySurplusDiff = isProjected
    ? (trade.projected_surplus_diff ?? trade.surplus_diff)
    : trade.surplus_diff;

  return (
    <Link
      to={`/trades/${trade.trade_id}`}
      className="block rounded-md border border-gray-200 bg-white hover:bg-gray-50 transition-colors p-4"
    >
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-gray-600 tabular-nums">{fmtDate(trade.date)}</span>
          {isProjected && (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
              Projected
            </span>
          )}
          {trade.has_cash && (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
              + Cash
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {trade.winner && (
            <span
              className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                isWinner
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              {isWinner ? 'W' : 'L'}
            </span>
          )}
          <span className="text-xs text-gray-500 tabular-nums">
            {fmtMoney(displaySurplusDiff)} diff
          </span>
        </div>
      </div>

      <div className="flex gap-4">
        {playerSide && (
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 mb-1">
              <div
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: getTeamColors(playerSide.team).primary }}
              />
              <span className="text-xs font-semibold text-gray-800">{playerSide.team} received</span>
            </div>
            <div className="space-y-0.5">
              {playerSide.players_received.map((p) => {
                const pWar = isProjected && p.has_projection ? (p.projected_war ?? 0) : p.war_with_team;
                return (
                  <div key={p.mlb_id} className="flex items-center gap-1.5 text-xs">
                    <span className={p.mlb_id === playerMlbId ? 'text-gray-900 font-semibold' : 'text-gray-600'}>
                      {p.name}
                    </span>
                    {pWar !== 0 && (
                      <span className="text-gray-400 font-mono text-[11px] tabular-nums">
                        {fmtWar(pWar)} WAR{isProjected ? ' proj' : ''}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="w-px bg-gray-200 self-stretch" />

        {otherSide && (
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 mb-1">
              <div
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: getTeamColors(otherSide.team).primary }}
              />
              <span className="text-xs font-semibold text-gray-800">{otherSide.team} received</span>
            </div>
            <div className="space-y-0.5">
              {otherSide.players_received.map((p) => {
                const pWar = isProjected && p.has_projection ? (p.projected_war ?? 0) : p.war_with_team;
                return (
                  <div key={p.mlb_id} className="flex items-center gap-1.5 text-xs">
                    <span className="text-gray-600">{p.name}</span>
                    {pWar !== 0 && (
                      <span className="text-gray-400 font-mono text-[11px] tabular-nums">
                        {fmtWar(pWar)} WAR{isProjected ? ' proj' : ''}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {playerData && (isProjected ? playerData.has_projection : playerData.war_with_team !== 0) && (
        <div className="mt-2.5 pt-2 border-t border-gray-100">
          <div className="flex items-center gap-2 text-xs tabular-nums">
            {isProjected ? (
              <>
                <span className="text-gray-500">Proj. WAR:</span>
                <span className="text-gray-900 font-semibold">{fmtWar(playerData.projected_war ?? 0)}</span>
                <span className="text-gray-300">|</span>
                <span className="text-gray-500">Proj. Surplus:</span>
                <span className={`font-semibold ${(playerData.projected_surplus ?? 0) >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                  {fmtMoney(playerData.projected_surplus ?? 0)}
                </span>
              </>
            ) : (
              <>
                <span className="text-gray-500">WAR w/ Club:</span>
                <span className="text-gray-900 font-semibold">{fmtWar(playerData.war_with_team)}</span>
                <span className="text-gray-300">|</span>
                <span className="text-gray-500">Salary:</span>
                <span className="text-gray-800">{fmtMoney(playerData.salary_with_team)}</span>
                <span className="text-gray-300">|</span>
                <span className="text-gray-500">Surplus:</span>
                <span className={`font-semibold ${playerData.surplus >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                  {fmtMoney(playerData.surplus)}
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </Link>
  );
}

export default function PlayerTradeHistory({
  trades,
  playerMlbId,
}: {
  trades: PastTradeDetail[];
  playerMlbId: number;
  teamColor?: string;
}) {
  if (!trades.length) return null;

  return (
    <div className="space-y-2">
      {trades.map((trade) => (
        <PlayerTradeCard key={trade.trade_id} trade={trade} playerMlbId={playerMlbId} />
      ))}
    </div>
  );
}
