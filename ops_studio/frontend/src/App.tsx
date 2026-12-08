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

  // Global Cmd/Ctrl+K modal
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
    { id: 'pipeline', label: 'Pipeline Studio', icon: <Workflow className="w-4 h-4" /> },
    { id: 'health', label: 'Data Health & Backups', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'xray', label: 'Player X-Ray', icon: <ScanSearch className="w-4 h-4" /> },
    { id: 'overrides', label: 'Overrides & Config', icon: <FileSignature className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Command Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-navy-950/95 backdrop-blur-md">
        <div className="max-w-[1600px] mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-crimson-500 to-rose-700 flex items-center justify-center font-display font-extrabold text-sm text-white shadow-md shadow-crimson-500/20">
              BV
            </div>
            <div>
              <div className="font-display font-bold text-sm tracking-wide text-white leading-none">
                BASEBALLVALUES <span className="text-sky-400">DATA OPS STUDIO</span>
              </div>
              <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                LOCAL CONTROL PLANE · 127.0.0.1
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex items-center gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-800">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${
                  tab === t.id
                    ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
                    : 'text-slate-400 hover:text-slate-100 border border-transparent'
                }`}
              >
                {t.icon}
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            ))}
          </nav>

          {/* Status Pills + Ctrl+K Search */}
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setCmdOpen(true)}
              className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-slate-500 text-xs text-slate-400 hover:text-slate-200 transition"
            >
              <Search className="w-3.5 h-3.5" />
              <span>X-Ray Player...</span>
              <kbd className="ml-1 px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300 flex items-center gap-0.5">
                <Command className="w-2.5 h-2.5" />K
              </kbd>
            </button>

            {overview && (
              <div className="hidden lg:flex items-center gap-2 text-[11px] font-mono">
                <span
                  title={`Local DB updated ${overview.files?.local_db?.updated_at}`}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 flex items-center gap-1.5"
                >
                  <Database className="w-3 h-3 text-emerald-400" />
                  {overview.files?.local_db?.size_mb} MB
                </span>
                <span
                  title={overview.remote?.path}
                  className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 ${
                    overview.remote?.online
                      ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                      : 'bg-slate-900 border-slate-800 text-slate-500'
                  }`}
                >
                  <Server className="w-3 h-3" />
                  {overview.remote?.online ? 'Prod Online' : 'Prod Offline'}
                </span>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 py-5">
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
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-start justify-center pt-24 px-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden"
          >
            <div className="p-3 border-b border-slate-800 flex items-center gap-2.5">
              <Search className="w-4 h-4 text-sky-400" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Jump to any player in 6-Layer X-Ray..."
                className="flex-1 bg-transparent text-sm text-white focus:outline-none"
              />
              <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-400">
                ESC
              </kbd>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/70">
              {cmdHits.length === 0 ? (
                <div className="p-4 text-xs text-slate-500 text-center">
                  Type a player name (e.g. Garrett Crochet, Roman Anthony, Tarik Skubal)...
                </div>
              ) : (
                cmdHits.map((h) => (
                  <button
                    key={h.mlbam_id}
                    onClick={() => jumpToPlayer(h.mlbam_id)}
                    className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-slate-800 text-xs text-left"
                  >
                    <div>
                      <span className="font-semibold text-white">{h.name}</span>
                      <span className="ml-2 text-slate-400">
                        {h.team || 'FA'} · {h.position || '—'}
                      </span>
                    </div>
                    <span className="font-mono text-sky-300">{fmtMoney(h.trade_value)}</span>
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
