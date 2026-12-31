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

  return (
    <div className="divide-y divide-slate-200/75 border-t border-slate-200/80 bg-white">
      {transactions.map((txn) => {
        const cfg = TYPE_CONFIG[txn.typeCode] ?? DEFAULT_TYPE;
        return (
          <div
            key={txn.id}
            className="py-2 transition-colors hover:bg-slate-50/70 grid grid-cols-1 sm:grid-cols-[96px_1fr] gap-x-4 gap-y-0.5 items-baseline"
          >
            <div className="flex items-center gap-2 sm:block">
              <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                {formatDate(txn.date)}
              </span>
              <span className={`sm:hidden text-[9.5px] uppercase tracking-wider font-semibold ${cfg.text}`}>
                {cfg.label}
              </span>
            </div>

            <div className="min-w-0">
              <p className="text-[11px] md:text-[11.5px] text-slate-800 leading-snug">
                <span className={`hidden sm:inline font-semibold mr-1.5 ${cfg.text}`}>
                  {cfg.label}:
                </span>
                <DescriptionWithLinks
                  description={txn.description}
                  linkedPlayers={txn.linkedPlayers}
                />
                {(txn.fromTeam || txn.toTeam) && (
                  <span className="inline-flex items-center gap-1 ml-2 text-[10.5px] text-slate-500 align-middle">
                    {txn.fromTeam && (
                      <span className="inline-flex items-center gap-0.5">
                        <TeamLogo team={txn.fromTeam} size={12} />
                        <span>{txn.fromTeam}</span>
                      </span>
                    )}
                    {txn.fromTeam && txn.toTeam && <span className="text-slate-400">&rarr;</span>}
                    {txn.toTeam && (
                      <span className="inline-flex items-center gap-0.5">
                        <TeamLogo team={txn.toTeam} size={12} />
                        <span>{txn.toTeam}</span>
                      </span>
                    )}
                  </span>
                )}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default TransactionHistory;
