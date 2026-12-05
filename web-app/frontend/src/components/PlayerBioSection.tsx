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

function groupAwards(awards: PlayerInfo['awards']): { name: string; seasons: string[] }[] {
  const map = new Map<string, string[]>();
  for (const a of awards) {
    if (!map.has(a.name)) map.set(a.name, []);
    map.get(a.name)!.push(a.season);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([name, seasons]) => ({ name, seasons: seasons.sort() }));
}

interface PlayerBioSectionProps {
  info: PlayerInfo;
  teamColor?: string;
}

const PlayerBioSection: React.FC<PlayerBioSectionProps> = ({ info }) => {
  const { bio, awards, draft } = info;
  const grouped = groupAwards(awards);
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
