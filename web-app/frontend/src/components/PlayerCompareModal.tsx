import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  filterPlayers,
  getPlayerDetails,
  type PlayerStats,
} from '../services/api';
import { CURRENT_YEAR } from '../config';

interface PlayerCompareModalProps {
  basePlayer: PlayerStats;
  onClose: () => void;
}

const fmtM = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const getCurRow = (p: PlayerStats) =>
  p.projections.find((r) => r.year === CURRENT_YEAR) ?? p.projections[0];

const getYearWar = (p: PlayerStats, year: number): number | null => {
  const row = p.projections.find((r) => r.year === year);
  if (!row) return null;
  const b = row.hitting?.war_bat ?? 0;
  const pit = row.pitching?.war_pit ?? 0;
  if (row.hitting?.war_bat == null && row.pitching?.war_pit == null) return null;
  return b + pit;
};

const PlayerCompareModal: React.FC<PlayerCompareModalProps> = ({ basePlayer, onClose }) => {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Array<{ id: number; mlbam_id: number | null; name: string; team: string; position: string }>>([]);
  const [otherPlayer, setOtherPlayer] = useState<PlayerStats | null>(null);
  const [loadingOther, setLoadingOther] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSearch = (val: string) => {
    setQuery(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (val.trim().length < 2) {
      setMatches([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await filterPlayers({ year: CURRENT_YEAR, search: val.trim() });
        setMatches(
          (res?.players ?? [])
            .filter((p) => !p.is_historical && !p.is_prospect)
            .slice(0, 8)
            .map((p) => ({
              id: p.fg_id ?? p.id,
              mlbam_id: p.mlbam_id,
              name: p.name,
              team: p.team,
              position: p.position,
            }))
        );
      } catch {
        // ignore transient errors
      }
    }, 200);
  };

  const handleSelectOther = async (targetId: number) => {
    setMatches([]);
    setQuery('');
    setLoadingOther(true);
    try {
      const stats = await getPlayerDetails(targetId);
      setOtherPlayer(stats);
    } catch {
      setOtherPlayer(null);
    } finally {
      setLoadingOther(false);
    }
  };

  const baseCur = getCurRow(basePlayer);
  const otherCur = otherPlayer ? getCurRow(otherPlayer) : null;
  const projYears = Array.from({ length: 6 }, (_, i) => CURRENT_YEAR + 1 + i);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-sm border border-slate-200 shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold font-display uppercase tracking-wide text-slate-900">
            Compare Player Valuation &amp; Projections
          </h2>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-800 text-lg leading-none px-1"
            aria-label="Close comparison"
          >
            &times;
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* Search input for comparison player */}
          <div className="relative">
            <input
              type="text"
              value={query}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder={`Search a player to compare against ${basePlayer.name}...`}
              autoFocus
              className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600"
            />
            {matches.length > 0 && (
              <div className="absolute left-0 right-0 z-20 mt-1 bg-white border border-slate-200 rounded-sm shadow-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {matches.map((m) => (
                  <button
                    key={`${m.id}-${m.name}`}
                    onClick={() => handleSelectOther(m.mlbam_id || m.id)}
                    className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center justify-between text-xs"
                  >
                    <span className="font-semibold text-slate-900">{m.name}</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {m.team} &middot; {m.position}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {loadingOther && (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
              <div className="w-4 h-4 rounded-full border-2 border-slate-200 border-t-navy-700 animate-spin" />
              Loading player profile…
            </div>
          )}

          {!loadingOther && !otherPlayer && (
            <div className="py-8 text-center text-xs text-slate-400">
              Type a player&apos;s name above to compare surplus value, contract cost, and projected WAR side by side.
            </div>
          )}

          {!loadingOther && otherPlayer && (
            <div className="space-y-4">
              {/* Side-by-side summary table */}
              <div className="border border-slate-200 rounded-sm overflow-hidden">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3.5 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 w-36">
                        Metric
                      </th>
                      <th className="text-right px-3.5 py-2.5 font-bold text-slate-900">
                        <div>{basePlayer.name}</div>
                        <div className="text-[10px] font-normal text-slate-500">
                          {basePlayer.team} &middot; {basePlayer.position}
                          {baseCur?.age ? ` · Age ${Math.round(baseCur.age)}` : ''}
                        </div>
                      </th>
                      <th className="text-right px-3.5 py-2.5 font-bold text-slate-900">
                        <Link
                          to={`/players/${otherPlayer.mlbam_id || otherPlayer.fg_id}`}
                          onClick={onClose}
                          className="text-accent-blue hover:underline"
                        >
                          {otherPlayer.name}
                        </Link>
                        <div className="text-[10px] font-normal text-slate-500">
                          {otherPlayer.team} &middot; {otherPlayer.position}
                          {otherCur?.age ? ` · Age ${Math.round(otherCur.age)}` : ''}
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    <tr>
                      <td className="px-3.5 py-2 font-medium text-slate-600">Trade Surplus</td>
                      <td className="px-3.5 py-2 text-right font-bold text-gain">
                        {fmtM(baseCur?.value?.trade_value, true)}
                      </td>
                      <td className="px-3.5 py-2 text-right font-bold text-gain">
                        {fmtM(otherCur?.value?.trade_value, true)}
                      </td>
                    </tr>
                    <tr className="bg-paper/60">
                      <td className="px-3.5 py-2 font-medium text-slate-600">P10 &ndash; P90 Range</td>
                      <td className="px-3.5 py-2 text-right text-slate-500 text-[11px]">
                        {fmtM(baseCur?.value?.trade_value_p10)} to {fmtM(baseCur?.value?.trade_value_p90)}
                      </td>
                      <td className="px-3.5 py-2 text-right text-slate-500 text-[11px]">
                        {fmtM(otherCur?.value?.trade_value_p10)} to {fmtM(otherCur?.value?.trade_value_p90)}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3.5 py-2 font-medium text-slate-600">Control Window</td>
                      <td className="px-3.5 py-2 text-right text-slate-800">
                        {baseCur?.value?.years_control ?? 0} yrs (thru {baseCur?.value?.control_through ?? '—'})
                      </td>
                      <td className="px-3.5 py-2 text-right text-slate-800">
                        {otherCur?.value?.years_control ?? 0} yrs (thru {otherCur?.value?.control_through ?? '—'})
                      </td>
                    </tr>
                    <tr className="bg-paper/60">
                      <td className="px-3.5 py-2 font-medium text-slate-600">Control WAR</td>
                      <td className="px-3.5 py-2 text-right font-semibold text-slate-900">
                        {baseCur?.value?.control_war?.toFixed(1) ?? '—'}
                      </td>
                      <td className="px-3.5 py-2 text-right font-semibold text-slate-900">
                        {otherCur?.value?.control_war?.toFixed(1) ?? '—'}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3.5 py-2 font-medium text-slate-600">Projected Production</td>
                      <td className="px-3.5 py-2 text-right text-slate-800">
                        {fmtM(baseCur?.value?.control_production_value)}
                      </td>
                      <td className="px-3.5 py-2 text-right text-slate-800">
                        {fmtM(otherCur?.value?.control_production_value)}
                      </td>
                    </tr>
                    <tr className="bg-paper/60">
                      <td className="px-3.5 py-2 font-medium text-slate-600">Contract Cost</td>
                      <td className="px-3.5 py-2 text-right text-slate-700">
                        {fmtM(baseCur?.value?.control_salary_cost)}
                      </td>
                      <td className="px-3.5 py-2 text-right text-slate-700">
                        {fmtM(otherCur?.value?.control_salary_cost)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Projected WAR Horizon */}
              <div className="border border-slate-200 rounded-sm overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                  Projected WAR ({projYears[0]}&ndash;{projYears[projYears.length - 1]})
                </div>
                <table className="w-full text-xs border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-100 text-[10px] text-slate-400">
                      <th className="text-left px-3.5 py-1.5 font-semibold">Player</th>
                      {projYears.map((y) => (
                        <th key={y} className="text-right px-2 py-1.5 font-semibold">
                          {y}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="px-3.5 py-2 font-semibold text-slate-900 truncate max-w-[140px]">
                        {basePlayer.name}
                      </td>
                      {projYears.map((y) => {
                        const w = getYearWar(basePlayer, y);
                        return (
                          <td key={y} className="text-right px-2 py-2 text-slate-800">
                            {w != null ? w.toFixed(1) : '—'}
                          </td>
                        );
                      })}
                    </tr>
                    <tr className="bg-paper/60">
                      <td className="px-3.5 py-2 font-semibold text-slate-900 truncate max-w-[140px]">
                        {otherPlayer.name}
                      </td>
                      {projYears.map((y) => {
                        const w = getYearWar(otherPlayer, y);
                        return (
                          <td key={y} className="text-right px-2 py-2 text-slate-800">
                            {w != null ? w.toFixed(1) : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default PlayerCompareModal;
