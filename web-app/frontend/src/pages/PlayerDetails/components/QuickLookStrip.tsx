import React from 'react';
import {
  MiLBStatsResponse,
  PlayerPercentiles,
  PlayerStats,
  ProspectDetailHistory,
} from '../../../services/api';
import { getPercentileColor } from '../../../utils/percentileColor';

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
  const fillColor = getPercentileColor(clamped);
  const D = 16; // dot diameter in px (w-[16px] h-[16px])
  const t = (clamped - 1) / 98; // 0 at 1st, 0.5 at 50th, 1 at 99th

  return (
    <div className="grid grid-cols-[142px_1fr_48px] items-center gap-2 text-[10.5px] md:text-[11px] leading-tight">
      <span className="font-medium text-slate-700 truncate">{label}</span>
      <div className="relative h-[5px] rounded-full bg-slate-200/90 flex items-center">
        <div
          className="h-full rounded-full"
          style={{
            width: `calc(${t * 100}% - ${t * D}px + ${D / 2}px)`,
            backgroundColor: fillColor,
          }}
        />
        <span
          className="absolute w-[16px] h-[16px] rounded-full text-[8.5px] font-bold text-white flex items-center justify-center ring-1 ring-white tabular-nums"
          style={{
            left: `calc(${t * 100}% - ${t * D}px)`,
            backgroundColor: fillColor,
          }}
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

  const isTwoWay =
    Boolean(percentiles?.is_two_way) ||
    Boolean(
      nextProj?.hitting &&
        nextProj?.pitching &&
        (nextProj.hitting.g_bat ?? 0) >= 50 &&
        (nextProj.pitching.ip ?? 0) >= 30
    );

  // Build 4 Savant-style percentile bars (two-way combined, pitcher, or position-relative hitter)
  const bars: PercentileBarItem[] = [];
  if (percentiles) {
    if (percentiles.trade_value_pct != null && percentiles.trade_value_raw != null) {
      bars.push({
        label: 'Trade Value',
        pct: percentiles.trade_value_pct,
        rawText: fmtDollar(percentiles.trade_value_raw, true),
      });
    }
    if (isTwoWay) {
      const twWarPct = percentiles.war_pct ?? percentiles.war_y1_pct;
      const twWarVal = percentiles.war_val ?? percentiles.war_y1_raw;
      if (twWarPct != null && twWarVal != null) {
        bars.push({
          label: `${currentYear + 1} Total WAR`,
          pct: twWarPct,
          rawText: twWarVal.toFixed(1),
        });
      }
      const offVal = percentiles.offense_val ?? percentiles.offense_raw;
      if (percentiles.offense_pct != null && offVal != null) {
        bars.push({
          label: `${currentYear + 1} wRC+`,
          pct: percentiles.offense_pct,
          rawText: String(Math.round(offVal)),
        });
      }
      const fipPct = percentiles.fip_pct ?? percentiles.run_prevention_pct;
      const fipVal = percentiles.fip_val ?? percentiles.run_prevention_raw;
      if (fipPct != null && fipVal != null) {
        bars.push({
          label: `${currentYear + 1} FIP`,
          pct: fipPct,
          rawText: fipVal.toFixed(2),
        });
      }
    } else {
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
          const posTag = percentiles.defense_pos ? ` (vs. Qual. ${percentiles.defense_pos})` : '';
          bars.push({
            label: `${currentYear + 1} Fielding${posTag}`,
            pct: percentiles.defense_pct,
            rawText: `${d > 0 ? '+' : ''}${d.toFixed(1)}`,
          });
        }
      }
    }
  }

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
    <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-[1.25fr_1fr] gap-6 md:gap-8 items-start">
      {/* Left: Open 3-Row Baseball Snapshot */}
      <div className="min-w-0">
        {isProspectOnly ? (
          <div>
            {!isPitcher && latestMilbBat ? (
              <table className="w-full text-[10.5px] md:text-[11px] leading-tight tabular-nums border-collapse">
                <thead>
                  <tr className="text-[9.5px] md:text-[10px] uppercase tracking-wider text-slate-500 border-b-[1.5px] border-slate-900">
                    <th className="px-1.5 py-1.5 text-left font-semibold">Season</th>
                    <th className="px-1.5 py-1.5 text-left font-semibold border-r border-slate-300/90">Lvl</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold border-r border-slate-300/90">PA</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">AVG</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">OBP</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold border-r border-slate-300/90">SLG</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">wRC+</th>
                  </tr>
                </thead>
                <tbody className="text-slate-900">
                  <tr className="border-b border-slate-200/75">
                    <td className="px-1.5 py-[4px] font-semibold">{latestMilbBat.season}</td>
                    <td className="px-1.5 py-[4px] text-slate-600 border-r border-slate-300/90">{latestMilbBat.level}</td>
                    <td className="px-1.5 py-[4px] text-right border-r border-slate-300/90">{latestMilbBat.pa ?? '—'}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(latestMilbBat.avg, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(latestMilbBat.obp, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right border-r border-slate-300/90">{fmtDec(latestMilbBat.slg, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right font-bold">
                      {latestMilbBat.wrc_plus != null ? Math.round(latestMilbBat.wrc_plus) : '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            ) : isPitcher && latestMilbPit ? (
              <table className="w-full text-[10.5px] md:text-[11px] leading-tight tabular-nums border-collapse">
                <thead>
                  <tr className="text-[9.5px] md:text-[10px] uppercase tracking-wider text-slate-500 border-b-[1.5px] border-slate-900">
                    <th className="px-1.5 py-1.5 text-left font-semibold">Season</th>
                    <th className="px-1.5 py-1.5 text-left font-semibold border-r border-slate-300/90">Lvl</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold border-r border-slate-300/90">IP</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">ERA</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold border-r border-slate-300/90">FIP</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">K%</th>
                    <th className="px-1.5 py-1.5 text-right font-semibold">BB%</th>
                  </tr>
                </thead>
                <tbody className="text-slate-900">
                  <tr className="border-b border-slate-200/75">
                    <td className="px-1.5 py-[4px] font-semibold">{latestMilbPit.season}</td>
                    <td className="px-1.5 py-[4px] text-slate-600 border-r border-slate-300/90">{latestMilbPit.level}</td>
                    <td className="px-1.5 py-[4px] text-right border-r border-slate-300/90">{fmtDec(latestMilbPit.ip, 1)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(latestMilbPit.era, 2)}</td>
                    <td className="px-1.5 py-[4px] text-right font-bold border-r border-slate-300/90">{fmtDec(latestMilbPit.fip, 2)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtPct(latestMilbPit.k_pct)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtPct(latestMilbPit.bb_pct)}</td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <div className="py-2 text-[11px] text-slate-500">No minor-league stats on file.</div>
            )}

            {/* Open Prospect FV / Ranks / ETA Strip */}
            <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] tabular-nums text-slate-600">
              <span>FV <strong className="text-slate-900">{player.prospectData?.fv ?? '—'}</strong></span>
              <span>Top 100 <strong className="text-slate-900">{latestProspectHist?.top_100 ? `#${latestProspectHist.top_100}` : '—'}</strong></span>
              <span>Org <strong className="text-slate-900">{latestProspectHist?.org_rank ? `#${latestProspectHist.org_rank}` : '—'}</strong></span>
              <span>ETA <strong className="text-slate-900">{player.prospectData?.eta ?? '—'}</strong></span>
            </div>
          </div>
        ) : !isPitcher || isTwoWay ? (
          /* MLB Hitter (or Two-Way Primary Batting) 3-Row Baseball Snapshot */
          <div>
            <table className="w-full text-[10.5px] md:text-[11px] leading-tight tabular-nums border-collapse">
              <thead>
                <tr className="text-[9.5px] md:text-[10px] uppercase tracking-wider text-slate-500 border-b-[1.5px] border-slate-900">
                  <th className="px-1.5 py-1.5 text-left font-semibold">{isTwoWay ? 'Batting' : 'Season'}</th>
                  <th className="hidden min-[360px]:table-cell px-1.5 py-1.5 text-right font-semibold border-r border-slate-300/90">G</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold">{isTwoWay ? 'Bat WAR' : 'WAR'}</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold border-r border-slate-300/90">wRC+</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold">AVG</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold">OBP</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold">SLG</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold">HR</th>
                </tr>
              </thead>
              <tbody className="text-slate-900">
                {lastActualBat?.hitting && (
                  <tr className="bg-white border-b border-slate-200/75">
                    <td className="px-1.5 py-[4px] font-semibold whitespace-nowrap">{lastActualBat.year}</td>
                    <td className="hidden min-[360px]:table-cell px-1.5 py-[4px] text-right text-slate-700 border-r border-slate-300/90">
                      {Math.round(lastActualBat.hitting.g_bat)}
                    </td>
                    <td className="px-1.5 py-[4px] text-right font-semibold">{fmtDec(lastActualBat.hitting.war_bat, 1)}</td>
                    <td className="px-1.5 py-[4px] text-right font-semibold border-r border-slate-300/90">
                      {lastActualBat.hitting.wrc_plus != null ? Math.round(lastActualBat.hitting.wrc_plus) : '—'}
                    </td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(lastActualBat.hitting.avg, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(lastActualBat.hitting.obp, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(lastActualBat.hitting.slg, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{Math.round(lastActualBat.hitting.hr)}</td>
                  </tr>
                )}
                {!isHistorical && nextProj?.hitting && (
                  <tr className="bg-emerald-50/75 border-b border-slate-200/75">
                    <td className="px-1.5 py-[4px] font-semibold whitespace-nowrap">{nextProj.year}</td>
                    <td className="hidden min-[360px]:table-cell px-1.5 py-[4px] text-right text-slate-700 border-r border-slate-300/90">
                      {Math.round(nextProj.hitting.g_bat)}
                    </td>
                    <td className="px-1.5 py-[4px] text-right font-semibold text-emerald-800">
                      {fmtDec(nextProj.hitting.war_bat, 1)}
                    </td>
                    <td className="px-1.5 py-[4px] text-right font-semibold border-r border-slate-300/90">
                      {nextProj.hitting.wrc_plus != null ? Math.round(nextProj.hitting.wrc_plus) : '—'}
                    </td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(nextProj.hitting.avg, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(nextProj.hitting.obp, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(nextProj.hitting.slg, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{Math.round(nextProj.hitting.hr)}</td>
                  </tr>
                )}
                {careerBat && (
                  <tr className="bg-slate-100/90 font-semibold border-b border-slate-300/90">
                    <td className="px-1.5 py-[4px] whitespace-nowrap">Career</td>
                    <td className="hidden min-[360px]:table-cell px-1.5 py-[4px] text-right border-r border-slate-300/90">
                      {Math.round(careerBat.g)}
                    </td>
                    <td className="px-1.5 py-[4px] text-right font-bold">{fmtDec(careerBat.war, 1)}</td>
                    <td className="px-1.5 py-[4px] text-right border-r border-slate-300/90">
                      {careerBat.wrc_plus != null ? Math.round(careerBat.wrc_plus) : '—'}
                    </td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(careerBat.avg, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(careerBat.obp, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(careerBat.slg, 3, true)}</td>
                    <td className="px-1.5 py-[4px] text-right">{Math.round(careerBat.hr)}</td>
                  </tr>
                )}
              </tbody>
            </table>
            {isTwoWay && !isHistorical && nextProj?.pitching && (
              <div className="mt-2 pt-1.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[10.5px] md:text-[11px] tabular-nums text-slate-700">
                <span>
                  <strong className="text-slate-900">{nextProj.year} Pitching:</strong>{' '}
                  {fmtDec(nextProj.pitching.ip, 1)} IP · {fmtDec(nextProj.pitching.era, 2)} ERA ·{' '}
                  {fmtDec(nextProj.pitching.fip, 2)} FIP ·{' '}
                  <strong className="text-emerald-800">{fmtDec(nextProj.pitching.war_pit, 1)} Pit WAR</strong>
                </span>
                {nextProj.hitting && (
                  <span className="font-semibold text-slate-900">
                    Total {nextProj.year} WAR:{' '}
                    {fmtDec((nextProj.hitting.war_bat ?? 0) + (nextProj.pitching.war_pit ?? 0), 1)}
                  </span>
                )}
              </div>
            )}
          </div>
        ) : (
          /* MLB Pitcher 3-Row Baseball Snapshot */
          <div>
            <table className="w-full text-[10.5px] md:text-[11px] leading-tight tabular-nums border-collapse">
              <thead>
                <tr className="text-[9.5px] md:text-[10px] uppercase tracking-wider text-slate-500 border-b-[1.5px] border-slate-900">
                  <th className="px-1.5 py-1.5 text-left font-semibold">Season</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold border-r border-slate-300/90">IP</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold border-r border-slate-300/90">WAR</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold">ERA</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold border-r border-slate-300/90">FIP</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold">K%</th>
                  <th className="px-1.5 py-1.5 text-right font-semibold">BB%</th>
                </tr>
              </thead>
              <tbody className="text-slate-900">
                {lastActualPit?.pitching && (
                  <tr className="bg-white border-b border-slate-200/75">
                    <td className="px-1.5 py-[4px] font-semibold whitespace-nowrap">{lastActualPit.year}</td>
                    <td className="px-1.5 py-[4px] text-right border-r border-slate-300/90">{fmtDec(lastActualPit.pitching.ip, 1)}</td>
                    <td className="px-1.5 py-[4px] text-right font-semibold border-r border-slate-300/90">{fmtDec(lastActualPit.pitching.war_pit, 1)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(lastActualPit.pitching.era, 2)}</td>
                    <td className="px-1.5 py-[4px] text-right font-semibold border-r border-slate-300/90">{fmtDec(lastActualPit.pitching.fip, 2)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtPct(lastActualPit.pitching.k_pct_pit)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtPct(lastActualPit.pitching.bb_pct_pit)}</td>
                  </tr>
                )}
                {!isHistorical && nextProj?.pitching && (
                  <tr className="bg-emerald-50/75 border-b border-slate-200/75">
                    <td className="px-1.5 py-[4px] font-semibold whitespace-nowrap">{nextProj.year}</td>
                    <td className="px-1.5 py-[4px] text-right border-r border-slate-300/90">{fmtDec(nextProj.pitching.ip, 1)}</td>
                    <td className="px-1.5 py-[4px] text-right font-semibold text-emerald-800 border-r border-slate-300/90">
                      {fmtDec(nextProj.pitching.war_pit, 1)}
                    </td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(nextProj.pitching.era, 2)}</td>
                    <td className="px-1.5 py-[4px] text-right font-semibold border-r border-slate-300/90">{fmtDec(nextProj.pitching.fip, 2)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtPct(nextProj.pitching.k_pct_pit)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtPct(nextProj.pitching.bb_pct_pit)}</td>
                  </tr>
                )}
                {careerPit && (
                  <tr className="bg-slate-100/90 font-semibold border-b border-slate-300/90">
                    <td className="px-1.5 py-[4px] whitespace-nowrap">Career</td>
                    <td className="px-1.5 py-[4px] text-right border-r border-slate-300/90">{fmtDec(careerPit.ip, 1)}</td>
                    <td className="px-1.5 py-[4px] text-right font-bold border-r border-slate-300/90">{fmtDec(careerPit.war, 1)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtDec(careerPit.era, 2)}</td>
                    <td className="px-1.5 py-[4px] text-right border-r border-slate-300/90">{fmtDec(careerPit.fip, 2)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtPct(careerPit.k_pct)}</td>
                    <td className="px-1.5 py-[4px] text-right">{fmtPct(careerPit.bb_pct)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Right: Sleek Unboxed Position-Relative Percentiles + Quiet Contract Line */}
      <div className="min-w-0">
        <div className="grid grid-cols-[142px_1fr_48px] items-center gap-2 pb-1.5 border-b border-slate-200 text-[9px] font-semibold uppercase tracking-wider text-slate-400">
          <span className="text-slate-600 truncate">
            {percentiles?.pool_label ? `vs. ${percentiles.pool_label}` : 'MLB Percentiles'}
          </span>
          <div className="flex items-center justify-between">
            <span className="text-blue-600">Poor</span>
            <span>Avg</span>
            <span className="text-red-600">Great</span>
          </div>
          <span className="text-right">Val</span>
        </div>

        {bars.length > 0 ? (
          <div className="mt-2 space-y-2">
            {bars.map((b) => (
              <SavantBar key={b.label} {...b} />
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-slate-500 py-2">Percentile profile unavailable.</p>
        )}

        {contractSummaryLine && (
          <div className="mt-2.5 pt-2 border-t border-slate-200/80 text-[10.5px] md:text-[11px] text-slate-600 tabular-nums truncate">
            {contractSummaryLine}
          </div>
        )}
      </div>
    </div>
  );
};

export default QuickLookStrip;
