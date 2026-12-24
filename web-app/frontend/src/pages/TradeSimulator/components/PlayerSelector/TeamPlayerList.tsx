import React, { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Player, Prospect } from '../../../../services/api';
import { formatCurrency, getPositionBadgeClasses } from '../../../../utils/tradeValue';
import { foldText } from '../../../../utils/text';
import TeamLogo from '../../../../components/TeamLogo';

interface TeamPlayerListProps {
  /** The club RECEIVING the assets listed in this column */
  receivingTeam: string;
  /** The partner club(s) whose rosters can be browsed to send players to receivingTeam */
  sourceTeams: string[];
  /** All available MLB players across the sourceTeams */
  availablePlayers: Player[];
  /** All available prospects across the sourceTeams */
  availableProspects: Prospect[];
  /** Assets currently being RECEIVED by receivingTeam */
  receivingAssets: Array<{ asset: Player | Prospect; isProspect: boolean }>;
  /** Tokens (`p:${id}` / `m:${mlbam||fg}`) already included anywhere in the trade (cannot be double-picked) */
  usedAssetTokens: Set<string>;
  onAssetSelect: (asset: Player | Prospect, isProspect: boolean) => void;
  onAssetRemove: (asset: Player | Prospect, isProspect: boolean) => void;
  /** Cash received by receivingTeam from each source team (in $M) */
  cashFromSourceM: Record<string, number>;
  onCashFromSourceChange: (sourceTeam: string, cashM: number) => void;
}

const POS_FILTERS = ['ALL', 'SP', 'RP', 'C', 'IF', 'OF'] as const;
type PosFilter = (typeof POS_FILTERS)[number];
type SortMode = 'value' | 'control' | 'salary';

const matchesPosFilter = (pos: string | null | undefined, filter: PosFilter): boolean => {
  if (filter === 'ALL') return true;
  const p = (pos || '').toUpperCase();
  if (filter === 'SP') return p.includes('SP') || p === 'P' || p.includes('RHP') || p.includes('LHP');
  if (filter === 'RP') return p.includes('RP') || p.includes('CL');
  if (filter === 'C') return p === 'C' || p.startsWith('C/') || p.endsWith('/C');
  if (filter === 'IF') return ['1B', '2B', '3B', 'SS', 'IF', 'DH'].some((k) => p.includes(k));
  if (filter === 'OF') return ['OF', 'LF', 'CF', 'RF'].some((k) => p.includes(k));
  return true;
};

const assetToken = (candidate: Player | Prospect, isProspect: boolean): string =>
  isProspect
    ? `p:${(candidate as Prospect).id}`
    : `m:${(candidate as Player).mlbam_id || (candidate as Player).fg_id}`;

const assetOwner = (candidate: Player | Prospect, isProspect: boolean): string =>
  (isProspect ? (candidate as Prospect).org : (candidate as Player).team)?.toLowerCase() || '';

const TeamPlayerList: React.FC<TeamPlayerListProps> = ({
  receivingTeam,
  sourceTeams,
  availablePlayers,
  availableProspects,
  receivingAssets,
  usedAssetTokens,
  onAssetSelect,
  onAssetRemove,
  cashFromSourceM,
  onCashFromSourceChange,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'mlb' | 'prospects'>('mlb');
  const [posFilter, setPosFilter] = useState<PosFilter>('ALL');
  const [sortMode, setSortMode] = useState<SortMode>('value');
  const [prospectSortMode, setProspectSortMode] = useState<'value' | 'fv' | 'age'>('value');
  const [selectedSource, setSelectedSource] = useState<string>(sourceTeams[0] || '');
  const inputRef = useRef<HTMLInputElement>(null);

  const isMultiSource = sourceTeams.length > 1;
  const activeSource = sourceTeams.includes(selectedSource) ? selectedSource : sourceTeams[0] || '';

  const totalCashReceivedM = sourceTeams.reduce((sum, src) => sum + (cashFromSourceM[src] || 0), 0);

  const foldedQuery = foldText(searchQuery.trim());

  const filteredPlayers = availablePlayers
    .filter((p) => (p.team || '').toLowerCase() === activeSource.toLowerCase())
    .filter((p) => !usedAssetTokens.has(assetToken(p, false)))
    .filter((p) => matchesPosFilter(p.position, posFilter))
    .filter((p) => !foldedQuery || foldText(p.name).includes(foldedQuery))
    .sort((a, b) => {
      if (sortMode === 'control') return (b.years_control ?? 0) - (a.years_control ?? 0);
      if (sortMode === 'salary') return (b.salary_cost ?? 0) - (a.salary_cost ?? 0);
      return (b.trade_value ?? -999e6) - (a.trade_value ?? -999e6);
    });

  const filteredProspects = availableProspects
    .filter((p) => (p.org || '').toLowerCase() === activeSource.toLowerCase())
    .filter((p) => !usedAssetTokens.has(assetToken(p, true)))
    .filter((p) => matchesPosFilter(p.position, posFilter))
    .filter((p) => !foldedQuery || foldText(p.name).includes(foldedQuery))
    .sort((a, b) => {
      if (prospectSortMode === 'fv') return (parseFloat(String(b.fv || 0)) || 0) - (parseFloat(String(a.fv || 0)) || 0);
      if (prospectSortMode === 'age') return (a.age ?? 99) - (b.age ?? 99);
      return (b.trade_value || 0) - (a.trade_value || 0);
    });

  const packageSum =
    receivingAssets.reduce((sum, { asset }) => sum + (asset.trade_value ?? 0), 0) +
    totalCashReceivedM * 1_000_000;

  return (
    <div className="bg-white border border-hairline flex flex-col overflow-hidden">
      {/* Panel Header */}
      <div className="px-4 py-3 bg-paper border-b border-hairline flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <TeamLogo team={receivingTeam} size={22} />
          <div className="min-w-0">
            <h3 className="font-bold text-ink text-sm uppercase tracking-wide">
              {receivingTeam.toUpperCase()} Receives
            </h3>
            <p className="text-[11px] text-slate-500">
              From {sourceTeams.map((s) => s.toUpperCase()).join(' / ')}
            </p>
          </div>
        </div>
        <div className="text-right font-mono tabular-nums shrink-0">
          <div className="text-sm font-bold text-ink">
            {receivingAssets.length > 0 || totalCashReceivedM > 0
              ? formatCurrency(packageSum)
              : '$0.0M'}
          </div>
          <div className="text-[10.5px] font-sans text-slate-500">
            {receivingAssets.length} {receivingAssets.length === 1 ? 'asset' : 'assets'}
            {totalCashReceivedM > 0 ? ` + $${totalCashReceivedM.toFixed(1)}M cash` : ''}
          </div>
        </div>
      </div>

      <div className="p-4 flex flex-col gap-3 flex-1">
        {/* Incoming Assets Acquired by this Club */}
        <div className="space-y-1.5 min-h-[48px]">
          {receivingAssets.length === 0 ? (
            <div className="flex items-center justify-center h-[48px] bg-paper border border-hairline px-3">
              <p className="text-slate-500 text-xs text-center">
                Select players below to send to {receivingTeam.toUpperCase()}
              </p>
            </div>
          ) : (
            receivingAssets.map(({ asset, isProspect }) => {
              const tv = asset.trade_value ?? 0;
              const isPos = tv >= 0;
              const linkId = isProspect
                ? (asset as Prospect).mlbam_id || (asset as Prospect).id
                : (asset as Player).mlbam_id || (asset as Player).fg_id || (asset as Player).id;
              const playerHref = isProspect
                ? asset.mlbam_id
                  ? `/players/${asset.mlbam_id}`
                  : `/prospects/${asset.id}`
                : `/players/${linkId}`;
              const mlbPlayer = !isProspect ? (asset as Player) : null;
              const prospect = isProspect ? (asset as Prospect) : null;
              const fromTeam = assetOwner(asset, isProspect);

              return (
                <div
                  key={`${isProspect ? 'p' : 'm'}-${linkId}-${asset.name}`}
                  className="flex items-center gap-2 px-3 py-2 border border-hairline bg-paper hover:bg-slate-50 transition-colors"
                >
                  <span
                    className={`shrink-0 px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase ${getPositionBadgeClasses(
                      asset.position
                    )}`}
                  >
                    {asset.position || '—'}
                  </span>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Link
                        to={playerHref}
                        className="text-xs font-semibold text-navy-700 hover:underline truncate"
                      >
                        {asset.name}
                      </Link>
                      {isMultiSource && fromTeam && (
                        <span className="shrink-0 text-[10px] font-mono px-1 py-px border border-slate-300 bg-white text-slate-600">
                          from {fromTeam.toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {isProspect ? (
                        <>
                          Prospect
                          {prospect?.fv ? ` · FV ${prospect.fv}` : ''}
                          {prospect?.level ? ` · ${prospect.level}` : ''}
                        </>
                      ) : (
                        <>
                          {mlbPlayer?.years_control != null
                            ? `${mlbPlayer.years_control}y ctrl`
                            : mlbPlayer?.status || 'MLB'}
                          {mlbPlayer?.age ? ` · Age ${Math.round(mlbPlayer.age)}` : ''}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-right font-mono tabular-nums shrink-0 mr-1">
                    <span className={`text-xs font-semibold ${isPos ? 'text-gain' : 'text-loss'}`}>
                      {formatCurrency(tv)}
                    </span>
                  </div>

                  <button
                    onClick={() => onAssetRemove(asset, isProspect)}
                    className="shrink-0 w-6 h-6 flex items-center justify-center text-slate-400 hover:text-loss hover:bg-red-50 transition-colors"
                    title="Remove asset"
                    aria-label={`Remove ${asset.name}`}
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Partner Roster Picker */}
        <div className="pt-2.5 border-t border-hairline">
          {/* Source Club Switcher (3-Team Mode) */}
          {isMultiSource && (
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500">
                Add from:
              </span>
              <div className="inline-flex border border-slate-300 bg-white">
                {sourceTeams.map((src, idx) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => {
                      setSelectedSource(src);
                      setSearchQuery('');
                    }}
                    className={`px-2.5 py-1 text-[11px] font-mono font-semibold flex items-center gap-1.5 transition-colors ${
                      idx > 0 ? 'border-l border-slate-300' : ''
                    } ${
                      activeSource === src
                        ? 'bg-navy-700 text-white'
                        : 'text-slate-600 hover:text-ink hover:bg-paper'
                    }`}
                  >
                    <TeamLogo team={src} size={13} />
                    {src.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Cash received from active source club */}
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 mb-2.5 border border-hairline bg-paper">
            <label
              htmlFor={`cash-${receivingTeam}-${activeSource}`}
              className="text-[11px] font-medium text-slate-600"
              title="Cash considerations or salary retained sent by this club"
            >
              Cash from {activeSource.toUpperCase()} ($M)
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-400 font-mono">$</span>
              <input
                id={`cash-${receivingTeam}-${activeSource}`}
                type="number"
                min="0"
                max="200"
                step="1"
                value={cashFromSourceM[activeSource] || ''}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  onCashFromSourceChange(activeSource, isNaN(v) || v < 0 ? 0 : Math.min(v, 200));
                }}
                placeholder="0"
                className="w-16 bg-white border border-slate-300 px-2 py-0.5 text-xs text-right font-mono text-ink focus:outline-none focus:border-navy-700 tabular-nums"
              />
              <span className="text-[11px] text-slate-400">M</span>
              {(cashFromSourceM[activeSource] || 0) > 0 && (
                <button
                  onClick={() => onCashFromSourceChange(activeSource, 0)}
                  className="text-[10px] text-slate-400 hover:text-loss ml-0.5"
                  title="Clear cash"
                >
                  &times;
                </button>
              )}
            </div>
          </div>

          {/* MLB / Prospects Tab */}
          <div className="flex mb-2 bg-paper p-0.5 border border-hairline">
            <button
              onClick={() => {
                setActiveTab('mlb');
                setSearchQuery('');
              }}
              className={`flex-1 text-xs font-semibold py-1 transition-colors ${
                activeTab === 'mlb'
                  ? 'bg-white text-ink border border-hairline'
                  : 'text-slate-500 hover:text-ink'
              }`}
            >
              {activeSource.toUpperCase()} MLB ({filteredPlayers.length})
            </button>
            <button
              onClick={() => {
                setActiveTab('prospects');
                setSearchQuery('');
              }}
              className={`flex-1 text-xs font-semibold py-1 transition-colors ${
                activeTab === 'prospects'
                  ? 'bg-white text-ink border border-hairline'
                  : 'text-slate-500 hover:text-ink'
              }`}
            >
              {activeSource.toUpperCase()} Prospects ({filteredProspects.length})
            </button>
          </div>

          {/* Position pills + Sort toggle */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2">
            <div className="flex items-center gap-1">
              {POS_FILTERS.map((pf) => (
                <button
                  key={pf}
                  onClick={() => setPosFilter(pf)}
                  className={`px-2 py-0.5 text-[10px] font-mono font-semibold transition-colors ${
                    posFilter === pf
                      ? 'bg-navy-700 text-white'
                      : 'bg-paper text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {pf}
                </button>
              ))}
            </div>
            {activeTab === 'mlb' ? (
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="text-[11px] bg-white border border-hairline px-1.5 py-0.5 text-slate-600 focus:outline-none focus:border-slate-400"
              >
                <option value="value">Sort: Surplus</option>
                <option value="control">Sort: Control</option>
                <option value="salary">Sort: Salary</option>
              </select>
            ) : (
              <select
                value={prospectSortMode}
                onChange={(e) => setProspectSortMode(e.target.value as 'value' | 'fv' | 'age')}
                className="text-[11px] bg-white border border-hairline px-1.5 py-0.5 text-slate-600 focus:outline-none focus:border-slate-400"
              >
                <option value="value">Sort: Value</option>
                <option value="fv">Sort: FV Grade</option>
                <option value="age">Sort: Youngest</option>
              </select>
            )}
          </div>

          <div className="relative mb-2">
            <svg
              className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              ref={inputRef}
              type="text"
              placeholder={
                activeTab === 'mlb'
                  ? `Search ${activeSource.toUpperCase()} MLB players...`
                  : `Search ${activeSource.toUpperCase()} prospects...`
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-white border border-hairline pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-slate-400 focus:outline-none focus:border-navy-700 transition-colors"
            />
          </div>

          <div className="bg-white border border-hairline max-h-[280px] overflow-y-auto divide-y divide-hairline/70">
            {activeTab === 'mlb' ? (
              filteredPlayers.length === 0 ? (
                <div className="px-4 py-6 text-center text-slate-400 text-xs">No matching MLB players</div>
              ) : (
                filteredPlayers.slice(0, 60).map((player) => {
                  const tv = player.trade_value;
                  const isPos = (tv ?? 0) >= 0;
                  return (
                    <button
                      key={`m-${player.mlbam_id || player.fg_id || player.id}`}
                      type="button"
                      onClick={() => onAssetSelect(player, false)}
                      className="w-full px-3 py-2 text-left hover:bg-paper flex items-center justify-between gap-2 transition-colors group"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`shrink-0 px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase ${getPositionBadgeClasses(
                            player.position
                          )}`}
                        >
                          {player.position || '—'}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-ink group-hover:text-navy-700 truncate">
                            {player.name}
                          </div>
                          <div className="text-[10.5px] text-slate-500 truncate">
                            {player.years_control != null
                              ? `${player.years_control}y ctrl`
                              : player.status || 'MLB'}
                            {player.age ? ` · Age ${Math.round(player.age)}` : ''}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`text-xs font-mono font-semibold tabular-nums shrink-0 ${
                          isPos ? 'text-ink' : 'text-loss'
                        }`}
                      >
                        {formatCurrency(tv)}
                      </span>
                    </button>
                  );
                })
              )
            ) : filteredProspects.length === 0 ? (
              <div className="px-4 py-6 text-center text-slate-400 text-xs">No matching prospects</div>
            ) : (
              filteredProspects.slice(0, 60).map((prospect) => (
                <button
                  key={`p-${prospect.id}`}
                  type="button"
                  onClick={() => onAssetSelect(prospect, true)}
                  className="w-full px-3 py-2 text-left hover:bg-paper flex items-center justify-between gap-2 transition-colors group"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`shrink-0 px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase ${getPositionBadgeClasses(
                        prospect.position
                      )}`}
                    >
                      {prospect.position || '—'}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink group-hover:text-navy-700 truncate">
                        {prospect.name}
                      </div>
                      <div className="text-[10.5px] text-slate-500 truncate">
                        {prospect.fv ? `FV ${prospect.fv}` : 'Prospect'}
                        {prospect.level ? ` · ${prospect.level}` : ''}
                        {prospect.top_100 ? ` · #${prospect.top_100}` : ''}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-mono font-semibold text-ink tabular-nums shrink-0">
                    {formatCurrency(prospect.trade_value)}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default TeamPlayerList;
