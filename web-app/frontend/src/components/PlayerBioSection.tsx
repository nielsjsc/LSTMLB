import React from 'react';
import type { PlayerInfo } from '../services/api';

function formatBirthDate(dateStr: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDebutDate(dateStr: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function shortHand(val: string | null | undefined): string {
  if (!val) return '';
  const l = val.trim().toLowerCase();
  if (l.startsWith('l')) return 'L';
  if (l.startsWith('r')) return 'R';
  if (l.startsWith('s') || l.startsWith('b')) return 'S';
  return val;
}

function formatDraft(draft: PlayerInfo['draft']): string {
  if (!draft) return '';
  const parts: string[] = [];
  if (draft.year) parts.push(String(draft.year));
  if (draft.round && draft.pickNumber) {
    parts.push(`Rd ${draft.round} #${draft.pickNumber}`);
  }
  return parts.join(' ');
}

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
  const lower = rawName.trim().toLowerCase();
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
  age?: number | null;
}

const PlayerBioSection: React.FC<PlayerBioSectionProps> = ({ info, age }) => {
  const { bio, awards, draft } = info;
  const grouped = groupMajorAwards(awards);
  const draftStr = formatDraft(draft);

  const items: string[] = [];
  if (age != null) items.push(`Age ${Math.round(age)}`);
  if (bio.height && bio.weight) items.push(`${bio.height}, ${bio.weight} lbs`);
  if (bio.batSide && bio.pitchHand) {
    items.push(`B/T: ${shortHand(bio.batSide)}/${shortHand(bio.pitchHand)}`);
  }
  if (bio.birthDate) items.push(`Born ${formatBirthDate(bio.birthDate)}`);
  if (draftStr) items.push(`Drafted ${draftStr}`);
  if (bio.mlbDebutDate) items.push(`Debut ${formatDebutDate(bio.mlbDebutDate)}`);

  if (items.length === 0 && grouped.length === 0) return null;

  return (
    <div className="space-y-1">
      {items.length > 0 && (
        <p className="text-xs text-slate-500 leading-relaxed">
          {items.map((item, idx) => (
            <React.Fragment key={idx}>
              {idx > 0 && <span className="text-slate-300 mx-1.5">&middot;</span>}
              <span>{item}</span>
            </React.Fragment>
          ))}
        </p>
      )}

      {grouped.length > 0 && (
        <p className="text-xs text-slate-600 leading-relaxed">
          {grouped.map(({ name, seasons }, idx) => (
            <React.Fragment key={name}>
              {idx > 0 && <span className="text-slate-300 mx-1.5">&middot;</span>}
              <span title={seasons.join(', ')}>
                {seasons.length > 1 && (
                  <strong className="font-semibold text-slate-800">{seasons.length}&times; </strong>
                )}
                {name}
              </span>
            </React.Fragment>
          ))}
        </p>
      )}
    </div>
  );
};

export default PlayerBioSection;
