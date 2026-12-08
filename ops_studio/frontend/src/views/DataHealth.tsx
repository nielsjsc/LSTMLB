import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Loader2,
  Database,
  X,
} from 'lucide-react';
import { api } from '../api';

export default function DataHealth() {
  const [matrix, setMatrix] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [selectedCell, setSelectedCell] = useState<{ dataset: string; label: string; season: number } | null>(null);
  const [backupInfo, setBackupInfo] = useState<any>(null);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

  const [quality, setQuality] = useState<any>(null);
  const [runningQuality, setRunningQuality] = useState(false);

  async function loadMatrix() {
    setLoading(true);
    try {
      const data = await api.getHealthMatrix(2016);
      setMatrix(data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMatrix();
  }, []);

  async function openCell(dataset: string, label: string, season: number) {
    setSelectedCell({ dataset, label, season });
    setBackupInfo(null);
    setRestoreMsg(null);
    setLoadingBackups(true);
    try {
      const info = await api.getBackups(dataset, season);
      setBackupInfo(info);
    } finally {
      setLoadingBackups(false);
    }
  }

  async function handleRestore(backupPath: string, filename: string) {
    if (!backupInfo?.backup_dataset || !selectedCell) return;
    if (!window.confirm(`Restore ${selectedCell.label} season ${selectedCell.season} from ${filename} and rejoin Statcast?`)) {
      return;
    }
    setRestoring(filename);
    setRestoreMsg(null);
    try {
      const res = await api.restoreBackup(backupInfo.backup_dataset, selectedCell.season, backupPath, true);
      setRestoreMsg(
        `Restored ${res.dataset} ${res.season}: ${res.old_rows} -> ${res.new_rows} rows (${res.old_vol} -> ${res.new_vol} ${res.vol_col || ''}). Statcast rejoin: ${res.rejoin_ok ? 'OK' : 'FAILED'}.`
      );
      await loadMatrix();
      await openCell(selectedCell.dataset, selectedCell.label, selectedCell.season);
    } catch (e: any) {
      setRestoreMsg(`Restore failed: ${e.message}`);
    } finally {
      setRestoring(null);
    }
  }

  async function handleRunQuality() {
    setRunningQuality(true);
    try {
      const res = await api.runQualitySuite();
      setQuality(res);
    } finally {
      setRunningQuality(false);
    }
  }

  function cellStyle(status: string) {
    if (status === 'healthy') return 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200 hover:border-emerald-400';
    if (status === 'in_season') return 'bg-sky-500/15 border-sky-500/30 text-sky-200 hover:border-sky-400';
    if (status === 'anomaly' || status === 'missing') return 'bg-rose-500/20 border-rose-500/50 text-rose-200 hover:border-rose-400 ring-1 ring-rose-500/30';
    return 'bg-slate-900 border-slate-800 text-slate-600';
  }

  return (
    <div className="space-y-5">
      {/* Anomaly Banner */}
      {matrix && matrix.anomalies.length > 0 ? (
        <div className="rounded-xl border border-rose-500/50 bg-rose-950/30 p-4">
          <div className="flex items-center gap-2 text-rose-300 font-semibold text-sm mb-2">
            <AlertTriangle className="w-4 h-4" />
            {matrix.anomalies.length} Dataset Completeness Anomal{matrix.anomalies.length === 1 ? 'y' : 'ies'} Detected
          </div>
          <div className="flex flex-wrap gap-2">
            {matrix.anomalies.map((a: any, i: number) => (
              <button
                key={i}
                onClick={() => openCell(a.dataset, a.label, a.season)}
                className="px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/40 text-xs text-rose-100 hover:bg-rose-500/30 transition"
              >
                {a.label} · <strong>{a.season}</strong> ({a.rows} rows{a.vol !== null ? `, ${a.vol.toLocaleString()} ${a.vol_col}` : ''}) — Inspect Backups →
              </button>
            ))}
          </div>
        </div>
      ) : matrix ? (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-emerald-300 text-xs font-medium">
            <ShieldCheck className="w-4 h-4" />
            All completed MLB, Statcast, and MiLB seasons pass completeness thresholds (2018–{matrix.years[matrix.years.length - 1] - 1}).
          </div>
          <button
            onClick={loadMatrix}
            className="text-xs text-slate-300 hover:text-white flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      ) : null}

      {/* Season Completeness Heatmap */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Database className="w-4 h-4 text-sky-400" /> Season Completeness Heatmap (Click any cell to diff & restore backups)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Tracks row counts and total PA / IP / Inn per season across all canonical CSVs.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px]">
            <span className="flex items-center gap-1.5 text-emerald-300"><span className="w-2.5 h-2.5 rounded bg-emerald-500/40 border border-emerald-400" /> Healthy</span>
            <span className="flex items-center gap-1.5 text-sky-300"><span className="w-2.5 h-2.5 rounded bg-sky-500/40 border border-sky-400" /> In-Season</span>
            <span className="flex items-center gap-1.5 text-rose-300"><span className="w-2.5 h-2.5 rounded bg-rose-500/40 border border-rose-400" /> Anomaly</span>
          </div>
        </div>

        {loading || !matrix ? (
          <div className="py-12 flex items-center justify-center text-slate-400 text-xs gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Scanning historic CSVs & Statcast datasets...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-separate border-spacing-1">
              <thead>
                <tr>
                  <th className="text-left text-slate-400 font-medium px-2 py-1 min-w-[200px]">Dataset</th>
                  {matrix.years.map((y: number) => (
                    <th key={y} className="text-center font-mono text-slate-400 px-1.5 py-1">
                      {y}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.datasets.map((ds: any) => (
                  <tr key={ds.key}>
                    <td className="px-2 py-1.5 text-slate-200 font-medium">
                      <div>{ds.label}</div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {ds.meta?.exists ? `${ds.meta.size_mb} MB · ${ds.meta.updated_at}` : 'Missing'}
                      </div>
                    </td>
                    {matrix.years.map((y: number) => {
                      const c = ds.cells[String(y)];
                      return (
                        <td key={y} className="p-0">
                          <button
                            onClick={() => openCell(ds.key, ds.label, y)}
                            className={`w-full rounded-lg border px-1.5 py-1.5 text-center transition ${cellStyle(c.status)}`}
                          >
                            <div className="font-mono font-semibold text-[11px]">
                              {c.rows > 0 ? c.rows.toLocaleString() : '—'}
                            </div>
                            {c.vol !== null && c.vol > 0 && (
                              <div className="font-mono text-[9px] opacity-75">
                                {c.vol >= 1000 ? `${(c.vol / 1000).toFixed(1)}k` : Math.round(c.vol)} {c.vol_col}
                              </div>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Backup Diff & Restore Drawer */}
      {selectedCell && (
        <div className="rounded-xl border border-sky-500/40 bg-slate-900/90 p-4 shadow-xl">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Backup Time-Machine · {selectedCell.label} ({selectedCell.season})
              </h3>
              {backupInfo?.supported && (
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  Current: {backupInfo.current_rows.toLocaleString()} rows · {backupInfo.current_vol.toLocaleString()} {backupInfo.vol_col}
                </p>
              )}
            </div>
            <button onClick={() => setSelectedCell(null)} className="text-slate-400 hover:text-white p-1">
              <X className="w-4 h-4" />
            </button>
          </div>

          {restoreMsg && (
            <div className="mb-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              {restoreMsg}
            </div>
          )}

          {loadingBackups ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" /> Diffing timestamped backups...
            </div>
          ) : !backupInfo?.supported ? (
            <p className="text-xs text-slate-400">
              Season-level backup restore is enabled for MLB Batting, Pitching, and Fielding historic CSVs.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 border-b border-slate-800">
                    <th className="py-2 pr-3">Backup Snapshot</th>
                    <th className="py-2 pr-3">Rows (Δ)</th>
                    <th className="py-2 pr-3">{backupInfo.vol_col} (Δ)</th>
                    <th className="py-2 pr-3">Missing Players in Current</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {backupInfo.backups.map((b: any) => (
                    <tr key={b.filename} className="hover:bg-slate-800/40">
                      <td className="py-2 pr-3">
                        <div className="font-mono text-slate-200">{b.filename}</div>
                        <div className="text-[10px] text-slate-500">{b.timestamp} · {b.size_mb} MB</div>
                      </td>
                      <td className="py-2 pr-3 font-mono">
                        {b.rows.toLocaleString()}{' '}
                        <span className={b.row_delta > 0 ? 'text-emerald-400' : b.row_delta < 0 ? 'text-rose-400' : 'text-slate-500'}>
                          ({b.row_delta >= 0 ? '+' : ''}{b.row_delta})
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono">
                        {b.vol.toLocaleString()}{' '}
                        <span className={b.vol_delta > 0 ? 'text-emerald-400' : b.vol_delta < 0 ? 'text-rose-400' : 'text-slate-500'}>
                          ({b.vol_delta >= 0 ? '+' : ''}{b.vol_delta.toLocaleString()})
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-300 max-w-xs truncate">
                        {b.missing_players_count > 0
                          ? `+${b.missing_players_count}: ${b.sample_missing_players.join(', ')}`
                          : 'None'}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          onClick={() => handleRestore(b.path, b.filename)}
                          disabled={restoring !== null}
                          className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-40"
                        >
                          {restoring === b.filename ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                          Restore
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Quality Gate & 9 Unit Tests Panel */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" /> Data-Quality Gate & V2 Valuation Unit Tests
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Runs `validate_data_quality --strict` on `longball_local.db` + all 9 `TestV2ValuationSuite` invariant tests.
            </p>
          </div>
          <button
            onClick={handleRunQuality}
            disabled={runningQuality}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            {runningQuality ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            Run Full Quality Suite
          </button>
        </div>

        {quality && (
          <div className="space-y-3 mt-3 pt-3 border-t border-slate-800">
            <div className="flex items-center gap-3 text-xs">
              <span
                className={`px-2.5 py-1 rounded-full font-semibold ${
                  quality.passed ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {quality.passed ? 'ALL CHECKS PASSED' : 'ISSUES FOUND'}
              </span>
              <span className="text-slate-400">
                Gate Errors: <strong className="text-slate-200">{quality.gate_errors.length}</strong> · Warnings:{' '}
                <strong className="text-slate-200">{quality.gate_warnings.length}</strong> · Unit Tests:{' '}
                <strong className="text-slate-200">
                  {quality.unit_tests.filter((t: any) => t.status === 'pass').length}/{quality.unit_tests_count}
                </strong>
              </span>
            </div>

            {quality.gate_errors.length > 0 && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 space-y-1 text-xs text-rose-200">
                {quality.gate_errors.map((e: string, i: number) => (
                  <div key={i}>• {e}</div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {quality.unit_tests.map((tc: any, i: number) => (
                <div
                  key={i}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 flex items-center gap-2 text-xs"
                >
                  {tc.status === 'pass' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  )}
                  <span className="font-mono text-[11px] text-slate-300 truncate" title={tc.name}>
                    {tc.name.split(' ')[0]}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
