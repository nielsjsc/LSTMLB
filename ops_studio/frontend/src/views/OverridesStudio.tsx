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
    <div className="space-y-6">
      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" /> {toast}
        </div>
      )}

      {/* Visual Contract Override Studio */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h2 className="text-sm font-bold text-[#0C2340] flex items-center gap-2">
              <FileSignature className="w-4 h-4 text-amber-600" /> Visual Contract Override Studio (`config/contract_overrides.yaml`)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Search any player to load their live Spotrac rows as a template, edit salaries/options/FA year, and apply.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => handleSave(false)}
              disabled={saving}
              className="px-3.5 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Save YAML
            </button>
            <button
              onClick={() => handleSave(true)}
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0C2340] hover:bg-[#163A5F] text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> Save & Apply Overrides Now
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Left: Player list + Search */}
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Add player from Spotrac..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-[#0C2340] focus:outline-none text-xs text-slate-900"
              />
              {searchHits.length > 0 && (
                <div className="absolute z-20 left-0 right-0 mt-1 rounded-xl border border-slate-200 bg-white shadow-xl max-h-56 overflow-y-auto">
                  {searchHits.map((h) => (
                    <button
                      key={h.mlbam_id}
                      onClick={() => loadPlayerTemplate(h.name)}
                      className="w-full px-3 py-2 text-left text-xs hover:bg-slate-50 flex justify-between border-b border-slate-100 last:border-0"
                    >
                      <span className="font-semibold text-slate-900">{h.name}</span>
                      <span className="text-slate-500">{h.team || 'FA'} · {h.position}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {players.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-5 text-center text-xs text-slate-400">
                  No manual overrides active. Search a player above to create one.
                </div>
              ) : (
                players.map((p, idx) => (
                  <div
                    key={`${p.name}-${idx}`}
                    onClick={() => setActiveIdx(idx)}
                    className={`px-3 py-2.5 rounded-xl border cursor-pointer flex items-center justify-between text-xs transition ${
                      activeIdx === idx
                        ? 'border-[#0C2340] bg-[#0C2340]/[0.04] text-[#0C2340]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="font-semibold">{p.name}</div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {p.team || 'No team'} · FA {p.fa_year ?? '—'}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removePlayer(idx);
                      }}
                      className="text-slate-400 hover:text-rose-600 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: Visual Editor */}
          <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-slate-50/50 p-5">
            {!active ? (
              <div className="h-full min-h-[220px] flex items-center justify-center text-xs text-slate-400">
                Select an override on the left or search a player to edit their contract visually.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <label className="block">
                    <span className="text-slate-500 font-medium block mb-1">Player Name</span>
                    <input
                      value={active.name}
                      onChange={(e) => updateActive({ name: e.target.value })}
                      className="w-full rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-slate-900"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-500 font-medium block mb-1">Team (3-letter)</span>
                    <input
                      value={active.team || ''}
                      onChange={(e) => updateActive({ team: e.target.value.toUpperCase() })}
                      placeholder="BOS"
                      className="w-full rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 font-mono text-slate-900"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-500 font-medium block mb-1">First FA Year</span>
                    <input
                      type="number"
                      value={active.fa_year ?? ''}
                      onChange={(e) =>
                        updateActive({ fa_year: e.target.value ? Number(e.target.value) : null })
                      }
                      placeholder="2031"
                      className="w-full rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 font-mono text-slate-900"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-500 font-medium block mb-1">Service Time</span>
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
                      className="w-full rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 font-mono text-slate-900"
                    />
                  </label>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-slate-700">Annual Salaries & Options</span>
                    <button
                      onClick={addContractYear}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-[#0C2340] flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" /> Add Year
                    </button>
                  </div>
                  <div className="space-y-2">
                    {activeYears.map((yr) => (
                      <div key={yr} className="grid grid-cols-12 gap-2 items-center text-xs">
                        <div className="col-span-2 font-mono font-bold text-slate-800 px-2">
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
                            className="w-full rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 font-mono text-slate-900"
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
                            className="w-full rounded-lg bg-white border border-slate-200 px-2 py-1.5 text-slate-900"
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
                            className="text-slate-400 hover:text-rose-600 p-1"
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
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-bold text-[#0C2340] flex items-center gap-2">
              <Settings className="w-4 h-4 text-[#0C2340]" /> Pipeline Defaults (`config/pipeline.yaml`)
            </h2>
            <button
              onClick={handleSaveConfig}
              disabled={savingCfg}
              className="px-3.5 py-1.5 rounded-lg bg-[#0C2340] hover:bg-[#163A5F] text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save Config
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {pipelineCfg.daily &&
              Object.entries(pipelineCfg.daily).map(([k, v]) => (
                <label
                  key={k}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex items-center justify-between"
                >
                  <span className="font-mono text-slate-700">{k}</span>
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
                      className="rounded border-slate-300 text-[#0C2340]"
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
                      className="w-20 rounded-lg bg-white border border-slate-200 px-2 py-1 font-mono text-slate-900 text-right"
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
