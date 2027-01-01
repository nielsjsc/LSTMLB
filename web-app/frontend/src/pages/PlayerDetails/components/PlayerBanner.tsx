import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { teamDivisions } from '../../../config/teams';
import { PlayerStats, ProspectDetailHistory } from '../../../services/api';
import { getPlayerPhotoUrl } from '../../../utils/playerPhoto';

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
  useEffect(() => {
    setFailed(false);
  }, [mlbId]);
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
        className="w-[52px] h-[78px] md:w-[60px] md:h-[90px] rounded border border-slate-200/80 flex items-center justify-center text-sm font-bold text-white shrink-0 select-none"
        style={{ backgroundColor: accentColor }}
      >
        {initials}
      </div>
    );
  }

  return (
    <img
      src={getPlayerPhotoUrl(mlbId)}
      alt={name}
      onError={() => setFailed(true)}
      className="w-[52px] h-[78px] md:w-[60px] md:h-[90px] rounded object-contain object-bottom bg-slate-100 border border-slate-200/80 shrink-0"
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
  canExportCsv?: boolean;
  canExportCard?: boolean;
  cardExportStatus?: 'idle' | 'busy' | 'downloaded';
  onRevalue?: () => void;
  onCompare: () => void;
  onExportCsv?: () => void;
  onExportCard?: () => void;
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
  canExportCsv = false,
  canExportCard = false,
  cardExportStatus = 'idle',
  onRevalue,
  onCompare,
  onExportCsv,
  onExportCard,
}) => {
  const teamLower = team.toLowerCase();
  const hasTeamPage = !isHistorical && Boolean(teamDivisions[teamLower]);
  const histMeta = player.historicalMeta;

  const tvTextColor = isFreeAgent
    ? 'text-slate-500'
    : displayTradeValue == null
    ? 'text-slate-400'
    : displayTradeValue >= 0
    ? 'text-emerald-700'
    : 'text-red-600';

  const metaParts: string[] = [];
  if (vitalsLine) {
    metaParts.push(vitalsLine);
  } else if (!isHistorical && age != null) {
    metaParts.push(`Age ${Math.round(age)}`);
  }
  if (!isHistorical && !player.isProspectOnly) {
    if (isFreeAgent) {
      metaParts.push('Free Agent');
    } else {
      if (statusLabel) metaParts.push(statusLabel);
      if (yearsControl != null && yearsControl > 0) metaParts.push(`${yearsControl}y ctrl`);
      if (faProbable) metaParts.push(`Proj. FA ${faProbable}`);
    }
  } else if (player.isProspectOnly && player.prospectData) {
    if (player.prospectData.level) metaParts.push(player.prospectData.level);
    if (player.prospectData.eta) metaParts.push(`ETA ${player.prospectData.eta}`);
  } else if (isHistorical && histMeta) {
    metaParts.push(`${histMeta.first_year}–${histMeta.last_year}`);
  }

  return (
    <header className="bg-white">
      <div className="flex items-start justify-between gap-3">
        {/* Left: Compact Headshot + Open Identity */}
        <div className="flex items-start gap-3 min-w-0">
          <BannerHeadshot mlbId={player.mlbam_id} name={player.name} accentColor={accentColor} />

          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h1 className="text-[18px] md:text-[21px] font-bold tracking-tight text-slate-950 leading-tight">
                {player.name}
              </h1>
              {player.position && (
                <span className="text-[11px] md:text-[11.5px] font-semibold text-slate-500">
                  {player.position}
                </span>
              )}
              {player.prospectData?.fv && player.isProspectOnly && (
                <span className="text-[10.5px] font-semibold text-amber-700 tabular-nums">
                  {latestProspectHist?.top_100 ? `#${latestProspectHist.top_100} OVR · ` : ''}
                  {player.prospectData.fv} FV
                </span>
              )}
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] md:text-[11.5px] text-slate-600 leading-snug">
              {hasTeamPage ? (
                <Link
                  to={`/teams/${team.toUpperCase()}`}
                  className="font-semibold text-slate-800 hover:text-navy-700 hover:underline transition-colors"
                >
                  {teamName}
                </Link>
              ) : (
                <span className="font-semibold text-slate-800">
                  {isHistorical ? histMeta?.teams?.join(' · ') ?? teamName : teamName}
                </span>
              )}
            </div>

            {metaParts.length > 0 && (
              <div className="mt-0.5 text-[11px] md:text-[11.5px] text-slate-500 leading-snug tabular-nums">
                {metaParts.join(' · ')}
              </div>
            )}
          </div>
        </div>

        {/* Right: Clean Unboxed Trade Value Verdict */}
        <div className="text-right shrink-0 pl-2">
          {!isHistorical ? (
            <>
              <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400 leading-none">
                Trade Value
              </div>
              <div
                className={`mt-0.5 text-[18px] md:text-[22px] font-bold tracking-tight leading-none tabular-nums whitespace-nowrap ${tvTextColor}`}
              >
                {isFreeAgent ? 'FA' : fmtDollar(displayTradeValue, true)}
              </div>
              {(player.position_rank != null || player.trade_value_rank != null) && (
                <div className="mt-1 flex items-center justify-end gap-1 text-[10.5px] text-slate-500 tabular-nums whitespace-nowrap">
                  {player.position_rank != null && player.primary_position && (
                    <Link
                      to={`/tradevalues?pos=${encodeURIComponent(player.primary_position)}&page=${Math.max(1, Math.ceil(player.position_rank / 50))}`}
                      className="hover:text-slate-900 hover:underline"
                    >
                      #{player.position_rank} {player.primary_position}
                    </Link>
                  )}
                  {player.position_rank != null && player.trade_value_rank != null && (
                    <span className="text-slate-300">&middot;</span>
                  )}
                  {player.trade_value_rank != null && (
                    <Link
                      to={`/tradevalues?page=${Math.max(1, Math.ceil(player.trade_value_rank / 50))}`}
                      className="hover:text-slate-900 hover:underline"
                    >
                      #{player.trade_value_rank} OVR
                    </Link>
                  )}
                </div>
              )}
            </>
          ) : (
            histMeta && (
              <>
                <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400 leading-none">
                  Career WAR
                </div>
                <div className="mt-0.5 text-[18px] md:text-[22px] font-bold text-slate-950 leading-none tabular-nums whitespace-nowrap">
                  {histMeta.career_war.toFixed(1)}
                </div>
              </>
            )
          )}
        </div>
      </div>

      {/* Mobile-only quiet inline action links (desktop uses left sidebar) */}
      {!isHistorical && (simHref || onRevalue || !player.isProspectOnly || canExportCsv) && (
        <div className="lg:hidden mt-2.5 pt-2 border-t border-slate-200/80 flex items-center gap-3 text-[11px] font-medium text-slate-600">
          {simHref && (
            <Link
              to={simHref}
              data-umami-event="simulate-trade-from-player"
              className="text-slate-900 font-semibold hover:underline"
            >
              Simulate &rarr;
            </Link>
          )}
          {onRevalue && (
            <button
              type="button"
              onClick={onRevalue}
              data-umami-event="revalue-player-open"
              className="text-slate-900 font-semibold hover:underline"
            >
              Revalue
            </button>
          )}
          {!player.isProspectOnly && (
            <button
              type="button"
              onClick={onCompare}
              data-umami-event="player-compare"
              className="hover:text-slate-900 hover:underline"
            >
              Compare
            </button>
          )}
          {canExportCard && onExportCard && (
            <button
              type="button"
              onClick={onExportCard}
              disabled={cardExportStatus === 'busy'}
              data-testid="mobile-player-share-card-btn"
              className="hover:text-slate-900 hover:underline disabled:opacity-50"
            >
              {cardExportStatus === 'busy'
                ? 'Saving…'
                : cardExportStatus === 'downloaded'
                ? 'Saved PNG'
                : 'Share PNG'}
            </button>
          )}
          {canExportCsv && onExportCsv && (
            <button
              type="button"
              onClick={onExportCsv}
              className="ml-auto text-slate-500 hover:text-slate-900 hover:underline"
            >
              Export CSV
            </button>
          )}
        </div>
      )}
    </header>
  );
};

export default PlayerBanner;
