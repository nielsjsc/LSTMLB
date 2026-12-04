import React from 'react';
import { formatCurrency, BALANCED_TRADE_THRESHOLD } from '../../../../utils/tradeValue';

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
    <div className="bg-white rounded-md border border-gray-200 px-5 py-4 w-full">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">
          Net Surplus Verdict
        </div>
        <div className="text-sm tabular-nums">
          {isBalanced ? (
            <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              Even Trade (&Delta; {formatCurrency(absDiff)})
            </span>
          ) : (
            <span className="text-xs text-gray-700">
              Favors <strong className="font-bold text-gray-900">{leadingTeam}</strong> by{' '}
              <strong className="font-bold text-gray-900">{formatCurrency(absDiff)}</strong>
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span className="text-xs font-bold text-gray-800 w-10 shrink-0">{team1Name}</span>
        <div className="relative flex-1 h-2.5 rounded-sm bg-gray-100 border border-gray-200 overflow-hidden">
          <div className="absolute top-0 bottom-0 left-1/2 w-px bg-gray-400 z-10" />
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
        <span className="text-xs font-bold text-gray-800 w-10 text-right shrink-0">{team2Name}</span>
      </div>

      <div className="flex justify-between mt-1 px-[52px] text-[10px] text-gray-400 tabular-nums">
        <span>+{formatCurrency(MAX_DIFFERENTIAL)} {team1Name}</span>
        <span>Even ($0)</span>
        <span>+{formatCurrency(MAX_DIFFERENTIAL)} {team2Name}</span>
      </div>
    </div>
  );
};

export default TradeMeter;
