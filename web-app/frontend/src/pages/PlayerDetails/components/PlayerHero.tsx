import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import TeamLogo from '../../../components/TeamLogo';
import { teamDivisions } from '../../../config/teams';
import { PlayerStats, ProspectDetailHistory } from '../../../services/api';

const fmtDollar = (v: number | null | undefined, signed = false) => {
  if (v === undefined || v === null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m);
  if (abs < 0.05) return '$0.0M';
  const str = abs >= 100 ? abs.toFixed(1) : abs.toFixed(1);
  if (m < 0) return `-$${str}M`;
  return signed ? `+$${str}M` : `$${str}M`;
};

const fmtWar = (v: number | null | undefined) => {
  if (v === undefined || v === null || isNaN(v)) return '—';
  return v.toFixed(1);
};

const CompactHeadshot: React.FC<{ mlbId: number | null | undefined; name: string }> = ({
  mlbId,
  name,
}) => {
  const [failed, setFailed] = useState(false);
  if (!mlbId || failed) {
    const initials = name
      .split(' ')
      .map((s) => s[0])
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toUpperCase();
    return (
      <div className="w-11 h-11 rounded-sm bg-slate-200 text-slate-600 flex items-center justify-center text-xs font-bold shrink-0">
        {initials}
      </div>
    );
  }
  return (
    <img
      src={`https://img.mlbstatic.com/mlb-photos/image/upload/d_people:generic:headshot:67:current.png/w_120,q_auto:best/v1/people/${mlbId}/headshot/67/current`}
      alt={name}
      onError={() => setFailed(true)}
      className="w-11 h-11 rounded-sm object-cover object-top bg-slate-100 border border-slate-200 shrink-0"
    />
  );
};

export interface PlayerHeroProps {
  player: PlayerStats;
  team: string;
  teamName: string;
  accentColor: string;
  isHistorical: boolean;
  isFreeAgent: boolean;
  displayTradeValue: number | null | undefined;
  y1War: number | null | undefined;
  ctrlWar: number | null | undefined;
  remSalary: number | null | undefined;
  yearsControl: number | null | undefined;
  age: number | null | undefined;
  latestProspectHist?: ProspectDetailHistory;
  vitalsLine?: string | null;
  simHref: string | null;
  jumpSections: Array<{ id: string; label: string }>;
  onCompare: () => void;
  onExportCsv?: () => void;
}

const PlayerHero: React.FC<PlayerHeroProps> = ({
  player,
  team,
  teamName,
  accentColor,
  isHistorical,
  isFreeAgent,
  displayTradeValue,
  y1War,
  ctrlWar,
  remSalary,
  yearsControl,
  age,
  latestProspectHist,
  vitalsLine,
  simHref,
  jumpSections,
  onCompare,
  onExportCsv,
}) => {
  const teamLower = team.toLowerCase();
  const hasTeamPage = !isHistorical && Boolean(teamDivisions[teamLower]);
  const histMeta = player.historicalMeta;

  const tvColor = isFreeAgent
    ? 'text-slate-500'
    : displayTradeValue == null
    ? 'text-slate-400'
    : displayTradeValue >= 0
    ? 'text-gain'
    : 'text-loss';

  return (
    <div className="bg-white md:bg-slate-50 border-b border-slate-200">
      <div className="h-1 w-full" style={{ backgroundColor: accentColor }} />

      {/* ── MOBILE HERO (< 768px): Compact above-the-fold identity + 4-metric strip + 44px touch targets ── */}
      <div className="md:hidden px-3 pt-2 pb-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <h1 className="text-[19px] font-extrabold font-display text-slate-900 tracking-tight leading-tight truncate">
              {player.name}
            </h1>
            <span className="text-[12px] font-bold font-display text-slate-400 shrink-0">
              {player.position}
            </span>
          </div>
          {!isHistorical && (simHref || !player.isProspectOnly) && (
            <div className="flex items-center gap-2 text-[13px] font-semibold text-navy-700 whitespace-nowrap shrink-0">
              {simHref && (
                <Link
                  to={simHref}
                  data-umami-event="simulate-trade-from-player"
                  className="min-h-[44px] inline-flex items-center hover:underline -my-2"
                >
                  Simulate &rarr;
                </Link>
              )}
              {!player.isProspectOnly && (
                <button
                  type="button"
                  onClick={onCompare}
                  data-umami-event="player-compare"
                  className="min-h-[44px] inline-flex items-center hover:underline -my-2"
                >
                  Compare
                </button>
              )}
            </div>
          )}
        </div>

        {/* Inline Metadata Line */}
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 text-[12px] text-slate-600 leading-tight">
          {hasTeamPage ? (
            <Link to={`/teams/${team.toUpperCase()}`} className="font-semibold text-navy-700 hover:underline">
              {team.toUpperCase()}
            </Link>
          ) : (
            <span className="font-semibold text-slate-700">
              {isHistorical ? histMeta?.teams?.join(' · ') ?? teamName : team.toUpperCase()}
            </span>
          )}
          {!isHistorical && age != null && (
            <>
              <span className="text-slate-300">&middot;</span>
              <span className="tabular-nums">Age {Math.round(age)}</span>
            </>
          )}
          {!isHistorical && !player.isProspectOnly && yearsControl != null && yearsControl > 0 && (
            <>
              <span className="text-slate-300">&middot;</span>
              <span className="tabular-nums">{yearsControl}y ctrl</span>
            </>
          )}
          {player.isProspectOnly && player.prospectData?.level && (
            <>
              <span className="text-slate-300">&middot;</span>
              <span className="font-mono">{player.prospectData.level}</span>
            </>
          )}
          {player.isProspectOnly && player.prospectData?.eta && (
            <>
              <span className="text-slate-300">&middot;</span>
              <span className="font-mono tabular-nums">ETA {player.prospectData.eta}</span>
            </>
          )}
          {!player.isProspectOnly && player.trade_value_rank != null && (
            <>
              <span className="text-slate-300">&middot;</span>
              <Link
                to={`/tradevalues?page=${Math.max(1, Math.ceil(player.trade_value_rank / 50))}`}
                className="font-mono font-semibold text-navy-700 hover:underline tabular-nums"
              >
                #{player.trade_value_rank} OVR
              </Link>
            </>
          )}
        </div>

        {/* 4-Column Summary Strip */}
        {!isHistorical ? (
          !player.isProspectOnly ? (
            <div className="mt-1.5 pt-1.5 border-t border-slate-200 grid grid-cols-4 divide-x divide-slate-200 tabular-nums">
              <div className="pr-1.5 min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                  Trade Val
                </div>
                <div className={`text-[14px] font-bold leading-tight whitespace-nowrap ${tvColor}`}>
                  {isFreeAgent ? 'FA' : fmtDollar(displayTradeValue, true)}
                </div>
              </div>
              <div className="px-1.5 min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                  &apos;27 WAR
                </div>
                <div className="text-[14px] font-bold text-slate-900 leading-tight whitespace-nowrap">
                  {fmtWar(y1War)}
                </div>
              </div>
              <div className="px-1.5 min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                  Ctrl WAR
                </div>
                <div className="text-[14px] font-bold text-slate-900 leading-tight whitespace-nowrap">
                  {fmtWar(ctrlWar)}
                </div>
              </div>
              <div className="pl-1.5 min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                  Rem. Sal
                </div>
                <div className="text-[14px] font-bold text-slate-800 leading-tight whitespace-nowrap">
                  {fmtDollar(remSalary)}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-1.5 pt-1.5 border-t border-slate-200 grid grid-cols-4 divide-x divide-slate-200 tabular-nums">
              <div className="pr-1.5 min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                  Trade Val
                </div>
                <div className="text-[14px] font-bold text-gain leading-tight whitespace-nowrap">
                  {fmtDollar(displayTradeValue, true)}
                </div>
              </div>
              <div className="px-1.5 min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                  FV
                </div>
                <div className="text-[14px] font-bold text-slate-900 leading-tight whitespace-nowrap">
                  {player.prospectData?.fv ?? '—'}
                </div>
              </div>
              <div className="px-1.5 min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                  Top 100
                </div>
                <div className="text-[14px] font-bold text-slate-900 leading-tight whitespace-nowrap">
                  {latestProspectHist?.top_100 ? `#${latestProspectHist.top_100}` : '—'}
                </div>
              </div>
              <div className="pl-1.5 min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                  Org Rk
                </div>
                <div className="text-[14px] font-bold text-slate-900 leading-tight whitespace-nowrap">
                  {latestProspectHist?.org_rank ? `#${latestProspectHist.org_rank}` : '—'}
                </div>
              </div>
            </div>
          )
        ) : (
          histMeta && (
            <div className="mt-1.5 pt-1.5 border-t border-slate-200 grid grid-cols-2 divide-x divide-slate-200 tabular-nums">
              <div className="pr-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Career WAR
                </div>
                <div className="text-[14px] font-bold text-slate-900 leading-tight">
                  {histMeta.career_war.toFixed(1)}
                </div>
              </div>
              <div className="pl-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Career Surplus
                </div>
                <div
                  className={`text-[14px] font-bold leading-tight ${
                    (histMeta.career_surplus ?? 0) >= 0 ? 'text-gain' : 'text-loss'
                  }`}
                >
                  {fmtDollar(histMeta.career_surplus, true)}
                </div>
              </div>
            </div>
          )
        )}

        {/* 1-Line Non-Sticky Jump Strip with 44px touch targets */}
        {jumpSections.length > 1 && (
          <div className="mt-0.5 flex items-center gap-3 text-[13px] font-semibold text-navy-700 overflow-x-auto scrollbar-none">
            {jumpSections.map((sec) => (
              <a
                key={sec.id}
                href={`#${sec.id}`}
                className="min-h-[44px] inline-flex items-center hover:underline whitespace-nowrap shrink-0"
              >
                {sec.label}
              </a>
            ))}
            {onExportCsv && (
              <button
                type="button"
                onClick={onExportCsv}
                className="ml-auto min-h-[36px] px-2.5 rounded-sm border border-slate-300 bg-white text-[12px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Export CSV
              </button>
            )}
          </div>
        )}
      </div>

      {/* ── DESKTOP & TABLET HERO (>= 768px): Compact <= 120px identity + 5-metric verdict header ── */}
      <div className="hidden md:block max-w-7xl mx-auto px-4 lg:px-6 py-2">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 lg:gap-4">
          {/* Left: Compact Identity */}
          <div className="flex items-center gap-3 min-w-0">
            <CompactHeadshot mlbId={player.mlbam_id} name={player.name} />
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 flex-wrap">
                <h1 className="text-[21px] font-extrabold font-display text-slate-900 tracking-tight leading-tight">
                  {player.name}
                </h1>
                <span className="text-sm font-bold font-display text-slate-400">
                  {player.position}
                </span>
                <span className="text-slate-300">&middot;</span>
                {hasTeamPage ? (
                  <Link
                    to={`/teams/${team.toUpperCase()}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-navy-700 transition-colors"
                  >
                    <TeamLogo team={team} size={15} />
                    <span>{teamName}</span>
                  </Link>
                ) : (
                  <span className="text-xs font-semibold text-slate-700">
                    {isHistorical ? histMeta?.teams?.join(' · ') ?? teamName : teamName}
                  </span>
                )}
                {player.isProspectOnly && (
                  <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-navy-50 text-navy-700 rounded-sm">
                    Prospect
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[11.5px] text-slate-500 tabular-nums">
                {vitalsLine ? (
                  <span>{vitalsLine}</span>
                ) : (
                  !isHistorical && age != null && <span>Age {Math.round(age)}</span>
                )}
                {!isHistorical && !player.isProspectOnly && yearsControl != null && yearsControl > 0 && (
                  <>
                    <span className="text-slate-300">&middot;</span>
                    <span>{yearsControl}y ctrl</span>
                  </>
                )}
                {player.isProspectOnly && player.prospectData?.level && (
                  <>
                    <span className="text-slate-300">&middot;</span>
                    <span>{player.prospectData.level}</span>
                  </>
                )}
                {player.isProspectOnly && player.prospectData?.eta && (
                  <>
                    <span className="text-slate-300">&middot;</span>
                    <span>ETA {player.prospectData.eta}</span>
                  </>
                )}
                {isHistorical && histMeta && (
                  <span>
                    {histMeta.first_year}&ndash;{histMeta.last_year}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right: 5-Metric Verdict Strip + Compact Actions */}
          <div className="flex items-center gap-4 shrink-0">
            {!isHistorical ? (
              !player.isProspectOnly ? (
                <div className="grid grid-cols-5 divide-x divide-slate-200 tabular-nums text-right">
                  <div className="pr-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Trade Value
                    </div>
                    <div className={`text-[16px] font-extrabold leading-tight ${tvColor}`}>
                      {isFreeAgent ? 'FA' : fmtDollar(displayTradeValue, true)}
                    </div>
                  </div>
                  <div className="px-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      &apos;27 WAR
                    </div>
                    <div className="text-[14px] font-bold text-slate-900 leading-tight">
                      {fmtWar(y1War)}
                    </div>
                  </div>
                  <div className="px-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Ctrl WAR
                    </div>
                    <div className="text-[14px] font-bold text-slate-900 leading-tight">
                      {fmtWar(ctrlWar)}
                    </div>
                  </div>
                  <div className="px-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Rem. Sal
                    </div>
                    <div className="text-[14px] font-bold text-slate-800 leading-tight">
                      {fmtDollar(remSalary)}
                    </div>
                  </div>
                  <div className="pl-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Rank
                    </div>
                    <div className="text-[13px] font-mono font-bold text-navy-700 leading-tight">
                      {player.trade_value_rank != null ? (
                        <Link
                          to={`/tradevalues?page=${Math.max(1, Math.ceil(player.trade_value_rank / 50))}`}
                          className="hover:underline"
                        >
                          #{player.trade_value_rank}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-4 divide-x divide-slate-200 tabular-nums text-right">
                  <div className="pr-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Trade Value
                    </div>
                    <div className="text-[16px] font-extrabold text-gain leading-tight">
                      {fmtDollar(displayTradeValue, true)}
                    </div>
                  </div>
                  <div className="px-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      FV
                    </div>
                    <div className="text-[14px] font-bold text-slate-900 leading-tight">
                      {player.prospectData?.fv ?? '—'}
                    </div>
                  </div>
                  <div className="px-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Top 100
                    </div>
                    <div className="text-[14px] font-bold text-slate-900 leading-tight">
                      {latestProspectHist?.top_100 ? `#${latestProspectHist.top_100}` : '—'}
                    </div>
                  </div>
                  <div className="pl-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Org Rk
                    </div>
                    <div className="text-[14px] font-bold text-slate-900 leading-tight">
                      {latestProspectHist?.org_rank ? `#${latestProspectHist.org_rank}` : '—'}
                    </div>
                  </div>
                </div>
              )
            ) : (
              histMeta && (
                <div className="grid grid-cols-2 divide-x divide-slate-200 tabular-nums text-right">
                  <div className="pr-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Career WAR
                    </div>
                    <div className="text-[15px] font-extrabold text-slate-900 leading-tight">
                      {histMeta.career_war.toFixed(1)}
                    </div>
                  </div>
                  <div className="pl-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Career Surplus
                    </div>
                    <div
                      className={`text-[15px] font-extrabold leading-tight ${
                        (histMeta.career_surplus ?? 0) >= 0 ? 'text-gain' : 'text-loss'
                      }`}
                    >
                      {fmtDollar(histMeta.career_surplus, true)}
                    </div>
                  </div>
                </div>
              )
            )}

            {!isHistorical && (simHref || !player.isProspectOnly) && (
              <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200">
                {!player.isProspectOnly && (
                  <button
                    type="button"
                    onClick={onCompare}
                    data-umami-event="player-compare"
                    className="h-7 px-2.5 rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors"
                  >
                    Compare
                  </button>
                )}
                {simHref && (
                  <Link
                    to={simHref}
                    data-umami-event="simulate-trade-from-player"
                    className="h-7 px-2.5 rounded-sm bg-navy-700 hover:bg-navy-800 text-xs font-semibold text-white inline-flex items-center transition-colors"
                  >
                    Simulate &rarr;
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PlayerHero;
