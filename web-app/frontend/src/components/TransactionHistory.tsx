import React, { Fragment } from 'react';
import { Link } from 'react-router-dom';
import type { Transaction } from '../services/api';
import TeamLogo from './TeamLogo';

// ── Type badge config ────────────────────────────────────────
const TYPE_CONFIG: Record<string, { label: string; bg: string; text: string }> = {
  TR:  { label: 'Trade',          bg: 'bg-navy-700/10 border border-navy-700/20', text: 'text-navy-700' },
  SGN: { label: 'Signed',         bg: 'bg-gain/10 border border-gain/25',         text: 'text-gain'     },
  SFA: { label: 'Signed (FA)',    bg: 'bg-gain/10 border border-gain/25',         text: 'text-gain'     },
  DFA: { label: 'DFA',            bg: 'bg-loss/10 border border-loss/25',         text: 'text-loss'     },
  FA:  { label: 'Free Agent',     bg: 'bg-paper border border-hairline',          text: 'text-slate-700' },
  CL:  { label: 'Claimed',        bg: 'bg-paper border border-hairline',          text: 'text-slate-700' },
  WV:  { label: 'Waiver',         bg: 'bg-paper border border-hairline',          text: 'text-slate-700' },
  SC:  { label: 'Status',         bg: 'bg-paper border border-hairline',          text: 'text-slate-600' },
  SE:  { label: 'Selected',       bg: 'bg-paper border border-hairline',          text: 'text-slate-700' },
  RET: { label: 'Retired',        bg: 'bg-paper border border-hairline',          text: 'text-slate-600' },
  REL: { label: 'Released',       bg: 'bg-loss/10 border border-loss/25',         text: 'text-loss'     },
};

const DEFAULT_TYPE = { label: 'Transaction', bg: 'bg-paper border border-hairline', text: 'text-slate-600' };

// ── Helpers ──────────────────────────────────────────────────
function formatDate(dateStr: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatYear(dateStr: string): string {
  if (!dateStr) return '';
  return dateStr.slice(0, 4);
}

function fixArticleGrammar(text: string): string {
  // Normalize Spotrac's "an 10 year..." -> "a 10 year...", preserving "an" before
  // vowel-sound numbers (8, 11, 18, 80-89).
  return text.replace(/\b([Aa])n (\d+)\b/g, (match, aChar, numStr) => {
    const n = Number(numStr);
    const vowelNum = n === 8 || n === 11 || n === 18 || (n >= 80 && n <= 89);
    return vowelNum ? match : `${aChar} ${numStr}`;
  });
}

/** Render description with player names as hyperlinks */
function DescriptionWithLinks({
  description,
  linkedPlayers,
}: {
  description: string;
  linkedPlayers: Transaction['linkedPlayers'];
}) {
  const cleanDesc = fixArticleGrammar(description);
  if (!linkedPlayers.length) {
    return <span>{cleanDesc}</span>;
  }

  // Sort by position in string (longest name first to avoid partial matches)
  const sorted = [...linkedPlayers].sort((a, b) => b.name.length - a.name.length);

  // Build a list of segments: text or link
  type Segment = { type: 'text'; value: string } | { type: 'link'; name: string; id: number };
  const segments: Segment[] = [];

  // Find all player name occurrences and their positions
  const markers: { start: number; end: number; name: string; id: number }[] = [];
  for (const p of sorted) {
    let searchFrom = 0;
    while (true) {
      const idx = cleanDesc.indexOf(p.name, searchFrom);
      if (idx === -1) break;
      // Check for overlap with existing markers
      const overlaps = markers.some(
        (m) => idx < m.end && idx + p.name.length > m.start
      );
      if (!overlaps) {
        markers.push({ start: idx, end: idx + p.name.length, name: p.name, id: p.mlbId });
      }
      searchFrom = idx + 1;
    }
  }

  // Sort markers by position
  markers.sort((a, b) => a.start - b.start);

  let cursor = 0;
  for (const m of markers) {
    if (m.start > cursor) {
      segments.push({ type: 'text', value: cleanDesc.slice(cursor, m.start) });
    }
    segments.push({ type: 'link', name: m.name, id: m.id });
    cursor = m.end;
  }
  if (cursor < cleanDesc.length) {
    segments.push({ type: 'text', value: cleanDesc.slice(cursor) });
  }

  return (
    <span>
      {segments.map((seg, i) =>
        seg.type === 'link' ? (
          <Link
            key={i}
            to={`/players/${seg.id}`}
            className="text-accent-blue hover:underline font-medium transition-colors"
          >
            {seg.name}
          </Link>
        ) : (
          <Fragment key={i}>{seg.value}</Fragment>
        )
      )}
    </span>
  );
}

// ── Main Component ───────────────────────────────────────────
interface TransactionHistoryProps {
  transactions: Transaction[];
  teamColor: string;
}

const TransactionHistory: React.FC<TransactionHistoryProps> = ({ transactions }) => {
  if (!transactions.length) return null;

  // Group transactions by year for visual separation
  const yearGroups: { year: string; items: Transaction[] }[] = [];
  let currentYear = '';
  for (const txn of transactions) {
    const yr = formatYear(txn.date);
    if (yr !== currentYear) {
      yearGroups.push({ year: yr, items: [] });
      currentYear = yr;
    }
    yearGroups[yearGroups.length - 1].items.push(txn);
  }

  return (
    <div className="divide-y divide-hairline border border-hairline bg-white">
      {yearGroups.map((group) => (
        <div key={group.year}>
          {/* Editorial year strip */}
          <div className="px-3.5 py-1.5 bg-paper border-b border-hairline flex items-center justify-between">
            <span className="text-[11px] font-mono font-bold text-slate-600 uppercase tracking-wider">
              {group.year}
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              {group.items.length} {group.items.length === 1 ? 'entry' : 'entries'}
            </span>
          </div>

          {/* Flat ledger rows */}
          <div className="divide-y divide-hairline/70">
            {group.items.map((txn, idx) => {
              const cfg = TYPE_CONFIG[txn.typeCode] ?? DEFAULT_TYPE;

              return (
                <div
                  key={txn.id}
                  className={`px-3.5 py-2.5 transition-colors hover:bg-slate-100/70 ${
                    idx % 2 === 0 ? 'bg-white' : 'bg-paper/60'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className={`text-[10px] font-mono uppercase tracking-wider px-1.5 py-px rounded-sm font-semibold ${cfg.bg} ${cfg.text}`}>
                      {cfg.label}
                    </span>

                      {/* Date */}
                      <span className="text-xs text-slate-500">{formatDate(txn.date)}</span>

                      {/* Team flow arrow (for trades / moves) */}
                      {(txn.fromTeam || txn.toTeam) && (
                        <span className="inline-flex items-center gap-1.5 ml-auto text-xs font-mono text-slate-600">
                          {txn.fromTeam && (
                            <span className="inline-flex items-center gap-1 shrink-0">
                              <TeamLogo team={txn.fromTeam} size={14} />
                              <span>{txn.fromTeam}</span>
                            </span>
                          )}
                          {txn.fromTeam && txn.toTeam && (
                            <svg className="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                            </svg>
                          )}
                          {txn.toTeam && (
                            <span className="inline-flex items-center gap-1 shrink-0">
                              <TeamLogo team={txn.toTeam} size={14} />
                              <span>{txn.toTeam}</span>
                            </span>
                          )}
                        </span>
                      )}
                    </div>

                  <p className="text-[13px] text-slate-700 leading-relaxed">
                    <DescriptionWithLinks
                      description={txn.description}
                      linkedPlayers={txn.linkedPlayers}
                    />
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
};

export default TransactionHistory;
