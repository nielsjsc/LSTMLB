import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTradeValues, useProspects, usePastTrades } from '../../hooks/useApi';
import { teamDivisions } from '../../config/teams';
import { getTeamColors } from '../../utils/teamColors';
import { PROSPECT_DEFAULT_YEAR } from '../../config';
import TableSkeleton from '../../components/TableSkeleton';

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
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 tracking-tight font-display">
          MLB Teams
        </h1>
        <p className="text-xs text-gray-500 mt-1">
          Select a team to view its MLB trade assets, payroll commitments, farm system, and recent trades.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {DIVISIONS.map((div) => {
          const clubs = Object.entries(teamDivisions)
            .filter(([, info]) => info.division === div)
            .sort((a, b) => a[1].name.localeCompare(b[1].name));
          return (
            <div
              key={div}
              className="bg-white rounded-md border border-gray-200 shadow-card overflow-hidden"
            >
              <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-200">
                <h2 className="text-xs font-bold uppercase tracking-wider text-gray-800 font-display">
                  {div}
                </h2>
              </div>
              <div className="divide-y divide-gray-100">
                {clubs.map(([code, info]) => {
                  const colors = getTeamColors(code);
                  return (
                    <Link
                      key={code}
                      to={`/teams/${code.toUpperCase()}`}
                      className="flex items-center justify-between px-4 py-2.5 hover:bg-gray-50 transition-colors group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: colors.primary }}
                        />
                        <span className="text-xs font-mono font-bold text-gray-500 w-9 shrink-0">
                          {code.toUpperCase()}
                        </span>
                        <span className="text-xs font-semibold text-gray-900 group-hover:text-accent-blue truncate">
                          {info.name}
                        </span>
                      </div>
                      <span className="text-xs text-gray-300 group-hover:text-gray-500">&rarr;</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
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
        <h1 className="text-xl font-bold text-gray-900 font-display mb-2">
          Team &ldquo;{codeUpper}&rdquo; not found
        </h1>
        <Link to="/teams" className="text-xs font-semibold text-accent-blue hover:underline">
          &larr; Browse all 30 MLB teams
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Top breadcrumb + Simulator CTA */}
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/teams"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-900 transition-colors"
        >
          &larr; All 30 Teams
        </Link>
        <div className="flex items-center gap-2">
          <Link
            to={`/projections?team=${codeUpper}`}
            className="px-3 py-1.5 rounded border border-gray-200 bg-white hover:bg-gray-50 text-xs font-medium text-gray-700 transition-colors"
          >
            {codeUpper} Projections
          </Link>
          <Link
            to={`/tradesimulator?a=${codeUpper}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-navy-700 hover:bg-navy-800 text-xs font-semibold text-white shadow-sm transition-colors"
          >
            Simulate Trade with {codeUpper} &rarr;
          </Link>
        </div>
      </div>

      {/* Club Header Card */}
      <div className="bg-white rounded-md border border-gray-200 shadow-card overflow-hidden">
        <div className="h-1.5 w-full" style={{ backgroundColor: colors.primary }} />
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span
              className="px-2 py-0.5 rounded text-xs font-mono font-bold text-white"
              style={{ backgroundColor: colors.primary }}
            >
              {codeUpper}
            </span>
            <span className="text-xs font-semibold text-gray-500">{teamMeta.division}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-gray-900 tracking-tight mb-4">
            {teamMeta.name}
          </h1>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-gray-100">
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 block">
                MLB Net Surplus
              </span>
              <span
                className={`text-xl sm:text-2xl font-bold tabular-nums ${
                  totals.mlbSurplus >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {fmtM(totals.mlbSurplus, true)}
              </span>
              <span className="text-[11px] text-gray-400 block tabular-nums mt-0.5">
                {fmtM(totals.mlbPosSurplus)} positive assets
              </span>
            </div>

            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 block">
                MLB Control WAR
              </span>
              <span className="text-xl sm:text-2xl font-bold text-gray-900 tabular-nums">
                {totals.mlbWar.toFixed(1)}
              </span>
              <span className="text-[11px] text-gray-400 block tabular-nums mt-0.5">
                {mlbPlayers.length} ranked MLB players
              </span>
            </div>

            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 block">
                Controlled Payroll
              </span>
              <span className="text-xl sm:text-2xl font-bold text-gray-800 tabular-nums">
                {fmtM(totals.mlbSalary)}
              </span>
              <span className="text-[11px] text-gray-400 block mt-0.5">
                Remaining club-control cost
              </span>
            </div>

            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 block">
                Farm System Value
              </span>
              <span className="text-xl sm:text-2xl font-bold text-indigo-700 tabular-nums">
                {fmtM(totals.farmValue)}
              </span>
              <span className="text-[11px] text-gray-400 block tabular-nums mt-0.5">
                {mergedProspects.length} rated prospects
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex items-center gap-1 border-b border-gray-200">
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
            className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors -mb-px ${
              activeTab === tab.id
                ? 'border-navy-700 text-gray-900'
                : 'border-transparent text-gray-500 hover:text-gray-800'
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
          <div className="bg-white rounded-md border border-gray-200 shadow-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 text-[10px] uppercase tracking-wider text-gray-500">
                    <th className="pl-4 pr-2 py-2.5 text-right w-10">#</th>
                    <th className="px-3 py-2.5 text-left sticky left-0 z-10 bg-gray-50 shadow-[1px_0_0_rgba(0,0,0,0.06)]">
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
                <tbody className="divide-y divide-gray-100">
                  {mlbPlayers.map((p, idx) => {
                    const isEven = idx % 2 === 1;
                    const isNeg = p.trade_value < 0;
                    return (
                      <tr
                        key={p.fg_id || idx}
                        className={`group hover:bg-gray-50 ${isEven ? 'bg-[#FAF9F6]' : 'bg-white'}`}
                      >
                        <td className="pl-4 pr-2 py-2 text-right font-mono text-gray-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td
                          className={`px-3 py-2 whitespace-nowrap sticky left-0 z-[1] shadow-[1px_0_0_rgba(0,0,0,0.06)] ${
                            isEven ? 'bg-[#FAF9F6]' : 'bg-white'
                          } group-hover:bg-gray-50`}
                        >
                          <Link
                            to={`/players/${p.mlbam_id || p.fg_id}`}
                            className="font-semibold text-accent-blue hover:underline"
                          >
                            {p.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-gray-600">{p.position}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-600">
                          {p.age != null ? Math.round(p.age) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-600">
                          {p.years_control}y
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium text-gray-900">
                          {p.control_war.toFixed(1)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-700">
                          {fmtM(p.control_production_value)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-600">
                          {fmtM(p.control_salary_cost)}
                        </td>
                        <td
                          className={`px-3 pr-4 py-2 text-right tabular-nums font-semibold ${
                            isNeg ? 'text-red-700' : 'text-emerald-700'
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
          <div className="bg-white rounded-md border border-gray-200 shadow-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 text-[10px] uppercase tracking-wider text-gray-500">
                    <th className="pl-4 pr-2 py-2.5 text-right w-10">#</th>
                    <th className="px-3 py-2.5 text-left sticky left-0 z-10 bg-gray-50 shadow-[1px_0_0_rgba(0,0,0,0.06)]">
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
                <tbody className="divide-y divide-gray-100">
                  {mergedProspects.map((pr, idx) => {
                    const isEven = idx % 2 === 1;
                    const href = pr.mlbam_id ? `/players/${pr.mlbam_id}` : `/prospects/${pr.id}`;
                    return (
                      <tr
                        key={`${pr.id}-${idx}`}
                        className={`group hover:bg-gray-50 ${isEven ? 'bg-[#FAF9F6]' : 'bg-white'}`}
                      >
                        <td className="pl-4 pr-2 py-2 text-right font-mono text-gray-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td
                          className={`px-3 py-2 whitespace-nowrap sticky left-0 z-[1] shadow-[1px_0_0_rgba(0,0,0,0.06)] ${
                            isEven ? 'bg-[#FAF9F6]' : 'bg-white'
                          } group-hover:bg-gray-50`}
                        >
                          <Link to={href} className="font-semibold text-accent-blue hover:underline">
                            {pr.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-gray-600">{pr.position}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-gray-500">
                          {pr.level || '—'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-600">
                          {pr.age != null ? Math.floor(pr.age) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-gray-900 tabular-nums">
                          {pr.fv || '—'}
                        </td>
                        <td className="px-3 py-2 text-right text-gray-500 tabular-nums">
                          {pr.top_100 ? `#${pr.top_100}` : '—'}
                        </td>
                        <td className="px-3 pr-4 py-2 text-right font-semibold text-gray-900 tabular-nums">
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
          <div className="bg-white rounded-md border border-gray-200 p-10 text-center text-xs text-gray-400">
            No recent trades recorded for {teamMeta.name}.
          </div>
        ) : (
          <div className="bg-white rounded-md border border-gray-200 shadow-card divide-y divide-gray-100">
            {(tradesData?.trades ?? []).map((t) => (
              <Link
                key={t.trade_id}
                to={`/trades/${t.trade_id}`}
                className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-gray-50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-mono text-gray-400 mb-0.5">{fmtDate(t.date)}</div>
                  <div className="text-xs font-medium text-gray-900 truncate">{t.description}</div>
                </div>
                <div className="text-right shrink-0 text-xs tabular-nums">
                  {t.winner && (
                    <span
                      className={`font-semibold ${
                        t.winner === codeUpper ? 'text-emerald-700' : 'text-gray-600'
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
  );
};

const TeamHub = () => {
  const { teamCode } = useParams<{ teamCode?: string }>();
  if (!teamCode) return <TeamsDirectory />;
  return <TeamDetail key={teamCode.toUpperCase()} teamCode={teamCode} />;
};

export default TeamHub;
