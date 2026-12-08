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
    if (status === 'healthy') return 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:border-emerald-400';
    if (status === 'in_season') return 'bg-sky-50 border-sky-200 text-sky-900 hover:border-sky-400';
    if (status === 'anomaly' || status === 'missing') return 'bg-rose-50 border-rose-300 text-rose-900 hover:border-rose-500 ring-1 ring-rose-200';
    return 'bg-slate-50 border-slate-200 text-slate-400';
  }

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      {matrix && matrix.anomalies.length > 0 ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 shadow-xs">
          <div className="flex items-center gap-2 text-rose-800 font-bold text-sm mb-2">
            <AlertTriangle className="w-4 h-4 text-rose-600" />
            {matrix.anomalies.length} Dataset Completeness Anomal{matrix.anomalies.length === 1 ? 'y' : 'ies'} Detected
          </div>
          <div className="flex flex-wrap gap-2">
            {matrix.anomalies.map((a: any, i: number) => (
              <button
                key={i}
                onClick={() => openCell(a.dataset, a.label, a.season)}
                className="px-3 py-1.5 rounded-lg bg-white border border-rose-300 text-xs text-rose-800 hover:bg-rose-100 transition font-medium"
              >
                {a.label} · <strong>{a.season}</strong> ({a.rows} rows{a.vol !== null ? `, ${a.vol.toLocaleString()} ${a.vol_col}` : ''}) — Inspect Backups →
              </button>
            ))}
          </div>
        </div>
      ) : matrix ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-emerald-800 text-xs font-semibold">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            All completed MLB, Statcast, and MiLB seasons pass completeness thresholds (2018–{matrix.years[matrix.years.length - 1] - 1}).
          </div>
          <button
            onClick={loadMatrix}
            className="text-xs font-semibold text-emerald-800 hover:text-emerald-950 flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      ) : null}

      {/* Season Completeness Heatmap */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-bold text-[#0C2340] flex items-center gap-2">
              <Database className="w-4 h-4 text-[#0C2340]" /> Season Completeness Heatmap
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any season cell to inspect team coverage, diff timestamped backups, or restore a season in 1 click.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-medium">
            <span className="flex items-center gap-1.5 text-emerald-700"><span className="w-2.5 h-2.5 rounded bg-emerald-100 border border-emerald-300" /> Healthy</span>
            <span className="flex items-center gap-1.5 text-sky-700"><span className="w-2.5 h-2.5 rounded bg-sky-100 border border-sky-300" /> In-Season</span>
            <span className="flex items-center gap-1.5 text-rose-700"><span className="w-2.5 h-2.5 rounded bg-rose-100 border border-rose-300" /> Anomaly</span>
          </div>
        </div>

        {loading || !matrix ? (
          <div className="py-12 flex items-center justify-center text-slate-500 text-xs gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Scanning historic CSVs & Statcast datasets...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-separate border-spacing-1.5">
              <thead>
                <tr>
                  <th className="text-left text-slate-500 font-semibold px-2 py-1 min-w-[210px]">Dataset</th>
                  {matrix.years.map((y: number) => (
                    <th key={y} className="text-center font-mono font-semibold text-slate-600 px-1.5 py-1">
                      {y}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.datasets.map((ds: any) => (
                  <tr key={ds.key}>
                    <td className="px-2 py-1.5 text-slate-900 font-semibold">
                      <div>{ds.label}</div>
                      <div className="text-[10px] font-mono font-normal text-slate-400">
                        {ds.meta?.exists ? `${ds.meta.size_mb} MB · ${ds.meta.updated_at}` : 'Missing'}
                      </div>
                    </td>
                    {matrix.years.map((y: number) => {
                      const c = ds.cells[String(y)];
                      return (
                        <td key={y} className="p-0">
                          <button
                            onClick={() => openCell(ds.key, ds.label, y)}
                            className={`w-full rounded-xl border px-1.5 py-2 text-center transition ${cellStyle(c.status)}`}
                          >
                            <div className="font-mono font-bold text-[11px]">
                              {c.rows > 0 ? c.rows.toLocaleString() : '—'}
                            </div>
                            {c.vol !== null && c.vol > 0 && (
                              <div className="font-mono text-[9.5px] opacity-75">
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
        <div className="rounded-2xl border border-[#0C2340]/25 bg-white p-5 shadow-md">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#0C2340]">
                Backup Time-Machine · {selectedCell.label} ({selectedCell.season})
              </h3>
              {backupInfo?.supported && (
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  Current: {backupInfo.current_rows.toLocaleString()} rows · {backupInfo.current_vol.toLocaleString()} {backupInfo.vol_col}
                </p>
              )}
            </div>
            <button onClick={() => setSelectedCell(null)} className="text-slate-400 hover:text-slate-700 p-1">
              <X className="w-4 h-4" />
            </button>
          </div>

          {restoreMsg && (
            <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 font-medium">
              {restoreMsg}
            </div>
          )}

          {loadingBackups ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Diffing timestamped backups...
            </div>
          ) : !backupInfo?.supported ? (
            <p className="text-xs text-slate-500">
              Season-level backup restore is enabled for MLB Batting, Pitching, and Fielding historic CSVs.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-3 font-semibold">Backup Snapshot</th>
                    <th className="py-2 pr-3 font-semibold">Rows (Δ)</th>
                    <th className="py-2 pr-3 font-semibold">{backupInfo.vol_col} (Δ)</th>
                    <th className="py-2 pr-3 font-semibold">Missing Players in Current</th>
                    <th className="py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {backupInfo.backups.map((b: any) => (
                    <tr key={b.filename} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3">
                        <div className="font-mono font-medium text-slate-800">{b.filename}</div>
                        <div className="text-[10px] text-slate-400">{b.timestamp} · {b.size_mb} MB</div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono">
                        {b.rows.toLocaleString()}{' '}
                        <span className={b.row_delta > 0 ? 'text-emerald-700 font-semibold' : b.row_delta < 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}>
                          ({b.row_delta >= 0 ? '+' : ''}{b.row_delta})
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono">
                        {b.vol.toLocaleString()}{' '}
                        <span className={b.vol_delta > 0 ? 'text-emerald-700 font-semibold' : b.vol_delta < 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}>
                          ({b.vol_delta >= 0 ? '+' : ''}{b.vol_delta.toLocaleString()})
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600 max-w-xs truncate">
                        {b.missing_players_count > 0
                          ? `+${b.missing_players_count}: ${b.sample_missing_players.join(', ')}`
                          : 'None'}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          onClick={() => handleRestore(b.path, b.filename)}
                          disabled={restoring !== null}
                          className="px-3 py-1.5 rounded-lg bg-[#0C2340] hover:bg-[#163A5F] text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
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
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-bold text-[#0C2340] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> Data-Quality Gate & V2 Valuation Unit Tests
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Runs strict DB invariants on `longball_local.db` + all 9 valuation unit tests.
            </p>
          </div>
          <button
            onClick={handleRunQuality}
            disabled={runningQuality}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-50"
          >
            {runningQuality ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            Run Full Quality Suite
          </button>
        </div>

        {quality && (
          <div className="space-y-3 mt-4 pt-4 border-t border-slate-100">
            <div className="flex items-center gap-3 text-xs">
              <span
                className={`px-2.5 py-1 rounded-full font-bold ${
                  quality.passed ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                }`}
              >
                {quality.passed ? 'ALL CHECKS PASSED' : 'ISSUES FOUND'}
              </span>
              <span className="text-slate-600">
                Gate Errors: <strong className="text-slate-900">{quality.gate_errors.length}</strong> · Warnings:{' '}
                <strong className="text-slate-900">{quality.gate_warnings.length}</strong> · Unit Tests:{' '}
                <strong className="text-slate-900">
                  {quality.unit_tests.filter((t: any) => t.status === 'pass').length}/{quality.unit_tests_count}
                </strong>
              </span>
            </div>

            {quality.gate_errors.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 space-y-1 text-xs text-rose-800">
                {quality.gate_errors.map((e: string, i: number) => (
                  <div key={i}>• {e}</div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {quality.unit_tests.map((tc: any, i: number) => (
                <div
                  key={i}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex items-center gap-2 text-xs"
                >
                  {tc.status === 'pass' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  )}
                  <span className="font-mono text-[11px] text-slate-700 truncate" title={tc.name}>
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
