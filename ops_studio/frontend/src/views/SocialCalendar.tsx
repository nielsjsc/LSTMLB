import React, { useEffect, useState } from 'react';
import {
  CalendarDays,
  RefreshCw,
  Download,
  Send,
  FileText,
  Pin,
  RotateCcw,
  Search,
  CheckCircle2,
  AlertCircle,
  Sparkles,
} from 'lucide-react';
import {
  api,
  BufferStatus,
  FeaturedCalendarDay,
  PastTradeSearchHit,
} from '../api';

const fmtM = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtShortDate = (iso: string) => {
  const dt = new Date(iso + 'T12:00:00');
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
};

const MATCH_STYLES: Record<string, string> = {
  on_this_day: 'bg-red-50 text-red-700 border-red-200',
  pinned: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  featured: 'bg-slate-100 text-slate-700 border-slate-200',
};

const MATCH_LABELS: Record<string, string> = {
  on_this_day: 'On This Day',
  pinned: 'Pinned',
  featured: 'Featured',
};

const QUEUE_STYLES: Record<string, string> = {
  scheduled: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  sent: 'bg-blue-50 text-blue-700 border-blue-200',
  draft: 'bg-amber-50 text-amber-700 border-amber-200',
  not_queued: 'bg-slate-50 text-slate-500 border-slate-200',
};

const QUEUE_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  sent: 'Sent',
  draft: 'Draft',
  not_queued: 'Not Queued',
};

export default function SocialCalendar() {
  const [daysCount, setDaysCount] = useState<14 | 30>(30);
  const [days, setDays] = useState<FeaturedCalendarDay[]>([]);
  const [buffer, setBuffer] = useState<BufferStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [publishTimePt, setPublishTimePt] = useState('09:00');
  const [useX, setUseX] = useState(true);
  const [useBsky, setUseBsky] = useState(true);
  const [useThreads, setUseThreads] = useState(true);
  const [dryRunMode, setDryRunMode] = useState(false);

  const [xDraft, setXDraft] = useState('');
  const [bskyDraft, setBskyDraft] = useState('');
  const [threadsDraft, setThreadsDraft] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [batching, setBatching] = useState(false);

  const [tradeQuery, setTradeQuery] = useState('');
  const [tradeHits, setTradeHits] = useState<PastTradeSearchHit[]>([]);
  const [searchingTrades, setSearchingTrades] = useState(false);

  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  const selectedDay = days.find((d) => d.calendar_date === selectedDate) || days[0] || null;

  async function loadCalendar(count = daysCount, showSpinner = true) {
    if (showSpinner) setLoading(true);
    else setRefreshing(true);
    try {
      const res = await api.getFeaturedCalendar(count, true);
      setDays(res.days);
      setBuffer(res.buffer);
      if (res.days.length > 0 && (!selectedDate || !res.days.some((d) => d.calendar_date === selectedDate))) {
        setSelectedDate(res.days[0].calendar_date);
      }
    } catch (err: any) {
      setNotice({ kind: 'err', msg: err?.message || 'Failed to load calendar' });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    loadCalendar(daysCount, true);
  }, [daysCount]);

  useEffect(() => {
    if (selectedDay) {
      setXDraft(selectedDay.x_text || '');
      setBskyDraft(selectedDay.bsky_text || '');
      setThreadsDraft(selectedDay.threads_text || '');
    }
  }, [selectedDay?.calendar_date, selectedDay?.trade_id]);

  useEffect(() => {
    const q = tradeQuery.trim();
    if (!q) {
      setTradeHits([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchingTrades(true);
      try {
        const res = await api.searchPastTrades(q, 12);
        setTradeHits(res.results);
      } catch {
        setTradeHits([]);
      } finally {
        setSearchingTrades(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [tradeQuery]);

  async function handlePinTrade(tradeId: number) {
    if (!selectedDay) return;
    setNotice(null);
    try {
      await api.pinFeaturedTrade(selectedDay.calendar_date, tradeId);
      setTradeQuery('');
      setTradeHits([]);
      setNotice({ kind: 'ok', msg: `Pinned Trade #${tradeId} for ${selectedDay.calendar_date}.` });
      await loadCalendar(daysCount, false);
    } catch (err: any) {
      setNotice({ kind: 'err', msg: err?.message || 'Failed to pin trade' });
    }
  }

  async function handleUnpinTrade() {
    if (!selectedDay) return;
    setNotice(null);
    try {
      await api.unpinFeaturedTrade(selectedDay.calendar_date);
      setNotice({ kind: 'ok', msg: `Reset ${selectedDay.calendar_date} back to automatic selection.` });
      await loadCalendar(daysCount, false);
    } catch (err: any) {
      setNotice({ kind: 'err', msg: err?.message || 'Failed to reset date' });
    }
  }

  async function handleSaveDraft() {
    if (!selectedDay) return;
    setSavingDraft(true);
    setNotice(null);
    try {
      await api.saveSocialDraft(selectedDay.calendar_date, {
        trade_id: selectedDay.trade_id,
        x_text: xDraft,
        bsky_text: bskyDraft,
        threads_text: threadsDraft,
      });
      setNotice({ kind: 'ok', msg: `Saved local draft for ${selectedDay.calendar_date}.` });
      await loadCalendar(daysCount, false);
    } catch (err: any) {
      setNotice({ kind: 'err', msg: err?.message || 'Failed to save draft' });
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleScheduleDay(saveToDraft: boolean) {
    if (!selectedDay) return;
    const channels = [
      useX ? 'x' : null,
      useBsky ? 'bluesky' : null,
      useThreads ? 'threads' : null,
    ].filter(Boolean) as string[];
    if (channels.length === 0) {
      setNotice({ kind: 'err', msg: 'Select at least one channel (X, Bluesky, or Threads).' });
      return;
    }
    setScheduling(true);
    setNotice(null);
    try {
      const res = await api.scheduleToBuffer({
        date: selectedDay.calendar_date,
        channels,
        publish_time_pt: publishTimePt,
        save_to_draft: saveToDraft,
        x_text: xDraft,
        bsky_text: bskyDraft,
        threads_text: threadsDraft,
        dry_run: dryRunMode,
      });
      if (res.dry_run) {
        setNotice({
          kind: 'ok',
          msg: `Dry-run preview (${channels.join(' + ').toUpperCase()}) for ${selectedDay.calendar_date} saved locally.`,
        });
      } else {
        setNotice({
          kind: 'ok',
          msg: `${saveToDraft ? 'Saved Buffer draft' : 'Scheduled to Buffer'} for ${selectedDay.calendar_date} (${channels.join(' + ').toUpperCase()}).`,
        });
      }
      await loadCalendar(daysCount, false);
    } catch (err: any) {
      setNotice({ kind: 'err', msg: err?.message || 'Buffer scheduling failed' });
    } finally {
      setScheduling(false);
    }
  }

  async function handleScheduleBatch() {
    const channels = [
      useX ? 'x' : null,
      useBsky ? 'bluesky' : null,
      useThreads ? 'threads' : null,
    ].filter(Boolean) as string[];
    if (channels.length === 0) {
      setNotice({ kind: 'err', msg: 'Select at least one channel (X, Bluesky, or Threads).' });
      return;
    }
    setBatching(true);
    setNotice(null);
    try {
      const res = await api.scheduleBatchToBuffer({
        count: 7,
        channels,
        publish_time_pt: publishTimePt,
        save_to_draft: false,
        dry_run: dryRunMode,
      });
      const chLbl = (res.channels || channels).map((c) => c.toUpperCase()).join(' + ');
      setNotice({
        kind: 'ok',
        msg: `${res.dry_run ? 'Dry-run previewed' : 'Scheduled'} ${res.scheduled_count} day(s) across ${chLbl} (cap ${res.capped_to}).`,
      });
      await loadCalendar(daysCount, false);
    } catch (err: any) {
      setNotice({ kind: 'err', msg: err?.message || 'Batch scheduling failed' });
    } finally {
      setBatching(false);
    }
  }

  const cardUrl = selectedDay
    ? `/api/ops/social/card/${selectedDay.trade_id}.png?match_type=${encodeURIComponent(
        selectedDay.match_type
      )}&date=${encodeURIComponent(selectedDay.calendar_date)}`
    : '';

  const xCh = buffer?.channels?.x;
  const bskyCh = buffer?.channels?.bluesky;
  const threadsCh = buffer?.channels?.threads;

  return (
    <div className="space-y-4">
      {/* Top Buffer Status & Batch Action Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-slate-700" />
            <span className="text-sm font-semibold text-slate-900">Social &amp; Trade Calendar</span>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium ${
              buffer?.connected
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                buffer?.connected ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            {buffer?.connected
              ? `Buffer Connected${buffer.organization_name ? ` · ${buffer.organization_name}` : ''}`
              : buffer?.reason || 'Missing BUFFER_API_KEY'}
          </span>

          {buffer?.connected && (
            <div className="flex items-center gap-2 text-xs font-mono">
              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700">
                X: {xCh ? `${xCh.queued}/${xCh.limit}` : 'Not linked'}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700">
                Bluesky: {bskyCh ? `${bskyCh.queued}/${bskyCh.limit}` : 'Not linked'}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700">
                Threads: {threadsCh ? `${threadsCh.queued}/${threadsCh.limit}` : 'Not linked'}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
            {([14, 30] as const).map((n) => (
              <button
                key={n}
                onClick={() => setDaysCount(n)}
                className={`px-2.5 py-1 rounded font-medium ${
                  daysCount === n ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                {n}d
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1">
            <span>Publish PT</span>
            <input
              type="time"
              value={publishTimePt}
              onChange={(e) => setPublishTimePt(e.target.value)}
              className="bg-transparent font-mono text-slate-900 focus:outline-none"
            />
          </label>

          <button
            onClick={() => loadCalendar(daysCount, false)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh Queue
          </button>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1 cursor-pointer">
            <input
              type="checkbox"
              checked={dryRunMode}
              onChange={(e) => setDryRunMode(e.target.checked)}
            />
            <span>Dry-Run</span>
          </label>

          <button
            onClick={handleScheduleBatch}
            disabled={batching || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0E1F3D] hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
          >
            <Send className="w-3.5 h-3.5" />
            {batching
              ? 'Scheduling…'
              : dryRunMode
              ? 'Preview Next 7 Days (Dry-Run)'
              : 'Schedule Next 7 Days (All Connected)'}
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-3.5 py-2.5 rounded-md border text-xs flex items-center justify-between gap-2 ${
            notice.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{notice.msg}</span>
          </div>
          <button onClick={() => setNotice(null)} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split: Calendar List (Left) + Day Inspector (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Upcoming Calendar List */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs">
          <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-semibold text-slate-700">
            <span>Upcoming {daysCount} Days (America/Los_Angeles)</span>
            <span className="font-mono text-slate-400">{days.length} days</span>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-400">Loading calendar…</div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[760px] overflow-y-auto">
              {days.map((day) => {
                const isSelected = selectedDay?.calendar_date === day.calendar_date;
                const teams = day.sides.map((s) => s.team).join(' / ');
                return (
                  <button
                    key={day.calendar_date}
                    onClick={() => setSelectedDate(day.calendar_date)}
                    className={`w-full text-left px-3.5 py-2.5 transition-colors flex items-start justify-between gap-2 ${
                      isSelected ? 'bg-slate-100/90 border-l-2 border-l-[#0E1F3D]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-slate-900">
                          {fmtShortDate(day.calendar_date)}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {day.calendar_date}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                            MATCH_STYLES[day.match_type] || MATCH_STYLES.featured
                          }`}
                        >
                          {MATCH_LABELS[day.match_type] || day.match_type}
                        </span>
                        {day.has_unquantified_cash && (
                          <span className="px-1.5 py-0.5 rounded border text-[10px] font-semibold bg-amber-50 text-amber-800 border-amber-200">
                            Unquantified Cash
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-700 mt-1 truncate">
                        <span className="font-semibold">{teams}</span>
                        <span className="text-slate-400"> · </span>
                        <span>
                          {day.winner || 'Even'} +{fmtM(Math.abs(day.surplus_diff))}
                        </span>
                        <span className="text-slate-400"> · </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {day.total_trade_war.toFixed(1)} WAR
                        </span>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                        QUEUE_STYLES[day.queue_status] || QUEUE_STYLES.not_queued
                      }`}
                    >
                      {QUEUE_LABELS[day.queue_status] || day.queue_status}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Day Inspector Panel */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-4 shadow-xs space-y-4">
          {!selectedDay ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Select a date to inspect or schedule its Featured Trade.
            </div>
          ) : (
            <>
              {/* Inspector Header + Pin / Reset Controls */}
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">
                      {fmtShortDate(selectedDay.calendar_date)} ({selectedDay.calendar_date})
                    </h3>
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                        MATCH_STYLES[selectedDay.match_type] || MATCH_STYLES.featured
                      }`}
                    >
                      {MATCH_LABELS[selectedDay.match_type] || selectedDay.match_type}
                    </span>
                    {selectedDay.has_unquantified_cash && (
                      <span className="px-2 py-0.5 rounded border text-[11px] font-semibold bg-amber-50 text-amber-800 border-amber-200">
                        Unquantified Cash
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Trade #{selectedDay.trade_id} ({selectedDay.trade_date}) &middot;{' '}
                    {selectedDay.winner_name || selectedDay.winner} +
                    {fmtM(Math.abs(selectedDay.surplus_diff))} net edge &middot;{' '}
                    {selectedDay.total_trade_war.toFixed(1)} WAR
                  </p>
                </div>

                {selectedDay.is_overridden && (
                  <button
                    onClick={handleUnpinTrade}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset to Auto
                  </button>
                )}
              </div>

              {/* Swap / Pin Trade Search */}
              <div className="relative">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Swap / Pin Different Trade for {selectedDay.calendar_date}
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={tradeQuery}
                    onChange={(e) => setTradeQuery(e.target.value)}
                    placeholder="Search past trades by player (e.g. Juan Soto), team (SD), or trade ID…"
                    className="w-full pl-8 pr-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-slate-400"
                  />
                </div>
                {(tradeHits.length > 0 || searchingTrades) && (
                  <div className="absolute left-0 right-0 z-20 mt-1 bg-white border border-slate-200 rounded-md shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100">
                    {searchingTrades ? (
                      <div className="px-3 py-2 text-xs text-slate-400">Searching…</div>
                    ) : (
                      tradeHits.map((h) => (
                        <button
                          key={h.trade_id}
                          onClick={() => handlePinTrade(h.trade_id)}
                          className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-900 truncate">
                              #{h.trade_id} · {h.date} · {h.description}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {h.winner || 'Even'} +{fmtM(Math.abs(h.surplus_diff))} ·{' '}
                              {h.total_trade_war.toFixed(1)} WAR
                            </div>
                          </div>
                          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-semibold">
                            <Pin className="w-3 h-3" /> Pin
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Live 1200x675 PNG Card Preview */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Editorial Trade Card Preview (1200×675)
                  </span>
                  <a
                    href={cardUrl}
                    download={`baseballvalues_trade_${selectedDay.trade_id}_${selectedDay.calendar_date}.png`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E1F3D] hover:underline"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download PNG
                  </a>
                </div>
                <div className="border border-slate-200 rounded-md overflow-hidden bg-slate-50 aspect-[16/9]">
                  <img
                    key={cardUrl}
                    src={cardUrl}
                    alt={`Trade #${selectedDay.trade_id} graphic`}
                    className="w-full h-full object-contain"
                  />
                </div>
              </div>

              {/* Editable Platform Captions */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                      X Caption (No URL)
                    </label>
                    <span
                      className={`text-[11px] font-mono ${
                        xDraft.length > 280 ? 'text-red-600 font-bold' : 'text-slate-400'
                      }`}
                    >
                      {xDraft.length}/280
                    </span>
                  </div>
                  <textarea
                    rows={5}
                    value={xDraft}
                    onChange={(e) => setXDraft(e.target.value)}
                    className="w-full p-2.5 rounded-md border border-slate-200 text-xs text-slate-900 font-sans focus:outline-none focus:border-slate-400"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                      Bluesky Caption (With Link)
                    </label>
                    <span
                      className={`text-[11px] font-mono ${
                        bskyDraft.length > 300 ? 'text-red-600 font-bold' : 'text-slate-400'
                      }`}
                    >
                      {bskyDraft.length}/300
                    </span>
                  </div>
                  <textarea
                    rows={5}
                    value={bskyDraft}
                    onChange={(e) => setBskyDraft(e.target.value)}
                    className="w-full p-2.5 rounded-md border border-slate-200 text-xs text-slate-900 font-sans focus:outline-none focus:border-slate-400"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    Threads Caption (With Link)
                  </label>
                  <span
                    className={`text-[11px] font-mono ${
                      threadsDraft.length > 500 ? 'text-red-600 font-bold' : 'text-slate-400'
                    }`}
                  >
                    {threadsDraft.length}/500
                  </span>
                </div>
                <textarea
                  rows={4}
                  value={threadsDraft}
                  onChange={(e) => setThreadsDraft(e.target.value)}
                  className="w-full p-2.5 rounded-md border border-slate-200 text-xs text-slate-900 font-sans focus:outline-none focus:border-slate-400"
                />
              </div>

              {/* Footer Action Bar */}
              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 font-medium">
                    <input
                      type="checkbox"
                      checked={useX}
                      onChange={(e) => setUseX(e.target.checked)}
                    />
                    X
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 font-medium">
                    <input
                      type="checkbox"
                      checked={useBsky}
                      onChange={(e) => setUseBsky(e.target.checked)}
                    />
                    Bluesky
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 font-medium">
                    <input
                      type="checkbox"
                      checked={useThreads}
                      onChange={(e) => setUseThreads(e.target.checked)}
                    />
                    Threads
                  </label>
                  <button
                    onClick={() => {
                      setXDraft(selectedDay.default_x_text);
                      setBskyDraft(selectedDay.default_bsky_text);
                      setThreadsDraft(selectedDay.default_threads_text);
                    }}
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Regenerate Copy
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={handleSaveDraft}
                    disabled={savingDraft}
                    className="px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                  >
                    {savingDraft ? 'Saving…' : 'Save Local Draft'}
                  </button>
                  <button
                    onClick={() => handleScheduleDay(true)}
                    disabled={scheduling}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Save as Buffer Draft
                  </button>
                  <button
                    onClick={() => handleScheduleDay(false)}
                    disabled={
                      scheduling ||
                      xDraft.length > 280 ||
                      bskyDraft.length > 300 ||
                      threadsDraft.length > 500
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0E1F3D] hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {scheduling ? 'Scheduling…' : dryRunMode ? 'Preview Dry-Run' : 'Schedule to Buffer'}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
