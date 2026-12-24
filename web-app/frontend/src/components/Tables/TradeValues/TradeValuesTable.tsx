import React from 'react';
import { Link } from 'react-router-dom';
import { TradeValueRankingsResponse } from '../../../services/api';
import InfoTooltip from '../../InfoTooltip';
import TeamLogo from '../../TeamLogo';

interface TradeValuesTableProps {
  data: TradeValueRankingsResponse;
  level?: 'all' | 'mlb' | 'prospects';
  currentPage: number;
  pageSize?: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onSort: (key: string) => void;
  sortBy: string;
  sortDirection: 'asc' | 'desc';
}

const fmtMillions = (value: number | undefined | null, signed = false) => {
  if (value === undefined || value === null || isNaN(value)) return '—';
  const m = value / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const HEADERS: Array<{ key: string; label: string; align: 'left' | 'right'; sortable: boolean }> = [
  { key: 'name', label: 'Player', align: 'left', sortable: true },
  { key: 'team', label: 'Team', align: 'left', sortable: true },
  { key: 'position', label: 'Pos', align: 'left', sortable: true },
  { key: 'age', label: 'Age', align: 'right', sortable: true },
  { key: 'years_control', label: 'Ctrl', align: 'right', sortable: true },
  { key: 'control_through', label: 'FA After', align: 'right', sortable: true },
  { key: 'control_war', label: 'Ctrl WAR', align: 'right', sortable: true },
  { key: 'control_production_value', label: 'Production', align: 'right', sortable: true },
  { key: 'control_salary_cost', label: 'Contract', align: 'right', sortable: true },
  { key: 'trade_value', label: 'Trade Value', align: 'right', sortable: true },
  { key: 'trade_value_p10', label: 'P10 Floor', align: 'right', sortable: true },
  { key: 'trade_value_p90', label: 'P90 Ceiling', align: 'right', sortable: true },
];

const TradeValuesTable: React.FC<TradeValuesTableProps> = ({
  data,
  level = 'all',
  currentPage,
  pageSize = 50,
  totalPages,
  onPageChange,
  onSort,
  sortBy,
  sortDirection,
}) => {
  const rankOffset = (currentPage - 1) * pageSize;
  const isProspectsTab = level === 'prospects';

  if (data.players.length === 0) {
    return (
      <div className="bg-white rounded-sm border border-slate-200 p-12 text-center text-sm text-slate-500">
        No players match the current filters.
      </div>
    );
  }

  return (
    <div className="bg-white overflow-hidden">
      {/* Mobile Card List */}
      <div className="md:hidden divide-y divide-slate-100">
        {data.players.map((p, i) => {
          const rank = rankOffset + i + 1;
          const playerLink = `/players/${p.mlbam_id || p.fg_id}`;
          const isPos = p.trade_value >= 0;
          const isProspect = Boolean(p.is_prospect || p.asset_type === 'prospect');
          const fvLabel = p.fv
            ? `FV ${p.fv}${p.top_100 ? ` · #${p.top_100}` : ''}`
            : p.top_100
            ? `#${p.top_100}`
            : 'Prospect';
          return (
            <Link
              key={p.mlbam_id ?? p.fg_id ?? i}
              to={playerLink}
              className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors"
            >
              <div className="flex items-baseline gap-2.5 min-w-0">
                <span className="text-xs font-mono text-slate-400 w-6 text-right shrink-0 tabular-nums">
                  {rank}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-sm font-semibold text-accent-blue truncate">{p.name}</span>
                    {isProspect && (
                      <span className="px-1.5 py-px text-[9.5px] font-mono font-semibold uppercase tracking-wider rounded-sm bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                        MiLB
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {p.team} &middot; {p.position}
                    {p.age != null ? ` · Age ${Math.floor(p.age)}` : ''} &middot;{' '}
                    {isProspect ? fvLabel : p.years_control != null ? `${p.years_control}y ctrl` : '—'}
                  </div>
                </div>
              </div>
              <div className="text-right shrink-0 tabular-nums">
                <div className={`text-sm font-bold ${isPos ? 'text-gain' : 'text-loss'}`}>
                  {fmtMillions(p.trade_value, true)}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {isProspect
                    ? p.eta
                      ? `ETA ${p.eta}`
                      : '—'
                    : p.control_war != null
                    ? `${p.control_war.toFixed(1)} WAR`
                    : '—'}
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      {/* Desktop Reference Table */}
      <div className="hidden md:block overflow-x-auto border-t border-slate-200">
        <table className="min-w-full border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="pl-2 pr-1 py-2 text-right text-[10px] font-semibold text-slate-400 uppercase tracking-wider w-8">
                #
              </th>
              {HEADERS.map((h) => {
                const active = sortBy === h.key;
                const isSticky = h.key === 'name';
                const headerLabel =
                  isProspectsTab && h.key === 'years_control'
                    ? 'FV'
                    : isProspectsTab && h.key === 'control_through'
                    ? 'ETA'
                    : h.label;
                return (
                  <th
                    key={h.key}
                    onClick={() => h.sortable && onSort(h.key)}
                    className={`px-1.5 lg:px-2 py-2 text-[10px] font-semibold uppercase tracking-wider select-none whitespace-nowrap transition-colors ${
                      h.align === 'right' ? 'text-right' : 'text-left'
                    } ${isSticky ? 'sticky left-0 z-10 bg-slate-50 shadow-[1px_0_0_rgba(15,23,42,0.06)]' : ''} ${
                      h.sortable ? 'cursor-pointer hover:text-slate-900 hover:bg-slate-100/70' : ''
                    } ${active ? 'text-slate-900 bg-slate-100/80' : 'text-slate-500'}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {h.align === 'right' && active && (
                        <span className="text-brand-500">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                      )}
                      <InfoTooltip term={h.key}>{headerLabel}</InfoTooltip>
                      {h.align === 'left' && active && (
                        <span className="text-brand-500">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                      )}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.players.map((p, i) => {
              const rank = rankOffset + i + 1;
              const isNeg = p.trade_value < 0;
              const isEven = i % 2 === 1;
              const isProspect = Boolean(p.is_prospect || p.asset_type === 'prospect');
              const fvLabel = p.fv
                ? `FV ${p.fv}${p.top_100 ? ` · #${p.top_100}` : ''}`
                : p.top_100
                ? `#${p.top_100}`
                : '—';
              const barPct = Math.min(100, Math.max(2, (Math.abs(p.trade_value) / 280_000_000) * 100));
              return (
                <tr
                  key={p.mlbam_id ?? p.fg_id ?? i}
                  className={`group hover:bg-slate-50 transition-colors text-xs ${
                    isEven ? 'bg-slate-50/40' : 'bg-white'
                  }`}
                >
                  <td className="pl-2 pr-1 py-1.5 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                    {rank}
                  </td>
                  <td
                    className={`px-1.5 lg:px-2 py-1.5 whitespace-nowrap font-medium sticky left-0 z-[1] shadow-[1px_0_0_rgba(15,23,42,0.06)] transition-colors ${
                      isEven ? 'bg-[#FBFDFE]' : 'bg-white'
                    } group-hover:bg-slate-50`}
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <Link
                        to={`/players/${p.mlbam_id || p.fg_id}`}
                        className="text-slate-900 hover:text-accent-blue font-semibold transition-colors"
                      >
                        {p.name}
                      </Link>
                      {isProspect && (
                        <span className="px-1.5 py-px text-[9.5px] font-mono font-semibold uppercase tracking-wider rounded-sm bg-slate-100 text-slate-600 border border-slate-200">
                          MiLB
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-xs font-medium text-slate-600">
                    {p.team && p.team !== 'FA' ? (
                      <Link
                        to={`/teams/${p.team.toUpperCase()}`}
                        className="inline-flex items-center gap-1.5 hover:text-accent-blue"
                      >
                        <TeamLogo team={p.team} size={15} />
                        <span>{p.team}</span>
                      </Link>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-slate-400">
                        <TeamLogo team="FA" size={15} />
                        <span>FA</span>
                      </span>
                    )}
                  </td>
                  <td className="px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-slate-600">{p.position}</td>
                  <td className="px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-right tabular-nums text-slate-600">
                    {p.age != null ? Math.floor(p.age) : '—'}
                  </td>
                  <td className="px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-right tabular-nums text-slate-700">
                    {isProspect ? (
                      <span className="font-mono text-[11px] font-medium text-slate-700">{fvLabel}</span>
                    ) : p.years_control != null ? (
                      `${p.years_control}y`
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-right tabular-nums text-slate-500">
                    {isProspect ? (p.eta ? `ETA ${p.eta}` : '—') : p.control_through || '—'}
                  </td>
                  <td className="px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-right tabular-nums font-medium text-slate-900">
                    {isProspect ? (
                      <span className="text-slate-400">—</span>
                    ) : p.control_war != null ? (
                      p.control_war.toFixed(1)
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-right tabular-nums text-slate-700">
                    {isProspect ? <span className="text-slate-400">—</span> : fmtMillions(p.control_production_value)}
                  </td>
                  <td className="px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-right tabular-nums text-slate-600">
                    {isProspect ? <span className="text-slate-400">—</span> : fmtMillions(p.control_salary_cost)}
                  </td>
                  <td
                    className={`px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-right tabular-nums font-semibold ${
                      isNeg ? 'text-loss' : 'text-slate-900'
                    }`}
                  >
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <div className="w-10 h-1.5 bg-slate-100 rounded-[1px] overflow-hidden hidden xl:block">
                        <div
                          className={`h-full rounded-[1px] ${isNeg ? 'bg-loss/80' : 'bg-gain/80'}`}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                      <span className="w-14 text-right">{fmtMillions(p.trade_value, true)}</span>
                    </div>
                  </td>
                  <td
                    className={`px-1.5 lg:px-2 py-1.5 whitespace-nowrap text-right tabular-nums text-[11px] ${
                      p.trade_value_p10 != null && p.trade_value_p10 < 0
                        ? 'text-loss/80'
                        : 'text-slate-600'
                    }`}
                  >
                    {fmtMillions(p.trade_value_p10, true)}
                  </td>
                  <td
                    className={`px-1.5 lg:px-2 pr-2.5 py-1.5 whitespace-nowrap text-right tabular-nums text-[11px] ${
                      p.trade_value_p90 != null && p.trade_value_p90 < 0
                        ? 'text-loss/80'
                        : 'text-slate-600'
                    }`}
                  >
                    {fmtMillions(p.trade_value_p90, true)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-50/70 border-t border-slate-200 text-xs">
          <span className="text-slate-500 tabular-nums">
            Showing <strong className="font-semibold text-slate-800">{rankOffset + 1}</strong>&ndash;
            <strong className="font-semibold text-slate-800">
              {Math.min(rankOffset + pageSize, data.total_count)}
            </strong>{' '}
            of <strong className="font-semibold text-slate-800">{data.total_count.toLocaleString()}</strong>
          </span>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => onPageChange(currentPage - 1)}
              disabled={currentPage <= 1}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-not-allowed font-medium transition-colors"
            >
              &larr; Prev
            </button>
            <span className="px-2 text-slate-500 tabular-nums">
              Page {currentPage} of {totalPages}
            </span>
            <button
              onClick={() => onPageChange(currentPage + 1)}
              disabled={currentPage >= totalPages}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-not-allowed font-medium transition-colors"
            >
              Next &rarr;
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default TradeValuesTable;
