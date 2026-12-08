import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Square,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  Terminal,
  History,
  Sparkles,
  TrendingUp,
  TrendingDown,
  Search,
  Check,
  AlertTriangle,
  Info,
  Calendar,
} from 'lucide-react';
import { api, LogEntry, PresetSpec, RunSummary, StageSpec, TaskSpec, TaskState } from '../api';

interface Props {
  onJumpToPlayer: (mlbamId: number) => void;
  onRunFinished: () => void;
  externalRunId?: string | null;
}

const STAGE_BADGE: Record<string, string> = {
  sky: 'bg-sky-50 border-sky-200 text-sky-800',
  indigo: 'bg-indigo-50 border-indigo-200 text-indigo-800',
  violet: 'bg-violet-50 border-violet-200 text-violet-800',
  amber: 'bg-amber-50 border-amber-200 text-amber-800',
  emerald: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  rose: 'bg-rose-50 border-rose-200 text-rose-800',
};

export default function PipelineStudio({ onJumpToPlayer, onRunFinished, externalRunId }: Props) {
  const curYear = new Date().getFullYear();

  const [stages, setStages] = useState<StageSpec[]>([]);
  const [tasks, setTasks] = useState<TaskSpec[]>([]);
  const [presets, setPresets] = useState<PresetSpec[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activePresetLabel, setActivePresetLabel] = useState<string>('Daily Full Refresh');

  // Crystal-clear Projection Mode instead of vague "cutoff year"
  const [projectionMode, setProjectionMode] = useState<'ros' | 'preseason'>('ros');
  const [incrementalDays, setIncrementalDays] = useState<number>(3);
  const [parallelScrape, setParallelScrape] = useState<boolean>(true);
  const [forceMerge, setForceMerge] = useState<boolean>(false);
  const [failFast, setFailFast] = useState<boolean>(true);
  const [showUtility, setShowUtility] = useState<boolean>(false);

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

  const effectiveCutoffYear = projectionMode === 'ros' ? curYear : curYear - 1;
  const projHorizon = projectionMode === 'ros' ? `${curYear}–${curYear + 15}` : `${curYear}–${curYear + 14}`;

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
      setErrorMsg('Select at least one task card below before running.');
      return;
    }
    try {
      const run = await api.startRun(
        Array.from(selected),
        {
          cutoff_year: effectiveCutoffYear,
          incremental_days: incrementalDays,
          parallel_scrape: parallelScrape,
          force_merge: forceMerge,
          fail_fast: failFast,
          strict_quality_gate: true,
        },
        `${activePresetLabel} (${projectionMode === 'ros' ? `ROS ${curYear}+` : `Preseason ${curYear}`})`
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

  // Plain-English "What This Run Will Generate" preview
  const runPreview = useMemo(() => {
    const willDo: string[] = [];
    const willNotDo: string[] = [];

    const hasScrapers = Array.from(selected).some((id) => id.startsWith('scrape_'));
    if (hasScrapers) willDo.push(`Scrape fresh ${curYear} data`);

    if (selected.has('merge_current_season')) {
      willDo.push(`Merge ${curYear} stats into historic CSVs & rejoin Statcast`);
    }

    const models = ['predict_batters', 'predict_pitchers', 'predict_fielding', 'predict_baserunning'].filter((m) =>
      selected.has(m)
    );
    if (models.length > 0) {
      const names = models.map((m) => m.replace('predict_', ''));
      willDo.push(
        `Generate ${projHorizon} ${projectionMode === 'ros' ? 'In-Season ROS' : 'Preseason'} projections (${names.join(', ')}) — NOT past years`
      );
    }

    if (selected.has('value_daily_ros')) willDo.push(`Recompute ${curYear} ROS Trade Values & monthly snapshot`);
    if (selected.has('value_preseason')) willDo.push(`Recompute ${curYear} Preseason Baseline values`);
    if (selected.has('value_historical_timeline')) {
      willDo.push('Rebuild 2014–2025 Historical Trade Value timeline');
    } else {
      willNotDo.push('2014–2025 historical backfill');
    }

    if (selected.has('reload_local_db')) willDo.push('Reload local SQLite DB');
    if (selected.has('quality_gate')) willDo.push('Run Quality Gate + 9 unit tests');
    if (selected.has('push_remote_db')) {
      willDo.push('PUSH local DB to production server');
    } else {
      willNotDo.push('production server deploy');
    }

    return { willDo, willNotDo };
  }, [selected, curYear, projHorizon, projectionMode]);

  function taskScopeTag(taskId: string): string | null {
    if (taskId.startsWith('predict_')) {
      return projectionMode === 'ros' ? `Generates ${curYear}–${curYear + 15} ROS` : `Generates ${curYear}–${curYear + 14} Preseason`;
    }
    if (taskId === 'value_daily_ros') return `Updates ${curYear} ROS Values`;
    if (taskId === 'value_preseason') return `Updates ${curYear} Preseason`;
    if (taskId === 'value_historical_timeline') return 'Rebuilds 2014–2025 History';
    if (taskId === 'reload_local_db') return 'Local DB Only';
    if (taskId === 'push_remote_db') return 'Deploys to Prod';
    return null;
  }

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
    <div className="space-y-6">
      {/* Top Control Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-5">
        {/* Row 1: Presets & Primary Run Button */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 mr-1 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#C41E3A]" /> Quick Presets
            </span>
            {presets.map((p) => (
              <button
                key={p.id}
                onClick={() => applyPreset(p)}
                disabled={isRunning}
                title={p.description}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all border ${
                  activePresetLabel === p.label
                    ? 'bg-[#0C2340] border-[#0C2340] text-white shadow-sm'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 hover:border-slate-300'
                } disabled:opacity-40`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setShowHistory((v) => !v)}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <History className="w-3.5 h-3.5 text-slate-500" /> History ({history.length})
            </button>
            {isRunning ? (
              <button
                onClick={handleCancel}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#C41E3A] hover:bg-[#A3162E] text-white flex items-center gap-1.5 shadow-sm"
              >
                <Square className="w-3.5 h-3.5 fill-current" /> Stop Run
              </button>
            ) : (
              <button
                onClick={handleStartRun}
                disabled={selected.size === 0}
                className="px-5 py-2 rounded-lg text-xs font-semibold bg-[#0C2340] hover:bg-[#163A5F] text-white flex items-center gap-2 shadow-sm disabled:opacity-40 transition"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Run {selected.size} Selected Task{selected.size === 1 ? '' : 's'}
                <span className="text-[11px] font-mono text-slate-300">
                  (~{estTotalSec >= 60 ? `${Math.round(estTotalSec / 60)}m` : `${estTotalSec}s`})
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Explicit Projection Scope Selector (replaces vague "Cutoff Year") */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-4 border-t border-slate-100">
          <div className="lg:col-span-7 space-y-2">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#0C2340]" />
              Which Projection Horizon Should Models Generate?
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setProjectionMode('ros')}
                disabled={isRunning}
                className={`text-left p-3 rounded-xl border transition-all ${
                  projectionMode === 'ros'
                    ? 'border-[#0C2340] bg-[#0C2340]/[0.04] ring-1 ring-[#0C2340]'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    In-Season / ROS ({curYear}–{curYear + 15})
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                    Recommended
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-snug">
                  Uses <strong>{curYear} actual stats</strong> + history to update Rest-of-Season {curYear} and future years {curYear + 1}–{curYear + 15}. Does <strong>not</strong> re-run past years.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setProjectionMode('preseason')}
                disabled={isRunning}
                className={`text-left p-3 rounded-xl border transition-all ${
                  projectionMode === 'preseason'
                    ? 'border-[#0C2340] bg-[#0C2340]/[0.04] ring-1 ring-[#0C2340]'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    Preseason Baseline ({curYear}–{curYear + 14})
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                    Opening Day
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-snug">
                  Uses stats through <strong>{curYear - 1} only</strong> (ignoring {curYear} games) to regenerate the static {curYear} preseason snapshot.
                </p>
              </button>
            </div>
          </div>

          {/* Right side: Scraper & Safety Options */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between gap-2.5 text-xs">
            <div className="font-semibold text-slate-700">Scraper & Safety Options</div>
            <div className="grid grid-cols-2 gap-2.5 text-slate-700">
              <label className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                <span className="text-[11px] text-slate-600">Spotrac Days</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={incrementalDays}
                  onChange={(e) => setIncrementalDays(Number(e.target.value))}
                  className="w-12 text-right font-mono font-semibold text-slate-900 focus:outline-none"
                />
              </label>
              <label className="flex items-center gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={parallelScrape}
                  onChange={(e) => setParallelScrape(e.target.checked)}
                  className="rounded border-slate-300 text-[#0C2340]"
                />
                <span className="text-[11px]">Parallel Scrapers</span>
              </label>
              <label className="flex items-center gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={failFast}
                  onChange={(e) => setFailFast(e.target.checked)}
                  className="rounded border-slate-300 text-[#0C2340]"
                />
                <span className="text-[11px]">Stop on Error</span>
              </label>
              <label className="flex items-center gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showUtility}
                  onChange={(e) => setShowUtility(e.target.checked)}
                  className="rounded border-slate-300 text-[#0C2340]"
                />
                <span className="text-[11px]">Show Utility Tasks</span>
              </label>
            </div>
            <label className="flex items-center gap-2 text-[11px] text-slate-500 cursor-pointer">
              <input
                type="checkbox"
                checked={forceMerge}
                onChange={(e) => setForceMerge(e.target.checked)}
                className="rounded border-slate-300 text-amber-600"
              />
              <span className={forceMerge ? 'text-amber-700 font-semibold' : ''}>
                Bypass merge shrinkage guardrail (only use if intentionally shrinking a season)
              </span>
            </label>
          </div>
        </div>

        {/* Row 3: Plain-English "What This Run Will Generate" Banner */}
        <div className="rounded-xl border border-blue-200/80 bg-blue-50/60 px-4 py-3 text-xs flex items-start gap-2.5">
          <Info className="w-4 h-4 text-[#0C2340] shrink-0 mt-0.5" />
          <div className="space-y-1 text-slate-700">
            <div>
              <strong className="text-[#0C2340]">What this run will update: </strong>
              {runPreview.willDo.length > 0 ? runPreview.willDo.join(' → ') : 'Nothing selected yet.'}
            </div>
            {runPreview.willNotDo.length > 0 && (
              <div className="text-[11px] text-slate-500">
                <strong>Untouched:</strong> {runPreview.willNotDo.join(' · ')}
              </div>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" /> {errorMsg}
          </div>
        )}
      </div>

      {/* Interactive 6-Stage Pipeline Board */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3.5">
        {stages.map((st) => {
          const stageTasks = tasks.filter(
            (t) => t.stage === st.id && (showUtility || t.category !== 'utility')
          );
          const selectedCount = stageTasks.filter((t) => selected.has(t.id)).length;
          return (
            <div
              key={st.id}
              className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm flex flex-col gap-2.5"
            >
              <button
                onClick={() => toggleStage(st.id)}
                disabled={isRunning}
                className={`w-full text-left px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between transition ${
                  STAGE_BADGE[st.color] || 'bg-slate-50 border-slate-200 text-slate-800'
                } hover:brightness-95 disabled:opacity-60`}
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
                  const scopeTag = taskScopeTag(t.id);

                  let cardCls = isSel
                    ? 'border-[#0C2340] bg-[#0C2340]/[0.03] shadow-xs'
                    : 'border-slate-200 bg-slate-50/50 hover:bg-white hover:border-slate-300';
                  if (live?.status === 'running') cardCls = 'border-blue-500 bg-blue-50 ring-1 ring-blue-400';
                  if (live?.status === 'success') cardCls = 'border-emerald-400 bg-emerald-50/70';
                  if (live?.status === 'failed') cardCls = 'border-rose-400 bg-rose-50/70';

                  return (
                    <button
                      key={t.id}
                      onClick={() => toggleTask(t.id)}
                      disabled={isRunning}
                      title={t.description}
                      className={`w-full text-left rounded-xl border p-3 transition-all ${cardCls}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 leading-snug">
                          {t.label}
                        </span>
                        <div className="shrink-0 mt-0.5">
                          {live?.status === 'running' ? (
                            <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                          ) : live?.status === 'success' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          ) : live?.status === 'failed' ? (
                            <XCircle className="w-4 h-4 text-rose-600" />
                          ) : isSel ? (
                            <span className="w-4 h-4 rounded-md bg-[#0C2340] flex items-center justify-center">
                              <Check className="w-2.5 h-2.5 text-white stroke-[3]" />
                            </span>
                          ) : (
                            <span className="w-4 h-4 rounded-md border border-slate-300 bg-white block" />
                          )}
                        </div>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500 line-clamp-2 leading-relaxed">
                        {t.description}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1 text-[10px]">
                        <span className="font-mono text-slate-400 flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5" />
                          {live && live.elapsed > 0 ? `${live.elapsed}s` : `~${t.est_seconds}s`}
                        </span>
                        {scopeTag && (
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-600 font-medium">
                            {scopeTag}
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

      {/* Live Execution Log + Valuation Impact Diff */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#0C2340]" />
              <span className="text-xs font-bold text-slate-800">Live Execution Console</span>
              {currentRun && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono uppercase font-semibold ${
                    currentRun.status === 'running'
                      ? 'bg-blue-100 text-blue-800'
                      : currentRun.status === 'success'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {currentRun.status} · {currentRun.label}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                  placeholder="Filter logs..."
                  className="pl-7 pr-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-800 w-36 focus:outline-none focus:border-[#0C2340]"
                />
              </div>
              {(['ALL', 'WARN', 'ERROR'] as const).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setLevelFilter(lvl)}
                  className={`px-2 py-1 rounded-md text-[10px] font-mono font-semibold ${
                    levelFilter === lvl
                      ? 'bg-[#0C2340] text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {lvl}
                </button>
              ))}
              <label className="text-[11px] text-slate-600 flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoScroll}
                  onChange={(e) => setAutoScroll(e.target.checked)}
                />
                Follow
              </label>
            </div>
          </div>

          <div className="p-4 font-mono text-[11.5px] leading-relaxed h-80 overflow-y-auto space-y-0.5 bg-[#FAFBFD]">
            {filteredLogs.length === 0 ? (
              <div className="h-full flex items-center justify-center text-slate-400 text-xs font-sans">
                Select a preset or tasks above and click Run to stream live pipeline logs here.
              </div>
            ) : (
              filteredLogs.map((l, idx) => (
                <div key={idx} className="flex gap-2.5 hover:bg-slate-100/80 px-1.5 py-0.5 rounded">
                  <span className="text-slate-400 shrink-0">{l.ts}</span>
                  <span className="text-[#0C2340] font-semibold shrink-0 w-36 truncate">[{l.task_id}]</span>
                  <span
                    className={
                      l.level === 'ERROR'
                        ? 'text-rose-700 font-medium'
                        : l.level === 'WARN'
                        ? 'text-amber-700'
                        : 'text-slate-700'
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

        {/* Post-Run Valuation Diff Panel */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-emerald-600" /> Run Impact Diff
            </h3>
            {currentRun?.diff?.available && (
              <span className="text-[11px] font-mono text-slate-500">
                {currentRun.diff.changed_count} players moved
              </span>
            )}
          </div>

          {!currentRun?.diff?.available ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-400 px-4">
              <p>After any Valuation or DB Reload run finishes, the biggest Trade Value & WAR movers appear here automatically.</p>
            </div>
          ) : (
            <div className="space-y-3.5 overflow-y-auto max-h-72 pr-1">
              {currentRun.diff.top_gainers && currentRun.diff.top_gainers.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase text-emerald-700 mb-1.5 flex items-center gap-1">
                    <TrendingUp className="w-3 h-3" /> Top Gainers
                  </div>
                  <div className="space-y-1.5">
                    {currentRun.diff.top_gainers.slice(0, 6).map((m) => (
                      <button
                        key={m.mlbam_id}
                        onClick={() => onJumpToPlayer(m.mlbam_id)}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200 hover:border-emerald-400 text-xs transition"
                      >
                        <div className="text-left truncate">
                          <span className="font-semibold text-slate-900">{m.name}</span>
                          <span className="ml-1.5 text-[10px] text-slate-500">
                            {m.team} · {m.position}
                          </span>
                        </div>
                        <div className="font-mono text-right shrink-0">
                          <span className="text-emerald-700 font-bold">+${m.tv_delta.toFixed(1)}M</span>
                          <span className="ml-1.5 text-[10px] text-slate-500">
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
                  <div className="text-[10px] font-bold uppercase text-rose-700 mb-1.5 flex items-center gap-1">
                    <TrendingDown className="w-3 h-3" /> Top Drops
                  </div>
                  <div className="space-y-1.5">
                    {currentRun.diff.top_losers.slice(0, 6).map((m) => (
                      <button
                        key={m.mlbam_id}
                        onClick={() => onJumpToPlayer(m.mlbam_id)}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-rose-50/70 border border-rose-200 hover:border-rose-400 text-xs transition"
                      >
                        <div className="text-left truncate">
                          <span className="font-semibold text-slate-900">{m.name}</span>
                          <span className="ml-1.5 text-[10px] text-slate-500">
                            {m.team} · {m.position}
                          </span>
                        </div>
                        <div className="font-mono text-right shrink-0">
                          <span className="text-rose-700 font-bold">${m.tv_delta.toFixed(1)}M</span>
                          <span className="ml-1.5 text-[10px] text-slate-500">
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
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
            Recent Pipeline Runs
          </h3>
          {history.length === 0 ? (
            <p className="text-xs text-slate-500">No runs recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-2 pr-3 font-semibold">Run</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 pr-3 font-semibold">Started</th>
                    <th className="py-2 pr-3 font-semibold">Duration</th>
                    <th className="py-2 font-semibold">Tasks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.map((h) => (
                    <tr key={h.run_id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">{h.label}</td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold uppercase ${
                            h.status === 'success'
                              ? 'bg-emerald-100 text-emerald-800'
                              : h.status === 'running'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {h.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-500">{h.started_at}</td>
                      <td className="py-2.5 pr-3 font-mono text-slate-700">{h.elapsed_seconds}s</td>
                      <td className="py-2.5 text-slate-600">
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
