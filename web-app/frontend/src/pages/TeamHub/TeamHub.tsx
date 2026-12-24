import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTradeValues, useProspects, usePastTrades } from '../../hooks/useApi';
import { teamDivisions } from '../../config/teams';
import { getTeamColors } from '../../utils/teamColors';
import { PROSPECT_DEFAULT_YEAR } from '../../config';
import TableSkeleton from '../../components/TableSkeleton';
import TeamLogo from '../../components/TeamLogo';

const DIVISIONS = ['AL East', 'AL Central', 'AL West', 'NL East', 'NL Central', 'NL West'];

const fmtM = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

/**
 * 30-Team Directory (/teams)
 */
const TeamsDirectory = () => {
  useEffect(() => {
    document.title = 'MLB Teams | BaseballValues';
  }, []);

  return (
    <div className="bg-white">
      <div className="bg-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight font-display leading-none">
            MLB Teams
          </h1>
          <p className="text-sm text-slate-600 mt-1.5">
            Select a team to view its MLB trade assets, payroll commitments, farm system, and recent trades.
          </p>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-8">
          {DIVISIONS.map((div) => {
            const clubs = Object.entries(teamDivisions)
              .filter(([, info]) => info.division === div)
              .sort((a, b) => a[1].name.localeCompare(b[1].name));
            return (
              <section key={div}>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display pb-2 border-b-2 border-navy-700">
                  {div}
                </h2>
                <div className="divide-y divide-slate-100">
                  {clubs.map(([code, info]) => (
                    <Link
                      key={code}
                      to={`/teams/${code.toUpperCase()}`}
                      className="flex items-center justify-between py-2.5 hover:bg-slate-50/80 transition-colors group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <TeamLogo team={code} size={22} />
                        <span className="text-[13px] font-semibold text-slate-900 group-hover:text-accent-blue truncate">
                          {info.name}
                        </span>
                      </div>
                      <span className="text-xs font-mono text-slate-400 group-hover:text-slate-600 shrink-0">
                        {code.toUpperCase()}
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/**
 * Single Team Page (/teams/:teamCode)
 */
const TeamDetail = ({ teamCode }: { teamCode: string }) => {
  const [activeTab, setActiveTab] = useState<'mlb' | 'prospects' | 'trades'>('mlb');

  const codeLower = teamCode.toLowerCase();
  const codeUpper = teamCode.toUpperCase();
  const teamMeta = teamDivisions[codeLower];
  const colors = getTeamColors(codeUpper);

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

  const mlbPlayers = mlbData?.players ?? [];

  const mergedProspects = useMemo(() => {
    const all = [...(hitPros?.players ?? []), ...(pitPros?.players ?? [])];
    return all.sort((a, b) => (b.trade_value ?? 0) - (a.trade_value ?? 0));
  }, [hitPros, pitPros]);

  const totals = useMemo(() => {
    const mlbSurplus = mlbPlayers.reduce((s, p) => s + (p.trade_value ?? 0), 0);
    const mlbPosSurplus = mlbPlayers.reduce((s, p) => s + Math.max(0, p.trade_value ?? 0), 0);
    const mlbWar = mlbPlayers.reduce((s, p) => s + (p.control_war ?? 0), 0);
    const mlbSalary = mlbPlayers.reduce((s, p) => s + (p.control_salary_cost ?? 0), 0);
    const farmValue = mergedProspects.reduce((s, pr) => s + (pr.trade_value ?? 0), 0);
    return { mlbSurplus, mlbPosSurplus, mlbWar, mlbSalary, farmValue };
  }, [mlbPlayers, mergedProspects]);

  if (!teamMeta) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-slate-900 font-display mb-2">
          Team &ldquo;{codeUpper}&rdquo; not found
        </h1>
        <Link to="/teams" className="text-xs font-semibold text-accent-blue hover:underline">
          &larr; Browse all 30 MLB teams
        </Link>
      </div>
    );
  }

  return (
    <div className="bg-white">
      {/* Full-Width Team Header Band */}
      <div className="bg-slate-50 border-b border-slate-200">
        <div className="h-1 w-full" style={{ backgroundColor: colors.primary }} />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 pb-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <Link
              to="/teams"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors"
            >
              &larr; All 30 Teams
            </Link>
            <div className="flex items-center gap-2">
              <Link
                to={`/projections?team=${codeUpper}`}
                className="px-3 py-1.5 rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors"
              >
                {codeUpper} Projections
              </Link>
              <Link
                to={`/tradesimulator?a=${codeUpper}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-sm bg-navy-700 hover:bg-navy-800 text-xs font-semibold text-white transition-colors"
              >
                Simulate Trade with {codeUpper} &rarr;
              </Link>
            </div>
          </div>

          <div className="flex items-center gap-4 mb-5">
            <TeamLogo team={codeUpper} size={44} />
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                {teamMeta.division}
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-slate-900 tracking-tight leading-tight">
                {teamMeta.name}
              </h1>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pt-4 border-t border-slate-200/80">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                MLB Net Surplus
              </span>
              <span
                className={`text-2xl font-bold tabular-nums ${
                  totals.mlbSurplus >= 0 ? 'text-gain' : 'text-loss'
                }`}
              >
                {fmtM(totals.mlbSurplus, true)}
              </span>
              <span className="text-xs text-slate-500 block tabular-nums mt-0.5">
                {fmtM(totals.mlbPosSurplus)} positive assets
              </span>
            </div>

            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                MLB Control WAR
              </span>
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {totals.mlbWar.toFixed(1)}
              </span>
              <span className="text-xs text-slate-500 block tabular-nums mt-0.5">
                {mlbPlayers.length} ranked MLB players
              </span>
            </div>

            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                Controlled Payroll
              </span>
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {fmtM(totals.mlbSalary)}
              </span>
              <span className="text-xs text-slate-500 block mt-0.5">
                Remaining club-control cost
              </span>
            </div>

            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                Farm System Value
              </span>
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {fmtM(totals.farmValue)}
              </span>
              <span className="text-xs text-slate-500 block tabular-nums mt-0.5">
                {mergedProspects.length} rated prospects
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Content + Section Tabs */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <div className="flex items-center gap-1 border-b border-slate-200">
          {(
            [
              { id: 'mlb', label: `MLB Roster Assets (${mlbPlayers.length})` },
              { id: 'prospects', label: `Farm System (${mergedProspects.length})` },
              { id: 'trades', label: `Recent Trades (${tradesData?.trades.length ?? 0})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 text-[13px] font-semibold border-b-2 transition-colors -mb-px ${
                activeTab === tab.id
                  ? 'border-navy-700 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

      {/* Tab Content */}
      {activeTab === 'mlb' &&
        (mlbLoading && mlbPlayers.length === 0 ? (
          <TableSkeleton rows={10} cols={8} />
        ) : (
          <div className="bg-white rounded-sm border border-slate-200 shadow-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="pl-4 pr-2 py-2.5 text-right w-10">#</th>
                    <th className="px-3 py-2.5 text-left sticky left-0 z-10 bg-slate-50 shadow-[1px_0_0_rgba(0,0,0,0.06)]">
                      Player
                    </th>
                    <th className="px-3 py-2.5 text-left">Pos</th>
                    <th className="px-3 py-2.5 text-right">Age</th>
                    <th className="px-3 py-2.5 text-right">Ctrl</th>
                    <th className="px-3 py-2.5 text-right">Ctrl WAR</th>
                    <th className="px-3 py-2.5 text-right">Prod</th>
                    <th className="px-3 py-2.5 text-right">Salary</th>
                    <th className="px-3 pr-4 py-2.5 text-right">Surplus</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {mlbPlayers.map((p, idx) => {
                    const isEven = idx % 2 === 1;
                    const isNeg = p.trade_value < 0;
                    return (
                      <tr
                        key={p.fg_id || idx}
                        className={`group hover:bg-slate-50 ${isEven ? 'bg-paper/60' : 'bg-white'}`}
                      >
                        <td className="pl-4 pr-2 py-2 text-right font-mono text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td
                          className={`px-3 py-2 whitespace-nowrap sticky left-0 z-[1] shadow-[1px_0_0_rgba(0,0,0,0.06)] ${
                            isEven ? 'bg-paper/60' : 'bg-white'
                          } group-hover:bg-slate-50`}
                        >
                          <Link
                            to={`/players/${p.mlbam_id || p.fg_id}`}
                            className="font-semibold text-accent-blue hover:underline"
                          >
                            {p.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-slate-600">{p.position}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                          {p.age != null ? Math.round(p.age) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                          {p.is_prospect
                            ? p.fv
                              ? `FV ${p.fv}${p.top_100 ? ` · #${p.top_100}` : ''}`
                              : 'MiLB'
                            : p.years_control != null
                            ? `${p.years_control}y`
                            : '—'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-900">
                          {p.control_war != null ? p.control_war.toFixed(1) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                          {fmtM(p.control_production_value)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                          {fmtM(p.control_salary_cost)}
                        </td>
                        <td
                          className={`px-3 pr-4 py-2 text-right tabular-nums font-semibold ${
                            isNeg ? 'text-loss' : 'text-gain'
                          }`}
                        >
                          {fmtM(p.trade_value, true)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}

      {activeTab === 'prospects' &&
        ((hitProsLoading || pitProsLoading) && mergedProspects.length === 0 ? (
          <TableSkeleton rows={10} cols={7} />
        ) : (
          <div className="bg-white rounded-sm border border-slate-200 shadow-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="pl-4 pr-2 py-2.5 text-right w-10">#</th>
                    <th className="px-3 py-2.5 text-left sticky left-0 z-10 bg-slate-50 shadow-[1px_0_0_rgba(0,0,0,0.06)]">
                      Prospect
                    </th>
                    <th className="px-3 py-2.5 text-left">Pos</th>
                    <th className="px-3 py-2.5 text-left">Lvl</th>
                    <th className="px-3 py-2.5 text-right">Age</th>
                    <th className="px-3 py-2.5 text-right">FV</th>
                    <th className="px-3 py-2.5 text-right">T100</th>
                    <th className="px-3 pr-4 py-2.5 text-right">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {mergedProspects.map((pr, idx) => {
                    const isEven = idx % 2 === 1;
                    const href = pr.mlbam_id ? `/players/${pr.mlbam_id}` : `/prospects/${pr.id}`;
                    return (
                      <tr
                        key={`${pr.id}-${idx}`}
                        className={`group hover:bg-slate-50 ${isEven ? 'bg-paper/60' : 'bg-white'}`}
                      >
                        <td className="pl-4 pr-2 py-2 text-right font-mono text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td
                          className={`px-3 py-2 whitespace-nowrap sticky left-0 z-[1] shadow-[1px_0_0_rgba(0,0,0,0.06)] ${
                            isEven ? 'bg-paper/60' : 'bg-white'
                          } group-hover:bg-slate-50`}
                        >
                          <Link to={href} className="font-semibold text-accent-blue hover:underline">
                            {pr.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-slate-600">{pr.position}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                          {pr.level || '—'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                          {pr.age != null ? Math.floor(pr.age) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900 tabular-nums">
                          {pr.fv || '—'}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-500 tabular-nums">
                          {pr.top_100 ? `#${pr.top_100}` : '—'}
                        </td>
                        <td className="px-3 pr-4 py-2 text-right font-semibold text-slate-900 tabular-nums">
                          {fmtM(pr.trade_value)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}

      {activeTab === 'trades' &&
        (tradesLoading && !tradesData ? (
          <TableSkeleton rows={6} cols={4} />
        ) : (tradesData?.trades ?? []).length === 0 ? (
          <div className="bg-white rounded-sm border border-slate-200 p-10 text-center text-xs text-slate-400">
            No recent trades recorded for {teamMeta.name}.
          </div>
        ) : (
          <div className="bg-white rounded-sm border border-slate-200 shadow-card divide-y divide-slate-100">
            {(tradesData?.trades ?? []).map((t) => (
              <Link
                key={t.trade_id}
                to={`/trades/${t.trade_id}`}
                className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-slate-50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-mono text-slate-400 mb-0.5">{fmtDate(t.date)}</div>
                  <div className="text-xs font-medium text-slate-900 truncate">{t.description}</div>
                </div>
                <div className="text-right shrink-0 text-xs tabular-nums">
                  {t.winner && (
                    <span
                      className={`font-semibold ${
                        t.winner === codeUpper ? 'text-gain' : 'text-slate-600'
                      }`}
                    >
                      Edge: {t.winner}
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
};

const TeamHub = () => {
  const { teamCode } = useParams<{ teamCode?: string }>();
  if (!teamCode) return <TeamsDirectory />;
  return <TeamDetail key={teamCode.toUpperCase()} teamCode={teamCode} />;
};

export default TeamHub;
