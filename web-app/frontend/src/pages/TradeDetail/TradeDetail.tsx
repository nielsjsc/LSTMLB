import { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  getPastTradeDetail,
  PastTradeDetail as PastTradeDetailType,
  TradeSideDetail,
} from '../../services/api';
import TeamLogo from '../../components/TeamLogo';
import { trackEvent } from '../../utils/analytics';
import {
  copyShareCardOrDownload,
  downloadShareCard,
  shareOrDownloadMobileCard,
} from '../../utils/shareCardExport';
import PastTradeShareCard from './components/PastTradeShareCard';

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
};

const fmtDollars = (n: number | null | undefined, signed = false) => {
  if (n == null || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : signed && n > 0 ? '+' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return `${sign}$${Math.round(abs)}`;
};

const fmtWar = (n: number | null | undefined, signed = false) => {
  if (n == null || Number.isNaN(n)) return '—';
  const v = Number(n);
  return `${signed && v > 0 ? '+' : ''}${v.toFixed(1)}`;
};

// Restrained editorial ink palette: deep navy for leader, warm slate for counterparty
const SERIES_INKS = ['#0C2340', '#7A828E', '#9A4A3A', '#A3A3A3'];

const parseCashReceiver = (description: string, sides: TradeSideDetail[]): string | null => {
  const cashMatch = description.match(/and cash to ([A-Z][A-Za-z .]+?)(?:\s+for\b|\.$)/i);
  if (!cashMatch) return null;
  const receiverName = cashMatch[1].trim();
  for (const side of sides) {
    if (side.team_name === receiverName || receiverName.startsWith(side.team_name)) {
      return side.team;
    }
  }
  return null;
};

function getSideProjectedRemainingWar(side: TradeSideDetail): number {
  let sum = 0;
  for (const p of side.players_received || []) {
    const actualYears = p.yearly_war || [];
    const lastActual = actualYears.length > 0 ? Math.max(...actualYears.map((y) => y.year)) : null;
    for (const yw of p.projected_yearly_war || []) {
      if (lastActual != null && yw.year <= lastActual) continue;
      if (p.control_through != null && yw.year > p.control_through) continue;
      sum += Number(yw.war || 0);
    }
  }
  return sum;
}

/**
 * Publication-grade Cumulative WAR Timeline (Tufte / NYT Upshot style):
 * - Compact 148px plot height, crisp hairlines, zero drop shadows
 * - Restrained 2-tone ink palette with direct end-of-line labels
 * - Clean shaded projection region (no redundant 'p' year suffixes)
 * - Fixed-height header readout on hover (zero layout shift)
 */
function CumulativeWarChart({ sides }: { sides: TradeSideDetail[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const chartData = useMemo(() => {
    const actualByTeamYear: Record<string, Record<number, number>> = {};
    const projByTeamYear: Record<string, Record<number, number>> = {};
    const allYears = new Set<number>();
    let maxActualYear = -Infinity;

    for (const side of sides) {
      actualByTeamYear[side.team] = {};
      projByTeamYear[side.team] = {};
      for (const p of side.players_received || []) {
        const pActual = p.yearly_war || [];
        const pLastActual = pActual.length > 0 ? Math.max(...pActual.map((y) => y.year)) : null;
        for (const yw of pActual) {
          actualByTeamYear[side.team][yw.year] =
            (actualByTeamYear[side.team][yw.year] || 0) + Number(yw.war || 0);
          allYears.add(yw.year);
          if (yw.year > maxActualYear) maxActualYear = yw.year;
        }
        for (const yw of p.projected_yearly_war || []) {
          if (pLastActual != null && yw.year <= pLastActual) continue;
          if (p.control_through != null && yw.year > p.control_through) continue;
          projByTeamYear[side.team][yw.year] =
            (projByTeamYear[side.team][yw.year] || 0) + Number(yw.war || 0);
          allYears.add(yw.year);
        }
      }
    }

    const years = Array.from(allYears).sort((a, b) => a - b);
    if (years.length < 2) return null;

    // Suppress chart when trade has zero realized MLB WAR AND at least one side has 0 projected MLB WAR
    // (e.g., prospect-only return like BOS on a brand-new trade — avoids drawing a misleading flat 0.0 line)
    const hasNoRealizedYet = maxActualYear === -Infinity;
    const anyZeroProjSide = sides.some((side) => {
      const sideTotalProj = Object.values(projByTeamYear[side.team] || {}).reduce(
        (acc, v) => acc + Math.abs(v),
        0
      );
      return sideTotalProj < 0.05;
    });
    if (hasNoRealizedYet && anyZeroProjSide) {
      return { suppressed: true as const };
    }

    const series = sides.map((side, idx) => {
      let running = 0;
      const points = years.map((yr) => {
        const isProj = yr > maxActualYear;
        const delta = (actualByTeamYear[side.team][yr] || 0) + (projByTeamYear[side.team][yr] || 0);
        running += delta;
        return { year: yr, cumWar: running, yearWar: delta, isProj };
      });
      return {
        team: side.team,
        color: SERIES_INKS[idx % SERIES_INKS.length],
        strokeWidth: idx === 0 ? 2.1 : 1.6,
        points,
        finalWar: running,
      };
    });

    const allVals = series.flatMap((s) => s.points.map((pt) => pt.cumWar));
    const minVal = Math.min(0, ...allVals);
    const maxVal = Math.max(1, ...allVals);
    const pad = Math.max(0.75, (maxVal - minVal) * 0.14);

    return {
      years,
      series,
      maxActualYear,
      yMin: minVal - pad,
      yMax: maxVal + pad,
    };
  }, [sides]);

  if (!chartData) return null;
  if ('suppressed' in chartData) {
    return (
      <div className="border-t border-slate-200 pt-3 mt-5 text-[11.5px] text-slate-500">
        Cumulative WAR trajectory activates once players log MLB seasons.
      </div>
    );
  }

  const W = 720;
  const H = 148;
  const padL = 34;
  const padR = 82;
  const padT = 18;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const { years, series, maxActualYear, yMin, yMax } = chartData;
  const xPos = (i: number) => padL + (years.length === 1 ? plotW / 2 : (i / (years.length - 1)) * plotW);
  const yPos = (v: number) => padT + ((yMax - v) / Math.max(yMax - yMin, 1e-6)) * plotH;

  // Clean rounded Y ticks (3 intervals)
  const tickVals = [0, 1, 2, 3].map((i) => yMin + ((yMax - yMin) * i) / 3);
  const zeroY = yPos(0);

  // Projection zone boundary
  const firstProjIdx = years.findIndex((y) => y > maxActualYear);
  const hasProjection = firstProjIdx !== -1;
  const projBoundaryX =
    hasProjection && firstProjIdx > 0
      ? xPos(firstProjIdx - 1)
      : hasProjection
      ? padL
      : null;

  // Direct end-of-line label positions with simple vertical de-overlap
  const endLabels = series
    .map((s) => ({
      team: s.team,
      color: s.color,
      finalWar: s.finalWar,
      rawY: yPos(s.finalWar),
      y: yPos(s.finalWar),
    }))
    .sort((a, b) => a.rawY - b.rawY);

  const minLabelGap = 13;
  for (let i = 1; i < endLabels.length; i++) {
    if (endLabels[i].y - endLabels[i - 1].y < minLabelGap) {
      endLabels[i].y = endLabels[i - 1].y + minLabelGap;
    }
  }
  const maxY = H - padB - 2;
  for (let i = endLabels.length - 1; i >= 0; i--) {
    if (endLabels[i].y > maxY) endLabels[i].y = maxY;
    if (i > 0 && endLabels[i].y - endLabels[i - 1].y < minLabelGap) {
      endLabels[i - 1].y = endLabels[i].y - minLabelGap;
    }
  }

  return (
    <div className="border-t border-b border-hairline py-3.5 mb-6">
      {/* Compact fixed-height header + inline hover readout (zero layout jitter) */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-h-[20px] mb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Cumulative WAR
        </span>
        <div className="flex items-center gap-4 text-[11px] font-mono tabular-nums text-slate-600">
          {hoverIdx != null ? (
            <>
              <span className="font-semibold text-ink">
                {years[hoverIdx]}
                {years[hoverIdx] > maxActualYear ? ' · Proj.' : ''}
              </span>
              {series.map((s) => {
                const pt = s.points[hoverIdx];
                return (
                  <span key={s.team} className="inline-flex items-center gap-1">
                    <span className="font-semibold" style={{ color: s.color }}>
                      {s.team}
                    </span>
                    <span className="text-ink">{fmtWar(pt.cumWar, true)}</span>
                    <span className="text-slate-400">({fmtWar(pt.yearWar, true)})</span>
                  </span>
                );
              })}
            </>
          ) : (
            <span className="hidden sm:inline text-[10.5px] font-sans text-slate-400">
              Hover chart to inspect annual WAR
            </span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full max-w-[780px] h-auto select-none overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Subtle warm-paper projection region */}
        {projBoundaryX != null && (
          <g>
            <rect
              x={projBoundaryX}
              y={padT}
              width={W - padR - projBoundaryX}
              height={plotH}
              fill="#F7F7F5"
            />
            <line
              x1={projBoundaryX}
              x2={projBoundaryX}
              y1={padT}
              y2={H - padB}
              stroke="#D4D8DF"
              strokeWidth={1}
            />
            <text
              x={W - padR - 4}
              y={padT + 10}
              textAnchor="end"
              className="fill-slate-400 text-[8.5px] font-mono uppercase tracking-wider"
            >
              Projected →
            </text>
          </g>
        )}

        {/* Minimal horizontal gridlines */}
        {tickVals.map((tv, idx) => {
          const y = yPos(tv);
          return (
            <g key={idx}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y}
                y2={y}
                stroke="#EEF0F3"
                strokeWidth={1}
              />
              <text
                x={padL - 7}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 text-[9.5px] font-mono"
              >
                {tv.toFixed(0)}
              </text>
            </g>
          );
        })}

        {/* Zero baseline */}
        {yMin < 0 && yMax > 0 && (
          <line
            x1={padL}
            x2={W - padR}
            y1={zeroY}
            y2={zeroY}
            stroke="#CBD2DA"
            strokeWidth={1}
          />
        )}

        {/* Hover crosshair */}
        {hoverIdx != null && (
          <line
            x1={xPos(hoverIdx)}
            x2={xPos(hoverIdx)}
            y1={padT}
            y2={H - padB}
            stroke="#94A3B8"
            strokeWidth={1}
            strokeDasharray="2 2"
          />
        )}

        {/* Series curves: solid actual, dashed projected */}
        {series.map((s) => {
          const actualPts: string[] = [];
          const projPts: string[] = [];
          s.points.forEach((pt, i) => {
            const coord = `${xPos(i).toFixed(1)},${yPos(pt.cumWar).toFixed(1)}`;
            if (!pt.isProj) {
              actualPts.push(coord);
            } else {
              if (projPts.length === 0 && actualPts.length > 0) {
                projPts.push(actualPts[actualPts.length - 1]);
              }
              projPts.push(coord);
            }
          });

          return (
            <g key={s.team}>
              {actualPts.length >= 2 && (
                <polyline
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.strokeWidth}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={actualPts.join(' ')}
                />
              )}
              {projPts.length >= 2 && (
                <polyline
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.strokeWidth}
                  strokeDasharray="4 3"
                  strokeOpacity={0.75}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={projPts.join(' ')}
                />
              )}
              {s.points.map((pt, i) => {
                const isEnd = i === s.points.length - 1;
                const isHov = hoverIdx === i;
                if (!isEnd && !isHov) return null;
                return (
                  <circle
                    key={pt.year}
                    cx={xPos(i)}
                    cy={yPos(pt.cumWar)}
                    r={isHov ? 3.5 : 2.5}
                    fill={pt.isProj ? '#FFFFFF' : s.color}
                    stroke={s.color}
                    strokeWidth={1.6}
                  />
                );
              })}
            </g>
          );
        })}

        {/* Direct end-of-line labels */}
        {endLabels.map((lbl) => (
          <text
            key={lbl.team}
            x={W - padR + 8}
            y={lbl.y + 3}
            className="text-[10.5px] font-mono font-semibold"
            fill={lbl.color}
          >
            {lbl.team} {fmtWar(lbl.finalWar, true)}
          </text>
        ))}

        {/* Clean X-axis year ticks (no redundant 'p' suffix) */}
        {years.map((yr, i) => {
          const step = years.length > 10 ? 2 : 1;
          const showLabel = i === 0 || i === years.length - 1 || i % step === 0;
          return (
            <g key={yr}>
              {showLabel && (
                <text
                  x={xPos(i)}
                  y={H - 6}
                  textAnchor="middle"
                  className={`text-[9.5px] font-mono ${
                    yr > maxActualYear ? 'fill-slate-400' : 'fill-slate-500'
                  }`}
                >
                  {yr}
                </text>
              )}
              <rect
                x={xPos(i) - plotW / Math.max(years.length * 2, 2)}
                y={padT}
                width={plotW / Math.max(years.length, 1)}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

type TradeTableMode = 'completed' | 'unplayed' | 'hybrid';

function SideLedger({
  side,
  receivedCash,
  isProjectedTrade,
  tradeMode,
  showSalaryCol,
}: {
  side: TradeSideDetail;
  receivedCash: boolean;
  isProjectedTrade: boolean;
  tradeMode: TradeTableMode;
  showSalaryCol: boolean;
}) {
  const sortedPlayers = [...side.players_received].sort((a, b) => {
    const aPure = !!a.prospect_fv && a.seasons_with_team === 0 && a.war_with_team === 0;
    const bPure = !!b.prospect_fv && b.seasons_with_team === 0 && b.war_with_team === 0;
    if (aPure !== bPure) return aPure ? 1 : -1;
    if (aPure && bPure) return (b.prospect_value ?? 0) - (a.prospect_value ?? 0);
    return (b.surplus ?? 0) - (a.surplus ?? 0) || b.war_with_team - a.war_with_team;
  });

  const hasAnyRealized = side.players_received.some(
    (p) => p.seasons_with_team > 0 || Math.abs(p.war_with_team || 0) >= 0.05
  );
  const sideWar = isProjectedTrade ? (side.projected_total_war ?? side.total_war) : side.total_war;
  const remProjWar = isProjectedTrade ? 0 : getSideProjectedRemainingWar(side);
  const sideSurplus = isProjectedTrade
    ? (side.projected_total_surplus ?? side.total_surplus)
    : side.total_surplus;
  const sideSalary = isProjectedTrade
    ? (side.projected_total_salary ?? side.total_salary)
    : side.total_salary;

  const transfers: Array<{
    from_team: string;
    to_team: string;
    amount: number;
    amount_m: number;
    direction: 'received' | 'sent';
    note?: string;
  }> = (side as any).cash_transfers || [];

  const isHybrid = tradeMode === 'hybrid';
  const totalColCount = (isHybrid ? 5 : 3) + (showSalaryCol ? 1 : 0);
  const showFooterTotal = side.players_received.length >= 2 || transfers.length > 0;
  const primaryValueHeader =
    tradeMode === 'completed' ? 'Surplus' : tradeMode === 'unplayed' ? 'Proj $' : 'Total $';
  const warHeader = tradeMode === 'unplayed' ? 'WAR / FV' : 'WAR';

  return (
    <section className="bg-white">
      {/* Clean Team Section Header (logo + team name only; totals live once in table) */}
      <div className="px-2.5 md:px-0 pb-1.5 flex items-center gap-1.5 min-w-0">
        <TeamLogo team={side.team} size={18} className="shrink-0" />
        <h2 className="text-[13px] font-bold text-slate-900 tracking-tight truncate">
          {side.team_name} received
        </h2>
      </div>

      {/* Dense Safari-Safe Horizontal-Scroll Player Table (Adaptive Columns) */}
      <div className="relative">
        <div className="overflow-x-auto bg-white">
          <table className="w-full border-separate border-spacing-0 text-[12px] tabular-nums">
            <thead>
              <tr className="bg-slate-100 text-[10.5px] uppercase tracking-wider text-slate-600">
                <th className="sticky left-0 z-20 bg-slate-100 border-t-2 border-navy-700 border-b border-slate-300 border-r border-slate-200 px-2 py-1.5 text-left font-semibold whitespace-nowrap max-w-[146px] sm:max-w-[210px]">
                  Player
                </th>
                <th className="border-t-2 border-navy-700 border-b border-slate-300 px-2 py-1.5 text-right font-semibold whitespace-nowrap">
                  {primaryValueHeader}
                </th>
                <th className="border-t-2 border-navy-700 border-b border-slate-300 px-2 py-1.5 text-right font-semibold whitespace-nowrap">
                  {warHeader}
                </th>
                {isHybrid && (
                  <th className="border-t-2 border-navy-700 border-b border-slate-300 px-2 py-1.5 text-right font-semibold whitespace-nowrap">
                    Realized $
                  </th>
                )}
                {isHybrid && (
                  <th className="border-t-2 border-navy-700 border-b border-slate-300 px-2 py-1.5 text-right font-semibold whitespace-nowrap">
                    Rem. $
                  </th>
                )}
                {showSalaryCol && (
                  <th className="border-t-2 border-navy-700 border-b border-slate-300 px-2 py-1.5 text-right font-semibold whitespace-nowrap">
                    Sal $
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sortedPlayers.map((p, idx) => {
                const isPureProspect =
                  !!p.prospect_fv && p.seasons_with_team === 0 && p.war_with_team === 0;
                const fv = p.trade_prospect_fv ?? p.prospect_fv;
                const totalVal = isPureProspect
                  ? (p.prospect_value ?? 0)
                  : isProjectedTrade
                  ? (p.projected_surplus ?? p.surplus ?? 0)
                  : (p.surplus ?? 0);
                const realSurp = isPureProspect ? null : (p.realized_surplus ?? null);
                const fwdSurp = isPureProspect
                  ? (p.prospect_value ?? null)
                  : p.forward_trade_value != null && Math.abs(p.forward_trade_value) >= 50_000
                  ? p.forward_trade_value
                  : null;
                const salPaid = isProjectedTrade
                  ? (p.projected_salary ?? p.salary_with_team)
                  : p.salary_with_team;

                const actualYears = p.yearly_war || [];
                const lastActual =
                  actualYears.length > 0 ? Math.max(...actualYears.map((y) => y.year)) : null;
                const remProj = (p.projected_yearly_war || []).reduce((acc, yw) => {
                  if (lastActual != null && yw.year <= lastActual) return acc;
                  if (p.control_through != null && yw.year > p.control_through) return acc;
                  return acc + Number(yw.war || 0);
                }, 0);

                let warCell = '—';
                if (p.seasons_with_team > 0 || Math.abs(p.war_with_team || 0) >= 0.05) {
                  warCell =
                    remProj > 0.05 && p.still_on_team
                      ? `${fmtWar(p.war_with_team)} (+${remProj.toFixed(1)})`
                      : fmtWar(p.war_with_team);
                } else if (remProj > 0.05) {
                  warCell = `+${remProj.toFixed(1)} proj`;
                } else if (p.projected_war != null && Math.abs(p.projected_war) >= 0.05) {
                  warCell = `${Number(p.projected_war).toFixed(1)} proj`;
                } else if (fv) {
                  warCell = `FV ${fv}`;
                }

                const metaParts: string[] = [];
                const isActiveProj =
                  p.still_on_team && (remProj > 0.05 || (fwdSurp != null && Math.abs(fwdSurp) >= 50_000));
                if (p.seasons_with_team > 0) {
                  metaParts.push(`${p.seasons_with_team}y`);
                } else if (fv) {
                  // Never duplicate "FV XX" under name when it appears in WAR / FV column
                  metaParts.push('Prospect');
                } else if (p.contract_absorbed) {
                  metaParts.push('Absorbed');
                } else if (isActiveProj) {
                  metaParts.push('MLB');
                } else {
                  metaParts.push('MiLB');
                }
                if (isActiveProj && !fv) {
                  metaParts.push('Active');
                }

                const href = p.has_player_page && p.mlb_id
                  ? `/players/${p.mlb_id}`
                  : p.prospect_id
                  ? `/prospects/${p.prospect_id}`
                  : null;
                const rowBg = idx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white';
                const valCls =
                  totalVal > 40_000
                    ? 'text-gain'
                    : totalVal < -40_000
                    ? 'text-loss'
                    : 'text-slate-600';

                return (
                  <tr key={`${p.mlb_id ?? idx}-${p.name}`} className={`${rowBg} hover:bg-slate-100/70`}>
                    <td
                      className={`sticky left-0 z-10 ${rowBg} border-b border-slate-200/90 border-r border-slate-200 px-2 py-1 max-w-[146px] sm:max-w-[210px]`}
                    >
                      {href ? (
                        <Link
                          to={href}
                          className="block text-[12.5px] font-semibold text-navy-700 hover:underline truncate leading-tight"
                        >
                          {p.name}
                        </Link>
                      ) : (
                        <span className="block text-[12.5px] font-semibold text-slate-800 truncate leading-tight">
                          {p.name}
                        </span>
                      )}
                      <div className="text-[10px] text-slate-500 leading-tight truncate mt-0.5">
                        {metaParts.join(' · ')}
                      </div>
                    </td>
                    <td className={`border-b border-slate-200/90 px-2 py-1 text-right font-mono font-bold whitespace-nowrap ${valCls}`}>
                      {fmtDollars(totalVal, true)}
                    </td>
                    <td className="border-b border-slate-200/90 px-2 py-1 text-right font-mono text-slate-800 whitespace-nowrap">
                      {warCell}
                    </td>
                    {isHybrid && (
                      <td className="border-b border-slate-200/90 px-2 py-1 text-right font-mono text-slate-600 whitespace-nowrap">
                        {realSurp != null ? fmtDollars(realSurp, true) : '—'}
                      </td>
                    )}
                    {isHybrid && (
                      <td className="border-b border-slate-200/90 px-2 py-1 text-right font-mono text-slate-600 whitespace-nowrap">
                        {fwdSurp != null ? fmtDollars(fwdSurp, true) : '—'}
                      </td>
                    )}
                    {showSalaryCol && (
                      <td className="border-b border-slate-200/90 px-2 py-1 text-right font-mono text-slate-600 whitespace-nowrap">
                        {salPaid && salPaid > 0 ? fmtDollars(salPaid) : '—'}
                      </td>
                    )}
                  </tr>
                );
              })}

              {transfers.map((tr, i) => {
                const isRec = tr.direction === 'received';
                return (
                  <tr key={`cash-${i}`} className="bg-slate-50/80" title={tr.note || undefined}>
                    <td className="sticky left-0 z-10 bg-slate-50 border-b border-slate-200/90 border-r border-slate-200 px-2 py-1 text-[11.5px] font-medium text-slate-700 whitespace-nowrap">
                      {isRec ? `Cash from ${tr.from_team}` : `Cash to ${tr.to_team}`}
                    </td>
                    <td
                      className={`border-b border-slate-200/90 px-2 py-1 text-right font-mono font-bold whitespace-nowrap ${
                        isRec ? 'text-gain' : 'text-loss'
                      }`}
                    >
                      {isRec ? `+${fmtDollars(tr.amount)}` : `-${fmtDollars(tr.amount)}`}
                    </td>
                    <td
                      colSpan={totalColCount - 2}
                      className="border-b border-slate-200/90 px-2 py-1 text-right text-[11px] text-slate-400 whitespace-nowrap"
                    >
                      Cash transfer
                    </td>
                  </tr>
                );
              })}

              {transfers.length === 0 && receivedCash && (
                <tr className="bg-slate-50/60">
                  <td colSpan={totalColCount} className="border-b border-slate-200/90 px-2 py-1 text-[11px] text-slate-500">
                    Includes undisclosed cash considerations (excluded from net surplus).
                  </td>
                </tr>
              )}
            </tbody>
            {showFooterTotal && (
              <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-900">
                  <td className="sticky left-0 z-10 bg-slate-100 border-b border-slate-300 border-r border-slate-200 px-2 py-1.5 text-[11px] uppercase tracking-wider text-slate-600 whitespace-nowrap">
                    Total ({side.players_received.length})
                  </td>
                  <td
                    className={`border-b border-slate-300 px-2 py-1.5 text-right font-mono whitespace-nowrap ${
                      sideSurplus > 40_000
                        ? 'text-gain'
                        : sideSurplus < -40_000
                        ? 'text-loss'
                        : 'text-slate-900'
                    }`}
                  >
                    {fmtDollars(sideSurplus, true)}
                  </td>
                  <td className="border-b border-slate-300 px-2 py-1.5 text-right font-mono whitespace-nowrap">
                    {hasAnyRealized
                      ? fmtWar(sideWar)
                      : remProjWar > 0.05
                      ? `+${remProjWar.toFixed(1)} proj`
                      : '—'}
                  </td>
                  {isHybrid && (
                    <td className="border-b border-slate-300 px-2 py-1.5 text-right font-mono text-slate-700 whitespace-nowrap">
                      {hasAnyRealized ? fmtDollars((side as any).total_realized_surplus, true) : '—'}
                    </td>
                  )}
                  {isHybrid && (
                    <td className="border-b border-slate-300 px-2 py-1.5 text-right font-mono text-slate-700 whitespace-nowrap">
                      {Math.abs((side as any).total_forward_tv || 0) >= 50_000
                        ? fmtDollars((side as any).total_forward_tv, true)
                        : '—'}
                    </td>
                  )}
                  {showSalaryCol && (
                    <td className="border-b border-slate-300 px-2 py-1.5 text-right font-mono text-slate-700 whitespace-nowrap">
                      {sideSalary > 0 ? fmtDollars(sideSalary) : '—'}
                    </td>
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {isHybrid && (
          <div
            aria-hidden="true"
            className="md:hidden pointer-events-none absolute top-0 right-0 bottom-0 w-5 bg-gradient-to-l from-white/90 to-transparent"
          />
        )}
      </div>
    </section>
  );
}

export default function TradeDetail() {
  const { tradeId } = useParams<{ tradeId: string }>();
  const navigate = useNavigate();
  const [trade, setTrade] = useState<PastTradeDetailType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cardExportStatus, setCardExportStatus] = useState<'idle' | 'busy' | 'copied' | 'downloaded'>('idle');
  const shareCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!tradeId) return;
    setLoading(true);
    getPastTradeDetail(Number(tradeId))
      .then((res) => {
        setTrade(res);
        document.title = `${res.sides.map((s) => s.team).join(' / ')} Trade (${res.date}) | BaseballValues`;
      })
      .catch(() => setError('Trade not found'))
      .finally(() => setLoading(false));
  }, [tradeId]);

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[60vh]">
        <div className="w-5 h-5 border-2 border-slate-200 border-t-navy-700 rounded-full animate-spin" />
      </div>
    );
  }

  if (error || !trade) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center">
        <h2 className="text-lg font-bold text-ink mb-2">Trade Not Found</h2>
        <p className="text-slate-500 text-sm mb-4">{error || 'This trade could not be loaded.'}</p>
        <Link to="/trades" className="text-navy-700 hover:underline text-sm font-medium">
          &larr; Return to Past Trades
        </Link>
      </div>
    );
  }

  const isProjected = false;
  const cashReceiver = trade.has_cash ? parseCashReceiver(trade.description, trade.sides) : null;

  const sortedSides = [...trade.sides].sort((a, b) => {
    if (a.team === trade.winner) return -1;
    if (b.team === trade.winner) return 1;
    const aSurp = isProjected ? (a.projected_total_surplus ?? a.total_surplus) : a.total_surplus;
    const bSurp = isProjected ? (b.projected_total_surplus ?? b.total_surplus) : b.total_surplus;
    return (bSurp || 0) - (aSurp || 0);
  });


  const surplusGap = Math.abs(
    isProjected ? (trade.projected_surplus_diff ?? trade.surplus_diff ?? 0) : (trade.surplus_diff ?? 0)
  );
  const isClose = surplusGap < 2_500_000;

  const getExportFilename = () => {
    const yr = trade.year || (trade.date ? trade.date.slice(0, 4) : 'trade');
    const teamPart = sortedSides.map((s) => s.team.toUpperCase()).join('-') || String(trade.trade_id);
    return `baseballvalues-trade-${yr}-${teamPart}.png`;
  };

  const handleCopyCard = async () => {
    if (cardExportStatus === 'busy' || !shareCardRef.current) return;
    setCardExportStatus('busy');
    try {
      const outcome = await copyShareCardOrDownload(shareCardRef.current, getExportFilename());
      trackEvent('share_or_export', {
        feature: outcome === 'copied' ? 'past_trade_card_copy' : 'past_trade_card_download',
        page: 'past_trade_detail',
        trade_id: trade.trade_id,
      });
      setCardExportStatus(outcome);
      setTimeout(() => setCardExportStatus('idle'), 2000);
    } catch {
      setCardExportStatus('idle');
    }
  };

  const handleDownloadCard = async () => {
    if (cardExportStatus === 'busy' || !shareCardRef.current) return;
    setCardExportStatus('busy');
    try {
      await downloadShareCard(shareCardRef.current, getExportFilename());
      trackEvent('share_or_export', {
        feature: 'past_trade_card_download',
        page: 'past_trade_detail',
        trade_id: trade.trade_id,
      });
      setCardExportStatus('downloaded');
      setTimeout(() => setCardExportStatus('idle'), 2000);
    } catch {
      setCardExportStatus('idle');
    }
  };

  const handleMobileShareCard = async () => {
    if (cardExportStatus === 'busy' || !shareCardRef.current) return;
    setCardExportStatus('busy');
    try {
      const outcome = await shareOrDownloadMobileCard(
        shareCardRef.current,
        getExportFilename(),
        `${sortedSides.map((s) => s.team).join(' / ')} Trade (${trade.year})`
      );
      trackEvent('share_or_export', {
        feature: outcome === 'shared' ? 'past_trade_card_share' : 'past_trade_card_download',
        page: 'past_trade_detail',
        trade_id: trade.trade_id,
      });
      setCardExportStatus(outcome === 'downloaded' ? 'downloaded' : 'idle');
      if (outcome === 'downloaded') {
        setTimeout(() => setCardExportStatus('idle'), 2000);
      }
    } catch {
      setCardExportStatus('idle');
    }
  };

  const totalRealizedWar = sortedSides.reduce(
    (acc, s) => acc + Number(s.total_war || 0),
    0
  );
  const totalRemProjWar = sortedSides.reduce(
    (acc, s) => acc + getSideProjectedRemainingWar(s),
    0
  );
  const hasRealizedGames = sortedSides.some((s) =>
    s.players_received.some((p) => p.seasons_with_team > 0 || Math.abs(p.war_with_team || 0) >= 0.05)
  );
  const hasRemainingValue = sortedSides.some(
    (s) =>
      Math.abs((s as any).total_forward_tv || 0) >= 50_000 ||
      s.players_received.some(
        (p) =>
          (p.still_on_team && Math.abs(p.forward_trade_value || 0) >= 50_000) ||
          (!!p.prospect_fv && p.seasons_with_team === 0 && Math.abs(p.prospect_value || 0) >= 50_000)
      )
  );
  const tradeMode: TradeTableMode = !hasRealizedGames
    ? 'unplayed'
    : hasRemainingValue || totalRemProjWar > 0.05
    ? 'hybrid'
    : 'completed';
  const hasAnySalary = sortedSides.some(
    (s) => (s.total_salary || 0) > 0 || s.players_received.some((p) => (p.salary_with_team || 0) > 0)
  );
  const showSalaryCol = tradeMode !== 'unplayed' || hasAnySalary;

  return (
    <div className="max-w-6xl mx-auto px-0 md:px-6 py-2.5 md:py-6">
      {/* Compact Top Bar: Back + Date on Left; Share Card on Right */}
      <div className="px-2.5 md:px-0 flex items-center justify-between gap-2 pb-2">
        <div className="flex items-baseline gap-2 min-w-0 text-[11.5px]">
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/trades'))}
            className="font-semibold text-accent-blue hover:underline whitespace-nowrap shrink-0"
          >
            &larr; Past Trades
          </button>
          <span className="text-slate-300">&middot;</span>
          <span className="font-mono text-slate-500 truncate">{fmtDate(trade.date)}</span>
        </div>

        {/* Desktop Share Card Actions */}
        <div className="hidden md:inline-flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopyCard}
            disabled={cardExportStatus === 'busy'}
            data-testid="past-trade-copy-card-btn"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-navy-700 hover:bg-navy-800 disabled:opacity-60 text-xs font-semibold text-white transition-colors"
          >
            {cardExportStatus === 'busy'
              ? 'Rendering…'
              : cardExportStatus === 'copied'
              ? 'Copied!'
              : cardExportStatus === 'downloaded'
              ? 'Saved PNG'
              : 'Copy Card'}
          </button>
          <button
            type="button"
            onClick={handleDownloadCard}
            disabled={cardExportStatus === 'busy'}
            data-testid="past-trade-download-card-btn"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-sm border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-60 text-xs font-semibold text-slate-800 transition-colors"
          >
            PNG
          </button>
        </div>

        {/* Mobile Compact Share Card Action */}
        <button
          type="button"
          onClick={handleMobileShareCard}
          disabled={cardExportStatus === 'busy'}
          data-testid="past-trade-mobile-share-card-btn"
          className="md:hidden text-[11.5px] font-semibold text-navy-700 hover:underline disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {cardExportStatus === 'busy'
            ? 'Rendering…'
            : cardExportStatus === 'downloaded'
            ? 'Saved PNG'
            : 'Share Card'}
        </button>
      </div>

      {/* Flat Compact Title + 1-Line Hairline Summary Strip (Zero Editorial Verdict Cards) */}
      <div className="px-2.5 md:px-0 pb-3 border-b border-slate-200">
        <h1 className="text-[18px] md:text-[24px] font-extrabold text-slate-900 tracking-tight font-display leading-tight">
          {sortedSides.map((s) => s.team_name).join(' / ')}
        </h1>
        <p className="hidden md:block text-[13px] text-slate-600 leading-snug mt-1 max-w-4xl">
          {trade.description}
        </p>

        {/* Crisp 1-Line Hairline Summary Strip */}
        <div className="mt-2 pt-2 border-t border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] font-mono tabular-nums">
          {sortedSides.length >= 2 && (
            <span className="whitespace-nowrap">
              <span className="font-sans text-[10px] uppercase tracking-wider text-slate-500 mr-1.5">
                Net Surplus
              </span>
              <strong className={!isClose ? 'text-gain' : 'text-slate-700'}>
                {!isClose && trade.winner
                  ? `${trade.winner} +${fmtDollars(surplusGap)}`
                  : 'Even'}
              </strong>
            </span>
          )}
          {hasRealizedGames && (
            <span className="whitespace-nowrap">
              <span className="font-sans text-[10px] uppercase tracking-wider text-slate-500 mr-1.5">
                Realized WAR
              </span>
              <strong className="text-slate-900">{fmtWar(totalRealizedWar)}</strong>
            </span>
          )}
          {totalRemProjWar > 0.05 && (
            <span className="whitespace-nowrap">
              <span className="font-sans text-[10px] uppercase tracking-wider text-slate-500 mr-1.5">
                Proj. Rem. WAR
              </span>
              <strong className="text-slate-900">+{totalRemProjWar.toFixed(1)}</strong>
            </span>
          )}
        </div>
      </div>

      {/* TABLE-FIRST: Team Player Breakdowns Immediately Above the Fold (Side-by-Side on Desktop) */}
      <div
        className={
          tradeMode === 'hybrid'
            ? 'mt-4 space-y-5'
            : sortedSides.length >= 3
            ? 'mt-4 space-y-5 lg:space-y-0 lg:grid lg:grid-cols-3 lg:gap-5'
            : 'mt-4 space-y-5 md:space-y-0 md:grid md:grid-cols-2 md:gap-6'
        }
      >
        {sortedSides.map((side) => (
          <SideLedger
            key={side.team}
            side={side}
            receivedCash={cashReceiver === side.team}
            isProjectedTrade={isProjected}
            tradeMode={tradeMode}
            showSalaryCol={showSalaryCol}
          />
        ))}
      </div>

      {trade.has_cash && !sortedSides.some((s) => ((s as any).cash_transfers || []).length > 0) && !cashReceiver && (
        <p className="px-2.5 md:px-0 text-[11.5px] text-slate-500 mt-2.5">
          Includes undisclosed cash considerations (excluded from net surplus).
        </p>
      )}

      {/* CHART-SECOND: Cumulative WAR Trajectory Below Team Tables */}
      <div className="px-2.5 md:px-0 mt-5">
        <CumulativeWarChart sides={sortedSides} />
      </div>

      {/* OFF-SCREEN PRESENTATION-ONLY PAST TRADE SHARE CARD */}
      <div
        className="fixed -left-[9999px] top-0 pointer-events-none"
        aria-hidden="true"
      >
        <PastTradeShareCard
          ref={shareCardRef}
          trade={trade}
          sortedSides={sortedSides}
          cashReceiver={cashReceiver}
        />
      </div>
    </div>
  );
}
