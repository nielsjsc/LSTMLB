import React, { useMemo } from 'react';
import { ProjectionResponse } from '../../../services/api';
import ReferenceTable, { GlossaryItem, ReferenceColumn } from '../../ReferenceTable';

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
  loading?: boolean;
}

type ProjectionRow = ProjectionResponse['players'][number];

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

const HITTER_GLOSSARY: GlossaryItem[] = [
  { term: 'WAR', definition: 'Projected Wins Above Replacement.' },
  { term: 'wRC+', definition: 'Park- and league-adjusted offensive run creation (100 = avg).' },
  { term: 'Sal $', definition: 'Projected salary cost for the selected season.' },
  { term: 'Surp', definition: 'Projected single-season surplus (Field $ − Sal $).' },
  { term: 'BsR / Fld', definition: 'Baserunning and fielding runs above average.' },
  { term: 'Field $', definition: 'Projected single-season on-field dollar value.' },
];

const PITCHER_GLOSSARY: GlossaryItem[] = [
  { term: 'WAR', definition: 'Projected Wins Above Replacement.' },
  { term: 'FIP', definition: 'Fielding Independent Pitching (ERA-scale).' },
  { term: 'Sal $', definition: 'Projected salary cost for the selected season.' },
  { term: 'Surp', definition: 'Projected single-season surplus (Field $ − Sal $).' },
  { term: 'Field $', definition: 'Projected single-season on-field dollar value.' },
];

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
  loading = false,
}) => {
  const columns: ReferenceColumn<ProjectionRow>[] = useMemo(() => {
    const desktopMetaCols: ReferenceColumn<ProjectionRow>[] = [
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
          <span className="font-mono text-slate-600">
            {p.age != null ? Math.round(p.age) : '—'}
          </span>
        ),
      },
    ];

    if (playerType === 'hitter') {
      return [
        ...desktopMetaCols,
        {
          key: 'war_bat',
          label: 'WAR',
          sortKey: 'war_bat',
          render: (p) => (
            <span className="font-mono font-bold text-slate-900">
              {fmtDec(p.hitting?.war_bat, 1)}
            </span>
          ),
        },
        {
          key: 'wrc_plus',
          label: 'wRC+',
          sortKey: 'wrc_plus',
          render: (p) => (
            <span className="font-mono text-slate-800">
              {p.hitting?.wrc_plus != null ? Math.round(p.hitting.wrc_plus) : '—'}
            </span>
          ),
        },
        {
          key: 'salary_cost',
          label: 'Sal $',
          sortKey: 'salary_cost',
          render: (p) => (
            <span className="font-mono text-slate-600">{fmtMoney(p.value?.salary_cost)}</span>
          ),
        },
        {
          key: 'annual_surplus',
          label: 'Surp',
          sortKey: 'annual_surplus',
          render: (p) => {
            const s = p.value?.annual_surplus;
            const cls =
              s != null && s > 40_000
                ? 'text-gain'
                : s != null && s < -40_000
                ? 'text-loss'
                : 'text-slate-600';
            return <span className={`font-mono font-semibold ${cls}`}>{fmtMoney(s, true)}</span>;
          },
        },
        {
          key: 'g_bat',
          label: 'G',
          sortKey: 'g_bat',
          render: (p) => (
            <span className="font-mono text-slate-600">
              {p.hitting?.g_bat != null ? Math.round(p.hitting.g_bat) : '—'}
            </span>
          ),
        },
        {
          key: 'avg',
          label: 'AVG',
          sortKey: 'avg',
          render: (p) => (
            <span className="font-mono text-slate-700">{fmtDec(p.hitting?.avg, 3, true)}</span>
          ),
        },
        {
          key: 'obp',
          label: 'OBP',
          sortKey: 'obp',
          render: (p) => (
            <span className="font-mono text-slate-700">{fmtDec(p.hitting?.obp, 3, true)}</span>
          ),
        },
        {
          key: 'slg',
          label: 'SLG',
          sortKey: 'slg',
          render: (p) => (
            <span className="font-mono text-slate-700">{fmtDec(p.hitting?.slg, 3, true)}</span>
          ),
        },
        {
          key: 'hr',
          label: 'HR',
          sortKey: 'hr',
          render: (p) => (
            <span className="font-mono text-slate-700">
              {p.hitting?.hr != null ? Math.round(p.hitting.hr) : '—'}
            </span>
          ),
        },
        {
          key: 'sb',
          label: 'SB',
          sortKey: 'sb',
          render: (p) => (
            <span className="font-mono text-slate-600">
              {p.hitting?.sb != null ? Math.round(p.hitting.sb) : '—'}
            </span>
          ),
        },
        {
          key: 'bb_pct_bat',
          label: 'BB%',
          sortKey: 'bb_pct_bat',
          render: (p) => (
            <span className="font-mono text-slate-600">{fmtPct(p.hitting?.bb_pct_bat)}</span>
          ),
        },
        {
          key: 'k_pct_bat',
          label: 'K%',
          sortKey: 'k_pct_bat',
          render: (p) => (
            <span className="font-mono text-slate-600">{fmtPct(p.hitting?.k_pct_bat)}</span>
          ),
        },
        {
          key: 'bsr',
          label: 'BsR',
          sortKey: 'bsr',
          render: (p) => (
            <span className="font-mono text-slate-600">{fmtDec(p.hitting?.bsr, 1)}</span>
          ),
        },
        {
          key: 'def_value',
          label: 'Fld',
          sortKey: 'def_value',
          render: (p) => (
            <span className="font-mono text-slate-600">{fmtDec(p.hitting?.def_value, 1)}</span>
          ),
        },
        {
          key: 'production_value',
          label: 'Field $',
          sortKey: 'production_value',
          render: (p) => (
            <span className="font-mono text-slate-700">{fmtMoney(p.value?.production_value)}</span>
          ),
        },
      ];
    }

    return [
      ...desktopMetaCols,
      {
        key: 'war_pit',
        label: 'WAR',
        sortKey: 'war_pit',
        render: (p) => (
          <span className="font-mono font-bold text-slate-900">
            {fmtDec(p.pitching?.war_pit, 1)}
          </span>
        ),
      },
      {
        key: 'fip',
        label: 'FIP',
        sortKey: 'fip',
        render: (p) => (
          <span className="font-mono text-slate-800">{fmtDec(p.pitching?.fip, 2)}</span>
        ),
      },
      {
        key: 'era',
        label: 'ERA',
        sortKey: 'era',
        render: (p) => (
          <span className="font-mono text-slate-700">{fmtDec(p.pitching?.era, 2)}</span>
        ),
      },
      {
        key: 'salary_cost',
        label: 'Sal $',
        sortKey: 'salary_cost',
        render: (p) => (
          <span className="font-mono text-slate-600">{fmtMoney(p.value?.salary_cost)}</span>
        ),
      },
      {
        key: 'annual_surplus',
        label: 'Surp',
        sortKey: 'annual_surplus',
        render: (p) => {
          const s = p.value?.annual_surplus;
          const cls =
            s != null && s > 40_000
              ? 'text-gain'
              : s != null && s < -40_000
              ? 'text-loss'
              : 'text-slate-600';
          return <span className={`font-mono font-semibold ${cls}`}>{fmtMoney(s, true)}</span>;
        },
      },
      {
        key: 'ip',
        label: 'IP',
        sortKey: 'ip',
        render: (p) => (
          <span className="font-mono text-slate-700">{fmtDec(p.pitching?.ip, 1)}</span>
        ),
      },
      {
        key: 'gs',
        label: 'GS',
        sortKey: 'gs',
        render: (p) => (
          <span className="font-mono text-slate-600">
            {p.pitching?.gs != null ? Math.round(p.pitching.gs) : '—'}
          </span>
        ),
      },
      {
        key: 'k_pct_pit',
        label: 'K%',
        sortKey: 'k_pct_pit',
        render: (p) => (
          <span className="font-mono text-slate-600">{fmtPct(p.pitching?.k_pct_pit)}</span>
        ),
      },
      {
        key: 'bb_pct_pit',
        label: 'BB%',
        sortKey: 'bb_pct_pit',
        render: (p) => (
          <span className="font-mono text-slate-600">{fmtPct(p.pitching?.bb_pct_pit)}</span>
        ),
      },
      {
        key: 'gb_pct',
        label: 'GB%',
        sortKey: 'gb_pct',
        render: (p) => (
          <span className="font-mono text-slate-600">{fmtPct(p.pitching?.gb_pct)}</span>
        ),
      },
      {
        key: 'production_value',
        label: 'Field $',
        sortKey: 'production_value',
        render: (p) => (
          <span className="font-mono text-slate-700">{fmtMoney(p.value?.production_value)}</span>
        ),
      },
    ];
  }, [playerType]);

  return (
    <div>
      <ReferenceTable
        rows={data.players}
        rowKey={(p, idx) => `${p.mlbam_id ?? (p as any).fg_id ?? idx}-${playerType}`}
        frozenHeader="Rk · Player"
        frozenSortKey="name"
        renderFrozenCell={(p, idx) => {
          const rank = (currentPage - 1) * pageSize + idx + 1;
          const team = (p.team || 'FA').toUpperCase();
          const pos = p.position || '';
          const age = p.age != null ? `${Math.round(p.age)}` : '';
          return {
            rank,
            name: p.name,
            to: `/players/${p.mlbam_id || (p as any).fg_id}`,
            meta: [team, pos, age].filter(Boolean).join(' · '),
          };
        }}
        columns={columns}
        sortBy={sortBy}
        sortDirection={sortDirection}
        onSort={onSort}
        loading={loading}
        glossaryLead="Surp = Field $ − Sal $"
        glossaryItems={playerType === 'hitter' ? HITTER_GLOSSARY : PITCHER_GLOSSARY}
        emptyMessage="No projections match the current filters."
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

export default ProjectionsTable;
