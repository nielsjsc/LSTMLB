import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getPlayerRevalueBaseline,
  revaluePlayer,
  RevalueBaseline,
  RevaluePayload,
  RevalueResult,
} from '../../../services/api';

const POSITIONS = ['C', 'SS', 'CF', '2B', '3B', 'RF', 'LF', '1B', 'DH'] as const;
const CONTRACT_STATUS_OPTIONS = [
  { value: 'current', label: 'Current Structure' },
  { value: 'signed', label: 'Signed (Guaranteed)' },
] as const;

const ROW_STATUS_CHOICES = [
  'Signed',
  'Club Option',
  'Player Option',
  'Mutual Option',
  'Pre-Arb',
  'Arb-1',
  'Arb-2',
  'Arb-3',
  'Arb-4',
];

const isOptionStatus = (st: string) =>
  st === 'Club Option' || st === 'Player Option' || st === 'Mutual Option' || st === 'Team Option';

const fmtDollar = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const abs = Math.abs(v);
  const prefix = v < 0 ? '-' : signed && v > 0 ? '+' : '';
  if (abs >= 1_000_000) return `${prefix}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${prefix}$${(abs / 1_000).toFixed(0)}K`;
  return `${prefix}$${abs.toFixed(0)}`;
};

interface SliderRowProps {
  label: string;
  value: number;
  baselineText: string;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  suffix?: string;
  onChange: (v: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  baselineText,
  min,
  max,
  step,
  decimals = 1,
  suffix = '',
  onChange,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <div className="flex items-baseline gap-1.5 min-w-0">
        <span className="font-semibold text-slate-800">{label}</span>
        <span className="text-[10px] text-slate-400 tabular-nums truncate">base {baselineText}</span>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <input
          type="number"
          value={Number.isFinite(value) ? Number(value.toFixed(decimals)) : ''}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const n = parseFloat(e.target.value);
            if (!isNaN(n)) onChange(Math.max(min, Math.min(max, n)));
          }}
          className="w-[62px] px-1.5 py-0.5 text-right text-[11px] font-semibold text-slate-900 tabular-nums border border-slate-300 rounded bg-white focus:outline-none focus:border-slate-900"
        />
        {suffix && <span className="text-[10px] text-slate-500">{suffix}</span>}
      </div>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={Math.max(min, Math.min(max, value))}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-slate-900"
    />
  </div>
);

export interface RevaluePlayerDrawerProps {
  open: boolean;
  onClose: () => void;
  mlbamId: number;
  playerName: string;
  playerPosition?: string;
  initialSearchParams?: URLSearchParams;
}

const RevaluePlayerDrawer: React.FC<RevaluePlayerDrawerProps> = ({
  open,
  onClose,
  mlbamId,
  playerName,
  playerPosition,
  initialSearchParams,
}) => {
  const [baseline, setBaseline] = useState<RevalueBaseline | null>(null);
  const [loadingBase, setLoadingBase] = useState(false);
  const [baseError, setBaseError] = useState<string | null>(null);

  const [mode, setMode] = useState<'hitting' | 'pitching'>('hitting');
  const [overrides, setOverrides] = useState<RevaluePayload>({});
  const [result, setResult] = useState<RevalueResult | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [showByYear, setShowByYear] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const appliedUrlRef = useRef(false);

  // Hydrate exact engine baseline when drawer opens or player changes
  useEffect(() => {
    if (!open || !mlbamId) return;
    const ctrl = new AbortController();
    setLoadingBase(true);
    setBaseError(null);
    appliedUrlRef.current = false;

    getPlayerRevalueBaseline(mlbamId, ctrl.signal)
      .then((b) => {
        setBaseline(b);
        let initMode: 'hitting' | 'pitching' = b.default_mode;
        const initOv: RevaluePayload = {};

        // Hydrate from URL query params if shared link opened the drawer
        if (initialSearchParams && initialSearchParams.get('revalue') === '1') {
          const m = initialSearchParams.get('rv_mode');
          if (m === 'hitting' || m === 'pitching') initMode = m;
          const num = (k: string) => {
            const raw = initialSearchParams.get(k);
            if (raw == null || raw === '') return undefined;
            const v = Number(raw);
            return isNaN(v) ? undefined : v;
          };
          const woba = num('rv_woba');
          const g_bat = num('rv_g');
          const pos = initialSearchParams.get('rv_pos') || undefined;
          const fld = num('rv_fld');
          const bsr = num('rv_bsr');
          const fip = num('rv_fip');
          const ip = num('rv_ip');
          const role = initialSearchParams.get('rv_role');
          const gmli = num('rv_gmli');
          const yrs = num('rv_yrs');
          const cs = initialSearchParams.get('rv_cs');
          const sal = num('rv_sal');

          if (woba !== undefined) initOv.woba = woba;
          if (g_bat !== undefined) initOv.g_bat = g_bat;
          if (pos && (POSITIONS as readonly string[]).includes(pos)) initOv.position = pos;
          if (fld !== undefined) initOv.fielding_runs = fld;
          if (bsr !== undefined) initOv.bsr = bsr;
          if (fip !== undefined) initOv.fip = fip;
          if (ip !== undefined) initOv.ip = ip;
          if (role === 'SP' || role === 'RP') initOv.role = role;
          if (gmli !== undefined) initOv.gmli = gmli;
          if (yrs !== undefined) initOv.years_control = Math.round(yrs);
          if (cs === 'current' || cs === 'signed' || cs === 'arb') initOv.contract_status = cs;
          if (sal !== undefined) initOv.annual_salary_m = sal;
        }
        setMode(initMode);
        setOverrides(initOv);
        appliedUrlRef.current = true;
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setBaseError(err?.message || 'Revaluation unavailable for this player.');
        }
      })
      .finally(() => setLoadingBase(false));

    return () => ctrl.abort();
  }, [open, mlbamId, initialSearchParams]);

  // Debounced exact Monte Carlo call (150ms) with AbortController
  useEffect(() => {
    if (!open || !baseline || !mlbamId) return;
    const timer = window.setTimeout(() => {
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setCalculating(true);

      const hasAny = Object.keys(overrides).length > 0;
      const payload: RevaluePayload = hasAny ? { mode, ...overrides } : {};

      revaluePlayer(mlbamId, payload, ctrl.signal)
        .then((res) => setResult(res))
        .catch((err) => {
          if (err?.name !== 'AbortError') {
            console.error('Revalue error:', err);
          }
        })
        .finally(() => {
          if (abortRef.current === ctrl) setCalculating(false);
        });
    }, 150);

    return () => window.clearTimeout(timer);
  }, [open, baseline, mlbamId, mode, overrides]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const setField = useCallback(<K extends keyof RevaluePayload>(key: K, val: RevaluePayload[K]) => {
    setOverrides((prev) => {
      const next = { ...prev };
      if (val === undefined) delete next[key];
      else next[key] = val;
      return next;
    });
  }, []);

  const handleReset = useCallback(() => {
    if (baseline) setMode(baseline.default_mode);
    setOverrides({});
  }, [baseline]);

  const handleCopyLink = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('revalue', '1');
    url.searchParams.set('rv_mode', mode);
    const map: Array<[string, any]> = [
      ['rv_woba', overrides.woba],
      ['rv_g', overrides.g_bat],
      ['rv_pos', overrides.position],
      ['rv_fld', overrides.fielding_runs],
      ['rv_bsr', overrides.bsr],
      ['rv_fip', overrides.fip],
      ['rv_ip', overrides.ip],
      ['rv_role', overrides.role],
      ['rv_gmli', overrides.gmli],
      ['rv_yrs', overrides.years_control],
      ['rv_cs', overrides.contract_status],
      ['rv_sal', overrides.annual_salary_m],
    ];
    for (const [k, v] of map) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
      else url.searchParams.delete(k);
    }
    navigator.clipboard?.writeText(url.toString()).then(() => {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    });
  }, [mode, overrides]);

  const hasOverrides = useMemo(() => Object.keys(overrides).length > 0, [overrides]);

  if (!open) return null;

  const curWoba = overrides.woba ?? baseline?.hitting.woba ?? 0.316;
  const curGBat = overrides.g_bat ?? baseline?.hitting.g_bat ?? 140;
  const curPos = overrides.position ?? baseline?.hitting.position ?? 'DH';
  const curFld = overrides.fielding_runs ?? baseline?.hitting.fielding_runs ?? 0;
  const curBsr = overrides.bsr ?? baseline?.hitting.bsr ?? 0;

  const curFip = overrides.fip ?? baseline?.pitching.fip ?? 4.0;
  const curIp = overrides.ip ?? baseline?.pitching.ip ?? 150;
  const curRole = overrides.role ?? baseline?.pitching.role ?? 'SP';
  const curGmli = overrides.gmli ?? baseline?.pitching.gmli ?? 1.0;

  const curYrs = overrides.years_control ?? baseline?.years_control ?? 1;
  const curContractStatus = overrides.contract_status ?? 'current';
  const baseAvgSalM =
    baseline && baseline.yearly.length > 0
      ? Number(
          (
            baseline.yearly.reduce((s, r) => s + r.salary_m, 0) / baseline.yearly.length
          ).toFixed(1)
        )
      : 1.0;
  const curSalM = overrides.annual_salary_m ?? baseAvgSalM;

  const deltaColor =
    !result || Math.abs(result.delta_trade_value) < 50_000
      ? 'text-slate-500'
      : result.delta_trade_value > 0
      ? 'text-emerald-700'
      : 'text-red-600';

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Revalue Player">
      {/* Subtle Backdrop */}
      <div className="fixed inset-0 bg-slate-950/25 transition-opacity" onClick={onClose} />

      {/* Pure-White Editorial Slide-Over Drawer */}
      <aside className="relative z-10 w-full sm:w-[430px] max-w-full h-full bg-white border-l border-slate-200 flex flex-col shadow-xl">
        {/* Sticky Header */}
        <div className="shrink-0 px-4 pt-3.5 pb-3 border-b border-slate-200 bg-white">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <h2 className="text-[14px] font-bold text-slate-950 tracking-tight">Revalue Player</h2>
                <span className="text-[11px] text-slate-500 truncate">
                  {playerName}
                  {playerPosition ? ` · ${playerPosition}` : ''}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {hasOverrides && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-[10.5px] font-medium text-slate-600 hover:text-slate-950 hover:underline"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyLink}
                className="text-[10.5px] font-medium text-slate-600 hover:text-slate-950 hover:underline"
              >
                {copiedLink ? 'Copied!' : 'Copy Link'}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close drawer"
                className="w-6 h-6 flex items-center justify-center rounded text-slate-500 hover:text-slate-950 hover:bg-slate-100 text-[16px] leading-none"
              >
                &times;
              </button>
            </div>
          </div>

          {/* Live Exact Comparison Strip */}
          {result && (
            <div
              className={`mt-3 pt-2.5 border-t border-slate-200/80 grid grid-cols-3 gap-2 tabular-nums transition-opacity duration-150 ${
                calculating ? 'opacity-65' : 'opacity-100'
              }`}
            >
              <div>
                <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                  Trade Value
                </div>
                <div className="mt-0.5 flex items-baseline gap-1.5 flex-wrap">
                  <span className="text-[15px] font-bold text-slate-950 leading-none">
                    {fmtDollar(result.custom_trade_value, true)}
                  </span>
                </div>
                <div className={`mt-0.5 text-[10px] font-semibold ${deltaColor}`}>
                  {Math.abs(result.delta_trade_value) < 50_000
                    ? `Base ${fmtDollar(result.baseline_trade_value, true)}`
                    : `${fmtDollar(result.delta_trade_value, true)} vs base`}
                </div>
              </div>

              <div>
                <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                  {baseline?.year1 ?? 2027} WAR
                </div>
                <div className="mt-0.5 text-[14px] font-bold text-slate-900 leading-none">
                  {result.custom_year1_war.toFixed(1)}
                  {result.year1_wrc_plus != null && mode === 'hitting' && (
                    <span className="ml-1 text-[10px] font-medium text-slate-500">
                      ({Math.round(result.year1_wrc_plus)} wRC+)
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-400">
                  base {result.baseline_year1_war.toFixed(1)} · tot {result.total_war.toFixed(1)}
                </div>
              </div>

              <div className="text-right">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                  P10 – P90
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-slate-800 leading-tight whitespace-nowrap">
                  {fmtDollar(result.custom_p10, true)}
                </div>
                <div className="text-[11px] font-semibold text-slate-800 leading-tight whitespace-nowrap">
                  {fmtDollar(result.custom_p90, true)}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-5 text-[11px]">
          {loadingBase && (
            <div className="py-8 text-center text-slate-500">Loading exact engine snapshot…</div>
          )}
          {baseError && (
            <div className="py-6 text-center text-slate-600">
              {baseError}
            </div>
          )}

          {baseline && !loadingBase && !baseError && (
            <>
              {/* Two-Way Mode Switcher */}
              {baseline.is_two_way && (
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Two-Way Side
                  </span>
                  <div className="inline-flex items-center gap-3">
                    {(['hitting', 'pitching'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMode(m)}
                        className={`pb-0.5 text-[11px] font-semibold border-b-2 transition-colors ${
                          mode === m
                            ? 'border-slate-900 text-slate-900'
                            : 'border-transparent text-slate-400 hover:text-slate-800'
                        }`}
                      >
                        {m === 'hitting' ? 'Batting' : 'Pitching'}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Section 1: On-Field Performance (Year 1 → Shifts Aging Curve) */}
              <div className="space-y-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {mode === 'hitting' ? 'Hitting & Defense' : 'Pitching Profile'} ({baseline.year1} → Aging Curve)
                </div>

                {mode === 'hitting' ? (
                  <>
                    <SliderRow
                      label="wOBA"
                      value={curWoba}
                      baselineText={baseline.hitting.woba != null ? baseline.hitting.woba.toFixed(3).replace(/^0/, '') : '.316'}
                      min={0.220}
                      max={0.450}
                      step={0.002}
                      decimals={3}
                      onChange={(v) => setField('woba', v)}
                    />
                    <SliderRow
                      label="Games"
                      value={curGBat}
                      baselineText={`${baseline.hitting.g_bat ?? 140} G`}
                      min={20}
                      max={162}
                      step={1}
                      decimals={0}
                      suffix="G"
                      onChange={(v) => setField('g_bat', Math.round(v))}
                    />

                    {/* 9-way Position Selector */}
                    <div className="space-y-1">
                      <div className="flex items-baseline justify-between text-[11px]">
                        <span className="font-semibold text-slate-800">Position</span>
                        <span className="text-[10px] text-slate-400">base {baseline.hitting.position}</span>
                      </div>
                      <div className="grid grid-cols-9 gap-1">
                        {POSITIONS.map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setField('position', p)}
                            className={`py-1 text-[10px] font-semibold rounded border transition-colors ${
                              curPos === p
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    </div>

                    <SliderRow
                      label="Fielding (FRV)"
                      value={curFld}
                      baselineText={`${baseline.hitting.fielding_runs >= 0 ? '+' : ''}${baseline.hitting.fielding_runs.toFixed(1)}`}
                      min={-20}
                      max={25}
                      step={0.5}
                      decimals={1}
                      onChange={(v) => setField('fielding_runs', v)}
                    />
                    <SliderRow
                      label="Baserunning (BsR)"
                      value={curBsr}
                      baselineText={`${baseline.hitting.bsr >= 0 ? '+' : ''}${baseline.hitting.bsr.toFixed(1)}`}
                      min={-10}
                      max={12}
                      step={0.5}
                      decimals={1}
                      onChange={(v) => setField('bsr', v)}
                    />
                  </>
                ) : (
                  <>
                    <SliderRow
                      label="FIP"
                      value={curFip}
                      baselineText={baseline.pitching.fip != null ? baseline.pitching.fip.toFixed(2) : '4.00'}
                      min={2.00}
                      max={6.00}
                      step={0.05}
                      decimals={2}
                      onChange={(v) => setField('fip', v)}
                    />
                    <SliderRow
                      label="Innings (IP)"
                      value={curIp}
                      baselineText={`${baseline.pitching.ip?.toFixed(1) ?? '150.0'} IP`}
                      min={20}
                      max={220}
                      step={1}
                      decimals={0}
                      suffix="IP"
                      onChange={(v) => setField('ip', Math.round(v))}
                    />

                    {/* Role Selector */}
                    <div className="space-y-1">
                      <div className="flex items-baseline justify-between text-[11px]">
                        <span className="font-semibold text-slate-800">Role</span>
                        <span className="text-[10px] text-slate-400">base {baseline.pitching.role}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(['SP', 'RP'] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => {
                              setField('role', r);
                              if (r === 'RP' && curIp > 95) setField('ip', 65);
                              if (r === 'SP' && curIp < 90) setField('ip', 155);
                            }}
                            className={`py-1 text-[11px] font-semibold rounded border transition-colors ${
                              curRole === r
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            {r === 'SP' ? 'Starter (SP)' : 'Reliever (RP)'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {curRole === 'RP' && (
                      <SliderRow
                        label="Leverage (gmLI)"
                        value={curGmli}
                        baselineText={baseline.pitching.gmli.toFixed(2)}
                        min={0.60}
                        max={2.00}
                        step={0.05}
                        decimals={2}
                        onChange={(v) => setField('gmli', v)}
                      />
                    )}
                  </>
                )}
              </div>

              {/* Section 2: Contract & Control */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Contract &amp; Control
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowByYear((v) => !v)}
                    className="text-[10.5px] font-medium text-slate-600 hover:text-slate-950 hover:underline"
                  >
                    Edit by Year &amp; Options {showByYear ? '▴' : '▾'}
                  </button>
                </div>

                <SliderRow
                  label="Years of Control"
                  value={curYrs}
                  baselineText={`${baseline.years_control}y`}
                  min={1}
                  max={10}
                  step={1}
                  decimals={0}
                  suffix="y"
                  onChange={(v) => setField('years_control', Math.round(v))}
                />

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-slate-800">Contract Structure</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {CONTRACT_STATUS_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          setField('contract_status', opt.value === 'current' ? undefined : opt.value)
                        }
                        className={`py-1 text-[10.5px] font-semibold rounded border transition-colors ${
                          curContractStatus === opt.value
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <SliderRow
                  label="Annual Salary"
                  value={curSalM}
                  baselineText={`avg $${baseAvgSalM.toFixed(1)}M`}
                  min={0}
                  max={60}
                  step={0.5}
                  decimals={1}
                  suffix="M"
                  onChange={(v) => setField('annual_salary_m', v)}
                />

                {/* Expandable Edit by Year & Options Mini-Table */}
                {showByYear && result && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <div className="grid grid-cols-[40px_1fr_54px_50px_48px] gap-1 text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Year</span>
                      <span>Status / Option</span>
                      <span className="text-right">Sal $M</span>
                      <span className="text-right">BO $M</span>
                      <span className="text-right">WAR</span>
                    </div>
                    {result.rows.map((r) => {
                      const rowSt = overrides.yearly_statuses?.[r.year] ?? r.status;
                      const showBo = isOptionStatus(rowSt);
                      return (
                        <div
                          key={r.year}
                          className="grid grid-cols-[40px_1fr_54px_50px_48px] gap-1 items-center tabular-nums"
                        >
                          <span className="font-semibold text-slate-800">{r.year}</span>
                          <select
                            value={rowSt === 'Team Option' ? 'Club Option' : rowSt}
                            onChange={(e) => {
                              const val = e.target.value;
                              setOverrides((prev) => ({
                                ...prev,
                                yearly_statuses: { ...(prev.yearly_statuses || {}), [r.year]: val },
                              }));
                            }}
                            className="text-[10px] border border-slate-300 rounded px-1 py-0.5 bg-white text-slate-800"
                          >
                            {ROW_STATUS_CHOICES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            max="80"
                            value={
                              overrides.yearly_salaries_m?.[r.year] !== undefined
                                ? overrides.yearly_salaries_m[r.year]
                                : Number((r.nominal_sal / 1e6).toFixed(1))
                            }
                            onChange={(e) => {
                              const n = parseFloat(e.target.value);
                              if (!isNaN(n)) {
                                setOverrides((prev) => ({
                                  ...prev,
                                  yearly_salaries_m: { ...(prev.yearly_salaries_m || {}), [r.year]: Math.max(0, n) },
                                }));
                              }
                            }}
                            className="w-full text-right text-[10.5px] border border-slate-300 rounded px-1 py-0.5 tabular-nums"
                          />
                          {showBo ? (
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              max="30"
                              placeholder="0"
                              value={overrides.yearly_buyouts_m?.[r.year] ?? ''}
                              onChange={(e) => {
                                const n = parseFloat(e.target.value);
                                setOverrides((prev) => {
                                  const nextBo = { ...(prev.yearly_buyouts_m || {}) };
                                  if (isNaN(n)) delete nextBo[r.year];
                                  else nextBo[r.year] = Math.max(0, n);
                                  return { ...prev, yearly_buyouts_m: nextBo };
                                });
                              }}
                              className="w-full text-right text-[10.5px] border border-slate-300 rounded px-1 py-0.5 tabular-nums"
                            />
                          ) : (
                            <span className="text-right text-[10px] text-slate-300 pr-1">—</span>
                          )}
                          <input
                            type="number"
                            step="0.1"
                            min="-3"
                            max="13"
                            value={
                              overrides.yearly_wars?.[r.year] !== undefined
                                ? overrides.yearly_wars[r.year]
                                : Number(r.war.toFixed(1))
                            }
                            onChange={(e) => {
                              const n = parseFloat(e.target.value);
                              if (!isNaN(n)) {
                                setOverrides((prev) => ({
                                  ...prev,
                                  yearly_wars: { ...(prev.yearly_wars || {}), [r.year]: n },
                                }));
                              }
                            }}
                            className="w-full text-right text-[10.5px] border border-slate-300 rounded px-1 py-0.5 tabular-nums"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section 3: Exact Year-by-Year Ledger */}
              {result && (
                <div className="pt-4 border-t border-slate-200">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                    Revalued Control Ledger
                  </div>
                  <table className="w-full border-collapse text-[10.5px] tabular-nums">
                    <thead>
                      <tr className="text-[9.5px] uppercase tracking-wider text-slate-500 border-b-[1.5px] border-slate-900">
                        <th className="py-1 text-left font-semibold">Year</th>
                        <th className="py-1 text-left font-semibold">Status</th>
                        <th className="py-1 text-right font-semibold">WAR</th>
                        <th className="py-1 text-right font-semibold">Prod $</th>
                        <th className="py-1 text-right font-semibold">Sal $</th>
                        <th className="py-1 text-right font-semibold">Surplus</th>
                      </tr>
                    </thead>
                    <tbody className="text-slate-900">
                      {result.rows.map((r) => (
                        <tr key={r.year} className="border-b border-slate-200/75">
                          <td className="py-1 font-semibold">{r.year}</td>
                          <td className="py-1 text-slate-600 truncate max-w-[82px]">{r.status}</td>
                          <td className="py-1 text-right">{r.war.toFixed(1)}</td>
                          <td className="py-1 text-right">{fmtDollar(r.nominal_prod)}</td>
                          <td className="py-1 text-right text-slate-600">
                            {fmtDollar(r.nominal_sal)}
                            {r.salary_is_projected ? '*' : ''}
                          </td>
                          <td
                            className={`py-1 text-right font-semibold ${
                              r.nominal_surplus >= 0 ? 'text-emerald-700' : 'text-red-600'
                            }`}
                          >
                            {fmtDollar(r.nominal_surplus, true)}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-100/90 font-semibold border-t border-slate-300">
                        <td className="py-1.5" colSpan={2}>
                          Control Total
                        </td>
                        <td className="py-1.5 text-right">{result.total_war.toFixed(1)}</td>
                        <td className="py-1.5 text-right">{fmtDollar(result.total_nominal_prod)}</td>
                        <td className="py-1.5 text-right">{fmtDollar(result.total_nominal_sal)}</td>
                        <td
                          className={`py-1.5 text-right ${
                            result.total_nominal_surplus >= 0 ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {fmtDollar(result.total_nominal_surplus, true)}
                        </td>
                      </tr>
                      <tr className="text-slate-500 border-b border-slate-200">
                        <td className="py-1" colSpan={5}>
                          PV, Risk &amp; Option Adj.
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {fmtDollar(result.pv_risk_adj, true)}
                        </td>
                      </tr>
                      <tr className="font-bold text-slate-950">
                        <td className="py-1.5" colSpan={5}>
                          Revalued Trade Value
                        </td>
                        <td
                          className={`py-1.5 text-right ${
                            result.custom_trade_value >= 0 ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {fmtDollar(result.custom_trade_value, true)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
};

export default RevaluePlayerDrawer;
