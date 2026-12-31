import React, { useMemo, useState } from 'react';
import { PlayerStats } from '../../../services/api';

const fmtDollar = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const abs = Math.abs(v);
  const prefix = v < 0 ? '-' : signed && v > 0 ? '+' : '';
  if (abs >= 1_000_000) return `${prefix}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${prefix}$${(abs / 1_000).toFixed(0)}K`;
  return `${prefix}$${abs.toFixed(0)}`;
};

const shortMobileStatus = (status: string | null | undefined): string => {
  if (!status) return '—';
  const s = status.trim();
  const l = s.toLowerCase();
  if (l.includes('super 2')) return 'Arb-1*';
  if (l.includes('player opt')) return 'Pl. Opt';
  if (l.includes('team opt') || l.includes('club opt')) return 'Tm. Opt';
  if (l.includes('mutual opt')) return 'Mut. Opt';
  if (l.includes('vesting opt')) return 'Vst. Opt';
  if (l.includes('opt-out') || l.includes('opt out')) return 'Opt-Out';
  if (l === 'free agent') return 'FA';
  return s;
};

export interface ContractSurplusCardProps {
  currentYear: number;
  faProbable?: number | null;
  faLatest?: number | null;
  yearsControl?: number | null;
  tradeValue?: number | null;
  tradeValueP10?: number | null;
  tradeValueP50?: number | null;
  tradeValueP90?: number | null;
  prospectAdj?: number | null;
  projections: PlayerStats['projections'];
}

const ContractSurplusCard: React.FC<ContractSurplusCardProps> = ({
  currentYear,
  faProbable,
  faLatest,
  yearsControl,
  tradeValue,
  tradeValueP10,
  tradeValueP50,
  tradeValueP90,
  prospectAdj,
  projections,
}) => {
  const [showMath, setShowMath] = useState(false);

  const yrsCtrl = yearsControl ?? 0;
  const startYear =
    projections.some((p) => p.year === currentYear + 1) &&
    !projections.some(
      (p) => p.year === currentYear && (p.value?.salary_cost ?? 0) > 0 && (p.value?.production_value ?? 0) > 0
    )
      ? currentYear + 1
      : currentYear;
  const ctrlEndYear = startYear + yrsCtrl - 1;

  const primaryRows = useMemo(
    () =>
      projections
        .filter((p) => p.year >= startYear && p.year <= ctrlEndYear)
        .sort((a, b) => a.year - b.year),
    [projections, startYear, ctrlEndYear]
  );

  const tailRows = useMemo(
    () =>
      projections
        .filter((p) => p.year > ctrlEndYear && Math.abs(p.value?.annual_surplus ?? 0) >= 50_000)
        .sort((a, b) => a.year - b.year),
    [projections, ctrlEndYear]
  );

  const totals = useMemo(() => {
    let war = 0;
    let rawProd = 0;
    let varOptAdj = 0;
    let discAdj = 0;
    let riskAdj = 0;
    let effProd = 0;
    let effSal = 0;
    let surp = 0;
    let hasBreakdown = false;

    for (const r of primaryRows) {
      war += (r.hitting?.war_bat ?? 0) + (r.pitching?.war_pit ?? 0);
      const v = r.value;
      if (v) {
        if (v.raw_production_value != null) hasBreakdown = true;
        rawProd += v.raw_production_value ?? v.production_value ?? 0;
        varOptAdj += v.tv_variance_opt_adj ?? 0;
        discAdj += v.tv_discount_adj ?? 0;
        riskAdj += v.tv_risk_adj ?? 0;
        effProd += v.production_value ?? 0;
        effSal += v.salary_cost ?? 0;
        surp += v.annual_surplus ?? 0;
      }
    }

    let tailProd = 0;
    let tailSal = 0;
    let tailSurp = 0;
    for (const r of tailRows) {
      const v = r.value;
      if (v) {
        tailProd += v.production_value ?? 0;
        tailSal += v.salary_cost ?? 0;
        tailSurp += v.annual_surplus ?? 0;
      }
    }

    return {
      war,
      rawProd,
      discRisk: varOptAdj + discAdj + riskAdj,
      totalEffProd: effProd + tailProd,
      totalEffSal: effSal + tailSal,
      totalSurp: surp + tailSurp,
      tailProd,
      tailSal,
      tailSurp,
      hasBreakdown,
    };
  }, [primaryRows, tailRows]);

  if (primaryRows.length === 0) return null;

  const prosAdjVal = prospectAdj ?? 0;
  const hasProspBlend = Math.abs(prosAdjVal) >= 50_000;

  // Monte Carlo range bar math (inside collapsible Valuation Math drawer)
  const hasRange = tradeValueP10 != null && tradeValueP90 != null && tradeValueP90 > tradeValueP10 && tradeValue != null;
  const lo = hasRange ? Math.min(tradeValueP10!, tradeValue!, 0) : 0;
  const hi = hasRange ? Math.max(tradeValueP90!, tradeValue!, 0) : 1;
  const span = Math.max(hi - lo, 1_000_000);
  const toPct = (v: number) => Math.max(0, Math.min(100, ((v - lo) / span) * 100));

  return (
    <div className="bg-white border border-slate-200/90 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Card Header */}
      <div className="px-3.5 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-[13px] font-bold uppercase tracking-wider text-slate-900">
            Contract &amp; Surplus Value
          </h2>
          <span className="text-[11.5px] text-slate-500 tabular-nums">
            {yrsCtrl} {yrsCtrl === 1 ? 'season' : 'seasons'}
            {faProbable ? ` · Proj. FA ${faProbable}` : ''}
            {faLatest && faProbable && faLatest > faProbable ? ` (Deal thru ${faLatest - 1})` : ''}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowMath((v) => !v)}
          aria-expanded={showMath}
          className="h-7 px-2.5 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11.5px] font-semibold text-slate-700 inline-flex items-center gap-1 transition-colors"
        >
          <span>Valuation Math &amp; Risk Range</span>
          <span className="text-[10px] text-slate-500">{showMath ? '▴' : '▾'}</span>
        </button>
      </div>

      {/* Ruthless 6-Column Default Table (Fits 100% on 390px with ZERO horizontal scroll) */}
      <div className="w-full overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[12px] text-slate-900 tabular-nums">
          <thead>
            <tr className="bg-slate-800 text-[10.5px] uppercase tracking-wider text-slate-100">
              <th className="px-2 md:px-3 py-2 text-left font-semibold whitespace-nowrap">Year</th>
              <th className="px-1.5 md:px-3 py-2 text-left font-semibold whitespace-nowrap">Status</th>
              <th className="px-1.5 md:px-3 py-2 text-right font-semibold whitespace-nowrap">WAR</th>
              {showMath && totals.hasBreakdown && (
                <th className="px-1.5 md:px-3 py-2 text-right font-semibold whitespace-nowrap">Disc/Risk</th>
              )}
              <th className="px-1.5 md:px-3 py-2 text-right font-semibold whitespace-nowrap">Prod $</th>
              <th className="px-1.5 md:px-3 py-2 text-right font-semibold whitespace-nowrap">Sal $</th>
              <th className="px-2 md:px-3 py-2 text-right font-semibold whitespace-nowrap">Surplus</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/80">
            {primaryRows.map((row, idx) => {
              const rowWar = (row.hitting?.war_bat ?? 0) + (row.pitching?.war_pit ?? 0);
              const v = row.value;
              const surp = v?.annual_surplus ?? 0;
              const pvAndRisk =
                (v?.tv_variance_opt_adj ?? 0) +
                (v?.tv_discount_adj ?? 0) +
                (v?.tv_risk_adj ?? 0);
              return (
                <tr
                  key={row.year}
                  className={`${idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'} hover:bg-blue-50/40 transition-colors`}
                >
                  <td className="px-2 md:px-3 py-1.5 font-semibold text-slate-900 whitespace-nowrap">
                    {row.year}
                  </td>
                  <td className="px-1.5 md:px-3 py-1.5 text-slate-700 whitespace-nowrap">
                    <span className="md:hidden">{shortMobileStatus(row.status)}</span>
                    <span className="hidden md:inline">{row.status || '—'}</span>
                  </td>
                  <td className="px-1.5 md:px-3 py-1.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                    {rowWar.toFixed(1)}
                  </td>
                  {showMath && totals.hasBreakdown && (
                    <td className="px-1.5 md:px-3 py-1.5 text-right text-slate-600 whitespace-nowrap">
                      {Math.abs(pvAndRisk) >= 50_000 ? fmtDollar(pvAndRisk, true) : '—'}
                    </td>
                  )}
                  <td className="px-1.5 md:px-3 py-1.5 text-right text-slate-900 whitespace-nowrap">
                    {fmtDollar(v?.production_value)}
                  </td>
                  <td className="px-1.5 md:px-3 py-1.5 text-right text-slate-900 whitespace-nowrap">
                    {fmtDollar(v?.salary_cost)}
                  </td>
                  <td
                    className={`px-2 md:px-3 py-1.5 text-right font-semibold whitespace-nowrap ${
                      surp >= 0 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {fmtDollar(surp, true)}
                  </td>
                </tr>
              );
            })}
            {tailRows.length > 0 && Math.abs(totals.tailSurp) >= 50_000 && (
              <tr className="bg-amber-50/50 text-slate-700">
                <td colSpan={2} className="px-2 md:px-3 py-1.5 text-[11px] font-medium whitespace-nowrap">
                  Option Tail ({tailRows[0].year}
                  {tailRows.length > 1 ? `–${tailRows[tailRows.length - 1].year}` : ''})
                </td>
                <td className="px-1.5 md:px-3 py-1.5 text-right">—</td>
                {showMath && totals.hasBreakdown && <td className="px-1.5 md:px-3 py-1.5 text-right">—</td>}
                <td className="px-1.5 md:px-3 py-1.5 text-right">{fmtDollar(totals.tailProd)}</td>
                <td className="px-1.5 md:px-3 py-1.5 text-right">{fmtDollar(totals.tailSal)}</td>
                <td
                  className={`px-2 md:px-3 py-1.5 text-right font-semibold ${
                    totals.tailSurp >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {fmtDollar(totals.tailSurp, true)}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="bg-slate-100 border-t-2 border-slate-300 font-semibold text-slate-900">
              <td colSpan={2} className="px-2 md:px-3 py-2 text-[11px] uppercase tracking-wider text-slate-800 whitespace-nowrap">
                Control Total ({yrsCtrl}y)
              </td>
              <td className="px-1.5 md:px-3 py-2 text-right font-bold whitespace-nowrap">
                {totals.war.toFixed(1)}
              </td>
              {showMath && totals.hasBreakdown && (
                <td className="px-1.5 md:px-3 py-2 text-right text-slate-700 whitespace-nowrap">
                  {fmtDollar(totals.discRisk, true)}
                </td>
              )}
              <td className="px-1.5 md:px-3 py-2 text-right whitespace-nowrap">
                {fmtDollar(totals.totalEffProd)}
              </td>
              <td className="px-1.5 md:px-3 py-2 text-right whitespace-nowrap">
                {fmtDollar(totals.totalEffSal)}
              </td>
              <td
                className={`px-2 md:px-3 py-2 text-right font-bold whitespace-nowrap ${
                  totals.totalSurp >= 0 ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {fmtDollar(totals.totalSurp, true)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Progressive Disclosure Drawer: Monte Carlo P10/P50/P90 + Value Bridge */}
      {showMath && (
        <div className="px-3.5 py-3 bg-slate-50 border-t border-slate-200 grid grid-cols-1 md:grid-cols-12 gap-4 items-center text-[12px] tabular-nums">
          {hasRange && (
            <div className="md:col-span-7">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                Monte Carlo Outcome Range (P10 – P90)
              </div>
              <div className="relative h-5 flex items-center">
                <div className="w-full h-2 rounded-full bg-slate-200 relative overflow-hidden">
                  <div
                    className="absolute top-0 bottom-0 bg-slate-500/70 rounded-full"
                    style={{
                      left: `${toPct(tradeValueP10!)}%`,
                      width: `${Math.max(2, toPct(tradeValueP90!) - toPct(tradeValueP10!))}%`,
                    }}
                  />
                </div>
                {lo < 0 && hi > 0 && (
                  <div
                    aria-hidden="true"
                    className="absolute top-0.5 bottom-0.5 w-px bg-slate-400"
                    style={{ left: `${toPct(0)}%` }}
                  />
                )}
                <div
                  aria-hidden="true"
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#0F1E36] ring-2 ring-white shadow-sm"
                  style={{ left: `${toPct(tradeValue!)}%` }}
                />
              </div>
              <div className="mt-1 grid grid-cols-3 text-[11.5px]">
                <div>
                  <span className="text-slate-500">P10: </span>
                  <span className={`font-semibold ${tradeValueP10! >= 0 ? 'text-slate-800' : 'text-red-600'}`}>
                    {fmtDollar(tradeValueP10, true)}
                  </span>
                </div>
                <div className="text-center">
                  <span className="text-slate-500">P50: </span>
                  <span className="font-semibold text-slate-900">
                    {fmtDollar(tradeValueP50 ?? tradeValue, true)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-500">P90: </span>
                  <span className={`font-semibold ${tradeValueP90! >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {fmtDollar(tradeValueP90, true)}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className={`${hasRange ? 'md:col-span-5 md:border-l md:border-slate-200 md:pl-4' : 'md:col-span-12'} space-y-1`}>
            <div className="flex justify-between text-slate-700">
              <span>Prod $ (PV &amp; risk adj.)</span>
              <span className="font-semibold text-slate-900">{fmtDollar(totals.totalEffProd)}</span>
            </div>
            <div className="flex justify-between text-slate-700">
              <span>Remaining Salary Cost</span>
              <span className="font-semibold text-slate-900">&minus;{fmtDollar(totals.totalEffSal)}</span>
            </div>
            {hasProspBlend && (
              <div className="flex justify-between text-slate-700">
                <span>Prospect Value Blend</span>
                <span className="font-semibold text-slate-900">{fmtDollar(prosAdjVal, true)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1 border-t border-slate-300 font-bold text-slate-900">
              <span>Trade Value</span>
              <span className={(tradeValue ?? totals.totalSurp) >= 0 ? 'text-emerald-700' : 'text-red-600'}>
                {fmtDollar(tradeValue ?? totals.totalSurp, true)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ContractSurplusCard;
