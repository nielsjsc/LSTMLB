import React, { useMemo } from 'react';
import { TradeValueRankings, TradeValueRankingsResponse } from '../../../services/api';
import ReferenceTable, { GlossaryItem, ReferenceColumn } from '../../ReferenceTable';

interface TradeValuesTableProps {
  data: TradeValueRankingsResponse;
  currentPage: number;
  pageSize?: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onSort: (key: string) => void;
  sortBy: string;
  sortDirection: 'asc' | 'desc';
  loading?: boolean;
}

const fmtMillions = (v: number | null | undefined, signed = false) => {
  if (v === null || v === undefined || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtWar = (v: number | null | undefined) => {
  if (v === null || v === undefined || isNaN(v)) return '—';
  return v.toFixed(1);
};

const fmtCtrl = (p: TradeValueRankings) => {
  if (p.is_prospect) return p.eta ? `ETA ${String(p.eta).slice(-2)}` : 'MiLB';
  if (p.years_control === null || p.years_control === undefined) return '—';
  if (p.years_control === 0) return 'FA';
  return `${p.years_control}y`;
};

const fmtRate = (p: TradeValueRankings) => {
  if (p.is_prospect) return p.fv ? `FV ${p.fv}` : '—';
  const isPit =
    p.player_role === 'SP' ||
    p.player_role === 'RP' ||
    ((p.position || '').toUpperCase().includes('P') && p.wrc_plus == null);
  if (isPit && p.fip != null) return `${p.fip.toFixed(2)} FIP`;
  if (p.wrc_plus != null) return `${Math.round(p.wrc_plus)} wRC+`;
  if (p.fip != null) return `${p.fip.toFixed(2)} FIP`;
  return '—';
};

const fmtStatus = (p: TradeValueRankings) => {
  if (p.is_prospect) return p.fv ? `FV ${p.fv}` : 'MiLB';
  return p.status || '—';
};

const TRADE_VALUE_GLOSSARY: GlossaryItem[] = [
  { term: 'TV', definition: 'Expected net surplus value (Prod $ − Sal $, PV & risk adjusted).' },
  { term: "'27 WAR", definition: 'Projected 2027 rest-of-season total WAR.' },
  { term: 'Ctrl', definition: 'Remaining seasons of club control (or prospect ETA).' },
  { term: 'Ctrl WAR', definition: 'Cumulative projected WAR across all remaining control years.' },
  { term: 'WAR/yr', definition: 'Average projected WAR per remaining control year.' },
  { term: "'27 Rate", definition: 'Projected 2027 wRC+ (hitters) or FIP (pitchers).' },
  { term: 'Prod $', definition: 'Projected on-field production value over control years.' },
  { term: 'Sal $', definition: 'Projected contract / arbitration salary cost over control years.' },
  { term: 'P10 / P90', definition: '10th and 90th percentile Monte Carlo trade value outcomes.' },
];

const TradeValuesTable: React.FC<TradeValuesTableProps> = ({
  data,
  currentPage,
  pageSize = 50,
  totalPages,
  onPageChange,
  onSort,
  sortBy,
  sortDirection,
  loading = false,
}) => {
  const columns: ReferenceColumn<TradeValueRankings>[] = useMemo(
    () => [
      {
        key: 'team',
        label: 'Tm',
        sortKey: 'team',
        align: 'center',
        desktopOnly: true,
        render: (p) => (
          <span className="font-mono font-semibold text-slate-700">
            {(p.team || 'FA').toUpperCase()}
          </span>
        ),
      },
      {
        key: 'position',
        label: 'Pos',
        sortKey: 'position',
        align: 'center',
        desktopOnly: true,
        render: (p) => <span className="text-slate-600">{p.position || '—'}</span>,
      },
      {
        key: 'age',
        label: 'Age',
        sortKey: 'age',
        desktopOnly: true,
        render: (p) => (
          <span className="tabular-nums text-slate-600">
            {p.age != null ? Math.round(p.age) : '—'}
          </span>
        ),
      },
      {
        key: 'trade_value',
        label: 'TV',
        sortKey: 'trade_value',
        headerTitle: 'Expected Trade Value (Net Surplus)',
        render: (p) => {
          const tv = p.trade_value;
          const color =
            tv > 40_000 ? 'text-gain' : tv < -40_000 ? 'text-loss' : 'text-slate-600';
          return <span className={`tabular-nums font-bold ${color}`}>{fmtMillions(tv, true)}</span>;
        },
      },
      {
        key: 'projected_war_y1',
        label: "'27 WAR",
        sortKey: 'projected_war_y1',
        headerTitle: 'Projected 2027 WAR',
        render: (p) => (
          <span className="tabular-nums text-slate-900 font-medium">{fmtWar(p.projected_war_y1)}</span>
        ),
      },
      {
        key: 'years_control',
        label: 'Ctrl',
        sortKey: 'years_control',
        headerTitle: 'Remaining Years of Control',
        render: (p) => <span className="tabular-nums text-slate-600">{fmtCtrl(p)}</span>,
      },
      {
        key: 'control_war',
        label: 'Ctrl WAR',
        sortKey: 'control_war',
        headerTitle: 'Total Projected WAR Over Control',
        render: (p) => <span className="tabular-nums text-slate-700">{fmtWar(p.control_war)}</span>,
      },
      {
        key: 'avg_war',
        label: 'WAR/yr',
        sortKey: 'avg_war',
        headerTitle: 'Average Projected WAR per Control Year',
        render: (p) => <span className="tabular-nums text-slate-600">{fmtWar(p.avg_war)}</span>,
      },
      {
        key: 'rate_27',
        label: "'27 Rate",
        headerTitle: 'Projected 2027 wRC+ (hitters) or FIP (pitchers)',
        render: (p) => <span className="tabular-nums text-slate-700">{fmtRate(p)}</span>,
      },
      {
        key: 'control_production_value',
        label: 'Prod $',
        sortKey: 'control_production_value',
        headerTitle: 'Projected On-Field Production Value Over Control',
        headerClassName: 'border-l border-slate-300/80',
        cellClassName: 'border-l border-slate-200/90',
        render: (p) => (
          <span className="tabular-nums text-slate-700">{fmtMillions(p.control_production_value)}</span>
        ),
      },
      {
        key: 'control_salary_cost',
        label: 'Sal $',
        sortKey: 'control_salary_cost',
        headerTitle: 'Projected Remaining Salary Over Control',
        render: (p) => (
          <span className="tabular-nums text-slate-600">{fmtMillions(p.control_salary_cost)}</span>
        ),
      },
      {
        key: 'trade_value_p10',
        label: 'P10',
        sortKey: 'trade_value_p10',
        headerTitle: '10th Percentile Trade Value',
        render: (p) => (
          <span className="tabular-nums text-slate-500">{fmtMillions(p.trade_value_p10, true)}</span>
        ),
      },
      {
        key: 'trade_value_p90',
        label: 'P90',
        sortKey: 'trade_value_p90',
        headerTitle: '90th Percentile Trade Value',
        render: (p) => (
          <span className="tabular-nums text-slate-600">{fmtMillions(p.trade_value_p90, true)}</span>
        ),
      },
      {
        key: 'status',
        label: 'Status',
        align: 'left',
        headerTitle: 'Contract Status or Prospect FV',
        render: (p) => <span className="text-slate-600">{fmtStatus(p)}</span>,
      },
    ],
    []
  );

  return (
    <div>
      <ReferenceTable
        rows={data.players}
        rowKey={(p, idx) => `${p.asset_type || 'mlb'}-${p.mlbam_id ?? p.fg_id ?? idx}`}
        frozenHeader="Rk · Player"
        frozenSortKey="name"
        renderFrozenCell={(p, idx) => {
          const rank = (currentPage - 1) * pageSize + idx + 1;
          const team = (p.team || 'FA').toUpperCase();
          const pos = p.position || '';
          const ageStr = p.age != null ? `${Math.round(p.age)}` : '';
          const metaParts = [team, pos, ageStr].filter(Boolean);
          const to = p.is_prospect
            ? p.mlbam_id
              ? `/players/${p.mlbam_id}`
              : `/prospects/${(p as any).id}`
            : `/players/${p.mlbam_id || p.fg_id}`;
          return {
            rank,
            name: p.name,
            to,
            meta: metaParts.join(' · '),
          };
        }}
        columns={columns}
        sortBy={sortBy}
        sortDirection={sortDirection}
        onSort={onSort}
        loading={loading}
        compactDesktop
        frozenMaxWidthClass="max-w-[148px] sm:max-w-[190px] md:max-w-[200px]"
        glossaryLead="TV = Prod $ − Sal $ (PV & risk adj.)"
        glossaryItems={TRADE_VALUE_GLOSSARY}
        emptyMessage="No players match the current filters."
      />

      {totalPages > 1 && (
        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200 bg-white text-xs text-slate-600">
          <span className="tabular-nums">
            Page <strong className="text-slate-900">{currentPage}</strong> of {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onPageChange(Math.max(1, currentPage - 1))}
              disabled={currentPage <= 1}
              className="px-2.5 py-1 border border-slate-300 rounded-sm bg-white text-slate-700 font-medium disabled:opacity-40 hover:bg-slate-50"
            >
              Prev
            </button>
            <button
              type="button"
              onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
              disabled={currentPage >= totalPages}
              className="px-2.5 py-1 border border-slate-300 rounded-sm bg-white text-slate-700 font-medium disabled:opacity-40 hover:bg-slate-50"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default TradeValuesTable;
