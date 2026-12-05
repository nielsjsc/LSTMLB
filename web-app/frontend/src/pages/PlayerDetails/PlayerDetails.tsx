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

const MLB_HEADSHOT_URL = (mlbId: number) =>
  `https://img.mlbstatic.com/mlb-photos/image/upload/w_213,d_people:generic:headshot:silo:current.png,q_auto:best,f_auto/v1/people/${mlbId}/headshot/67/current`;

const PlayerHeadshot: React.FC<{ mlbId: number | null; name: string }> = ({
  mlbId,
  name,
}) => {
  const [imgError, setImgError] = useState(false);

  return (
    <div className="relative w-24 sm:w-28 aspect-[79/119] rounded-md overflow-hidden shrink-0 border border-gray-200 bg-[#FAF9F6]">
      {mlbId && !imgError ? (
        <img
          src={MLB_HEADSHOT_URL(mlbId)}
          alt={name}
          className="w-full h-full object-cover object-top"
          onError={() => setImgError(true)}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <svg className="w-12 h-12 text-gray-300" fill="currentColor" viewBox="0 0 24 24">
            <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z" />
          </svg>
        </div>
      )}
    </div>
  );
};

// ─── Contract Control Strip ──────────────────────────────────
const ContractTimeline: React.FC<{
  currentYear: number;
  faEarliest?: number | null;
  faProbable?: number | null;
  faLatest?: number | null;
  yearsControl?: number | null;
  projections: Array<{ year: number; status: string }>;
}> = ({ currentYear, faEarliest, faProbable, faLatest, yearsControl, projections }) => {
  const yrsCtrl = yearsControl ?? 0;
  // Derive first remaining control year from probableFaYear - yearsControl so completed
  // seasons (e.g. 2026 in the 2026-27 offseason) don't shift the bar left by 1 year.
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
  const years = Array.from({ length: Math.min(12, endYear - startYear + 1) }, (_, i) => startYear + i);

  return (
    <div className="w-full">
      <div className="flex justify-between items-baseline mb-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
          Club Control Schedule
        </span>
        <span className="text-xs font-medium text-gray-700 tabular-nums">
          {yrsCtrl > 0
            ? `${yrsCtrl} ${yrsCtrl === 1 ? 'season' : 'seasons'} controlled${
                faProbable ? ` · Probable FA ${faProbable}` : ''
              }`
            : 'Free Agent'}
        </span>
      </div>

      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${years.length}, minmax(0, 1fr))` }}>
        {years.map((yr) => {
          const isControlled = yr < startYear + yrsCtrl;
          const isFaProbable = yr === faProbable;
          const proj = projections.find((p) => p.year === yr);
          const status = proj?.status || '';
          const isOption = status.toLowerCase().includes('option') || yr === faEarliest;

          let cellClass = 'bg-gray-50 border-gray-200';
          if (isControlled && isOption && yr > startYear) {
            cellClass = 'bg-slate-100 border-slate-500 border-dashed';
          } else if (isControlled) {
            cellClass = yr === startYear ? 'bg-navy-700 border-navy-700' : 'bg-navy-700/80 border-navy-700/80';
          } else if (isFaProbable) {
            cellClass = 'bg-amber-100 border-amber-400';
          }

          return (
            <div key={yr} className="flex flex-col items-center gap-1 min-w-0">
              <div
                className={`w-full h-5 rounded-sm border flex items-center justify-center ${cellClass}`}
                title={`${yr}${status ? ` · ${status}` : ''}`}
              />
              <span className="text-[10px] font-mono text-gray-500 tabular-nums">
                &apos;{yr.toString().slice(-2)}
              </span>
              {status && (
                <span className="text-[9px] text-gray-400 truncate max-w-full leading-none">
                  {status}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ─── Collapsible Section ─────────────────────────────────────
const CollapsibleSection: React.FC<{
  title: string;
  teamColor: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, teamColor, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="rounded-md overflow-hidden border border-gray-200 bg-white shadow-card">
      <button
        onClick={() => setOpen(!open)}
        className="w-full px-4 py-3 flex items-center justify-between bg-gray-50/80 hover:bg-gray-100/70 transition-colors"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-1 h-4 rounded-sm" style={{ backgroundColor: teamColor }} />
          <h2 className="text-xs font-bold uppercase tracking-wider text-gray-900 font-display">
            {title}
          </h2>
        </div>
        <svg
          className={`w-4 h-4 text-gray-500 transition-transform duration-200 ${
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
      {open && <div className="border-t border-gray-200">{children}</div>}
    </section>
  );
};

// ─── Prospect Scouting Grades ────────────────────────────────
const fvColor = (fv: string) => {
  const n = parseInt(fv);
  if (n >= 60) return 'text-emerald-700';
  if (n >= 50) return 'text-blue-700';
  if (n >= 45) return 'text-amber-700';
  return 'text-gray-700';
};

const gradeColor = (grade: string | null | undefined) => {
  if (!grade) return 'text-gray-400';
  const n = parseInt(grade);
  if (isNaN(n)) return 'text-gray-500';
  if (n >= 60) return 'text-emerald-700 font-bold';
  if (n >= 50) return 'text-gray-900 font-semibold';
  if (n >= 45) return 'text-amber-700';
  return 'text-gray-500';
};

const GradeBar: React.FC<{ label: string; grade: string | null | undefined }> = ({
  label,
  grade,
}) => {
  const value = grade ? parseInt(grade) : 0;
  const pct = Math.min(100, Math.max(0, ((value - 20) / 60) * 100));
  return (
    <div className="flex items-center gap-3">
      <span className="w-24 text-xs text-gray-600 text-right">{label}</span>
      <div className="flex-1 h-2 bg-gray-100 border border-gray-200 rounded-sm overflow-hidden">
        <div
          className="h-full transition-all"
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
  teamColor?: string;
}> = ({ prospectData }) => {
  const { tools, history, fv, is_pitcher } = prospectData;
  const latest = history[0];
  const years = history.map((h) => h.year).sort((a, b) => a - b);
  const yearLabel = years.length === 1 ? `${years[0]}` : `${years[0]}–${years[years.length - 1]}`;

  return (
    <div className="p-5 space-y-5">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="px-3.5 py-2 rounded border border-gray-200 bg-[#FAF9F6]">
          <span className="text-[10px] uppercase tracking-wider text-gray-500 block">Future Value</span>
          <span className={`text-xl font-bold font-mono ${fvColor(fv)}`}>{fv}</span>
        </div>
        {latest?.top_100 && (
          <div className="px-3.5 py-2 rounded border border-amber-200 bg-amber-50/50">
            <span className="text-[10px] uppercase tracking-wider text-amber-800 block">Top 100</span>
            <span className="text-xl font-bold font-mono text-amber-900">#{latest.top_100}</span>
          </div>
        )}
        {latest?.org_rank && (
          <div className="px-3.5 py-2 rounded border border-gray-200 bg-[#FAF9F6]">
            <span className="text-[10px] uppercase tracking-wider text-gray-500 block">Org Rank</span>
            <span className="text-xl font-bold font-mono text-gray-900">#{latest.org_rank}</span>
          </div>
        )}
        <div className="px-3.5 py-2 rounded border border-gray-200 bg-[#FAF9F6]">
          <span className="text-[10px] uppercase tracking-wider text-gray-500 block">Tracked</span>
          <span className="text-sm font-semibold text-gray-700 tabular-nums">{yearLabel}</span>
        </div>
      </div>

      <div>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-2.5">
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
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-2">
            Annual Scouting History
          </h3>
          <div className="overflow-x-auto border border-gray-200 rounded">
            <table className="min-w-full border-collapse">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-[10px] text-gray-500 uppercase tracking-wider">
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
              <tbody className="divide-y divide-gray-100">
                {history.map((h: ProspectDetailHistory) => (
                  <tr key={h.year} className="text-xs even:bg-[#FAF9F6]">
                    <td className="px-2.5 py-1.5 font-semibold text-gray-900 tabular-nums">{h.year}</td>
                    <td className="px-2.5 py-1.5 text-gray-600">{h.org}</td>
                    <td className={`px-2.5 py-1.5 text-right font-mono font-bold ${fvColor(h.fv)}`}>
                      {h.fv}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-gray-700 tabular-nums">
                      {h.top_100 ? `#${h.top_100}` : '—'}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono text-gray-600 tabular-nums">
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

  const MAX_PROJECTION_YEAR = CURRENT_YEAR + MAX_PROJECTION_YEARS - 1;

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
    ? hasHitting
    : player?.projections.some((p) => p.year === CURRENT_YEAR && p.hitting?.war_bat != null);
  const hasCurrentPitching = isHistorical
    ? hasPitching
    : player?.projections.some((p) => p.year === CURRENT_YEAR && p.pitching?.war_pit != null);

  const pitchingTableData = useMemo(() => {
    if (!player?.projections) return [];
    return player.projections
      .filter(
        (proj): proj is typeof proj & { pitching: NonNullable<typeof proj.pitching> } =>
          proj.pitching?.war_pit != null &&
          (proj.pitching.g_pit > 0 || (proj.pitching.ip ?? 0) > 0) &&
          (isHistorical || proj.year <= MAX_PROJECTION_YEAR)
      )
      .map((proj) => ({
        year: proj.year,
        age: proj.age,
        team: proj.team,
        status: proj.status,
        value: proj.value,
        pitching: proj.pitching,
      }));
  }, [player, MAX_PROJECTION_YEAR, isHistorical]);

  const hittingTableData = useMemo(() => {
    if (!player?.projections) return [];
    return player.projections
      .filter(
        (proj): proj is typeof proj & { hitting: NonNullable<typeof proj.hitting> } =>
          proj.hitting?.war_bat != null &&
          proj.hitting.g_bat > 0 &&
          (isHistorical || proj.year <= MAX_PROJECTION_YEAR)
      )
      .map((proj) => ({
        year: proj.year,
        age: proj.age,
        team: proj.team,
        status: proj.status,
        value: proj.value,
        hitting: proj.hitting,
      }));
  }, [player, MAX_PROJECTION_YEAR, isHistorical]);

  const historicalPitchingBase = useMemo(
    () => pitchingTableData.filter((d) => d.year < CURRENT_YEAR),
    [pitchingTableData]
  );
  const projectedPitching = useMemo(
    () => pitchingTableData.filter((d) => d.year >= CURRENT_YEAR),
    [pitchingTableData]
  );
  const historicalHittingBase = useMemo(
    () => hittingTableData.filter((d) => d.year < CURRENT_YEAR),
    [hittingTableData]
  );
  const projectedHitting = useMemo(
    () => hittingTableData.filter((d) => d.year >= CURRENT_YEAR),
    [hittingTableData]
  );

  const curProj = player?.projections.find((p) => p.year === CURRENT_YEAR);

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
    return (
      <div className="min-h-[65vh] flex justify-center items-center">
        <div className="animate-spin rounded-full h-7 w-7 border-2 border-gray-200 border-t-navy-700" />
      </div>
    );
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
  const displayTradeValue = v?.trade_value ?? prospectEntry?.trade_value ?? null;
  const displayTradeP10 = v?.trade_value_p10 ?? prospectEntry?.trade_value_p10 ?? null;
  const displayTradeP90 = v?.trade_value_p90 ?? prospectEntry?.trade_value_p90 ?? null;
  const projWar = isHistorical ? histMeta?.career_war ?? 0 : v?.control_war ?? 0;

  // Link to simulate trading this player if they belong to a 30-club org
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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Top Back Breadcrumb + Compare & Simulate Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/tradevalues'))}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-900 transition-colors"
        >
          <span>&larr;</span> Back
        </button>

        <div className="flex items-center gap-2">
          {!isHistorical && !player.isProspectOnly && (
            <button
              onClick={() => setCompareOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 shadow-sm transition-colors"
            >
              Compare Player
            </button>
          )}
          {simHref && (
            <Link
              to={simHref}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-800 shadow-sm transition-colors"
            >
              Simulate Trade with {team.toUpperCase()} &rarr;
            </Link>
          )}
        </div>
      </div>

      {/* ════════════════════════════════════════════════════
       *  DOSSIER HEADER
       *  ════════════════════════════════════════════════════ */}
      <div className="bg-slate-50 border border-slate-200 overflow-hidden">
        <div className="h-1 w-full" style={{ backgroundColor: colors.primary }} />
        <div className="p-5 sm:p-6">
          <div className="flex flex-col md:flex-row items-start gap-5">
            <PlayerHeadshot mlbId={player.mlbam_id} name={player.name} />

            <div className="flex-1 min-w-0 w-full">
              {/* Club & Meta Strip */}
              <div className="flex flex-wrap items-center gap-2 mb-1.5">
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

              <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-slate-900 tracking-tight mb-4">
                {player.name}
              </h1>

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
                              <div
                                className="absolute inset-y-0 left-0 right-0 rounded-full bg-slate-300"
                              />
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

                  {!player.isProspectOnly && (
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
                  )}
                </div>
              ) : (
                histMeta && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-gray-100">
                    <div>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 block">
                        Career WAR
                      </span>
                      <span className="text-2xl font-bold text-gray-900 tabular-nums">
                        {histMeta.career_war.toFixed(1)}
                      </span>
                    </div>
                    {histMeta.career_salary != null && (
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 block">
                          Career Earnings
                        </span>
                        <span className="text-xl font-bold text-gray-800 tabular-nums">
                          {fmt.dollar(histMeta.career_salary)}
                        </span>
                      </div>
                    )}
                    {histMeta.career_surplus != null && (
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 block">
                          Career Surplus
                        </span>
                        <span
                          className={`text-xl font-bold tabular-nums ${
                            histMeta.career_surplus >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {fmt.dollar(histMeta.career_surplus, true)}
                        </span>
                      </div>
                    )}
                  </div>
                )
              )}
            </div>
          </div>

          {/* Bio + Contract Timeline Footer Row */}
          {(playerInfo || (!isHistorical && !player.isProspectOnly)) && (
            <div className="mt-5 pt-5 border-t border-gray-100 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {playerInfo && (
                <div className={!isHistorical && !player.isProspectOnly ? 'lg:col-span-7' : 'lg:col-span-12'}>
                  <PlayerBioSection info={playerInfo} teamColor={colors.accent} />
                </div>
              )}
              {!isHistorical && !player.isProspectOnly && (
                <div className={playerInfo ? 'lg:col-span-5' : 'lg:col-span-12'}>
                  <ContractTimeline
                    currentYear={CURRENT_YEAR}
                    faEarliest={faEarliest}
                    faProbable={faProbable}
                    faLatest={faLatest}
                    yearsControl={v?.years_control}
                    projections={player.projections.map((p) => ({
                      year: p.year,
                      status: p.status,
                    }))}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Sticky Section Jump Nav */}
      <div className="sticky top-[54px] z-20 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2 bg-white/95 backdrop-blur-sm border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto">
        {[
          tradeHistory.length > 0 && { id: 'sec-trajectory', label: 'Value Trajectory' },
          ((hasPitching && historicalPitching.length > 0) || (showHitting && historicalHitting.length > 0)) && {
            id: 'sec-mlb-stats',
            label: 'MLB Stats',
          },
          !isHistorical &&
            ((hasPitching && hasCurrentPitching && projectedPitching.length > 0) ||
              (showHitting && hasCurrentHitting && projectedHitting.length > 0)) && {
              id: 'sec-projections',
              label: 'Projections',
            },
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
        ]
          .filter((x): x is { id: string; label: string } => Boolean(x))
          .map((sec) => (
            <a
              key={sec.id}
              href={`#${sec.id}`}
              className="px-2.5 py-1 rounded text-[11px] font-semibold text-gray-600 hover:text-gray-900 hover:bg-white border border-transparent hover:border-gray-200 whitespace-nowrap transition-colors"
            >
              {sec.label}
            </a>
          ))}
      </div>

      {/* ════════════════════════════════════════════════════
       *  TRADE VALUE TIMELINE
       *  ════════════════════════════════════════════════════ */}
      {tradeHistory.length > 0 && (
        <div id="sec-trajectory" className="scroll-mt-28 rounded-md border border-gray-200 bg-white shadow-card p-5 relative">
          <div className="flex items-center gap-2.5 mb-3">
            <div className="w-1 h-4 rounded-sm" style={{ backgroundColor: colors.primary }} />
            <h2 className="text-xs font-bold uppercase tracking-wider text-gray-900 font-display">
              Historical Trade Value Trajectory
            </h2>
          </div>
          <TradeValueChart
            data={tradeHistory}
            teamColor={colors.primary}
            teamAccent={colors.accent}
            transactions={transactions}
          />
        </div>
      )}

      {/* ════════════════════════════════════════════════════
       *  STATISTICAL & TRANSACTION TABLES
       *  ════════════════════════════════════════════════════ */}
      <div className="space-y-4 pb-8">
        <div id="sec-mlb-stats" className="scroll-mt-28 space-y-4">
          {hasPitching && historicalPitching.length > 0 && (
            <CollapsibleSection title="MLB Pitching Statistics" teamColor={colors.primary} defaultOpen>
              <CombinedPitchingTable
                data={historicalPitching.sort((a, b) => b.year - a.year)}
                showCareerTotals
              />
            </CollapsibleSection>
          )}

          {showHitting && historicalHitting.length > 0 && (
            <CollapsibleSection
              title="MLB Batting Statistics"
              teamColor={colors.primary}
              defaultOpen={hittingDefaultOpen}
            >
              <CombinedHittingTable
                data={historicalHitting.sort((a, b) => b.year - a.year)}
                showCareerTotals
              />
            </CollapsibleSection>
          )}
        </div>

        <div id="sec-projections" className="scroll-mt-28 space-y-4">
          {hasPitching && hasCurrentPitching && projectedPitching.length > 0 && !isHistorical && (
            <CollapsibleSection
              title="Multi-Year Pitching Projections"
              teamColor={colors.primary}
              defaultOpen
            >
              <CombinedPitchingTable
                data={projectedPitching.sort((a, b) => a.year - b.year)}
                hideXStats
              />
            </CollapsibleSection>
          )}

          {showHitting && hasCurrentHitting && projectedHitting.length > 0 && !isHistorical && (
            <CollapsibleSection
              title="Multi-Year Batting Projections"
              teamColor={colors.primary}
              defaultOpen={hittingDefaultOpen}
            >
              <CombinedHittingTable
                data={projectedHitting.sort((a, b) => a.year - b.year)}
                hideXStats
              />
            </CollapsibleSection>
          )}
        </div>

        <div id="sec-fielding" className="scroll-mt-28 space-y-4">
          {hasFielding && historicalFielding.length > 0 && (
            <CollapsibleSection
              title="Fielding Statistics"
              teamColor={colors.primary}
              defaultOpen={false}
            >
              <CombinedFieldingTable
                data={historicalFielding.sort(
                  (a, b) => b.season - a.season || a.pos.localeCompare(b.pos)
                )}
                showCareerTotals
              />
            </CollapsibleSection>
          )}

          {hasFielding && projectedFielding.length > 0 && !isHistorical && (
            <CollapsibleSection
              title="Fielding Projections"
              teamColor={colors.primary}
              defaultOpen={false}
            >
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

        <div id="sec-milb" className="scroll-mt-28 space-y-4">
          {milbStats && (milbStats.hitting.length > 0 || milbStats.pitching.length > 0) && (
            <CollapsibleSection
              title="Minor League Statistics"
              teamColor={colors.primary}
              defaultOpen={!!player.isProspectOnly}
            >
              <div className="p-4">
                <MiLBStatsTable stats={milbStats} expandLatest />
              </div>
            </CollapsibleSection>
          )}

          {player.prospectData && (
            <CollapsibleSection
              title="Prospect Scouting Profile"
              teamColor={colors.primary}
              defaultOpen={!!player.isProspectOnly}
            >
              <ProspectProfile prospectData={player.prospectData} teamColor={colors.primary} />
            </CollapsibleSection>
          )}
        </div>

        <div id="sec-transactions" className="scroll-mt-28 space-y-4">
          {pastTrades.length > 0 && (
            <CollapsibleSection title="Past MLB Trades" teamColor={colors.primary} defaultOpen>
              <div className="p-4">
                <PlayerTradeHistory
                  trades={pastTrades}
                  playerMlbId={player?.mlbam_id ?? (playerId ? parseInt(playerId) : 0)}
                  teamColor={colors.primary}
                />
              </div>
            </CollapsibleSection>
          )}

          {transactions.length > 0 && (
            <CollapsibleSection
              title="Transaction Log"
              teamColor={colors.primary}
              defaultOpen={false}
            >
              <div className="p-4">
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
