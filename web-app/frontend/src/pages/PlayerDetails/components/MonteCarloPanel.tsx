import React, { useState } from 'react';
import GlossaryModal, { GlossaryEntry } from '../../../components/GlossaryModal';

const fmtDollar = (v: number | null | undefined, signed = false) => {
  if (v === undefined || v === null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m);
  if (abs < 0.05) return '$0.0M';
  const str = abs.toFixed(1);
  if (m < 0) return `-$${str}M`;
  return signed ? `+$${str}M` : `$${str}M`;
};

const VALUATION_GLOSSARY: GlossaryEntry[] = [
  { term: 'trade_value', label: 'Trade Value' },
  { term: 'trade_value_p10', label: 'P10 Floor' },
  { term: 'trade_value_p90', label: 'P90 Ceiling' },
  { term: 'raw_production_value', label: 'Raw Prod' },
  { term: 'tv_discount_adj', label: 'PV / Risk' },
  { term: 'production_value', label: 'Prod $' },
  { term: 'salary_cost', label: 'Sal $' },
  { term: 'annual_surplus', label: 'Surplus' },
  { term: 'tv_prospect_adj', label: 'Prosp Blend' },
];

export interface MonteCarloPanelProps {
  tradeValue: number | null | undefined;
  p10?: number | null;
  p50?: number | null;
  p90?: number | null;
  totalEffProd?: number | null;
  totalEffSal?: number | null;
  prospectAdj?: number | null;
  hasBreakdown?: boolean;
  yearsControl?: number | null;
  isProspectOnly?: boolean;
}

const MonteCarloPanel: React.FC<MonteCarloPanelProps> = ({
  tradeValue,
  p10,
  p50,
  p90,
  totalEffProd,
  totalEffSal,
  prospectAdj,
  hasBreakdown = false,
  yearsControl,
  isProspectOnly = false,
}) => {
  const [glossaryOpen, setGlossaryOpen] = useState(false);

  if (tradeValue == null) return null;

  const hasRange = p10 != null && p90 != null && p90 > p10;
  const lo = hasRange ? Math.min(p10!, tradeValue, 0) : Math.min(tradeValue, 0);
  const hi = hasRange ? Math.max(p90!, tradeValue, 0) : Math.max(tradeValue, 0);
  const span = Math.max(hi - lo, 1_000_000);
  const pct = (v: number) => Math.max(0, Math.min(100, ((v - lo) / span) * 100));

  const p10Pct = hasRange ? pct(p10!) : 0;
  const p90Pct = hasRange ? pct(p90!) : 100;
  const tvPct = pct(tradeValue);
  const zeroPct = pct(0);
  const showZeroLine = lo < 0 && hi > 0;
  const prosAdjVal = prospectAdj ?? 0;
  const hasProspBlend = Math.abs(prosAdjVal) >= 50_000;

  return (
    <div className="border border-slate-200 rounded-sm bg-slate-50/70 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
            Monte Carlo Outcome Range
          </span>
          {yearsControl != null && yearsControl > 0 && !isProspectOnly && (
            <span className="text-[11px] text-slate-500 tabular-nums">({yearsControl}y ctrl)</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setGlossaryOpen(true)}
          className="min-h-[36px] md:min-h-[24px] px-2 rounded-sm border border-slate-300 bg-white text-[12px] md:text-[10.5px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
        >
          Glossary
        </button>
      </div>

      {/* Horizontal P10 – Expected – P90 Range Bar */}
      {hasRange ? (
        <div>
          <div className="relative h-5 flex items-center">
            {/* Full Track */}
            <div className="w-full h-1.5 rounded-full bg-slate-200 relative overflow-hidden">
              {/* P10-P90 Shaded Band */}
              <div
                className="absolute top-0 bottom-0 bg-navy-300/80 rounded-full"
                style={{ left: `${p10Pct}%`, width: `${Math.max(2, p90Pct - p10Pct)}%` }}
              />
            </div>

            {/* Zero Reference Tick */}
            {showZeroLine && (
              <div
                aria-hidden="true"
                className="absolute top-0.5 bottom-0.5 w-px bg-slate-400"
                style={{ left: `${zeroPct}%` }}
              />
            )}

            {/* Expected Trade Value Marker */}
            <div
              aria-hidden="true"
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-navy-700 ring-2 ring-white shadow-sm"
              style={{ left: `${tvPct}%` }}
            />
          </div>

          {/* 3-Column Percentile Callouts */}
          <div className="mt-1.5 grid grid-cols-3 gap-2 tabular-nums">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                P10 Floor
              </div>
              <div className={`text-[12.5px] font-bold ${p10! >= 0 ? 'text-slate-700' : 'text-loss'}`}>
                {fmtDollar(p10, true)}
              </div>
            </div>
            <div className="text-center">
              <div className="text-[10px] uppercase tracking-wider text-navy-700 font-bold">
                Expected TV
              </div>
              <div
                className={`text-[13.5px] font-extrabold ${
                  tradeValue >= 0 ? 'text-gain' : 'text-loss'
                }`}
              >
                {fmtDollar(tradeValue, true)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                P90 Ceiling
              </div>
              <div className={`text-[12.5px] font-bold ${p90! >= 0 ? 'text-gain' : 'text-loss'}`}>
                {fmtDollar(p90, true)}
              </div>
            </div>
          </div>
          {p50 != null && Math.abs(p50 - tradeValue) >= 500_000 && (
            <div className="mt-1 text-[10.5px] text-slate-500 text-center tabular-nums">
              Median (P50): <span className="font-semibold text-slate-700">{fmtDollar(p50, true)}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-baseline justify-between py-1 tabular-nums">
          <span className="text-xs text-slate-600">Expected Trade Value</span>
          <span className={`text-base font-extrabold ${tradeValue >= 0 ? 'text-gain' : 'text-loss'}`}>
            {fmtDollar(tradeValue, true)}
          </span>
        </div>
      )}

      {/* Compact Value Bridge */}
      {!isProspectOnly && hasBreakdown && totalEffProd != null && totalEffSal != null && (
        <div className="mt-2.5 pt-2 border-t border-slate-200/90 space-y-1 text-[11.5px] tabular-nums">
          <div className="flex items-center justify-between text-slate-600">
            <span>On-Field Prod (PV &amp; risk adj.)</span>
            <span className="font-semibold text-slate-800">{fmtDollar(totalEffProd)}</span>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <span>Projected Salary Cost</span>
            <span className="font-semibold text-slate-700">&minus;{fmtDollar(totalEffSal)}</span>
          </div>
          {hasProspBlend && (
            <div className="flex items-center justify-between text-slate-600">
              <span>Prospect Value Blend</span>
              <span className="font-semibold text-slate-800">{fmtDollar(prosAdjVal, true)}</span>
            </div>
          )}
          <div className="flex items-center justify-between pt-1 border-t border-slate-200 font-bold text-slate-900">
            <span>Net Trade Value</span>
            <span className={tradeValue >= 0 ? 'text-gain' : 'text-loss'}>
              {fmtDollar(tradeValue, true)}
            </span>
          </div>
        </div>
      )}

      <GlossaryModal
        open={glossaryOpen}
        onClose={() => setGlossaryOpen(false)}
        title="Valuation Glossary"
        entries={VALUATION_GLOSSARY}
      />
    </div>
  );
};

export default MonteCarloPanel;
