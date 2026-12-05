import React from 'react';
import { formatCurrency, BALANCED_TRADE_THRESHOLD } from '../../../../utils/tradeValue';
import TeamLogo from '../../../../components/TeamLogo';

interface TradeMeterProps {
  team1Name: string;
  team2Name: string;
  team1Color: string;
  team2Color: string;
  differential: number;
}

const MAX_DIFFERENTIAL = 100_000_000;

const TradeMeter: React.FC<TradeMeterProps> = ({
  team1Name,
  team2Name,
  team1Color,
  team2Color,
  differential,
}) => {
  const absDiff = Math.abs(differential);
  const isBalanced = absDiff < BALANCED_TRADE_THRESHOLD;
  const leadingTeam = differential > 0 ? team1Name : team2Name;
  const leadingColor = differential > 0 ? team1Color : team2Color;
  const fillPct = Math.min((absDiff / MAX_DIFFERENTIAL) * 50, 50);

  return (
    <div className="bg-slate-50 border border-slate-200 px-5 py-4 w-full">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
          Net Surplus Verdict
        </div>
        <div className="text-sm tabular-nums">
          {isBalanced ? (
            <span className="text-xs font-bold text-emerald-700">
              Even Trade (&Delta; {formatCurrency(absDiff)})
            </span>
          ) : (
            <span className="text-[13px] text-slate-700">
              Favors <strong className="font-bold text-slate-900">{leadingTeam}</strong> by{' '}
              <strong className="font-bold text-slate-900">{formatCurrency(absDiff)}</strong>
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5 w-16 shrink-0">
          <TeamLogo team={team1Name} size={20} />
          <span className="text-xs font-bold text-slate-900">{team1Name}</span>
        </div>
        <div className="relative flex-1 h-2.5 rounded-sm bg-white border border-slate-200 overflow-hidden">
          <div className="absolute top-0 bottom-0 left-1/2 w-px bg-slate-400 z-10" />
          {!isBalanced && (
            <div
              className="absolute top-0 bottom-0 transition-all duration-300 ease-out"
              style={{
                left: differential > 0 ? `${50 - fillPct}%` : '50%',
                width: `${fillPct}%`,
                backgroundColor: leadingColor,
              }}
            />
          )}
        </div>
        <div className="flex items-center justify-end gap-1.5 w-16 shrink-0">
          <span className="text-xs font-bold text-slate-900">{team2Name}</span>
          <TeamLogo team={team2Name} size={20} />
        </div>
      </div>

      <div className="flex justify-between mt-1.5 px-[76px] text-[10px] text-slate-400 tabular-nums">
        <span>+{formatCurrency(MAX_DIFFERENTIAL)} {team1Name}</span>
        <span>Even ($0)</span>
        <span>+{formatCurrency(MAX_DIFFERENTIAL)} {team2Name}</span>
      </div>
    </div>
  );
};

export default TradeMeter;
