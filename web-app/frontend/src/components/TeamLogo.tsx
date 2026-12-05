import React, { useState } from 'react';
import { getTeamColors } from '../utils/teamColors';

/** Official MLB StatsAPI team IDs for mlbstatic.com SVG logos */
export const MLB_TEAM_IDS: Record<string, number> = {
  ARI: 109,
  ATL: 144,
  ATH: 133,
  OAK: 133,
  BAL: 110,
  BOS: 111,
  CHC: 112,
  CHW: 145,
  CWS: 145,
  CIN: 113,
  CLE: 114,
  COL: 115,
  DET: 116,
  HOU: 117,
  KC: 118,
  KCR: 118,
  LAA: 108,
  LAD: 119,
  MIA: 146,
  MIL: 158,
  MIN: 142,
  NYM: 121,
  NYY: 147,
  PHI: 143,
  PIT: 134,
  SD: 135,
  SDP: 135,
  SEA: 136,
  SF: 137,
  SFG: 137,
  STL: 138,
  TB: 139,
  TBR: 139,
  TEX: 140,
  TOR: 141,
  WSH: 120,
  WSN: 120,
  WAS: 120,
};

interface TeamLogoProps {
  team?: string | null;
  size?: number;
  className?: string;
}

const TeamLogo: React.FC<TeamLogoProps> = ({ team, size = 18, className = '' }) => {
  const [failed, setFailed] = useState(false);
  const code = (team || '').trim().toUpperCase();
  const teamId = MLB_TEAM_IDS[code];

  if (!code || code === 'FA' || code === '---') {
    return (
      <span
        style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.44)) }}
        className={`inline-flex items-center justify-center rounded-sm bg-slate-100 text-slate-500 font-mono font-semibold shrink-0 select-none ${className}`}
      >
        FA
      </span>
    );
  }

  if (!teamId || failed) {
    const colors = getTeamColors(code);
    return (
      <span
        style={{
          width: size,
          height: size,
          backgroundColor: colors.primary,
          fontSize: Math.max(8, Math.round(size * 0.42)),
        }}
        className={`inline-flex items-center justify-center rounded-sm text-white font-mono font-bold shrink-0 select-none ${className}`}
      >
        {code.slice(0, 3)}
      </span>
    );
  }

  return (
    <img
      src={`https://www.mlbstatic.com/team-logos/${teamId}.svg`}
      alt={code}
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(true)}
      style={{ width: size, height: size }}
      className={`object-contain shrink-0 select-none ${className}`}
    />
  );
};

export default TeamLogo;
