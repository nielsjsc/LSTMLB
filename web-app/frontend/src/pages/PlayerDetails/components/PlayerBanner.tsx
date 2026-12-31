import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { teamDivisions } from '../../../config/teams';
import { PlayerStats, ProspectDetailHistory } from '../../../services/api';

const fmtDollar = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const abs = Math.abs(v);
  const prefix = v < 0 ? '-' : signed && v > 0 ? '+' : '';
  if (abs >= 1_000_000) return `${prefix}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${prefix}$${(abs / 1_000).toFixed(0)}K`;
  return `${prefix}$${abs.toFixed(0)}`;
};

const BannerHeadshot: React.FC<{
  mlbId: number | null | undefined;
  name: string;
  accentColor: string;
}> = ({ mlbId, name, accentColor }) => {
  const [failed, setFailed] = useState(false);
  const initials = name
    .split(' ')
    .map((s) => s[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  if (!mlbId || failed) {
    return (
      <div
        className="w-16 h-16 md:w-[76px] md:h-[76px] rounded-lg ring-2 ring-white/15 flex items-center justify-center text-lg font-extrabold text-white shrink-0 select-none"
        style={{ backgroundColor: accentColor }}
      >
        {initials}
      </div>
    );
  }

  return (
    <img
      src={`https://img.mlbstatic.com/mlb-photos/image/upload/d_people:generic:headshot:67:current.png/w_213,q_auto:best/v1/people/${mlbId}/headshot/67/current`}
      alt={name}
      onError={() => setFailed(true)}
      className="w-16 h-16 md:w-[76px] md:h-[76px] rounded-lg object-cover object-top bg-slate-800 ring-2 ring-white/15 shrink-0"
    />
  );
};

export interface PlayerBannerProps {
  player: PlayerStats;
  team: string;
  teamName: string;
  accentColor: string;
  isHistorical: boolean;
  isFreeAgent: boolean;
  displayTradeValue: number | null | undefined;
  yearsControl?: number | null;
  faProbable?: number | null;
  statusLabel?: string | null;
  age?: number | null;
  vitalsLine?: string | null;
  latestProspectHist?: ProspectDetailHistory;
  simHref: string | null;
  onCompare: () => void;
}

const PlayerBanner: React.FC<PlayerBannerProps> = ({
  player,
  team,
  teamName,
  accentColor,
  isHistorical,
  isFreeAgent,
  displayTradeValue,
  yearsControl,
  faProbable,
  statusLabel,
  age,
  vitalsLine,
  latestProspectHist,
  simHref,
  onCompare,
}) => {
  const teamLower = team.toLowerCase();
  const hasTeamPage = !isHistorical && Boolean(teamDivisions[teamLower]);
  const histMeta = player.historicalMeta;

  const tvTextColor = isFreeAgent
    ? 'text-slate-300'
    : displayTradeValue == null
    ? 'text-slate-400'
    : displayTradeValue >= 0
    ? 'text-emerald-400'
    : 'text-red-400';

  const controlParts: string[] = [];
  if (!isHistorical && !player.isProspectOnly) {
    if (isFreeAgent) {
      controlParts.push('Free Agent');
    } else {
      if (statusLabel) controlParts.push(statusLabel);
      if (yearsControl != null && yearsControl > 0) controlParts.push(`${yearsControl}y ctrl`);
      if (faProbable) controlParts.push(`Proj. FA ${faProbable}`);
    }
  } else if (player.isProspectOnly && player.prospectData) {
    if (player.prospectData.level) controlParts.push(player.prospectData.level);
    if (player.prospectData.eta) controlParts.push(`ETA ${player.prospectData.eta}`);
  } else if (isHistorical && histMeta) {
    controlParts.push(`${histMeta.first_year}–${histMeta.last_year}`);
  }

  return (
    <div className="relative bg-[#0F1E36] text-white rounded-lg border border-slate-800 shadow-[0_2px_6px_rgba(15,23,42,0.12)] overflow-hidden">
      {/* Crisp 4px team-color accent bar: top on mobile, left on desktop */}
      <div
        aria-hidden="true"
        className="h-1 w-full md:h-full md:w-1 md:absolute md:left-0 md:top-0"
        style={{ backgroundColor: accentColor }}
      />

      <div className="px-3.5 py-3 md:pl-5 md:pr-4 md:py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        {/* Left: Headshot + Identity */}
        <div className="flex items-center gap-3.5 min-w-0">
          <BannerHeadshot mlbId={player.mlbam_id} name={player.name} accentColor={accentColor} />

          <div className="min-w-0">
            {/* Name + Position Pill + Prospect Badge */}
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[20px] md:text-[24px] font-extrabold font-display text-white tracking-tight leading-tight">
                {player.name}
              </h1>
              {player.position && (
                <span className="px-1.5 py-0.5 rounded bg-white/10 border border-white/15 text-[11px] font-bold tracking-wide text-slate-100 leading-none">
                  {player.position}
                </span>
              )}
              {player.prospectData?.fv && (player.isProspectOnly || latestProspectHist?.top_100) && (
                <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-300/30 text-[10.5px] font-semibold text-amber-200 leading-none tabular-nums">
                  {latestProspectHist?.top_100 ? `#${latestProspectHist.top_100} OVR · ` : ''}
                  {player.prospectData.fv} FV
                </span>
              )}
            </div>

            {/* Team + Age + Vitals */}
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-300 leading-snug">
              {hasTeamPage ? (
                <Link
                  to={`/teams/${team.toUpperCase()}`}
                  className="font-semibold text-white hover:text-emerald-300 transition-colors"
                >
                  {teamName}
                </Link>
              ) : (
                <span className="font-semibold text-slate-200">
                  {isHistorical ? histMeta?.teams?.join(' · ') ?? teamName : teamName}
                </span>
              )}
              {vitalsLine ? (
                <>
                  <span className="text-slate-600">&middot;</span>
                  <span className="text-slate-300 tabular-nums">{vitalsLine}</span>
                </>
              ) : (
                !isHistorical &&
                age != null && (
                  <>
                    <span className="text-slate-600">&middot;</span>
                    <span className="tabular-nums">Age {Math.round(age)}</span>
                  </>
                )
              )}
            </div>

            {/* Control / Prospect Line */}
            {controlParts.length > 0 && (
              <div className="mt-0.5 text-[11.5px] text-slate-400 tabular-nums">
                {controlParts.join(' · ')}
              </div>
            )}
          </div>
        </div>

        {/* Right: Single Unmistakable Trade Value Verdict + Actions */}
        <div className="flex items-center justify-between md:justify-end gap-3 pt-2.5 md:pt-0 border-t border-white/10 md:border-t-0 shrink-0">
          {!isHistorical ? (
            <div className="flex flex-col items-start md:items-end">
              <div className="px-3 py-1.5 rounded-md bg-slate-900/70 border border-white/10 flex items-baseline gap-2 tabular-nums">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Trade Value
                </span>
                <span className={`text-[20px] md:text-[22px] font-extrabold leading-none ${tvTextColor}`}>
                  {isFreeAgent ? 'FA' : fmtDollar(displayTradeValue, true)}
                </span>
              </div>

              {(player.position_rank != null || player.trade_value_rank != null) && (
                <div className="mt-1 flex items-center gap-1.5 text-[11px] font-mono text-slate-300 tabular-nums">
                  {player.position_rank != null && player.primary_position && (
                    <Link
                      to={`/tradevalues?pos=${encodeURIComponent(player.primary_position)}&page=${Math.max(1, Math.ceil(player.position_rank / 50))}`}
                      className="hover:text-white hover:underline"
                    >
                      #{player.position_rank} {player.primary_position}
                    </Link>
                  )}
                  {player.position_rank != null && player.trade_value_rank != null && (
                    <span className="text-slate-600">&middot;</span>
                  )}
                  {player.trade_value_rank != null && (
                    <Link
                      to={`/tradevalues?page=${Math.max(1, Math.ceil(player.trade_value_rank / 50))}`}
                      className="hover:text-white hover:underline"
                    >
                      #{player.trade_value_rank} OVR
                    </Link>
                  )}
                </div>
              )}
            </div>
          ) : (
            histMeta && (
              <div className="px-3 py-1.5 rounded-md bg-slate-900/70 border border-white/10 flex items-baseline gap-2 tabular-nums">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Career WAR
                </span>
                <span className="text-[20px] md:text-[22px] font-extrabold text-white leading-none">
                  {histMeta.career_war.toFixed(1)}
                </span>
              </div>
            )
          )}

          {!isHistorical && (simHref || !player.isProspectOnly) && (
            <div className="flex items-center gap-1.5">
              {!player.isProspectOnly && (
                <button
                  type="button"
                  onClick={onCompare}
                  data-umami-event="player-compare"
                  className="h-8 px-2.5 rounded-md border border-white/20 bg-white/5 hover:bg-white/15 text-[12px] font-semibold text-slate-100 transition-colors whitespace-nowrap"
                >
                  Compare
                </button>
              )}
              {simHref && (
                <Link
                  to={simHref}
                  data-umami-event="simulate-trade-from-player"
                  className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-[12px] font-semibold text-white inline-flex items-center transition-colors whitespace-nowrap"
                >
                  Simulate &rarr;
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default PlayerBanner;
