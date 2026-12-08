export interface TaskSpec {
  id: string;
  label: string;
  stage: string;
  stage_order: number;
  description: string;
  dependencies: string[];
  est_seconds: number;
  parallel_safe: boolean;
  requires_selenium: boolean;
  touches_values: boolean;
  outputs: string[];
  category: string;
}

export interface StageSpec {
  id: string;
  label: string;
  order: number;
  color: string;
}

export interface PresetSpec {
  id: string;
  label: string;
  description: string;
  tasks: string[];
}

export interface TaskState {
  id: string;
  label: string;
  stage: string;
  status: 'queued' | 'running' | 'success' | 'failed' | 'cancelled' | 'skipped';
  elapsed: number;
  exit_code: number | null;
}

export interface RunMover {
  mlbam_id: number;
  name: string;
  team: string;
  position: string;
  tv_before: number;
  tv_after: number;
  tv_delta: number;
  war_before: number;
  war_after: number;
  war_delta: number;
}

export interface RunDiff {
  available: boolean;
  changed_count?: number;
  top_gainers?: RunMover[];
  top_losers?: RunMover[];
  added?: number;
  removed?: number;
  total_after?: number;
}

export interface RunSummary {
  run_id: string;
  label: string;
  status: 'running' | 'success' | 'failed' | 'cancelled';
  started_at: string;
  finished_at: string | null;
  elapsed_seconds: number;
  params: Record<string, unknown>;
  tasks: TaskState[];
  diff: RunDiff | null;
}

export interface LogEntry {
  ts: string;
  task_id: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

export interface PlayerSearchHit {
  mlbam_id: number;
  fg_id: number | null;
  name: string;
  team: string | null;
  position: string | null;
  age: number | null;
  trade_value: number | null;
  years_control: number | null;
}

export interface OverrideEntry {
  name: string;
  team?: string;
  fa_year?: number | null;
  years_of_service?: number | null;
  salaries?: Record<string, number>;
  statuses?: Record<string, string>;
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      detail = body.detail || JSON.stringify(body);
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  getOverview: () => req<any>('/api/overview'),
  getTasks: () => req<{ stages: StageSpec[]; tasks: TaskSpec[]; presets: PresetSpec[] }>('/api/tasks'),
  startRun: (tasks: string[], params: Record<string, unknown>, label: string) =>
    req<RunSummary>('/api/runs', {
      method: 'POST',
      body: JSON.stringify({ tasks, params, label }),
    }),
  cancelRun: (runId: string) => req<{ cancelled: boolean }>(`/api/runs/${runId}/cancel`, { method: 'POST' }),
  getRunHistory: () => req<{ runs: RunSummary[] }>('/api/runs/history'),
  getHealthMatrix: (startYear = 2016) => req<any>(`/api/health/matrix?start_year=${startYear}`),
  getBackups: (dataset: string, season: number) =>
    req<any>(`/api/health/backups?dataset=${encodeURIComponent(dataset)}&season=${season}`),
  restoreBackup: (dataset: string, season: number, backup_path: string, rejoin = true) =>
    req<any>('/api/health/restore', {
      method: 'POST',
      body: JSON.stringify({ dataset, season, backup_path, rejoin }),
    }),
  runQualitySuite: () => req<any>('/api/quality/run', { method: 'POST' }),
  searchPlayers: (q: string) => req<{ results: PlayerSearchHit[] }>(`/api/xray/search?q=${encodeURIComponent(q)}`),
  getPlayerXRay: (mlbamId: number) => req<any>(`/api/xray/player/${mlbamId}`),
  getOverrides: () => req<{ players: OverrideEntry[] }>('/api/overrides'),
  saveOverrides: (players: OverrideEntry[]) =>
    req<{ saved: number; players: OverrideEntry[] }>('/api/overrides', {
      method: 'PUT',
      body: JSON.stringify({ players }),
    }),
  getOverrideTemplate: (name: string) =>
    req<{ source: string; entry: OverrideEntry }>(`/api/overrides/template?name=${encodeURIComponent(name)}`),
  getConfig: () => req<{ config: any }>('/api/config'),
  saveConfig: (config: any) =>
    req<{ config: any }>('/api/config', {
      method: 'PUT',
      body: JSON.stringify({ config }),
    }),
};

export function fmtMoney(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  const sign = val < 0 ? '-' : val > 0 ? '+' : '';
  const absM = Math.abs(val) / 1e6;
  return `${sign}$${absM.toFixed(1)}M`;
}
