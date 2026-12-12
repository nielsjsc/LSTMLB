import React, { useMemo, useState } from 'react';

export interface WarProjectionPoint {
  year: number;
  war: number;
  isProjected: boolean;
  warP10?: number | null;
  warP90?: number | null;
  accuracyProb?: number | null;
}

interface WarProjectionChartProps {
  points: WarProjectionPoint[];
  isReliever?: boolean;
}

const confidenceLabel = (prob: number | null | undefined): { text: string; cls: string } => {
  if (prob == null) return { text: '—', cls: 'text-slate-400' };
  const pct = Math.round(prob * 100);
  if (pct >= 60) return { text: `${pct}% · High`, cls: 'text-emerald-700 font-semibold' };
  if (pct >= 42) return { text: `${pct}% · Med`, cls: 'text-slate-700 font-semibold' };
  return { text: `${pct}% · Low`, cls: 'text-amber-700 font-semibold' };
};

const WarProjectionChart: React.FC<WarProjectionChartProps> = ({
  points,
  isReliever = false,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const tolLabel = isReliever ? '±0.5' : '±1.0';

  const sorted = useMemo(
    () => [...points].sort((a, b) => a.year - b.year),
    [points]
  );

  const projPoints = useMemo(() => sorted.filter((p) => p.isProjected), [sorted]);
  const histPoints = useMemo(() => sorted.filter((p) => !p.isProjected), [sorted]);

  // Default readout shows the first projected season (e.g. 2027) when not hovering
  const activePoint =
    hoverIdx != null && sorted[hoverIdx]
      ? sorted[hoverIdx]
      : projPoints[0] ?? sorted[sorted.length - 1];

  const chart = useMemo(() => {
    if (sorted.length < 2) return null;

    const W = 720;
    const H = 180;
    const pad = { top: 14, right: 20, bottom: 26, left: 36 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const allVals: number[] = [0];
    for (const p of sorted) {
      allVals.push(p.war);
      if (p.warP10 != null) allVals.push(p.warP10);
      if (p.warP90 != null) allVals.push(p.warP90);
    }
    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const yMin = Math.floor(Math.min(rawMin, 0) - 0.5);
    const yMax = Math.ceil(Math.max(rawMax, isReliever ? 2.0 : 3.0) + 0.5);
    const ySpan = Math.max(1, yMax - yMin);

    const minYr = sorted[0].year;
    const maxYr = sorted[sorted.length - 1].year;
    const xSpan = Math.max(1, maxYr - minYr);

    const xOf = (yr: number) => pad.left + ((yr - minYr) / xSpan) * plotW;
    const yOf = (val: number) => pad.top + ((yMax - val) / ySpan) * plotH;

    // Build 80% fan polygon across projected points (anchored at last historical point if adjacent)
    const fanPts = projPoints.filter((p) => p.warP10 != null && p.warP90 != null);
    let fanPath = '';
    if (fanPts.length >= 2) {
      const upper = fanPts.map((p) => `${xOf(p.year).toFixed(1)},${yOf(p.warP90!).toFixed(1)}`);
      const lower = [...fanPts]
        .reverse()
        .map((p) => `${xOf(p.year).toFixed(1)},${yOf(p.warP10!).toFixed(1)}`);
      const lastHist = histPoints[histPoints.length - 1];
      if (lastHist && lastHist.year === fanPts[0].year - 1) {
        const anchor = `${xOf(lastHist.year).toFixed(1)},${yOf(lastHist.war).toFixed(1)}`;
        fanPath = `M ${anchor} L ${upper.join(' L ')} L ${lower.join(' L ')} Z`;
      } else {
        fanPath = `M ${upper.join(' L ')} L ${lower.join(' L ')} Z`;
      }
    }

    const histLine =
      histPoints.length >= 2
        ? 'M ' +
          histPoints.map((p) => `${xOf(p.year).toFixed(1)},${yOf(p.war).toFixed(1)}`).join(' L ')
        : '';

    // Projected line starts from last historical point if available for continuity
    const projChain =
      histPoints.length > 0 && projPoints.length > 0
        ? [histPoints[histPoints.length - 1], ...projPoints]
        : projPoints;
    const projLine =
      projChain.length >= 2
        ? 'M ' +
          projChain.map((p) => `${xOf(p.year).toFixed(1)},${yOf(p.war).toFixed(1)}`).join(' L ')
        : '';

    const yTicks: number[] = [];
    const step = ySpan <= 5 ? 1 : ySpan <= 10 ? 2 : 3;
    for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) {
      yTicks.push(v);
    }

    return { W, H, pad, plotW, plotH, xOf, yOf, fanPath, histLine, projLine, yTicks };
  }, [sorted, projPoints, histPoints, isReliever]);

  if (!chart || projPoints.length < 2) return null;

  const conf = confidenceLabel(activePoint?.accuracyProb);

  return (
    <div className="border border-slate-200 rounded-sm bg-white p-3">
      {/* Compact Top Readout Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-1 border-b border-slate-100 text-xs tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          {activePoint && (
            <>
              <span className="font-mono font-bold text-slate-900">
                {activePoint.year}
                {activePoint.isProjected ? ' Proj' : ' Actual'}
              </span>
              <span className="font-mono font-semibold text-navy-700">
                {activePoint.war.toFixed(1)} WAR
              </span>
              {activePoint.isProjected &&
                activePoint.warP10 != null &&
                activePoint.warP90 != null && (
                  <span className="text-slate-600">
                    80% Range:{' '}
                    <strong className="font-mono text-slate-900">
                      {activePoint.warP10.toFixed(1)}–{activePoint.warP90.toFixed(1)}
                    </strong>
                  </span>
                )}
              {activePoint.isProjected && activePoint.accuracyProb != null && (
                <span
                  className={conf.cls}
                  title={`${Math.round(activePoint.accuracyProb * 100)}% chance of finishing within ${tolLabel} WAR of the ${activePoint.war.toFixed(1)} WAR projection`}
                >
                  {conf.text}{' '}
                  <span className="font-normal text-slate-500">({tolLabel} WAR)</span>
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-3 text-[10px] text-slate-500">
          {histPoints.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <span className="w-3 h-0.5 bg-slate-400 inline-block" />
              Actual
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-0.5 bg-navy-700 inline-block" />
            Projected
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-2 bg-navy-700/15 border border-navy-700/30 inline-block rounded-xs" />
            80% Likely Range
          </span>
        </div>
      </div>

      {/* Responsive SVG Fan Chart */}
      <svg
        viewBox={`0 0 ${chart.W} ${chart.H}`}
        className="w-full h-auto select-none"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Horizontal Gridlines & Y-Axis Labels */}
        {chart.yTicks.map((tick) => {
          const y = chart.yOf(tick);
          return (
            <g key={tick}>
              <line
                x1={chart.pad.left}
                x2={chart.W - chart.pad.right}
                y1={y}
                y2={y}
                stroke={tick === 0 ? '#CBD5E1' : '#F1F5F9'}
                strokeWidth={tick === 0 ? 1.2 : 1}
              />
              <text
                x={chart.pad.left - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill="#64748B"
                className="font-mono"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Shaded 80% Confidence Fan */}
        {chart.fanPath && (
          <path d={chart.fanPath} fill="#0C2340" fillOpacity={0.12} stroke="none" />
        )}

        {/* Historical Line */}
        {chart.histLine && (
          <path
            d={chart.histLine}
            fill="none"
            stroke="#94A3B8"
            strokeWidth={2}
            strokeLinejoin="round"
          />
        )}

        {/* Projected Line */}
        {chart.projLine && (
          <path
            d={chart.projLine}
            fill="none"
            stroke="#0C2340"
            strokeWidth={2.2}
            strokeLinejoin="round"
          />
        )}

        {/* Hover Vertical Guide */}
        {activePoint && (
          <line
            x1={chart.xOf(activePoint.year)}
            x2={chart.xOf(activePoint.year)}
            y1={chart.pad.top}
            y2={chart.H - chart.pad.bottom}
            stroke="#94A3B8"
            strokeWidth={1}
            strokeDasharray="3 3"
          />
        )}

        {/* Data Points + X-Axis Labels + Invisible Hover Columns */}
        {sorted.map((p, idx) => {
          const cx = chart.xOf(p.year);
          const cy = chart.yOf(p.war);
          const isActive = activePoint?.year === p.year;
          const colW = chart.plotW / Math.max(1, sorted.length - 1);
          return (
            <g key={p.year}>
              {/* Vertical 80% Whisker on active projected point */}
              {isActive && p.isProjected && p.warP10 != null && p.warP90 != null && (
                <line
                  x1={cx}
                  x2={cx}
                  y1={chart.yOf(p.warP90)}
                  y2={chart.yOf(p.warP10)}
                  stroke="#0C2340"
                  strokeWidth={2}
                  strokeOpacity={0.5}
                />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isActive ? 4.5 : 3}
                fill={p.isProjected ? '#0C2340' : '#94A3B8'}
                stroke="#FFFFFF"
                strokeWidth={1.5}
              />
              <text
                x={cx}
                y={chart.H - 8}
                textAnchor="middle"
                fontSize={10}
                fill={isActive ? '#0F172A' : '#64748B'}
                fontWeight={isActive ? 700 : 400}
                className="font-mono"
              >
                {p.year}
              </text>
              <rect
                x={cx - colW / 2}
                y={chart.pad.top}
                width={colW}
                height={chart.plotH + chart.pad.bottom}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export default WarProjectionChart;
