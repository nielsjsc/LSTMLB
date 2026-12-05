import React, { useState, useRef, useEffect, useMemo } from 'react';
import type { TradeValuePoint, Transaction } from '../services/api';

// ─── Helpers ────────────────────────────────────────────────
const fmtDollar = (v: number): string => {
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000).toFixed(0)}M`;
  if (abs >= 1_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
};

const fmtDollarFull = (v: number): string => {
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
};

const fmtWar = (v: number): string => v.toFixed(1);

const fmtDateLabel = (dateStr: string | null | undefined, year: number): string => {
  if (!dateStr) return String(year);
  const d = new Date(dateStr + 'T12:00:00');
  if (isNaN(d.getTime())) return String(year);
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};

// Human-readable transaction-type label
const txnLabel = (t: string | null): string => {
  if (!t) return '';
  const map: Record<string, string> = {
    fa_signing: 'FA Signing',
    traded: 'Traded',
    extension: 'Extension',
    released: 'Released',
    dfa: 'DFA',
    claimed: 'Claimed',
    drafted: 'Drafted',
    international_signing: 'International Signing',
    option: 'Optioned',
    recall: 'Recalled',
    other: 'Other',
  };
  return map[t] ?? t.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

// Convert date string (YYYY-MM-DD) to fractional year for X-axis positioning
const dateToFx = (date: string | null | undefined, year: number): number => {
  if (!date) return year + 0.25;
  const d = new Date(date + 'T12:00:00');
  if (isNaN(d.getTime())) return year + 0.25;
  const yr = d.getFullYear();
  const start = new Date(yr, 0, 1).getTime();
  const end = new Date(yr + 1, 0, 1).getTime();
  return yr + (d.getTime() - start) / (end - start);
};

// Monotone cubic spline (Fritsch-Carlson) — smooth without overshoot
const smoothPath = (pts: { x: number; y: number }[]): string => {
  if (pts.length < 2) return '';
  if (pts.length === 2) return `M${pts[0].x},${pts[0].y}L${pts[1].x},${pts[1].y}`;

  const n = pts.length;
  const slopes: number[] = new Array(n);
  const secants: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x;
    secants[i] = dx === 0 ? 0 : (pts[i + 1].y - pts[i].y) / dx;
  }

  slopes[0] = secants[0];
  for (let i = 1; i < n - 1; i++) {
    const s0 = secants[i - 1];
    const s1 = secants[i];
    if (s0 * s1 <= 0) {
      slopes[i] = 0;
    } else {
      const w0 = 2 * (pts[i].x - pts[i - 1].x);
      const w1 = 2 * (pts[i + 1].x - pts[i].x);
      slopes[i] = (w0 + w1) / (w0 / s0 + w1 / s1);
    }
  }
  slopes[n - 1] = secants[n - 2];

  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < n - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const dx = p2.x - p1.x;
    const cp1x = p1.x + dx / 3;
    const cp1y = p1.y + (slopes[i] * dx) / 3;
    const cp2x = p2.x - dx / 3;
    const cp2y = p2.y - (slopes[i + 1] * dx) / 3;
    d += ` C${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x},${p2.y}`;
  }
  return d;
};

// ─── Chart Constants ────────────────────────────────────────
const MARGIN_DEFAULT = { top: 20, right: 20, bottom: 40, left: 58 };
const MARGIN_MOBILE = { top: 16, right: 12, bottom: 32, left: 44 };
const MOBILE_BREAKPOINT = 480;

const PROSPECT_COLOR = '#7c3aed'; // violet-600
const TXN_COLOR = '#1d4ed8';      // blue-700

const IMPORTANT_TXN = new Set(['TR', 'SFA', 'EXT', 'OPT', 'DFA']);

const txnShortLabel = (t: string): string => {
  const map: Record<string, string> = {
    TR: 'Trade',
    SFA: 'FA Signing',
    EXT: 'Extension',
    OPT: 'Option',
    DFA: 'DFA',
  };
  return map[t] ?? t;
};

type TimeRange = '1y' | '3y' | '5y' | 'all';
const TIME_RANGE_OPTIONS: { key: TimeRange; label: string }[] = [
  { key: '1y', label: '1Y' },
  { key: '3y', label: '3Y' },
  { key: '5y', label: '5Y' },
  { key: 'all', label: 'All' },
];

interface Props {
  data: TradeValuePoint[];
  teamColor: string;
  teamAccent: string;
  transactions?: Transaction[];
}

const TradeValueChart: React.FC<Props> = ({ data, teamColor, teamAccent, transactions }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);
  const [showBand, setShowBand] = useState<boolean>(true);
  const [dims, setDims] = useState({ width: 700, height: 300 });
  const [timeRange, setTimeRange] = useState<TimeRange>('all');

  const activeIdx = pinnedIdx ?? hoverIdx;
  const isMobile = dims.width < MOBILE_BREAKPOINT;
  const MARGIN = isMobile ? MARGIN_MOBILE : MARGIN_DEFAULT;
  const strokeColor = teamAccent || teamColor || '#0f172a';

  // Responsive width via ResizeObserver
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        if (w > 0) {
          const minH = w < MOBILE_BREAKPOINT ? 230 : 240;
          const ratio = w < MOBILE_BREAKPOINT ? 0.52 : 0.36;
          setDims({ width: w, height: Math.min(340, Math.max(minH, w * ratio)) });
        }
      }
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  // Sort all points once so we can determine available ranges
  const allSorted = useMemo(
    () =>
      [...data]
        .map((d) => ({ ...d, _fx: dateToFx(d.date, d.year) }))
        .sort((a, b) => a._fx - b._fx),
    [data],
  );

  // Filter data by selected time range relative to latest point
  const sorted = useMemo(() => {
    if (timeRange === 'all' || allSorted.length === 0) return allSorted;
    const maxFx = allSorted[allSorted.length - 1]._fx;
    const yearsBack = timeRange === '1y' ? 1 : timeRange === '3y' ? 3 : 5;
    const cutoffFx = maxFx - yearsBack;
    const sub = allSorted.filter((d) => d._fx >= cutoffFx);
    return sub.length >= 2 ? sub : allSorted;
  }, [allSorted, timeRange]);

  const totalSpanYears = useMemo(() => {
    if (allSorted.length < 2) return 0;
    return allSorted[allSorted.length - 1]._fx - allSorted[0]._fx;
  }, [allSorted]);

  // Keyboard navigation when a point is pinned
  useEffect(() => {
    if (pinnedIdx == null) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        setPinnedIdx((p) => (p != null && p > 0 ? p - 1 : p));
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        setPinnedIdx((p) => (p != null && p < sorted.length - 1 ? p + 1 : p));
      } else if (e.key === 'Escape') {
        setPinnedIdx(null);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [pinnedIdx, sorted.length]);

  const hasBandData = useMemo(
    () => sorted.some((d) => d.valueP10 != null && d.valueP90 != null),
    [sorted],
  );

  const hasProspectPoints = useMemo(
    () => sorted.some((d) => d.valueType === 'prospect'),
    [sorted],
  );

  // ── X domain ──
  const { minFx, maxFx, adjMinFx, adjMaxFx, fxSpan } = useMemo(() => {
    if (sorted.length === 0) {
      return { minFx: 0, maxFx: 1, adjMinFx: 0, adjMaxFx: 1, fxSpan: 1 };
    }
    const lo = sorted[0]._fx;
    const hi = sorted[sorted.length - 1]._fx;
    const raw = hi - lo;
    const pad = raw > 0 ? raw * 0.04 : 0.5;
    return {
      minFx: lo,
      maxFx: hi,
      adjMinFx: lo - pad,
      adjMaxFx: hi + pad,
      fxSpan: raw + pad * 2,
    };
  }, [sorted]);

  // ── Linear Y domain & nice ticks ──
  const { yMin, yMax, yTicks } = useMemo(() => {
    if (sorted.length === 0) return { yMin: 0, yMax: 1, yTicks: [0] };
    const allY: number[] = [];
    for (const d of sorted) {
      allY.push(d.value);
      if (showBand && d.valueP10 != null) allY.push(d.valueP10);
      if (showBand && d.valueP90 != null) allY.push(d.valueP90);
    }
    let lo = Math.min(...allY);
    let hi = Math.max(...allY);
    // Anchor 0 in view when values are all positive and close to 0
    if (lo > 0 && lo < hi * 0.25) lo = 0;
    if (hi < 0 && Math.abs(hi) < Math.abs(lo) * 0.25) hi = 0;

    const rawRange = hi - lo || Math.max(Math.abs(hi) * 0.4, 1_000_000);
    const rawStep = rawRange / 4.5;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const niceSteps = [1, 2, 2.5, 5, 10];
    const step = mag * (niceSteps.find((n) => n * mag >= rawStep) ?? 10);

    const niceMin = Math.floor((lo - rawRange * 0.06) / step) * step;
    const niceMax = Math.ceil((hi + rawRange * 0.06) / step) * step;

    const ticks: number[] = [];
    for (let t = niceMin; t <= niceMax + step * 0.01; t += step) {
      // Avoid floating-point -0
      ticks.push(Math.abs(t) < step * 1e-6 ? 0 : Math.round(t));
    }
    return { yMin: niceMin, yMax: niceMax, yTicks: ticks };
  }, [sorted, showBand]);

  // Unique integer years for X-axis ticks
  const uniqueYears = useMemo(() => {
    const loYr = Math.ceil(adjMinFx);
    const hiYr = Math.floor(adjMaxFx);
    const yrs: number[] = [];
    for (let yr = loYr; yr <= hiYr; yr++) yrs.push(yr);
    if (yrs.length === 0 && sorted.length > 0) {
      yrs.push(sorted[0].year);
    }
    return yrs;
  }, [adjMinFx, adjMaxFx, sorted]);

  // Transaction annotations within visible window
  const chartTxns = useMemo(() => {
    if (!transactions?.length || sorted.length === 0) return [];
    return transactions
      .filter((t) => IMPORTANT_TXN.has(t.typeCode) && t.date)
      .map((t) => {
        const d = new Date(t.date + 'T12:00:00');
        const yr = isNaN(d.getTime()) ? 0 : d.getFullYear();
        return { ...t, _fx: dateToFx(t.date, yr) };
      })
      .filter((t) => t._fx >= minFx && t._fx <= maxFx);
  }, [transactions, minFx, maxFx, sorted.length]);

  if (sorted.length === 0) return null;

  const plotW = Math.max(dims.width - MARGIN.left - MARGIN.right, 10);
  const plotH = Math.max(dims.height - MARGIN.top - MARGIN.bottom, 10);

  const x = (fx: number) => {
    if (fxSpan === 0) return MARGIN.left + plotW / 2;
    return MARGIN.left + ((fx - adjMinFx) / fxSpan) * plotW;
  };

  const yRange = yMax - yMin || 1;
  const y = (val: number) => MARGIN.top + (1 - (val - yMin) / yRange) * plotH;

  // Main curve & area fill anchored to 0 (when 0 is in range) or bottom
  const linePoints = sorted.map((d) => ({ x: x(d._fx), y: y(d.value) }));
  const linePath = smoothPath(linePoints);
  const baselineY = yMin <= 0 && yMax >= 0 ? y(0) : MARGIN.top + plotH;
  const areaPath =
    linePoints.length > 1
      ? `${linePath}L${linePoints[linePoints.length - 1].x},${baselineY}L${linePoints[0].x},${baselineY}Z`
      : '';

  // P10–P90 confidence band polygon (contiguous segments that have band data)
  const bandPaths: string[] = [];
  if (showBand && hasBandData) {
    let seg: typeof sorted = [];
    const flush = () => {
      if (seg.length >= 2) {
        const upper = seg.map((d) => ({ x: x(d._fx), y: y(d.valueP90!) }));
        const lower = [...seg].reverse().map((d) => ({ x: x(d._fx), y: y(d.valueP10!) }));
        const upperPath = smoothPath(upper);
        const lowerPath = smoothPath(lower);
        bandPaths.push(`${upperPath}L${lower[0].x},${lower[0].y}${lowerPath.slice(1)}Z`);
      }
      seg = [];
    };
    for (const d of sorted) {
      if (d.valueP10 != null && d.valueP90 != null) {
        seg.push(d);
      } else {
        flush();
      }
    }
    flush();
  }

  // Linear-interpolate trade value at an arbitrary fractional-year position
  const interpolateValue = (fx: number): number => {
    if (sorted.length === 1) return sorted[0].value;
    if (fx <= sorted[0]._fx) return sorted[0].value;
    if (fx >= sorted[sorted.length - 1]._fx) return sorted[sorted.length - 1].value;
    for (let i = 0; i < sorted.length - 1; i++) {
      if (sorted[i]._fx <= fx && sorted[i + 1]._fx >= fx) {
        const denom = sorted[i + 1]._fx - sorted[i]._fx;
        const t = denom === 0 ? 0 : (fx - sorted[i]._fx) / denom;
        return sorted[i].value + t * (sorted[i + 1].value - sorted[i].value);
      }
    }
    return sorted[sorted.length - 1].value;
  };

  // Exact midpoint (Voronoi) hit zones so hovering anywhere snaps cleanly to nearest point
  const hitZones = sorted.map((d, i) => {
    const cx = x(d._fx);
    const left = i === 0 ? MARGIN.left : (x(sorted[i - 1]._fx) + cx) / 2;
    const right = i === sorted.length - 1 ? MARGIN.left + plotW : (cx + x(sorted[i + 1]._fx)) / 2;
    return { x: left, width: Math.max(right - left, 1) };
  });

  const hovered = activeIdx != null ? sorted[activeIdx] : null;
  const canPrev = activeIdx != null && activeIdx > 0;
  const canNext = activeIdx != null && activeIdx < sorted.length - 1;
  const goPrev = () => { if (canPrev) setPinnedIdx(activeIdx! - 1); };
  const goNext = () => { if (canNext) setPinnedIdx(activeIdx! + 1); };
  const hoveredYearsControl = hovered?.yearsControl != null ? Math.round(hovered.yearsControl) : null;
  const hoveredOptOutYear = hovered?.optOutYear ?? null;

  const gradId = `tvAreaGrad-${strokeColor.replace(/[^a-zA-Z0-9]/g, '')}`;

  return (
    <div ref={containerRef} className="w-full relative">
      {/* ── Controls Bar ──────── */}
      <div className="flex items-center justify-between gap-2 mb-2 px-1">
        <div className="flex items-center gap-1">
          {TIME_RANGE_OPTIONS.map(({ key, label }) => {
            const minYears = key === '1y' ? 0.5 : key === '3y' ? 1.5 : key === '5y' ? 3.5 : 0;
            const disabled = key !== 'all' && totalSpanYears < minYears;
            return (
              <button
                key={key}
                disabled={disabled}
                onClick={() => { setTimeRange(key); setPinnedIdx(null); setHoverIdx(null); }}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  timeRange === key
                    ? 'bg-slate-900 text-white'
                    : disabled
                      ? 'text-slate-300 cursor-not-allowed'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {hasBandData && (
          <button
            onClick={() => setShowBand((b) => !b)}
            className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
              showBand
                ? 'border-slate-300 bg-slate-50 text-slate-700'
                : 'border-slate-200 bg-white text-slate-400 hover:text-slate-600'
            }`}
          >
            P10–P90 Band
          </button>
        )}
      </div>

      <svg
        ref={svgRef}
        width={dims.width}
        height={dims.height}
        className="select-none"
        onMouseLeave={() => { if (pinnedIdx == null) setHoverIdx(null); }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity={0.14} />
            <stop offset="100%" stopColor={strokeColor} stopOpacity={0.01} />
          </linearGradient>
        </defs>

        {/* ── Y gridlines & linear labels ─────────────────────── */}
        {yTicks.map((t) => (
          <g key={t}>
            <line
              x1={MARGIN.left}
              x2={dims.width - MARGIN.right}
              y1={y(t)}
              y2={y(t)}
              stroke={t === 0 ? 'rgba(15,23,42,0.18)' : 'rgba(15,23,42,0.06)'}
              strokeWidth={1}
              strokeDasharray={t === 0 ? '4,3' : undefined}
            />
            <text
              x={MARGIN.left - 8}
              y={y(t)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-slate-500 tabular-nums"
              fontSize={isMobile ? 9 : 11}
              fontFamily="inherit"
            >
              {fmtDollar(t)}
            </text>
          </g>
        ))}

        {/* ── P10–P90 Uncertainty Band ───────────────────────── */}
        {bandPaths.map((bp, i) => (
          <path
            key={`band-${i}`}
            d={bp}
            fill={strokeColor}
            fillOpacity={0.09}
            stroke="none"
          />
        ))}

        {/* ── Subtle Area Fill ───────────────────────── */}
        {!showBand && areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}

        {/* ── Main Value Line ───────────────────────── */}
        <path
          d={linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={2.25}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* ── Transaction annotation markers ───── */}
        {(() => {
          const items = chartTxns.map((txn) => {
            const cx = x(txn._fx);
            const cy = y(interpolateValue(txn._fx));
            const label = txnShortLabel(txn.typeCode);
            return { txn, cx, cy, label, labelY: MARGIN.top + plotH + 11 };
          });

          if (!isMobile) {
            const byX = [...items].sort((a, b) => a.cx - b.cx);
            const MIN_GAP_X = 44;
            const NUDGE_Y = 10;
            for (let i = 1; i < byX.length; i++) {
              if (Math.abs(byX[i].cx - byX[i - 1].cx) < MIN_GAP_X) {
                byX[i].labelY = byX[i - 1].labelY + NUDGE_Y;
              }
            }
          }

          return items.map((it, i) => (
            <g key={`txn-${i}`}>
              <line
                x1={it.cx}
                x2={it.cx}
                y1={it.cy + 5}
                y2={MARGIN.top + plotH}
                stroke="rgba(29,78,216,0.18)"
                strokeWidth={1}
                strokeDasharray="2,2"
              />
              <circle
                cx={it.cx}
                cy={it.cy}
                r={isMobile ? 3 : 3.5}
                fill={TXN_COLOR}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
              {!isMobile && (
                <text
                  x={it.cx}
                  y={it.labelY}
                  textAnchor="middle"
                  className="fill-blue-700"
                  fontSize={8.5}
                  fontWeight={600}
                  fontFamily="inherit"
                >
                  {it.label}
                </text>
              )}
            </g>
          ));
        })()}

        {/* ── Hover crosshair ────────────────────── */}
        {hovered && activeIdx != null && (
          <line
            x1={x(hovered._fx)}
            x2={x(hovered._fx)}
            y1={MARGIN.top}
            y2={MARGIN.top + plotH}
            stroke="rgba(15,23,42,0.18)"
            strokeWidth={1}
            strokeDasharray="3,3"
          />
        )}

        {/* ── Minimal dots: endpoints, transactions, prospect milestones, and hover ── */}
        {sorted.map((d, i) => {
          const isHovered = activeIdx === i;
          const isProspect = d.valueType === 'prospect';
          const hasTxn = !!d.transactionType;
          const isLast = i === sorted.length - 1;
          if (!isHovered && !hasTxn && !isLast && !isProspect) return null;

          const dotCx = x(d._fx);
          const dotCy = y(d.value);
          const fillColor = isProspect ? PROSPECT_COLOR : hasTxn ? TXN_COLOR : strokeColor;
          const r = isHovered ? 5.5 : isLast ? 4 : 3.5;

          return (
            <g key={`dot-${i}`}>
              {isHovered && (
                <circle cx={dotCx} cy={dotCy} r={10} fill={fillColor} opacity={0.16} />
              )}
              <circle
                cx={dotCx}
                cy={dotCy}
                r={r}
                fill={fillColor}
                stroke="#ffffff"
                strokeWidth={1.75}
              />
            </g>
          );
        })}

        {/* ── Voronoi hit targets for smooth hover + click-to-pin ─── */}
        {hitZones.map((zone, i) => (
          <rect
            key={`hit-${i}`}
            x={zone.x}
            y={MARGIN.top}
            width={zone.width}
            height={plotH}
            fill="transparent"
            style={{ cursor: 'pointer' }}
            onMouseEnter={() => { if (pinnedIdx == null) setHoverIdx(i); }}
            onClick={() => setPinnedIdx((prev) => (prev === i ? null : i))}
            onTouchStart={(e) => { e.preventDefault(); setPinnedIdx((prev) => (prev === i ? null : i)); }}
          />
        ))}

        {/* ── X-axis year labels ───────────────────── */}
        {(() => {
          const maxLabels = isMobile ? Math.floor(plotW / 34) : Math.floor(plotW / 52);
          const step = Math.max(1, Math.ceil(uniqueYears.length / Math.max(maxLabels, 1)));
          return uniqueYears
            .filter((_, i) => i % step === 0 || i === uniqueYears.length - 1)
            .map((yr) => (
              <text
                key={yr}
                x={x(yr)}
                y={dims.height - 6}
                textAnchor="middle"
                className="fill-slate-500 tabular-nums"
                fontSize={isMobile ? 9 : 11}
                fontFamily="inherit"
              >
                {isMobile ? `'${String(yr).slice(-2)}` : yr}
              </text>
            ));
        })()}
      </svg>

      {/* ── Hover / Pinned Tooltip Card ──────────────────────── */}
      {hovered && activeIdx != null && (
        <div
          className={`absolute z-20 ${pinnedIdx != null ? '' : 'pointer-events-none'}`}
          style={{
            left: isMobile ? '50%' : `${x(hovered._fx)}px`,
            top: isMobile ? '8px' : `${Math.max(y(hovered.value) - 8, 96)}px`,
            transform: isMobile
              ? 'translateX(-50%)'
              : `translate(${
                  x(hovered._fx) > MARGIN.left + plotW * 0.65 ? 'calc(-100% - 12px)' : '12px'
                }, -100%)`,
          }}
        >
          <div
            className="bg-white border border-slate-200 rounded-lg shadow-lg px-3.5 py-2.5 text-xs space-y-1"
            style={{ minWidth: isMobile ? '180px' : '216px', maxWidth: isMobile ? '260px' : '320px' }}
          >
            {/* Header: Date + navigation */}
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-100">
              <span className="text-[11px] font-medium text-slate-500">
                {fmtDateLabel(hovered.date, hovered.year)}
              </span>
              <div className="flex items-center gap-1">
                <button
                  onClick={(e) => { e.stopPropagation(); goPrev(); }}
                  disabled={!canPrev}
                  className={`p-0.5 rounded transition-colors ${
                    canPrev ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-100' : 'text-slate-200 cursor-default'
                  }`}
                  aria-label="Previous"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
                </button>
                <span className="text-[10px] text-slate-400 tabular-nums">{activeIdx + 1}/{sorted.length}</span>
                <button
                  onClick={(e) => { e.stopPropagation(); goNext(); }}
                  disabled={!canNext}
                  className={`p-0.5 rounded transition-colors ${
                    canNext ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-100' : 'text-slate-200 cursor-default'
                  }`}
                  aria-label="Next"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6" /></svg>
                </button>
              </div>
            </div>

            {/* Trade value */}
            <div className="flex items-baseline justify-between gap-3 pt-0.5">
              <span className="font-semibold text-slate-900 text-sm tabular-nums">
                {fmtDollarFull(hovered.value)}
              </span>
              {hovered.valueType === 'prospect' && (
                <span className="text-[10px] font-medium text-violet-600">Prospect</span>
              )}
              {hovered.transactionType && (
                <span className="text-[10px] font-medium text-blue-700">{txnLabel(hovered.transactionType)}</span>
              )}
            </div>

            {hovered.valueP10 != null && hovered.valueP90 != null && (
              <div className="text-[11px] text-slate-400 tabular-nums">
                P10–P90: {fmtDollarFull(hovered.valueP10)} to {fmtDollarFull(hovered.valueP90)}
              </div>
            )}

            {hovered.label && (
              <div className="text-slate-600 text-[11px] leading-snug" style={{ wordBreak: 'break-word' }}>
                {hovered.label}
              </div>
            )}

            {/* Visual years of control bar */}
            {hovered.yearsControl != null && hovered.yearsControl > 0 && (() => {
              const yrs = hoveredYearsControl ?? Math.round(hovered.yearsControl!);
              const baseYear = hovered.year;
              const cells = Array.from({ length: Math.min(yrs, 15) }, (_, i) => baseYear + i);
              return (
                <div className="pt-1.5 mt-1 border-t border-slate-100">
                  <div className="flex justify-between items-baseline mb-1">
                    <span className="text-[10px] text-slate-400 font-medium">Contract Control</span>
                    <span className="text-[10px] text-slate-500 tabular-nums">{yrs} yr{yrs > 1 ? 's' : ''}</span>
                  </div>
                  <div className="flex gap-0.5">
                    {cells.map((yr, i) => (
                      <div key={yr} className="flex-1 flex flex-col items-center gap-0.5">
                        <div
                          className="w-full h-3 rounded-sm"
                          style={{
                            backgroundColor: strokeColor,
                            opacity: i === 0 ? 0.9 : 0.45,
                          }}
                        />
                        <span className="text-[8px] text-slate-400 tabular-nums">
                          {String(yr).slice(-2)}
                        </span>
                      </div>
                    ))}
                  </div>
                  {hoveredOptOutYear != null && (
                    <div className="mt-1.5 text-[10px] text-slate-500">
                      Opt-out available in <span className="font-semibold text-slate-700 tabular-nums">{hoveredOptOutYear}</span>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Metadata */}
            {(hovered.projectedWar != null || hovered.projectedSalary != null || hovered.warPerYear != null) && (
              <div className="border-t border-slate-100 pt-1.5 mt-1 space-y-0.5 text-[11px]">
                {hovered.projectedWar != null && (
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-400">Control WAR</span>
                    <span className="text-slate-700 font-medium tabular-nums">{fmtWar(hovered.projectedWar)}</span>
                  </div>
                )}
                {hovered.warPerYear != null && (
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-400">WAR / Year</span>
                    <span className="text-slate-700 font-medium tabular-nums">{fmtWar(hovered.warPerYear)}</span>
                  </div>
                )}
                {hovered.projectedSalary != null && (
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-400">Contract Cost</span>
                    <span className="text-slate-700 font-medium tabular-nums">{fmtDollarFull(hovered.projectedSalary)}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Dynamic Legend ─── */}
      <div className="flex flex-wrap items-center gap-4 mt-2.5 px-1">
        <div className="flex items-center gap-1.5">
          <span className="w-3.5 h-0.5 rounded-full inline-block" style={{ backgroundColor: strokeColor }} />
          <span className="text-[11px] text-slate-500">Trade Surplus</span>
        </div>
        {showBand && hasBandData && (
          <div className="flex items-center gap-1.5">
            <span
              className="w-3.5 h-2.5 rounded-sm inline-block"
              style={{ backgroundColor: strokeColor, opacity: 0.22 }}
            />
            <span className="text-[11px] text-slate-500">P10–P90 Range</span>
          </div>
        )}
        {hasProspectPoints && (
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: PROSPECT_COLOR }} />
            <span className="text-[11px] text-slate-500">Prospect</span>
          </div>
        )}
        {chartTxns.length > 0 && (
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: TXN_COLOR }} />
            <span className="text-[11px] text-slate-500">Transaction</span>
          </div>
        )}
      </div>
    </div>
  );
};

export default TradeValueChart;
