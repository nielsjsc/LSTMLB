import React, { useState, useRef, useEffect, useMemo } from 'react';
import type { TradeValuePoint, Transaction } from '../services/api';

// ─── Formatting Helpers ─────────────────────────────────────
const fmtDollar = (v: number): string => {
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000_000).toFixed(0)}M`;
  if (abs >= 1_000) return `${v < 0 ? '-' : ''}$${(abs / 1_000).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
};

const fmtDollarFull = (v: number, signed = false): string => {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : signed && v > 0 ? '+' : '';
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return `${sign}$${Math.round(abs)}`;
};

const fmtWar = (v: number): string => v.toFixed(1);

const fmtDateLabel = (dateStr: string | null | undefined, year: number): string => {
  if (!dateStr) return String(year);
  const d = new Date(dateStr + 'T12:00:00');
  if (isNaN(d.getTime())) return String(year);
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};

const txnLabel = (t: string | null | undefined): string => {
  if (!t) return '';
  const map: Record<string, string> = {
    fa_signing: 'FA Signing',
    traded: 'Traded',
    extension: 'Extension',
    released: 'Released',
    dfa: 'DFA',
    claimed: 'Claimed',
    drafted: 'Drafted',
    international_signing: 'Int\'l Signing',
    elected_fa: 'Free Agent',
    opt_out: 'Opt-Out',
  };
  return map[t] ?? t.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

const txnShortLabel = (t: string): string => {
  const map: Record<string, string> = {
    TR: 'Trade',
    SFA: 'FA',
    EXT: 'Ext',
    OPT: 'Opt',
    DFA: 'DFA',
  };
  return map[t] ?? t;
};

const dateToFx = (date: string | null | undefined, year: number): number => {
  if (!date) return year + 0.25;
  const d = new Date(date + 'T12:00:00');
  if (isNaN(d.getTime())) return year + 0.25;
  const yr = d.getFullYear();
  const start = new Date(yr, 0, 1).getTime();
  const end = new Date(yr + 1, 0, 1).getTime();
  return yr + (d.getTime() - start) / (end - start);
};

// Monotone cubic spline (Fritsch-Carlson) within continuous segments
const smoothPath = (pts: { x: number; y: number }[]): string => {
  if (pts.length < 2) return '';
  if (pts.length === 2) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}L${pts[1].x.toFixed(1)},${pts[1].y.toFixed(1)}`;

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

  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const dx = p2.x - p1.x;
    const cp1x = p1.x + dx / 3;
    const cp1y = p1.y + (slopes[i] * dx) / 3;
    const cp2x = p2.x - dx / 3;
    const cp2y = p2.y - (slopes[i + 1] * dx) / 3;
    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
};

// Restrained editorial ink palette (matches TradeDetail.tsx)
const INK_NAVY = '#0C2340';
const INK_PROSPECT = '#5A6778';
const INK_EVENT = '#9A4A3A';
const IMPORTANT_TXN = new Set(['TR', 'SFA', 'EXT', 'OPT', 'DFA']);

const MARGIN_DEFAULT = { top: 18, right: 56, bottom: 28, left: 52 };
const MARGIN_MOBILE = { top: 14, right: 40, bottom: 24, left: 42 };
const MOBILE_BREAKPOINT = 480;

type TimeRange = '1y' | '3y' | '5y' | 'all';
type MetricMode = 'surplus' | 'war';

const TIME_RANGE_OPTIONS: { key: TimeRange; label: string }[] = [
  { key: '1y', label: '1Y' },
  { key: '3y', label: '3Y' },
  { key: '5y', label: '5Y' },
  { key: 'all', label: 'All' },
];

interface Props {
  data: TradeValuePoint[];
  teamColor?: string;
  teamAccent?: string;
  transactions?: Transaction[];
}

const TradeValueChart: React.FC<Props> = ({ data, transactions }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);
  // Default P10-P90 band OFF so wide long-contract bands never crush the actual trajectory
  const [showBand, setShowBand] = useState<boolean>(false);
  const [metric, setMetric] = useState<MetricMode>('surplus');
  const [timeRange, setTimeRange] = useState<TimeRange>('all');
  const [dims, setDims] = useState({ width: 720, height: 224 });

  const activeIdx = pinnedIdx ?? hoverIdx;
  const isMobile = dims.width < MOBILE_BREAKPOINT;
  const MARGIN = isMobile ? MARGIN_MOBILE : MARGIN_DEFAULT;

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        if (w > 0) {
          const h = w < MOBILE_BREAKPOINT ? 196 : Math.min(236, Math.max(204, Math.round(w * 0.28)));
          setDims({ width: w, height: h });
        }
      }
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const allSorted = useMemo(
    () =>
      [...data]
        .map((d) => ({ ...d, _fx: dateToFx(d.date, d.year) }))
        .sort((a, b) => a._fx - b._fx),
    [data]
  );

  const hasWarData = useMemo(
    () => allSorted.some((d) => d.projectedWar != null && d.projectedWar > 0),
    [allSorted]
  );

  const sorted = useMemo(() => {
    const base =
      metric === 'war'
        ? allSorted.filter((d) => d.projectedWar != null)
        : allSorted;
    if (timeRange === 'all' || base.length === 0) return base;
    const maxFx = base[base.length - 1]._fx;
    const yearsBack = timeRange === '1y' ? 1 : timeRange === '3y' ? 3 : 5;
    const cutoffFx = maxFx - yearsBack;
    const sub = base.filter((d) => d._fx >= cutoffFx);
    return sub.length >= 2 ? sub : base;
  }, [allSorted, timeRange, metric]);

  const totalSpanYears = useMemo(() => {
    if (allSorted.length < 2) return 0;
    return allSorted[allSorted.length - 1]._fx - allSorted[0]._fx;
  }, [allSorted]);

  useEffect(() => {
    setHoverIdx(null);
    setPinnedIdx(null);
  }, [timeRange, metric]);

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

  const getYVal = (d: (typeof sorted)[number]): number =>
    metric === 'war' ? Number(d.projectedWar ?? 0) : d.value;

  const hasBandData = useMemo(
    () => metric === 'surplus' && sorted.some((d) => d.valueP10 != null && d.valueP90 != null),
    [sorted, metric]
  );

  // At-a-glance KPI strip (Current, Career Peak, Range Change)
  const kpis = useMemo(() => {
    if (allSorted.length === 0) return null;
    const latest = allSorted[allSorted.length - 1];
    const first = sorted[0] ?? allSorted[0];
    let peak = allSorted[0];
    for (const pt of allSorted) {
      if (pt.value > peak.value) peak = pt;
    }
    const delta = latest.value - first.value;
    return { latest, peak, delta, rangeStart: first };
  }, [allSorted, sorted]);

  // X domain
  const { minFx, maxFx, adjMinFx, adjMaxFx, fxSpan } = useMemo(() => {
    if (sorted.length === 0) {
      return { minFx: 0, maxFx: 1, adjMinFx: 0, adjMaxFx: 1, fxSpan: 1 };
    }
    const lo = sorted[0]._fx;
    const hi = sorted[sorted.length - 1]._fx;
    const raw = hi - lo;
    const pad = raw > 0 ? raw * 0.03 : 0.5;
    return {
      minFx: lo,
      maxFx: hi,
      adjMinFx: lo - pad,
      adjMaxFx: hi + pad,
      fxSpan: raw + pad * 2,
    };
  }, [sorted]);

  // Linear Y domain & crisp ticks
  const { yMin, yMax, yTicks } = useMemo(() => {
    if (sorted.length === 0) return { yMin: 0, yMax: 1, yTicks: [0] };
    const allY: number[] = [];
    for (const d of sorted) {
      allY.push(getYVal(d));
      if (metric === 'surplus' && showBand && d.valueP10 != null) allY.push(d.valueP10);
      if (metric === 'surplus' && showBand && d.valueP90 != null) allY.push(d.valueP90);
    }
    let lo = Math.min(...allY);
    let hi = Math.max(...allY);
    if (lo > 0 && lo < hi * 0.3) lo = 0;
    if (hi < 0 && Math.abs(hi) < Math.abs(lo) * 0.3) hi = 0;

    const minRange = metric === 'war' ? 2 : 2_000_000;
    const rawRange = Math.max(hi - lo, minRange);
    const rawStep = rawRange / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const niceSteps = [1, 2, 2.5, 5, 10];
    const step = mag * (niceSteps.find((n) => n * mag >= rawStep) ?? 10);

    const niceMin = Math.floor((lo - rawRange * 0.05) / step) * step;
    const niceMax = Math.ceil((hi + rawRange * 0.05) / step) * step;

    const ticks: number[] = [];
    for (let t = niceMin; t <= niceMax + step * 0.01; t += step) {
      ticks.push(Math.abs(t) < step * 1e-6 ? 0 : Math.round(t * 100) / 100);
    }
    return { yMin: niceMin, yMax: niceMax, yTicks: ticks };
  }, [sorted, showBand, metric]);

  const uniqueYears = useMemo(() => {
    const loYr = Math.ceil(adjMinFx);
    const hiYr = Math.floor(adjMaxFx);
    const yrs: number[] = [];
    for (let yr = loYr; yr <= hiYr; yr++) yrs.push(yr);
    if (yrs.length === 0 && sorted.length > 0) yrs.push(sorted[0].year);
    return yrs;
  }, [adjMinFx, adjMaxFx, sorted]);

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
  const x = (fx: number) => MARGIN.left + ((fx - adjMinFx) / Math.max(fxSpan, 1e-6)) * plotW;
  const y = (val: number) => MARGIN.top + ((yMax - val) / Math.max(yMax - yMin, 1e-6)) * plotH;

  // Prospect era shading region (ends cleanly at the player's last pre-debut prospect point)
  const firstProspectIdx = sorted.findIndex((d) => d.valueType === 'prospect');
  let lastProspectIdx = -1;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].valueType === 'prospect') {
      lastProspectIdx = i;
      break;
    }
  }
  const prospectBand =
    firstProspectIdx !== -1 && lastProspectIdx > firstProspectIdx
      ? {
          x1: x(sorted[firstProspectIdx]._fx),
          x2: x(sorted[lastProspectIdx]._fx),
        }
      : null;

  // Split curve into clean segments on Prospect->MLB and Free Agent ($0) transitions
  const lineSegments: { pts: { x: number; y: number }[]; isProspectOnly: boolean }[] = [];
  let curSeg: { x: number; y: number }[] = [];
  let curProspectOnly = sorted[0]?.valueType === 'prospect';
  for (let i = 0; i < sorted.length; i++) {
    const pt = sorted[i];
    const coord = { x: x(pt._fx), y: y(getYVal(pt)) };
    const prev = i > 0 ? sorted[i - 1] : null;
    const isRegimeBreak =
      prev != null &&
      ((prev.valueType === 'free_agent' && pt.valueType !== 'free_agent') ||
        (prev.valueType !== 'free_agent' && pt.valueType === 'free_agent') ||
        (prev.valueType === 'prospect' && pt.valueType !== 'prospect'));

    if (isRegimeBreak && curSeg.length > 0) {
      lineSegments.push({ pts: curSeg, isProspectOnly: curProspectOnly });
      curSeg = [curSeg[curSeg.length - 1], coord];
      curProspectOnly = pt.valueType === 'prospect';
    } else {
      curSeg.push(coord);
      if (pt.valueType !== 'prospect') curProspectOnly = false;
    }
  }
  if (curSeg.length > 0) {
    lineSegments.push({ pts: curSeg, isProspectOnly: curProspectOnly });
  }

  // P10-P90 uncertainty band polygon
  const bandPaths: string[] = [];
  if (showBand && hasBandData) {
    let run: typeof sorted = [];
    const flushBand = () => {
      if (run.length >= 2) {
        const upper = run.map((d) => `${x(d._fx).toFixed(1)},${y(d.valueP90!).toFixed(1)}`);
        const lower = [...run]
          .reverse()
          .map((d) => `${x(d._fx).toFixed(1)},${y(d.valueP10!).toFixed(1)}`);
        bandPaths.push(`M${upper.join('L')}L${lower.join('L')}Z`);
      }
      run = [];
    };
    for (const d of sorted) {
      if (d.valueP10 != null && d.valueP90 != null) {
        run.push(d);
      } else {
        flushBand();
      }
    }
    flushBand();
  }

  // Voronoi-style hit strips for smooth scrubbing
  const hitZones = sorted.map((d, i) => {
    const cx = x(d._fx);
    const left = i === 0 ? MARGIN.left : (x(sorted[i - 1]._fx) + cx) / 2;
    const right = i === sorted.length - 1 ? MARGIN.left + plotW : (cx + x(sorted[i + 1]._fx)) / 2;
    return { x: left, width: Math.max(right - left, 4) };
  });

  const interpolateY = (fx: number): number => {
    if (sorted.length === 0) return 0;
    if (fx <= sorted[0]._fx) return getYVal(sorted[0]);
    if (fx >= sorted[sorted.length - 1]._fx) return getYVal(sorted[sorted.length - 1]);
    for (let i = 0; i < sorted.length - 1; i++) {
      if (fx >= sorted[i]._fx && fx <= sorted[i + 1]._fx) {
        const span = sorted[i + 1]._fx - sorted[i]._fx;
        const t = span > 0 ? (fx - sorted[i]._fx) / span : 0;
        return getYVal(sorted[i]) + t * (getYVal(sorted[i + 1]) - getYVal(sorted[i]));
      }
    }
    return getYVal(sorted[sorted.length - 1]);
  };

  const hovered = activeIdx != null ? sorted[activeIdx] : null;
  const lastPt = sorted[sorted.length - 1];
  const lastVal = getYVal(lastPt);

  return (
    <div ref={containerRef} className="w-full">
      {/* Top KPI + Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-hairline">
        {kpis && (
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 font-mono tabular-nums">
            <div>
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 mr-1.5">
                Current
              </span>
              <span className="text-sm font-bold text-ink">{fmtDollarFull(kpis.latest.value)}</span>
            </div>
            <div>
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 mr-1.5">
                Peak
              </span>
              <span className="text-xs font-semibold text-ink">{fmtDollarFull(kpis.peak.value)}</span>
              <span className="text-[10.5px] text-slate-400 ml-1">
                ({fmtDateLabel(kpis.peak.date, kpis.peak.year)})
              </span>
            </div>
            {sorted.length >= 2 && (
              <div>
                <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 mr-1.5">
                  {timeRange === 'all' ? 'Career' : timeRange.toUpperCase()}
                </span>
                <span
                  className={`text-xs font-semibold ${
                    kpis.delta > 500_000
                      ? 'text-gain'
                      : kpis.delta < -500_000
                      ? 'text-loss'
                      : 'text-slate-600'
                  }`}
                >
                  {fmtDollarFull(kpis.delta, true)}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Controls: Metric toggle, P10-P90 toggle, Time Range */}
        <div className="flex flex-wrap items-center gap-2">
          {hasWarData && (
            <div className="inline-flex border border-hairline bg-white">
              <button
                type="button"
                onClick={() => setMetric('surplus')}
                className={`px-2 py-0.5 text-[10.5px] font-mono font-semibold transition-colors ${
                  metric === 'surplus'
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-500 hover:text-ink'
                }`}
              >
                Surplus $
              </button>
              <button
                type="button"
                onClick={() => setMetric('war')}
                className={`px-2 py-0.5 text-[10.5px] font-mono font-semibold border-l border-hairline transition-colors ${
                  metric === 'war'
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-500 hover:text-ink'
                }`}
              >
                Control WAR
              </button>
            </div>
          )}

          {hasBandData && (
            <button
              type="button"
              onClick={() => setShowBand((b) => !b)}
              className={`px-2 py-0.5 text-[10.5px] font-mono border transition-colors ${
                showBand
                  ? 'border-navy-700 text-navy-700 bg-paper font-semibold'
                  : 'border-hairline text-slate-500 hover:text-ink bg-white'
              }`}
            >
              P10–P90
            </button>
          )}

          {totalSpanYears > 1.5 && (
            <div className="inline-flex border border-hairline bg-white">
              {TIME_RANGE_OPTIONS.map((opt, idx) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setTimeRange(opt.key)}
                  className={`px-2 py-0.5 text-[10.5px] font-mono transition-colors ${
                    idx > 0 ? 'border-l border-hairline' : ''
                  } ${
                    timeRange === opt.key
                      ? 'bg-navy-700 text-white font-semibold'
                      : 'text-slate-500 hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Fixed-Height Editorial Hover Readout (Zero Layout Shift, Never Covers the Curve) */}
      <div className="min-h-[28px] py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums border-b border-hairline/60">
        {hovered ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="font-semibold text-ink">
                {fmtDateLabel(hovered.date, hovered.year)}
              </span>
              <span className="font-bold text-navy-700">
                {metric === 'war'
                  ? `${fmtWar(Number(hovered.projectedWar ?? 0))} WAR`
                  : fmtDollarFull(hovered.value)}
              </span>
              {hovered.valueType === 'prospect' && (
                <span className="text-[10px] font-sans uppercase tracking-wider px-1 py-px border border-slate-300 text-slate-600">
                  Prospect
                </span>
              )}
              {hovered.transactionType && (
                <span className="text-[10px] font-sans uppercase tracking-wider px-1 py-px border border-slate-300 text-ink">
                  {txnLabel(hovered.transactionType)}
                </span>
              )}
              {hovered.yearsControl != null && hovered.yearsControl > 0 && (
                <span className="text-slate-500">
                  {Math.round(hovered.yearsControl)}y ctrl
                </span>
              )}
              {hovered.projectedWar != null && metric === 'surplus' && (
                <span className="text-slate-500">{fmtWar(hovered.projectedWar)} WAR</span>
              )}
              {hovered.projectedSalary != null && (
                <span className="text-slate-500">
                  {fmtDollarFull(hovered.projectedSalary)} sal
                </span>
              )}
              {metric === 'surplus' && hovered.valueP10 != null && hovered.valueP90 != null && showBand && (
                <span className="text-slate-400">
                  [{fmtDollar(hovered.valueP10)} to {fmtDollar(hovered.valueP90)}]
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 min-w-0">
              {hovered.label && (
                <span className="font-sans text-[11px] text-slate-500 truncate max-w-[340px]">
                  {hovered.label}
                </span>
              )}
              {pinnedIdx != null && (
                <button
                  type="button"
                  onClick={() => setPinnedIdx(null)}
                  className="text-[10px] font-sans text-slate-400 hover:text-ink underline shrink-0"
                >
                  Unpin
                </button>
              )}
            </div>
          </>
        ) : (
          <span className="text-[10.5px] font-sans text-slate-400">
            Hover or click chart to inspect valuation snapshots &amp; transactions
          </span>
        )}
      </div>

      {/* Main SVG Plot */}
      <svg
        width={dims.width}
        height={dims.height}
        className="select-none overflow-visible mt-1"
        onMouseLeave={() => {
          if (pinnedIdx == null) setHoverIdx(null);
        }}
      >
        {/* Subtle Prospect Era Background Shading */}
        {prospectBand && (
          <g>
            <rect
              x={prospectBand.x1}
              y={MARGIN.top}
              width={Math.max(0, prospectBand.x2 - prospectBand.x1)}
              height={plotH}
              fill="#F7F7F5"
            />
            <line
              x1={prospectBand.x2}
              x2={prospectBand.x2}
              y1={MARGIN.top}
              y2={MARGIN.top + plotH}
              stroke="#D4D8DF"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            {prospectBand.x2 - prospectBand.x1 > 46 && (
              <text
                x={prospectBand.x1 + 5}
                y={MARGIN.top + 10}
                className="fill-slate-400 text-[8.5px] font-mono uppercase tracking-wider"
              >
                Prospect
              </text>
            )}
          </g>
        )}

        {/* Horizontal Gridlines & Y Labels */}
        {yTicks.map((t) => {
          const yPos = y(t);
          const isZero = t === 0;
          return (
            <g key={t}>
              <line
                x1={MARGIN.left}
                x2={MARGIN.left + plotW}
                y1={yPos}
                y2={yPos}
                stroke={isZero ? '#CBD2DA' : '#EEF0F3'}
                strokeWidth={1}
              />
              <text
                x={MARGIN.left - 8}
                y={yPos + 3}
                textAnchor="end"
                className="fill-slate-400 text-[9.5px] font-mono tabular-nums"
              >
                {metric === 'war' ? `${t}` : fmtDollar(t)}
              </text>
            </g>
          );
        })}

        {/* Optional P10–P90 Band */}
        {bandPaths.map((bp, i) => (
          <path key={`band-${i}`} d={bp} fill={INK_NAVY} fillOpacity={0.07} stroke="none" />
        ))}

        {/* Value Curve Segments */}
        {lineSegments.map((seg, i) => (
          <path
            key={`seg-${i}`}
            d={smoothPath(seg.pts)}
            fill="none"
            stroke={seg.isProspectOnly ? INK_PROSPECT : INK_NAVY}
            strokeWidth={seg.isProspectOnly ? 1.6 : 2}
            strokeDasharray={seg.isProspectOnly ? '4 3' : undefined}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}

        {/* Transaction Annotation Markers */}
        {chartTxns.map((txn, i) => {
          const cx = x(txn._fx);
          const cy = y(interpolateY(txn._fx));
          return (
            <g key={`txn-${i}`}>
              <line
                x1={cx}
                x2={cx}
                y1={cy + 4}
                y2={MARGIN.top + plotH}
                stroke="#D4D8DF"
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <circle cx={cx} cy={cy} r={2.8} fill={INK_EVENT} stroke="#FFFFFF" strokeWidth={1.2} />
              {!isMobile && (
                <text
                  x={cx}
                  y={MARGIN.top + plotH - 4}
                  textAnchor="middle"
                  className="text-[8px] font-mono font-semibold uppercase"
                  fill={INK_EVENT}
                >
                  {txnShortLabel(txn.typeCode)}
                </text>
              )}
            </g>
          );
        })}

        {/* Hover / Pinned Crosshair */}
        {hovered && activeIdx != null && (
          <line
            x1={x(hovered._fx)}
            x2={x(hovered._fx)}
            y1={MARGIN.top}
            y2={MARGIN.top + plotH}
            stroke="#94A3B8"
            strokeWidth={1}
            strokeDasharray="2 2"
          />
        )}

        {/* Active Dot & Endpoint Dot */}
        <circle
          cx={x(lastPt._fx)}
          cy={y(lastVal)}
          r={2.8}
          fill={INK_NAVY}
          stroke="#FFFFFF"
          strokeWidth={1.5}
        />
        {hovered && (
          <circle
            cx={x(hovered._fx)}
            cy={y(getYVal(hovered))}
            r={4}
            fill={hovered.transactionType ? INK_EVENT : INK_NAVY}
            stroke="#FFFFFF"
            strokeWidth={1.6}
          />
        )}

        {/* Direct End-of-Line Value Label */}
        <text
          x={MARGIN.left + plotW + 6}
          y={y(lastVal) + 3}
          className="text-[10px] font-mono font-semibold tabular-nums"
          fill={INK_NAVY}
        >
          {metric === 'war' ? `${fmtWar(lastVal)}` : fmtDollar(lastVal)}
        </text>

        {/* X-Axis Year Labels */}
        {(() => {
          const maxLabels = isMobile ? Math.floor(plotW / 34) : Math.floor(plotW / 54);
          const step = Math.max(1, Math.ceil(uniqueYears.length / Math.max(maxLabels, 1)));
          return uniqueYears
            .filter((_, i) => i % step === 0 || i === uniqueYears.length - 1)
            .map((yr) => (
              <text
                key={yr}
                x={x(yr)}
                y={dims.height - 6}
                textAnchor="middle"
                className="fill-slate-400 text-[9.5px] font-mono tabular-nums"
              >
                {isMobile ? `'${String(yr).slice(-2)}` : yr}
              </text>
            ));
        })()}

        {/* Scrubbing Hit Zones */}
        {hitZones.map((zone, i) => (
          <rect
            key={`hit-${i}`}
            x={zone.x}
            y={MARGIN.top}
            width={zone.width}
            height={plotH}
            fill="transparent"
            style={{ cursor: 'crosshair' }}
            onMouseEnter={() => {
              if (pinnedIdx == null) setHoverIdx(i);
            }}
            onClick={() => setPinnedIdx((prev) => (prev === i ? null : i))}
          />
        ))}
      </svg>
    </div>
  );
};

export default TradeValueChart;
