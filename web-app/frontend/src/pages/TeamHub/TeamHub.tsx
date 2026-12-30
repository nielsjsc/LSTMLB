import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  useTradeValues,
  useProspects,
  usePastTrades,
  useTeamsSummary,
} from '../../hooks/useApi';
import { Prospect, TradeValueRankings, TeamSummaryRow } from '../../services/api';
import { teamDivisions } from '../../config/teams';
import { PROSPECT_DEFAULT_YEAR } from '../../config';
import ReferenceTable, { ReferenceColumn } from '../../components/ReferenceTable';
import TableSkeleton from '../../components/TableSkeleton';
import TeamLogo from '../../components/TeamLogo';
import { downloadCsv } from '../../utils/csvExport';

const DIVISIONS = ['AL East', 'AL Central', 'AL West', 'NL East', 'NL Central', 'NL West'];

const fmtM = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtWar = (v: number | null | undefined) => {
  if (v == null || isNaN(v)) return '—';
  return v.toFixed(1);
};

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const fmtRate = (p: TradeValueRankings) => {
  const isPit =
    p.player_role === 'SP' ||
    p.player_role === 'RP' ||
    ((p.position || '').toUpperCase().includes('P') && p.wrc_plus == null);
  if (isPit && p.fip != null) return `${p.fip.toFixed(2)} FIP`;
  if (p.wrc_plus != null) return `${Math.round(p.wrc_plus)} wRC+`;
  if (p.fip != null) return `${p.fip.toFixed(2)} FIP`;
  return '—';
};

interface EnrichedTeamRow extends TeamSummaryRow {
  name: string;
  division: string;
}

/**
 * 30-Team Reference Directory (/teams)
 */
const TeamsDirectory = () => {
  const [groupMode, setGroupMode] = useState<'all' | 'division'>('all');
  const [sortBy, setSortBy] = useState<string>('net_surplus');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const { data, isFetching: loading } = useTeamsSummary();

  useEffect(() => {
    document.title = 'MLB Teams | BaseballValues';
  }, []);

  const handleSort = (key: string) => {
    const ascDefault = key === 'name' || key === 'division';
    if (sortBy === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(key);
      setSortDir(ascDefault ? 'asc' : 'desc');
    }
  };

  const enrichedTeams: EnrichedTeamRow[] = useMemo(() => {
    const map = new Map<string, TeamSummaryRow>();
    for (const row of data?.teams ?? []) {
      map.set(row.team.toUpperCase(), row);
    }
    const all: EnrichedTeamRow[] = Object.entries(teamDivisions).map(([code, info]) => {
      const upper = code.toUpperCase();
      const s = map.get(upper);
      return {
        team: upper,
        name: info.name,
        division: info.division,
        net_surplus: s?.net_surplus ?? 0,
        farm_value: s?.farm_value ?? 0,
        control_war: s?.control_war ?? 0,
        payroll: s?.payroll ?? 0,
        mlb_count: s?.mlb_count ?? 0,
        farm_count: s?.farm_count ?? 0,
      };
    });

    all.sort((a, b) => {
      if (sortBy === 'name' || sortBy === 'division') {
        const cmp = String((a as any)[sortBy] || '').localeCompare(String((b as any)[sortBy] || ''));
        return sortDir === 'asc' ? cmp : -cmp;
      }
      const av = Number((a as any)[sortBy] ?? 0);
      const bv = Number((b as any)[sortBy] ?? 0);
      return sortDir === 'asc' ? av - bv : bv - av;
    });
    return all;
  }, [data, sortBy, sortDir]);

  const columns: ReferenceColumn<EnrichedTeamRow>[] = useMemo(
    () => [
      {
        key: 'division',
        label: 'Div',
        sortKey: 'division',
        align: 'left',
        desktopOnly: true,
        render: (t) => <span className="text-slate-600">{t.division}</span>,
      },
      {
        key: 'net_surplus',
        label: 'Net Surp',
        sortKey: 'net_surplus',
        headerTitle: 'Total MLB Roster Net Surplus Value',
        render: (t) => {
          const cls =
            t.net_surplus > 40_000
              ? 'text-gain'
              : t.net_surplus < -40_000
              ? 'text-loss'
              : 'text-slate-700';
          return <span className={`font-mono font-bold ${cls}`}>{fmtM(t.net_surplus, true)}</span>;
        },
      },
      {
        key: 'farm_value',
        label: 'Farm $',
        sortKey: 'farm_value',
        headerTitle: 'Total Farm System Trade Value',
        render: (t) => (
          <span className="font-mono font-semibold text-slate-900">{fmtM(t.farm_value)}</span>
        ),
      },
      {
        key: 'control_war',
        label: 'Ctrl WAR',
        sortKey: 'control_war',
        headerTitle: 'Total Controlled MLB WAR',
        render: (t) => <span className="font-mono text-slate-700">{fmtWar(t.control_war)}</span>,
      },
      {
        key: 'payroll',
        label: 'Payroll',
        sortKey: 'payroll',
        headerTitle: 'Total Projected Control-Years Salary Commitments',
        render: (t) => <span className="font-mono text-slate-600">{fmtM(t.payroll)}</span>,
      },
    ],
    []
  );

  return (
    <div className="bg-white">
      <div className="max-w-7xl mx-auto px-0 md:px-6 md:pt-4">
        {/* Compact Utility Row */}
        <div className="px-2.5 md:px-0 py-1.5 md:py-2 bg-slate-50 md:bg-white border-b border-slate-200 md:border-b-0 flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h1 className="text-[16px] md:text-[22px] font-extrabold text-slate-900 tracking-tight font-display leading-none">
              MLB Teams
            </h1>
            <span className="text-[11px] text-slate-500 tabular-nums">30 clubs</span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="inline-flex h-7 rounded-sm border border-slate-300 bg-white overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() => setGroupMode('all')}
                className={`px-2 py-0 text-[11.5px] font-semibold transition-colors ${
                  groupMode === 'all' ? 'bg-navy-700 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All (30)
              </button>
              <button
                type="button"
                onClick={() => setGroupMode('division')}
                className={`px-2 py-0 text-[11.5px] font-semibold border-l border-slate-300 transition-colors ${
                  groupMode === 'division'
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                By Division
              </button>
            </div>
            <button
              type="button"
              disabled={enrichedTeams.length === 0}
              onClick={() => {
                downloadCsv(
                  'baseballvalues-teams.csv',
                  ['Rank', 'Team', 'Code', 'Division', 'MLB Surplus ($M)', 'Farm Value ($M)', 'Total Value ($M)', 'Ctrl WAR', 'Payroll ($M)', 'MLB Count', 'Farm Count'],
                  enrichedTeams.map((t, idx) => [
                    idx + 1,
                    t.name,
                    t.team,
                    t.division,
                    Number((t.net_surplus / 1e6).toFixed(2)),
                    Number((t.farm_value / 1e6).toFixed(2)),
                    Number(((t.net_surplus + t.farm_value) / 1e6).toFixed(2)),
                    Number(t.control_war.toFixed(1)),
                    Number((t.payroll / 1e6).toFixed(2)),
                    t.mlb_count,
                    t.farm_count,
                  ])
                );
              }}
              className="h-7 px-2.5 rounded-sm border border-slate-300 bg-white text-[11.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
            >
              Export CSV
            </button>
          </div>
        </div>

        <div className="md:mt-2 pb-6">
          {!data && loading ? (
            <div className="px-3 py-4">
              <TableSkeleton rows={15} cols={5} />
            </div>
          ) : groupMode === 'all' ? (
            <div className="md:max-w-4xl">
              <ReferenceTable
                rows={enrichedTeams}
                rowKey={(t) => t.team}
                frozenHeader="Rk · Team"
                frozenSortKey="name"
                renderFrozenCell={(t, idx) => ({
                  rank: idx + 1,
                  name: t.name,
                  to: `/teams/${t.team}`,
                  meta: `${t.team} · ${t.division}`,
                })}
                columns={columns}
                sortBy={sortBy}
                sortDirection={sortDir}
                onSort={handleSort}
                glossaryLead="MLB net surplus, farm system value, controlled WAR & payroll commitments"
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 px-0 md:px-0 pt-2">
              {DIVISIONS.map((div) => {
                const divRows = enrichedTeams.filter((t) => t.division === div);
                return (
                  <section key={div}>
                    <h2 className="px-2.5 md:px-0 pb-1 text-xs font-bold uppercase tracking-wider text-slate-900 font-display">
                      {div}
                    </h2>
                    <ReferenceTable
                      rows={divRows}
                      rowKey={(t) => t.team}
                      frozenHeader="Team"
                      renderFrozenCell={(t, idx) => ({
                        rank: idx + 1,
                        name: t.name,
                        to: `/teams/${t.team}`,
                        meta: t.team,
                      })}
                      columns={columns}
                      sortBy={sortBy}
                      sortDirection={sortDir}
                      onSort={handleSort}
                    />
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * Single Team Page (/teams/:teamCode) — Tab-Free Vertical Reference Layout
 */
const TeamDetail = ({ teamCode }: { teamCode: string }) => {
  const [rosterSort, setRosterSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({
    key: 'trade_value',
    dir: 'desc',
  });
  const [farmSort, setFarmSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({
    key: 'trade_value',
    dir: 'desc',
  });

  const codeLower = teamCode.toLowerCase();
  const codeUpper = teamCode.toUpperCase();
  const teamMeta = teamDivisions[codeLower];

  const { data: mlbData, isFetching: mlbLoading } = useTradeValues({
    team: codeUpper,
    level: 'mlb',
    page: 1,
    pageSize: 100,
    sortBy: 'trade_value',
    sortDirection: 'desc',
  });

  const { data: hitPros, isFetching: hitProsLoading } = useProspects({
    playerType: 'hitter',
    team: codeUpper,
    year: PROSPECT_DEFAULT_YEAR,
    page: 1,
    pageSize: 50,
    sortBy: 'trade_value',
    sortDirection: 'desc',
  });

  const { data: pitPros, isFetching: pitProsLoading } = useProspects({
    playerType: 'pitcher',
    team: codeUpper,
    year: PROSPECT_DEFAULT_YEAR,
    page: 1,
    pageSize: 50,
    sortBy: 'trade_value',
    sortDirection: 'desc',
  });

  const { data: tradesData, isFetching: tradesLoading } = usePastTrades({
    team: codeUpper,
    page: 1,
    pageSize: 15,
    sortBy: 'date',
    sortDir: 'desc',
  });

  useEffect(() => {
    document.title = `${teamMeta ? teamMeta.name : codeUpper} | BaseballValues`;
  }, [teamMeta, codeUpper]);

  const mlbPlayers = useMemo(() => {
    const list = [...(mlbData?.players ?? [])];
    const { key, dir } = rosterSort;
    list.sort((a, b) => {
      if (key === 'name' || key === 'position') {
        const cmp = String((a as any)[key] || '').localeCompare(String((b as any)[key] || ''));
        return dir === 'asc' ? cmp : -cmp;
      }
      const av = (a as any)[key];
      const bv = (b as any)[key];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return dir === 'asc' ? Number(av) - Number(bv) : Number(bv) - Number(av);
    });
    return list;
  }, [mlbData, rosterSort]);

  const mergedProspects = useMemo(() => {
    const all = [...(hitPros?.players ?? []), ...(pitPros?.players ?? [])];
    const { key, dir } = farmSort;
    all.sort((a, b) => {
      if (key === 'name' || key === 'position') {
        const cmp = String((a as any)[key] || '').localeCompare(String((b as any)[key] || ''));
        return dir === 'asc' ? cmp : -cmp;
      }
      const av = (a as any)[key];
      const bv = (b as any)[key];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const na = key === 'fv' ? parseFloat(String(av)) : Number(av);
      const nb = key === 'fv' ? parseFloat(String(bv)) : Number(bv);
      return dir === 'asc' ? na - nb : nb - na;
    });
    return all;
  }, [hitPros, pitPros, farmSort]);

  const totals = useMemo(() => {
    const rawMlb = mlbData?.players ?? [];
    const mlbSurplus = rawMlb.reduce((s, p) => s + (p.trade_value ?? 0), 0);
    const mlbWar = rawMlb.reduce((s, p) => s + (p.control_war ?? 0), 0);
    const mlbSalary = rawMlb.reduce((s, p) => s + (p.control_salary_cost ?? 0), 0);
    const farmValue = mergedProspects.reduce((s, pr) => s + (pr.trade_value ?? 0), 0);
    return { mlbSurplus, mlbWar, mlbSalary, farmValue };
  }, [mlbData, mergedProspects]);

  const rosterCols: ReferenceColumn<TradeValueRankings>[] = useMemo(
    () => [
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
      {
        key: 'trade_value',
        label: 'TV',
        sortKey: 'trade_value',
        render: (p) => {
          const cls =
            p.trade_value > 40_000
              ? 'text-gain'
              : p.trade_value < -40_000
              ? 'text-loss'
              : 'text-slate-600';
          return <span className={`font-mono font-bold ${cls}`}>{fmtM(p.trade_value, true)}</span>;
        },
      },
      {
        key: 'years_control',
        label: 'Ctrl',
        sortKey: 'years_control',
        render: (p) => (
          <span className="font-mono text-slate-600">
            {p.years_control == null ? '—' : p.years_control === 0 ? 'FA' : `${p.years_control}y`}
          </span>
        ),
      },
      {
        key: 'projected_war_y1',
        label: "'27 WAR",
        sortKey: 'projected_war_y1',
        render: (p) => (
          <span className="font-mono font-medium text-slate-900">{fmtWar(p.projected_war_y1)}</span>
        ),
      },
      {
        key: 'control_war',
        label: 'Ctrl WAR',
        sortKey: 'control_war',
        render: (p) => <span className="font-mono text-slate-700">{fmtWar(p.control_war)}</span>,
      },
      {
        key: 'rate_27',
        label: "'27 Rate",
        render: (p) => <span className="font-mono text-slate-700">{fmtRate(p)}</span>,
      },
      {
        key: 'control_production_value',
        label: 'Field $',
        sortKey: 'control_production_value',
        render: (p) => (
          <span className="font-mono text-slate-700">{fmtM(p.control_production_value)}</span>
        ),
      },
      {
        key: 'control_salary_cost',
        label: 'Sal $',
        sortKey: 'control_salary_cost',
        render: (p) => (
          <span className="font-mono text-slate-600">{fmtM(p.control_salary_cost)}</span>
        ),
      },
      {
        key: 'status',
        label: 'Status',
        align: 'left',
        render: (p) => <span className="text-slate-600">{p.status || '—'}</span>,
      },
    ],
    []
  );

  const farmCols: ReferenceColumn<Prospect>[] = useMemo(
    () => [
      {
        key: 'position',
        label: 'Pos',
        sortKey: 'position',
        align: 'center',
        desktopOnly: true,
        render: (pr) => <span className="text-slate-600">{pr.position || '—'}</span>,
      },
      {
        key: 'age',
        label: 'Age',
        sortKey: 'age',
        desktopOnly: true,
        render: (pr) => (
          <span className="font-mono text-slate-600">
            {pr.age != null ? Math.floor(pr.age) : '—'}
          </span>
        ),
      },
      {
        key: 'fv',
        label: 'FV',
        sortKey: 'fv',
        render: (pr) => <span className="font-mono font-bold text-slate-900">{pr.fv || '—'}</span>,
      },
      {
        key: 'trade_value',
        label: 'TV',
        sortKey: 'trade_value',
        render: (pr) => (
          <span className="font-mono font-bold text-gain">{fmtM(pr.trade_value, true)}</span>
        ),
      },
      {
        key: 'level',
        label: 'LVL',
        align: 'center',
        render: (pr) => <span className="font-mono text-slate-700">{pr.level || '—'}</span>,
      },
      {
        key: 'eta',
        label: 'ETA',
        sortKey: 'eta',
        render: (pr) => <span className="font-mono text-slate-600">{pr.eta ?? '—'}</span>,
      },
      {
        key: 'top_100',
        label: 'Top 100',
        sortKey: 'top_100',
        render: (pr) => (
          <span className="font-mono text-slate-600">{pr.top_100 ? `#${pr.top_100}` : '—'}</span>
        ),
      },
      {
        key: 'tools',
        label: 'Tools',
        align: 'left',
        render: (pr) => {
          const pAny = pr as any;
          const isPit = (pr.position || '').toUpperCase().includes('P');
          if (isPit) {
            const parts = [
              pAny.fastball && `FB ${pAny.fastball}`,
              pAny.slider && `SL ${pAny.slider}`,
              pAny.curve && `CB ${pAny.curve}`,
              (pAny.change ?? pAny.changeup) && `CH ${pAny.change ?? pAny.changeup}`,
              pAny.command && `CMD ${pAny.command}`,
            ].filter(Boolean);
            return <span className="font-mono text-[11px] text-slate-600">{parts.join(' · ') || '—'}</span>;
          }
          const parts = [
            pAny.hit && `H ${pAny.hit}`,
            pAny.game && `G ${pAny.game}`,
            pAny.raw && `R ${pAny.raw}`,
            pAny.speed && `S ${pAny.speed}`,
          ].filter(Boolean);
          return <span className="font-mono text-[11px] text-slate-600">{parts.join(' · ') || '—'}</span>;
        },
      },
    ],
    []
  );

  if (!teamMeta) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-slate-900 font-display mb-2">
          Team &ldquo;{codeUpper}&rdquo; not found
        </h1>
        <Link to="/teams" className="text-xs font-semibold text-accent-blue hover:underline">
          &larr; Back to MLB Teams
        </Link>
      </div>
    );
  }

  const trades = tradesData?.trades ?? [];

  return (
    <div className="bg-white">
      <div className="max-w-7xl mx-auto px-0 md:px-6">
        {/* Compact Flat Team Header (~48px + hairline 4-col stat strip + 1-line jump strip) */}
        <div className="px-2.5 md:px-0 pt-2.5 pb-1.5 border-b border-slate-200 bg-slate-50 md:bg-white">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex items-center gap-2 min-w-0">
              <TeamLogo team={codeUpper} size={28} className="shrink-0" />
              <div className="min-w-0">
                <h1 className="text-[17px] md:text-[22px] font-extrabold text-slate-900 font-display leading-tight truncate">
                  {teamMeta.name}
                </h1>
                <div className="text-[11px] text-slate-500 leading-tight">
                  {teamMeta.division}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11.5px] font-semibold text-accent-blue whitespace-nowrap">
              <Link to="/teams" className="hover:underline">
                &larr; Teams
              </Link>
              <span className="text-slate-300">&middot;</span>
              <Link to={`/projections?team=${codeUpper}`} className="hover:underline">
                Projections
              </Link>
              <span className="text-slate-300">&middot;</span>
              <Link to={`/tradesimulator?teamA=${codeUpper}`} className="hover:underline">
                Simulate &rarr;
              </Link>
            </div>
          </div>

          {/* Slim 4-Column Hairline Stat Strip */}
          <div className="mt-2 pt-1.5 border-t border-slate-200 grid grid-cols-4 divide-x divide-slate-200 text-left">
            <div className="pr-2">
              <div className="text-[9.5px] uppercase tracking-wider text-slate-500 font-semibold">
                Net Surp
              </div>
              <div
                className={`text-[13px] md:text-sm font-mono font-bold tabular-nums whitespace-nowrap ${
                  totals.mlbSurplus > 40_000
                    ? 'text-gain'
                    : totals.mlbSurplus < -40_000
                    ? 'text-loss'
                    : 'text-slate-900'
                }`}
              >
                {mlbLoading && mlbPlayers.length === 0 ? '—' : fmtM(totals.mlbSurplus, true)}
              </div>
            </div>
            <div className="px-2">
              <div className="text-[9.5px] uppercase tracking-wider text-slate-500 font-semibold">
                Ctrl WAR
              </div>
              <div className="text-[13px] md:text-sm font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                {mlbLoading && mlbPlayers.length === 0 ? '—' : totals.mlbWar.toFixed(1)}
              </div>
            </div>
            <div className="px-2">
              <div className="text-[9.5px] uppercase tracking-wider text-slate-500 font-semibold">
                Payroll
              </div>
              <div className="text-[13px] md:text-sm font-mono font-bold text-slate-800 tabular-nums whitespace-nowrap">
                {mlbLoading && mlbPlayers.length === 0 ? '—' : fmtM(totals.mlbSalary)}
              </div>
            </div>
            <div className="pl-2">
              <div className="text-[9.5px] uppercase tracking-wider text-slate-500 font-semibold">
                Farm $
              </div>
              <div className="text-[13px] md:text-sm font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                {hitProsLoading && pitProsLoading && mergedProspects.length === 0
                  ? '—'
                  : fmtM(totals.farmValue)}
              </div>
            </div>
          </div>

          {/* 1-Line Non-Sticky Jump Strip */}
          <div className="mt-1.5 pt-1.5 border-t border-slate-200/80 flex items-center gap-2 text-[11.5px] font-semibold text-navy-700 overflow-x-auto scrollbar-none">
            <a href="#roster" className="hover:underline whitespace-nowrap">
              Roster ({mlbPlayers.length})
            </a>
            <span className="text-slate-300">&middot;</span>
            <a href="#farm" className="hover:underline whitespace-nowrap">
              Farm ({mergedProspects.length})
            </a>
            <span className="text-slate-300">&middot;</span>
            <a href="#trades" className="hover:underline whitespace-nowrap">
              Trades ({trades.length})
            </a>
          </div>
        </div>

        {/* All 3 Sections Open Vertically (Zero Tabs) */}
        <div className="space-y-6 py-3 pb-8">
          {/* 1. MLB Roster Assets */}
          <section id="roster" className="scroll-mt-16">
            <div className="px-2.5 md:px-0 pb-1.5 flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display">
                MLB Roster Assets ({mlbPlayers.length})
              </h2>
              <button
                type="button"
                disabled={mlbPlayers.length === 0}
                onClick={() => {
                  downloadCsv(
                    `baseballvalues-${codeUpper}-roster.csv`,
                    ['Rank', 'Player', 'MLBAM ID', 'Pos', 'Age', 'Trade Value ($M)', '2027 WAR', 'Ctrl Yrs', 'Ctrl WAR', 'Prod ($M)', 'Salary ($M)', 'Status'],
                    mlbPlayers.map((p, idx) => [
                      idx + 1,
                      p.name,
                      p.mlbam_id ?? '',
                      p.position || '',
                      p.age != null ? Math.round(p.age) : '',
                      p.trade_value != null ? Number((p.trade_value / 1e6).toFixed(2)) : '',
                      p.projected_war_y1 != null ? Number(p.projected_war_y1.toFixed(2)) : '',
                      p.years_control ?? '',
                      p.control_war != null ? Number(p.control_war.toFixed(1)) : '',
                      p.control_production_value != null ? Number((p.control_production_value / 1e6).toFixed(2)) : '',
                      p.control_salary_cost != null ? Number((p.control_salary_cost / 1e6).toFixed(2)) : '',
                      p.status || '',
                    ])
                  );
                }}
                className="h-7 px-2 rounded-sm border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
              >
                Export CSV
              </button>
            </div>
            {mlbLoading && mlbPlayers.length === 0 ? (
              <div className="px-3">
                <TableSkeleton rows={12} cols={6} />
              </div>
            ) : (
              <ReferenceTable
                rows={mlbPlayers}
                rowKey={(p, idx) => `roster-${p.mlbam_id ?? p.fg_id ?? idx}`}
                frozenHeader="Rk · Player"
                frozenSortKey="name"
                renderFrozenCell={(p, idx) => ({
                  rank: idx + 1,
                  name: p.name,
                  to: `/players/${p.mlbam_id || p.fg_id}`,
                  meta: [p.position, p.age != null ? Math.round(p.age) : null]
                    .filter(Boolean)
                    .join(' · '),
                })}
                columns={rosterCols}
                sortBy={rosterSort.key}
                sortDirection={rosterSort.dir}
                onSort={(key) =>
                  setRosterSort((prev) => ({
                    key,
                    dir: prev.key === key ? (prev.dir === 'desc' ? 'asc' : 'desc') : key === 'name' ? 'asc' : 'desc',
                  }))
                }
                emptyMessage="No active MLB assets on file."
              />
            )}
          </section>

          {/* 2. Farm System */}
          <section id="farm" className="scroll-mt-16">
            <div className="px-2.5 md:px-0 pb-1.5 flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display">
                Farm System ({mergedProspects.length})
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={mergedProspects.length === 0}
                  onClick={() => {
                    downloadCsv(
                      `baseballvalues-${codeUpper}-farm.csv`,
                      ['Rank', 'Prospect', 'MLBAM ID', 'Pos', 'Age', 'Level', 'ETA', 'FV', 'Top 100', 'Org Rk', 'Trade Value ($M)'],
                      mergedProspects.map((pr, idx) => [
                        idx + 1,
                        pr.name,
                        pr.mlbam_id ?? '',
                        pr.position || '',
                        pr.age != null ? Number(pr.age.toFixed(1)) : '',
                        pr.level || '',
                        pr.eta ?? '',
                        pr.fv || '',
                        pr.top_100 ?? '',
                        pr.org_rank ?? '',
                        pr.trade_value != null ? Number((pr.trade_value / 1e6).toFixed(2)) : '',
                      ])
                    );
                  }}
                  className="h-7 px-2 rounded-sm border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
                >
                  Export CSV
                </button>
                <Link
                  to={`/prospects?team=${codeUpper}`}
                  className="text-[11px] font-semibold text-accent-blue hover:underline"
                >
                  Full Board &rarr;
                </Link>
              </div>
            </div>
            {(hitProsLoading || pitProsLoading) && mergedProspects.length === 0 ? (
              <div className="px-3">
                <TableSkeleton rows={8} cols={5} />
              </div>
            ) : (
              <ReferenceTable
                rows={mergedProspects}
                rowKey={(pr, idx) => `farm-${pr.id}-${idx}`}
                frozenHeader="Rk · Prospect"
                frozenSortKey="name"
                renderFrozenCell={(pr, idx) => ({
                  rank: idx + 1,
                  name: pr.name,
                  to: pr.mlbam_id ? `/players/${pr.mlbam_id}` : `/prospects/${pr.id}`,
                  meta: [pr.position, pr.age != null ? Math.round(pr.age) : null]
                    .filter(Boolean)
                    .join(' · '),
                })}
                columns={farmCols}
                sortBy={farmSort.key}
                sortDirection={farmSort.dir}
                onSort={(key) =>
                  setFarmSort((prev) => ({
                    key,
                    dir:
                      prev.key === key
                        ? prev.dir === 'desc'
                          ? 'asc'
                          : 'desc'
                        : key === 'name' || key === 'top_100' || key === 'eta'
                        ? 'asc'
                        : 'desc',
                  }))
                }
                emptyMessage="No ranked prospects on file."
              />
            )}
          </section>

          {/* 3. Recent Trades */}
          <section id="trades" className="scroll-mt-16 px-2.5 md:px-0">
            <div className="pb-1.5 border-b-2 border-navy-700 flex items-baseline justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display">
                Recent Trades ({trades.length})
              </h2>
              <Link
                to={`/trades?team=${codeUpper}`}
                className="text-[11px] font-semibold text-accent-blue hover:underline"
              >
                All {codeUpper} Trades &rarr;
              </Link>
            </div>
            {tradesLoading && trades.length === 0 ? (
              <div className="py-4 text-xs text-slate-500">Loading trades…</div>
            ) : trades.length === 0 ? (
              <div className="py-4 text-xs text-slate-500">No evaluated trades on file.</div>
            ) : (
              <div className="divide-y divide-slate-200 border-b border-slate-200">
                {trades.map((tr) => {
                  const isProj = tr.evaluation_type === 'projected';
                  const diff = isProj
                    ? tr.projected_surplus_diff ?? tr.surplus_diff
                    : tr.surplus_diff;
                  const winner = tr.winner;
                  const teamSide = tr.sides.find((s) => s.team.toUpperCase() === codeUpper);
                  const teamSurp = teamSide
                    ? isProj
                      ? teamSide.projected_total_surplus ?? teamSide.total_surplus
                      : teamSide.total_surplus
                    : null;
                  return (
                    <Link
                      key={tr.trade_id}
                      to={`/trades/${tr.trade_id}`}
                      className="flex items-start justify-between gap-3 py-2 hover:bg-slate-50 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500">
                          <span>{fmtDate(tr.date)}</span>
                          {winner && (
                            <span className="font-semibold text-slate-700">
                              {winner.toUpperCase()} +{fmtM(Math.abs(diff ?? 0))}
                            </span>
                          )}
                        </div>
                        <p className="text-[12px] text-slate-800 leading-snug line-clamp-2 mt-0.5">
                          {tr.description}
                        </p>
                      </div>
                      {teamSurp != null && (
                        <span
                          className={`text-[12px] font-mono font-bold tabular-nums whitespace-nowrap shrink-0 mt-0.5 ${
                            teamSurp > 40_000
                              ? 'text-gain'
                              : teamSurp < -40_000
                              ? 'text-loss'
                              : 'text-slate-600'
                          }`}
                        >
                          {fmtM(teamSurp, true)}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

const TeamHub = () => {
  const { teamCode } = useParams<{ teamCode?: string }>();
  if (!teamCode) return <TeamsDirectory />;
  return <TeamDetail teamCode={teamCode} />;
};

export default TeamHub;
