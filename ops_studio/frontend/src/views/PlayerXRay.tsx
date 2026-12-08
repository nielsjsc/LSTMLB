import React, { useEffect, useState } from 'react';
import {
  Search,
  AlertTriangle,
  FileSpreadsheet,
  Layers,
  Cpu,
  Database,
  FileSignature,
  Loader2,
  ArrowRight,
} from 'lucide-react';
import { api, fmtMoney, PlayerSearchHit } from '../api';

interface Props {
  initialPlayerId: number | null;
  onEditOverride: (playerName: string) => void;
}

function DataTable({ rows, cols, emptyText }: { rows: any[]; cols: string[]; emptyText: string }) {
  if (!rows || rows.length === 0) {
    return <p className="text-xs text-slate-400 py-2">{emptyText}</p>;
  }
  const activeCols = cols.filter((c) => rows.some((r) => r[c] !== undefined && r[c] !== null));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11.5px] font-mono">
        <thead>
          <tr className="text-left text-slate-500 border-b border-slate-200 bg-slate-50/70">
            {activeCols.map((c) => (
              <th key={c} className="py-1.5 px-2 font-semibold whitespace-nowrap">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-slate-50">
              {activeCols.map((c) => (
                <td key={c} className="py-1.5 px-2 text-slate-800 whitespace-nowrap">
                  {r[c] === null || r[c] === undefined ? '—' : String(r[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PlayerXRay({ initialPlayerId, onEditOverride }: Props) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PlayerSearchHit[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(initialPlayerId);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialPlayerId) setSelectedId(initialPlayerId);
  }, [initialPlayerId]);

  useEffect(() => {
    if (!query.trim()) {
      setHits([]);
      return;
    }
    const timer = setTimeout(() => {
      api.searchPlayers(query).then((res) => setHits(res.results));
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!selectedId) return;
    setLoading(true);
    api
      .getPlayerXRay(selectedId)
      .then((res) => setData(res))
      .finally(() => setLoading(false));
  }, [selectedId]);

  const id = data?.identity;

  return (
    <div className="space-y-5">
      {/* Search Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[260px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search any player for 6-Layer X-Ray (e.g. Garrett Crochet, Roman Anthony, Bobby Witt Jr.)..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-[#0C2340] focus:outline-none text-sm text-slate-900"
            />
            {hits.length > 0 && (
              <div className="absolute z-30 left-0 right-0 mt-1.5 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden max-h-72 overflow-y-auto">
                {hits.map((h) => (
                  <button
                    key={h.mlbam_id}
                    onClick={() => {
                      setSelectedId(h.mlbam_id);
                      setQuery(h.name);
                      setHits([]);
                    }}
                    className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-slate-50 text-left text-xs border-b border-slate-100 last:border-0"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">{h.name}</span>
                      <span className="ml-2 text-slate-500">
                        {h.team || 'FA'} · {h.position || '—'} · Age {h.age ?? '—'}
                      </span>
                    </div>
                    <div className="font-mono font-semibold text-[#0C2340]">{fmtMoney(h.trade_value)}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400 font-medium">Quick inspect:</span>
            {[
              { label: 'Garrett Crochet', id: 676979 },
              { label: 'Roman Anthony', id: 701350 },
              { label: 'Bobby Witt Jr.', id: 677951 },
            ].map((q) => (
              <button
                key={q.id}
                onClick={() => {
                  setSelectedId(q.id);
                  setQuery(q.label);
                  setHits([]);
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-medium transition"
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading 6-layer lineage across CSVs, MiLB, Spotrac & SQLite...
        </div>
      )}

      {!loading && data && id && (
        <div className="space-y-5">
          {/* Layer 1: Identity Header */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-xl font-extrabold font-display text-[#0C2340]">{id.name}</h2>
                <span className="px-2.5 py-0.5 rounded-md bg-[#0C2340]/10 text-[#0C2340] text-xs font-mono font-bold">
                  {id.team || 'FA'} · {id.position || '—'}
                </span>
                <span className="text-xs text-slate-500 font-medium">Age {id.age ?? '—'}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-4 text-xs font-mono text-slate-500">
                <span>MLBAM: <strong className="text-slate-900">{id.mlbam_id}</strong></span>
                <span>IDfg: <strong className="text-slate-900">{id.fg_id ?? '—'}</strong></span>
                <span>Status: <strong className="text-slate-900">{id.status || '—'}</strong></span>
                <span>Control: <strong className="text-slate-900">{id.years_control ?? '—'}y (thru {id.control_through ?? '—'})</strong></span>
              </div>
            </div>

            <div className="flex items-center gap-5">
              <div className="text-right">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">ROS Trade Value</div>
                <div className={`text-2xl font-bold font-mono ${(id.trade_value ?? 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {fmtMoney(id.trade_value)}
                </div>
              </div>
              <button
                onClick={() => onEditOverride(id.name)}
                className="px-4 py-2 rounded-xl bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-900 text-xs font-bold flex items-center gap-1.5 transition"
              >
                <FileSignature className="w-3.5 h-3.5" /> Edit Contract Override <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {data.gap_warnings && data.gap_warnings.length > 0 && (
            <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 space-y-1">
              {data.gap_warnings.map((w: string, i: number) => (
                <div key={i} className="text-xs text-rose-800 flex items-center gap-2 font-semibold">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" /> {w}
                </div>
              ))}
            </div>
          )}

          {/* Layer 2: Raw Historic CSVs */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0C2340] flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-sky-600" /> Layer 2 · Raw Historic CSVs (`mlb_*_1950_2025_with_statcast.csv`)
            </h3>
            {data.historic.pitching.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-1.5">Pitching Actuals</div>
                <DataTable
                  rows={data.historic.pitching}
                  cols={['Season', 'Team', 'Age', 'G', 'GS', 'IP', 'ERA', 'FIP', 'K%', 'BB%', 'WAR', 'sc_ff_avg_speed']}
                  emptyText="No historic pitching rows."
                />
              </div>
            )}
            {data.historic.batting.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-1.5">Batting Actuals</div>
                <DataTable
                  rows={data.historic.batting}
                  cols={['Season', 'Team', 'Age', 'G', 'PA', 'HR', 'SB', 'BB%', 'K%', 'wOBA', 'wRC+', 'WAR']}
                  emptyText="No historic batting rows."
                />
              </div>
            )}
            {data.historic.fielding.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-1.5">Fielding Actuals</div>
                <DataTable
                  rows={data.historic.fielding}
                  cols={['Season', 'Team', 'Pos', 'G', 'Inn', 'OAA', 'Def', 'sc_total_runs', 'sc_range_runs', 'sc_arm_runs']}
                  emptyText="No historic fielding rows."
                />
              </div>
            )}
          </div>

          {/* Layer 3 & 4 */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#0C2340] flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-indigo-600" /> Layer 3 · MiLB & Statcast Feeds
              </h3>
              {data.feeds.milb_pitching.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-slate-700 mb-1">MiLB Pitching</div>
                  <DataTable
                    rows={data.feeds.milb_pitching}
                    cols={['season', 'level', 'team', 'age', 'ip', 'era', 'fip', 'xfip', 'whip', 'k_pct', 'bb_pct']}
                    emptyText="No MiLB pitching."
                  />
                </div>
              )}
              {data.feeds.milb_hitting.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-slate-700 mb-1">MiLB Hitting</div>
                  <DataTable
                    rows={data.feeds.milb_hitting}
                    cols={['season', 'level', 'team', 'age', 'pa', 'avg', 'obp', 'slg', 'iso', 'bb_pct', 'k_pct', 'wrc_plus']}
                    emptyText="No MiLB hitting."
                  />
                </div>
              )}
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-1">Statcast Expected Stats</div>
                <DataTable
                  rows={data.feeds.statcast_expected}
                  cols={['year', 'xba', 'xslg', 'xwoba', 'xera']}
                  emptyText="No Statcast expected stats."
                />
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#0C2340] flex items-center gap-1.5">
                <FileSignature className="w-4 h-4 text-amber-600" /> Layer 4 · Raw Spotrac vs. Contract Override
              </h3>
              {data.contracts.override && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-mono text-amber-900">
                  Active Override: {JSON.stringify(data.contracts.override)}
                </div>
              )}
              <DataTable
                rows={data.contracts.spotrac}
                cols={['Year', 'Team', 'Payroll', 'Status', 'Years_of_Service', 'payroll_annual', 'status']}
                emptyText="No raw Spotrac rows found for this player name."
              />
            </div>
          </div>

          {/* Layer 5 & 6 */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#0C2340] flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-violet-600" /> Layer 5 · Raw Model Predictions (`data/generated/pipeline/`)
              </h3>
              {data.predictions.pitching.length > 0 && (
                <DataTable
                  rows={data.predictions.pitching}
                  cols={['Year', 'Age', 'Role', 'FIP', 'ERA', 'K%', 'BB%', 'SIERA']}
                  emptyText="No pitcher predictions."
                />
              )}
              {data.predictions.batting.length > 0 && (
                <DataTable
                  rows={data.predictions.batting}
                  cols={['Year', 'Age', 'wOBA', 'wRC+', 'BB%', 'K%', 'AVG', 'OBP', 'SLG']}
                  emptyText="No batter predictions."
                />
              )}
              {data.predictions.fielding.length > 0 && (
                <DataTable
                  rows={data.predictions.fielding}
                  cols={['Year', 'Age', 'Pos', 'sc_total_runs/150', 'sc_range_runs/150', 'sc_arm_runs/150']}
                  emptyText="No fielding predictions."
                />
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#0C2340] flex items-center gap-1.5">
                <Database className="w-4 h-4 text-emerald-600" /> Layer 6 · Final SQLite DB (`longball_local.db` ROS)
              </h3>
              <DataTable
                rows={data.db_ros}
                cols={[
                  'year',
                  'age',
                  'team',
                  'position',
                  'status',
                  'g_bat',
                  'wrc_plus',
                  'def_value',
                  'war_bat',
                  'gs',
                  'ip',
                  'fip',
                  'war_pit',
                  'salary_cost',
                ]}
                emptyText="No ROS rows in DB."
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
