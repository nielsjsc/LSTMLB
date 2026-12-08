import React, { useEffect, useState } from 'react';
import {
  Workflow,
  ShieldCheck,
  ScanSearch,
  FileSignature,
  Database,
  Server,
  Search,
  Command,
} from 'lucide-react';
import { api, fmtMoney, PlayerSearchHit } from './api';
import PipelineStudio from './views/PipelineStudio';
import DataHealth from './views/DataHealth';
import PlayerXRay from './views/PlayerXRay';
import OverridesStudio from './views/OverridesStudio';

type TabId = 'pipeline' | 'health' | 'xray' | 'overrides';

export default function App() {
  const [tab, setTab] = useState<TabId>('pipeline');
  const [overview, setOverview] = useState<any>(null);
  const [xrayPlayerId, setXrayPlayerId] = useState<number | null>(676979);
  const [overrideTargetName, setOverrideTargetName] = useState<string | null>(null);
  const [externalRunId, setExternalRunId] = useState<string | null>(null);

  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [cmdHits, setCmdHits] = useState<PlayerSearchHit[]>([]);

  function refreshOverview() {
    api.getOverview().then(setOverview).catch(() => {});
  }

  useEffect(() => {
    refreshOverview();
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!cmdQuery.trim()) {
      setCmdHits([]);
      return;
    }
    const t = setTimeout(() => {
      api.searchPlayers(cmdQuery).then((res) => setCmdHits(res.results));
    }, 150);
    return () => clearTimeout(t);
  }, [cmdQuery]);

  function jumpToPlayer(mlbamId: number) {
    setXrayPlayerId(mlbamId);
    setTab('xray');
    setCmdOpen(false);
    setCmdQuery('');
  }

  function jumpToOverride(name: string) {
    setOverrideTargetName(name);
    setTab('overrides');
  }

  function handleApplyRunStarted(runId: string) {
    setExternalRunId(runId);
    setTab('pipeline');
  }

  const tabs: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: 'pipeline', label: 'Pipeline & Scrapers', icon: <Workflow className="w-4 h-4" /> },
    { id: 'health', label: 'Data Health & Backups', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'xray', label: 'Player X-Ray', icon: <ScanSearch className="w-4 h-4" /> },
    { id: 'overrides', label: 'Overrides & Config', icon: <FileSignature className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* Crisp BaseballValues Light Header */}
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="max-w-[1440px] mx-auto px-5 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#0C2340] flex items-center justify-center font-display font-extrabold text-sm text-white shadow-sm">
              BV
            </div>
            <div>
              <div className="font-display font-bold text-base tracking-tight text-[#0C2340] leading-none">
                BaseballValues <span className="text-[#C41E3A]">Data Studio</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Local Pipeline & Data Control Center
              </div>
            </div>
          </div>

          {/* Clean Segmented Navigation */}
          <nav className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/80">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  tab === t.id
                    ? 'bg-white text-[#0C2340] shadow-sm ring-1 ring-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.icon}
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            ))}
          </nav>

          {/* Status & Quick Player Search */}
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setCmdOpen(true)}
              className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 hover:border-slate-300 hover:bg-white text-xs text-slate-500 hover:text-slate-800 transition"
            >
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <span>Inspect player...</span>
              <kbd className="ml-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-mono text-slate-500 flex items-center gap-0.5">
                <Command className="w-2.5 h-2.5" />K
              </kbd>
            </button>

            {overview && (
              <div className="hidden lg:flex items-center gap-2 text-[11px] font-medium">
                <span
                  title={`Local DB updated ${overview.files?.local_db?.updated_at}`}
                  className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 flex items-center gap-1.5 font-mono"
                >
                  <Database className="w-3.5 h-3.5 text-emerald-600" />
                  {overview.files?.local_db?.size_mb} MB
                </span>
                <span
                  title={overview.remote?.path}
                  className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 ${
                    overview.remote?.online
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : 'bg-slate-50 border-slate-200 text-slate-500'
                  }`}
                >
                  <Server className="w-3.5 h-3.5" />
                  {overview.remote?.online ? 'Prod Online' : 'Prod Offline'}
                </span>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-5 py-6">
        {tab === 'pipeline' && (
          <PipelineStudio
            onJumpToPlayer={jumpToPlayer}
            onRunFinished={refreshOverview}
            externalRunId={externalRunId}
          />
        )}
        {tab === 'health' && <DataHealth />}
        {tab === 'xray' && (
          <PlayerXRay initialPlayerId={xrayPlayerId} onEditOverride={jumpToOverride} />
        )}
        {tab === 'overrides' && (
          <OverridesStudio
            initialPlayerName={overrideTargetName}
            onStartApplyRun={handleApplyRunStarted}
          />
        )}
      </main>

      {/* Global Ctrl+K Command Palette */}
      {cmdOpen && (
        <div
          onClick={() => setCmdOpen(false)}
          className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-xs flex items-start justify-center pt-24 px-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
          >
            <div className="p-3.5 border-b border-slate-100 flex items-center gap-2.5">
              <Search className="w-4 h-4 text-[#0C2340]" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Jump to any player in 6-Layer X-Ray..."
                className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono text-slate-500">
                ESC
              </kbd>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {cmdHits.length === 0 ? (
                <div className="p-5 text-xs text-slate-500 text-center">
                  Type a player name (e.g. Garrett Crochet, Roman Anthony, Tarik Skubal)...
                </div>
              ) : (
                cmdHits.map((h) => (
                  <button
                    key={h.mlbam_id}
                    onClick={() => jumpToPlayer(h.mlbam_id)}
                    className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-slate-50 text-xs text-left transition"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">{h.name}</span>
                      <span className="ml-2 text-slate-500">
                        {h.team || 'FA'} · {h.position || '—'}
                      </span>
                    </div>
                    <span className="font-mono font-semibold text-[#0C2340]">{fmtMoney(h.trade_value)}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
