import React from 'react';
import { Link } from 'react-router-dom';
import { MultiTeamTradeAnalysis, MultiTeamSideResult } from '../../../../services/api';
import { formatCurrency } from '../../../../utils/tradeValue';
import { teamDivisions } from '../../../../config/teams';
import TeamLogo from '../../../../components/TeamLogo';

interface MultiTeamValueDisplayProps {
  analysis: MultiTeamTradeAnalysis;
}

const fmtSigned = (n: number): string => {
  const abs = Math.abs(n);
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return `${sign}$${Math.round(abs)}`;
};

const fmtWar = (n: number, signed = false): string => {
  const v = Number(n || 0);
  return `${signed && v > 0 ? '+' : ''}${v.toFixed(1)}`;
};

const MultiTeamValueDisplay: React.FC<MultiTeamValueDisplayProps> = ({ analysis }) => {
  const { sides, package_gamma } = analysis;
  if (!sides || sides.length < 2) return null;

  const sortedByNet = [...sides].sort((a, b) => b.net_surplus - a.net_surplus);
  const topSide = sortedByNet[0];
  const maxAbsNet = Math.max(5_000_000, ...sides.map((s) => Math.abs(s.net_surplus)));
  const isBalanced = Math.max(...sides.map((s) => Math.abs(s.net_surplus))) < 3_000_000;

  const teamFullName = (code: string) =>
    teamDivisions[code.toLowerCase()]?.name || code.toUpperCase();

  return (
    <div className="border border-hairline bg-white">
      {/* Editorial Verdict Header */}
      <div className="px-4 py-3.5 bg-paper border-b border-hairline flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            3-Team Trade Evaluation
          </div>
          <div className="text-base font-bold text-ink mt-0.5">
            {isBalanced ? (
              'Balanced 3-Team Deal'
            ) : (
              <>
                {teamFullName(topSide.team)}{' '}
                <span className="font-mono text-gain font-semibold">
                  ({fmtSigned(topSide.net_surplus)} net)
                </span>
              </>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Net Value = Consolidated Incoming Surplus − Consolidated Outgoing Surplus
            {package_gamma ? ` (γ = ${package_gamma.toFixed(2)})` : ''}.
          </p>
        </div>

        {/* Diverging Net Surplus Bar Strip */}
        <div className="w-full md:w-[340px] space-y-1.5 shrink-0">
          {sides.map((side) => {
            const pct = Math.min(50, (Math.abs(side.net_surplus) / maxAbsNet) * 50);
            const isPos = side.net_surplus >= 0;
            return (
              <div key={side.team} className="grid grid-cols-[44px,1fr,68px] items-center gap-2">
                <div className="flex items-center gap-1">
                  <TeamLogo team={side.team} size={14} />
                  <span className="text-[11px] font-mono font-semibold text-ink">
                    {side.team}
                  </span>
                </div>
                <div className="relative h-3 bg-slate-100 overflow-hidden">
                  <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-300 z-10" />
                  {pct > 0.5 && (
                    <div
                      className={`absolute top-0.5 bottom-0.5 ${
                        Math.abs(side.net_surplus) < 500_000
                          ? 'bg-slate-400'
                          : isPos
                          ? 'bg-navy-700'
                          : 'bg-loss/80'
                      }`}
                      style={
                        isPos
                          ? { left: '50%', width: `${pct}%` }
                          : { right: '50%', width: `${pct}%` }
                      }
                    />
                  )}
                </div>
                <span
                  className={`text-right text-[11px] font-mono font-semibold tabular-nums ${
                    side.net_surplus > 500_000
                      ? 'text-gain'
                      : side.net_surplus < -500_000
                      ? 'text-loss'
                      : 'text-slate-500'
                  }`}
                >
                  {fmtSigned(side.net_surplus)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3-Column Club Breakdown Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-hairline">
        {sides.map((side: MultiTeamSideResult) => {
          const rec = side.receiving;
          const snd = side.sending;
          return (
            <div key={side.team} className="p-4 flex flex-col gap-3">
              {/* Club Header */}
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-hairline">
                <div className="flex items-center gap-2 min-w-0">
                  <TeamLogo team={side.team} size={20} />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-ink truncate">
                      {teamFullName(side.team)}
                    </div>
                    <div className="text-[10.5px] font-mono text-slate-500 tabular-nums">
                      {fmtWar(side.net_war, true)} WAR · Payroll {fmtSigned(side.net_salary)}
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="text-[9.5px] font-sans uppercase tracking-wider text-slate-400">
                    Net
                  </div>
                  <div
                    className={`text-sm font-bold ${
                      side.net_surplus > 500_000
                        ? 'text-gain'
                        : side.net_surplus < -500_000
                        ? 'text-loss'
                        : 'text-slate-600'
                    }`}
                  >
                    {fmtSigned(side.net_surplus)}
                  </div>
                </div>
              </div>

              {/* Acquires */}
              <div>
                <div className="flex items-baseline justify-between mb-1.5">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 font-semibold">
                    Acquires ({rec.assets.length})
                  </span>
                  <span className="text-xs font-mono font-semibold text-ink tabular-nums">
                    {formatCurrency(rec.consolidated_surplus)}
                  </span>
                </div>
                {(rec.assets.length === 0 && (rec.cash_received ?? 0) === 0) ? (
                  <p className="text-[11px] text-slate-400 italic">No incoming assets yet</p>
                ) : (
                  <div className="space-y-1">
                    {rec.assets.map((a, idx) => {
                      const href =
                        a.type === 'prospect'
                          ? a.mlbam_id
                            ? `/players/${a.mlbam_id}`
                            : a.prospect_id
                            ? `/prospects/${a.prospect_id}`
                            : null
                          : `/players/${a.mlbam_id || a.id}`;
                      return (
                        <div
                          key={`${a.id}-${idx}`}
                          className="flex items-baseline justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0 truncate">
                            {href ? (
                              <Link
                                to={href}
                                className="font-medium text-navy-700 hover:underline"
                              >
                                {a.name}
                              </Link>
                            ) : (
                              <span className="font-medium text-ink">{a.name}</span>
                            )}
                            {a.team && (
                              <span className="ml-1.5 text-[10px] font-mono text-slate-400">
                                from {a.team}
                              </span>
                            )}
                          </div>
                          <span
                            className={`font-mono text-[11px] tabular-nums shrink-0 ${
                              a.trade_value >= 0 ? 'text-ink' : 'text-loss'
                            }`}
                          >
                            {formatCurrency(a.trade_value)}
                          </span>
                        </div>
                      );
                    })}
                    {(rec.cash_received ?? 0) > 0 && (
                      <div className="flex items-baseline justify-between gap-2 text-xs text-slate-600">
                        <span>Cash received</span>
                        <span className="font-mono text-[11px] text-gain tabular-nums">
                          +{formatCurrency(rec.cash_received ?? 0)}
                        </span>
                      </div>
                    )}
                    {Math.abs(rec.consolidation_penalty) >= 100_000 && (
                      <div className="flex items-baseline justify-between gap-2 text-[11px] text-slate-400 pt-1 border-t border-hairline/60">
                        <span>Package consolidation</span>
                        <span className="font-mono tabular-nums">
                          {fmtSigned(rec.consolidation_penalty)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Sends Summary */}
              <div className="pt-2 border-t border-hairline/70 mt-auto">
                <div className="flex items-baseline justify-between text-[11px] text-slate-500">
                  <span>
                    Sends {snd.assets.length} {snd.assets.length === 1 ? 'asset' : 'assets'}
                    {(snd.cash_received ?? 0) > 0 ? ` + ${formatCurrency(snd.cash_received ?? 0)} cash` : ''}
                  </span>
                  <span className="font-mono font-medium text-slate-700 tabular-nums">
                    {formatCurrency(snd.consolidated_surplus)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="px-4 py-2 bg-paper border-t border-hairline flex justify-end">
        <span className="text-[11px] font-mono text-slate-400 select-none">
          baseballvalues.com &middot; @bbvalues
        </span>
      </div>
    </div>
  );
};

export default MultiTeamValueDisplay;
