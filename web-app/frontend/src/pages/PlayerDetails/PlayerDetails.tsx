import React, { useState, useEffect, useMemo } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  getPlayerDetails,
  getTradeValueHistory,
  getPlayerTransactions,
  getPlayerInfo,
  getPlayerPastTrades,
  getPlayerMiLBStats,
  getPlayerFieldingStats,
  PlayerStats,
} from '../../services/api';
import type {
  TradeValuePoint,
  Transaction,
  PlayerInfo,
  PastTradeDetail,
  MiLBStatsResponse,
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
    const m = s.match(/arb\s*(\d)/i);
    return m ? `Arb ${m[1]}` : 'Arb';
  }
  if (lower.includes('club opt')) return 'Club Opt';
  if (lower.includes('player opt') || lower.includes('opt-out')) return 'Plr Opt';
  if (lower.includes('mutual opt')) return 'Mut Opt';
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
    <div className="relative w-20 sm:w-24 aspect-[79/119] rounded-sm overflow-hidden shrink-0 border border-slate-200 bg-white">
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
  projections: PlayerStats['projections'];
}> = ({ currentYear, faEarliest, faProbable, faLatest, yearsControl, projections }) => {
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

  // Build year-by-year control rows for the valuation breakdown table
  const controlRows = useMemo(() => {
    if (yrsCtrl <= 0) return [];
    const lastCtrlYear = startYear + yrsCtrl - 1;
    return projections
      .filter((p) => p.year >= startYear && p.year <= lastCtrlYear)
      .sort((a, b) => a.year - b.year);
  }, [projections, startYear, yrsCtrl]);

  const totals = useMemo(() => {
    let war = 0;
    let prod = 0;
    let sal = 0;
    let surp = 0;
    for (const r of controlRows) {
      war += (r.hitting?.war_bat ?? 0) + (r.pitching?.war_pit ?? 0);
      prod += r.value?.production_value ?? 0;
      sal += r.value?.salary_cost ?? 0;
      surp += r.value?.annual_surplus ?? 0;
    }
    return { war, prod, sal, surp };
  }, [controlRows]);

  const [tableOpen, setTableOpen] = useState(false);

  return (
    <div className="space-y-4">
      {/* Visual Schedule Strip */}
      <div>
        <div className="flex flex-wrap justify-between items-baseline gap-2 mb-2.5">
          <span className="text-xs font-semibold text-slate-700 tabular-nums">
            {yrsCtrl > 0
              ? `${yrsCtrl} ${yrsCtrl === 1 ? 'season' : 'seasons'} remaining${
                  faProbable ? ` · Projected FA ${faProbable}` : ''
                }`
              : 'Free Agent'}
          </span>
          <div className="flex items-center gap-3 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-navy-700 inline-block" />
              Controlled
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-slate-100 border border-dashed border-slate-500 inline-block" />
              Option
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-100 border border-amber-400 inline-block" />
              Probable FA
            </span>
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div
            className="grid gap-1.5 min-w-[420px]"
            style={{ gridTemplateColumns: `repeat(${years.length}, minmax(0, 1fr))` }}
          >
            {years.map((yr) => {
              const isControlled = yr < startYear + yrsCtrl;
              const isFaProbable = yr === faProbable;
              const proj = projections.find((p) => p.year === yr);
              const rawStatus = proj?.status || '';
              const shortLabel = isFaProbable && !isControlled ? 'FA' : shortStatusLabel(rawStatus);
              const isOption = rawStatus.toLowerCase().includes('option') || yr === faEarliest;

              let barClass = 'bg-slate-100 border-slate-200 text-slate-400';
              if (isControlled && isOption && yr > startYear) {
                barClass = 'bg-slate-100 border-slate-500 border-dashed text-slate-700';
              } else if (isControlled) {
                barClass = 'bg-navy-700 border-navy-700 text-white';
              } else if (isFaProbable) {
                barClass = 'bg-amber-100 border-amber-400 text-amber-900';
              }

              return (
                <div key={yr} className="flex flex-col items-center gap-1 min-w-0">
                  <div
                    className={`w-full h-6 rounded-sm border flex items-center justify-center text-[10px] font-semibold px-1 truncate ${barClass}`}
                    title={`${yr}${rawStatus ? ` · ${rawStatus}` : ''}${
                      isControlled && proj?.value?.salary_cost != null
                        ? ` · Est. Salary ${fmt.dollar(proj.value.salary_cost)}`
                        : ''
                    }`}
                  >
                    {shortLabel || (isControlled ? 'Ctrl' : '')}
                  </div>
                  <span className="text-[11px] font-mono text-slate-600 tabular-nums">
                    {yr}
                  </span>
                  {isControlled && proj?.value?.salary_cost != null && (
                    <span className="text-[10px] text-slate-400 tabular-nums leading-none">
                      {fmt.dollar(proj.value.salary_cost)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Expandable Year-by-Year Control Valuation Table */}
      {controlRows.length > 0 && (
        <div>
          <button
            onClick={() => setTableOpen(!tableOpen)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent-blue hover:text-navy-700 transition-colors"
          >
            <span>
              {tableOpen
                ? 'Hide year-by-year valuation breakdown'
                : `Show year-by-year valuation breakdown (${controlRows.length} ${
                    controlRows.length === 1 ? 'year' : 'years'
                  })`}
            </span>
            <svg
              className={`w-3.5 h-3.5 transition-transform duration-150 ${tableOpen ? 'rotate-180' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          {tableOpen && (
            <div className="overflow-x-auto border-t border-slate-200 mt-3">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="px-2.5 py-2 text-left font-semibold">Year</th>
                    <th className="px-2.5 py-2 text-right font-semibold">Age</th>
                    <th className="px-2.5 py-2 text-left font-semibold">Status</th>
                    <th className="px-2.5 py-2 text-right font-semibold">Proj WAR</th>
                    <th className="px-2.5 py-2 text-right font-semibold">
                      <InfoTooltip term="production_value">Prod Value</InfoTooltip>
                    </th>
                    <th className="px-2.5 py-2 text-right font-semibold">
                      <InfoTooltip term="salary_cost">Salary</InfoTooltip>
                    </th>
                    <th className="px-2.5 py-2 text-right font-semibold">
                      <InfoTooltip term="annual_surplus">Annual Surplus</InfoTooltip>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {controlRows.map((row, idx) => {
                    const rowWar = (row.hitting?.war_bat ?? 0) + (row.pitching?.war_pit ?? 0);
                    const surp = row.value?.annual_surplus ?? 0;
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
                        <td className="px-2.5 py-1.5 text-slate-600 font-mono text-[11px]">
                          {row.status || '—'}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-semibold text-slate-900">
                          {rowWar.toFixed(1)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-slate-700">
                          {fmt.dollar(row.value?.production_value)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-slate-600">
                          {fmt.dollar(row.value?.salary_cost)}
                        </td>
                        <td
                          className={`px-2.5 py-1.5 text-right font-semibold ${
                            surp >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {fmt.dollar(surp, true)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-300 font-bold text-slate-900 tabular-nums">
                    <td colSpan={3} className="px-2.5 py-2 text-[11px] uppercase tracking-wider text-slate-600">
                      Control Window Total ({controlRows.length}y)
                    </td>
                    <td className="px-2.5 py-2 text-right">{totals.war.toFixed(1)}</td>
                    <td className="px-2.5 py-2 text-right">{fmt.dollar(totals.prod)}</td>
                    <td className="px-2.5 py-2 text-right">{fmt.dollar(totals.sal)}</td>
                    <td
                      className={`px-2.5 py-2 text-right ${
                        totals.surp >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {fmt.dollar(totals.surp, true)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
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
        onClick={() => setOpen(!open)}
        className="w-full py-2.5 flex items-center justify-between border-t-2 border-navy-700 hover:bg-slate-50/70 transition-colors text-left"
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

// ─── Prospect Scouting Grades ────────────────────────────────
const fvColor = (fv: string) => {
  const n = parseInt(fv);
  if (n >= 60) return 'text-emerald-700';
  if (n >= 50) return 'text-blue-700';
  if (n >= 45) return 'text-amber-700';
  return 'text-slate-700';
};

const gradeColor = (grade: string | null | undefined) => {
  if (!grade) return 'text-slate-400';
  const n = parseInt(grade);
  if (isNaN(n)) return 'text-slate-500';
  if (n >= 60) return 'text-emerald-700 font-bold';
  if (n >= 50) return 'text-slate-900 font-semibold';
  if (n >= 45) return 'text-amber-700';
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
      <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all"
          style={{
            width: `${pct}%`,
            backgroundColor: value >= 60 ? '#047857' : value >= 50 ? '#1E5CA6' : '#D97706',
          }}
        />
      </div>
      <span className={`w-10 text-xs font-mono text-right tabular-nums ${gradeColor(grade)}`}>
        {grade ?? '—'}
      </span>
    </div>
  );
};

const ProspectProfile: React.FC<{
  prospectData: NonNullable<PlayerStats['prospectData']>;
}> = ({ prospectData }) => {
  const { tools, history, fv, is_pitcher } = prospectData;
  const latest = history[0];
  const years = history.map((h) => h.year).sort((a, b) => a - b);
  const yearLabel = years.length === 1 ? `${years[0]}` : `${years[0]}–${years[years.length - 1]}`;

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
                    <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-emerald-700 tabular-nums">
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
  const [fieldingStats, setFieldingStats] = useState<FieldingStat[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);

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
      .filter((p) => (isHistorical || p.year <= maxProjectionYear) && p.pitching?.war_pit != null)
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
      .filter((p) => (isHistorical || p.year <= maxProjectionYear) && p.hitting?.war_bat != null)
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
    () => pitchingTableData.filter((d) => d.year < CURRENT_YEAR),
    [pitchingTableData]
  );
  const projectedPitching = useMemo(
    () =>
      pitchingTableData.filter((d) =>
        hasCurrentPitActuals ? d.year > CURRENT_YEAR : d.year >= CURRENT_YEAR
      ),
    [pitchingTableData, hasCurrentPitActuals]
  );
  const historicalHittingBase = useMemo(
    () => hittingTableData.filter((d) => d.year < CURRENT_YEAR),
    [hittingTableData]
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
      base.push({
        year: CURRENT_YEAR,
        age: curProj?.age ?? 0,
        team: bat.team ?? curProj?.team ?? '',
        status: curProj?.status ?? '',
        value:
          curProj?.value ?? ({ production_value: 0, salary_cost: 0, annual_surplus: 0 } as any),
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
      base.push({
        year: CURRENT_YEAR,
        age: curProj?.age ?? 0,
        team: pit.team ?? curProj?.team ?? '',
        status: curProj?.status ?? '',
        value:
          curProj?.value ?? ({ production_value: 0, salary_cost: 0, annual_surplus: 0 } as any),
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
    () => fieldingStats.filter((d) => d.is_projection),
    [fieldingStats]
  );
  const hasFielding = fieldingStats.length > 0;

  if (loading) {
    return <PlayerPageSkeleton />;
  }

  if (error || !player) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16 text-center">
        <p className="text-red-700 text-sm font-medium mb-3">{error || 'Player not found'}</p>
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
  const displayTradeValue = v?.trade_value ?? prospectEntry?.trade_value ?? null;
  const displayTradeP10 = v?.trade_value_p10 ?? prospectEntry?.trade_value_p10 ?? null;
  const displayTradeP90 = v?.trade_value_p90 ?? prospectEntry?.trade_value_p90 ?? null;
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

  const hasBattingBlock =
    showHitting &&
    (historicalHitting.length > 0 || (hasCurrentHitting && projectedHitting.length > 0 && !isHistorical));
  const hasPitchingBlock =
    hasPitching &&
    (historicalPitching.length > 0 || (hasCurrentPitching && projectedPitching.length > 0 && !isHistorical));

  const jumpSections = [
    showContractBreakdown && { id: 'sec-contract', label: 'Contract' },
    hasBattingBlock && { id: 'sec-batting', label: 'Batting' },
    hasPitchingBlock && { id: 'sec-pitching', label: 'Pitching' },
    tradeHistory.length > 0 && { id: 'sec-trajectory', label: 'Value History' },
    hasFielding && (historicalFielding.length > 0 || projectedFielding.length > 0) && {
      id: 'sec-fielding',
      label: 'Fielding',
    },
    ((milbStats && (milbStats.hitting.length > 0 || milbStats.pitching.length > 0)) ||
      player.prospectData) && {
      id: 'sec-milb',
      label: 'MiLB & Scouting',
    },
    (pastTrades.length > 0 || transactions.length > 0) && {
      id: 'sec-transactions',
      label: 'Trades & Log',
    },
  ].filter((x): x is { id: string; label: string } => Boolean(x));

  return (
    <div className="bg-white">
      {/* ════════════════════════════════════════════════════
       *  FULL-WIDTH PLAYER HEADER BAND
       *  ════════════════════════════════════════════════════ */}
      <div className="bg-slate-50 border-b border-slate-200">
        <div className="h-1 w-full" style={{ backgroundColor: colors.primary }} />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4 pb-6">
          {/* Top Breadcrumb + Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <button
              onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/tradevalues'))}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors"
            >
              <span>&larr;</span> Back
            </button>

            <div className="flex items-center gap-2">
              {!isHistorical && !player.isProspectOnly && (
                <button
                  onClick={() => setCompareOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors"
                >
                  Compare Player
                </button>
              )}
              {simHref && (
                <Link
                  to={simHref}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-sm bg-navy-700 hover:bg-navy-800 text-xs font-semibold text-white transition-colors"
                >
                  Simulate Trade with {team.toUpperCase()} &rarr;
                </Link>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-start gap-5">
            <PlayerHeadshot mlbId={player.mlbam_id} name={player.name} />

            <div className="flex-1 min-w-0 w-full">
              {/* Club & Meta Strip */}
              <div className="flex flex-wrap items-center gap-2 mb-1">
                {!isHistorical && Boolean(teamDivisions[teamLower]) ? (
                  <Link
                    to={`/teams/${team.toUpperCase()}`}
                    className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-900 hover:text-accent-blue transition-colors"
                  >
                    <TeamLogo team={team} size={18} />
                    <span>{teamName}</span>
                  </Link>
                ) : (
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    {isHistorical ? histMeta?.teams?.join(' · ') ?? teamName : teamName}
                  </span>
                )}
                <span className="text-slate-300">&middot;</span>
                <span className="text-xs font-semibold text-slate-700">{player.position}</span>
                {!isHistorical && (cur?.age || player.prospectData?.age) && (
                  <>
                    <span className="text-slate-300">&middot;</span>
                    <span className="text-xs text-slate-500 tabular-nums">
                      Age {cur?.age ? Math.round(cur.age) : Math.floor(player.prospectData!.age!)}
                    </span>
                  </>
                )}
                {!isHistorical && cur?.status && (
                  <>
                    <span className="text-slate-300">&middot;</span>
                    <span className="text-xs font-mono font-medium text-slate-600">
                      {cur.status}
                    </span>
                  </>
                )}
                {!isHistorical && player.trade_value_rank != null && (
                  <>
                    <span className="text-slate-300">&middot;</span>
                    <span className="text-xs font-mono font-semibold text-navy-700 tabular-nums">
                      #{player.trade_value_rank} Overall
                      {player.position_rank != null && player.primary_position
                        ? ` · #${player.position_rank} ${player.primary_position}`
                        : ''}
                    </span>
                  </>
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

              <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-slate-900 tracking-tight mb-2">
                {player.name}
              </h1>

              {/* Compact Bio & Awards Line */}
              {playerInfo && (
                <div className="mb-4">
                  <PlayerBioSection info={playerInfo} teamColor={colors.accent} />
                </div>
              )}

              {/* Key Valuation KPI Strip */}
              {!isHistorical ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-5 pt-4 border-t border-slate-200/80">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                      <InfoTooltip term="trade_value">Trade Surplus</InfoTooltip>
                    </span>
                    <span
                      className={`text-2xl font-bold tabular-nums ${
                        displayTradeValue == null
                          ? 'text-slate-400'
                          : displayTradeValue >= 0
                          ? 'text-emerald-700'
                          : 'text-red-700'
                      }`}
                    >
                      {fmt.dollar(displayTradeValue, true)}
                    </span>
                    {displayTradeP10 != null &&
                      displayTradeP90 != null &&
                      displayTradeValue != null &&
                      displayTradeP90 > displayTradeP10 && (() => {
                        const span = displayTradeP90 - displayTradeP10;
                        const markerPct = Math.max(
                          4,
                          Math.min(96, ((displayTradeValue - displayTradeP10) / span) * 100)
                        );
                        return (
                          <div
                            className="mt-1.5 max-w-[170px]"
                            title={`10th percentile: ${fmt.dollar(displayTradeP10)} · Expected: ${fmt.dollar(displayTradeValue)} · 90th percentile: ${fmt.dollar(displayTradeP90)}`}
                          >
                            <div className="relative h-1.5 bg-slate-200 rounded-full">
                              <div className="absolute inset-y-0 left-0 right-0 rounded-full bg-slate-300" />
                              <div
                                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-navy-700 border-2 border-white shadow-sm"
                                style={{ left: `${markerPct}%` }}
                              />
                            </div>
                            <div className="flex justify-between text-[10px] text-slate-500 tabular-nums mt-1">
                              <span>{fmt.dollar(displayTradeP10)}</span>
                              <span className="text-slate-400">P10–P90</span>
                              <span>{fmt.dollar(displayTradeP90)}</span>
                            </div>
                          </div>
                        );
                      })()}
                  </div>

                  {!player.isProspectOnly ? (
                    <>
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                          <InfoTooltip term="control_war">Control WAR</InfoTooltip>
                        </span>
                        <span className="text-2xl font-bold text-slate-900 tabular-nums">
                          {fmt.war(projWar)}
                        </span>
                        <span className="text-xs text-slate-500 block tabular-nums mt-0.5">
                          {v?.years_control ?? 0}y &middot; {fmt.war(v?.avg_war)} WAR/yr
                        </span>
                      </div>

                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                          <InfoTooltip term="control_production_value">Projected Production</InfoTooltip>
                        </span>
                        <span className="text-2xl font-bold text-slate-900 tabular-nums">
                          {fmt.dollar(v?.control_production_value)}
                        </span>
                        <span className="text-xs text-slate-500 block mt-0.5">
                          On-field value
                        </span>
                      </div>

                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                          <InfoTooltip term="control_salary_cost">Contract Cost</InfoTooltip>
                        </span>
                        <span className="text-2xl font-bold text-slate-800 tabular-nums">
                          {fmt.dollar(v?.control_salary_cost)}
                        </span>
                        <span className="text-xs text-slate-500 block tabular-nums mt-0.5">
                          {fmt.dollar(v?.avg_salary_cost)}/yr avg
                        </span>
                      </div>
                    </>
                  ) : (
                    player.prospectData && (
                      <>
                        <div>
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                            <InfoTooltip term="fv">Future Value</InfoTooltip>
                          </span>
                          <span className={`text-2xl font-bold font-mono tabular-nums ${fvColor(player.prospectData.fv)}`}>
                            {player.prospectData.fv || '—'}
                          </span>
                          <span className="text-xs text-slate-500 block mt-0.5">
                            20–80 Scouting Scale
                          </span>
                        </div>

                        <div>
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                            Prospect Rank
                          </span>
                          <span className="text-2xl font-bold text-slate-900 tabular-nums">
                            {latestProspectHist?.top_100
                              ? `#${latestProspectHist.top_100}`
                              : latestProspectHist?.org_rank
                              ? `Org #${latestProspectHist.org_rank}`
                              : '—'}
                          </span>
                          <span className="text-xs text-slate-500 block tabular-nums mt-0.5">
                            {latestProspectHist?.top_100 && latestProspectHist?.org_rank
                              ? `Top 100 · Org #${latestProspectHist.org_rank}`
                              : latestProspectHist?.top_100
                              ? 'Overall Top 100'
                              : 'Organization Rank'}
                          </span>
                        </div>

                        <div>
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                            Level &amp; ETA
                          </span>
                          <span className="text-2xl font-bold text-slate-900 tabular-nums">
                            {player.prospectData.level || '—'}
                          </span>
                          <span className="text-xs text-slate-500 block tabular-nums mt-0.5">
                            {player.prospectData.eta ? `ETA ${player.prospectData.eta}` : 'Minor Leagues'}
                          </span>
                        </div>
                      </>
                    )
                  )}
                </div>
              ) : (
                histMeta && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-5 pt-4 border-t border-slate-200/80">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                        Career WAR
                      </span>
                      <span className="text-2xl font-bold text-slate-900 tabular-nums">
                        {histMeta.career_war.toFixed(1)}
                      </span>
                    </div>
                    {histMeta.career_salary != null && (
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                          Career Earnings
                        </span>
                        <span className="text-2xl font-bold text-slate-800 tabular-nums">
                          {fmt.dollar(histMeta.career_salary)}
                        </span>
                      </div>
                    )}
                    {histMeta.career_surplus != null && (
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                          Career Surplus
                        </span>
                        <span
                          className={`text-2xl font-bold tabular-nums ${
                            histMeta.career_surplus >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {fmt.dollar(histMeta.career_surplus, true)}
                        </span>
                      </div>
                    )}
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                        MLB Span
                      </span>
                      <span className="text-2xl font-bold text-slate-900 tabular-nums">
                        {histMeta.first_year}&ndash;{histMeta.last_year}
                      </span>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Section Jump Nav */}
      {jumpSections.length > 1 && (
        <div className="sticky top-[54px] z-20 bg-white/95 backdrop-blur-sm border-b border-slate-200">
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
       *  MAIN BODY SECTIONS (FLAT EDITORIAL LAYOUT)
       *  ════════════════════════════════════════════════════ */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-9">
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
                projections={player.projections}
              />
            </CollapsibleSection>
          </div>
        )}

        {/* Batting: Past → Future */}
        {hasBattingBlock && (
          <div id="sec-batting" className="scroll-mt-28 space-y-8">
            {historicalHitting.length > 0 && (
              <CollapsibleSection
                title="MLB Batting Statistics"
                defaultOpen={hittingDefaultOpen}
              >
                <CombinedHittingTable
                  data={historicalHitting}
                  showCareerTotals
                  defaultSortDirection="desc"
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
                  defaultSortDirection="asc"
                />
              </CollapsibleSection>
            )}
          </div>
        )}

        {/* Pitching: Past → Future */}
        {hasPitchingBlock && (
          <div id="sec-pitching" className="scroll-mt-28 space-y-8">
            {historicalPitching.length > 0 && (
              <CollapsibleSection title="MLB Pitching Statistics" defaultOpen>
                <CombinedPitchingTable
                  data={historicalPitching}
                  showCareerTotals
                  defaultSortDirection="desc"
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
                />
              </CollapsibleSection>
            )}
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

        {/* MiLB & Scouting */}
        <div id="sec-milb" className="scroll-mt-28 space-y-8">
          {milbStats && (milbStats.hitting.length > 0 || milbStats.pitching.length > 0) && (
            <CollapsibleSection
              title="Minor League Statistics"
              defaultOpen={!!player.isProspectOnly}
            >
              <div className="pt-2">
                <MiLBStatsTable stats={milbStats} expandLatest />
              </div>
            </CollapsibleSection>
          )}

          {player.prospectData && (
            <CollapsibleSection
              title="Prospect Scouting Profile"
              defaultOpen={!!player.isProspectOnly}
            >
              <ProspectProfile prospectData={player.prospectData} />
            </CollapsibleSection>
          )}
        </div>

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
