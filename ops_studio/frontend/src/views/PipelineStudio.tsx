import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Square,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  Sliders,
  Terminal,
  History,
  Sparkles,
  TrendingUp,
  TrendingDown,
  Search,
  Check,
  AlertTriangle,
} from 'lucide-react';
import { api, LogEntry, PresetSpec, RunSummary, StageSpec, TaskSpec, TaskState } from '../api';

interface Props {
  onJumpToPlayer: (mlbamId: number) => void;
  onRunFinished: () => void;
  externalRunId?: string | null;
}

const STAGE_ACCENT: Record<string, string> = {
  sky: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  indigo: 'border-indigo-500/40 bg-indigo-500/10 text-indigo-300',
  violet: 'border-violet-500/40 bg-violet-500/10 text-violet-300',
  amber: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  emerald: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  rose: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
};

export default function PipelineStudio({ onJumpToPlayer, onRunFinished, externalRunId }: Props) {
  const [stages, setStages] = useState<StageSpec[]>([]);
  const [tasks, setTasks] = useState<TaskSpec[]>([]);
  const [presets, setPresets] = useState<PresetSpec[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activePresetLabel, setActivePresetLabel] = useState<string>('Daily Full Refresh');

  // Run parameters
  const [cutoffYear, setCutoffYear] = useState<number>(new Date().getFullYear());
  const [incrementalDays, setIncrementalDays] = useState<number>(3);
  const [parallelScrape, setParallelScrape] = useState<boolean>(true);
  const [forceMerge, setForceMerge] = useState<boolean>(false);
  const [failFast, setFailFast] = useState<boolean>(true);
  const [showUtility, setShowUtility] = useState<boolean>(false);

  // Active / viewed run state
  const [currentRun, setCurrentRun] = useState<RunSummary | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<string>('');
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'WARN' | 'ERROR'>('ALL');
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [history, setHistory] = useState<RunSummary[]>([]);
  const [showHistory, setShowHistory] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const logEndRef = useRef<HTMLDivElement>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    api.getTasks().then((res) => {
      setStages(res.stages);
      setTasks(res.tasks);
      setPresets(res.presets);
      if (res.presets.length > 0) {
        setSelected(new Set(res.presets[0].tasks));
        setActivePresetLabel(res.presets[0].label);
      }
    });
    api.getRunHistory().then((res) => setHistory(res.runs));
    api.getOverview().then((ov) => {
      if (ov.active_run) {
        attachStream(ov.active_run.run_id);
      }
    });
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (externalRunId) {
      attachStream(externalRunId);
    }
  }, [externalRunId]);

  useEffect(() => {
    if (autoScroll && logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, autoScroll]);

  function attachStream(runId: string) {
    eventSourceRef.current?.close();
    setLogs([]);
    const es = new EventSource(`/api/runs/${runId}/stream`);
    eventSourceRef.current = es;

    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'snapshot') {
          setCurrentRun(msg.data);
        } else if (msg.type === 'log') {
          setLogs((prev) => [...prev.slice(-2500), msg.data]);
        } else if (msg.type === 'task_state') {
          const updated: TaskState = msg.data;
          setCurrentRun((prev) =>
            prev
              ? {
                  ...prev,
                  tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)),
                }
              : prev
          );
        } else if (msg.type === 'run_diff') {
          setCurrentRun((prev) => (prev ? { ...prev, diff: msg.data } : prev));
        } else if (msg.type === 'run_complete') {
          setCurrentRun(msg.data);
          es.close();
          api.getRunHistory().then((r) => setHistory(r.runs));
          onRunFinished();
        }
      } catch {
        // ignore parse issues
      }
    };
    es.onerror = () => {
      es.close();
    };
  }

  function toggleTask(id: string) {
    setActivePresetLabel('Custom Selection');
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleStage(stageId: string) {
    const stageTasks = tasks.filter((t) => t.stage === stageId && (showUtility || t.category !== 'utility'));
    const allSelected = stageTasks.every((t) => selected.has(t.id));
    setActivePresetLabel('Custom Selection');
    setSelected((prev) => {
      const next = new Set(prev);
      stageTasks.forEach((t) => {
        if (allSelected) next.delete(t.id);
        else next.add(t.id);
      });
      return next;
    });
  }

  function applyPreset(preset: PresetSpec) {
    setSelected(new Set(preset.tasks));
    setActivePresetLabel(preset.label);
  }

  async function handleStartRun() {
    setErrorMsg(null);
    if (selected.size === 0) {
      setErrorMsg('Select at least one task node on the canvas.');
      return;
    }
    try {
      const run = await api.startRun(
        Array.from(selected),
        {
          cutoff_year: cutoffYear,
          incremental_days: incrementalDays,
          parallel_scrape: parallelScrape,
          force_merge: forceMerge,
          fail_fast: failFast,
          strict_quality_gate: true,
        },
        activePresetLabel
      );
      setCurrentRun(run);
      attachStream(run.run_id);
    } catch (e: any) {
      setErrorMsg(e.message || 'Failed to launch run');
    }
  }

  async function handleCancel() {
    if (!currentRun) return;
    await api.cancelRun(currentRun.run_id);
  }

  const runStateMap = useMemo(() => {
    const m: Record<string, TaskState> = {};
    currentRun?.tasks.forEach((t) => (m[t.id] = t));
    return m;
  }, [currentRun]);

  const estTotalSec = useMemo(() => {
    return tasks.filter((t) => selected.has(t.id)).reduce((acc, t) => acc + t.est_seconds, 0);
  }, [tasks, selected]);

  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      if (levelFilter === 'ERROR' && l.level !== 'ERROR') return false;
      if (levelFilter === 'WARN' && l.level === 'INFO') return false;
      if (logFilter && !`${l.task_id} ${l.message}`.toLowerCase().includes(logFilter.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [logs, logFilter, levelFilter]);

  const isRunning = currentRun?.status === 'running';

  return (
    <div className="space-y-5">
      {/* Top Action & Preset Bar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 mr-1 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-sky-400" /> Presets
            </span>
            {presets.map((p) => (
              <button
                key={p.id}
                onClick={() => applyPreset(p)}
                disabled={isRunning}
                title={p.description}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all border ${
                  activePresetLabel === p.label
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200 shadow-sm shadow-sky-500/20'
                    : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:border-slate-500 hover:text-white'
                } disabled:opacity-40`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setShowHistory((v) => !v)}
              className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-800 border border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 flex items-center gap-1.5"
            >
              <History className="w-3.5 h-3.5" /> History ({history.length})
            </button>
            {isRunning ? (
              <button
                onClick={handleCancel}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-1.5 shadow-lg shadow-rose-600/25"
              >
                <Square className="w-3.5 h-3.5 fill-current" /> Stop Run
              </button>
            ) : (
              <button
                onClick={handleStartRun}
                disabled={selected.size === 0}
                className="px-5 py-2 rounded-lg text-xs font-semibold bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white flex items-center gap-2 shadow-lg shadow-sky-500/25 disabled:opacity-40"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Run {selected.size} Task{selected.size === 1 ? '' : 's'}
                <span className="text-[11px] font-mono opacity-80">
                  (~{estTotalSec >= 60 ? `${Math.round(estTotalSec / 60)}m` : `${estTotalSec}s`})
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Inline Parameter Controls */}
        <div className="mt-3.5 pt-3.5 border-t border-slate-800/90 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-300">
          <span className="flex items-center gap-1.5 text-slate-400 font-medium">
            <Sliders className="w-3.5 h-3.5" /> Run Parameters:
          </span>
          <label className="flex items-center gap-1.5">
            <span className="text-slate-400">Cutoff Year</span>
            <input
              type="number"
              value={cutoffYear}
              onChange={(e) => setCutoffYear(Number(e.target.value))}
              className="w-20 rounded-md bg-slate-950 border border-slate-700 px-2 py-1 text-xs font-mono text-white"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-slate-400">Spotrac Days</span>
            <input
              type="number"
              min={1}
              max={30}
              value={incrementalDays}
              onChange={(e) => setIncrementalDays(Number(e.target.value))}
              className="w-16 rounded-md bg-slate-950 border border-slate-700 px-2 py-1 text-xs font-mono text-white"
            />
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={parallelScrape}
              onChange={(e) => setParallelScrape(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-sky-500"
            />
            <span>Parallel Scrapers</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={failFast}
              onChange={(e) => setFailFast(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-sky-500"
            />
            <span>Fail-Fast</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={forceMerge}
              onChange={(e) => setForceMerge(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-amber-500"
            />
            <span className={forceMerge ? 'text-amber-300 font-medium' : ''}>Bypass Merge Guardrail</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer select-none ml-auto">
            <input
              type="checkbox"
              checked={showUtility}
              onChange={(e) => setShowUtility(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-sky-500"
            />
            <span className="text-slate-400">Show Utility & Selenium Tasks</span>
          </label>
        </div>

        {errorMsg && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" /> {errorMsg}
          </div>
        )}
      </div>

      {/* Interactive 6-Stage Pipeline DAG Canvas */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3">
        {stages.map((st) => {
          const stageTasks = tasks.filter(
            (t) => t.stage === st.id && (showUtility || t.category !== 'utility')
          );
          const selectedCount = stageTasks.filter((t) => selected.has(t.id)).length;
          return (
            <div
              key={st.id}
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 flex flex-col gap-2"
            >
              <button
                onClick={() => toggleStage(st.id)}
                disabled={isRunning}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center justify-between transition ${
                  STAGE_ACCENT[st.color] || 'border-slate-700 text-slate-200'
                } hover:brightness-110 disabled:opacity-60`}
              >
                <span className="truncate">{st.label}</span>
                <span className="font-mono text-[10px] opacity-80">
                  {selectedCount}/{stageTasks.length}
                </span>
              </button>

              <div className="space-y-2 flex-1">
                {stageTasks.map((t) => {
                  const isSel = selected.has(t.id);
                  const live = runStateMap[t.id];
                  let borderCls = isSel
                    ? 'border-sky-500/70 bg-slate-800/90 shadow-sm shadow-sky-500/10'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700 opacity-75 hover:opacity-100';
                  if (live?.status === 'running') borderCls = 'border-sky-400 bg-sky-950/50 ring-1 ring-sky-400/50';
                  if (live?.status === 'success') borderCls = 'border-emerald-500/60 bg-emerald-950/30';
                  if (live?.status === 'failed') borderCls = 'border-rose-500/70 bg-rose-950/40';

                  return (
                    <button
                      key={t.id}
                      onClick={() => toggleTask(t.id)}
                      disabled={isRunning}
                      title={t.description}
                      className={`w-full text-left rounded-lg border p-2.5 transition-all ${borderCls}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium text-slate-100 leading-snug">
                          {t.label}
                        </span>
                        <div className="shrink-0 mt-0.5">
                          {live?.status === 'running' ? (
                            <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                          ) : live?.status === 'success' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          ) : live?.status === 'failed' ? (
                            <XCircle className="w-3.5 h-3.5 text-rose-400" />
                          ) : isSel ? (
                            <span className="w-3.5 h-3.5 rounded bg-sky-500 flex items-center justify-center">
                              <Check className="w-2.5 h-2.5 text-slate-950 stroke-[3]" />
                            </span>
                          ) : (
                            <span className="w-3.5 h-3.5 rounded border border-slate-600 block" />
                          )}
                        </div>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400 line-clamp-2 leading-tight">
                        {t.description}
                      </p>
                      <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-slate-500">
                        <span className="flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5" />
                          {live && live.elapsed > 0 ? `${live.elapsed}s` : `~${t.est_seconds}s`}
                        </span>
                        {t.requires_selenium && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                            Selenium
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Streaming Console + Valuation Impact Diff */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Console (2 cols) */}
        <div className="xl:col-span-2 rounded-xl border border-slate-800 bg-slate-950 overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-800 bg-slate-900/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-sky-400" />
              <span className="text-xs font-semibold text-slate-200">
                Live Execution Console
              </span>
              {currentRun && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono uppercase font-semibold ${
                    currentRun.status === 'running'
                      ? 'bg-sky-500/20 text-sky-300'
                      : currentRun.status === 'success'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-rose-500/20 text-rose-300'
                  }`}
                >
                  {currentRun.status} · {currentRun.label}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                  placeholder="Filter logs..."
                  className="pl-6 pr-2 py-1 rounded bg-slate-950 border border-slate-700 text-[11px] text-slate-200 w-36"
                />
              </div>
              {(['ALL', 'WARN', 'ERROR'] as const).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setLevelFilter(lvl)}
                  className={`px-2 py-1 rounded text-[10px] font-mono ${
                    levelFilter === lvl
                      ? 'bg-sky-500/25 text-sky-200 border border-sky-500/50'
                      : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lvl}
                </button>
              ))}
              <label className="text-[11px] text-slate-400 flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoScroll}
                  onChange={(e) => setAutoScroll(e.target.checked)}
                />
                Follow
              </label>
            </div>
          </div>

          <div className="p-3 font-mono text-[11px] leading-relaxed h-80 overflow-y-auto space-y-0.5 bg-[#050912]">
            {filteredLogs.length === 0 ? (
              <div className="h-full flex items-center justify-center text-slate-600">
                Select tasks or a preset above and click Run to stream live pipeline logs here.
              </div>
            ) : (
              filteredLogs.map((l, idx) => (
                <div key={idx} className="flex gap-2 hover:bg-slate-900/60 px-1 rounded">
                  <span className="text-slate-600 shrink-0">{l.ts}</span>
                  <span className="text-sky-500/80 shrink-0 w-32 truncate">[{l.task_id}]</span>
                  <span
                    className={
                      l.level === 'ERROR'
                        ? 'text-rose-400'
                        : l.level === 'WARN'
                        ? 'text-amber-300'
                        : 'text-slate-300'
                    }
                  >
                    {l.message}
                  </span>
                </div>
              ))
            )}
            <div ref={logEndRef} />
          </div>
        </div>

        {/* Post-Run Valuation Diff Panel (1 col) */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-emerald-400" /> Run Impact Diff
            </h3>
            {currentRun?.diff?.available && (
              <span className="text-[11px] font-mono text-slate-400">
                {currentRun.diff.changed_count} players moved
              </span>
            )}
          </div>

          {!currentRun?.diff?.available ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-500 px-4">
              <p>After any Valuation or DB Reload run completes, the biggest Trade Value & WAR movers appear here automatically.</p>
            </div>
          ) : (
            <div className="space-y-3 overflow-y-auto max-h-72 pr-1">
              {currentRun.diff.top_gainers && currentRun.diff.top_gainers.length > 0 && (
                <div>
                  <div className="text-[10px] font-semibold uppercase text-emerald-400 mb-1.5 flex items-center gap-1">
                    <TrendingUp className="w-3 h-3" /> Top Gainers
                  </div>
                  <div className="space-y-1">
                    {currentRun.diff.top_gainers.slice(0, 6).map((m) => (
                      <button
                        key={m.mlbam_id}
                        onClick={() => onJumpToPlayer(m.mlbam_id)}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-emerald-950/30 border border-emerald-500/20 hover:border-emerald-400/50 text-xs transition"
                      >
                        <div className="text-left truncate">
                          <span className="font-medium text-slate-100">{m.name}</span>
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            {m.team} · {m.position}
                          </span>
                        </div>
                        <div className="font-mono text-right shrink-0">
                          <span className="text-emerald-400 font-semibold">+${m.tv_delta.toFixed(1)}M</span>
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            ({m.war_delta >= 0 ? '+' : ''}{m.war_delta} WAR)
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {currentRun.diff.top_losers && currentRun.diff.top_losers.length > 0 && (
                <div>
                  <div className="text-[10px] font-semibold uppercase text-rose-400 mb-1.5 flex items-center gap-1">
                    <TrendingDown className="w-3 h-3" /> Top Drops
                  </div>
                  <div className="space-y-1">
                    {currentRun.diff.top_losers.slice(0, 6).map((m) => (
                      <button
                        key={m.mlbam_id}
                        onClick={() => onJumpToPlayer(m.mlbam_id)}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-rose-950/30 border border-rose-500/20 hover:border-rose-400/50 text-xs transition"
                      >
                        <div className="text-left truncate">
                          <span className="font-medium text-slate-100">{m.name}</span>
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            {m.team} · {m.position}
                          </span>
                        </div>
                        <div className="font-mono text-right shrink-0">
                          <span className="text-rose-400 font-semibold">${m.tv_delta.toFixed(1)}M</span>
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            ({m.war_delta >= 0 ? '+' : ''}{m.war_delta} WAR)
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Run History Ledger */}
      {showHistory && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 mb-3">
            Recent Pipeline Runs
          </h3>
          {history.length === 0 ? (
            <p className="text-xs text-slate-500">No runs recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 border-b border-slate-800">
                    <th className="py-2 pr-3">Run</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Started</th>
                    <th className="py-2 pr-3">Duration</th>
                    <th className="py-2">Tasks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {history.map((h) => (
                    <tr key={h.run_id} className="hover:bg-slate-800/40">
                      <td className="py-2 pr-3 font-medium text-slate-200">{h.label}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-mono uppercase ${
                            h.status === 'success'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : h.status === 'running'
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {h.status}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-slate-400">{h.started_at}</td>
                      <td className="py-2 pr-3 font-mono text-slate-300">{h.elapsed_seconds}s</td>
                      <td className="py-2 text-slate-400">
                        {h.tasks.filter((t) => t.status === 'success').length}/{h.tasks.length} ok
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
