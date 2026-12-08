import React, { useEffect, useState } from 'react';
import {
  FileSignature,
  Plus,
  Trash2,
  Save,
  Play,
  Search,
  Settings,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { api, OverrideEntry, PlayerSearchHit } from '../api';

interface Props {
  initialPlayerName?: string | null;
  onStartApplyRun: (runId: string) => void;
}

const STATUS_OPTIONS = ['', 'Active', 'Pre-ARB', 'ARB 1', 'ARB 2', 'ARB 3', 'Club', 'Player', 'Mutual', 'UFA'];

export default function OverridesStudio({ initialPlayerName, onStartApplyRun }: Props) {
  const [players, setPlayers] = useState<OverrideEntry[]>([]);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [searchQ, setSearchQ] = useState('');
  const [searchHits, setSearchHits] = useState<PlayerSearchHit[]>([]);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [pipelineCfg, setPipelineCfg] = useState<any>(null);
  const [savingCfg, setSavingCfg] = useState(false);

  useEffect(() => {
    api.getOverrides().then((res) => {
      setPlayers(res.players || []);
      if (res.players && res.players.length > 0) setActiveIdx(0);
    });
    api.getConfig().then((res) => setPipelineCfg(res.config));
  }, []);

  useEffect(() => {
    if (initialPlayerName) {
      loadPlayerTemplate(initialPlayerName);
    }
  }, [initialPlayerName]);

  useEffect(() => {
    if (!searchQ.trim()) {
      setSearchHits([]);
      return;
    }
    const t = setTimeout(() => {
      api.searchPlayers(searchQ).then((res) => setSearchHits(res.results));
    }, 180);
    return () => clearTimeout(t);
  }, [searchQ]);

  async function loadPlayerTemplate(name: string) {
    const existingIdx = players.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existingIdx >= 0) {
      setActiveIdx(existingIdx);
      setSearchQ('');
      setSearchHits([]);
      return;
    }
    const res = await api.getOverrideTemplate(name);
    const next = [...players, res.entry];
    setPlayers(next);
    setActiveIdx(next.length - 1);
    setSearchQ('');
    setSearchHits([]);
    setToast(`Loaded Spotrac template for ${name}`);
  }

  function updateActive(patch: Partial<OverrideEntry>) {
    if (activeIdx === null) return;
    setPlayers((prev) => prev.map((p, i) => (i === activeIdx ? { ...p, ...patch } : p)));
  }

  function removePlayer(idx: number) {
    setPlayers((prev) => prev.filter((_, i) => i !== idx));
    setActiveIdx(null);
  }

  async function handleSave(andApply = false) {
    setSaving(true);
    setToast(null);
    try {
      const res = await api.saveOverrides(players);
      setPlayers(res.players);
      setToast(`Saved ${res.saved} override(s) to config/contract_overrides.yaml`);
      if (andApply) {
        const run = await api.startRun(
          ['value_daily_ros', 'reload_local_db', 'quality_gate'],
          { strict_quality_gate: true },
          'Apply Contract Overrides'
        );
        onStartApplyRun(run.run_id);
      }
    } catch (e: any) {
      setToast(`Error: ${e.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveConfig() {
    if (!pipelineCfg) return;
    setSavingCfg(true);
    try {
      await api.saveConfig(pipelineCfg);
      setToast('Saved config/pipeline.yaml');
    } finally {
      setSavingCfg(false);
    }
  }

  const active = activeIdx !== null ? players[activeIdx] : null;
  const activeYears: number[] = active
    ? Array.from(
        new Set([
          ...Object.keys(active.salaries || {}).map(Number),
          ...Object.keys(active.statuses || {}).map(Number),
        ])
      ).sort((a, b) => a - b)
    : [];

  function addContractYear() {
    if (!active) return;
    const nextYr = activeYears.length > 0 ? Math.max(...activeYears) + 1 : new Date().getFullYear();
    updateActive({
      salaries: { ...(active.salaries || {}), [String(nextYr)]: 0 },
      statuses: { ...(active.statuses || {}), [String(nextYr)]: 'Active' },
    });
  }

  function deleteContractYear(yr: number) {
    if (!active) return;
    const sal = { ...(active.salaries || {}) };
    const st = { ...(active.statuses || {}) };
    delete sal[String(yr)];
    delete st[String(yr)];
    updateActive({ salaries: sal, statuses: st });
  }

  return (
    <div className="space-y-5">
      {toast && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" /> {toast}
        </div>
      )}

      {/* Visual Contract Override Studio */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <FileSignature className="w-4 h-4 text-amber-400" /> Visual Contract Override Studio (`config/contract_overrides.yaml`)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Search any player to pull their current Spotrac rows as a template, edit salaries/options/FA year, and apply.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => handleSave(false)}
              disabled={saving}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 flex items-center gap-1.5"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Save YAML
            </button>
            <button
              onClick={() => handleSave(true)}
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 text-xs font-bold flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> Save & Apply Overrides Now
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Left: Player list + Search to add */}
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Add player from Spotrac..."
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
              />
              {searchHits.length > 0 && (
                <div className="absolute z-20 left-0 right-0 mt-1 rounded-lg border border-slate-700 bg-slate-900 shadow-xl max-h-56 overflow-y-auto">
                  {searchHits.map((h) => (
                    <button
                      key={h.mlbam_id}
                      onClick={() => loadPlayerTemplate(h.name)}
                      className="w-full px-3 py-2 text-left text-xs hover:bg-slate-800 flex justify-between"
                    >
                      <span className="font-medium text-white">{h.name}</span>
                      <span className="text-slate-400">{h.team || 'FA'} · {h.position}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {players.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                  No manual overrides active. Search a player above to create one.
                </div>
              ) : (
                players.map((p, idx) => (
                  <div
                    key={`${p.name}-${idx}`}
                    onClick={() => setActiveIdx(idx)}
                    className={`px-3 py-2 rounded-lg border cursor-pointer flex items-center justify-between text-xs transition ${
                      activeIdx === idx
                        ? 'border-amber-400/60 bg-amber-500/10 text-white'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div>
                      <div className="font-semibold">{p.name}</div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {p.team || 'No team'} · FA {p.fa_year ?? '—'}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removePlayer(idx);
                      }}
                      className="text-slate-500 hover:text-rose-400 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: Visual Editor for selected override */}
          <div className="lg:col-span-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            {!active ? (
              <div className="h-full min-h-[220px] flex items-center justify-center text-xs text-slate-500">
                Select an override on the left or search a player to edit their contract visually.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <label className="block">
                    <span className="text-slate-400 block mb-1">Player Name</span>
                    <input
                      value={active.name}
                      onChange={(e) => updateActive({ name: e.target.value })}
                      className="w-full rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-400 block mb-1">Team (3-letter)</span>
                    <input
                      value={active.team || ''}
                      onChange={(e) => updateActive({ team: e.target.value.toUpperCase() })}
                      placeholder="BOS"
                      className="w-full rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 font-mono text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-400 block mb-1">First FA Year</span>
                    <input
                      type="number"
                      value={active.fa_year ?? ''}
                      onChange={(e) =>
                        updateActive({ fa_year: e.target.value ? Number(e.target.value) : null })
                      }
                      placeholder="2031"
                      className="w-full rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 font-mono text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-400 block mb-1">Service Time</span>
                    <input
                      type="number"
                      step="0.001"
                      value={active.years_of_service ?? ''}
                      onChange={(e) =>
                        updateActive({
                          years_of_service: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                      placeholder="e.g. 2.110"
                      className="w-full rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 font-mono text-white"
                    />
                  </label>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-slate-300">Annual Salaries & Options</span>
                    <button
                      onClick={addContractYear}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-sky-300 flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> Add Year
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {activeYears.map((yr) => (
                      <div key={yr} className="grid grid-cols-12 gap-2 items-center text-xs">
                        <div className="col-span-2 font-mono font-semibold text-slate-200 px-2">
                          {yr}
                        </div>
                        <div className="col-span-5">
                          <input
                            type="number"
                            value={active.salaries?.[String(yr)] ?? ''}
                            onChange={(e) =>
                              updateActive({
                                salaries: {
                                  ...(active.salaries || {}),
                                  [String(yr)]: Number(e.target.value),
                                },
                              })
                            }
                            placeholder="Annual Salary ($)"
                            className="w-full rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 font-mono text-white"
                          />
                        </div>
                        <div className="col-span-4">
                          <select
                            value={active.statuses?.[String(yr)] ?? ''}
                            onChange={(e) =>
                              updateActive({
                                statuses: {
                                  ...(active.statuses || {}),
                                  [String(yr)]: e.target.value,
                                },
                              })
                            }
                            className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1.5 text-white"
                          >
                            {STATUS_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt || '(Default)'}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="col-span-1 text-right">
                          <button
                            onClick={() => deleteContractYear(yr)}
                            className="text-slate-500 hover:text-rose-400 p-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Pipeline.yaml Settings */}
      {pipelineCfg && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Settings className="w-4 h-4 text-sky-400" /> Pipeline Defaults (`config/pipeline.yaml`)
            </h2>
            <button
              onClick={handleSaveConfig}
              disabled={savingCfg}
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save Config
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {pipelineCfg.daily &&
              Object.entries(pipelineCfg.daily).map(([k, v]) => (
                <label
                  key={k}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2.5 flex items-center justify-between"
                >
                  <span className="font-mono text-slate-300">{k}</span>
                  {typeof v === 'boolean' ? (
                    <input
                      type="checkbox"
                      checked={v}
                      onChange={(e) =>
                        setPipelineCfg({
                          ...pipelineCfg,
                          daily: { ...pipelineCfg.daily, [k]: e.target.checked },
                        })
                      }
                      className="rounded border-slate-600 bg-slate-900 text-sky-500"
                    />
                  ) : (
                    <input
                      type="number"
                      value={Number(v)}
                      onChange={(e) =>
                        setPipelineCfg({
                          ...pipelineCfg,
                          daily: { ...pipelineCfg.daily, [k]: Number(e.target.value) },
                        })
                      }
                      className="w-20 rounded bg-slate-900 border border-slate-700 px-2 py-1 font-mono text-white text-right"
                    />
                  )}
                </label>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
