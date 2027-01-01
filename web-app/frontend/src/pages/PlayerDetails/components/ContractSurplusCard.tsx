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
  if (l.startsWith('opt blk') || l.startsWith('team opt (') || l.startsWith('cond.') || l.includes('/')) return s;
  if (l.includes('voidable')) return 'Void. Opt-Out';
  if (l.includes('injury cond')) return 'Inj. Opt';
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
  clauseSummary?: string | null;
  projections: PlayerStats['projections'];
  onRevalue?: () => void;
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
  clauseSummary,
  projections,
  onRevalue,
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
        .filter((p) => {
          if (p.year < startYear || p.year > ctrlEndYear) return false;
          // Exclude <1% conditional award extension years (e.g. Julio 2038-39 2-MVP tier)
          // from Control Total so they don't inflate guaranteed/base totals.
          const ds = (p as any).display_status as string | null | undefined;
          const alive = p.value?.control_alive_prob ?? 1;
          if (ds && ds.startsWith('Cond.') && alive < 0.01) return false;
          return true;
        })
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
    let nomProd = 0;
    let nomSal = 0;
    let surp = 0;
    let hasBreakdown = false;
    let anyProjectedSal = false;

    for (const r of primaryRows) {
      war += (r.hitting?.war_bat ?? 0) + (r.pitching?.war_pit ?? 0);
      const v = r.value;
      if (v) {
        if (v.raw_production_value != null) hasBreakdown = true;
        if (v.salary_is_projected) anyProjectedSal = true;
        const rp = v.raw_production_value ?? v.production_value ?? 0;
        const rs = v.raw_salary_cost ?? v.salary_cost ?? 0;
        rawProd += rp;
        nomProd += rp;
        nomSal += rs;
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
    let tailNomProd = 0;
    let tailNomSal = 0;
    let tailSurp = 0;
    for (const r of tailRows) {
      const v = r.value;
      if (v) {
        if (v.salary_is_projected) anyProjectedSal = true;
        tailProd += v.production_value ?? 0;
        tailSal += v.salary_cost ?? 0;
        tailNomProd += v.raw_production_value ?? v.production_value ?? 0;
        tailNomSal += v.raw_salary_cost ?? v.salary_cost ?? 0;
        tailSurp += v.annual_surplus ?? 0;
      }
    }

    const totalNomProd = nomProd + tailNomProd;
    const totalNomSal = nomSal + tailNomSal;
    const totalNomSurp = totalNomProd - totalNomSal;
    const totalEffProd = effProd + tailProd;
    const totalEffSal = effSal + tailSal;
    const totalEffSurp = surp + tailSurp;

    return {
      war,
      rawProd,
      discRisk: varOptAdj + discAdj + riskAdj,
      totalEffProd,
      totalEffSal,
      totalEffSurp,
      totalNomProd,
      totalNomSal,
      totalNomSurp,
      tailProd,
      tailSal,
      tailNomProd,
      tailNomSal,
      tailNomSurp: tailNomProd - tailNomSal,
      tailSurp,
      hasBreakdown,
      anyProjectedSal,
    };
  }, [primaryRows, tailRows]);

  if (primaryRows.length === 0) return null;

  const prosAdjVal = prospectAdj ?? 0;
  const hasProspBlend = Math.abs(prosAdjVal) >= 50_000;

  const hasRange = tradeValueP10 != null && tradeValueP90 != null && tradeValueP90 > tradeValueP10 && tradeValue != null;
  const lo = hasRange ? Math.min(tradeValueP10!, tradeValue!, 0) : 0;
  const hi = hasRange ? Math.max(tradeValueP90!, tradeValue!, 0) : 1;
  const span = Math.max(hi - lo, 1_000_000);
  const toPct = (v: number) => Math.max(0, Math.min(100, ((v - lo) / span) * 100));

  const showDiscCol = showMath && totals.hasBreakdown;

  return (
    <div className="bg-white">
      {/* Unboxed Section Header */}
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-[13px] font-bold text-slate-900 tracking-tight">
            Contract &amp; Surplus
          </h2>
          <span className="text-[11px] text-slate-500 tabular-nums">
            {yrsCtrl} {yrsCtrl === 1 ? 'season' : 'seasons'}
            {faProbable ? ` · Proj. FA ${faProbable}` : ''}
            {faLatest && faProbable && faLatest > faProbable ? ` (Deal thru ${faLatest - 1})` : ''}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {onRevalue && (
            <button
              type="button"
              onClick={onRevalue}
              data-umami-event="revalue-player-open"
              className="text-[11px] font-semibold text-slate-800 hover:text-slate-950 hover:underline transition-colors"
            >
              Revalue &rarr;
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowMath((v) => !v)}
            aria-expanded={showMath}
            className="text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:underline inline-flex items-center gap-1 transition-colors"
          >
            <span>Valuation Math &amp; Risk Range</span>
            <span className="text-[10px] text-slate-400">{showMath ? '▴' : '▾'}</span>
          </button>
        </div>
      </div>

      {clauseSummary && (
        <p className="mb-2.5 text-[11px] leading-snug text-slate-500">
          {clauseSummary}
        </p>
      )}

      {/* Natural Compact Width Table (Fits 100% on 390px with ZERO horizontal scroll) */}
      <div className="w-full overflow-x-auto">
        <table
          className={`w-full md:w-auto ${
            showDiscCol ? 'md:min-w-[560px] md:max-w-[660px]' : 'md:min-w-[500px] md:max-w-[580px]'
          } border-separate border-spacing-0 text-[10.5px] md:text-[11px] leading-tight text-slate-900 tabular-nums`}
        >
          <thead>
            <tr className="text-[9.5px] md:text-[10px] uppercase tracking-wider text-slate-500">
              <th className="px-1.5 md:px-2.5 py-1.5 text-left font-semibold whitespace-nowrap border-b-[1.5px] border-slate-900">Year</th>
              <th className="px-1.5 md:px-2.5 py-1.5 text-left font-semibold whitespace-nowrap border-b-[1.5px] border-slate-900">Status</th>
              <th className="px-1.5 md:px-2.5 py-1.5 text-right font-semibold whitespace-nowrap border-b-[1.5px] border-slate-900 border-r border-slate-300/90">WAR</th>
              {showDiscCol && (
                <th className="px-1.5 md:px-2.5 py-1.5 text-right font-semibold whitespace-nowrap border-b-[1.5px] border-slate-900">Disc/Risk</th>
              )}
              <th className="px-1.5 md:px-2.5 py-1.5 text-right font-semibold whitespace-nowrap border-b-[1.5px] border-slate-900">Prod $</th>
              <th className="px-1.5 md:px-2.5 py-1.5 text-right font-semibold whitespace-nowrap border-b-[1.5px] border-slate-900">Sal $</th>
              <th className="px-1.5 md:px-2.5 py-1.5 text-right font-semibold whitespace-nowrap border-b-[1.5px] border-slate-900">Surplus</th>
            </tr>
          </thead>
          <tbody>
            {primaryRows.map((row, idx) => {
              const rowWar = (row.hitting?.war_bat ?? 0) + (row.pitching?.war_pit ?? 0);
              const v = row.value;
              const nomProdRow = v?.raw_production_value ?? v?.production_value ?? 0;
              const nomSalRow = v?.raw_salary_cost ?? v?.salary_cost ?? 0;
              const nomSurpRow = nomProdRow - nomSalRow;
              const pvAndRisk =
                (v?.tv_variance_opt_adj ?? 0) +
                (v?.tv_discount_adj ?? 0) +
                (v?.tv_risk_adj ?? 0);
              return (
                <tr
                  key={row.year}
                  className={`${idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'} hover:bg-blue-50/40 transition-colors`}
                >
                  <td className="px-1.5 md:px-2.5 py-[3.5px] font-semibold text-slate-900 whitespace-nowrap border-b border-slate-200/75">
                    {row.year}
                  </td>
                  <td className="px-1.5 md:px-2.5 py-[3.5px] text-slate-700 whitespace-nowrap border-b border-slate-200/75">
                    <span className="md:hidden">{shortMobileStatus((row as any).display_status ?? row.status)}</span>
                    <span className="hidden md:inline">{(row as any).display_status || row.status || '—'}</span>
                  </td>
                  <td className="px-1.5 md:px-2.5 py-[3.5px] text-right font-semibold text-slate-900 whitespace-nowrap border-b border-slate-200/75 border-r border-slate-300/90">
                    {rowWar.toFixed(1)}
                  </td>
                  {showDiscCol && (
                    <td className="px-1.5 md:px-2.5 py-[3.5px] text-right text-slate-600 whitespace-nowrap border-b border-slate-200/75">
                      {Math.abs(pvAndRisk) >= 50_000 ? fmtDollar(pvAndRisk, true) : '—'}
                    </td>
                  )}
                  <td className="px-1.5 md:px-2.5 py-[3.5px] text-right text-slate-900 whitespace-nowrap border-b border-slate-200/75">
                    {fmtDollar(nomProdRow)}
                  </td>
                  <td className="px-1.5 md:px-2.5 py-[3.5px] text-right text-slate-900 whitespace-nowrap border-b border-slate-200/75">
                    {fmtDollar(nomSalRow)}
                    {v?.salary_is_projected && (
                      <span className="text-slate-400 ml-0.5" title="Projected salary">*</span>
                    )}
                  </td>
                  <td
                    className={`px-1.5 md:px-2.5 py-[3.5px] text-right font-semibold whitespace-nowrap border-b border-slate-200/75 ${
                      nomSurpRow >= 0 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {fmtDollar(nomSurpRow, true)}
                  </td>
                </tr>
              );
            })}
            {tailRows.length > 0 && Math.abs(totals.tailSurp) >= 50_000 && (
              <tr className="bg-amber-50/40 text-slate-700">
                <td colSpan={2} className="px-1.5 md:px-2.5 py-[3.5px] text-[10.5px] font-medium whitespace-nowrap border-b border-slate-200/75">
                  Option Tail ({tailRows[0].year}
                  {tailRows.length > 1 ? `–${tailRows[tailRows.length - 1].year}` : ''})
                </td>
                <td className="px-1.5 md:px-2.5 py-[3.5px] text-right border-b border-slate-200/75 border-r border-slate-300/90">—</td>
                {showDiscCol && <td className="px-1.5 md:px-2.5 py-[3.5px] text-right border-b border-slate-200/75">—</td>}
                <td className="px-1.5 md:px-2.5 py-[3.5px] text-right border-b border-slate-200/75">{fmtDollar(totals.tailNomProd)}</td>
                <td className="px-1.5 md:px-2.5 py-[3.5px] text-right border-b border-slate-200/75">{fmtDollar(totals.tailNomSal)}</td>
                <td
                  className={`px-1.5 md:px-2.5 py-[3.5px] text-right font-semibold border-b border-slate-200/75 ${
                    totals.tailNomSurp >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {fmtDollar(totals.tailNomSurp, true)}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="bg-slate-100/90 font-semibold text-slate-900">
              <td colSpan={2} className="px-1.5 md:px-2.5 py-1.5 text-[10px] uppercase tracking-wider text-slate-800 whitespace-nowrap border-t border-b border-slate-400/80">
                Control Total ({primaryRows.length}y)
              </td>
              <td className="px-1.5 md:px-2.5 py-1.5 text-right font-bold whitespace-nowrap border-t border-b border-slate-400/80 border-r border-slate-300/90">
                {totals.war.toFixed(1)}
              </td>
              {showDiscCol && (
                <td className="px-1.5 md:px-2.5 py-1.5 text-right text-slate-700 whitespace-nowrap border-t border-b border-slate-400/80">
                  {fmtDollar(totals.discRisk, true)}
                </td>
              )}
              <td className="px-1.5 md:px-2.5 py-1.5 text-right whitespace-nowrap border-t border-b border-slate-400/80">
                {fmtDollar(totals.totalNomProd)}
              </td>
              <td className="px-1.5 md:px-2.5 py-1.5 text-right whitespace-nowrap border-t border-b border-slate-400/80">
                {fmtDollar(totals.totalNomSal)}
                {totals.anyProjectedSal && <span className="text-slate-400 ml-0.5">*</span>}
              </td>
              <td
                className={`px-1.5 md:px-2.5 py-1.5 text-right font-bold whitespace-nowrap border-t border-b border-slate-400/80 ${
                  totals.totalNomSurp >= 0 ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {fmtDollar(totals.totalNomSurp, true)}
              </td>
            </tr>
            {tradeValue != null && Math.abs(tradeValue - totals.totalNomSurp) >= 50_000 && (
              <tr className="bg-white text-[10.5px] text-slate-600">
                <td
                  colSpan={showDiscCol ? 6 : 5}
                  className="px-1.5 md:px-2.5 py-1.5 text-right border-b border-slate-200/80 whitespace-nowrap"
                >
                  <span>PV, Risk &amp; Option Adj. ({fmtDollar(tradeValue - totals.totalNomSurp, true)})</span>
                  <span className="mx-1.5 text-slate-300">&rarr;</span>
                  <span className="font-semibold text-slate-900">Trade Value</span>
                </td>
                <td
                  className={`px-1.5 md:px-2.5 py-1.5 text-right font-bold border-b border-slate-200/80 whitespace-nowrap ${
                    tradeValue >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {fmtDollar(tradeValue, true)}
                </td>
              </tr>
            )}
          </tfoot>
        </table>
      </div>

      {totals.anyProjectedSal && (
        <div className="mt-1.5 text-[10px] text-slate-500">
          * Projected salary (arbitration / pre-arbitration estimate)
        </div>
      )}

      {/* Unboxed Collapsible Valuation Math & Risk Range Drawer */}
      {showMath && (
        <div className="mt-3 pt-3 border-t border-slate-200 max-w-[660px] grid grid-cols-1 md:grid-cols-12 gap-4 items-center text-[11px] tabular-nums">
          {hasRange && (
            <div className="md:col-span-7">
              <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Monte Carlo Outcome Range (P10 – P90)
              </div>
              <div className="relative h-4 flex items-center">
                <div className="w-full h-[5px] rounded-full bg-slate-200 relative overflow-hidden">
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
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-slate-900 ring-2 ring-white"
                  style={{ left: `${toPct(tradeValue!)}%` }}
                />
              </div>
              <div className="mt-1 grid grid-cols-3 text-[10.5px]">
                <div>
                  <span className="text-slate-500">P10 </span>
                  <span className={`font-semibold ${tradeValueP10! >= 0 ? 'text-slate-800' : 'text-red-600'}`}>
                    {fmtDollar(tradeValueP10, true)}
                  </span>
                </div>
                <div className="text-center">
                  <span className="text-slate-500">P50 </span>
                  <span className="font-semibold text-slate-900">
                    {fmtDollar(tradeValueP50 ?? tradeValue, true)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-500">P90 </span>
                  <span className={`font-semibold ${tradeValueP90! >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {fmtDollar(tradeValueP90, true)}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className={`${hasRange ? 'md:col-span-5 md:border-l md:border-slate-200 md:pl-4' : 'md:col-span-12'} space-y-1`}>
            <div className="flex justify-between text-slate-600">
              <span>Prod $ (PV &amp; risk adj.)</span>
              <span className="font-semibold text-slate-900">{fmtDollar(totals.totalEffProd)}</span>
            </div>
            {Math.abs(totals.totalNomSal - totals.totalEffSal) >= 50_000 && (
              <div className="flex justify-between text-slate-500">
                <span>Nominal Salary ({yrsCtrl}y)</span>
                <span className="font-medium text-slate-700">{fmtDollar(totals.totalNomSal)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span>PV-Adjusted Salary Cost</span>
              <span className="font-semibold text-slate-900">&minus;{fmtDollar(totals.totalEffSal)}</span>
            </div>
            {hasProspBlend && (
              <div className="flex justify-between text-slate-600">
                <span>Prospect Value Blend</span>
                <span className="font-semibold text-slate-900">{fmtDollar(prosAdjVal, true)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1 border-t border-slate-300 font-bold text-slate-900">
              <span>Trade Value</span>
              <span className={(tradeValue ?? totals.totalEffSurp) >= 0 ? 'text-emerald-700' : 'text-red-600'}>
                {fmtDollar(tradeValue ?? totals.totalEffSurp, true)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ContractSurplusCard;
