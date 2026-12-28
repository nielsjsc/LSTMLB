import { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  getPastTradeDetail,
  PastTradeDetail as PastTradeDetailType,
  TradeSideDetail,
  TradePlayerDetail,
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
            <span className="text-[10.5px] font-sans text-slate-400">
              <span className="sm:hidden">Tap chart to inspect annual WAR</span>
              <span className="hidden sm:inline">Hover chart to inspect annual WAR</span>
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

function PlayerWarBars({
  actualYears,
  projectedYears,
  scaleMax,
}: {
  actualYears: { year: number; war: number }[];
  projectedYears: { year: number; war: number }[];
  scaleMax: number;
}) {
  const allBars = [
    ...actualYears.map((yw) => ({ year: yw.year, war: Number(yw.war || 0), isProj: false })),
    ...projectedYears.map((yw) => ({ year: yw.year, war: Number(yw.war || 0), isProj: true })),
  ];
  if (allBars.length === 0) return null;

  const hasNeg = allBars.some((b) => b.war < -0.05);
  const posMaxPx = 20;
  const negMaxPx = hasNeg ? 14 : 4;
  const safeMax = Math.max(scaleMax, 2.0);
  const hasBoth = actualYears.length > 0 && projectedYears.length > 0;

  return (
    <div className="mt-2.5">
      <div className="inline-flex flex-wrap items-end">
        {allBars.map((b, idx) => {
          const isFirstProj = hasBoth && idx === actualYears.length;
          const isPos = b.war > 0.05;
          const isNeg = b.war < -0.05;
          const posH = isPos ? Math.max(2, Math.min(posMaxPx, Math.round((b.war / safeMax) * posMaxPx))) : 0;
          const negH = isNeg
            ? Math.max(2, Math.min(negMaxPx, Math.round((Math.abs(b.war) / safeMax) * negMaxPx)))
            : 0;
          const valStr = b.war > 0.05 ? `+${b.war.toFixed(1)}` : b.war < -0.05 ? b.war.toFixed(1) : '0.0';
          const shortYr = `'${String(b.year).slice(-2)}`;

          return (
            <div key={`${b.isProj ? 'p' : 'a'}-${b.year}`} className="flex items-end">
              {isFirstProj && (
                <div className="flex flex-col items-center justify-end px-1 pb-[14px]">
                  <div className="w-px h-5 bg-slate-300" />
                </div>
              )}
              <div
                className="w-[34px] flex flex-col items-center select-none"
                title={`${b.year}${b.isProj ? ' (Projected)' : ''}: ${valStr} WAR`}
              >
                {/* Compact signed value */}
                <span
                  className={`text-[9.5px] font-mono tabular-nums leading-none mb-1 ${
                    b.isProj
                      ? 'text-slate-400'
                      : isPos
                      ? 'text-ink font-medium'
                      : isNeg
                      ? 'text-loss font-medium'
                      : 'text-slate-400'
                  }`}
                >
                  {valStr}
                </span>

                {/* Positive bar region */}
                <div
                  className="w-full flex items-end justify-center"
                  style={{ height: `${posMaxPx}px` }}
                >
                  {isPos && (
                    <div
                      className={`w-[12px] ${
                        b.isProj
                          ? 'bg-slate-200 border border-b-0 border-slate-400 border-dashed'
                          : 'bg-navy-700'
                      }`}
                      style={{ height: `${posH}px` }}
                    />
                  )}
                  {!isPos && !isNeg && <div className="w-[8px] h-[2px] bg-slate-300" />}
                </div>

                {/* Continuous zero baseline */}
                <div className="w-full h-px bg-slate-300" />

                {/* Negative bar region */}
                <div
                  className="w-full flex items-start justify-center"
                  style={{ height: `${negMaxPx}px` }}
                >
                  {isNeg && (
                    <div
                      className={`w-[12px] ${
                        b.isProj
                          ? 'bg-red-100 border border-t-0 border-loss/60 border-dashed'
                          : 'bg-loss/85'
                      }`}
                      style={{ height: `${negH}px` }}
                    />
                  )}
                </div>

                {/* Year label */}
                <span
                  className={`text-[9px] font-mono tabular-nums leading-none mt-1 ${
                    b.isProj ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  {shortYr}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PlayerRow({
  player,
  isProjectedTrade,
  warScaleMax,
  forceExpanded,
}: {
  player: TradePlayerDetail;
  isProjectedTrade: boolean;
  warScaleMax: number;
  forceExpanded: boolean;
}) {
  const [localExpanded, setLocalExpanded] = useState(false);

  useEffect(() => {
    setLocalExpanded(forceExpanded);
  }, [forceExpanded]);

  const actualYears = player.yearly_war || [];
  const lastActualYear =
    actualYears.length > 0 ? Math.max(...actualYears.map((yw) => yw.year)) : null;
  const projectedYears = (player.projected_yearly_war || []).filter((yw) => {
    if (lastActualYear != null && yw.year <= lastActualYear) return false;
    if (player.control_through != null) return yw.year <= player.control_through;
    return true;
  });

  const hasMlbProjection = Boolean(player.has_projection || projectedYears.length > 0);
  const isProspect = !!player.prospect_fv;
  const isPureProspect =
    isProspect && !hasMlbProjection && player.seasons_with_team === 0 && player.war_with_team === 0;
  const milbSummary = !hasMlbProjection && player.seasons_with_team === 0 ? player.milb_summary : null;
  const noData = player.has_data === false && !milbSummary && !isPureProspect && !hasMlbProjection;
  const zeroMlb = noData || isPureProspect || Boolean(milbSummary);

  const canLinkPlayer = Boolean(player.mlb_id);
  const linkTo =
    player.prospect_id && isPureProspect
      ? `/prospects/${player.prospect_id}`
      : canLinkPlayer
      ? `/players/${player.mlb_id}`
      : player.prospect_id
      ? `/prospects/${player.prospect_id}`
      : null;

  const remProjWar = projectedYears.reduce((acc, yw) => acc + Number(yw.war || 0), 0);
  const realizedSurplus = player.realized_surplus ?? (player.war_value - player.salary_with_team);
  const forwardTv = player.forward_trade_value ?? 0;
  const netSurplus = player.cumulative_value ?? player.surplus;
  const salaryShown = isProjectedTrade
    ? (player.projected_salary ?? player.salary_with_team)
    : player.salary_with_team;
  const prodValShown = isProjectedTrade
    ? (player.projected_war_value ?? player.war_value)
    : player.war_value;
  const fvGrade = player.trade_prospect_fv ?? player.prospect_fv;

  // Single compact status tag
  const statusTag = zeroMlb
    ? 'MiLB'
    : player.still_on_team
    ? 'Active'
    : player.departure_year
    ? `Left ${player.departure_year}`
    : null;

  const statusTagClass =
    statusTag === 'Active'
      ? 'text-navy-700 bg-navy-50/70 border-navy-200'
      : 'text-slate-500 bg-slate-50 border-slate-200';

  const hasBreakdown =
    !noData ||
    Boolean(fvGrade) ||
    Boolean(player.ws_championships && player.ws_championships.length > 0);

  const isExpanded = hasBreakdown && localExpanded;

  return (
    <div className="py-3 border-b border-hairline last:border-b-0">
      <div
        role={hasBreakdown ? 'button' : undefined}
        tabIndex={hasBreakdown ? 0 : undefined}
        aria-expanded={hasBreakdown ? isExpanded : undefined}
        onClick={hasBreakdown ? () => setLocalExpanded((v) => !v) : undefined}
        onKeyDown={
          hasBreakdown
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setLocalExpanded((v) => !v);
                }
              }
            : undefined
        }
        className={hasBreakdown ? 'cursor-pointer select-none group' : undefined}
      >
        {/* Line 1: Player link + single status tag on left; bold Net Surplus + chevron on right */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {linkTo ? (
              <Link
                to={linkTo}
                onClick={(e) => e.stopPropagation()}
                className="text-[13.5px] font-semibold text-navy-700 hover:underline truncate"
              >
                {player.name}
              </Link>
            ) : (
              <span className="text-[13.5px] font-semibold text-ink truncate">{player.name}</span>
            )}
            {statusTag && (
              <span
                className={`text-[10px] font-mono px-1.5 py-px border shrink-0 ${statusTagClass}`}
              >
                {statusTag}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!noData && !milbSummary && (
              <span
                className={`text-xs font-mono font-semibold tabular-nums ${
                  netSurplus > 500_000
                    ? 'text-gain'
                    : netSurplus < -500_000
                    ? 'text-loss'
                    : 'text-slate-600'
                }`}
              >
                {fmtDollars(netSurplus, true)}
              </span>
            )}
            {hasBreakdown && (
              <svg
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                className={`w-3.5 h-3.5 text-slate-400 group-hover:text-ink transition-transform duration-150 ${
                  isExpanded ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              >
                <path d="M4.5 6.25L8 9.75l3.5-3.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </div>
        </div>

        {/* Line 2: Clean 1-line summary */}
        <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
          {noData ? (
            <span className="text-slate-400">Did not reach MLB</span>
          ) : milbSummary ? (
            <span className="font-mono text-[11.5px] text-slate-500">
              {milbSummary.season} {milbSummary.level} · {milbSummary.stat_line}
            </span>
          ) : isPureProspect ? (
            <span className="text-slate-400">
              Did not reach MLB
              {player.prospect_value != null && player.prospect_value > 0 && (
                <span className="text-slate-500 font-mono">
                  {' '}
                  · {fmtDollars(player.prospect_value)} prospect value
                </span>
              )}
            </span>
          ) : (
            <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
              <span>
                <strong className="text-ink font-mono">
                  {fmtWar(
                    isProjectedTrade ? (player.projected_war ?? player.war_with_team) : player.war_with_team
                  )}
                </strong>{' '}
                WAR
                {!isProjectedTrade && player.still_on_team && remProjWar > 0.05 && (
                  <span className="text-slate-400 font-mono"> (+{remProjWar.toFixed(1)} proj)</span>
                )}
              </span>
              {player.seasons_with_team > 0 && (
                <>
                  <span className="text-slate-300">·</span>
                  <span>
                    <strong className="text-ink font-mono">{player.seasons_with_team}</strong>{' '}
                    {player.seasons_with_team === 1 ? 'yr' : 'yrs'}
                  </span>
                </>
              )}
              {salaryShown != null && salaryShown > 0 && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="font-mono text-slate-600">{fmtDollars(salaryShown)} paid</span>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Expandable Plain-English Breakdown */}
      {isExpanded && (
        <div className="mt-2.5 pl-3 border-l-2 border-slate-200 space-y-1 text-[11.5px] text-slate-600">
          {!zeroMlb && (
            <div>
              <span className="text-slate-400">Realized:</span>{' '}
              <span className="font-mono font-medium text-ink">
                {fmtDollars(realizedSurplus, true)}
              </span>{' '}
              <span className="text-slate-400 font-mono">
                ({fmtDollars(prodValShown ?? 0)} on-field value &minus; {fmtDollars(salaryShown ?? 0)} salary)
              </span>
            </div>
          )}
          {!zeroMlb && (player.still_on_team || forwardTv !== 0) && (forwardTv !== 0 || remProjWar > 0.05) && (
            <div>
              <span className="text-slate-400">Remaining projection:</span>{' '}
              <span className="font-mono font-medium text-ink">
                {fmtDollars(forwardTv, true)}
              </span>
              {remProjWar > 0.05 && (
                <span className="text-slate-400 font-mono"> (+{remProjWar.toFixed(1)} WAR)</span>
              )}
            </div>
          )}
          {fvGrade && (
            <div>
              <span className="text-slate-400">Prospect grade at trade:</span>{' '}
              <span className="font-mono font-medium text-ink">FV {fvGrade}</span>
              {player.prospect_top_100 && (
                <span className="text-slate-400 font-mono"> · Top 100</span>
              )}
            </div>
          )}
          {player.ws_championships && player.ws_championships.length > 0 && (
            <div>
              <span className="text-amber-700 font-medium">
                ★ World Series champion with club ({player.ws_championships.join(', ')})
              </span>
            </div>
          )}
          {player.contract_absorbed && (
            <div className="text-slate-400">0 MLB games with club · Contract absorbed</div>
          )}
          {(actualYears.length > 0 || projectedYears.length > 0) && (
            <PlayerWarBars
              actualYears={actualYears}
              projectedYears={projectedYears}
              scaleMax={warScaleMax}
            />
          )}
        </div>
      )}
    </div>
  );
}

function SideLedger({
  side,
  receivedCash,
  isProjectedTrade,
  isLeader,
  warScaleMax,
  forceExpanded,
}: {
  side: TradeSideDetail;
  receivedCash: boolean;
  isProjectedTrade: boolean;
  isLeader: boolean;
  warScaleMax: number;
  forceExpanded: boolean;
}) {
  const sortedPlayers = [...side.players_received].sort((a, b) => {
    const aPure = !!a.prospect_fv && a.seasons_with_team === 0 && a.war_with_team === 0;
    const bPure = !!b.prospect_fv && b.seasons_with_team === 0 && b.war_with_team === 0;
    if (aPure !== bPure) return aPure ? 1 : -1;
    if (aPure && bPure) return (b.prospect_value ?? 0) - (a.prospect_value ?? 0);
    return (b.surplus ?? 0) - (a.surplus ?? 0) || b.war_with_team - a.war_with_team;
  });

  const sideWar = isProjectedTrade ? (side.projected_total_war ?? side.total_war) : side.total_war;
  const remProjWar = isProjectedTrade ? 0 : getSideProjectedRemainingWar(side);
  const sideSurplus = isProjectedTrade
    ? (side.projected_total_surplus ?? side.total_surplus)
    : side.total_surplus;
  const sideSalary = isProjectedTrade
    ? (side.projected_total_salary ?? side.total_salary)
    : side.total_salary;

  return (
    <div className="flex flex-col bg-white">
      <div className="px-4 py-3 bg-paper border-b border-hairline flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <TeamLogo team={side.team} size={18} />
            <h3 className="text-sm font-bold text-ink tracking-tight">{side.team_name}</h3>
            {isLeader && (
              <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-gain">
                Leader
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {side.players_received.length}{' '}
            {side.players_received.length === 1 ? 'player' : 'players'}
            {receivedCash ? ' + cash' : ''}
            {sideSalary > 0
              ? ` · ${fmtDollars(sideSalary)} ${isProjectedTrade ? 'proj. salary' : 'paid'}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-4 text-right font-mono tabular-nums shrink-0">
          <div>
            <div className="text-[10px] font-sans uppercase tracking-wider text-slate-400">
              {isProjectedTrade ? 'Proj WAR' : 'WAR'}
            </div>
            <div className="text-sm font-semibold text-ink">
              {fmtWar(sideWar)}
              {remProjWar > 0.05 && (
                <span className="text-[11px] font-normal text-slate-400">
                  {' '}
                  (+{remProjWar.toFixed(1)})
                </span>
              )}
            </div>
          </div>
          <div title="On-Field WAR Value minus Salary Paid">
            <div className="text-[10px] font-sans uppercase tracking-wider text-slate-400">
              Net Surplus
            </div>
            <div
              className={`text-sm font-semibold ${
                sideSurplus > 500_000
                  ? 'text-gain'
                  : sideSurplus < -500_000
                  ? 'text-loss'
                  : 'text-ink'
              }`}
            >
              {fmtDollars(sideSurplus, true)}
            </div>
          </div>
        </div>
      </div>

      <div className="px-4 py-1 flex-1">
        {sortedPlayers.map((p, idx) => (
          <PlayerRow
            key={`${p.mlb_id ?? idx}-${p.name}`}
            player={p}
            isProjectedTrade={isProjectedTrade}
            warScaleMax={warScaleMax}
            forceExpanded={forceExpanded}
          />
        ))}
        {(() => {
          const transfers: Array<{
            from_team: string;
            to_team: string;
            amount: number;
            amount_m: number;
            direction: 'received' | 'sent';
            note?: string;
          }> = (side as any).cash_transfers || [];
          if (transfers.length > 0) {
            return transfers.map((tr, i) => {
              const isRec = tr.direction === 'received';
              return (
                <div
                  key={`cash-${i}`}
                  className="py-2.5 border-t border-hairline flex items-center justify-between gap-2 text-xs"
                  title={tr.note || undefined}
                >
                  <div className="flex items-center gap-2 text-slate-700 min-w-0">
                    <span className="px-1 py-px border border-slate-300 font-mono text-[10px] shrink-0">$</span>
                    <span className="truncate">
                      {isRec
                        ? `${fmtDollars(tr.amount)} cash sent by ${tr.from_team}`
                        : `${fmtDollars(tr.amount)} cash sent to ${tr.to_team}`}
                    </span>
                  </div>
                  <span
                    className={`font-mono font-semibold tabular-nums shrink-0 ${
                      isRec ? 'text-gain' : 'text-loss'
                    }`}
                  >
                    {isRec ? `+${fmtDollars(tr.amount)}` : `-${fmtDollars(tr.amount)}`}
                  </span>
                </div>
              );
            });
          }
          if (receivedCash) {
            return (
              <div className="py-2.5 border-t border-hairline text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <span className="px-1 py-px border border-slate-300 font-mono text-[10px]">$</span>
                  <span>Cash considerations received</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Includes undisclosed cash considerations (excluded from net surplus).
                </p>
              </div>
            );
          }
          return null;
        })()}
      </div>
    </div>
  );
}

export default function TradeDetail() {
  const { tradeId } = useParams<{ tradeId: string }>();
  const navigate = useNavigate();
  const [trade, setTrade] = useState<PastTradeDetailType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showAllBreakdowns, setShowAllBreakdowns] = useState(false);
  const [showFormulaTip, setShowFormulaTip] = useState(false);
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

  const s0 = sortedSides[0];
  const s1 = sortedSides[1];
  const s0War = isProjected ? (s0?.projected_total_war ?? s0?.total_war ?? 0) : (s0?.total_war ?? 0);
  const s1War = isProjected ? (s1?.projected_total_war ?? s1?.total_war ?? 0) : (s1?.total_war ?? 0);
  const warLeader = s0War >= s1War ? s0?.team : s1?.team;
  const warGap = Math.abs(s0War - s1War);

  const surplusGap = Math.abs(
    isProjected ? (trade.projected_surplus_diff ?? trade.surplus_diff ?? 0) : (trade.surplus_diff ?? 0)
  );
  const isClose = surplusGap < 2_500_000;

  // Shared per-season WAR scale across all players in the trade so mini-bars are directly comparable
  let warScaleMax = 2.5;
  for (const side of sortedSides) {
    for (const p of side.players_received || []) {
      for (const yw of p.yearly_war || []) {
        warScaleMax = Math.max(warScaleMax, Math.abs(Number(yw.war || 0)));
      }
      for (const yw of p.projected_yearly_war || []) {
        warScaleMax = Math.max(warScaleMax, Math.abs(Number(yw.war || 0)));
      }
    }
  }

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

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-7">
      <div className="flex items-center justify-between gap-3 mb-4">
        <button
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/trades'))}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-ink transition-colors"
        >
          <span>&larr;</span> Past Trades
        </button>

        {/* Desktop Share Card Actions */}
        <div className="hidden md:inline-flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopyCard}
            disabled={cardExportStatus === 'busy'}
            data-testid="past-trade-copy-card-btn"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm bg-navy-700 hover:bg-navy-800 disabled:opacity-60 text-xs font-semibold text-white transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            {cardExportStatus === 'busy'
              ? 'Rendering…'
              : cardExportStatus === 'copied'
              ? 'Copied!'
              : cardExportStatus === 'downloaded'
              ? 'Downloaded PNG'
              : 'Copy Card'}
          </button>
          <button
            type="button"
            onClick={handleDownloadCard}
            disabled={cardExportStatus === 'busy'}
            data-testid="past-trade-download-card-btn"
            title="Download PNG Share Card"
            aria-label="Download PNG Share Card"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-sm border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-60 text-xs font-semibold text-slate-800 transition-colors"
          >
            <svg className="w-3.5 h-3.5 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3" />
            </svg>
            PNG
          </button>
        </div>

        {/* Mobile Share Card Action */}
        <button
          type="button"
          onClick={handleMobileShareCard}
          disabled={cardExportStatus === 'busy'}
          data-testid="past-trade-mobile-share-card-btn"
          className="md:hidden inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-sm bg-navy-700 hover:bg-navy-800 disabled:opacity-60 text-xs font-semibold text-white transition-colors shrink-0"
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          {cardExportStatus === 'busy'
            ? 'Rendering…'
            : cardExportStatus === 'downloaded'
            ? 'Saved PNG'
            : 'Share Card'}
        </button>
      </div>

      {/* Editorial Ledger Header */}
      <div className="border-t-2 border-navy-700 pt-4 pb-5">
        <div className="flex flex-wrap items-center gap-2 mb-1.5 text-xs">
          <span className="font-mono text-slate-500">{fmtDate(trade.date)}</span>
          {trade.ws_championship_years && trade.ws_championship_years.length > 0 && (
            <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-px border border-amber-300 bg-amber-50 text-amber-800 font-semibold">
              ★ WS Champ {trade.ws_championship_years.join(', ')}
            </span>
          )}
          {trade.has_ptbnl && (
            <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-px border border-slate-200 text-slate-500">
              PTBNL
            </span>
          )}
          {trade.n_teams > 2 && (
            <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-px border border-slate-300 text-slate-600">
              {trade.n_teams}-Team
            </span>
          )}
        </div>

        <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight font-display leading-none mb-2">
          {sortedSides.map((s) => s.team_name).join(' / ')}
        </h1>

        <p className="text-[13.5px] text-slate-600 leading-relaxed max-w-4xl mb-5">
          {trade.description}
        </p>

        {/* Crisp 4-Column Verdict Strip */}
        {(() => {
          const isOneSided = sortedSides.length < 2;
          return (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3.5 border-t border-hairline">
                <div>
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                    {isOneSided ? 'Transaction Type' : 'Trade Winner'}
                  </div>
                  <div className="text-sm sm:text-base font-bold text-ink mt-0.5">
                    {isOneSided
                      ? 'One-Sided / PTBNL'
                      : !isClose && trade.winner_name
                      ? trade.winner_name
                      : 'Even'}
                  </div>
                </div>

                <div className="relative">
                  <div className="flex items-center gap-1 text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                    <span>{isOneSided ? 'Recorded Surplus' : 'Surplus Advantage'}</span>
                    <button
                      type="button"
                      onClick={() => setShowFormulaTip((v) => !v)}
                      onBlur={() => setShowFormulaTip(false)}
                      aria-label="How Cumulative Value is calculated"
                      className="inline-flex items-center justify-center p-1.5 -m-1.5 text-slate-400 hover:text-navy-700 transition-colors"
                    >
                      <span className="inline-flex items-center justify-center w-4 h-4 rounded-full border border-slate-300 text-[9px] font-mono leading-none">
                        i
                      </span>
                    </button>
                  </div>
                  {showFormulaTip && (
                    <div className="absolute left-0 top-6 z-20 w-64 sm:w-72 p-2.5 bg-white border border-slate-200 shadow-md text-[11px] text-slate-600 leading-snug font-sans normal-case tracking-normal">
                      <span className="font-semibold text-ink">
                        Cumulative Value = Realized Surplus + Forward Trade Value
                      </span>{' '}
                      accrued strictly while on the acquiring club (forward TV is $0 once a player departs or hits Free Agency).
                    </div>
                  )}
                  <div className="text-sm sm:text-base font-mono font-semibold text-gain tabular-nums mt-0.5">
                    {isOneSided
                      ? fmtDollars(s0 ? (isProjected ? (s0.projected_total_surplus ?? s0.total_surplus) : s0.total_surplus) : 0, true)
                      : isClose
                      ? 'Even'
                      : `+${fmtDollars(surplusGap)}`}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                    {isOneSided ? 'Acquiring Club' : 'WAR Advantage'}
                  </div>
                  <div className="text-sm sm:text-base font-mono font-semibold tabular-nums mt-0.5 text-ink">
                    {isOneSided
                      ? s0?.team || '—'
                      : warGap < 0.05 || !warLeader
                      ? 'Even'
                      : `${warLeader} +${warGap.toFixed(1)} WAR`}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                    {isOneSided ? 'Recorded WAR' : 'Combined Trade WAR'}
                  </div>
                  <div className="text-sm sm:text-base font-mono font-semibold text-ink tabular-nums mt-0.5">
                    {fmtWar(isProjected ? (trade.projected_total_war ?? trade.total_trade_war) : trade.total_trade_war)} WAR
                  </div>
                </div>
              </div>
              {isOneSided && (
                <p className="mt-2.5 text-xs text-slate-500">
                  Single-side transaction record (e.g., PTBNL completion or cash purchase); the outgoing return was logged under a separate transaction date.
                </p>
              )}
            </>
          );
        })()}

      </div>

      {/* Compact Publication-Grade WAR Timeline */}
      <CumulativeWarChart sides={sortedSides} />

      {/* Ledger Utility Row: Expand All toggle + watermark */}
      <div className="flex items-center justify-between gap-2 mb-2 text-[11px]">
        <button
          type="button"
          onClick={() => setShowAllBreakdowns((v) => !v)}
          className="text-navy-700 hover:underline underline-offset-2 font-medium transition-colors"
        >
          {showAllBreakdowns ? 'Hide full breakdown' : 'Show full breakdown'}
        </button>
        <span className="font-mono text-slate-400 select-none">baseballvalues.com</span>
      </div>

      {/* Unified Side-by-Side Club Ledgers */}
      <div
        className={`border border-hairline grid grid-cols-1 divide-y md:divide-y-0 md:divide-x divide-hairline ${
          sortedSides.length >= 3 ? 'lg:grid-cols-3' : 'md:grid-cols-2'
        }`}
      >
        {sortedSides.map((side) => (
          <SideLedger
            key={side.team}
            side={side}
            receivedCash={cashReceiver === side.team}
            isProjectedTrade={isProjected}
            isLeader={!isClose && side.team === trade.winner}
            warScaleMax={warScaleMax}
            forceExpanded={showAllBreakdowns}
          />
        ))}
      </div>
      {trade.has_cash && !sortedSides.some((s) => ((s as any).cash_transfers || []).length > 0) && !cashReceiver && (
        <p className="text-xs text-slate-500 mt-3">
          Includes undisclosed cash considerations (excluded from net surplus).
        </p>
      )}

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
