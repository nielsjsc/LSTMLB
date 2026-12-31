import React, { useState, useMemo } from 'react';
import InfoTooltip from './InfoTooltip';
import type { MiLBHittingSeason, MiLBPitchingSeason, MiLBStatsResponse } from '../services/api';
import {
  groupMiLBHittingBySeason,
  groupMiLBPitchingBySeason,
  type MiLBYearGroup,
} from '../utils/milbRollup';

// ── Stat formatters ─────────────────────────────────────────────────────────

const pct = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(1)}%`);
const dec3 = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(3).replace(/^0/, ''));
const dec2 = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(2));
const dec1 = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(1));
const intStat = (v: number | null | undefined) => (v == null ? '—' : Math.round(v).toString());

// ── Chevron icon ────────────────────────────────────────────────────────────

const Chevron: React.FC<{ open: boolean }> = ({ open }) => (
  <svg
    className={`w-3 h-3 text-slate-400 transition-transform duration-150 shrink-0 ${open ? 'rotate-90 text-slate-700' : ''}`}
    fill="none"
    viewBox="0 0 24 24"
    stroke="currentColor"
    strokeWidth={2.2}
  >
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
  </svg>
);

// ── Columns & Tooltips ──────────────────────────────────────────────────────

const MILB_COL_TERM: Record<string, string> = {
  Year: 'year',
  Tm: 'team',
  Lv: 'level',
  Age: 'age',
  G: 'g_bat',
  PA: 'pa',
  AVG: 'avg',
  OBP: 'obp',
  SLG: 'slg',
  OPS: 'ops',
  ISO: 'iso',
  HR: 'hr',
  R: 'r',
  RBI: 'rbi',
  SB: 'sb',
  'BB%': 'bb_pct',
  'K%': 'k_pct',
  wOBA: 'woba',
  'wRC+': 'wrc_plus',
  BABIP: 'babip',
  GS: 'gs',
  IP: 'ip',
  ERA: 'era',
  FIP: 'fip',
  xFIP: 'xfip',
  'K/9': 'k_9',
  'BB/9': 'bb_9',
  'K/BB': 'k_bb',
  WHIP: 'whip',
  'HR/9': 'hr_9',
};

const HITTING_COLS = [
  'Year', 'Tm', 'Lv', 'Age', 'G', 'PA', 'AVG', 'OBP', 'SLG', 'OPS',
  'HR', 'R', 'RBI', 'SB', 'ISO', 'BB%', 'K%', 'wOBA', 'wRC+', 'BABIP',
] as const;

const PITCHING_COLS = [
  'Year', 'Tm', 'Lv', 'Age', 'G', 'GS', 'IP', 'ERA', 'FIP', 'xFIP',
  'K/9', 'BB/9', 'K/BB', 'K%', 'BB%', 'WHIP', 'AVG', 'HR/9', 'BABIP',
] as const;

const LEFT_COLS = new Set(['Year', 'Tm', 'Lv']);

// ── Hitting year group ──────────────────────────────────────────────────────

const HittingYearGroup: React.FC<{
  group: MiLBYearGroup<MiLBHittingSeason>;
  rowIndex: number;
  defaultOpen: boolean;
}> = ({ group, rowIndex, defaultOpen }) => {
  const [open, setOpen] = useState(defaultOpen);
  const multiLevel = group.rows.length > 1;
  const c = group.combined;
  const zebraBg = rowIndex % 2 === 0 ? 'bg-white' : 'bg-slate-50/40';
  const stickyBg = rowIndex % 2 === 0 ? 'bg-white' : 'bg-[#FBFDFE]';

  return (
    <>
      <tr
        className={`group text-[10.5px] md:text-[11px] leading-tight transition-colors hover:bg-blue-50/40 ${zebraBg} ${multiLevel ? 'cursor-pointer select-none' : ''}`}
        onClick={multiLevel ? () => setOpen((v) => !v) : undefined}
        title={multiLevel ? `Click to ${open ? 'collapse' : 'expand'} ${group.rows.length} level splits` : undefined}
      >
        <td className={`px-1.5 py-[3px] whitespace-nowrap text-left font-semibold text-slate-900 sticky left-0 z-[1] border-r border-slate-200/80 ${stickyBg} group-hover:bg-blue-50`}>
          <span className="inline-flex items-center gap-1">
            {multiLevel ? <Chevron open={open} /> : <span className="w-3 inline-block" />}
            <span>{group.season}</span>
          </span>
        </td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-left text-slate-600">{c.team}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-left">
          <span className="font-mono text-[10px] font-medium text-slate-700">{c.level}</span>
        </td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600 border-r border-slate-300/90">{intStat(c.age)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{intStat(c.g)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700 border-r border-slate-300/90">{intStat(c.pa)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{dec3(c.avg)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{dec3(c.obp)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{dec3(c.slg)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums font-semibold text-slate-900 border-r border-slate-300/90">{dec3(c.ops)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{intStat(c.hr)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{intStat(c.r)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{intStat(c.rbi)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700 border-r border-slate-300/90">{intStat(c.sb)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{dec3(c.iso)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{pct(c.bb_pct)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{pct(c.k_pct)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{dec3(c.woba)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums font-semibold text-slate-900">{intStat(c.wrc_plus)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{dec3(c.babip)}</td>
      </tr>

      {open && multiLevel && group.rows.map((h) => (
        <tr
          key={`${h.season}-${h.team}-${h.level}`}
          className="text-[10.5px] md:text-[11px] leading-tight bg-slate-50/90 text-slate-500 hover:bg-slate-100/70 transition-colors"
        >
          <td className="px-1.5 py-[3px] whitespace-nowrap text-left pl-6 text-slate-400 sticky left-0 z-[1] bg-slate-50 border-r border-slate-200/80">
            ↳
          </td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-left text-slate-500">{h.team}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-left font-mono text-[10px] text-slate-600">{h.level}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums border-r border-slate-300/90">{intStat(h.age)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{intStat(h.g)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums border-r border-slate-300/90">{intStat(h.pa)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec3(h.avg)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec3(h.obp)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec3(h.slg)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums font-medium text-slate-700 border-r border-slate-300/90">{dec3(h.ops)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{intStat(h.hr)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{intStat(h.r)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{intStat(h.rbi)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums border-r border-slate-300/90">{intStat(h.sb)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec3(h.iso)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{pct(h.bb_pct)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{pct(h.k_pct)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec3(h.woba)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums font-medium text-slate-700">{intStat(h.wrc_plus)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec3(h.babip)}</td>
        </tr>
      ))}
    </>
  );
};

// ── Pitching year group ─────────────────────────────────────────────────────

const PitchingYearGroup: React.FC<{
  group: MiLBYearGroup<MiLBPitchingSeason>;
  rowIndex: number;
  defaultOpen: boolean;
}> = ({ group, rowIndex, defaultOpen }) => {
  const [open, setOpen] = useState(defaultOpen);
  const multiLevel = group.rows.length > 1;
  const c = group.combined;
  const zebraBg = rowIndex % 2 === 0 ? 'bg-white' : 'bg-slate-50/40';
  const stickyBg = rowIndex % 2 === 0 ? 'bg-white' : 'bg-[#FBFDFE]';

  return (
    <>
      <tr
        className={`group text-[10.5px] md:text-[11px] leading-tight transition-colors hover:bg-blue-50/40 ${zebraBg} ${multiLevel ? 'cursor-pointer select-none' : ''}`}
        onClick={multiLevel ? () => setOpen((v) => !v) : undefined}
        title={multiLevel ? `Click to ${open ? 'collapse' : 'expand'} ${group.rows.length} level splits` : undefined}
      >
        <td className={`px-1.5 py-[3px] whitespace-nowrap text-left font-semibold text-slate-900 sticky left-0 z-[1] border-r border-slate-200/80 ${stickyBg} group-hover:bg-blue-50`}>
          <span className="inline-flex items-center gap-1">
            {multiLevel ? <Chevron open={open} /> : <span className="w-3 inline-block" />}
            <span>{group.season}</span>
          </span>
        </td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-left text-slate-600">{c.team}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-left">
          <span className="font-mono text-[10px] font-medium text-slate-700">{c.level}</span>
        </td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600 border-r border-slate-300/90">{intStat(c.age)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{intStat(c.g)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{intStat(c.gs)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700 border-r border-slate-300/90">{dec1(c.ip)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums font-semibold text-slate-900">{dec2(c.era)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums font-semibold text-slate-900">{dec2(c.fip)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600 border-r border-slate-300/90">{dec2(c.xfip)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{dec2(c.k_9)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{dec2(c.bb_9)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{dec2(c.k_bb)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{pct(c.k_pct)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{pct(c.bb_pct)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-700">{dec2(c.whip)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{dec3(c.avg)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{dec2(c.hr_9)}</td>
        <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums text-slate-600">{dec3(c.babip)}</td>
      </tr>

      {open && multiLevel && group.rows.map((p) => (
        <tr
          key={`${p.season}-${p.team}-${p.level}`}
          className="text-[10.5px] md:text-[11px] leading-tight bg-slate-50/90 text-slate-500 hover:bg-slate-100/70 transition-colors"
        >
          <td className="px-1.5 py-[3px] whitespace-nowrap text-left pl-6 text-slate-400 sticky left-0 z-[1] bg-slate-50 border-r border-slate-200/80">
            ↳
          </td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-left text-slate-500">{p.team}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-left font-mono text-[10px] text-slate-600">{p.level}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums border-r border-slate-300/90">{intStat(p.age)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{intStat(p.g)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{intStat(p.gs)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums border-r border-slate-300/90">{dec1(p.ip)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums font-medium text-slate-700">{dec2(p.era)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums font-medium text-slate-700">{dec2(p.fip)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums border-r border-slate-300/90">{dec2(p.xfip)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec2(p.k_9)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec2(p.bb_9)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec2(p.k_bb)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{pct(p.k_pct)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{pct(p.bb_pct)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec2(p.whip)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec3(p.avg)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec2(p.hr_9)}</td>
          <td className="px-1.5 py-[3px] whitespace-nowrap text-right tabular-nums">{dec3(p.babip)}</td>
        </tr>
      ))}
    </>
  );
};

// ── Main export ─────────────────────────────────────────────────────────────

interface MiLBStatsTableProps {
  stats: MiLBStatsResponse;
  /** When true, most-recent multi-level year starts expanded (default: false — compacted) */
  expandLatest?: boolean;
}

const MiLBStatsTable: React.FC<MiLBStatsTableProps> = ({ stats, expandLatest = false }) => {
  const hittingGroups = useMemo(() => groupMiLBHittingBySeason(stats.hitting), [stats.hitting]);
  const pitchingGroups = useMemo(() => groupMiLBPitchingBySeason(stats.pitching), [stats.pitching]);

  if (!hittingGroups.length && !pitchingGroups.length) return null;

  const showSubheadings = hittingGroups.length > 0 && pitchingGroups.length > 0;

  return (
    <div className="space-y-5 bg-white">
      {hittingGroups.length > 0 && (
        <div>
          {showSubheadings && (
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Hitting
            </h3>
          )}
          <div className="overflow-x-auto bg-white">
            <table className="min-w-full border-collapse">
              <thead className="sticky top-0 z-10">
                <tr className="bg-white">
                  {HITTING_COLS.map((col) => {
                    const isYear = col === 'Year';
                    const hasBreak = col === 'Age' || col === 'PA' || col === 'OPS' || col === 'SB';
                    return (
                      <th
                        key={col}
                        className={`px-1.5 py-1.5 text-[9.5px] md:text-[10px] font-semibold text-slate-500 uppercase tracking-wider select-none whitespace-nowrap border-b-[1.5px] border-slate-900 bg-white ${
                          LEFT_COLS.has(col) ? 'text-left' : 'text-right'
                        } ${isYear ? 'sticky left-0 z-20 bg-white border-r border-slate-200' : ''} ${
                          hasBreak ? 'border-r border-slate-300/90' : ''
                        }`}
                      >
                        <InfoTooltip term={MILB_COL_TERM[col]} underline={false}>{col}</InfoTooltip>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {hittingGroups.map((g, idx) => (
                  <HittingYearGroup
                    key={g.season}
                    group={g}
                    rowIndex={idx}
                    defaultOpen={expandLatest && idx === hittingGroups.length - 1}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {pitchingGroups.length > 0 && (
        <div>
          {showSubheadings && (
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Pitching
            </h3>
          )}
          <div className="overflow-x-auto bg-white">
            <table className="min-w-full border-collapse">
              <thead className="sticky top-0 z-10">
                <tr className="bg-white">
                  {PITCHING_COLS.map((col) => {
                    const isYear = col === 'Year';
                    const hasBreak = col === 'Age' || col === 'IP' || col === 'xFIP';
                    return (
                      <th
                        key={col}
                        className={`px-1.5 py-1.5 text-[9.5px] md:text-[10px] font-semibold text-slate-500 uppercase tracking-wider select-none whitespace-nowrap border-b-[1.5px] border-slate-900 bg-white ${
                          LEFT_COLS.has(col) ? 'text-left' : 'text-right'
                        } ${isYear ? 'sticky left-0 z-20 bg-white border-r border-slate-200' : ''} ${
                          hasBreak ? 'border-r border-slate-300/90' : ''
                        }`}
                      >
                        <InfoTooltip term={MILB_COL_TERM[col]} underline={false}>{col}</InfoTooltip>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pitchingGroups.map((g, idx) => (
                  <PitchingYearGroup
                    key={g.season}
                    group={g}
                    rowIndex={idx}
                    defaultOpen={expandLatest && idx === pitchingGroups.length - 1}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default MiLBStatsTable;
