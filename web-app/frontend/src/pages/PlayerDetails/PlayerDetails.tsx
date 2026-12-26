import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  getPlayerDetails,
  getTradeValueHistory,
  getPlayerTransactions,
  getPlayerInfo,
  getPlayerPastTrades,
  getPlayerMiLBStats,
  getPlayerTeamSplits,
  getPlayerFieldingStats,
  PlayerStats,
} from '../../services/api';
import type {
  TradeValuePoint,
  Transaction,
  PlayerInfo,
  PastTradeDetail,
  MiLBStatsResponse,
  MlbTeamSplitsResponse,
  ProspectDetailHistory,
  FieldingStat,
} from '../../services/api';
import { CURRENT_YEAR, MAX_PROJECTION_YEARS } from '../../config';
import { teamDivisions } from '../../config/teams';
import {
  CombinedHittingTable,
  CombinedPitchingTable,
  CombinedFieldingTable,
} from '../../components/Tables';
import { getTeamColors, getTeamName } from '../../utils/teamColors';
import TradeValueChart from '../../components/TradeValueChart';
import TransactionHistory from '../../components/TransactionHistory';
import PlayerBioSection from '../../components/PlayerBioSection';
import PlayerTradeHistory from '../../components/PlayerTradeHistory';
import PlayerCompareModal from '../../components/PlayerCompareModal';
import InfoTooltip from '../../components/InfoTooltip';
import TeamLogo from '../../components/TeamLogo';
import MiLBStatsTable from '../../components/MiLBStatsTable';
import TableSkeleton from '../../components/TableSkeleton';
import { trackEvent } from '../../utils/analytics';

// ─── Formatters ──────────────────────────────────────────────
const fmt = {
  dollar: (v: number | null | undefined, signed = false) => {
    if (v == null || isNaN(v)) return '—';
    const abs = Math.abs(v);
    const prefix = v < 0 ? '-' : signed && v > 0 ? '+' : '';
    if (abs >= 1_000_000) return `${prefix}$${(abs / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${prefix}$${(abs / 1_000).toFixed(0)}K`;
    return `${prefix}$${abs.toFixed(0)}`;
  },
  war: (v: number | null | undefined) => (v != null ? v.toFixed(1) : '—'),
};

const shortStatusLabel = (status: string | null | undefined): string => {
  if (!status) return '';
  const s = status.trim();
  const lower = s.toLowerCase();
  if (lower.includes('pre-arb') || lower.includes('pre arb')) return 'Pre';
  if (lower.includes('arb')) {
    const m = s.match(/arb\s*-?\s*(\d)/i);
    return m ? `Arb ${m[1]}` : 'Arb';
  }
  if (lower.includes('team opt') || lower.includes('club opt')) return 'Club Opt';
  if (lower.includes('opt-out') || lower.includes('opt out')) return 'Opt-Out';
  if (lower.includes('player opt')) return 'Plr Opt';
  if (lower.includes('mutual opt')) return 'Mut Opt';
  if (lower.includes('vesting opt')) return 'Vest Opt';
  if (lower.includes('option')) return 'Opt';
  if (lower.includes('signed') || lower.includes('guaranteed') || lower.includes('ext')) return 'Signed';
  if (lower === 'fa' || lower.includes('free agent')) return 'FA';
  return s.length > 8 ? s.slice(0, 7) : s;
};

const MLB_HEADSHOT_URL = (mlbId: number) =>
  `https://img.mlbstatic.com/mlb-photos/image/upload/w_213,d_people:generic:headshot:silo:current.png,q_auto:best,f_auto/v1/people/${mlbId}/headshot/67/current`;

const PlayerHeadshot: React.FC<{ mlbId: number | null; name: string }> = ({
  mlbId,
  name,
}) => {
  const [imgError, setImgError] = useState(false);

  return (
    <div className="relative w-16 sm:w-20 aspect-[79/119] rounded-sm overflow-hidden shrink-0 border border-slate-200 bg-white">
      {mlbId && !imgError ? (
        <img
          src={MLB_HEADSHOT_URL(mlbId)}
          alt={name}
          className="w-full h-full object-cover object-top"
          onError={() => setImgError(true)}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <svg className="w-10 h-10 text-slate-300" fill="currentColor" viewBox="0 0 24 24">
            <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z" />
          </svg>
        </div>
      )}
    </div>
  );
};

// ─── Contract Control Schedule + Year-by-Year Valuation ──────
const ContractValuationSection: React.FC<{
  currentYear: number;
  faEarliest?: number | null;
  faProbable?: number | null;
  faLatest?: number | null;
  yearsControl?: number | null;
  tradeValue?: number | null;
  tradeValueP10?: number | null;
  tradeValueP50?: number | null;
  tradeValueP90?: number | null;
  prospectAdj?: number | null;
  projections: PlayerStats['projections'];
  defaultTableOpen?: boolean;
}> = ({
  currentYear,
  faProbable,
  faLatest,
  yearsControl,
  tradeValue,
  prospectAdj,
  projections,
  defaultTableOpen = false,
}) => {
  const yrsCtrl = yearsControl ?? 0;
  const startYear =
    faProbable && yrsCtrl > 0
      ? Math.max(currentYear, faProbable - yrsCtrl)
      : currentYear + 1;
  const endYear = Math.max(
    startYear + yrsCtrl,
    faLatest ?? startYear,
    faProbable ?? startYear,
    startYear + 1
  );
  const years = Array.from(
    { length: Math.min(12, endYear - startYear + 1) },
    (_, i) => startYear + i
  );

  const lastCtrlYear = yrsCtrl > 0 ? startYear + yrsCtrl - 1 : currentYear - 1;

  // Separate probable control-window rows from post-opt-out / option tail rows
  const { primaryRows, tailRows } = useMemo(() => {
    const primary: PlayerStats['projections'] = [];
    const tail: PlayerStats['projections'] = [];
    for (const p of projections) {
      if (p.year < currentYear) continue;
      const alive = p.value?.control_alive_prob;
      const inProbableWindow = yrsCtrl > 0 && p.year >= startYear && p.year <= lastCtrlYear;
      const hasCurYearVal =
        p.year === currentYear &&
        (Math.abs(p.value?.production_value ?? 0) > 1000 ||
          Math.abs(p.value?.salary_cost ?? 0) > 1000);
      if (inProbableWindow || hasCurYearVal) {
        primary.push(p);
      } else if (alive != null && alive > 0.0001 && p.year > lastCtrlYear) {
        tail.push(p);
      }
    }
    primary.sort((a, b) => a.year - b.year);
    tail.sort((a, b) => a.year - b.year);
    return { primaryRows: primary, tailRows: tail };
  }, [projections, currentYear, startYear, yrsCtrl, lastCtrlYear]);

  const totals = useMemo(() => {
    let war = 0;
    let rawProd = 0;
    let durAdj = 0;
    let varOptAdj = 0;
    let discAdj = 0;
    let riskAdj = 0;
    let effProd = 0;
    let rawSal = 0;
    let effSal = 0;
    let surp = 0;
    let hasBreakdown = false;

    for (const r of primaryRows) {
      war += (r.hitting?.war_bat ?? 0) + (r.pitching?.war_pit ?? 0);
      const v = r.value;
      if (v) {
        if (v.raw_production_value != null) hasBreakdown = true;
        rawProd += v.raw_production_value ?? v.production_value ?? 0;
        durAdj += v.tv_durability_adj ?? 0;
        varOptAdj += v.tv_variance_opt_adj ?? 0;
        discAdj += v.tv_discount_adj ?? 0;
        riskAdj += v.tv_risk_adj ?? 0;
        effProd += v.production_value ?? 0;
        rawSal += v.raw_salary_cost ?? v.salary_cost ?? 0;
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

    // Net PV discounting combines production discounting and salary discounting into one line
    const salDisc = effSal - rawSal; // <= 0 when future salary is discounted
    const netPvAdj = discAdj - salDisc;
    // Combined Risk, Variance & Contract Options (including any post-opt-out tail)
    const riskAndOptAdj = varOptAdj + riskAdj + tailSurp;
    const rawSurplus = rawProd - rawSal;
    const totalEffProd = effProd + tailProd;
    const totalEffSal = effSal + tailSal;
    const totalSurp = surp + tailSurp;
    const hasDurability = Math.abs(durAdj) >= 50_000;

    return {
      war,
      rawProd,
      rawSal,
      rawSurplus,
      durAdj,
      netPvAdj,
      riskAndOptAdj,
      varOptAdj,
      discAdj,
      riskAdj,
      effProd,
      effSal,
      surp,
      tailProd,
      tailSal,
      tailSurp,
      totalEffProd,
      totalEffSal,
      totalSurp,
      hasBreakdown,
      hasDurability,
    };
  }, [primaryRows, tailRows]);

  const prosAdjVal = prospectAdj ?? 0;
  const hasProspectBlend = Math.abs(prosAdjVal) >= 50_000;
  const [tableOpen, setTableOpen] = useState(defaultTableOpen);

  const faProbableProj = faProbable ? projections.find((p) => p.year === faProbable) : undefined;
  const faProbableStatus = (faProbableProj?.status || '').toLowerCase();
  const hasEarlyOptOut =
    faProbable != null &&
    faLatest != null &&
    faProbable < faLatest &&
    (faProbableStatus.includes('opt-out') || faProbableStatus.includes('opt out'));
  const hasEarlyOption =
    faProbable != null &&
    faLatest != null &&
    faProbable < faLatest &&
    !hasEarlyOptOut &&
    faProbableStatus.includes('option');

  return (
    <div className="space-y-3">
      {/* Side-by-side Contract Schedule + Compact Trade Value Waterfall */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Visual Schedule Strip */}
        <div className={primaryRows.length > 0 && totals.hasBreakdown && tradeValue != null ? 'lg:col-span-7' : 'lg:col-span-12'}>
          <div className="flex flex-wrap justify-between items-baseline gap-2 mb-1.5">
            <span className="text-xs font-semibold text-slate-700 tabular-nums">
              {yrsCtrl > 0
                ? hasEarlyOptOut
                  ? `${yrsCtrl} ${yrsCtrl === 1 ? 'season' : 'seasons'} guaranteed · Opt-Out ${faProbable} (Deal through ${faLatest! - 1})`
                  : hasEarlyOption
                  ? `${yrsCtrl} ${yrsCtrl === 1 ? 'season' : 'seasons'} guaranteed · Option ${faProbable} (Deal through ${faLatest! - 1})`
                  : `${yrsCtrl} ${yrsCtrl === 1 ? 'season' : 'seasons'} remaining${
                      faProbable ? ` · Projected FA ${faProbable}` : ''
                    }`
                : 'Free Agent'}
            </span>
            <div className="flex items-center gap-2.5 text-[10px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-navy-700 inline-block" />
                Controlled
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-slate-100 border border-dashed border-slate-500 inline-block" />
                Option
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-amber-100 border border-amber-400 inline-block" />
                FA
              </span>
            </div>
          </div>

          <div className="relative">
            <div className="overflow-x-auto pb-1 snap-x snap-mandatory md:snap-none">
              <div
                className="flex md:grid gap-1.5 md:gap-1 md:min-w-[380px] pr-6 md:pr-0"
                style={{ gridTemplateColumns: `repeat(${years.length}, minmax(0, 1fr))` }}
              >
                {years.map((yr) => {
                  const isControlled = yr < startYear + yrsCtrl;
                  const isFaProbable = yr === faProbable;
                  const proj = projections.find((p) => p.year === yr);
                  const rawStatus = proj?.status || '';
                  const rawLower = rawStatus.toLowerCase();
                  const isOptOut = rawLower.includes('opt-out') || rawLower.includes('opt out');
                  const isOption = isOptOut || rawLower.includes('option');
                  const shortLabel = isOption
                    ? shortStatusLabel(rawStatus)
                    : isFaProbable && !isControlled
                    ? 'FA'
                    : shortStatusLabel(rawStatus);
                  // Display nominal contract/projected salary on the schedule strip
                  const nominalSalary = proj?.value?.raw_salary_cost ?? proj?.value?.salary_cost;
                  const showSalary =
                    (isControlled || isOption) &&
                    nominalSalary != null &&
                    nominalSalary > 0;

                  let barClass = 'bg-slate-100 border-slate-200 text-slate-400';
                  if (isFaProbable && isOption) {
                    barClass = 'bg-amber-100 border-amber-500 border-dashed text-amber-900';
                  } else if (isControlled && isOption && yr > startYear) {
                    barClass = 'bg-slate-100 border-slate-500 border-dashed text-slate-700';
                  } else if (isControlled) {
                    barClass = 'bg-navy-700 border-navy-700 text-white';
                  } else if (isFaProbable) {
                    barClass = 'bg-amber-100 border-amber-400 text-amber-900';
                  } else if (isOption) {
                    barClass = 'bg-slate-50 border-slate-400 border-dashed text-slate-600';
                  }

                  return (
                    <div key={yr} className="flex flex-col items-center gap-0.5 min-w-0 shrink-0 w-[62px] md:w-auto snap-start">
                      <div
                        className={`w-full h-5 rounded-xs border flex items-center justify-center text-[10px] font-semibold px-0.5 truncate ${barClass}`}
                        title={`${yr}${rawStatus ? ` · ${rawStatus}` : ''}${
                          isFaProbable && isOption ? ' (Probable FA)' : ''
                        }${
                          showSalary
                            ? ` · ${isOption ? 'Option' : 'Est.'} Salary ${fmt.dollar(nominalSalary)}`
                            : ''
                        }`}
                      >
                        {shortLabel || (isControlled ? 'Ctrl' : '')}
                      </div>
                      <span className="text-[10px] font-mono text-slate-600 tabular-nums">
                        {yr}
                      </span>
                      {showSalary && (
                        <span className="text-[10px] text-slate-400 tabular-nums leading-none">
                          {fmt.dollar(nominalSalary)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div
              aria-hidden="true"
              className="md:hidden pointer-events-none absolute top-0 right-0 bottom-0 w-6 bg-gradient-to-l from-white/95 to-transparent"
            />
          </div>

          {primaryRows.length > 0 && (
            <button
              onClick={() => {
              const next = !tableOpen;
              if (next) trackEvent('player_tab_switch', { tab: 'contract_table' });
              setTableOpen(next);
            }}
              className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-accent-blue hover:text-navy-700 transition-colors"
            >
              <span>
                {tableOpen
                  ? 'Hide year-by-year table'
                  : `Year-by-year breakdown (${primaryRows.length}y)`}
              </span>
              <svg
                className={`w-3 h-3 transition-transform duration-150 ${tableOpen ? 'rotate-180' : ''}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
          )}
        </div>

        {/* Right: Clear Exact-Arithmetic Trade Value Build */}
        {primaryRows.length > 0 && totals.hasBreakdown && tradeValue != null && (() => {
          const hasNonTenderOrOpt = primaryRows.some(
            (r) => r.value?.control_alive_prob != null && r.value.control_alive_prob < 0.99
          );
          const salGap = totals.rawSal - totals.totalEffSal;
          const prodGap = totals.rawProd - totals.totalEffProd;
          return (
            <div className="lg:col-span-5 border border-slate-200 rounded-sm bg-slate-50/50 px-3 py-2.5 text-[11px] tabular-nums">
              <div className="pb-1.5 mb-1.5 border-b border-slate-200">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-700">
                  Trade Value Build
                </span>
              </div>

              <div className="space-y-1.5">
                <div>
                  <div className="flex justify-between items-baseline gap-2">
                    <span className="text-slate-700">
                      <InfoTooltip term="production_value">
                        Expected On-Field Value ({yrsCtrl}y &middot; {totals.war.toFixed(1)} WAR)
                      </InfoTooltip>
                    </span>
                    <span className="font-mono font-medium text-slate-900 shrink-0">
                      {fmt.dollar(totals.totalEffProd)}
                    </span>
                  </div>
                  {Math.abs(prodGap) >= 500_000 && (
                    <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
                      {fmt.dollar(totals.rawProd)} nominal &middot; PV &amp; risk adjusted
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex justify-between items-baseline gap-2">
                    <span className="text-slate-700">
                      <InfoTooltip term="salary_cost">
                        {hasNonTenderOrOpt ? 'Expected Salary / Arb' : 'Expected Contract Cost'}
                      </InfoTooltip>
                    </span>
                    <span className="font-mono text-slate-700 shrink-0">
                      {totals.totalEffSal > 0 ? `-${fmt.dollar(totals.totalEffSal)}` : fmt.dollar(0)}
                    </span>
                  </div>
                  {salGap >= 500_000 && (
                    <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
                      of {fmt.dollar(totals.rawSal)} scheduled &middot;{' '}
                      {hasNonTenderOrOpt ? 'non-tender / option adj.' : 'PV discounted'}
                    </div>
                  )}
                </div>

                {hasProspectBlend && (
                  <div className="flex justify-between items-baseline gap-2">
                    <span className="text-slate-500">
                      <InfoTooltip term="tv_prospect_adj">Prospect Value Blend</InfoTooltip>
                    </span>
                    <span className="font-mono text-slate-600 shrink-0">
                      {fmt.dollar(prosAdjVal, true)}
                    </span>
                  </div>
                )}

                <div className="flex justify-between items-baseline pt-1.5 mt-1 border-t border-slate-300 font-bold">
                  <span className="text-slate-900">
                    <InfoTooltip term="trade_value">Trade Value</InfoTooltip>
                  </span>
                  <span
                    className={`font-mono text-xs ${
                      tradeValue >= 0 ? 'text-gain' : 'text-loss'
                    }`}
                  >
                    {fmt.dollar(tradeValue, true)}
                  </span>
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Expandable Year-by-Year Control Valuation Table */}
      {primaryRows.length > 0 && tableOpen && (
        <div className="overflow-x-auto border-t border-slate-200 pt-2">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="px-2.5 py-2 text-left font-semibold">Year</th>
                    <th className="px-2.5 py-2 text-right font-semibold">Age</th>
                    <th className="px-2.5 py-2 text-left font-semibold">Status</th>
                    <th className="px-2.5 py-2 text-right font-semibold">WAR</th>
                    {totals.hasBreakdown && (
                      <>
                        <th className="px-2.5 py-2 text-right font-semibold">
                          <InfoTooltip term="raw_production_value">Proj Value</InfoTooltip>
                        </th>
                        <th className="px-2.5 py-2 text-right font-semibold">
                          <InfoTooltip term="tv_discount_adj">Disc &amp; Risk</InfoTooltip>
                        </th>
                      </>
                    )}
                    <th className="px-2.5 py-2 text-right font-semibold">
                      <InfoTooltip term="production_value">Adj Value</InfoTooltip>
                    </th>
                    <th className="px-2.5 py-2 text-right font-semibold">
                      <InfoTooltip term="salary_cost">Adj Cost</InfoTooltip>
                    </th>
                    <th className="px-2.5 py-2 text-right font-semibold">
                      <InfoTooltip term="annual_surplus">Net Value</InfoTooltip>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {primaryRows.map((row, idx) => {
                    const rowWar = (row.hitting?.war_bat ?? 0) + (row.pitching?.war_pit ?? 0);
                    const v = row.value;
                    const surp = v?.annual_surplus ?? 0;
                    const alivePct =
                      v?.control_alive_prob != null && v.control_alive_prob < 0.995
                        ? Math.round(v.control_alive_prob * 100)
                        : null;
                    const nomSal = v?.raw_salary_cost;
                    const pvAndRisk =
                      (v?.tv_variance_opt_adj ?? 0) +
                      (v?.tv_discount_adj ?? 0) +
                      (v?.tv_risk_adj ?? 0);
                    return (
                      <tr
                        key={row.year}
                        className={`hover:bg-slate-50 transition-colors ${
                          idx % 2 === 1 ? 'bg-slate-50/40' : 'bg-white'
                        }`}
                      >
                        <td className="px-2.5 py-1.5 font-semibold text-slate-900">{row.year}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-600">
                          {row.age ? Math.round(row.age) : '—'}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[11px] whitespace-nowrap">
                          {row.status || '—'}
                          {alivePct != null && (
                            <span
                              className="ml-1 text-[10px] text-slate-400"
                              title={`Club control probability in ${row.year}: ${alivePct}%`}
                            >
                              ({alivePct}%)
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-semibold text-slate-900">
                          {rowWar.toFixed(1)}
                        </td>
                        {totals.hasBreakdown && (
                          <>
                            <td className="px-2.5 py-1.5 text-right text-slate-600">
                              {fmt.dollar(v?.raw_production_value ?? v?.production_value)}
                            </td>
                            <td
                              className="px-2.5 py-1.5 text-right text-slate-500"
                              title={`Future-Year Discounting: ${fmt.dollar(v?.tv_discount_adj ?? 0, true)} · Risk & Options: ${fmt.dollar((v?.tv_risk_adj ?? 0) + (v?.tv_variance_opt_adj ?? 0), true)}`}
                            >
                              {Math.abs(pvAndRisk) >= 50_000 ? fmt.dollar(pvAndRisk, true) : '—'}
                            </td>
                          </>
                        )}
                        <td className="px-2.5 py-1.5 text-right font-medium text-slate-800">
                          {fmt.dollar(v?.production_value)}
                        </td>
                        <td
                          className="px-2.5 py-1.5 text-right text-slate-600"
                          title={
                            nomSal != null && Math.abs(nomSal - (v?.salary_cost ?? 0)) >= 50_000
                              ? `Scheduled salary: ${fmt.dollar(nomSal)}`
                              : undefined
                          }
                        >
                          {fmt.dollar(v?.salary_cost)}
                        </td>
                        <td
                          className={`px-2.5 py-1.5 text-right font-semibold ${
                            surp >= 0 ? 'text-gain' : 'text-loss'
                          }`}
                        >
                          {fmt.dollar(surp, true)}
                        </td>
                      </tr>
                    );
                  })}
                  {tailRows.length > 0 && Math.abs(totals.tailSurp) >= 50_000 && (
                    <tr className="bg-amber-50/30 text-slate-500">
                      <td colSpan={3} className="px-2.5 py-1.5 text-[11px] font-medium">
                        Option / Opt-Out Tail ({tailRows[0].year}
                        {tailRows.length > 1 ? `–${tailRows[tailRows.length - 1].year}` : ''})
                      </td>
                      <td className="px-2.5 py-1.5 text-right">—</td>
                      {totals.hasBreakdown && (
                        <>
                          <td className="px-2.5 py-1.5 text-right">—</td>
                          <td className="px-2.5 py-1.5 text-right">—</td>
                        </>
                      )}
                      <td className="px-2.5 py-1.5 text-right">{fmt.dollar(totals.tailProd)}</td>
                      <td className="px-2.5 py-1.5 text-right">{fmt.dollar(totals.tailSal)}</td>
                      <td
                        className={`px-2.5 py-1.5 text-right font-semibold ${
                          totals.tailSurp >= 0 ? 'text-gain' : 'text-loss'
                        }`}
                      >
                        {fmt.dollar(totals.tailSurp, true)}
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-300 font-bold text-slate-900 tabular-nums">
                    <td colSpan={3} className="px-2.5 py-2 text-[11px] uppercase tracking-wider text-slate-600">
                      Control Total ({yrsCtrl}y)
                    </td>
                    <td className="px-2.5 py-2 text-right">{totals.war.toFixed(1)}</td>
                    {totals.hasBreakdown && (
                      <>
                        <td className="px-2.5 py-2 text-right">{fmt.dollar(totals.rawProd)}</td>
                        <td className="px-2.5 py-2 text-right text-slate-600">
                          {fmt.dollar(totals.varOptAdj + totals.discAdj + totals.riskAdj, true)}
                        </td>
                      </>
                    )}
                    <td className="px-2.5 py-2 text-right">{fmt.dollar(totals.totalEffProd)}</td>
                    <td
                      className="px-2.5 py-2 text-right"
                      title={
                        Math.abs(totals.rawSal - totals.totalEffSal) >= 50_000
                          ? `Scheduled salary (${yrsCtrl}y): ${fmt.dollar(totals.rawSal)}`
                          : undefined
                      }
                    >
                      {fmt.dollar(totals.totalEffSal)}
                    </td>
                    <td
                      className={`px-2.5 py-2 text-right ${
                        totals.totalSurp >= 0 ? 'text-gain' : 'text-loss'
                      }`}
                    >
                      {fmt.dollar(totals.totalSurp, true)}
                    </td>
                  </tr>
                  {hasProspectBlend && tradeValue != null && (
                    <>
                      <tr className="bg-white border-t border-slate-200 text-slate-600 tabular-nums">
                        <td
                          colSpan={totals.hasBreakdown ? 8 : 6}
                          className="px-2.5 py-1.5 text-[11px] font-medium"
                        >
                          <InfoTooltip term="tv_prospect_adj">Prospect Value Blend</InfoTooltip>
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-semibold text-slate-800">
                          {fmt.dollar(prosAdjVal, true)}
                        </td>
                      </tr>
                      <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900 tabular-nums">
                        <td
                          colSpan={totals.hasBreakdown ? 8 : 6}
                          className="px-2.5 py-2 text-[11px] uppercase tracking-wider"
                        >
                          Total Trade Value
                        </td>
                        <td
                          className={`px-2.5 py-2 text-right ${
                            tradeValue >= 0 ? 'text-gain' : 'text-loss'
                          }`}
                        >
                          {fmt.dollar(tradeValue, true)}
                        </td>
                      </tr>
                    </>
                  )}
                </tfoot>
              </table>
        </div>
      )}
    </div>
  );
};

// ─── Flat Editorial Collapsible Section ──────────────────────
const CollapsibleSection: React.FC<{
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, subtitle, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section>
      <button
        onClick={() => {
          const next = !open;
          if (next) trackEvent('player_tab_switch', { tab: title });
          setOpen(next);
        }}
        className="w-full py-1.5 flex items-center justify-between border-t-2 border-navy-700 hover:bg-slate-50/70 transition-colors text-left"
      >
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900 font-display">
            {title}
          </h2>
          {subtitle && (
            <span className="text-xs text-slate-400 font-normal hidden sm:inline">
              {subtitle}
            </span>
          )}
        </div>
        <svg
          className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && <div className="pt-2">{children}</div>}
    </section>
  );
};

// ─── Prospect Scouting Grades (Monochrome Editorial) ─────────
const fvColor = (fv: string) => {
  const n = parseInt(fv);
  if (n >= 60) return 'text-slate-900 font-bold';
  if (n >= 50) return 'text-slate-800 font-semibold';
  return 'text-slate-600 font-medium';
};

const gradeColor = (grade: string | null | undefined) => {
  if (!grade) return 'text-slate-400';
  const n = parseInt(grade);
  if (isNaN(n)) return 'text-slate-500';
  if (n >= 60) return 'text-slate-900 font-bold';
  if (n >= 50) return 'text-slate-700 font-semibold';
  return 'text-slate-500';
};

const GradeBar: React.FC<{ label: string; grade: string | null | undefined }> = ({
  label,
  grade,
}) => {
  const value = grade ? parseInt(grade) : 0;
  const pct = Math.min(100, Math.max(0, ((value - 20) / 60) * 100));
  return (
    <div className="flex items-center gap-3">
      <span className="w-24 text-xs text-slate-600 text-right">{label}</span>
      <div className="flex-1 h-1.5 bg-slate-100 rounded-xs overflow-hidden">
        <div
          className="h-full rounded-xs transition-all"
          style={{
            width: `${pct}%`,
            backgroundColor: value >= 60 ? '#0F172A' : value >= 50 ? '#64748B' : '#CBD5E1',
          }}
        />
      </div>
      <span className={`w-10 text-xs font-mono text-right tabular-nums ${gradeColor(grade)}`}>
        {grade ?? '—'}
      </span>
    </div>
  );
};

// ─── Compact Top Scouting Profile (for Prospect-Influenced Players) ──
const MiniScoutingProfile: React.FC<{
  prospectData: NonNullable<PlayerStats['prospectData']>;
}> = ({ prospectData }) => {
  const tools = prospectData.tools ?? {};
  const history = prospectData.history ?? [];
  const { fv, is_pitcher } = prospectData;
  if (fv == null && history.length === 0) return null;
  // History is newest-first; pick the most recent scouting list entry (e.g. 2026)
  const latest = history[0];
  const latestYear = latest?.year;

  const toolItems = is_pitcher
    ? [
        { label: 'FB', val: latest?.fastball ?? tools.fastball },
        { label: 'SL', val: latest?.slider ?? tools.slider },
        { label: 'CB', val: latest?.curve ?? tools.curve },
        { label: 'CH', val: latest?.changeup ?? tools.changeup },
        { label: 'CMD', val: latest?.command ?? tools.command },
      ]
    : [
        { label: 'Hit', val: latest?.hit ?? tools.hit },
        { label: 'Game', val: latest?.game_power ?? tools.game_power },
        { label: 'Raw', val: latest?.raw_power ?? tools.raw_power },
        { label: 'Spd', val: latest?.speed ?? tools.speed },
      ];
  const activeTools = toolItems.filter((t) => t.val != null && String(t.val).trim() !== '');

  return (
    <div className="border border-slate-200 rounded-sm bg-slate-50/60 px-3 py-2 text-[11px] tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-slate-700">
          <span className="text-[10px] font-bold uppercase tracking-wider text-navy-700">
            {latestYear ? `${latestYear} ` : ''}Prospect
          </span>
          <span className="font-mono font-bold text-slate-900">FV {latest?.fv ?? fv}</span>
          {latest?.top_100 != null ? (
            <span className="font-mono font-semibold text-slate-900">#{latest.top_100} OVR</span>
          ) : (
            latest?.org_rank != null && (
              <span className="font-mono font-semibold text-slate-700">#{latest.org_rank} Org</span>
            )
          )}
          {latest?.trade_value != null && (
            <span className="font-mono text-slate-600">List {fmt.dollar(latest.trade_value)}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          {activeTools.length > 0 && (
            <span className="text-slate-600 font-mono">
              {activeTools.map((t, i) => (
                <React.Fragment key={t.label}>
                  {i > 0 && <span className="text-slate-300 mx-1">·</span>}
                  <span className="text-slate-400">{t.label}</span>{' '}
                  <span className={gradeColor(t.val)}>{t.val}</span>
                </React.Fragment>
              ))}
            </span>
          )}
          {history.length > 1 && (
            <a
              href="#sec-milb"
              className="text-[10px] font-semibold text-accent-blue hover:text-navy-700"
            >
              History &darr;
            </a>
          )}
        </div>
      </div>
    </div>
  );
};

const ProspectProfile: React.FC<{
  prospectData: NonNullable<PlayerStats['prospectData']>;
}> = ({ prospectData }) => {
  const tools = prospectData.tools ?? {};
  const history = prospectData.history ?? [];
  const { fv, is_pitcher } = prospectData;
  if (fv == null && history.length === 0) {
    return (
      <div className="py-3 text-xs text-slate-500">
        Minor league player — no Top-30 scouting grades on file. See Minor League statistics and trade history below.
      </div>
    );
  }
  const latest = history[0];
  const years = history.map((h) => h.year).sort((a, b) => a - b);
  const yearLabel = years.length === 0 ? '—' : years.length === 1 ? `${years[0]}` : `${years[0]}–${years[years.length - 1]}`;

  return (
    <div className="py-3 space-y-6">
      <div className="flex items-center gap-6 flex-wrap pb-4 border-b border-slate-100">
        <div>
          <span className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold block">
            Future Value
          </span>
          <span className={`text-xl font-bold font-mono ${fvColor(fv)}`}>{fv}</span>
        </div>
        {latest?.top_100 && (
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold block">
              Top 100
            </span>
            <span className="text-xl font-bold font-mono text-slate-900">#{latest.top_100}</span>
          </div>
        )}
        {latest?.org_rank && (
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold block">
              Org Rank
            </span>
            <span className="text-xl font-bold font-mono text-slate-900">#{latest.org_rank}</span>
          </div>
        )}
        <div>
          <span className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold block">
            Tracked
          </span>
          <span className="text-sm font-semibold text-slate-700 tabular-nums">{yearLabel}</span>
        </div>
      </div>

      <div>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-3">
          {is_pitcher ? 'Scouting Pitch Grades (20–80)' : 'Scouting Tool Grades (20–80)'}
        </h3>
        <div className="space-y-2 max-w-md">
          {is_pitcher ? (
            <>
              <GradeBar label="Fastball" grade={tools.fastball} />
              <GradeBar label="Slider" grade={tools.slider} />
              <GradeBar label="Curveball" grade={tools.curve} />
              <GradeBar label="Changeup" grade={tools.changeup} />
              <GradeBar label="Command" grade={tools.command} />
            </>
          ) : (
            <>
              <GradeBar label="Hit" grade={tools.hit} />
              <GradeBar label="Game Power" grade={tools.game_power} />
              <GradeBar label="Raw Power" grade={tools.raw_power} />
              <GradeBar label="Speed" grade={tools.speed} />
            </>
          )}
        </div>
      </div>

      {history.length > 1 && (
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
            Annual Scouting History
          </h3>
          <div className="overflow-x-auto border-t border-slate-200">
            <table className="min-w-full border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] text-slate-500 uppercase tracking-wider">
                  <th className="px-2.5 py-2 text-left font-semibold">Year</th>
                  <th className="px-2.5 py-2 text-left font-semibold">Org</th>
                  <th className="px-2.5 py-2 text-right font-semibold">FV</th>
                  <th className="px-2.5 py-2 text-right font-semibold">T100</th>
                  <th className="px-2.5 py-2 text-right font-semibold">Org#</th>
                  <th className="px-2.5 py-2 text-right font-semibold">Value</th>
                  {is_pitcher ? (
                    <>
                      <th className="px-2.5 py-2 text-right font-semibold">FB</th>
                      <th className="px-2.5 py-2 text-right font-semibold">SL</th>
                      <th className="px-2.5 py-2 text-right font-semibold">CB</th>
                      <th className="px-2.5 py-2 text-right font-semibold">CH</th>
                      <th className="px-2.5 py-2 text-right font-semibold">CMD</th>
                    </>
                  ) : (
                    <>
                      <th className="px-2.5 py-2 text-right font-semibold">Hit</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Game</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Raw</th>
                      <th className="px-2.5 py-2 text-right font-semibold">Spd</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((h: ProspectDetailHistory) => (
                  <tr key={h.year} className="text-xs even:bg-slate-50/40">
                    <td className="px-2.5 py-1.5 font-semibold text-slate-900 tabular-nums">{h.year}</td>
                    <td className="px-2.5 py-1.5 text-slate-600">{h.org}</td>
                    <td className={`px-2.5 py-1.5 text-right font-mono font-bold ${fvColor(h.fv)}`}>
                      {h.fv}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-slate-700 tabular-nums">
                      {h.top_100 ? `#${h.top_100}` : '—'}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-slate-600 tabular-nums">
                      {h.org_rank ? `#${h.org_rank}` : '—'}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {h.trade_value != null ? `$${(h.trade_value / 1_000_000).toFixed(1)}M` : '—'}
                    </td>
                    {is_pitcher ? (
                      <>
                        <td className={`px-2.5 py-1.5 text-right font-mono ${gradeColor(h.fastball)}`}>{h.fastball ?? '—'}</td>
                        <td className={`px-2.5 py-1.5 text-right font-mono ${gradeColor(h.slider)}`}>{h.slider ?? '—'}</td>
                        <td className={`px-2.5 py-1.5 text-right font-mono ${gradeColor(h.curve)}`}>{h.curve ?? '—'}</td>
                        <td className={`px-2.5 py-1.5 text-right font-mono ${gradeColor(h.changeup)}`}>{h.changeup ?? '—'}</td>
                        <td className={`px-2.5 py-1.5 text-right font-mono ${gradeColor(h.command)}`}>{h.command ?? '—'}</td>
                      </>
                    ) : (
                      <>
                        <td className={`px-2.5 py-1.5 text-right font-mono ${gradeColor(h.hit)}`}>{h.hit ?? '—'}</td>
                        <td className={`px-2.5 py-1.5 text-right font-mono ${gradeColor(h.game_power)}`}>{h.game_power ?? '—'}</td>
                        <td className={`px-2.5 py-1.5 text-right font-mono ${gradeColor(h.raw_power)}`}>{h.raw_power ?? '—'}</td>
                        <td className={`px-2.5 py-1.5 text-right font-mono ${gradeColor(h.speed)}`}>{h.speed ?? '—'}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

// ─── Loading Skeleton ────────────────────────────────────────
const PlayerPageSkeleton = () => (
  <div className="bg-white animate-pulse">
    <div className="bg-slate-50 border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <div className="h-3 w-20 bg-slate-200 rounded mb-5" />
        <div className="flex items-start gap-5">
          <div className="w-24 aspect-[79/119] bg-slate-200 rounded-sm shrink-0" />
          <div className="flex-1 space-y-3">
            <div className="h-3 w-52 bg-slate-200 rounded" />
            <div className="h-8 w-64 bg-slate-200 rounded" />
            <div className="h-3 w-96 max-w-full bg-slate-200 rounded" />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-5 pt-4 border-t border-slate-200">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="space-y-2">
                  <div className="h-2.5 w-20 bg-slate-200 rounded" />
                  <div className="h-7 w-24 bg-slate-200 rounded" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      <TableSkeleton rows={8} cols={8} />
    </div>
  </div>
);

// ─── Main Player Details Page ────────────────────────────────
const PlayerDetails: React.FC = () => {
  const { playerId } = useParams<{ playerId: string }>();
  const navigate = useNavigate();
  const [player, setPlayer] = useState<PlayerStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tradeHistory, setTradeHistory] = useState<TradeValuePoint[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [playerInfo, setPlayerInfo] = useState<PlayerInfo | null>(null);
  const [pastTrades, setPastTrades] = useState<PastTradeDetail[]>([]);
  const [milbStats, setMilbStats] = useState<MiLBStatsResponse | null>(null);
  const [teamSplits, setTeamSplits] = useState<MlbTeamSplitsResponse | null>(null);
  const [fieldingStats, setFieldingStats] = useState<FieldingStat[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'overview' | 'contract' | 'stats' | 'projections' | 'history'>('overview');

  useEffect(() => {
    setMobileTab('overview');
  }, [playerId]);

  useEffect(() => {
    const fetchPlayer = async () => {
      if (!playerId) return;
      setLoading(true);
      try {
        const data = await getPlayerDetails(parseInt(playerId));
        setPlayer(data);
        document.title = `${data.name} — Contract & Trade Value | BaseballValues`;
        setError(null);
      } catch {
        setError('Failed to load player profile');
      } finally {
        setLoading(false);
      }
    };
    fetchPlayer();
  }, [playerId]);

  useEffect(() => {
    const id = player?.mlbam_id ?? (playerId ? parseInt(playerId) : null);
    if (id == null) return;
    getTradeValueHistory(id, { granularity: 'daily' })
      .then(setTradeHistory)
      .catch(() => setTradeHistory([]));
    getPlayerTransactions(id).then(setTransactions).catch(() => setTransactions([]));
    getPlayerInfo(id).then(setPlayerInfo).catch(() => setPlayerInfo(null));
    getPlayerPastTrades(id).then((r) => setPastTrades(r.trades)).catch(() => setPastTrades([]));
    getPlayerMiLBStats(id).then(setMilbStats).catch(() => setMilbStats(null));
    getPlayerTeamSplits(id).then(setTeamSplits).catch(() => setTeamSplits(null));
    getPlayerFieldingStats(id).then(setFieldingStats).catch(() => setFieldingStats([]));
  }, [player?.mlbam_id, playerId]);

  const isHistorical = player?.isHistorical === true;
  const histMeta = player?.historicalMeta;

  const cur = isHistorical
    ? player?.projections[player.projections.length - 1]
    : player?.projections.find((p) => p.year === CURRENT_YEAR) ?? player?.projections[0];
  const team = cur?.team ?? player?.team ?? '';
  const colors = getTeamColors(team);
  const teamName = getTeamName(team);

  // Show at least MAX_PROJECTION_YEARS, or extend through the player's full control window
  const maxProjectionYear = Math.max(
    CURRENT_YEAR + MAX_PROJECTION_YEARS,
    cur?.value?.control_through ?? CURRENT_YEAR + MAX_PROJECTION_YEARS
  );

  const hasPitching = player?.projections.some((p) => p.pitching?.war_pit != null);
  const hasHitting = player?.projections.some((p) => p.hitting?.war_bat != null);

  const isPrimarilyPitcher =
    hasPitching &&
    (player?.position === 'P' ||
      player?.position === 'SP' ||
      player?.position === 'RP' ||
      player?.position === 'CL' ||
      (isHistorical &&
        histMeta?.career_pit_war != null &&
        histMeta.career_pit_war > (histMeta?.career_bat_war ?? 0)));

  const hittingHasGames = player?.projections.some(
    (p) => p.hitting?.g_bat != null && p.hitting.g_bat > 0
  );
  const showHitting = hasHitting && (!isPrimarilyPitcher || hittingHasGames);
  const hittingDefaultOpen = !isPrimarilyPitcher;

  const hasCurrentHitting = isHistorical
    ? true
    : player?.projections.some((p) => p.year >= CURRENT_YEAR && p.hitting?.war_bat != null) ?? false;
  const hasCurrentPitching = isHistorical
    ? true
    : player?.projections.some((p) => p.year >= CURRENT_YEAR && p.pitching?.war_pit != null) ?? false;

  const pitchingTableData = useMemo(() => {
    if (!player) return [];
    return player.projections
      .filter(
        (p) =>
          (isHistorical || p.year <= maxProjectionYear) &&
          p.pitching?.war_pit != null &&
          (p.pitching?.g_pit ?? 0) > 0
      )
      .map((proj) => ({
        year: proj.year,
        age: proj.age,
        team: proj.team,
        status: proj.status,
        value: proj.value,
        pitching: proj.pitching!,
      }));
  }, [player, maxProjectionYear, isHistorical]);

  const hittingTableData = useMemo(() => {
    if (!player) return [];
    return player.projections
      .filter(
        (p) =>
          (isHistorical || p.year <= maxProjectionYear) &&
          p.hitting?.war_bat != null &&
          (p.hitting?.g_bat ?? 0) > 0
      )
      .map((proj) => ({
        year: proj.year,
        age: proj.age,
        team: proj.team,
        status: proj.status,
        value: proj.value,
        hitting: proj.hitting!,
      }));
  }, [player, maxProjectionYear, isHistorical]);

  const curProj = player?.projections.find((p) => p.year === CURRENT_YEAR);

  const hasCurrentBatActuals = Boolean(
    player?.currentSeasonStats?.batting &&
      player.currentSeasonStats.batting.g != null &&
      player.currentSeasonStats.batting.g > 0
  );
  const hasCurrentPitActuals = Boolean(
    player?.currentSeasonStats?.pitching &&
      player.currentSeasonStats.pitching.g != null &&
      player.currentSeasonStats.pitching.g > 0
  );

  const historicalPitchingBase = useMemo(
    () => pitchingTableData.filter((d) => (isHistorical ? d.year <= CURRENT_YEAR : d.year < CURRENT_YEAR)),
    [pitchingTableData, isHistorical]
  );
  const projectedPitching = useMemo(
    () =>
      pitchingTableData.filter((d) =>
        hasCurrentPitActuals ? d.year > CURRENT_YEAR : d.year >= CURRENT_YEAR
      ),
    [pitchingTableData, hasCurrentPitActuals]
  );
  const historicalHittingBase = useMemo(
    () => hittingTableData.filter((d) => (isHistorical ? d.year <= CURRENT_YEAR : d.year < CURRENT_YEAR)),
    [hittingTableData, isHistorical]
  );
  const projectedHitting = useMemo(
    () =>
      hittingTableData.filter((d) =>
        hasCurrentBatActuals ? d.year > CURRENT_YEAR : d.year >= CURRENT_YEAR
      ),
    [hittingTableData, hasCurrentBatActuals]
  );

  const historicalHitting = useMemo(() => {
    const base = [...historicalHittingBase];
    const bat = player?.currentSeasonStats?.batting;
    const hittingProjection = curProj?.hitting;
    if (bat && bat.g != null && bat.g > 0) {
      const batVal =
        bat.production_value != null || bat.salary_cost != null
          ? {
              production_value: bat.production_value ?? 0,
              salary_cost: bat.salary_cost ?? 0,
              annual_surplus: bat.annual_surplus ?? (bat.production_value ?? 0) - (bat.salary_cost ?? 0),
            }
          : curProj?.value ?? { production_value: 0, salary_cost: 0, annual_surplus: 0 };
      base.push({
        year: CURRENT_YEAR,
        age: curProj?.age ?? 0,
        team: bat.team ?? curProj?.team ?? '',
        status: curProj?.status ?? '',
        value: batVal as any,
        hitting: {
          g_bat: bat.g ?? 0,
          war_bat: bat.war ?? 0,
          bb_pct_bat: bat.bb_pct ?? 0,
          k_pct_bat: bat.k_pct ?? 0,
          avg: bat.avg ?? 0,
          obp: bat.obp ?? 0,
          slg: bat.slg ?? 0,
          ops: bat.ops ?? 0,
          woba: bat.woba ?? 0,
          wrc_plus: bat.wrc_plus ?? 0,
          bat: bat.bat ?? 0,
          bsr: bat.bsr ?? 0,
          def_value: bat.def_value ?? 0,
          hr: bat.hr ?? 0,
          doubles: bat.doubles ?? 0,
          triples: bat.triples ?? 0,
          r: bat.r ?? 0,
          rbi: bat.rbi ?? 0,
          sb: bat.sb ?? 0,
          cs: bat.cs ?? 0,
          xba: hittingProjection?.xba,
          xslg: hittingProjection?.xslg,
          xwoba: hittingProjection?.xwoba,
        } as any,
      });
    }
    return base;
  }, [historicalHittingBase, player?.currentSeasonStats?.batting, curProj]);

  const historicalPitching = useMemo(() => {
    const base = [...historicalPitchingBase];
    const pit = player?.currentSeasonStats?.pitching;
    const pitchingProjection = curProj?.pitching;
    if (pit && pit.g != null && pit.g > 0) {
      const pitVal =
        pit.production_value != null || pit.salary_cost != null
          ? {
              production_value: pit.production_value ?? 0,
              salary_cost: pit.salary_cost ?? 0,
              annual_surplus: pit.annual_surplus ?? (pit.production_value ?? 0) - (pit.salary_cost ?? 0),
            }
          : curProj?.value ?? { production_value: 0, salary_cost: 0, annual_surplus: 0 };
      base.push({
        year: CURRENT_YEAR,
        age: curProj?.age ?? 0,
        team: pit.team ?? curProj?.team ?? '',
        status: curProj?.status ?? '',
        value: pitVal as any,
        pitching: {
          g_pit: pit.g ?? 0,
          gs: pit.gs ?? 0,
          ip: pit.ip ?? 0,
          war_pit: pit.war ?? 0,
          era: pit.era ?? 0,
          fip: pit.fip ?? 0,
          k_pct_pit: pit.k_pct ?? 0,
          bb_pct_pit: pit.bb_pct ?? 0,
          gb_pct: pit.gb_pct ?? undefined,
          fb_pct: pit.fb_pct ?? undefined,
          hr_fb: pit.hr_fb ?? undefined,
          hr_9: pit.hr_9 ?? undefined,
          xera: pitchingProjection?.xera,
        } as any,
      });
    }
    return base;
  }, [historicalPitchingBase, player?.currentSeasonStats?.pitching, curProj]);

  const historicalFielding = useMemo(
    () => fieldingStats.filter((d) => !d.is_projection),
    [fieldingStats]
  );
  const projectedFielding = useMemo(
    () => fieldingStats.filter((d) => d.is_projection && d.season > CURRENT_YEAR),
    [fieldingStats]
  );
  const hasFielding = fieldingStats.length > 0;

  if (loading) {
    return <PlayerPageSkeleton />;
  }

  if (error || !player) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16 text-center">
        <p className="text-loss text-sm font-medium mb-3">{error || 'Player not found'}</p>
        <button
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/tradevalues'))}
          className="text-xs font-medium text-accent-blue hover:underline"
        >
          &larr; Go Back
        </button>
      </div>
    );
  }

  const faEarliest = cur?.earliest_fa_year;
  const faProbable = cur?.probable_fa_year;
  const faLatest = cur?.fa_year;
  const v = cur?.value;
  const prospectEntry = player.prospectData?.history.find((entry) => entry.trade_value != null);
  const latestProspectHist = player.prospectData?.history?.[0];
  const isFreeAgent = !player.isProspectOnly && team.toUpperCase() === 'FA';
  const displayTradeValue = player.isProspectOnly
    ? (prospectEntry?.trade_value ?? null)
    : isFreeAgent
    ? null
    : (v?.trade_value ?? null);
  const projWar = isHistorical ? histMeta?.career_war ?? 0 : v?.control_war ?? 0;

  const teamLower = team.toLowerCase();
  const canSimulateTrade =
    !isHistorical &&
    Boolean(teamDivisions[teamLower]) &&
    (player.mlbam_id != null || player.fg_id != null || player.prospectData?.prospect_id != null);

  const simHref = canSimulateTrade
    ? player.isProspectOnly && player.prospectData?.prospect_id
      ? `/tradesimulator?a=${team.toUpperCase()}&b_in=p:${player.prospectData.prospect_id}`
      : `/tradesimulator?a=${team.toUpperCase()}&b_in=m:${player.mlbam_id || player.fg_id}`
    : null;

  const showContractBreakdown = !isHistorical && !player.isProspectOnly;
  const showMiniScoutingTop =
    !isHistorical &&
    Boolean(player.prospectData) &&
    (Boolean(player.isProspectOnly) ||
      Math.abs(v?.tv_prospect_adj ?? 0) >= 50_000 ||
      latestProspectHist?.year === CURRENT_YEAR);

  const hasBattingBlock =
    showHitting &&
    (historicalHitting.length > 0 || (hasCurrentHitting && projectedHitting.length > 0 && !isHistorical));
  const hasPitchingBlock =
    hasPitching &&
    (historicalPitching.length > 0 || (hasCurrentPitching && projectedPitching.length > 0 && !isHistorical));

  const totalPitchingIp = [...historicalPitching, ...projectedPitching].reduce(
    (acc, r) => acc + Number(r.pitching?.ip ?? 0),
    0
  );
  const totalHittingPa = [...historicalHitting, ...projectedHitting].reduce((acc, r) => {
    const h: any = r.hitting;
    const pa = h?.pa != null ? Number(h.pa) : Number(h?.g_bat ?? 0) * 3.8;
    return acc + pa;
  }, 0);
  const pitchingFirst = totalPitchingIp * 3 > totalHittingPa;

  const jumpSections = [
    showContractBreakdown && { id: 'sec-contract', label: 'Contract' },
    ...(pitchingFirst
      ? [
          hasPitchingBlock && { id: 'sec-pitching', label: 'Pitching' },
          hasBattingBlock && { id: 'sec-batting', label: 'Batting' },
        ]
      : [
          hasBattingBlock && { id: 'sec-batting', label: 'Batting' },
          hasPitchingBlock && { id: 'sec-pitching', label: 'Pitching' },
        ]),
    tradeHistory.length > 0 && { id: 'sec-trajectory', label: 'Value History' },
    hasFielding && (historicalFielding.length > 0 || projectedFielding.length > 0) && {
      id: 'sec-fielding',
      label: 'Fielding',
    },
    player.prospectData && {
      id: 'sec-milb',
      label: 'Scouting',
    },
    (pastTrades.length > 0 || transactions.length > 0) && {
      id: 'sec-transactions',
      label: 'Trades & Log',
    },
  ].filter((x): x is { id: string; label: string } => Boolean(x));

  const hasMobileStats =
    historicalHitting.length > 0 ||
    historicalPitching.length > 0 ||
    (hasFielding && historicalFielding.length > 0);
  const hasMobileProjections =
    !isHistorical &&
    ((hasCurrentHitting && projectedHitting.length > 0) ||
      (hasCurrentPitching && projectedPitching.length > 0) ||
      (hasFielding && projectedFielding.length > 0));
  const hasMobileHistory =
    pastTrades.length > 0 ||
    transactions.length > 0 ||
    Boolean(player.prospectData) ||
    Boolean(player.isProspectOnly && milbStats && (milbStats.hitting.length > 0 || milbStats.pitching.length > 0)) ||
    Boolean(playerInfo);

  const mobileTabs = [
    { key: 'overview' as const, label: 'Overview' },
    ...(showContractBreakdown ? [{ key: 'contract' as const, label: 'Contract' }] : []),
    ...(hasMobileStats ? [{ key: 'stats' as const, label: 'Stats' }] : []),
    ...(hasMobileProjections ? [{ key: 'projections' as const, label: 'Projections' }] : []),
    ...(hasMobileHistory ? [{ key: 'history' as const, label: 'History' }] : []),
  ];

  return (
    <div className="bg-white">
      {/* ════════════════════════════════════════════════════
       *  FULL-WIDTH PLAYER HEADER BAND
       *  ════════════════════════════════════════════════════ */}
      <div className="bg-slate-50 border-b border-slate-200">
        <div className="h-1 w-full" style={{ backgroundColor: colors.primary }} />

        {/* MOBILE HEADER (< 768px): Compact Identity + 2x2 KPI Strip + Side-by-Side 42px CTAs */}
        <div className="md:hidden px-4 py-3">
          <div className="flex items-start gap-3">
            <PlayerHeadshot mlbId={player.mlbam_id} name={player.name} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2 flex-wrap">
                <h1 className="text-xl font-extrabold font-display text-slate-900 tracking-tight leading-tight">
                  {player.name}
                </h1>
                <span className="text-sm font-bold font-display text-slate-400">
                  {player.position}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 text-xs text-slate-600">
                {!isHistorical && Boolean(teamDivisions[teamLower]) ? (
                  <Link
                    to={`/teams/${team.toUpperCase()}`}
                    className="inline-flex items-center gap-1 font-semibold text-slate-700"
                  >
                    <TeamLogo team={team} size={15} />
                    <span>{teamName}</span>
                  </Link>
                ) : (
                  <span className="font-semibold text-slate-700">
                    {isHistorical ? histMeta?.teams?.join(' · ') ?? teamName : teamName}
                  </span>
                )}
                {!isHistorical && (cur?.age || player.prospectData?.age) && (
                  <>
                    <span className="text-slate-300">&middot;</span>
                    <span className="tabular-nums">
                      Age {cur?.age ? Math.round(cur.age) : Math.floor(player.prospectData!.age!)}
                    </span>
                  </>
                )}
              </div>
              {player.trade_value_rank != null && (
                <div className="mt-1 flex items-center gap-1.5 text-[11px] font-mono font-semibold text-navy-700 tabular-nums">
                  <Link
                    to={`/tradevalues?page=${Math.max(1, Math.ceil(player.trade_value_rank / 50))}`}
                    className="hover:underline"
                  >
                    #{player.trade_value_rank} OVR
                  </Link>
                  {player.position_rank != null && player.primary_position && (
                    <>
                      <span className="text-slate-300">&middot;</span>
                      <Link
                        to={`/tradevalues?pos=${encodeURIComponent(player.primary_position)}&page=${Math.max(1, Math.ceil(player.position_rank / 50))}`}
                        className="hover:underline"
                      >
                        #{player.position_rank} {player.primary_position}
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 2x2 KPI Strip */}
          {!isHistorical ? (
            !player.isProspectOnly ? (
              <div className="grid grid-cols-2 gap-px bg-slate-200 border border-slate-200 rounded-sm overflow-hidden mt-3 tabular-nums">
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Trade Surplus
                  </div>
                  <div
                    className={`text-lg font-extrabold leading-tight mt-0.5 ${
                      isFreeAgent
                        ? 'text-slate-500'
                        : displayTradeValue == null
                        ? 'text-slate-400'
                        : displayTradeValue >= 0
                        ? 'text-gain'
                        : 'text-loss'
                    }`}
                  >
                    {isFreeAgent ? 'FA' : fmt.dollar(displayTradeValue, true)}
                  </div>
                </div>
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Control WAR
                  </div>
                  <div className="text-lg font-extrabold text-slate-900 leading-tight mt-0.5">
                    {fmt.war(projWar)}{' '}
                    <span className="text-xs font-semibold text-slate-400">
                      ({v?.years_control ?? 0}y)
                    </span>
                  </div>
                </div>
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Projected Prod
                  </div>
                  <div className="text-sm font-bold text-slate-900 leading-tight mt-0.5">
                    {fmt.dollar(v?.control_production_value)}
                  </div>
                </div>
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Remaining Cost
                  </div>
                  <div className="text-sm font-bold text-slate-900 leading-tight mt-0.5">
                    {fmt.dollar(v?.control_salary_cost)}
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-px bg-slate-200 border border-slate-200 rounded-sm overflow-hidden mt-3 tabular-nums">
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Trade Surplus
                  </div>
                  <div className="text-lg font-extrabold text-gain leading-tight mt-0.5">
                    {fmt.dollar(displayTradeValue, true)}
                  </div>
                </div>
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Future Value
                  </div>
                  <div className="text-lg font-extrabold text-slate-900 leading-tight mt-0.5 font-mono">
                    {player.prospectData?.fv ? `FV ${player.prospectData.fv}` : '—'}
                  </div>
                </div>
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Ranking
                  </div>
                  <div className="text-sm font-bold text-slate-900 leading-tight mt-0.5 font-mono">
                    {latestProspectHist?.top_100
                      ? `#${latestProspectHist.top_100} OVR`
                      : latestProspectHist?.org_rank
                      ? `#${latestProspectHist.org_rank} Org`
                      : 'Unranked'}
                  </div>
                </div>
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Level
                  </div>
                  <div className="text-sm font-bold text-slate-900 leading-tight mt-0.5">
                    {player.prospectData?.level || 'MiLB'}
                  </div>
                </div>
              </div>
            )
          ) : (
            histMeta && (
              <div className="grid grid-cols-2 gap-px bg-slate-200 border border-slate-200 rounded-sm overflow-hidden mt-3 tabular-nums">
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Career WAR
                  </div>
                  <div className="text-lg font-extrabold text-slate-900 leading-tight mt-0.5">
                    {histMeta.career_war.toFixed(1)}
                  </div>
                </div>
                <div className="bg-white px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Career Surplus
                  </div>
                  <div
                    className={`text-lg font-extrabold leading-tight mt-0.5 ${
                      (histMeta.career_surplus ?? 0) >= 0 ? 'text-gain' : 'text-loss'
                    }`}
                  >
                    {fmt.dollar(histMeta.career_surplus, true)}
                  </div>
                </div>
              </div>
            )
          )}

          {/* Side-by-Side 42px Action Buttons */}
          {!isHistorical && (simHref || !player.isProspectOnly) && (
            <div
              className={`grid gap-2 mt-2.5 ${
                simHref && !player.isProspectOnly ? 'grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {simHref && (
                <Link
                  to={simHref}
                  data-umami-event="simulate-trade-from-player"
                  className="h-[42px] flex items-center justify-center rounded-sm bg-navy-700 hover:bg-navy-800 text-xs font-semibold text-white transition-colors"
                >
                  Simulate Trade &rarr;
                </Link>
              )}
              {!player.isProspectOnly && (
                <button
                  type="button"
                  onClick={() => {
                    trackEvent('player_tab_switch', { tab: 'compare' });
                    setCompareOpen(true);
                  }}
                  data-umami-event="player-compare"
                  className="h-[42px] flex items-center justify-center rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 transition-colors"
                >
                  Compare
                </button>
              )}
            </div>
          )}
        </div>

        {/* DESKTOP HEADER (>= 768px) */}
        <div className="hidden md:block max-w-7xl mx-auto px-4 sm:px-6 py-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Left: Identity */}
            <div className="flex items-start gap-4 sm:gap-5 min-w-0">
              <PlayerHeadshot mlbId={player.mlbam_id} name={player.name} />

              <div className="min-w-0">
                {/* Name + Prominent Position */}
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <h1 className="text-2xl sm:text-[32px] font-extrabold font-display text-slate-900 tracking-tight leading-tight">
                    {player.name}
                  </h1>
                  <span className="text-base sm:text-lg font-bold font-display text-slate-400 tracking-wide">
                    {player.position}
                  </span>
                </div>

                {/* Team Line */}
                <div className="flex flex-wrap items-center gap-2 mt-1 mb-2">
                  {!isHistorical && Boolean(teamDivisions[teamLower]) ? (
                    <Link
                      to={`/teams/${team.toUpperCase()}`}
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-accent-blue transition-colors"
                    >
                      <TeamLogo team={team} size={18} />
                      <span>{teamName}</span>
                    </Link>
                  ) : (
                    <span className="text-sm font-semibold text-slate-700">
                      {isHistorical ? histMeta?.teams?.join(' · ') ?? teamName : teamName}
                    </span>
                  )}
                  {player.isProspectOnly && (
                    <>
                      <span className="text-slate-300">&middot;</span>
                      <span className="text-xs font-semibold text-navy-700">Prospect</span>
                    </>
                  )}
                  {isHistorical && histMeta && (
                    <span className="text-xs text-slate-500 tabular-nums">
                      ({histMeta.first_year}&ndash;{histMeta.last_year})
                    </span>
                  )}
                </div>

                {/* Compact Vitals & Major Awards */}
                {playerInfo ? (
                  <PlayerBioSection
                    info={playerInfo}
                    age={
                      !isHistorical
                        ? cur?.age ?? player.prospectData?.age ?? null
                        : null
                    }
                  />
                ) : (
                  !isHistorical &&
                  (cur?.age || player.prospectData?.age) && (
                    <p className="text-xs text-slate-500 tabular-nums">
                      Age {cur?.age ? Math.round(cur.age) : Math.floor(player.prospectData!.age!)}
                    </p>
                  )
                )}
              </div>
            </div>

            {/* Right: Valuation Summary + Actions */}
            <div className="flex flex-col lg:items-end gap-2.5 pt-4 border-t border-slate-200/80 lg:pt-0 lg:border-t-0 shrink-0">
              {!isHistorical ? (
                <>
                  {/* Primary Surplus Headline + Rank */}
                  <div className="flex flex-wrap items-baseline lg:justify-end gap-x-3 gap-y-0.5">
                    {isFreeAgent ? (
                      <span className="text-xl font-bold text-slate-500 leading-none">
                        Free Agent
                      </span>
                    ) : (
                      <>
                        <span
                          className={`text-3xl font-extrabold tabular-nums leading-none ${
                            displayTradeValue == null
                              ? 'text-slate-400'
                              : displayTradeValue >= 0
                              ? 'text-gain'
                              : 'text-loss'
                          }`}
                        >
                          {fmt.dollar(displayTradeValue, true)}
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          <InfoTooltip term="trade_value">Trade Surplus</InfoTooltip>
                        </span>
                      </>
                    )}
                    {player.trade_value_rank != null && (
                      <span className="text-xs font-mono font-semibold text-navy-700 tabular-nums inline-flex items-center gap-1">
                        <Link
                          to={`/tradevalues?page=${Math.max(1, Math.ceil(player.trade_value_rank / 50))}`}
                          className="hover:underline"
                          title="View on Overall Trade Values leaderboard"
                        >
                          #{player.trade_value_rank} OVR
                        </Link>
                        {player.position_rank != null && player.primary_position && (
                          <>
                            <span className="text-slate-300">·</span>
                            <Link
                              to={`/tradevalues?pos=${encodeURIComponent(player.primary_position)}&page=${Math.max(1, Math.ceil(player.position_rank / 50))}`}
                              className="hover:underline"
                              title={`View on ${player.primary_position} Trade Values leaderboard`}
                            >
                              #{player.position_rank} {player.primary_position}
                            </Link>
                          </>
                        )}
                      </span>
                    )}
                  </div>

                  {/* Tight Secondary Valuation Metrics Line */}
                  {!player.isProspectOnly ? (
                    <div className="flex flex-wrap items-center lg:justify-end gap-x-2.5 gap-y-1 text-xs text-slate-600 tabular-nums">
                      <span>
                        <strong className="font-semibold text-slate-900">{fmt.war(projWar)}</strong>{' '}
                        <InfoTooltip term="control_war">WAR</InfoTooltip> ({v?.years_control ?? 0}y)
                      </span>
                      <span className="text-slate-300">&middot;</span>
                      <span>
                        <strong className="font-semibold text-slate-900">
                          {fmt.dollar(v?.control_production_value)}
                        </strong>{' '}
                        Prod
                      </span>
                      <span className="text-slate-300">&middot;</span>
                      <span>
                        <strong className="font-semibold text-slate-900">
                          {fmt.dollar(v?.control_salary_cost)}
                        </strong>{' '}
                        Cost
                      </span>
                    </div>
                  ) : (
                    player.prospectData && (
                      <div className="flex flex-wrap items-center lg:justify-end gap-x-2.5 gap-y-1 text-xs text-slate-600 tabular-nums">
                        <span>
                          FV <strong className={`font-mono font-bold ${fvColor(player.prospectData.fv)}`}>{player.prospectData.fv}</strong>
                        </span>
                        {latestProspectHist?.top_100 && (
                          <>
                            <span className="text-slate-300">&middot;</span>
                            <span>
                              Top 100 <strong className="font-semibold text-slate-900">#{latestProspectHist.top_100}</strong>
                            </span>
                          </>
                        )}
                        {latestProspectHist?.org_rank && (
                          <>
                            <span className="text-slate-300">&middot;</span>
                            <span>
                              Org <strong className="font-semibold text-slate-900">#{latestProspectHist.org_rank}</strong>
                            </span>
                          </>
                        )}
                        {player.prospectData.level && (
                          <>
                            <span className="text-slate-300">&middot;</span>
                            <span>{player.prospectData.level}</span>
                          </>
                        )}
                      </div>
                    )
                  )}

                  {/* Compact Action Buttons */}
                  <div className="flex items-center gap-2 pt-0.5">
                    {!player.isProspectOnly && (
                      <button
                        onClick={() => {
                trackEvent('player_tab_switch', { tab: 'compare' });
                setCompareOpen(true);
              }}
                        data-umami-event="player-compare"
                        className="px-3 py-1.5 rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors"
                      >
                        Compare
                      </button>
                    )}
                    {simHref && (
                      <Link
                        to={simHref}
                        data-umami-event="simulate-trade-from-player"
                        className="px-3.5 py-1.5 rounded-sm bg-navy-700 hover:bg-navy-800 text-xs font-semibold text-white transition-colors"
                      >
                        Simulate Trade &rarr;
                      </Link>
                    )}
                  </div>
                </>
              ) : (
                histMeta && (
                  <div className="flex flex-col lg:items-end gap-1.5 tabular-nums">
                    <div className="flex items-baseline gap-2">
                      <span className="text-3xl font-extrabold text-slate-900 leading-none">
                        {histMeta.career_war.toFixed(1)}
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Career WAR
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 text-xs text-slate-600">
                      {histMeta.career_salary != null && (
                        <span>
                          <strong className="font-semibold text-slate-900">
                            {fmt.dollar(histMeta.career_salary)}
                          </strong>{' '}
                          Earned
                        </span>
                      )}
                      {histMeta.career_surplus != null && (
                        <>
                          <span className="text-slate-300">&middot;</span>
                          <span
                            className={
                              histMeta.career_surplus >= 0 ? 'text-gain font-semibold' : 'text-loss font-semibold'
                            }
                          >
                            {fmt.dollar(histMeta.career_surplus, true)} Surplus
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Sticky Single-View Underline Tab Bar (< 768px) */}
      {mobileTabs.length > 1 && (
        <div className="md:hidden sticky top-[55px] z-20 bg-white/95 backdrop-blur-sm border-b border-slate-200">
          <div className="flex items-center overflow-x-auto px-2">
            {mobileTabs.map((tab) => {
              const active = mobileTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    trackEvent('player_tab_switch', { tab: tab.key });
                    setMobileTab(tab.key);
                  }}
                  className={`relative px-3 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    active ? 'text-navy-700' : 'text-slate-500'
                  }`}
                >
                  {tab.label}
                  {active && (
                    <span className="absolute left-2 right-2 bottom-0 h-[2px] bg-brand-500" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Desktop Sticky Section Jump Nav (>= 768px) */}
      {jumpSections.length > 1 && (
        <div className="hidden md:block sticky top-[55px] z-20 bg-white/95 backdrop-blur-sm border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex items-center gap-1 overflow-x-auto">
            {jumpSections.map((sec) => (
              <a
                key={sec.id}
                href={`#${sec.id}`}
                className="px-2.5 py-1 rounded-sm text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 whitespace-nowrap transition-colors"
              >
                {sec.label}
              </a>
            ))}
          </div>
        </div>
      )}

      {/* ════════════════════════════════════════════════════
       *  MOBILE SINGLE-VIEW TAB BODY (< 768px)
       *  ════════════════════════════════════════════════════ */}
      <div className="md:hidden px-4 py-4 space-y-5">
        {mobileTab === 'overview' && (
          <>
            {showMiniScoutingTop && player.prospectData && (
              <MiniScoutingProfile prospectData={player.prospectData} />
            )}

            {showContractBreakdown && (
              <section className="space-y-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
                  Contract &amp; Trade Value Build
                </h2>
                <ContractValuationSection
                  currentYear={CURRENT_YEAR}
                  faEarliest={faEarliest}
                  faProbable={faProbable}
                  faLatest={faLatest}
                  yearsControl={v?.years_control}
                  tradeValue={displayTradeValue}
                  tradeValueP10={v?.trade_value_p10}
                  tradeValueP50={v?.trade_value_p50}
                  tradeValueP90={v?.trade_value_p90}
                  prospectAdj={v?.tv_prospect_adj}
                  projections={player.projections}
                />
              </section>
            )}

            {player.isProspectOnly && player.prospectData && (
              <section className="space-y-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
                  Prospect Scouting Profile
                </h2>
                <ProspectProfile prospectData={player.prospectData} />
              </section>
            )}

            {tradeHistory.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
                  Historical Trade Value Trajectory
                </h2>
                <TradeValueChart
                  data={tradeHistory}
                  teamColor={colors.primary}
                  teamAccent={colors.accent}
                  transactions={transactions}
                />
              </section>
            )}
          </>
        )}

        {mobileTab === 'contract' && showContractBreakdown && (
          <section className="space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
              Contract &amp; Year-by-Year Valuation
            </h2>
            <ContractValuationSection
              currentYear={CURRENT_YEAR}
              faEarliest={faEarliest}
              faProbable={faProbable}
              faLatest={faLatest}
              yearsControl={v?.years_control}
              tradeValue={displayTradeValue}
              tradeValueP10={v?.trade_value_p10}
              tradeValueP50={v?.trade_value_p50}
              tradeValueP90={v?.trade_value_p90}
              prospectAdj={v?.tv_prospect_adj}
              projections={player.projections}
              defaultTableOpen
            />
          </section>
        )}

        {mobileTab === 'stats' && (
          <div className="space-y-6">
            {(() => {
              const batHist = historicalHitting.length > 0 ? (
                <section key="m-bat-hist" className="space-y-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
                    MLB Batting Statistics
                  </h2>
                  <CombinedHittingTable
                    data={historicalHitting}
                    milbData={milbStats?.hitting}
                    teamSplits={teamSplits?.hitting}
                    showCareerTotals
                  />
                </section>
              ) : null;
              const pitHist = historicalPitching.length > 0 ? (
                <section key="m-pit-hist" className="space-y-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
                    MLB Pitching Statistics
                  </h2>
                  <CombinedPitchingTable
                    data={historicalPitching}
                    milbData={milbStats?.pitching}
                    teamSplits={teamSplits?.pitching}
                    showCareerTotals
                    defaultSortDirection="desc"
                    isSecondaryTwoWay={hasBattingBlock && !pitchingFirst}
                  />
                </section>
              ) : null;
              return pitchingFirst ? [pitHist, batHist] : [batHist, pitHist];
            })()}
            {hasFielding && historicalFielding.length > 0 && (
              <CollapsibleSection title="Fielding Statistics" defaultOpen={false}>
                <CombinedFieldingTable
                  data={historicalFielding.sort(
                    (a, b) => b.season - a.season || a.pos.localeCompare(b.pos)
                  )}
                  showCareerTotals
                />
              </CollapsibleSection>
            )}
          </div>
        )}

        {mobileTab === 'projections' && !isHistorical && (
          <div className="space-y-6">
            {(() => {
              const batProj =
                hasCurrentHitting && projectedHitting.length > 0 ? (
                  <section key="m-bat-proj" className="space-y-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
                      Multi-Year Batting Projections
                    </h2>
                    <CombinedHittingTable data={projectedHitting} hideXStats />
                  </section>
                ) : null;
              const pitProj =
                hasCurrentPitching && projectedPitching.length > 0 ? (
                  <section key="m-pit-proj" className="space-y-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
                      Multi-Year Pitching Projections
                    </h2>
                    <CombinedPitchingTable
                      data={projectedPitching}
                      hideXStats
                      defaultSortDirection="asc"
                      isSecondaryTwoWay={hasBattingBlock && !pitchingFirst}
                    />
                  </section>
                ) : null;
              return pitchingFirst ? [pitProj, batProj] : [batProj, pitProj];
            })()}
            {hasFielding && projectedFielding.length > 0 && (
              <CollapsibleSection title="Fielding Projections" defaultOpen={false}>
                <CombinedFieldingTable
                  data={(() => {
                    const sorted = projectedFielding.sort(
                      (a, b) => a.season - b.season || a.pos.localeCompare(b.pos)
                    );
                    const yrs = [...new Set(sorted.map((d) => d.season))].slice(0, 5);
                    return sorted.filter((d) => yrs.includes(d.season));
                  })()}
                  hideTraditional
                />
              </CollapsibleSection>
            )}
          </div>
        )}

        {mobileTab === 'history' && (
          <div className="space-y-6">
            {playerInfo && (
              <section className="space-y-1.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
                  Player Bio &amp; Awards
                </h2>
                <PlayerBioSection
                  info={playerInfo}
                  age={!isHistorical ? cur?.age ?? player.prospectData?.age ?? null : null}
                />
              </section>
            )}
            {player.isProspectOnly &&
              milbStats &&
              (milbStats.hitting.length > 0 || milbStats.pitching.length > 0) && (
                <section className="space-y-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display border-t-2 border-navy-700 pt-1.5">
                    Minor League Statistics
                  </h2>
                  <MiLBStatsTable stats={milbStats} />
                </section>
              )}
            {!player.isProspectOnly && player.prospectData && (
              <CollapsibleSection title="Prospect Scouting Profile" defaultOpen>
                <ProspectProfile prospectData={player.prospectData} />
              </CollapsibleSection>
            )}
            {pastTrades.length > 0 && (
              <CollapsibleSection title="Past MLB Trades" defaultOpen>
                <div className="pt-2">
                  <PlayerTradeHistory
                    trades={pastTrades}
                    playerMlbId={player?.mlbam_id ?? (playerId ? parseInt(playerId) : 0)}
                    teamColor={colors.primary}
                  />
                </div>
              </CollapsibleSection>
            )}
            {transactions.length > 0 && (
              <CollapsibleSection title="Transaction Log" defaultOpen={pastTrades.length === 0}>
                <div className="pt-2">
                  <TransactionHistory transactions={transactions} teamColor={colors.primary} />
                </div>
              </CollapsibleSection>
            )}
          </div>
        )}
      </div>

      {/* ════════════════════════════════════════════════════
       *  DESKTOP MAIN BODY SECTIONS (>= 768px)
       *  ════════════════════════════════════════════════════ */}
      <div className="hidden md:block max-w-7xl mx-auto px-4 sm:px-6 py-4 space-y-5">
        {/* Mini Scouting Profile at Top for Prospect-Influenced Players */}
        {showMiniScoutingTop && player.prospectData && (
          <MiniScoutingProfile prospectData={player.prospectData} />
        )}

        {/* Contract & Year-by-Year Valuation Breakdown */}
        {showContractBreakdown && (
          <div id="sec-contract" className="scroll-mt-28">
            <CollapsibleSection title="Contract & Valuation Breakdown" defaultOpen>
              <ContractValuationSection
                currentYear={CURRENT_YEAR}
                faEarliest={faEarliest}
                faProbable={faProbable}
                faLatest={faLatest}
                yearsControl={v?.years_control}
                tradeValue={displayTradeValue}
                tradeValueP10={v?.trade_value_p10}
                tradeValueP50={v?.trade_value_p50}
                tradeValueP90={v?.trade_value_p90}
                prospectAdj={v?.tv_prospect_adj}
                projections={player.projections}
              />
            </CollapsibleSection>
          </div>
        )}

        {/* Batting & Pitching: ordered by primary workload (IP vs PA) */}
        {(() => {
          const battingSection = hasBattingBlock ? (
            <div key="batting" id="sec-batting" className="scroll-mt-28 space-y-8">
              {historicalHitting.length > 0 && (
                <CollapsibleSection
                  title="MLB Batting Statistics"
                  defaultOpen={hittingDefaultOpen}
                >
                  <CombinedHittingTable
                    data={historicalHitting}
                    milbData={milbStats?.hitting}
                    teamSplits={teamSplits?.hitting}
                    showCareerTotals
                  />
                </CollapsibleSection>
              )}

              {hasCurrentHitting && projectedHitting.length > 0 && !isHistorical && (
                <CollapsibleSection
                  title="Multi-Year Batting Projections"
                  subtitle={`${projectedHitting[0]?.year}–${projectedHitting[projectedHitting.length - 1]?.year}`}
                  defaultOpen={hittingDefaultOpen}
                >
                  <CombinedHittingTable
                    data={projectedHitting}
                    hideXStats
                  />
                </CollapsibleSection>
              )}
            </div>
          ) : null;

          const pitchingSection = hasPitchingBlock ? (
            <div key="pitching" id="sec-pitching" className="scroll-mt-28 space-y-8">
              {historicalPitching.length > 0 && (
                <CollapsibleSection title="MLB Pitching Statistics" defaultOpen>
                  <CombinedPitchingTable
                    data={historicalPitching}
                    milbData={milbStats?.pitching}
                    teamSplits={teamSplits?.pitching}
                    showCareerTotals
                    defaultSortDirection="desc"
                    isSecondaryTwoWay={hasBattingBlock && !pitchingFirst}
                  />
                </CollapsibleSection>
              )}

              {hasCurrentPitching && projectedPitching.length > 0 && !isHistorical && (
                <CollapsibleSection
                  title="Multi-Year Pitching Projections"
                  subtitle={`${projectedPitching[0]?.year}–${projectedPitching[projectedPitching.length - 1]?.year}`}
                  defaultOpen
                >
                  <CombinedPitchingTable
                    data={projectedPitching}
                    hideXStats
                    defaultSortDirection="asc"
                    isSecondaryTwoWay={hasBattingBlock && !pitchingFirst}
                  />
                </CollapsibleSection>
              )}
            </div>
          ) : null;

          return pitchingFirst
            ? [pitchingSection, battingSection]
            : [battingSection, pitchingSection];
        })()}

        {/* Standalone Minor League Statistics (prospect-only players with no MLB table) */}
        {player.isProspectOnly && milbStats && (milbStats.hitting.length > 0 || milbStats.pitching.length > 0) && (
          <div className="space-y-2">
            <CollapsibleSection title="Minor League Statistics" defaultOpen>
              <div className="pt-2">
                <MiLBStatsTable stats={milbStats} />
              </div>
            </CollapsibleSection>
          </div>
        )}

        {/* Historical Trade Value Trajectory (below stats) */}
        {tradeHistory.length > 0 && (
          <div id="sec-trajectory" className="scroll-mt-28">
            <CollapsibleSection title="Historical Trade Value Trajectory" defaultOpen>
              <div className="pt-2">
                <TradeValueChart
                  data={tradeHistory}
                  teamColor={colors.primary}
                  teamAccent={colors.accent}
                  transactions={transactions}
                />
              </div>
            </CollapsibleSection>
          </div>
        )}

        {/* Fielding */}
        <div id="sec-fielding" className="scroll-mt-28 space-y-8">
          {hasFielding && historicalFielding.length > 0 && (
            <CollapsibleSection title="Fielding Statistics" defaultOpen={false}>
              <CombinedFieldingTable
                data={historicalFielding.sort(
                  (a, b) => b.season - a.season || a.pos.localeCompare(b.pos)
                )}
                showCareerTotals
              />
            </CollapsibleSection>
          )}

          {hasFielding && projectedFielding.length > 0 && !isHistorical && (
            <CollapsibleSection title="Fielding Projections" defaultOpen={false}>
              <CombinedFieldingTable
                data={(() => {
                  const sorted = projectedFielding.sort(
                    (a, b) => a.season - b.season || a.pos.localeCompare(b.pos)
                  );
                  const yrs = [...new Set(sorted.map((d) => d.season))].slice(0, 5);
                  return sorted.filter((d) => yrs.includes(d.season));
                })()}
                hideTraditional
              />
            </CollapsibleSection>
          )}
        </div>

        {/* Scouting Profile */}
        {player.prospectData && (
          <div id="sec-milb" className="scroll-mt-28 space-y-8">
            <CollapsibleSection
              title="Prospect Scouting Profile"
              defaultOpen={!!player.isProspectOnly}
            >
              <ProspectProfile prospectData={player.prospectData} />
            </CollapsibleSection>
          </div>
        )}

        {/* Trades & Transactions */}
        <div id="sec-transactions" className="scroll-mt-28 space-y-8 pb-6">
          {pastTrades.length > 0 && (
            <CollapsibleSection title="Past MLB Trades" defaultOpen>
              <div className="pt-2">
                <PlayerTradeHistory
                  trades={pastTrades}
                  playerMlbId={player?.mlbam_id ?? (playerId ? parseInt(playerId) : 0)}
                  teamColor={colors.primary}
                />
              </div>
            </CollapsibleSection>
          )}

          {transactions.length > 0 && (
            <CollapsibleSection title="Transaction Log" defaultOpen={false}>
              <div className="pt-2">
                <TransactionHistory transactions={transactions} teamColor={colors.primary} />
              </div>
            </CollapsibleSection>
          )}
        </div>
      </div>

      {compareOpen && (
        <PlayerCompareModal basePlayer={player} onClose={() => setCompareOpen(false)} />
      )}
    </div>
  );
};

export default PlayerDetails;
