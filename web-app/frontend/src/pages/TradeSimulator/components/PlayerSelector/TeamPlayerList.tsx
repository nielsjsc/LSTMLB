import React, { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Player, Prospect } from '../../../../services/api';
import { formatCurrency, getPositionBadgeClasses } from '../../../../utils/tradeValue';
import TeamLogo from '../../../../components/TeamLogo';

interface TeamPlayerListProps {
  /** The club whose roster is shown here and who is SENDING these assets */
  team: string;
  /** The partner club RECEIVING these assets (used in 2-team mode) */
  otherTeam: string;
  /** Optional list of 2 destination clubs for 3-team mode */
  destinationTeams?: string[];
  /** Currently targeted destination club when clicking assets below */
  activeDestination?: string;
  onActiveDestinationChange?: (dest: string) => void;
  /** Map from asset key (`p:${id}` or `m:${mlbam||fg}`) to destination team code */
  assetDestinations?: Record<string, string>;
  /** Toggle an outgoing asset's destination between the two partner clubs */
  onAssetDestinationToggle?: (asset: Player | Prospect, isProspect: boolean) => void;
  availablePlayers: Player[];
  availableProspects: Prospect[];
  sendingAssets: Array<{ asset: Player | Prospect; isProspect: boolean }>;
  onAssetSelect: (asset: Player | Prospect, isProspect: boolean) => void;
  onAssetRemove: (asset: Player | Prospect, isProspect: boolean) => void;
  cashSentM: number;
  onCashSentChange: (cashM: number) => void;
  /** Optional directional cash sent per destination club in 3-team mode */
  cashSentByDest?: Record<string, number>;
  onCashSentByDestChange?: (dest: string, cashM: number) => void;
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

const TeamPlayerList: React.FC<TeamPlayerListProps> = ({
  team,
  otherTeam,
  destinationTeams,
  activeDestination,
  onActiveDestinationChange,
  assetDestinations,
  onAssetDestinationToggle,
  availablePlayers,
  availableProspects,
  sendingAssets,
  onAssetSelect,
  onAssetRemove,
  cashSentM,
  onCashSentChange,
  cashSentByDest,
  onCashSentByDestChange,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'mlb' | 'prospects'>('mlb');
  const [posFilter, setPosFilter] = useState<PosFilter>('ALL');
  const [sortMode, setSortMode] = useState<SortMode>('value');
  const inputRef = useRef<HTMLInputElement>(null);

  const isMultiDest = Boolean(destinationTeams && destinationTeams.length >= 2);
  const currentDest = activeDestination || destinationTeams?.[0] || otherTeam;
  const totalCashSentM =
    isMultiDest && cashSentByDest
      ? Object.values(cashSentByDest).reduce((s, v) => s + (v || 0), 0)
      : cashSentM;

  const assetKey = (candidate: Player | Prospect, isProspect: boolean) =>
    isProspect
      ? `p:${(candidate as Prospect).id}`
      : `m:${(candidate as Player).mlbam_id || (candidate as Player).fg_id}`;

  const isSelected = (candidate: Player | Prospect, isProspect: boolean) =>
    sendingAssets.some((a) => {
      if (a.isProspect !== isProspect) return false;
      if (isProspect) return (a.asset as Prospect).id === (candidate as Prospect).id;
      const pA = a.asset as Player;
      const pB = candidate as Player;
      return (pA.mlbam_id && pA.mlbam_id === pB.mlbam_id) || pA.fg_id === pB.fg_id;
    });

  const filteredPlayers = availablePlayers
    .filter((p) => !isSelected(p, false))
    .filter((p) => matchesPosFilter(p.position, posFilter))
    .filter((p) => p.name.toLowerCase().includes(searchQuery.toLowerCase()))
    .sort((a, b) => {
      if (sortMode === 'control') return (b.years_control ?? 0) - (a.years_control ?? 0);
      if (sortMode === 'salary') return (b.salary_cost ?? 0) - (a.salary_cost ?? 0);
      return (b.trade_value ?? -999e6) - (a.trade_value ?? -999e6);
    });

  const filteredProspects = availableProspects
    .filter((p) => !isSelected(p, true))
    .filter((p) => matchesPosFilter(p.position, posFilter))
    .filter((p) => p.name.toLowerCase().includes(searchQuery.toLowerCase()))
    .sort((a, b) => (b.trade_value || 0) - (a.trade_value || 0));

  const packageSum =
    sendingAssets.reduce((sum, { asset }) => sum + (asset.trade_value ?? 0), 0) +
    totalCashSentM * 1_000_000;

  return (
    <div className="bg-white border border-slate-200 flex flex-col overflow-hidden">
      {/* Panel Header */}
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <TeamLogo team={team} size={22} />
          <div className="min-w-0">
            <h3 className="font-display font-bold text-slate-900 text-sm uppercase tracking-wide">
              {team.toUpperCase()} Sends
            </h3>
            {isMultiDest && destinationTeams ? (
              <div className="flex items-center gap-1 mt-0.5">
                <span className="text-[10.5px] text-slate-500">To:</span>
                {destinationTeams.map((dest) => (
                  <button
                    key={dest}
                    type="button"
                    onClick={() => onActiveDestinationChange?.(dest)}
                    className={`px-1.5 py-px text-[10px] font-mono font-semibold border transition-colors ${
                      currentDest === dest
                        ? 'bg-navy-700 text-white border-navy-700'
                        : 'bg-white text-slate-600 border-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {dest.toUpperCase()}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Going to {otherTeam.toUpperCase()}
              </p>
            )}
          </div>
        </div>
        <div className="text-right tabular-nums shrink-0">
          <div className="text-sm font-bold text-slate-900">
            {sendingAssets.length > 0 || totalCashSentM > 0 ? formatCurrency(packageSum) : '$0.0M'}
          </div>
          <div className="text-[11px] text-slate-500">
            {sendingAssets.length} {sendingAssets.length === 1 ? 'asset' : 'assets'}
            {totalCashSentM > 0 ? ` + $${totalCashSentM.toFixed(1)}M cash` : ''}
          </div>
        </div>
      </div>

      <div className="p-4 flex flex-col gap-3 flex-1">
        {/* Selected Outgoing Assets */}
        <div className="space-y-1.5 min-h-[48px]">
          {sendingAssets.length === 0 ? (
            <div className="flex items-center justify-center h-[48px] bg-slate-50 border border-slate-200 px-3">
              <p className="text-slate-500 text-xs text-center">
                Select {team.toUpperCase()} players below to send to {currentDest.toUpperCase()}
              </p>
            </div>
          ) : (
            sendingAssets.map(({ asset, isProspect }) => {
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
              const destCode = isMultiDest
                ? assetDestinations?.[assetKey(asset, isProspect)] || currentDest
                : null;

              return (
                <div
                  key={`${isProspect ? 'p' : 'm'}-${linkId}-${asset.name}`}
                  className="flex items-center gap-2 px-3 py-2 rounded border border-gray-200 bg-[#FAF9F6] hover:bg-gray-50 transition-colors"
                >
                  <span
                    className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${getPositionBadgeClasses(
                      asset.position
                    )}`}
                  >
                    {asset.position || '—'}
                  </span>

                  <div className="flex-1 min-w-0">
                    <Link
                      to={playerHref}
                      className="text-xs font-semibold text-accent-blue hover:underline truncate block"
                    >
                      {asset.name}
                    </Link>
                    <div className="text-[11px] text-gray-500 truncate">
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

                  {isMultiDest && destCode && (
                    <button
                      type="button"
                      onClick={() => onAssetDestinationToggle?.(asset, isProspect)}
                      title="Click to switch destination club"
                      className="shrink-0 px-1.5 py-0.5 text-[10px] font-mono font-semibold border border-slate-300 bg-white hover:border-navy-700 hover:text-navy-700 text-slate-700 transition-colors"
                    >
                      &rarr; {destCode.toUpperCase()}
                    </button>
                  )}

                  <div className="text-right tabular-nums shrink-0 mr-1">
                    <span
                      className={`text-xs font-bold ${
                        isPos ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatCurrency(tv)}
                    </span>
                  </div>

                  <button
                    onClick={() => onAssetRemove(asset, isProspect)}
                    className="shrink-0 w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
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

        {/* Cash / Salary Retention Control */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded border border-gray-200 bg-gray-50/70">
          <label
            htmlFor={`cash-${team}`}
            className="text-[11px] font-medium text-gray-600"
            title="Cash considerations or salary retained by this club (shifts surplus 1:1)"
          >
            {isMultiDest ? `Cash to ${currentDest.toUpperCase()} ($M)` : 'Cash / Salary Retained ($M)'}
          </label>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-gray-400 font-mono">$</span>
            <input
              id={`cash-${team}`}
              type="number"
              min="0"
              max="200"
              step="1"
              value={(isMultiDest ? cashSentByDest?.[currentDest] : cashSentM) || ''}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                const clean = isNaN(v) || v < 0 ? 0 : Math.min(v, 200);
                if (isMultiDest && onCashSentByDestChange) {
                  onCashSentByDestChange(currentDest, clean);
                } else {
                  onCashSentChange(clean);
                }
              }}
              placeholder="0"
              className="w-16 bg-white border border-gray-200 rounded px-2 py-1 text-xs text-right font-mono text-gray-900 focus:outline-none focus:border-gray-400 tabular-nums"
            />
            <span className="text-[11px] text-gray-400">M</span>
            {((isMultiDest ? cashSentByDest?.[currentDest] : cashSentM) || 0) > 0 && (
              <button
                onClick={() =>
                  isMultiDest && onCashSentByDestChange
                    ? onCashSentByDestChange(currentDest, 0)
                    : onCashSentChange(0)
                }
                className="text-[10px] text-gray-400 hover:text-red-600 ml-0.5"
                title="Clear cash"
              >
                &times;
              </button>
            )}
          </div>
        </div>

        {/* Roster Picker */}
        <div className="pt-2 border-t border-gray-100">
          <div className="flex mb-2 bg-gray-100 rounded p-0.5 border border-gray-200">
            <button
              onClick={() => {
                setActiveTab('mlb');
                setSearchQuery('');
              }}
              className={`flex-1 text-xs font-semibold py-1 rounded-sm transition-colors ${
                activeTab === 'mlb'
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              {team.toUpperCase()} MLB ({filteredPlayers.length})
            </button>
            <button
              onClick={() => {
                setActiveTab('prospects');
                setSearchQuery('');
              }}
              className={`flex-1 text-xs font-semibold py-1 rounded-sm transition-colors ${
                activeTab === 'prospects'
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              {team.toUpperCase()} Prospects ({filteredProspects.length})
            </button>
          </div>

          {/* Position pills + Sort toggle */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2">
            <div className="flex items-center gap-1">
              {POS_FILTERS.map((pf) => (
                <button
                  key={pf}
                  onClick={() => setPosFilter(pf)}
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                    posFilter === pf
                      ? 'bg-navy-700 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {pf}
                </button>
              ))}
            </div>
            {activeTab === 'mlb' && (
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="text-[11px] bg-white border border-gray-200 rounded px-1.5 py-0.5 text-gray-600 focus:outline-none focus:border-gray-400"
              >
                <option value="value">Sort: Surplus</option>
                <option value="control">Sort: Control</option>
                <option value="salary">Sort: Salary</option>
              </select>
            )}
          </div>

          <div className="relative mb-2">
            <svg
              className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none"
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
                  ? `Search ${team.toUpperCase()} MLB players...`
                  : `Search ${team.toUpperCase()} prospects...`
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-white border border-gray-200 rounded pl-8 pr-3 py-1.5 text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-gray-400 transition-colors"
            />
          </div>

          <div className="bg-white border border-gray-200 rounded max-h-[280px] overflow-y-auto divide-y divide-gray-100">
            {activeTab === 'mlb' ? (
              filteredPlayers.length === 0 ? (
                <div className="px-4 py-6 text-center text-gray-400 text-xs">No matching MLB players</div>
              ) : (
                filteredPlayers.slice(0, 60).map((player) => {
                  const tv = player.trade_value;
                  const isPos = (tv ?? 0) >= 0;
                  return (
                    <button
                      key={player.mlbam_id || player.fg_id}
                      onClick={() => {
                        onAssetSelect(player, false);
                        setSearchQuery('');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-amber-50/50 transition-colors"
                    >
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${getPositionBadgeClasses(
                          player.position
                        )}`}
                      >
                        {player.position}
                      </span>
                      <span className="flex-1 text-xs font-medium text-gray-900 truncate">
                        {player.name}
                      </span>
                      {player.years_control != null && (
                        <span className="text-[11px] text-gray-400 tabular-nums shrink-0">
                          {player.years_control}y
                        </span>
                      )}
                      <span
                        className={`text-xs font-semibold tabular-nums w-16 text-right shrink-0 ${
                          tv == null ? 'text-gray-400' : isPos ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {formatCurrency(tv)}
                      </span>
                    </button>
                  );
                })
              )
            ) : filteredProspects.length === 0 ? (
              <div className="px-4 py-6 text-center text-gray-400 text-xs">No matching prospects</div>
            ) : (
              filteredProspects.slice(0, 60).map((prospect) => (
                <button
                  key={prospect.id}
                  onClick={() => {
                    onAssetSelect(prospect, true);
                    setSearchQuery('');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-amber-50/50 transition-colors"
                >
                  <span
                    className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${getPositionBadgeClasses(
                      prospect.position
                    )}`}
                  >
                    {prospect.position}
                  </span>
                  <span className="flex-1 text-xs font-medium text-gray-900 truncate">
                    {prospect.name}
                  </span>
                  <span className="text-[10px] text-gray-600 bg-gray-100 border border-gray-200 px-1.5 py-0.5 rounded font-mono shrink-0">
                    FV {prospect.fv}
                  </span>
                  <span className="text-xs font-semibold text-emerald-700 tabular-nums w-16 text-right shrink-0">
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
