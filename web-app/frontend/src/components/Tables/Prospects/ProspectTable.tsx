import React from 'react';
import { ProspectResponse } from '../../../services/api';
import { Link } from 'react-router-dom';
import InfoTooltip from '../../InfoTooltip';
import TeamLogo from '../../TeamLogo';

type ViewMode = 'grades' | 'stats' | 'all_stats';

interface ProspectsTableProps {
  data: ProspectResponse;
  playerType: 'all' | 'hitter' | 'pitcher';
  year: number;
  currentPage: number;
  pageSize?: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onSort: (key: string) => void;
  sortBy: string;
  sortDirection: 'asc' | 'desc';
  viewMode: ViewMode;
}

interface ColDef {
  key: string;
  label: string;
  align: 'left' | 'right';
}

const CORE_HEADERS: ColDef[] = [
  { key: 'name', label: 'Prospect', align: 'left' },
  { key: 'org', label: 'Org', align: 'left' },
  { key: 'position', label: 'Pos', align: 'left' },
  { key: 'level', label: 'Lvl', align: 'left' },
  { key: 'age', label: 'Age', align: 'right' },
  { key: 'fv', label: 'FV', align: 'right' },
  { key: 'org_rank', label: 'Org#', align: 'right' },
  { key: 'trade_value', label: 'BV Value', align: 'right' },
  { key: 'trade_value_p90', label: 'P10–P90', align: 'right' },
];

const HITTER_GRADES: ColDef[] = [
  { key: 'hit', label: 'Hit', align: 'right' },
  { key: 'game', label: 'Game', align: 'right' },
  { key: 'raw', label: 'Raw', align: 'right' },
  { key: 'speed', label: 'Spd', align: 'right' },
];

const PITCHER_GRADES: ColDef[] = [
  { key: 'fastball', label: 'FB', align: 'right' },
  { key: 'slider', label: 'SL', align: 'right' },
  { key: 'curve', label: 'CB', align: 'right' },
  { key: 'change', label: 'CH', align: 'right' },
  { key: 'command', label: 'CMD', align: 'right' },
];

const HITTER_STATS: ColDef[] = [
  { key: 'pa', label: 'PA', align: 'right' },
  { key: 'wrc_plus', label: 'wRC+', align: 'right' },
  { key: 'avg', label: 'AVG', align: 'right' },
  { key: 'obp', label: 'OBP', align: 'right' },
  { key: 'slg', label: 'SLG', align: 'right' },
  { key: 'iso', label: 'ISO', align: 'right' },
  { key: 'bb_pct', label: 'BB%', align: 'right' },
  { key: 'k_pct', label: 'K%', align: 'right' },
  { key: 'woba', label: 'wOBA', align: 'right' },
];

const PITCHER_STATS: ColDef[] = [
  { key: 'ip', label: 'IP', align: 'right' },
  { key: 'era', label: 'ERA', align: 'right' },
  { key: 'fip', label: 'FIP', align: 'right' },
  { key: 'xfip', label: 'xFIP', align: 'right' },
  { key: 'k_pct', label: 'K%', align: 'right' },
  { key: 'bb_pct', label: 'BB%', align: 'right' },
  { key: 'k_9', label: 'K/9', align: 'right' },
  { key: 'bb_9', label: 'BB/9', align: 'right' },
  { key: 'whip', label: 'WHIP', align: 'right' },
];

const fmtMoney = (value: number | undefined | null) => {
  if (value === undefined || value === null || isNaN(value)) return '—';
  return `$${(value / 1_000_000).toFixed(1)}M`;
};

const formatStat = (key: string, value: number | string | undefined | null): string => {
  if (value === undefined || value === null) return '—';
  const v = typeof value === 'string' ? parseFloat(value) : value;
  if (isNaN(v)) return String(value);
  if (key === 'pa' || key === 'g' || key === 'wrc_plus') return v.toFixed(0);
  if (key === 'ip') return v.toFixed(1);
  if (['avg', 'obp', 'slg', 'iso', 'babip', 'woba'].includes(key)) return v.toFixed(3).replace(/^0/, '');
  if (key === 'bb_pct' || key === 'k_pct') return `${v.toFixed(1)}%`;
  return v.toFixed(2);
};

const ProspectsTable: React.FC<ProspectsTableProps> = ({
  data,
  playerType,
  currentPage,
  pageSize = 50,
  totalPages,
  onPageChange,
  onSort,
  sortBy,
  sortDirection,
  viewMode,
}) => {
  const gradeHeaders = playerType === 'hitter' ? HITTER_GRADES : playerType === 'pitcher' ? PITCHER_GRADES : [];
  const statHeaders = playerType === 'hitter' ? HITTER_STATS : playerType === 'pitcher' ? PITCHER_STATS : [];
  const headers =
    playerType === 'all'
      ? CORE_HEADERS
      : viewMode === 'grades'
      ? [...CORE_HEADERS, ...gradeHeaders]
      : viewMode === 'stats'
      ? [...CORE_HEADERS, ...gradeHeaders, ...statHeaders]
      : [...CORE_HEADERS, ...statHeaders];

  const rankOffset = (currentPage - 1) * pageSize;

  if (data.players.length === 0) {
    return (
      <div className="bg-white rounded-sm border border-slate-200 p-12 text-center text-sm text-slate-500">
        No prospects match the current filters.
      </div>
    );
  }

  const getPlayerHref = (p: (typeof data.players)[0]) => {
    if (p.mlbam_id) return `/players/${p.mlbam_id}`;
    if (p.has_mlb && p.fg_id && /^\d+$/.test(p.fg_id)) return `/players/${p.fg_id}`;
    if (p.id) return `/prospects/${p.id}`;
    return null;
  };

  const renderCell = (p: (typeof data.players)[0], key: string) => {
    switch (key) {
      case 'name': {
        const href = getPlayerHref(p);
        const isLiveMlb =
          (p as unknown as { value_source?: string }).value_source === 'mlb' ||
          String((p as unknown as { level?: string }).level || '').toUpperCase() === 'MLB';
        return (
          <span className="inline-flex items-center gap-1.5">
            {href ? (
              <Link to={href} className="text-ink hover:text-navy-700 hover:underline font-semibold transition-colors">
                {p.name}
              </Link>
            ) : (
              <span className="text-ink font-medium">{p.name}</span>
            )}
            {isLiveMlb && (
              <span
                title="Showing current MLB valuation"
                className="text-[9px] font-mono font-semibold uppercase tracking-wider px-1 py-px border border-slate-300 text-slate-600"
              >
                MLB
              </span>
            )}
          </span>
        );
      }
      case 'org':
        return p.org ? (
          <Link
            to={`/teams/${p.org.toUpperCase()}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-accent-blue"
          >
            <TeamLogo team={p.org} size={15} />
            <span>{p.org}</span>
          </Link>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        );
      case 'position':
        return <span className="text-slate-600">{p.position}</span>;
      case 'level':
        return <span className="text-[11px] font-mono text-slate-500">{p.level || '—'}</span>;
      case 'age':
        return p.age ? Math.floor(p.age) : '—';
      case 'fv':
        return <span className="font-semibold text-slate-900">{p.fv || '—'}</span>;
      case 'top_100':
        return p.top_100 ? `#${p.top_100}` : '—';
      case 'org_rank':
        return p.org_rank ? `#${p.org_rank}` : '—';
      case 'trade_value':
        return (
          <span className="font-semibold text-slate-900">
            {fmtMoney(p.trade_value)}
          </span>
        );
      case 'trade_value_p90':
        if (p.trade_value_p10 == null || p.trade_value_p90 == null) return '—';
        return (
          <span className="text-slate-400 text-[11px]">
            {fmtMoney(p.trade_value_p10)}&ndash;{fmtMoney(p.trade_value_p90)}
          </span>
        );
      case 'hit':
      case 'game':
      case 'raw':
      case 'speed':
      case 'fastball':
      case 'slider':
      case 'curve':
      case 'change':
      case 'command':
        return ((p as unknown as Record<string, unknown>)[key] as string) || '—';
      default: {
        const stats = p.latest_stats as unknown as Record<string, unknown> | undefined;
        const val = stats ? (stats[key === 'spd_stat' ? 'spd' : key] as number | string | null) : null;
        return formatStat(key, val);
      }
    }
  };

  return (
    <div className="bg-white border-t border-slate-200 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th
                onClick={() => onSort('top_100')}
                title="MLB Pipeline Top 100 overall rank"
                className={`pl-3 pr-1.5 py-2.5 text-right text-[10px] font-semibold uppercase tracking-wider w-10 cursor-pointer select-none whitespace-nowrap transition-colors ${
                  sortBy === 'top_100'
                    ? 'text-slate-900 bg-slate-100/80'
                    : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100/60'
                }`}
              >
                <span className="inline-flex items-center gap-0.5">
                  {sortBy === 'top_100' && (
                    <span className="text-brand-500">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                  )}
                  <span>#</span>
                </span>
              </th>
              {headers.map((h) => {
                const active = sortBy === h.key;
                const isSticky = h.key === 'name';
                return (
                  <th
                    key={h.key}
                    onClick={() => onSort(h.key)}
                    className={`px-2 py-2.5 text-[10px] font-semibold uppercase tracking-wider cursor-pointer select-none whitespace-nowrap transition-colors ${
                      h.align === 'right' ? 'text-right' : 'text-left'
                    } ${isSticky ? 'sticky left-0 z-10 bg-slate-50 shadow-[1px_0_0_rgba(0,0,0,0.06)]' : ''} ${
                      active ? 'text-slate-900 bg-slate-100/80' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100/60'
                    }`}
                  >
                    <span className="inline-flex items-center gap-0.5">
                      {h.align === 'right' && active && (
                        <span className="text-brand-500">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                      )}
                      <InfoTooltip term={h.key}>{h.label}</InfoTooltip>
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
              const isOdd = i % 2 === 1;
              return (
                <tr
                  key={p.id ?? i}
                  className={`group hover:bg-slate-100/70 transition-colors text-xs ${
                    isOdd ? 'bg-paper/60' : 'bg-white'
                  }`}
                >
                  <td className="pl-3 pr-1.5 py-1.5 text-right font-mono text-[11px] tabular-nums">
                    {p.top_100 ? (
                      <span className="font-semibold text-slate-700">{p.top_100}</span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                  {headers.map((h) => {
                    const isSticky = h.key === 'name';
                    return (
                      <td
                        key={h.key}
                        className={`px-2 py-1.5 whitespace-nowrap ${
                          h.align === 'right' ? 'text-right tabular-nums text-slate-700' : 'text-left'
                        } ${
                          isSticky
                            ? `sticky left-0 z-10 border-r border-slate-100 group-hover:bg-slate-100/70 ${
                                isOdd ? 'bg-paper/60' : 'bg-white'
                              }`
                            : ''
                        }`}
                      >
                        {renderCell(p, h.key)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-50/70 border-t border-slate-200 text-xs">
          <span className="text-slate-500 tabular-nums">
            Showing <strong className="font-semibold text-slate-800">{rankOffset + 1}</strong>&ndash;
            <strong className="font-semibold text-slate-800">
              {Math.min(rankOffset + pageSize, data.count)}
            </strong>{' '}
            of <strong className="font-semibold text-slate-800">{data.count.toLocaleString()}</strong>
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

export default ProspectsTable;
