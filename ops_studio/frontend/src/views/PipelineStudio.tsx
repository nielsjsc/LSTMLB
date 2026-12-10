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
  TrendingUp,
  TrendingDown,
  Search,
  Check,
  AlertTriangle,
  SlidersHorizontal,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';
import { api, LogEntry, PresetSpec, RunSummary, StageSpec, TaskSpec, TaskState } from '../api';

interface CalendarMode {
  id: string;
  label: string;
  short_tag: string;
  cutoff_year: number;
  summary: string;
}

interface CalendarContext {
  date: string;
  phase: string;
  phase_label: string;
  completed_season: number;
  target_season: number;
  default_cutoff_year: number;
  modes: CalendarMode[];
}

interface Props {
  calendar: CalendarContext | null;
  onJumpToPlayer: (mlbamId: number) => void;
  onRunFinished: () => void;
  externalRunId?: string | null;
}

// Downstream dependency map: given a selected task, which steps are needed to publish to the site
const PUBLISH_CHAIN: Record<string, string[]> = {
  scrape_rosters: ['merge_current_season', 'value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  scrape_stats: ['merge_current_season', 'predict_batters', 'predict_pitchers', 'predict_fielding', 'predict_baserunning', 'value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  scrape_milb_stats: ['predict_batters', 'predict_pitchers', 'value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  scrape_prospects: ['build_crosswalk', 'value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  scrape_spotrac_incremental: ['build_universal_salary', 'value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  scrape_spotrac_full: ['build_universal_salary', 'value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  scrape_cots: ['build_universal_salary', 'value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  scrape_trades: ['reload_local_db', 'push_remote_db'],
  scrape_player_bios: ['reload_local_db', 'push_remote_db'],
  scrape_injuries: ['reload_local_db', 'push_remote_db'],
  build_universal_salary: ['value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  merge_current_season: ['predict_batters', 'predict_pitchers', 'predict_fielding', 'predict_baserunning', 'value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  build_crosswalk: ['value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  predict_batters: ['value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  predict_pitchers: ['value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  predict_fielding: ['value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  predict_baserunning: ['value_daily_ros', 'reload_local_db', 'quality_gate', 'push_remote_db'],
  value_daily_ros: ['reload_local_db', 'quality_gate', 'push_remote_db'],
  value_preseason: ['reload_local_db', 'quality_gate', 'push_remote_db'],
  value_historical_backfill: ['reload_local_db', 'quality_gate', 'push_remote_db'],
  value_historical_timeline: ['reload_local_db', 'quality_gate', 'push_remote_db'],
  reload_local_db: ['quality_gate', 'push_remote_db'],
  quality_gate: ['push_remote_db'],
};

export default function PipelineStudio({ calendar, onJumpToPlayer, onRunFinished, externalRunId }: Props) {
  const [stages, setStages] = useState<StageSpec[]>([]);
  const [tasks, setTasks] = useState<TaskSpec[]>([]);
  const [presets, setPresets] = useState<PresetSpec[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activePresetLabel, setActivePresetLabel] = useState<string>('Custom');

  const [modeIdx, setModeIdx] = useState<number>(0);
  const [showOptions, setShowOptions] = useState<boolean>(false);
  const [incrementalDays, setIncrementalDays] = useState<number>(3);
  const [parallelScrape, setParallelScrape] = useState<boolean>(true);
  const [forceMerge, setForceMerge] = useState<boolean>(false);
  const [failFast, setFailFast] = useState<boolean>(true);
  const [showUtility, setShowUtility] = useState<boolean>(false);
  const [histStartYear, setHistStartYear] = useState<number>(2014);
  const [histEndYear, setHistEndYear] = useState<number>(2025);
  const [histRepredict, setHistRepredict] = useState<boolean>(false);
  const [prospectStartYear, setProspectStartYear] = useState<number>(new Date().getFullYear());
  const [prospectEndYear, setProspectEndYear] = useState<number>(new Date().getFullYear());

  useEffect(() => {
    if (calendar?.completed_season) {
      setProspectStartYear(calendar.completed_season);
      setProspectEndYear(calendar.completed_season);
    }
  }, [calendar?.completed_season]);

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

  const activeMode: CalendarMode = calendar?.modes?.[modeIdx] || {
    id: 'primary',
    label: 'Upcoming Season',
    short_tag: 'Forward 15y',
    cutoff_year: new Date().getFullYear(),
    summary: '',
  };

  useEffect(() => {
    api.getTasks().then((res) => {
      setStages(res.stages);
      setTasks(res.tasks);
      setPresets(res.presets);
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
        // ignore
      }
    };
    es.onerror = () => es.close();
  }

  function toggleTask(id: string) {
    setActivePresetLabel('Custom');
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
    setActivePresetLabel('Custom');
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

  function clearSelection() {
    setSelected(new Set());
    setActivePresetLabel('Custom');
  }

  // Compute missing downstream tasks needed to publish the currently selected work to the live site
  const suggestedDownstream = useMemo(() => {
    if (selected.size === 0) return [];
    const needed = new Set<string>();
    selected.forEach((tid) => {
      (PUBLISH_CHAIN[tid] || []).forEach((dep) => {
        if (!selected.has(dep)) needed.add(dep);
      });
    });
    return tasks.filter((t) => needed.has(t.id));
  }, [selected, tasks]);

  function addSuggested(includeProdPush: boolean) {
    setActivePresetLabel('Custom');
    setSelected((prev) => {
      const next = new Set(prev);
      suggestedDownstream.forEach((t) => {
        if (!includeProdPush && t.id === 'push_remote_db') return;
        next.add(t.id);
      });
      return next;
    });
  }

  async function handleStartRun() {
    setErrorMsg(null);
    if (selected.size === 0) {
      setErrorMsg('Select at least one task.');
      return;
    }
    try {
      const run = await api.startRun(
        Array.from(selected),
        {
          cutoff_year: activeMode.cutoff_year,
          incremental_days: incrementalDays,
          parallel_scrape: parallelScrape,
          force_merge: forceMerge,
          fail_fast: failFast,
          strict_quality_gate: true,
          hist_start_year: histStartYear,
          hist_end_year: histEndYear,
          hist_repredict: histRepredict,
          prospect_start_year: prospectStartYear,
          prospect_end_year: prospectEndYear,
        },
        `${activePresetLabel} · ${activeMode.short_tag}`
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

  function taskScopeTag(taskId: string): string | null {
    if (taskId === 'scrape_milb_stats') return `${activeMode.cutoff_year} API`;
    if (taskId === 'scrape_prospects') {
      return prospectStartYear === prospectEndYear
        ? `${prospectStartYear} List`
        : `${prospectStartYear}–${prospectEndYear}`;
    }
    if (taskId.startsWith('predict_')) return activeMode.short_tag;
    if (taskId === 'value_daily_ros') return 'Valuation';
    if (taskId === 'value_preseason') return 'Preseason';
    if (taskId === 'value_historical_backfill') return `${histStartYear}–${histEndYear}`;
    if (taskId === 'value_historical_timeline') return 'Rollup Only';
    if (taskId === 'reload_local_db') return 'Local DB';
    if (taskId === 'push_remote_db') return 'Prod';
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
    <div className="space-y-4">
      {/* Compact Command Toolbar */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            {presets.map((p) => (
              <button
                key={p.id}
                onClick={() => applyPreset(p)}
                disabled={isRunning}
                title={p.description}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition border ${
                  activePresetLabel === p.label
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300'
                } disabled:opacity-40`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-1.5">
            {selected.size > 0 && !isRunning && (
              <button
                onClick={clearSelection}
                title="Deselect all tasks"
                className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-white border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Clear
              </button>
            )}
            <button
              onClick={() => setShowOptions((v) => !v)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium border flex items-center gap-1.5 transition ${
                showOptions ? 'bg-slate-100 border-slate-300 text-slate-900' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" /> Options
            </button>
            <button
              onClick={() => setShowHistory((v) => !v)}
              className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <History className="w-3.5 h-3.5" /> {history.length}
            </button>
            {isRunning ? (
              <button
                onClick={handleCancel}
                className="px-3.5 py-1.5 rounded-md text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" /> Stop
              </button>
            ) : (
              <button
                onClick={handleStartRun}
                disabled={selected.size === 0}
                className="px-3.5 py-1.5 rounded-md text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white flex items-center gap-2 disabled:opacity-35"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Run ({selected.size})
                {selected.size > 0 && (
                  <span className="font-mono text-[11px] text-slate-300">
                    ~{estTotalSec >= 60 ? `${Math.round(estTotalSec / 60)}m` : `${estTotalSec}s`}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Compact Calendar-Aware Target Bar */}
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Generating:
            </span>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
              {(calendar?.modes || []).map((m, idx) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setModeIdx(idx)}
                  title={m.summary}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition ${
                    modeIdx === idx
                      ? 'bg-white text-[#0C2340] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-500 hidden sm:inline">
              {selected.has('value_historical_backfill') || selected.has('value_historical_timeline')
                ? `+ ${histStartYear}–${histEndYear} Historical Backfill`
                : 'Forward only (past years untouched)'}
            </span>
          </div>

          <label className="flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showUtility}
              onChange={(e) => setShowUtility(e.target.checked)}
              className="rounded border-slate-300 text-[#0C2340]"
            />
            Utility & Backfill
          </label>
        </div>

        {/* Collapsible Advanced Options */}
        {showOptions && (
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <label className="flex items-center gap-1.5">
              <span className="text-slate-500">Spotrac lookback (days)</span>
              <input
                type="number"
                min={1}
                max={30}
                value={incrementalDays}
                onChange={(e) => setIncrementalDays(Number(e.target.value))}
                className="w-14 rounded-md border border-slate-200 px-2 py-1 font-mono text-right"
              />
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={parallelScrape} onChange={(e) => setParallelScrape(e.target.checked)} />
              Parallel Scrapers
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={failFast} onChange={(e) => setFailFast(e.target.checked)} />
              Stop on Error
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={forceMerge} onChange={(e) => setForceMerge(e.target.checked)} />
              <span className={forceMerge ? 'text-amber-700 font-semibold' : ''}>Bypass Merge Guardrail</span>
            </label>
            <span className="h-4 w-px bg-slate-200 hidden sm:inline-block" />
            <label className="flex items-center gap-1.5">
              <span className="text-slate-500">History range</span>
              <input
                type="number"
                min={2014}
                max={2026}
                value={histStartYear}
                onChange={(e) => setHistStartYear(Number(e.target.value))}
                className="w-16 rounded-md border border-slate-200 px-1.5 py-1 font-mono text-right"
              />
              <span className="text-slate-400">–</span>
              <input
                type="number"
                min={2014}
                max={2026}
                value={histEndYear}
                onChange={(e) => setHistEndYear(Number(e.target.value))}
                className="w-16 rounded-md border border-slate-200 px-1.5 py-1 font-mono text-right"
              />
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={histRepredict} onChange={(e) => setHistRepredict(e.target.checked)} />
              <span>Re-run historical models (slow)</span>
            </label>
            <span className="h-4 w-px bg-slate-200 hidden sm:inline-block" />
            <label className="flex items-center gap-1.5">
              <span className="text-slate-500">Prospect years</span>
              <input
                type="number"
                min={2014}
                max={2035}
                value={prospectStartYear}
                onChange={(e) => setProspectStartYear(Number(e.target.value))}
                className="w-16 rounded-md border border-slate-200 px-1.5 py-1 font-mono text-right"
              />
              <span className="text-slate-400">–</span>
              <input
                type="number"
                min={2014}
                max={2035}
                value={prospectEndYear}
                onChange={(e) => setProspectEndYear(Number(e.target.value))}
                className="w-16 rounded-md border border-slate-200 px-1.5 py-1 font-mono text-right"
              />
              <button
                type="button"
                onClick={() => {
                  setProspectStartYear(2014);
                  setProspectEndYear(calendar?.completed_season || new Date().getFullYear());
                }}
                className="ml-1 px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-600"
              >
                All (2014–{calendar?.completed_season || new Date().getFullYear()})
              </button>
            </label>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" /> {errorMsg}
          </div>
        )}

        {/* Smart Downstream Publish Recommendation */}
        {!isRunning && selected.size > 0 && suggestedDownstream.length > 0 && (
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5 text-slate-600">
              <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="font-medium text-slate-700">To publish to site, also run:</span>
              <span className="text-slate-500">
                {suggestedDownstream.map((t) => t.label).join(' → ')}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {suggestedDownstream.some((t) => t.id !== 'push_remote_db') && (
                <button
                  type="button"
                  onClick={() => addSuggested(false)}
                  className="px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700"
                >
                  + Add through Local DB
                </button>
              )}
              <button
                type="button"
                onClick={() => addSuggested(true)}
                className="px-2.5 py-1 rounded-md border border-slate-900 bg-slate-900 hover:bg-slate-800 text-[11px] font-medium text-white"
              >
                + Add &amp; Push to Prod
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Clean Editorial 6-Stage Pipeline Board */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-2.5">
        {stages.map((st) => {
          const stageTasks = tasks.filter(
            (t) => t.stage === st.id && (showUtility || t.category !== 'utility')
          );
          const selectedCount = stageTasks.filter((t) => selected.has(t.id)).length;
          return (
            <div
              key={st.id}
              className="rounded-lg border border-slate-200 bg-white flex flex-col overflow-hidden"
            >
              <button
                onClick={() => toggleStage(st.id)}
                disabled={isRunning}
                className="w-full text-left px-3 py-2 border-b border-slate-200 bg-slate-50 hover:bg-slate-100/80 text-[11px] font-semibold uppercase tracking-wide text-slate-700 flex items-center justify-between transition"
              >
                <span className="truncate">{st.label}</span>
                <span className={`font-mono text-[10px] ${selectedCount > 0 ? 'text-slate-900 font-bold' : 'text-slate-400'}`}>
                  {selectedCount}/{stageTasks.length}
                </span>
              </button>

              <div className="p-2 space-y-1.5 flex-1">
                {stageTasks.map((t) => {
                  const isSel = selected.has(t.id);
                  const live = runStateMap[t.id];
                  const scopeTag = taskScopeTag(t.id);

                  let cardCls = isSel
                    ? 'border-slate-900 bg-slate-900/[0.03]'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50';
                  if (live?.status === 'running') cardCls = 'border-blue-600 bg-blue-50/60 ring-1 ring-blue-500/40';
                  if (live?.status === 'success') cardCls = 'border-emerald-600 bg-emerald-50/60';
                  if (live?.status === 'failed') cardCls = 'border-rose-600 bg-rose-50/60';

                  return (
                    <button
                      key={t.id}
                      onClick={() => toggleTask(t.id)}
                      disabled={isRunning}
                      title={t.description}
                      className={`w-full text-left rounded-md border px-2.5 py-2 transition-all ${cardCls}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium text-slate-900 leading-snug">
                          {t.label}
                        </span>
                        <div className="shrink-0 mt-0.5">
                          {live?.status === 'running' ? (
                            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin" />
                          ) : live?.status === 'success' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                          ) : live?.status === 'failed' ? (
                            <XCircle className="w-3.5 h-3.5 text-rose-700" />
                          ) : isSel ? (
                            <span className="w-3.5 h-3.5 rounded-xs bg-slate-900 flex items-center justify-center">
                              <Check className="w-2.5 h-2.5 text-white stroke-[3]" />
                            </span>
                          ) : (
                            <span className="w-3.5 h-3.5 rounded-xs border border-slate-300 bg-white block" />
                          )}
                        </div>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px]">
                        <span className="font-mono text-slate-400 flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5" />
                          {live && live.elapsed > 0 ? `${live.elapsed}s` : `~${t.est_seconds}s`}
                        </span>
                        {scopeTag && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono font-medium">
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

      {/* Live Execution Log + Impact Diff */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#0C2340]" />
              <span className="text-xs font-bold text-slate-800">Console</span>
              {currentRun && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono uppercase font-semibold ${
                    currentRun.status === 'running'
                      ? 'bg-blue-100 text-blue-800'
                      : currentRun.status === 'success'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {currentRun.status}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                  placeholder="Filter..."
                  className="pl-6 pr-2 py-1 rounded-md bg-white border border-slate-200 text-[11px] text-slate-800 w-32 focus:outline-none"
                />
              </div>
              {(['ALL', 'WARN', 'ERROR'] as const).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setLevelFilter(lvl)}
                  className={`px-2 py-1 rounded text-[10px] font-mono font-semibold ${
                    levelFilter === lvl
                      ? 'bg-[#0C2340] text-white'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  {lvl}
                </button>
              ))}
              <label className="text-[11px] text-slate-500 flex items-center gap-1 cursor-pointer">
                <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
                Follow
              </label>
            </div>
          </div>

          <div className="p-3.5 font-mono text-[11.5px] leading-relaxed h-72 overflow-y-auto space-y-0.5 bg-[#FAFBFD]">
            {filteredLogs.length === 0 ? (
              <div className="h-full flex items-center justify-center text-slate-400 text-xs font-sans">
                Ready.
              </div>
            ) : (
              filteredLogs.map((l, idx) => (
                <div key={idx} className="flex gap-2 hover:bg-slate-100/80 px-1 rounded">
                  <span className="text-slate-400 shrink-0">{l.ts}</span>
                  <span className="text-[#0C2340] font-semibold shrink-0 w-32 truncate">[{l.task_id}]</span>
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

        {/* Run Impact Diff */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-emerald-600" /> Impact Diff
            </h3>
            {currentRun?.diff?.available && (
              <span className="text-[11px] font-mono text-slate-500">
                {currentRun.diff.changed_count} moved
              </span>
            )}
          </div>

          {!currentRun?.diff?.available ? (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
              No diff yet.
            </div>
          ) : (
            <div className="space-y-3 overflow-y-auto max-h-64 pr-1">
              {currentRun.diff.top_gainers && currentRun.diff.top_gainers.length > 0 && (
                <div className="space-y-1">
                  {currentRun.diff.top_gainers.slice(0, 6).map((m) => (
                    <button
                      key={m.mlbam_id}
                      onClick={() => onJumpToPlayer(m.mlbam_id)}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-emerald-50/70 border border-emerald-200 hover:border-emerald-400 text-xs"
                    >
                      <span className="font-semibold text-slate-900 truncate">{m.name}</span>
                      <span className="font-mono text-emerald-700 font-bold">+${m.tv_delta.toFixed(1)}M</span>
                    </button>
                  ))}
                </div>
              )}
              {currentRun.diff.top_losers && currentRun.diff.top_losers.length > 0 && (
                <div className="space-y-1">
                  {currentRun.diff.top_losers.slice(0, 6).map((m) => (
                    <button
                      key={m.mlbam_id}
                      onClick={() => onJumpToPlayer(m.mlbam_id)}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-rose-50/70 border border-rose-200 hover:border-rose-400 text-xs"
                    >
                      <span className="font-semibold text-slate-900 truncate flex items-center gap-1">
                        <TrendingDown className="w-3 h-3 text-rose-500" /> {m.name}
                      </span>
                      <span className="font-mono text-rose-700 font-bold">${m.tv_delta.toFixed(1)}M</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Run History */}
      {showHistory && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-1.5 pr-3">Run</th>
                  <th className="py-1.5 pr-3">Status</th>
                  <th className="py-1.5 pr-3">Started</th>
                  <th className="py-1.5 pr-3">Time</th>
                  <th className="py-1.5">Tasks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((h) => (
                  <tr key={h.run_id} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-semibold text-slate-900">{h.label}</td>
                    <td className="py-2 pr-3 font-mono text-[11px] uppercase">{h.status}</td>
                    <td className="py-2 pr-3 font-mono text-slate-500">{h.started_at}</td>
                    <td className="py-2 pr-3 font-mono text-slate-700">{h.elapsed_seconds}s</td>
                    <td className="py-2 text-slate-600">
                      {h.tasks.filter((t) => t.status === 'success').length}/{h.tasks.length}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
