import React, { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Player, Prospect } from '../../../../services/api';
import { getTeamColors } from '../../../../utils/teamColors';
import { formatCurrency, getPositionBadgeClasses } from '../../../../utils/tradeValue';

interface TeamPlayerListProps {
  team: string;
  availablePlayers: Player[];
  availableProspects: Prospect[];
  receivingAssets: Array<{ asset: Player | Prospect; isProspect: boolean }>;
  onAssetSelect: (asset: Player | Prospect, isProspect: boolean) => void;
  onAssetRemove: (asset: Player | Prospect, isProspect: boolean) => void;
  otherTeam: string;
}

const TeamPlayerList: React.FC<TeamPlayerListProps> = ({
  team,
  availablePlayers,
  availableProspects,
  receivingAssets,
  onAssetSelect,
  onAssetRemove,
  otherTeam,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'mlb' | 'prospects'>('mlb');
  const inputRef = useRef<HTMLInputElement>(null);

  const receivingColors = getTeamColors(team);

  const isSelected = (candidate: Player | Prospect, isProspect: boolean) =>
    receivingAssets.some((a) => {
      if (a.isProspect !== isProspect) return false;
      if (isProspect) return (a.asset as Prospect).id === (candidate as Prospect).id;
      const pA = a.asset as Player;
      const pB = candidate as Player;
      return (pA.mlbam_id && pA.mlbam_id === pB.mlbam_id) || pA.fg_id === pB.fg_id;
    });

  const filteredPlayers = availablePlayers
    .filter((p) => !isSelected(p, false))
    .filter((p) => p.name.toLowerCase().includes(searchQuery.toLowerCase()))
    .sort((a, b) => (b.trade_value ?? -999e6) - (a.trade_value ?? -999e6));

  const filteredProspects = availableProspects
    .filter((p) => !isSelected(p, true))
    .filter((p) => p.name.toLowerCase().includes(searchQuery.toLowerCase()))
    .sort((a, b) => (b.trade_value || 0) - (a.trade_value || 0));

  const packageSum = receivingAssets.reduce(
    (sum, { asset }) => sum + (asset.trade_value ?? 0),
    0
  );

  return (
    <div className="bg-white rounded-md border border-gray-200 shadow-card flex flex-col overflow-hidden">
      {/* Panel Header */}
      <div
        className="px-4 py-3 bg-gray-50 border-b border-gray-200 flex items-center justify-between"
        style={{ borderTop: `3px solid ${receivingColors.primary}` }}
      >
        <div>
          <h3 className="font-display font-bold text-gray-900 text-sm uppercase tracking-wide">
            {team.toUpperCase()} Acquires
          </h3>
          <p className="text-[11px] text-gray-500">
            From {otherTeam.toUpperCase()} organization
          </p>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-xs font-bold text-gray-900">
            {receivingAssets.length > 0 ? formatCurrency(packageSum) : '$0.0M'}
          </div>
          <div className="text-[10px] text-gray-400">
            {receivingAssets.length} {receivingAssets.length === 1 ? 'asset' : 'assets'}
          </div>
        </div>
      </div>

      <div className="p-4 flex flex-col gap-3 flex-1">
        {/* Selected Assets */}
        <div className="space-y-1.5 min-h-[52px]">
          {receivingAssets.length === 0 ? (
            <div className="flex items-center justify-center h-[52px] rounded border border-dashed border-gray-200 bg-[#FAF9F6] px-3">
              <p className="text-gray-400 text-xs">
                Select MLB players or prospects from {otherTeam.toUpperCase()} below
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

              return (
                <div
                  key={`${isProspect ? 'p' : 'm'}-${linkId}-${asset.name}`}
                  className="flex items-center gap-2.5 px-3 py-2 rounded border border-gray-200 bg-[#FAF9F6] hover:bg-gray-50 transition-colors"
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
              MLB Roster ({filteredPlayers.length})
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
              Prospects ({filteredProspects.length})
            </button>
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
                  ? `Search ${otherTeam.toUpperCase()} MLB players...`
                  : `Search ${otherTeam.toUpperCase()} prospects...`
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
