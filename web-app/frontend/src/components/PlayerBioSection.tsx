import React from 'react';
import type { PlayerInfo } from '../services/api';

function formatBirthDate(dateStr: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatBirthplace(bio: PlayerInfo['bio']): string {
  const parts = [bio.birthCity, bio.birthStateProvince, bio.birthCountry].filter(Boolean);
  return parts.join(', ');
}

function formatDebutDate(dateStr: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDraft(draft: PlayerInfo['draft']): string {
  if (!draft) return '';
  const parts: string[] = [];
  if (draft.year) parts.push(String(draft.year));
  if (draft.round && draft.pickNumber) {
    parts.push(`Rd ${draft.round}, #${draft.pickNumber}`);
  }
  if (draft.team) parts.push(draft.team);
  return parts.join(' · ');
}

/**
 * Normalize MLB award names into concise, high-signal career honors
 * (consolidates AL/NL duplicates and drops minor/pool/magazine awards).
 */
const AWARD_PRIORITY: Record<string, number> = {
  'Hall of Fame': 1,
  MVP: 2,
  'Cy Young': 3,
  'World Series': 4,
  'WS MVP': 5,
  'All-Star': 6,
  ROY: 7,
  'Gold Glove': 8,
  'Platinum Glove': 9,
  'Silver Slugger': 10,
};

function normalizeMajorAward(rawName: string): string | null {
  const n = rawName.trim();
  const lower = n.toLowerCase();

  if (lower.includes('hall of fame')) return 'Hall of Fame';
  if (lower === 'al mvp' || lower === 'nl mvp' || lower === 'most valuable player') return 'MVP';
  if (lower.includes('cy young')) return 'Cy Young';
  if (lower.includes('world series mvp')) return 'WS MVP';
  if (lower.includes('world series champ')) return 'World Series';
  if (lower === 'al all-star' || lower === 'nl all-star' || lower === 'all-star') return 'All-Star';
  if (lower.includes('jackie robinson') && lower.includes('rookie of the year')) return 'ROY';
  if (lower === 'al rookie of the year' || lower === 'nl rookie of the year') return 'ROY';
  if (lower.includes('platinum glove')) return 'Platinum Glove';
  if (lower.includes('gold glove')) return 'Gold Glove';
  if (lower.includes('silver slugger')) return 'Silver Slugger';

  return null;
}

function groupMajorAwards(awards: PlayerInfo['awards']): { name: string; seasons: string[] }[] {
  const map = new Map<string, Set<string>>();
  for (const a of awards) {
    const canonical = normalizeMajorAward(a.name);
    if (!canonical) continue;
    if (!map.has(canonical)) map.set(canonical, new Set());
    map.get(canonical)!.add(a.season);
  }
  return Array.from(map.entries())
    .sort((a, b) => (AWARD_PRIORITY[a[0]] ?? 99) - (AWARD_PRIORITY[b[0]] ?? 99))
    .map(([name, seasons]) => ({ name, seasons: Array.from(seasons).sort() }));
}

interface PlayerBioSectionProps {
  info: PlayerInfo;
  teamColor?: string;
}

const PlayerBioSection: React.FC<PlayerBioSectionProps> = ({ info }) => {
  const { bio, awards, draft } = info;
  const grouped = groupMajorAwards(awards);
  const birthplace = formatBirthplace(bio);
  const draftStr = formatDraft(draft);

  const items: string[] = [];
  if (bio.height && bio.weight) items.push(`${bio.height}, ${bio.weight} lbs`);
  if (bio.batSide && bio.pitchHand) items.push(`B/T: ${bio.batSide}/${bio.pitchHand}`);
  if (bio.birthDate) {
    items.push(
      `Born ${formatBirthDate(bio.birthDate)}${birthplace ? ` (${birthplace})` : ''}`
    );
  }
  if (draftStr) {
    items.push(`Drafted ${draftStr}`);
  } else if (bio.birthCountry && bio.birthCountry !== 'USA') {
    items.push('Int’l Free Agent');
  }
  if (bio.mlbDebutDate) items.push(`Debut ${formatDebutDate(bio.mlbDebutDate)}`);

  if (items.length === 0 && grouped.length === 0) return null;

  return (
    <div className="space-y-2">
      {items.length > 0 && (
        <p className="text-xs text-slate-600 leading-relaxed">
          {items.map((item, idx) => (
            <React.Fragment key={idx}>
              {idx > 0 && <span className="text-slate-300 mx-1.5">&middot;</span>}
              <span>{item}</span>
            </React.Fragment>
          ))}
        </p>
      )}

      {grouped.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {grouped.map(({ name, seasons }) => (
            <span
              key={name}
              title={seasons.join(', ')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm text-[11px] font-medium bg-white border border-slate-200 text-slate-700"
            >
              {seasons.length > 1 && (
                <span className="font-mono font-bold text-slate-900">{seasons.length}&times;</span>
              )}
              <span>{name}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

export default PlayerBioSection;
