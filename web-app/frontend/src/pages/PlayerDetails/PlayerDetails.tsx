import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  getPlayerDetails,
  getTradeValueHistory,
  getPlayerTransactions,
  getPlayerInfo,
  getPlayerPastTrades,
  getPlayerMiLBStats,
  getPlayerTeamSplits,
  getPlayerFieldingStats,
  PlayerStats,
} from '../../services/api';
import type {
  TradeValuePoint,
  Transaction,
  PlayerInfo,
  PastTradeDetail,
  MiLBStatsResponse,
  MlbTeamSplitsResponse,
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
import PlayerTradeHistory from '../../components/PlayerTradeHistory';
import PlayerCompareModal from '../../components/PlayerCompareModal';
import MiLBStatsTable from '../../components/MiLBStatsTable';
import TableSkeleton from '../../components/TableSkeleton';
import { trackEvent } from '../../utils/analytics';
import { downloadCsv } from '../../utils/csvExport';
import { downloadShareCard } from '../../utils/shareCardExport';
import { getPlayerPhotoUrl } from '../../utils/playerPhoto';
import PlayerBanner from './components/PlayerBanner';
import QuickLookStrip from './components/QuickLookStrip';
import ContractSurplusCard from './components/ContractSurplusCard';
import RevaluePlayerDrawer from './components/RevaluePlayerDrawer';
import PlayerShareCard from './components/PlayerShareCard';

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

// ─── Prospect Scouting Grades (Monochrome Editorial) ─────────
const fvColor = (fv: string) => {
  const n = parseInt(fv);
  if (n >= 60) return 'text-slate-900 font-bold';
  if (n >= 50) return 'text-slate-800 font-semibold';
  return 'text-slate-600 font-medium';
};

const gradeColor = (grade: string | null | undefined) => {
  if (!grade) return 'text-slate-400';
  const n = parseInt(grade);
  if (isNaN(n)) return 'text-slate-500';
  if (n >= 60) return 'text-slate-900 font-bold';
  if (n >= 50) return 'text-slate-700 font-semibold';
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
      <div className="flex-1 h-1.5 bg-slate-100 rounded-xs overflow-hidden">
        <div
          className="h-full rounded-xs transition-all"
          style={{
            width: `${pct}%`,
            backgroundColor: value >= 60 ? '#0F172A' : value >= 50 ? '#64748B' : '#CBD5E1',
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
  const tools = prospectData.tools ?? {};
  const history = prospectData.history ?? [];
  const { fv, is_pitcher } = prospectData;
  if (fv == null && history.length === 0) {
    return (
      <div className="py-3 text-xs text-slate-500">
        Minor league player — no Top-30 scouting grades on file. See Minor League statistics and trade history below.
      </div>
    );
  }
  return (
    <div className="py-1.5 space-y-3">
      {/* Compact single-line tool grades on mobile (< md); full GradeBars on desktop (>= md) */}
      <div>
        <div className="md:hidden flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] font-mono tabular-nums text-slate-700">
          {is_pitcher ? (
            <>
              {tools.fastball != null && <span><span className="text-slate-500 font-sans text-[11px]">FB</span> <strong className={gradeColor(tools.fastball)}>{tools.fastball}</strong></span>}
              {tools.slider != null && <><span className="text-slate-300">&middot;</span><span><span className="text-slate-500 font-sans text-[11px]">SL</span> <strong className={gradeColor(tools.slider)}>{tools.slider}</strong></span></>}
              {tools.curve != null && <><span className="text-slate-300">&middot;</span><span><span className="text-slate-500 font-sans text-[11px]">CB</span> <strong className={gradeColor(tools.curve)}>{tools.curve}</strong></span></>}
              {tools.changeup != null && <><span className="text-slate-300">&middot;</span><span><span className="text-slate-500 font-sans text-[11px]">CH</span> <strong className={gradeColor(tools.changeup)}>{tools.changeup}</strong></span></>}
              {tools.command != null && <><span className="text-slate-300">&middot;</span><span><span className="text-slate-500 font-sans text-[11px]">CMD</span> <strong className={gradeColor(tools.command)}>{tools.command}</strong></span></>}
            </>
          ) : (
            <>
              {tools.hit != null && <span><span className="text-slate-500 font-sans text-[11px]">Hit</span> <strong className={gradeColor(tools.hit)}>{tools.hit}</strong></span>}
              {tools.game_power != null && <><span className="text-slate-300">&middot;</span><span><span className="text-slate-500 font-sans text-[11px]">Game</span> <strong className={gradeColor(tools.game_power)}>{tools.game_power}</strong></span></>}
              {tools.raw_power != null && <><span className="text-slate-300">&middot;</span><span><span className="text-slate-500 font-sans text-[11px]">Raw</span> <strong className={gradeColor(tools.raw_power)}>{tools.raw_power}</strong></span></>}
              {tools.speed != null && <><span className="text-slate-300">&middot;</span><span><span className="text-slate-500 font-sans text-[11px]">Spd</span> <strong className={gradeColor(tools.speed)}>{tools.speed}</strong></span></>}
            </>
          )}
        </div>

        <div className="hidden md:block">
          <h3 className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
            {is_pitcher ? 'Scouting Pitch Grades (20–80)' : 'Scouting Tool Grades (20–80)'}
          </h3>
          <div className="space-y-1.5 max-w-md">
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
      </div>

      {history.length > 0 && (
        <div>
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            Annual Scouting History
          </h3>
          <div className="relative">
            <div className="overflow-x-auto bg-white">
              <table className="w-full md:w-auto md:min-w-[540px] border-separate border-spacing-0 text-[10.5px] md:text-[11px] leading-tight tabular-nums">
                <thead>
                  <tr className="bg-white text-[9.5px] md:text-[10px] text-slate-500 uppercase tracking-wider">
                    <th className="sticky left-0 z-20 bg-white border-b-[1.5px] border-slate-900 border-r border-slate-200 px-1.5 py-1.5 text-left font-semibold whitespace-nowrap">
                      Year
                    </th>
                    <th className="border-b-[1.5px] border-slate-900 border-r border-slate-300/90 px-1.5 py-1.5 text-left font-semibold whitespace-nowrap">
                      Org
                    </th>
                    <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">
                      FV
                    </th>
                    <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">
                      T100
                    </th>
                    <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">
                      Org#
                    </th>
                    <th className="border-b-[1.5px] border-slate-900 border-r border-slate-300/90 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">
                      Value
                    </th>
                    {is_pitcher ? (
                      <>
                        <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">FB</th>
                        <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">SL</th>
                        <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">CB</th>
                        <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">CH</th>
                        <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">CMD</th>
                      </>
                    ) : (
                      <>
                        <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">Hit</th>
                        <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">Game</th>
                        <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">Raw</th>
                        <th className="border-b-[1.5px] border-slate-900 px-1.5 py-1.5 text-right font-semibold whitespace-nowrap">Spd</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {history.map((h: ProspectDetailHistory, idx: number) => {
                    const rowBg = idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white';
                    const stickyBg = idx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white';
                    return (
                      <tr key={h.year} className={`${rowBg} hover:bg-blue-50/40`}>
                        <td className={`sticky left-0 z-10 ${stickyBg} border-b border-slate-200/75 border-r border-slate-200 px-1.5 py-[3px] font-semibold text-slate-900 whitespace-nowrap`}>
                          {h.year}
                        </td>
                        <td className="border-b border-slate-200/75 border-r border-slate-300/90 px-1.5 py-[3px] text-slate-600 whitespace-nowrap">{h.org}</td>
                        <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right font-bold whitespace-nowrap ${fvColor(h.fv)}`}>
                          {h.fv}
                        </td>
                        <td className="border-b border-slate-200/75 px-1.5 py-[3px] text-right text-slate-700 whitespace-nowrap">
                          {h.top_100 ? `#${h.top_100}` : '—'}
                        </td>
                        <td className="border-b border-slate-200/75 px-1.5 py-[3px] text-right text-slate-600 whitespace-nowrap">
                          {h.org_rank ? `#${h.org_rank}` : '—'}
                        </td>
                        <td className="border-b border-slate-200/75 border-r border-slate-300/90 px-1.5 py-[3px] text-right font-semibold text-slate-900 whitespace-nowrap">
                          {h.trade_value != null ? `$${(h.trade_value / 1_000_000).toFixed(1)}M` : '—'}
                        </td>
                        {is_pitcher ? (
                          <>
                            <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right whitespace-nowrap ${gradeColor(h.fastball)}`}>{h.fastball ?? '—'}</td>
                            <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right whitespace-nowrap ${gradeColor(h.slider)}`}>{h.slider ?? '—'}</td>
                            <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right whitespace-nowrap ${gradeColor(h.curve)}`}>{h.curve ?? '—'}</td>
                            <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right whitespace-nowrap ${gradeColor(h.changeup)}`}>{h.changeup ?? '—'}</td>
                            <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right whitespace-nowrap ${gradeColor(h.command)}`}>{h.command ?? '—'}</td>
                          </>
                        ) : (
                          <>
                            <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right whitespace-nowrap ${gradeColor(h.hit)}`}>{h.hit ?? '—'}</td>
                            <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right whitespace-nowrap ${gradeColor(h.game_power)}`}>{h.game_power ?? '—'}</td>
                            <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right whitespace-nowrap ${gradeColor(h.raw_power)}`}>{h.raw_power ?? '—'}</td>
                            <td className={`border-b border-slate-200/75 px-1.5 py-[3px] text-right whitespace-nowrap ${gradeColor(h.speed)}`}>{h.speed ?? '—'}</td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div
              aria-hidden="true"
              className="md:hidden pointer-events-none absolute top-0 right-0 bottom-0 w-5 bg-gradient-to-l from-white/90 to-transparent"
            />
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
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [player, setPlayer] = useState<PlayerStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tradeHistory, setTradeHistory] = useState<TradeValuePoint[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [playerInfo, setPlayerInfo] = useState<PlayerInfo | null>(null);
  const [pastTrades, setPastTrades] = useState<PastTradeDetail[]>([]);
  const [milbStats, setMilbStats] = useState<MiLBStatsResponse | null>(null);
  const [teamSplits, setTeamSplits] = useState<MlbTeamSplitsResponse | null>(null);
  const [fieldingStats, setFieldingStats] = useState<FieldingStat[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [revalueOpen, setRevalueOpen] = useState(() => searchParams.get('revalue') === '1');
  const [cardExportStatus, setCardExportStatus] = useState<'idle' | 'busy' | 'downloaded'>('idle');
  const playerShareCardRef = useRef<HTMLDivElement | null>(null);
  const [activeSection, setActiveSection] = useState<string>('overview');
  const [twoWayChoice, setTwoWayChoice] = useState<'batting' | 'pitching' | null>(null);

  useEffect(() => {
    setActiveSection('overview');
    setTwoWayChoice(null);
    setRevalueOpen(searchParams.get('revalue') === '1');
  }, [playerId]);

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
    getPlayerTeamSplits(id).then(setTeamSplits).catch(() => setTeamSplits(null));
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

  const hasCurrentHitting = isHistorical
    ? true
    : player?.projections.some((p) => p.year >= CURRENT_YEAR && p.hitting?.war_bat != null) ?? false;
  const hasCurrentPitching = isHistorical
    ? true
    : player?.projections.some((p) => p.year >= CURRENT_YEAR && p.pitching?.war_pit != null) ?? false;

  const pitchingTableData = useMemo(() => {
    if (!player) return [];
    return player.projections
      .filter(
        (p) =>
          (isHistorical || p.year <= maxProjectionYear) &&
          p.pitching?.war_pit != null &&
          (p.pitching?.g_pit ?? 0) > 0
      )
      .map((proj) => ({
        year: proj.year,
        age: proj.age,
        team: proj.team,
        status: proj.display_status || proj.status,
        value: proj.value,
        pitching: proj.pitching!,
      }));
  }, [player, maxProjectionYear, isHistorical]);

  const hittingTableData = useMemo(() => {
    if (!player) return [];
    return player.projections
      .filter(
        (p) =>
          (isHistorical || p.year <= maxProjectionYear) &&
          p.hitting?.war_bat != null &&
          (p.hitting?.g_bat ?? 0) > 0
      )
      .map((proj) => ({
        year: proj.year,
        age: proj.age,
        team: proj.team,
        status: proj.display_status || proj.status,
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
    () => pitchingTableData.filter((d) => (isHistorical ? d.year <= CURRENT_YEAR : d.year < CURRENT_YEAR)),
    [pitchingTableData, isHistorical]
  );
  const projectedPitching = useMemo(
    () =>
      pitchingTableData.filter((d) =>
        hasCurrentPitActuals ? d.year > CURRENT_YEAR : d.year >= CURRENT_YEAR
      ),
    [pitchingTableData, hasCurrentPitActuals]
  );
  const historicalHittingBase = useMemo(
    () => hittingTableData.filter((d) => (isHistorical ? d.year <= CURRENT_YEAR : d.year < CURRENT_YEAR)),
    [hittingTableData, isHistorical]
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
      const batVal =
        bat.production_value != null || bat.salary_cost != null
          ? {
              production_value: bat.production_value ?? 0,
              salary_cost: bat.salary_cost ?? 0,
              annual_surplus: bat.annual_surplus ?? (bat.production_value ?? 0) - (bat.salary_cost ?? 0),
            }
          : curProj?.value ?? { production_value: 0, salary_cost: 0, annual_surplus: 0 };
      base.push({
        year: CURRENT_YEAR,
        age: curProj?.age ?? 0,
        team: bat.team ?? curProj?.team ?? '',
        status: curProj?.status ?? '',
        value: batVal as any,
        hitting: {
          g_bat: bat.g ?? 0,
          pa: bat.pa ?? null,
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
      const pitVal =
        pit.production_value != null || pit.salary_cost != null
          ? {
              production_value: pit.production_value ?? 0,
              salary_cost: pit.salary_cost ?? 0,
              annual_surplus: pit.annual_surplus ?? (pit.production_value ?? 0) - (pit.salary_cost ?? 0),
            }
          : curProj?.value ?? { production_value: 0, salary_cost: 0, annual_surplus: 0 };
      base.push({
        year: CURRENT_YEAR,
        age: curProj?.age ?? 0,
        team: pit.team ?? curProj?.team ?? '',
        status: curProj?.status ?? '',
        value: pitVal as any,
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
    () => fieldingStats.filter((d) => d.is_projection && d.season > CURRENT_YEAR),
    [fieldingStats]
  );
  const hasFielding = fieldingStats.length > 0;

  useEffect(() => {
    if (!player) return;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-scroll-section]'));
    if (nodes.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const id = visible[0].target.getAttribute('id');
          if (id) setActiveSection(id);
        }
      },
      { rootMargin: '-96px 0px -60% 0px', threshold: 0 }
    );
    nodes.forEach((n) => observer.observe(n));
    return () => observer.disconnect();
  }, [player, fieldingStats.length, tradeHistory.length, pastTrades.length, transactions.length]);

  if (loading) {
    return <PlayerPageSkeleton />;
  }

  if (error || !player) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16 text-center">
        <p className="text-loss text-sm font-medium mb-3">{error || 'Player not found'}</p>
        <button
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/tradevalues'))}
          className="text-xs font-medium text-accent-blue hover:underline"
        >
          &larr; Go Back
        </button>
      </div>
    );
  }

  const faProbable = cur?.probable_fa_year;
  const faLatest = cur?.fa_year;
  const v = cur?.value;
  const prospectEntry = player.prospectData?.history.find((entry) => entry.trade_value != null);
  const latestProspectHist = player.prospectData?.history?.[0];
  const isFreeAgent = !player.isProspectOnly && team.toUpperCase() === 'FA';
  const displayTradeValue = player.isProspectOnly
    ? (prospectEntry?.trade_value ?? null)
    : isFreeAgent
    ? null
    : (v?.trade_value ?? null);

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
  const hasProspectMilbStats = Boolean(
    player.isProspectOnly && milbStats && (milbStats.hitting.length > 0 || milbStats.pitching.length > 0)
  );

  const posUpper = (player.primary_position || player.position || '').trim().toUpperCase();
  const isPitcherPosition = posUpper === 'P' || posUpper === 'SP' || posUpper === 'RP';
  const totalPitchingIp = [...historicalPitching, ...projectedPitching].reduce(
    (acc, r) => acc + Number(r.pitching?.ip ?? 0),
    0
  );
  const totalHittingPa = [...historicalHitting, ...projectedHitting].reduce((acc, r) => {
    const h: any = r.hitting;
    const pa = h?.pa != null ? Number(h.pa) : Number(h?.g_bat ?? 0) * 3.8;
    return acc + pa;
  }, 0);
  const pitchingFirst =
    !isHistorical && projectedPitching.length > 0 && projectedHitting.length === 0
      ? true
      : !isHistorical && projectedHitting.length > 0 && projectedPitching.length === 0
      ? false
      : totalPitchingIp > 0 || totalHittingPa > 0
      ? totalPitchingIp * 3 > totalHittingPa
      : isPitcherPosition;
  const activeTwoWayTab = twoWayChoice ?? (pitchingFirst ? 'pitching' : 'batting');

  const handleExportPlayerCsv = () => {
    if (!player) return;
    const slug = (player.name || 'player')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const projRows = (player.projections || [])
      .slice()
      .sort((a, b) => a.year - b.year);
    const headers = [
      'Year', 'Type', 'Team', 'Age', 'Status', 'G_Bat', 'WAR_Bat', 'AVG', 'OBP', 'SLG', 'OPS',
      'HR', 'R', 'RBI', 'SB', 'wOBA', 'wRC+', 'BB%_Bat', 'K%_Bat', 'Bat', 'BsR', 'Def',
      'G_Pit', 'GS', 'IP', 'WAR_Pit', 'ERA', 'FIP', 'K%_Pit', 'BB%_Pit', 'GB%', 'FB%', 'HR/9',
      'Prod ($M)', 'Salary ($M)', 'Surplus ($M)',
    ];
    const rows = projRows.map((p) => {
      const h = p.hitting;
      const pit = p.pitching;
      const val = p.value;
      const sal = val?.raw_salary_cost ?? val?.salary_cost;
      const fmtM = (n: number | null | undefined) => (n != null ? Number((n / 1e6).toFixed(2)) : '');
      const fmtP = (n: number | null | undefined) => (n != null ? Number((n * 100).toFixed(1)) : '');
      const fmtN = (n: number | null | undefined, d: number) => (n != null ? Number(n.toFixed(d)) : '');
      return [
        p.year,
        p.year <= CURRENT_YEAR ? 'Historical' : 'Projected',
        (p.team || '').toUpperCase(),
        p.age != null ? Math.round(p.age) : '',
        p.status || '',
        h?.g_bat != null ? Math.round(h.g_bat) : '',
        fmtN(h?.war_bat, 2),
        fmtN(h?.avg, 3),
        fmtN(h?.obp, 3),
        fmtN(h?.slg, 3),
        fmtN(h?.ops, 3),
        h?.hr != null ? Math.round(h.hr) : '',
        h?.r != null ? Math.round(h.r) : '',
        h?.rbi != null ? Math.round(h.rbi) : '',
        h?.sb != null ? Math.round(h.sb) : '',
        fmtN(h?.woba, 3),
        h?.wrc_plus != null ? Math.round(h.wrc_plus) : '',
        fmtP(h?.bb_pct_bat),
        fmtP(h?.k_pct_bat),
        fmtN(h?.bat, 1),
        fmtN(h?.bsr, 1),
        fmtN(h?.def_value, 1),
        pit?.g_pit != null ? Math.round(pit.g_pit) : '',
        pit?.gs != null ? Math.round(pit.gs) : '',
        fmtN(pit?.ip, 1),
        fmtN(pit?.war_pit, 2),
        fmtN(pit?.era, 2),
        fmtN(pit?.fip, 2),
        fmtP(pit?.k_pct_pit),
        fmtP(pit?.bb_pct_pit),
        fmtP((pit as any)?.gb_pct),
        fmtP((pit as any)?.fb_pct),
        fmtN(pit?.hr_9, 2),
        fmtM(val?.production_value),
        fmtM(sal),
        fmtM(val?.annual_surplus),
      ];
    });
    downloadCsv(`baseballvalues-${slug}.csv`, headers, rows);
  };

  const heroAge = !isHistorical ? cur?.age ?? player.prospectData?.age ?? null : null;
  const vitalsLine = (() => {
    const bio = playerInfo?.bio;
    const parts: string[] = [];
    if (heroAge != null) parts.push(`Age ${Math.round(heroAge)}`);
    if (bio?.batSide && bio?.pitchHand) {
      parts.push(`B/T: ${bio.batSide[0]}/${bio.pitchHand[0]}`);
    }
    if (bio?.height && bio?.weight) {
      parts.push(`${bio.height}, ${bio.weight} lb`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  })();

  const y1Row = (player.projections || []).find((r) => r.year === CURRENT_YEAR + 1);
  const statusLabel = y1Row?.status || cur?.status || null;
  const contractSummaryLine = (() => {
    if (isHistorical) {
      return histMeta
        ? `Career MLB: ${histMeta.career_war.toFixed(1)} WAR · ${fmt.dollar(histMeta.career_surplus, true)} Surplus`
        : null;
    }
    if (player.isProspectOnly && player.prospectData) {
      const parts = [
        player.prospectData.fv ? `FV ${player.prospectData.fv}` : null,
        player.prospectData.level,
        player.prospectData.eta ? `ETA ${player.prospectData.eta}` : null,
      ].filter(Boolean);
      return parts.length ? `Prospect · ${parts.join(' · ')}` : null;
    }
    if (isFreeAgent) return 'Unsigned Free Agent · 0 yrs club control';
    const yrs = v?.years_control ?? 0;
    const ctrlSalRows = (player.projections || []).filter(
      (r) => r.year >= CURRENT_YEAR + 1 && r.year <= CURRENT_YEAR + yrs
    );
    const nomSalSum = ctrlSalRows.reduce(
      (s, r) => s + (r.value?.raw_salary_cost ?? r.value?.salary_cost ?? 0),
      0
    );
    const salStr =
      nomSalSum > 0
        ? fmt.dollar(nomSalSum)
        : v?.control_salary_cost != null
        ? fmt.dollar(v.control_salary_cost)
        : null;
    const optYears = (player.projections || [])
      .filter((r) => r.year >= CURRENT_YEAR + 1 && (r.status || '').toLowerCase().includes('option'))
      .map((r) => `'${String(r.year).slice(-2)}`);
    const optNote =
      optYears.length > 1
        ? ` · Opts ${optYears[0]}–${optYears[optYears.length - 1]}`
        : optYears.length === 1
        ? ` · Opt ${optYears[0]}`
        : faProbable
        ? ` · Proj. FA ${faProbable}`
        : '';
    return `${statusLabel || 'Controlled'} · ${yrs}y${salStr ? ` / ${salStr} rem` : ''}${optNote}`;
  })();

  const unifiedBatData = [
    ...historicalHitting,
    ...(!isHistorical && hasCurrentHitting ? projectedHitting : []),
  ];
  const unifiedPitData = [
    ...historicalPitching,
    ...(!isHistorical && hasCurrentPitching ? projectedPitching : []),
  ];
  const isTwoWay = unifiedBatData.length > 0 && unifiedPitData.length > 0;
  const showFieldingSection =
    hasFielding && (historicalFielding.length > 0 || projectedFielding.length > 0);
  const showHistorySection = tradeHistory.length > 0;
  const tradesCount = pastTrades.length;
  const showTradesSection = tradesCount > 0;
  const showTransactionsSection = transactions.length > 0;
  const showProspectSection = Boolean(
    player.prospectData &&
      (player.prospectData.fv != null || (player.prospectData.history?.length ?? 0) > 0)
  );
  const hasStatsSection = player.isProspectOnly
    ? Boolean(hasProspectMilbStats && milbStats)
    : unifiedBatData.length > 0 || unifiedPitData.length > 0;
  const statsSectionTitle = player.isProspectOnly
    ? 'MiLB Stats'
    : isTwoWay
    ? activeTwoWayTab === 'pitching'
      ? 'Pitching Stats'
      : 'Batting Stats'
    : pitchingFirst && unifiedPitData.length > 0
    ? 'Pitching Stats'
    : 'Batting Stats';
  const canExportCsv = (player.projections?.length ?? 0) > 0;

  const navSections: Array<{ id: string; label: string }> = [
    { id: 'overview', label: 'Overview' },
    ...(hasStatsSection ? [{ id: 'stats', label: statsSectionTitle }] : []),
    ...(showContractBreakdown ? [{ id: 'contract', label: 'Contract & Surplus' }] : []),
    ...(showProspectSection ? [{ id: 'scouting', label: 'Prospect Profile' }] : []),
    ...(showFieldingSection ? [{ id: 'fielding', label: 'Fielding' }] : []),
    ...(showHistorySection ? [{ id: 'history', label: 'Value History' }] : []),
    ...(showTradesSection ? [{ id: 'trades', label: `Past Trades (${tradesCount})` }] : []),
    ...(showTransactionsSection ? [{ id: 'transactions', label: 'Transactions' }] : []),
  ];

  const handleJump = (id: string) => {
    setActiveSection(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="bg-white min-h-screen overflow-x-clip">
      {/* Open 3-Track Desktop Grid: Left Sticky Scroll-Spy | 1140px Main Column | Open Right Gutter */}
      <div className="max-w-[1440px] mx-auto px-3 md:px-5 pt-4 md:pt-6 pb-14">
        <div className="lg:grid lg:grid-cols-[144px_minmax(0,1140px)_1fr] lg:gap-x-6 items-start">
          {/* TRACK 1: Quiet Left Scroll-Spy Sidebar (Desktop >= lg) */}
          <aside className="hidden lg:block sticky top-14 pt-1 select-none">
            <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
              On This Page
            </div>
            <nav aria-label="On this page" className="space-y-0.5">
              {navSections.map((sec) => {
                const isActive = activeSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => handleJump(sec.id)}
                    className={`w-full text-left pl-2.5 py-1 text-[11.5px] leading-snug border-l-2 transition-colors ${
                      isActive
                        ? 'border-slate-900 text-slate-950 font-semibold'
                        : 'border-transparent text-slate-500 hover:text-slate-900 hover:border-slate-300'
                    }`}
                  >
                    {sec.label}
                  </button>
                );
              })}
            </nav>

            {!isHistorical && (simHref || !player.isProspectOnly || canExportCsv) && (
              <div className="mt-5 pt-4 border-t border-slate-200 space-y-1.5">
                <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  Actions
                </div>
                {simHref && (
                  <Link
                    to={simHref}
                    data-umami-event="simulate-trade-from-player"
                    className="block text-[11.5px] font-semibold text-slate-900 hover:text-slate-700 hover:underline py-0.5"
                  >
                    Simulate Trade &rarr;
                  </Link>
                )}
                {showContractBreakdown && !isFreeAgent && player.mlbam_id && (
                  <button
                    type="button"
                    onClick={() => setRevalueOpen(true)}
                    data-umami-event="revalue-player-open"
                    className="block text-left text-[11.5px] font-semibold text-slate-900 hover:text-slate-700 hover:underline py-0.5"
                  >
                    Revalue Player
                  </button>
                )}
                {!player.isProspectOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      trackEvent('player_tab_switch', { tab: 'compare' });
                      setCompareOpen(true);
                    }}
                    data-umami-event="player-compare"
                    className="block text-left text-[11.5px] font-medium text-slate-600 hover:text-slate-950 hover:underline py-0.5"
                  >
                    Compare Player
                  </button>
                )}
                {canExportCsv && (
                  <button
                    type="button"
                    onClick={handleExportPlayerCsv}
                    className="block text-left text-[11.5px] font-medium text-slate-600 hover:text-slate-950 hover:underline py-0.5"
                  >
                    Export CSV
                  </button>
                )}
                {!isHistorical && !player.isProspectOnly && (
                  <button
                    type="button"
                    data-testid="player-share-card-btn"
                    disabled={cardExportStatus === 'busy'}
                    onClick={async () => {
                      if (!playerShareCardRef.current || cardExportStatus === 'busy') return;
                      setCardExportStatus('busy');
                      try {
                        const slug = (player.name || 'player').toLowerCase().replace(/[^a-z0-9]+/g, '-');
                        await downloadShareCard(playerShareCardRef.current, `baseballvalues-${slug}.png`);
                        trackEvent('share_or_export', { feature: 'player_card_download', page: 'player_detail' });
                        setCardExportStatus('downloaded');
                        setTimeout(() => setCardExportStatus('idle'), 2000);
                      } catch {
                        setCardExportStatus('idle');
                      }
                    }}
                    className="block text-left text-[11.5px] font-medium text-slate-600 hover:text-slate-950 hover:underline py-0.5 disabled:opacity-50"
                  >
                    {cardExportStatus === 'busy'
                      ? 'Exporting PNG…'
                      : cardExportStatus === 'downloaded'
                      ? 'Saved PNG ✓'
                      : 'Download PNG Card'}
                  </button>
                )}
              </div>
            )}
          </aside>

          {/* TRACK 2: Continuous Vertical-Scroll Main Column */}
          <main className="min-w-0 space-y-8 md:space-y-10">
            {/* 1. #overview — Open Unboxed Header + Unboxed Quick Look */}
            <section id="overview" data-scroll-section className="scroll-mt-24 lg:scroll-mt-16 space-y-4">
              <PlayerBanner
                player={player}
                team={team}
                teamName={teamName}
                accentColor={colors.primary}
                isHistorical={isHistorical}
                isFreeAgent={isFreeAgent}
                displayTradeValue={displayTradeValue}
                yearsControl={v?.years_control}
                faProbable={faProbable}
                statusLabel={statusLabel}
                age={heroAge}
                vitalsLine={vitalsLine}
                latestProspectHist={latestProspectHist}
                simHref={simHref}
                canExportCsv={canExportCsv}
                canExportCard={!isHistorical && !player.isProspectOnly}
                cardExportStatus={cardExportStatus}
                onRevalue={
                  showContractBreakdown && !isFreeAgent && player.mlbam_id
                    ? () => setRevalueOpen(true)
                    : undefined
                }
                onCompare={() => {
                  trackEvent('player_tab_switch', { tab: 'compare' });
                  setCompareOpen(true);
                }}
                onExportCsv={handleExportPlayerCsv}
                onExportCard={async () => {
                  if (!playerShareCardRef.current || cardExportStatus === 'busy') return;
                  setCardExportStatus('busy');
                  try {
                    const slug = (player.name || 'player').toLowerCase().replace(/[^a-z0-9]+/g, '-');
                    await downloadShareCard(playerShareCardRef.current, `baseballvalues-${slug}.png`);
                    trackEvent('share_or_export', { feature: 'player_card_download', page: 'player_detail' });
                    setCardExportStatus('downloaded');
                    setTimeout(() => setCardExportStatus('idle'), 2000);
                  } catch {
                    setCardExportStatus('idle');
                  }
                }}
              />

              <QuickLookStrip
                player={player}
                currentYear={CURRENT_YEAR}
                isPitcher={player.isProspectOnly ? Boolean(player.prospectData?.is_pitcher) : pitchingFirst}
                isHistorical={isHistorical}
                historicalHitting={historicalHitting}
                historicalPitching={historicalPitching}
                percentiles={player.percentiles}
                milbStats={milbStats}
                latestProspectHist={latestProspectHist}
                contractSummaryLine={contractSummaryLine}
              />
            </section>

            {/* 2. #stats — Batting / Pitching / MiLB Stats FIRST (Above Contract & Surplus) */}
            {hasStatsSection && (
              <section id="stats" data-scroll-section className="scroll-mt-24 lg:scroll-mt-16 border-t border-slate-200 pt-6">
                <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-[13px] font-bold text-slate-900 tracking-tight">
                    {statsSectionTitle}
                  </h2>

                  {isTwoWay && (
                    <div className="inline-flex items-center gap-3 text-[11px]">
                      {(pitchingFirst
                        ? (['pitching', 'batting'] as const)
                        : (['batting', 'pitching'] as const)
                      ).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setTwoWayChoice(tab)}
                          className={`pb-0.5 font-semibold border-b-2 transition-colors ${
                            activeTwoWayTab === tab
                              ? 'border-slate-900 text-slate-900'
                              : 'border-transparent text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {tab === 'pitching' ? 'Pitching' : 'Batting'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {player.isProspectOnly ? (
                  milbStats && <MiLBStatsTable stats={milbStats} />
                ) : isTwoWay ? (
                  activeTwoWayTab === 'batting' ? (
                    <CombinedHittingTable
                      data={unifiedBatData}
                      milbData={milbStats?.hitting}
                      teamSplits={teamSplits?.hitting}
                      dividerYear={!isHistorical ? CURRENT_YEAR + 1 : undefined}
                      showCareerTotals
                      hideXStats={historicalHitting.length === 0}
                    />
                  ) : (
                    <CombinedPitchingTable
                      data={unifiedPitData}
                      milbData={milbStats?.pitching}
                      teamSplits={teamSplits?.pitching}
                      dividerYear={!isHistorical ? CURRENT_YEAR + 1 : undefined}
                      showCareerTotals
                      hideXStats={historicalPitching.length === 0}
                      isSecondaryTwoWay={!pitchingFirst}
                    />
                  )
                ) : pitchingFirst && unifiedPitData.length > 0 ? (
                  <CombinedPitchingTable
                    data={unifiedPitData}
                    milbData={milbStats?.pitching}
                    teamSplits={teamSplits?.pitching}
                    dividerYear={!isHistorical ? CURRENT_YEAR + 1 : undefined}
                    showCareerTotals
                    hideXStats={historicalPitching.length === 0}
                  />
                ) : (
                  <CombinedHittingTable
                    data={unifiedBatData}
                    milbData={milbStats?.hitting}
                    teamSplits={teamSplits?.hitting}
                    dividerYear={!isHistorical ? CURRENT_YEAR + 1 : undefined}
                    showCareerTotals
                    hideXStats={historicalHitting.length === 0}
                  />
                )}
              </section>
            )}

            {/* 3. #contract — Contract & Surplus (or Prospect Profile) BELOW Stats */}
            {showContractBreakdown && (
              <section id="contract" data-scroll-section className="scroll-mt-24 lg:scroll-mt-16 border-t border-slate-200 pt-6">
                <ContractSurplusCard
                  currentYear={CURRENT_YEAR}
                  faProbable={faProbable}
                  faLatest={faLatest}
                  yearsControl={v?.years_control}
                  tradeValue={displayTradeValue}
                  tradeValueP10={v?.trade_value_p10}
                  tradeValueP50={v?.trade_value_p50}
                  tradeValueP90={v?.trade_value_p90}
                  prospectAdj={v?.tv_prospect_adj}
                  clauseSummary={player.clause_summary}
                  projections={player.projections}
                  onRevalue={
                    !isFreeAgent && player.mlbam_id ? () => setRevalueOpen(true) : undefined
                  }
                />
              </section>
            )}

            {showProspectSection && player.prospectData && (
              <section id="scouting" data-scroll-section className="scroll-mt-24 lg:scroll-mt-16 border-t border-slate-200 pt-6">
                <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-[13px] font-bold text-slate-900 tracking-tight">
                    Prospect Profile
                  </h2>
                  {player.isProspectOnly &&
                    player.prospectData.trade_value_p10 != null &&
                    player.prospectData.trade_value_p90 != null && (
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        P10 {fmt.dollar(player.prospectData.trade_value_p10, true)} · P90{' '}
                        <strong className="text-emerald-700">
                          {fmt.dollar(player.prospectData.trade_value_p90, true)}
                        </strong>
                      </span>
                    )}
                </div>
                <ProspectProfile prospectData={player.prospectData} />
              </section>
            )}

            {/* 4. #fielding — Fielding */}
            {showFieldingSection && (
              <section id="fielding" data-scroll-section className="scroll-mt-24 lg:scroll-mt-16 border-t border-slate-200 pt-6">
                <h2 className="text-[13px] font-bold text-slate-900 tracking-tight mb-3">
                  Fielding
                </h2>
                <div className="space-y-5 md:max-w-[660px]">
                  {historicalFielding.length > 0 && (
                    <div>
                      <h3 className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                        Historical Fielding
                      </h3>
                      <CombinedFieldingTable
                        data={[...historicalFielding].sort(
                          (a, b) => b.season - a.season || a.pos.localeCompare(b.pos)
                        )}
                        showCareerTotals
                      />
                    </div>
                  )}
                  {projectedFielding.length > 0 && !isHistorical && (
                    <div>
                      <h3 className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                        Projected Fielding
                      </h3>
                      <CombinedFieldingTable
                        data={(() => {
                          const sorted = [...projectedFielding].sort(
                            (a, b) => a.season - b.season || a.pos.localeCompare(b.pos)
                          );
                          const yrs = [...new Set(sorted.map((d) => d.season))].slice(0, 5);
                          return sorted.filter((d) => yrs.includes(d.season));
                        })()}
                        hideTraditional
                      />
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* 5. #history — Value History */}
            {showHistorySection && (
              <section id="history" data-scroll-section className="scroll-mt-24 lg:scroll-mt-16 border-t border-slate-200 pt-6">
                <h2 className="text-[13px] font-bold text-slate-900 tracking-tight mb-3">
                  Value History
                </h2>
                <TradeValueChart
                  data={tradeHistory}
                  teamColor={colors.primary}
                  teamAccent={colors.accent}
                  transactions={transactions}
                />
              </section>
            )}

            {/* 6. #trades — Past Trades */}
            {showTradesSection && (
              <section id="trades" data-scroll-section className="scroll-mt-24 lg:scroll-mt-16 border-t border-slate-200 pt-6">
                <h2 className="text-[13px] font-bold text-slate-900 tracking-tight mb-2.5">
                  Past Trades ({tradesCount})
                </h2>
                <PlayerTradeHistory
                  trades={pastTrades}
                  playerMlbId={player?.mlbam_id ?? (playerId ? parseInt(playerId) : 0)}
                  teamColor={colors.primary}
                />
              </section>
            )}

            {/* 7. #transactions — Transactions */}
            {showTransactionsSection && (
              <section id="transactions" data-scroll-section className="scroll-mt-24 lg:scroll-mt-16 border-t border-slate-200 pt-6">
                <h2 className="text-[13px] font-bold text-slate-900 tracking-tight mb-2.5">
                  Transactions
                </h2>
                <TransactionHistory transactions={transactions} teamColor={colors.primary} />
              </section>
            )}
          </main>

          {/* TRACK 3: Intentional Open White Right Gutter (Desktop >= lg) */}
          <div className="hidden lg:block" aria-hidden="true" />
        </div>
      </div>

      {compareOpen && (
        <PlayerCompareModal basePlayer={player} onClose={() => setCompareOpen(false)} />
      )}
      {showContractBreakdown && !isFreeAgent && player.mlbam_id && (
        <RevaluePlayerDrawer
          open={revalueOpen}
          onClose={() => setRevalueOpen(false)}
          mlbamId={player.mlbam_id}
          playerName={player.name}
          playerPosition={player.position}
          initialSearchParams={searchParams}
        />
      )}
      {!isHistorical && !player.isProspectOnly && (
        <div
          className="fixed -left-[9999px] top-0 pointer-events-none"
          aria-hidden="true"
        >
          <PlayerShareCard
            ref={playerShareCardRef}
            player={player}
            currentYear={CURRENT_YEAR}
            isPitcher={pitchingFirst}
            percentiles={player.percentiles}
            contractSummaryLine={contractSummaryLine}
            tradeValue={displayTradeValue ?? null}
            p10={v?.trade_value_p10 ?? null}
            p90={v?.trade_value_p90 ?? null}
            controlWar={v?.control_war ?? null}
            controlProd={v?.control_production_value ?? null}
            controlSal={v?.control_salary_cost ?? null}
            yearsControl={v?.years_control ?? null}
            controlThrough={v?.control_through ?? null}
            age={heroAge}
            headshotUrl={player.mlbam_id ? getPlayerPhotoUrl(player.mlbam_id) : null}
          />
        </div>
      )}
    </div>
  );
};

export default PlayerDetails;
