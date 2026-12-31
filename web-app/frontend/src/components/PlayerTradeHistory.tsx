import { Link } from 'react-router-dom';
import { PastTradeDetail } from '../services/api';
import TeamLogo from './TeamLogo';

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

function PlayerTradeRow({
  trade,
  playerMlbId,
}: {
  trade: PastTradeDetail;
  playerMlbId: number;
}) {
  // Put the side that acquired this player first
  const orderedSides = [...trade.sides].sort((a, b) => {
    const aHas = a.players_received.some((p) => p.mlb_id === playerMlbId);
    const bHas = b.players_received.some((p) => p.mlb_id === playerMlbId);
    if (aHas === bHas) return 0;
    return aHas ? -1 : 1;
  });

  return (
    <Link
      to={`/trades/${trade.trade_id}`}
      className="group block bg-white hover:bg-slate-50/70 transition-colors py-2.5"
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-slate-500 tabular-nums">
            {fmtDate(trade.date)}
          </span>
          {trade.has_cash && (
            <span className="text-[9.5px] font-semibold uppercase tracking-wider px-1 py-px border border-slate-300 text-slate-500">
              + Cash
            </span>
          )}
          {trade.has_ptbnl && (
            <span className="text-[9.5px] font-semibold uppercase tracking-wider px-1 py-px border border-slate-300 text-slate-500">
              PTBNL
            </span>
          )}
        </div>
        <span className="text-[11px] font-medium text-slate-400 group-hover:text-slate-900 transition-colors">
          View trade &rarr;
        </span>
      </div>

      <div
        className={`grid grid-cols-1 gap-2.5 ${
          orderedSides.length >= 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
        }`}
      >
        {orderedSides.map((side) => (
          <div key={side.team} className="min-w-0">
            <div className="flex items-center gap-1.5 mb-0.5">
              <TeamLogo team={side.team} size={14} />
              <span className="text-[11px] font-semibold text-slate-900">{side.team} received</span>
            </div>
            <div className="text-[11px] leading-relaxed text-slate-600">
              {side.players_received.map((p, idx) => (
                <span key={`${p.mlb_id ?? idx}-${p.name}`}>
                  {idx > 0 && <span className="text-slate-300">, </span>}
                  <span
                    className={
                      p.mlb_id === playerMlbId ? 'text-slate-900 font-semibold' : 'text-slate-600'
                    }
                  >
                    {p.name}
                  </span>
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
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
    <div className="divide-y divide-slate-200/80 border-t border-slate-200/80 bg-white">
      {trades.map((trade) => (
        <PlayerTradeRow key={trade.trade_id} trade={trade} playerMlbId={playerMlbId} />
      ))}
    </div>
  );
}
