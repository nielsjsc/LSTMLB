import React from 'react';
import { Link } from 'react-router-dom';
import { TradeAnalysis, TradeAsset, TradeSideAnalysis } from '../../../../services/api';
import { CURRENT_YEAR } from '../../../../config';
import { getTeamColors } from '../../../../utils/teamColors';
import { formatCurrency, formatRange, getPositionBadgeClasses } from '../../../../utils/tradeValue';
import TradeMeter from '../TradeMeter/TradeMeter';
import ControlYears from '../ControlYears/ControlYears';
import InfoTooltip from '../../../../components/InfoTooltip';
import TeamLogo from '../../../../components/TeamLogo';

interface ValueDisplayProps {
  analysis: TradeAnalysis;
  team1Name: string;
  team2Name: string;
}

const ValueDisplay: React.FC<ValueDisplayProps> = ({ analysis, team1Name, team2Name }) => {
  const { side_a, side_b } = analysis;
  // Positive differential => team1Name (side_a) leads; TradeMeter renders team1Name on the left,
  // so pass -tradeDifferential or flip bar direction? Wait: in TradeMeter, left = team1Name, right = team2Name!
  // Let's keep TradeMeter intuitive: team1Name is on the left, team2Name is on the right!
  const tradeDifferential = side_a.consolidated_surplus - side_b.consolidated_surplus;

  const team1Colors = getTeamColors(team1Name);
  const team2Colors = getTeamColors(team2Name);

  const renderRow = (asset: TradeAsset) => {
    const isProspect = asset.type === 'prospect';
    const isPositive = asset.trade_value >= 0;
    const linkTarget = isProspect
      ? asset.mlbam_id
        ? `/players/${asset.mlbam_id}`
        : `/prospects/${asset.prospect_id || asset.id}`
      : `/players/${asset.mlbam_id || asset.fg_id || asset.id}`;
    const rangeLabel = formatRange(asset.trade_value_p10, asset.trade_value_p90);

    return (
      <tr key={`${asset.type}-${asset.id}-${asset.name}`} className="border-b border-slate-100 last:border-0">
        <td className="px-3.5 py-2.5 align-top">
          <div className="flex items-start gap-2">
            {asset.position && (
              <span
                className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${getPositionBadgeClasses(
                  asset.position
                )}`}
              >
                {asset.position}
              </span>
            )}
            <div className="min-w-0">
              <Link
                to={linkTarget}
                className="text-xs font-semibold text-accent-blue hover:underline truncate block"
              >
                {asset.name}
              </Link>
              <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                {isProspect
                  ? `Prospect${asset.fv ? ` · FV ${asset.fv}` : ''}${asset.level ? ` · ${asset.level}` : ''}`
                  : `${asset.control_war.toFixed(1)} Ctrl WAR`}
              </p>
            </div>
          </div>
        </td>
        <td className="px-2 py-2.5 align-top">
          {!isProspect ? (
            <ControlYears
              currentYear={CURRENT_YEAR}
              yearsControl={asset.years_control}
              probableFaYear={asset.probable_fa_year}
              faYear={asset.fa_year}
              projections={asset.projections ?? []}
            />
          ) : (
            <span className="text-[11px] text-slate-400">6+ yrs MiLB/Pre-Arb</span>
          )}
        </td>
        <td className="px-2 py-2.5 text-right align-top tabular-nums text-xs text-slate-700">
          {!isProspect ? formatCurrency(asset.control_production_value) : '—'}
        </td>
        <td className="px-2 py-2.5 text-right align-top tabular-nums text-xs text-slate-600">
          {!isProspect ? formatCurrency(asset.control_salary_cost) : '—'}
        </td>
        <td className="px-3.5 py-2.5 text-right align-top tabular-nums">
          <div className={`text-xs font-bold ${isPositive ? 'text-gain' : 'text-loss'}`}>
            {formatCurrency(asset.trade_value)}
          </div>
          {rangeLabel && (
            <div className="text-[10px] text-slate-400 mt-0.5 whitespace-nowrap" title="10th – 90th percentile surplus">
              {rangeLabel}
            </div>
          )}
        </td>
      </tr>
    );
  };

  const renderTeamTable = (side: TradeSideAnalysis, teamName: string) => {
    const hasConsolidationAdj = Math.abs(side.consolidation_penalty) >= 50_000;
    const hasCash = Boolean(side.cash_received && Math.abs(side.cash_received) >= 50_000);
    const sideRange = formatRange(side.surplus_p10, side.surplus_p90);

    return (
      <div className="border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2">
            <TeamLogo team={teamName} size={18} />
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-900 font-display">
              {teamName} Return Breakdown
            </h3>
          </div>
          <span className="text-[11px] text-slate-500 tabular-nums">
            {side.assets.length} {side.assets.length === 1 ? 'asset' : 'assets'}
            {hasCash ? ' + cash' : ''}
          </span>
        </div>

        {side.assets.length === 0 && !hasCash ? (
          <div className="px-4 py-8 text-center text-xs text-slate-400">
            No assets added to {teamName}&apos;s return yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200 bg-paper/60">
                  <th className="text-left font-semibold px-3.5 py-2">Asset</th>
                  <th className="text-left font-semibold px-2 py-2">Control</th>
                  <th className="text-right font-semibold px-2 py-2">Prod</th>
                  <th className="text-right font-semibold px-2 py-2">Salary</th>
                  <th className="text-right font-semibold px-3.5 py-2">Surplus</th>
                </tr>
              </thead>
              <tbody>
                {side.assets.map(renderRow)}
                {hasCash && (
                  <tr className="border-b border-slate-100 last:border-0 bg-emerald-50/30">
                    <td colSpan={3} className="px-3.5 py-2 text-xs font-medium text-slate-800">
                      Cash Considerations / Salary Retention Received
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums text-xs text-gain">
                      -{formatCurrency(side.cash_received)}
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-xs font-bold text-gain">
                      +{formatCurrency(side.cash_received)}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                {hasConsolidationAdj && (
                  <tr className="bg-amber-50/50 border-t border-slate-100 text-[11px] text-slate-600">
                    <td colSpan={4} className="px-3.5 py-2 font-medium">
                      <InfoTooltip term="consolidation">
                        Roster Consolidation Discount
                      </InfoTooltip>{' '}
                      <span className="text-slate-400">
                        (Raw Sum: {formatCurrency(side.raw_surplus_sum)})
                      </span>
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums font-semibold text-amber-800">
                      {formatCurrency(side.consolidation_penalty)}
                    </td>
                  </tr>
                )}
                <tr className="bg-slate-50 border-t border-slate-200">
                  <td colSpan={2} className="px-3.5 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-700">
                    {hasConsolidationAdj ? 'Consolidated Total' : 'Package Total'}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums text-xs font-semibold text-slate-700">
                    {formatCurrency(side.control_production_value)}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums text-xs font-semibold text-slate-700">
                    {formatCurrency(side.control_salary_cost)}
                  </td>
                  <td className="px-3.5 py-2.5 text-right tabular-nums">
                    <div className="text-sm font-bold text-slate-900">
                      {formatCurrency(side.consolidated_surplus)}
                    </div>
                    {sideRange && (
                      <div className="text-[10px] text-slate-400 mt-0.5 whitespace-nowrap">
                        {sideRange}
                      </div>
                    )}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <TradeMeter
        team1Name={team1Name}
        team2Name={team2Name}
        team1Color={team1Colors.primary}
        team2Color={team2Colors.primary}
        differential={tradeDifferential}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {renderTeamTable(side_a, team1Name)}
        {renderTeamTable(side_b, team2Name)}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-1 pt-1">
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
            Control Key:
          </span>
          <Legend swatchClass="bg-slate-700 border-slate-700" label="Club control" />
          <Legend swatchClass="bg-transparent border-dashed border-amber-500" label="Option year" />
          <Legend swatchClass="bg-amber-100 border-amber-300" label="Probable FA" />
          <Legend swatchClass="bg-slate-50 border-slate-200" label="Uncontracted" />
        </div>
        <span className="text-[11px] font-mono text-slate-400 select-none">
          baseballvalues.com &middot; @bbvalues
        </span>
      </div>
    </div>
  );
};

const Legend: React.FC<{ swatchClass: string; label: string }> = ({ swatchClass, label }) => (
  <div className="flex items-center gap-1.5">
    <div className={`w-2.5 h-2.5 rounded-sm border ${swatchClass}`} />
    <span className="text-[11px] text-slate-500">{label}</span>
  </div>
);

export default ValueDisplay;
