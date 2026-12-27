import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ProjectionResponse } from '../../../services/api';
import InfoTooltip from '../../InfoTooltip';
import TeamLogo from '../../TeamLogo';

interface ProjectionsTableProps {
  data: ProjectionResponse;
  playerType: 'hitter' | 'pitcher';
  currentPage: number;
  pageSize?: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onSort: (key: string) => void;
  sortBy: string;
  sortDirection: 'asc' | 'desc';
}

interface ColDef {
  key: string;
  label: string;
  align: 'left' | 'right';
}

const HITTER_HEADERS: ColDef[] = [
  { key: 'name', label: 'Player', align: 'left' },
  { key: 'team', label: 'Team', align: 'left' },
  { key: 'position', label: 'Pos', align: 'left' },
  { key: 'age', label: 'Age', align: 'right' },
  { key: 'g_bat', label: 'G', align: 'right' },
  { key: 'war_bat', label: 'WAR', align: 'right' },
  { key: 'wrc_plus', label: 'wRC+', align: 'right' },
  { key: 'woba', label: 'wOBA', align: 'right' },
  { key: 'avg', label: 'AVG', align: 'right' },
  { key: 'obp', label: 'OBP', align: 'right' },
  { key: 'slg', label: 'SLG', align: 'right' },
  { key: 'ops', label: 'OPS', align: 'right' },
  { key: 'bb_pct_bat', label: 'BB%', align: 'right' },
  { key: 'k_pct_bat', label: 'K%', align: 'right' },
  { key: 'hr', label: 'HR', align: 'right' },
  { key: 'sb', label: 'SB', align: 'right' },
  { key: 'bat', label: 'Bat', align: 'right' },
  { key: 'def_value', label: 'Def', align: 'right' },
  { key: 'bsr', label: 'BsR', align: 'right' },
  { key: 'production_value', label: 'Prod', align: 'right' },
  { key: 'salary_cost', label: 'Sal', align: 'right' },
  { key: 'annual_surplus', label: 'Surp', align: 'right' },
  { key: 'status', label: 'Status', align: 'left' },
];

const PITCHER_HEADERS: ColDef[] = [
  { key: 'name', label: 'Player', align: 'left' },
  { key: 'team', label: 'Team', align: 'left' },
  { key: 'position', label: 'Pos', align: 'left' },
  { key: 'age', label: 'Age', align: 'right' },
  { key: 'g_pit', label: 'G', align: 'right' },
  { key: 'gs', label: 'GS', align: 'right' },
  { key: 'ip', label: 'IP', align: 'right' },
  { key: 'war_pit', label: 'WAR', align: 'right' },
  { key: 'era', label: 'ERA', align: 'right' },
  { key: 'fip', label: 'FIP', align: 'right' },
  { key: 'k_pct_pit', label: 'K%', align: 'right' },
  { key: 'bb_pct_pit', label: 'BB%', align: 'right' },
  { key: 'gb_pct', label: 'GB%', align: 'right' },
  { key: 'hr_9', label: 'HR/9', align: 'right' },
  { key: 'production_value', label: 'Prod', align: 'right' },
  { key: 'salary_cost', label: 'Sal', align: 'right' },
  { key: 'annual_surplus', label: 'Surp', align: 'right' },
  { key: 'status', label: 'Status', align: 'left' },
];

const fmtMoney = (v: number | undefined | null, signed = false) => {
  if (v === undefined || v === null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtPct = (v: number | undefined | null) => {
  if (v === undefined || v === null || isNaN(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
};

const fmtDec = (v: number | undefined | null, d = 3, stripZero = false) => {
  if (v === undefined || v === null || isNaN(v)) return '—';
  const s = v.toFixed(d);
  return stripZero ? s.replace(/^0/, '') : s;
};

const ProjectionsTable: React.FC<ProjectionsTableProps> = ({
  data,
  playerType,
  currentPage,
  pageSize = 50,
  totalPages,
  onPageChange,
  onSort,
  sortBy,
  sortDirection,
}) => {
  const [mobileView, setMobileView] = useState<'key' | 'all'>('key');
  const headers = playerType === 'hitter' ? HITTER_HEADERS : PITCHER_HEADERS;
  const mobileKeyHeaders: ColDef[] =
    playerType === 'hitter'
      ? [
          { key: 'name', label: 'Player', align: 'left' },
          { key: 'position', label: 'Pos', align: 'left' },
          { key: 'war_bat', label: 'WAR', align: 'right' },
          { key: 'wrc_plus', label: 'wRC+', align: 'right' },
          { key: 'annual_surplus', label: 'Surp', align: 'right' },
        ]
      : [
          { key: 'name', label: 'Player', align: 'left' },
          { key: 'position', label: 'Pos', align: 'left' },
          { key: 'war_pit', label: 'WAR', align: 'right' },
          { key: 'fip', label: 'FIP', align: 'right' },
          { key: 'annual_surplus', label: 'Surp', align: 'right' },
        ];
  const rankOffset = (currentPage - 1) * pageSize;

  if (data.players.length === 0) {
    return (
      <div className="bg-white rounded-sm border border-slate-200 p-12 text-center text-sm text-slate-500">
        No projections match the current filters.
      </div>
    );
  }

  const rows = data.players.map((player) => ({
    fg_id: player.fg_id,
    linkId: player.mlbam_id || player.fg_id,
    name: player.name,
    team: player.team,
    position: player.position,
    age: player.age,
    ...(playerType === 'hitter' ? player.hitting : player.pitching),
    production_value: player.value.production_value,
    salary_cost: player.value.salary_cost,
    raw_salary_cost: (player.value as any).raw_salary_cost ?? player.value.salary_cost,
    annual_surplus: player.value.annual_surplus,
    status: player.status,
  })) as Array<Record<string, any>>;

  const renderValue = (key: string, row: Record<string, any>) => {
    const val = row[key];
    if (key === 'name') {
      return (
        <Link to={`/players/${row.linkId}`} className="text-slate-900 hover:text-accent-blue font-semibold transition-colors">
          {row.name}
        </Link>
      );
    }
    if (key === 'team') {
      return row.team && row.team !== 'FA' ? (
        <Link
          to={`/teams/${String(row.team).toUpperCase()}`}
          className="inline-flex items-center gap-1.5 hover:text-accent-blue font-medium text-slate-600"
        >
          <TeamLogo team={row.team} size={15} />
          <span>{row.team}</span>
        </Link>
      ) : (
        <span className="text-slate-400">{row.team || '—'}</span>
      );
    }
    if (val === undefined || val === null) return '—';

    switch (key) {
      case 'age':
      case 'g_bat':
      case 'g_pit':
      case 'gs':
      case 'hr':
      case 'sb':
      case 'wrc_plus':
        return Math.round(Number(val));
      case 'war_bat':
      case 'war_pit':
        return <span className="font-semibold text-slate-900">{fmtDec(val, 1)}</span>;
      case 'bat':
      case 'bsr':
      case 'def_value':
      case 'ip':
        return fmtDec(val, 1);
      case 'avg':
      case 'obp':
      case 'slg':
      case 'ops':
      case 'woba':
        return fmtDec(val, 3, true);
      case 'era':
      case 'fip':
      case 'hr_9':
        return fmtDec(val, 2);
      case 'gb_pct':
      case 'fb_pct':
      case 'hr_fb':
      case 'k_pct_pit':
      case 'bb_pct_pit':
      case 'bb_pct_bat':
      case 'k_pct_bat':
        return fmtPct(val);
      case 'production_value':
        return fmtMoney(val);
      case 'salary_cost': {
        const rawSal = row.raw_salary_cost;
        const showTip = rawSal != null && Math.abs(rawSal - Number(val)) >= 100_000;
        return showTip ? (
          <span title={`Scheduled salary: ${fmtMoney(rawSal)}`}>{fmtMoney(val)}</span>
        ) : (
          fmtMoney(val)
        );
      }
      case 'annual_surplus': {
        const isPos = Number(val) >= 0;
        return (
          <span className={`font-semibold ${isPos ? 'text-gain' : 'text-loss'}`}>
            {fmtMoney(val, true)}
          </span>
        );
      }
      default:
        return String(val);
    }
  };

  return (
    <div className="bg-white border-t border-slate-200 overflow-hidden">
      {/* Mobile View: Key Stats (0px scroll) | All Stats (sticky Player col) */}
      <div className="md:hidden">
        <div className="flex items-center justify-between px-3 py-2 bg-slate-50/80 border-b border-slate-200">
          <span className="text-[11px] font-medium text-slate-500 tabular-nums">
            {data.total_count.toLocaleString()} {playerType === 'hitter' ? 'hitters' : 'pitchers'}
          </span>
          <div className="inline-flex rounded-sm border border-slate-300 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setMobileView('key')}
              className={`min-h-[34px] px-3 py-1.5 text-xs font-semibold transition-colors ${
                mobileView === 'key'
                  ? 'bg-navy-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Key Stats
            </button>
            <button
              type="button"
              onClick={() => setMobileView('all')}
              className={`min-h-[34px] px-3 py-1.5 text-xs font-semibold border-l border-slate-300 transition-colors ${
                mobileView === 'all'
                  ? 'bg-navy-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Stats
            </button>
          </div>
        </div>

        {mobileView === 'key' ? (
          <table className="w-full table-fixed border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                {mobileKeyHeaders.map((h) => {
                  const active = sortBy === h.key;
                  const widthCls =
                    h.key === 'name'
                      ? 'w-[40%] pl-3 pr-1.5'
                      : h.key === 'position'
                      ? 'w-[13%] px-1'
                      : h.key === 'annual_surplus'
                      ? 'w-[19%] pl-1 pr-3'
                      : 'w-[14%] px-1';
                  return (
                    <th
                      key={h.key}
                      onClick={() => onSort(h.key)}
                      className={`${widthCls} py-2 text-[10px] font-semibold uppercase tracking-tight cursor-pointer select-none whitespace-nowrap ${
                        h.align === 'right' ? 'text-right' : 'text-left'
                      } ${active ? 'text-slate-900 bg-slate-100/80' : 'text-slate-500'}`}
                    >
                      <span className="inline-flex items-center gap-0.5">
                        {h.align === 'right' && active && (
                          <span className="text-brand-500">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                        )}
                        {h.label}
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
              {rows.map((row, i) => {
                const rank = rankOffset + i + 1;
                const isOdd = i % 2 === 1;
                return (
                  <tr
                    key={row.fg_id || i}
                    className={`text-xs ${isOdd ? 'bg-paper/60' : 'bg-white'}`}
                  >
                    <td className="pl-3 pr-1.5 py-3 min-w-0 align-middle">
                      <Link
                        to={`/players/${row.linkId}`}
                        className="block truncate font-semibold text-slate-900 hover:text-accent-blue leading-snug"
                      >
                        <span className="text-[10px] font-mono text-slate-400 mr-1 tabular-nums">
                          {rank}
                        </span>
                        {row.name}
                      </Link>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5 leading-snug">
                        {row.team || 'FA'} &middot; Age {Math.round(row.age ?? 0)}
                      </div>
                    </td>
                    <td className="px-1 py-3 text-left text-[11px] font-medium text-slate-600 whitespace-nowrap align-middle">
                      {row.position || '—'}
                    </td>
                    <td className="px-1 py-3 text-right tabular-nums whitespace-nowrap text-slate-900 align-middle">
                      {renderValue(playerType === 'hitter' ? 'war_bat' : 'war_pit', row)}
                    </td>
                    <td className="px-1 py-3 text-right tabular-nums whitespace-nowrap text-slate-700 align-middle">
                      {renderValue(playerType === 'hitter' ? 'wrc_plus' : 'fip', row)}
                    </td>
                    <td className="pl-1 pr-3 py-3 text-right tabular-nums whitespace-nowrap align-middle">
                      {renderValue('annual_surplus', row)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="relative">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    {headers.map((h) => {
                      const active = sortBy === h.key;
                      const isSticky = h.key === 'name';
                      return (
                        <th
                          key={h.key}
                          onClick={() => onSort(h.key)}
                          className={`px-2 py-2 text-[10px] font-semibold uppercase tracking-tight cursor-pointer select-none whitespace-nowrap ${
                            h.align === 'right' ? 'text-right' : 'text-left'
                          } ${
                            isSticky
                              ? 'sticky left-0 z-10 bg-slate-50 pl-3 pr-2.5 max-w-[132px] shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]'
                              : ''
                          } ${h.key === 'status' ? 'pr-6' : ''} ${
                            active ? 'text-slate-900 bg-slate-100/80' : 'text-slate-500'
                          }`}
                        >
                          <span className="inline-flex items-center gap-0.5">
                            {h.align === 'right' && active && (
                              <span className="text-brand-500">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                            )}
                            {h.label}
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
                  {rows.map((row, i) => {
                    const isOdd = i % 2 === 1;
                    return (
                      <tr
                        key={row.fg_id || i}
                        className={`text-xs ${isOdd ? 'bg-paper/60' : 'bg-white'}`}
                      >
                        {headers.map((h) => {
                          const isSticky = h.key === 'name';
                          return (
                            <td
                              key={h.key}
                              className={`px-2 py-2 whitespace-nowrap ${
                                h.align === 'right' ? 'text-right tabular-nums' : 'text-left'
                              } ${
                                isSticky
                                  ? `sticky left-0 z-10 pl-3 pr-2.5 max-w-[132px] truncate border-r border-slate-100 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.08)] ${
                                      isOdd ? 'bg-[#f7f7f5]' : 'bg-white'
                                    }`
                                  : ''
                              } ${h.key === 'status' ? 'text-[11px] text-slate-500 pr-6' : 'text-slate-700'}`}
                            >
                              {renderValue(h.key, row)}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 right-0 bottom-0 w-6 bg-gradient-to-l from-white/95 to-transparent"
            />
          </div>
        )}
      </div>

      {/* Desktop Reference Table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="min-w-full border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="pl-3 pr-1.5 py-2.5 text-right text-[10px] font-semibold text-slate-400 uppercase tracking-wider w-10">
                #
              </th>
              {headers.map((h) => {
                const active = sortBy === h.key;
                const isSticky = h.key === 'name';
                return (
                  <th
                    key={h.key}
                    onClick={() => onSort(h.key)}
                    className={`px-1.5 py-2.5 text-[10px] font-semibold uppercase tracking-tight cursor-pointer select-none whitespace-nowrap transition-colors ${
                      h.align === 'right' ? 'text-right' : 'text-left'
                    } ${isSticky ? 'sticky left-0 z-10 bg-slate-50 shadow-[1px_0_0_rgba(0,0,0,0.06)]' : ''} ${
                      h.key === 'status' ? 'pr-4' : ''
                    } ${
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
            {rows.map((row, i) => {
              const rank = rankOffset + i + 1;
              const isOdd = i % 2 === 1;
              return (
                <tr
                  key={row.fg_id || i}
                  className={`group hover:bg-slate-100/70 transition-colors text-xs ${
                    isOdd ? 'bg-paper/60' : 'bg-white'
                  }`}
                >
                  <td className="pl-3 pr-1.5 py-1.5 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                    {rank}
                  </td>
                  {headers.map((h) => {
                    const isSticky = h.key === 'name';
                    return (
                      <td
                        key={h.key}
                        className={`px-1.5 py-1.5 whitespace-nowrap ${
                          h.align === 'right' ? 'text-right tabular-nums' : 'text-left'
                        } ${
                          isSticky
                            ? `sticky left-0 z-10 border-r border-slate-100 group-hover:bg-slate-100/70 ${
                                isOdd ? 'bg-paper/60' : 'bg-white'
                              }`
                            : ''
                        } ${h.key === 'status' ? 'text-[11px] text-slate-500 pr-4' : 'text-slate-700'}`}
                      >
                        {renderValue(h.key, row)}
                      </td>
                    );
                  })}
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

export default ProjectionsTable;
