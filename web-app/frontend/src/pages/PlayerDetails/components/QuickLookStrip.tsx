import React from 'react';
import {
  MiLBStatsResponse,
  PlayerPercentiles,
  PlayerStats,
  ProspectDetailHistory,
} from '../../../services/api';

const fmtDec = (v: number | null | undefined, d = 3, stripZero = false) => {
  if (v == null || isNaN(v)) return '—';
  const s = v.toFixed(d);
  return stripZero ? s.replace(/^0/, '') : s;
};

const fmtPct = (v: number | null | undefined) => {
  if (v == null || isNaN(v)) return '—';
  const pct = Math.abs(v) <= 1 ? v * 100 : v;
  return `${pct.toFixed(1)}%`;
};

const fmtDollar = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const abs = Math.abs(v);
  const prefix = v < 0 ? '-' : signed && v > 0 ? '+' : '';
  if (abs >= 1_000_000) return `${prefix}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${prefix}$${(abs / 1_000).toFixed(0)}K`;
  return `${prefix}$${abs.toFixed(0)}`;
};

interface PercentileBarItem {
  label: string;
  pct: number;
  rawText: string;
}

const SavantBar: React.FC<PercentileBarItem> = ({ label, pct, rawText }) => {
  const clamped = Math.max(1, Math.min(99, Math.round(pct)));
  const fillColor =
    clamped >= 70 ? '#DC2626' : clamped >= 35 ? '#64748B' : '#2563EB';

  return (
    <div className="grid grid-cols-[118px_1fr_54px] items-center gap-2 text-[12px]">
      <span className="font-medium text-slate-700 truncate">{label}</span>
      <div className="relative h-2.5 rounded-full bg-slate-200 flex items-center">
        <div
          className="h-full rounded-full transition-all"
          style={{ width: `${clamped}%`, backgroundColor: fillColor }}
        />
        <span
          className="absolute -translate-x-1/2 w-5 h-5 rounded-full text-[10px] font-bold text-white flex items-center justify-center shadow-sm ring-2 ring-white tabular-nums"
          style={{ left: `${Math.max(8, Math.min(92, clamped))}%`, backgroundColor: fillColor }}
        >
          {clamped}
        </span>
      </div>
      <span className="text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
        {rawText}
      </span>
    </div>
  );
};

export interface QuickLookStripProps {
  player: PlayerStats;
  currentYear: number;
  isPitcher: boolean;
  isHistorical: boolean;
  historicalHitting: any[];
  historicalPitching: any[];
  percentiles?: PlayerPercentiles | null;
  milbStats?: MiLBStatsResponse | null;
  latestProspectHist?: ProspectDetailHistory;
  contractSummaryLine?: string | null;
}

const QuickLookStrip: React.FC<QuickLookStripProps> = ({
  player,
  currentYear,
  isPitcher,
  isHistorical,
  historicalHitting,
  historicalPitching,
  percentiles,
  milbStats,
  latestProspectHist,
  contractSummaryLine,
}) => {
  const projs = player.projections || [];
  const nextProj = projs.find((p) => p.year === currentYear + 1);

  const histBatRows = (historicalHitting || []).filter(
    (r) => r.hitting && (r.hitting.g_bat ?? 0) > 0
  );
  const histPitRows = (historicalPitching || []).filter(
    (r) => r.pitching && (r.pitching.ip ?? 0) > 0
  );

  const lastActualBat = histBatRows.length
    ? [...histBatRows].sort((a, b) => b.year - a.year)[0]
    : null;
  const lastActualPit = histPitRows.length
    ? [...histPitRows].sort((a, b) => b.year - a.year)[0]
    : null;

  // Career MLB summary for Quick Look Row 3
  const careerBat = (() => {
    const rows = histBatRows;
    if (!rows.length) return null;
    const g = rows.reduce((s, r) => s + (r.hitting?.g_bat ?? 0), 0);
    const war = rows.reduce((s, r) => s + (r.hitting?.war_bat ?? 0), 0);
    const hr = rows.reduce((s, r) => s + (r.hitting?.hr ?? 0), 0);
    const wAvg = (fn: (r: any) => number | undefined) => {
      let num = 0;
      let den = 0;
      for (const r of rows) {
        const w = r.hitting?.g_bat ?? 0;
        const v = fn(r);
        if (v != null && w > 0) {
          num += v * w;
          den += w;
        }
      }
      return den > 0 ? num / den : null;
    };
    return {
      g,
      war,
      hr,
      wrc_plus: wAvg((r) => r.hitting?.wrc_plus),
      avg: wAvg((r) => r.hitting?.avg),
      obp: wAvg((r) => r.hitting?.obp),
      slg: wAvg((r) => r.hitting?.slg),
    };
  })();

  const careerPit = (() => {
    const rows = histPitRows;
    if (!rows.length) return null;
    const ip = rows.reduce((s, r) => s + (r.pitching?.ip ?? 0), 0);
    const war = rows.reduce((s, r) => s + (r.pitching?.war_pit ?? 0), 0);
    const wAvg = (fn: (r: any) => number | undefined) => {
      let num = 0;
      let den = 0;
      for (const r of rows) {
        const w = r.pitching?.ip ?? 0;
        const v = fn(r);
        if (v != null && w > 0) {
          num += v * w;
          den += w;
        }
      }
      return den > 0 ? num / den : null;
    };
    return {
      ip,
      war,
      era: wAvg((r) => r.pitching?.era),
      fip: wAvg((r) => r.pitching?.fip),
      k_pct: wAvg((r) => r.pitching?.k_pct_pit),
      bb_pct: wAvg((r) => r.pitching?.bb_pct_pit),
    };
  })();

  // Build 4 Savant percentile bars
  const bars: PercentileBarItem[] = [];
  if (percentiles) {
    if (percentiles.trade_value_pct != null && percentiles.trade_value_raw != null) {
      bars.push({
        label: 'Trade Value',
        pct: percentiles.trade_value_pct,
        rawText: fmtDollar(percentiles.trade_value_raw, true),
      });
    }
    if (percentiles.war_y1_pct != null && percentiles.war_y1_raw != null) {
      bars.push({
        label: `${currentYear + 1} WAR`,
        pct: percentiles.war_y1_pct,
        rawText: percentiles.war_y1_raw.toFixed(1),
      });
    }
    if (isPitcher) {
      if (percentiles.run_prevention_pct != null && percentiles.run_prevention_raw != null) {
        bars.push({
          label: `${currentYear + 1} FIP`,
          pct: percentiles.run_prevention_pct,
          rawText: percentiles.run_prevention_raw.toFixed(2),
        });
      }
      if (percentiles.strikeout_pct != null && percentiles.strikeout_raw != null) {
        bars.push({
          label: `${currentYear + 1} K%`,
          pct: percentiles.strikeout_pct,
          rawText: fmtPct(percentiles.strikeout_raw),
        });
      }
    } else {
      if (percentiles.offense_pct != null && percentiles.offense_raw != null) {
        bars.push({
          label: `${currentYear + 1} wRC+`,
          pct: percentiles.offense_pct,
          rawText: String(Math.round(percentiles.offense_raw)),
        });
      }
      if (percentiles.defense_pct != null && percentiles.defense_raw != null) {
        const d = percentiles.defense_raw;
        bars.push({
          label: `${currentYear + 1} Def`,
          pct: percentiles.defense_pct,
          rawText: `${d > 0 ? '+' : ''}${d.toFixed(1)}`,
        });
      }
    }
  }

  // Pure MiLB prospect snapshot
  const isProspectOnly = Boolean(player.isProspectOnly);
  const milbBatRows = milbStats?.hitting || [];
  const milbPitRows = milbStats?.pitching || [];
  const latestMilbBat = milbBatRows.length
    ? [...milbBatRows].sort((a, b) => b.season - a.season || (b.pa ?? 0) - (a.pa ?? 0))[0]
    : null;
  const latestMilbPit = milbPitRows.length
    ? [...milbPitRows].sort((a, b) => b.season - a.season || (b.ip ?? 0) - (a.ip ?? 0))[0]
    : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
      {/* Left Card (lg:col-span-7): Baseball Snapshot */}
      <div className="lg:col-span-7 bg-white border border-slate-200/90 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden flex flex-col justify-between">
        {isProspectOnly ? (
          <div>
            <div className="px-3 py-1.5 bg-slate-800 text-slate-100 text-[10.5px] font-semibold uppercase tracking-wider flex items-center justify-between">
              <span>Minor League Snapshot</span>
              {player.prospectData?.fv && (
                <span className="text-amber-300 font-bold">FV {player.prospectData.fv}</span>
              )}
            </div>
            {!isPitcher && latestMilbBat ? (
              <table className="w-full text-[12px] tabular-nums border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-[10.5px] uppercase tracking-wider text-slate-600 border-b border-slate-200">
                    <th className="px-2 py-1.5 text-left font-semibold">Season</th>
                    <th className="px-1.5 py-1.5 text-left font-semibold">Lvl</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">PA</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">AVG</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">OBP</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">SLG</th>
                    <th className="px-2 py-1.5 text-right font-semibold">wRC+</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 text-slate-900">
                  <tr>
                    <td className="px-2 py-1.5 font-semibold">{latestMilbBat.season}</td>
                    <td className="px-1.5 py-1.5 text-slate-600">{latestMilbBat.level}</td>
                    <td className="px-1.5 py-1.5 text-right">{latestMilbBat.pa ?? '—'}</td>
                    <td className="px-1.5 py-1.5 text-right">{fmtDec(latestMilbBat.avg, 3, true)}</td>
                    <td className="px-1.5 py-1.5 text-right">{fmtDec(latestMilbBat.obp, 3, true)}</td>
                    <td className="px-1.5 py-1.5 text-right">{fmtDec(latestMilbBat.slg, 3, true)}</td>
                    <td className="px-2 py-1.5 text-right font-bold">
                      {latestMilbBat.wrc_plus != null ? Math.round(latestMilbBat.wrc_plus) : '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            ) : isPitcher && latestMilbPit ? (
              <table className="w-full text-[12px] tabular-nums border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-[10.5px] uppercase tracking-wider text-slate-600 border-b border-slate-200">
                    <th className="px-2 py-1.5 text-left font-semibold">Season</th>
                    <th className="px-1.5 py-1.5 text-left font-semibold">Lvl</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">IP</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">ERA</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">FIP</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">K%</th>
                    <th className="px-2 py-1.5 text-right font-semibold">BB%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 text-slate-900">
                  <tr>
                    <td className="px-2 py-1.5 font-semibold">{latestMilbPit.season}</td>
                    <td className="px-1.5 py-1.5 text-slate-600">{latestMilbPit.level}</td>
                    <td className="px-1.5 py-1.5 text-right">{fmtDec(latestMilbPit.ip, 1)}</td>
                    <td className="px-1.5 py-1.5 text-right">{fmtDec(latestMilbPit.era, 2)}</td>
                    <td className="px-1.5 py-1.5 text-right font-bold">{fmtDec(latestMilbPit.fip, 2)}</td>
                    <td className="px-1.5 py-1.5 text-right">{fmtPct(latestMilbPit.k_pct)}</td>
                    <td className="px-2 py-1.5 text-right">{fmtPct(latestMilbPit.bb_pct)}</td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <div className="px-3 py-4 text-xs text-slate-500">No minor-league stats on file.</div>
            )}

            {/* Prospect FV / ETA / Ranks Strip */}
            <div className="px-3 py-2 bg-slate-50 border-t border-slate-200/80 grid grid-cols-4 gap-2 text-center tabular-nums">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">FV</div>
                <div className="text-[13px] font-bold text-slate-900">{player.prospectData?.fv ?? '—'}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Top 100</div>
                <div className="text-[13px] font-bold text-slate-900">
                  {latestProspectHist?.top_100 ? `#${latestProspectHist.top_100}` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Org Rk</div>
                <div className="text-[13px] font-bold text-slate-900">
                  {latestProspectHist?.org_rank ? `#${latestProspectHist.org_rank}` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">ETA</div>
                <div className="text-[13px] font-bold text-slate-900">{player.prospectData?.eta ?? '—'}</div>
              </div>
            </div>
          </div>
        ) : !isPitcher ? (
          /* MLB Hitter 3-Row Baseball Snapshot */
          <table className="w-full text-[12px] tabular-nums border-collapse">
            <thead>
              <tr className="bg-slate-800 text-[10.5px] uppercase tracking-wider text-slate-100">
                <th className="px-2.5 py-2 text-left font-semibold">Season</th>
                <th className="hidden min-[380px]:table-cell px-1.5 py-2 text-right font-semibold">G</th>
                <th className="px-1.5 py-2 text-right font-semibold">WAR</th>
                <th className="px-1.5 py-2 text-right font-semibold">wRC+</th>
                <th className="px-1.5 py-2 text-right font-semibold">AVG</th>
                <th className="px-1.5 py-2 text-right font-semibold">OBP</th>
                <th className="px-1.5 py-2 text-right font-semibold">SLG</th>
                <th className="px-2.5 py-2 text-right font-semibold">HR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 text-slate-900">
              {lastActualBat?.hitting && (
                <tr className="bg-white">
                  <td className="px-2.5 py-2 font-semibold whitespace-nowrap">{lastActualBat.year}</td>
                  <td className="hidden min-[380px]:table-cell px-1.5 py-2 text-right text-slate-700">
                    {Math.round(lastActualBat.hitting.g_bat)}
                  </td>
                  <td className="px-1.5 py-2 text-right font-bold">{fmtDec(lastActualBat.hitting.war_bat, 1)}</td>
                  <td className="px-1.5 py-2 text-right font-semibold">
                    {lastActualBat.hitting.wrc_plus != null ? Math.round(lastActualBat.hitting.wrc_plus) : '—'}
                  </td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(lastActualBat.hitting.avg, 3, true)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(lastActualBat.hitting.obp, 3, true)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(lastActualBat.hitting.slg, 3, true)}</td>
                  <td className="px-2.5 py-2 text-right">{Math.round(lastActualBat.hitting.hr)}</td>
                </tr>
              )}
              {!isHistorical && nextProj?.hitting && (
                <tr className="bg-emerald-50/70">
                  <td className="px-2.5 py-2 font-semibold whitespace-nowrap">
                    <span>{nextProj.year}</span>
                    <span className="ml-1.5 px-1 py-0.5 rounded bg-emerald-700 text-white text-[9px] font-bold uppercase tracking-wider align-middle">
                      Proj
                    </span>
                  </td>
                  <td className="hidden min-[380px]:table-cell px-1.5 py-2 text-right text-slate-700">
                    {Math.round(nextProj.hitting.g_bat)}
                  </td>
                  <td className="px-1.5 py-2 text-right font-bold text-emerald-800">
                    {fmtDec(nextProj.hitting.war_bat, 1)}
                  </td>
                  <td className="px-1.5 py-2 text-right font-semibold">
                    {nextProj.hitting.wrc_plus != null ? Math.round(nextProj.hitting.wrc_plus) : '—'}
                  </td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(nextProj.hitting.avg, 3, true)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(nextProj.hitting.obp, 3, true)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(nextProj.hitting.slg, 3, true)}</td>
                  <td className="px-2.5 py-2 text-right">{Math.round(nextProj.hitting.hr)}</td>
                </tr>
              )}
              {careerBat && (
                <tr className="bg-slate-100/90 font-semibold">
                  <td className="px-2.5 py-2 whitespace-nowrap">Career</td>
                  <td className="hidden min-[380px]:table-cell px-1.5 py-2 text-right">
                    {Math.round(careerBat.g)}
                  </td>
                  <td className="px-1.5 py-2 text-right font-bold">{fmtDec(careerBat.war, 1)}</td>
                  <td className="px-1.5 py-2 text-right">
                    {careerBat.wrc_plus != null ? Math.round(careerBat.wrc_plus) : '—'}
                  </td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(careerBat.avg, 3, true)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(careerBat.obp, 3, true)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(careerBat.slg, 3, true)}</td>
                  <td className="px-2.5 py-2 text-right">{Math.round(careerBat.hr)}</td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          /* MLB Pitcher 3-Row Baseball Snapshot */
          <table className="w-full text-[12px] tabular-nums border-collapse">
            <thead>
              <tr className="bg-slate-800 text-[10.5px] uppercase tracking-wider text-slate-100">
                <th className="px-2.5 py-2 text-left font-semibold">Season</th>
                <th className="px-1.5 py-2 text-right font-semibold">IP</th>
                <th className="px-1.5 py-2 text-right font-semibold">WAR</th>
                <th className="px-1.5 py-2 text-right font-semibold">ERA</th>
                <th className="px-1.5 py-2 text-right font-semibold">FIP</th>
                <th className="px-1.5 py-2 text-right font-semibold">K%</th>
                <th className="px-2.5 py-2 text-right font-semibold">BB%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 text-slate-900">
              {lastActualPit?.pitching && (
                <tr className="bg-white">
                  <td className="px-2.5 py-2 font-semibold whitespace-nowrap">{lastActualPit.year}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(lastActualPit.pitching.ip, 1)}</td>
                  <td className="px-1.5 py-2 text-right font-bold">{fmtDec(lastActualPit.pitching.war_pit, 1)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(lastActualPit.pitching.era, 2)}</td>
                  <td className="px-1.5 py-2 text-right font-semibold">{fmtDec(lastActualPit.pitching.fip, 2)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtPct(lastActualPit.pitching.k_pct_pit)}</td>
                  <td className="px-2.5 py-2 text-right">{fmtPct(lastActualPit.pitching.bb_pct_pit)}</td>
                </tr>
              )}
              {!isHistorical && nextProj?.pitching && (
                <tr className="bg-emerald-50/70">
                  <td className="px-2.5 py-2 font-semibold whitespace-nowrap">
                    <span>{nextProj.year}</span>
                    <span className="ml-1.5 px-1 py-0.5 rounded bg-emerald-700 text-white text-[9px] font-bold uppercase tracking-wider align-middle">
                      Proj
                    </span>
                  </td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(nextProj.pitching.ip, 1)}</td>
                  <td className="px-1.5 py-2 text-right font-bold text-emerald-800">
                    {fmtDec(nextProj.pitching.war_pit, 1)}
                  </td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(nextProj.pitching.era, 2)}</td>
                  <td className="px-1.5 py-2 text-right font-semibold">{fmtDec(nextProj.pitching.fip, 2)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtPct(nextProj.pitching.k_pct_pit)}</td>
                  <td className="px-2.5 py-2 text-right">{fmtPct(nextProj.pitching.bb_pct_pit)}</td>
                </tr>
              )}
              {careerPit && (
                <tr className="bg-slate-100/90 font-semibold">
                  <td className="px-2.5 py-2 whitespace-nowrap">Career</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(careerPit.ip, 1)}</td>
                  <td className="px-1.5 py-2 text-right font-bold">{fmtDec(careerPit.war, 1)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(careerPit.era, 2)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtDec(careerPit.fip, 2)}</td>
                  <td className="px-1.5 py-2 text-right">{fmtPct(careerPit.k_pct)}</td>
                  <td className="px-2.5 py-2 text-right">{fmtPct(careerPit.bb_pct)}</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Right Card (lg:col-span-5): Savant-Style Percentile Bars + Contract Footer */}
      <div className="lg:col-span-5 bg-white border border-slate-200/90 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden flex flex-col justify-between">
        <div className="px-3.5 py-2.5 space-y-2.5">
          {/* Header Micro-Scale */}
          <div className="grid grid-cols-[118px_1fr_54px] items-center gap-2 text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
            <span className="text-slate-700">MLB Percentiles</span>
            <div className="flex items-center justify-between px-0.5">
              <span className="text-blue-600">Poor</span>
              <span>Avg</span>
              <span className="text-red-600">Great</span>
            </div>
            <span className="text-right">Value</span>
          </div>

          {bars.length > 0 ? (
            <div className="space-y-2.5">
              {bars.map((b) => (
                <SavantBar key={b.label} {...b} />
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-2">Percentile profile unavailable.</p>
          )}
        </div>

        {/* Hairline-Separated 1-Line Contract Footer */}
        {contractSummaryLine && (
          <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200/80 text-[11.5px] font-medium text-slate-700 tabular-nums truncate">
            {contractSummaryLine}
          </div>
        )}
      </div>
    </div>
  );
};

export default QuickLookStrip;
