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
  HelpCircle,
  X,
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
  const [guideOpen, setGuideOpen] = useState(false);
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
        setGuideOpen(false);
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
    { id: 'pipeline', label: 'Pipeline', icon: <Workflow className="w-4 h-4" /> },
    { id: 'health', label: 'Data Health', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'xray', label: 'Player X-Ray', icon: <ScanSearch className="w-4 h-4" /> },
    { id: 'overrides', label: 'Overrides', icon: <FileSignature className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="max-w-[1440px] mx-auto px-5 h-15 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-[#0C2340] flex items-center justify-center font-display font-extrabold text-xs text-white">
              BV
            </div>
            <div className="flex items-center gap-2.5">
              <span className="font-display font-bold text-base tracking-tight text-[#0C2340]">
                BaseballValues <span className="text-[#C41E3A]">Studio</span>
              </span>
              {overview?.calendar?.phase_label && (
                <span className="hidden md:inline-flex px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-600">
                  {overview.calendar.phase_label}
                </span>
              )}
            </div>
          </div>

          <nav className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/80">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  tab === t.id
                    ? 'bg-white text-[#0C2340] shadow-xs ring-1 ring-slate-200/80'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.icon}
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setCmdOpen(true)}
              className="hidden md:flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 hover:border-slate-300 text-xs text-slate-500 hover:text-slate-800 transition"
            >
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-mono text-slate-500 flex items-center gap-0.5">
                <Command className="w-2.5 h-2.5" />K
              </kbd>
            </button>

            {overview && (
              <div className="hidden lg:flex items-center gap-1.5 text-[11px] font-medium">
                <span
                  title={`Local DB updated ${overview.files?.local_db?.updated_at}`}
                  className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 flex items-center gap-1 font-mono"
                >
                  <Database className="w-3 h-3 text-emerald-600" />
                  {overview.files?.local_db?.size_mb}MB
                </span>
                <span
                  title={overview.remote?.path}
                  className={`px-2 py-1 rounded-lg border flex items-center gap-1 ${
                    overview.remote?.online
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : 'bg-slate-50 border-slate-200 text-slate-400'
                  }`}
                >
                  <Server className="w-3 h-3" />
                  {overview.remote?.online ? 'Prod' : 'Offline'}
                </span>
              </div>
            )}

            <button
              onClick={() => setGuideOpen(true)}
              title="Studio Guide"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 hover:text-[#0C2340] flex items-center gap-1"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Guide</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-5 py-5">
        {tab === 'pipeline' && (
          <PipelineStudio
            calendar={overview?.calendar || null}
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

      {/* Ctrl+K Search Modal */}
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
                placeholder="Jump to player X-Ray..."
                className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-mono text-slate-500">
                ESC
              </kbd>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
              {cmdHits.length === 0 ? (
                <div className="p-5 text-xs text-slate-400 text-center">
                  Type a player name (e.g. Garrett Crochet, Roman Anthony)...
                </div>
              ) : (
                cmdHits.map((h) => (
                  <button
                    key={h.mlbam_id}
                    onClick={() => jumpToPlayer(h.mlbam_id)}
                    className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-slate-50 text-xs text-left"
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

      {/* Compact Reference Guide Modal */}
      {guideOpen && (
        <div
          onClick={() => setGuideOpen(false)}
          className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#0C2340]">BaseballValues Studio Guide</h2>
              <button onClick={() => setGuideOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs text-slate-700 leading-relaxed max-h-[75vh] overflow-y-auto">
              <div>
                <h3 className="font-bold text-slate-900 mb-1">1. Automatic MLB Calendar Detection</h3>
                <p>
                  The Studio reads your system clock to pick the right projection window automatically:
                  <strong> Nov–Mar</strong> defaults to upcoming-season <strong>Preseason</strong> (using the completed season's full stats);
                  <strong> late Mar–Oct</strong> defaults to <strong>In-Season ROS</strong> (incorporating live current-year stats).
                </p>
              </div>
              <div>
                <h3 className="font-bold text-slate-900 mb-1">2. Forward Projections vs. Historical Backfill</h3>
                <p>
                  Running Stage 3 models (Batter, Pitcher, Fielding, Baserunning) <strong>only</strong> generates forward 15-year projections for the selected horizon — it never re-runs past years. To rebuild 2014–2025 historical trade value snapshots, enable <em>Utility Tasks</em> and select <strong>Historical Trade Value Timeline</strong>.
                </p>
              </div>
              <div>
                <h3 className="font-bold text-slate-900 mb-1">3. Merge Shrinkage Guardrail</h3>
                <p>
                  Stage 2 automatically blocks any merge that drops a season's row count or total PA/IP/Inn by more than 10% (preventing partial scrapes from wiping out full seasons). Use <strong>Data Health</strong> to inspect backups and restore any season in 1 click.
                </p>
              </div>
              <div>
                <h3 className="font-bold text-slate-900 mb-1">4. Local Safety & Production Push</h3>
                <p>
                  Everything updates <code>longball_local.db</code> first. Production (<code>\\Nielsthinkpad</code>) is only touched when <strong>Push DB to Production Server</strong> is explicitly selected and the Quality Gate passes.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
