/**
 * MLB team color mappings tuned for high-contrast legibility on light surfaces (#F5F3EE / #FFFFFF).
 */

export interface TeamColors {
  primary: string;     // Primary club color (bars, dots, borders)
  secondary: string;   // Secondary club color
  accent: string;      // High-contrast ink color safe for text on white/cream surfaces
  gradient: string;    // Subtle header gradient
  bg: string;          // Subtle background tint
}

const teamColorMap: Record<string, TeamColors> = {
  // AL East
  BAL: { primary: '#DF4601', secondary: '#27251F', accent: '#B83900', gradient: 'linear-gradient(135deg, #DF4601 0%, #27251F 100%)', bg: 'rgba(223, 70, 1, 0.06)' },
  BOS: { primary: '#BD3039', secondary: '#0C2340', accent: '#9E222B', gradient: 'linear-gradient(135deg, #BD3039 0%, #0C2340 100%)', bg: 'rgba(189, 48, 57, 0.06)' },
  NYY: { primary: '#003087', secondary: '#132448', accent: '#003087', gradient: 'linear-gradient(135deg, #003087 0%, #132448 100%)', bg: 'rgba(0, 48, 135, 0.06)' },
  TBR: { primary: '#092C5C', secondary: '#8FBCE6', accent: '#092C5C', gradient: 'linear-gradient(135deg, #092C5C 0%, #1B4F8A 100%)', bg: 'rgba(9, 44, 92, 0.06)' },
  TB:  { primary: '#092C5C', secondary: '#8FBCE6', accent: '#092C5C', gradient: 'linear-gradient(135deg, #092C5C 0%, #1B4F8A 100%)', bg: 'rgba(9, 44, 92, 0.06)' },
  TOR: { primary: '#134A8E', secondary: '#1D2D5C', accent: '#134A8E', gradient: 'linear-gradient(135deg, #134A8E 0%, #1D2D5C 100%)', bg: 'rgba(19, 74, 142, 0.06)' },

  // AL Central
  CHW: { primary: '#27251F', secondary: '#C4CED4', accent: '#27251F', gradient: 'linear-gradient(135deg, #27251F 0%, #4A4A4A 100%)', bg: 'rgba(39, 37, 31, 0.06)' },
  CLE: { primary: '#00385D', secondary: '#E31937', accent: '#00385D', gradient: 'linear-gradient(135deg, #00385D 0%, #E31937 100%)', bg: 'rgba(0, 56, 93, 0.06)' },
  DET: { primary: '#0C2340', secondary: '#FA4616', accent: '#0C2340', gradient: 'linear-gradient(135deg, #0C2340 0%, #FA4616 100%)', bg: 'rgba(12, 35, 64, 0.06)' },
  KCR: { primary: '#004687', secondary: '#BD9B60', accent: '#004687', gradient: 'linear-gradient(135deg, #004687 0%, #BD9B60 100%)', bg: 'rgba(0, 70, 135, 0.06)' },
  KC:  { primary: '#004687', secondary: '#BD9B60', accent: '#004687', gradient: 'linear-gradient(135deg, #004687 0%, #BD9B60 100%)', bg: 'rgba(0, 70, 135, 0.06)' },
  MIN: { primary: '#002B5C', secondary: '#D31145', accent: '#002B5C', gradient: 'linear-gradient(135deg, #002B5C 0%, #D31145 100%)', bg: 'rgba(0, 43, 92, 0.06)' },

  // AL West
  HOU: { primary: '#002D62', secondary: '#EB6E1F', accent: '#002D62', gradient: 'linear-gradient(135deg, #002D62 0%, #EB6E1F 100%)', bg: 'rgba(0, 45, 98, 0.06)' },
  LAA: { primary: '#BA0021', secondary: '#003263', accent: '#9E001C', gradient: 'linear-gradient(135deg, #BA0021 0%, #003263 100%)', bg: 'rgba(186, 0, 33, 0.06)' },
  OAK: { primary: '#003831', secondary: '#EFB21E', accent: '#005A4E', gradient: 'linear-gradient(135deg, #003831 0%, #EFB21E 100%)', bg: 'rgba(0, 56, 49, 0.06)' },
  ATH: { primary: '#003831', secondary: '#EFB21E', accent: '#005A4E', gradient: 'linear-gradient(135deg, #003831 0%, #EFB21E 100%)', bg: 'rgba(0, 56, 49, 0.06)' },
  SEA: { primary: '#0C2C56', secondary: '#005C5C', accent: '#005C5C', gradient: 'linear-gradient(135deg, #0C2C56 0%, #005C5C 100%)', bg: 'rgba(12, 44, 86, 0.06)' },
  TEX: { primary: '#003278', secondary: '#C0111F', accent: '#003278', gradient: 'linear-gradient(135deg, #003278 0%, #C0111F 100%)', bg: 'rgba(0, 50, 120, 0.06)' },

  // NL East
  ATL: { primary: '#CE1141', secondary: '#13274F', accent: '#13274F', gradient: 'linear-gradient(135deg, #13274F 0%, #CE1141 100%)', bg: 'rgba(19, 39, 79, 0.06)' },
  MIA: { primary: '#00A3E0', secondary: '#EF3340', accent: '#006F9B', gradient: 'linear-gradient(135deg, #0077A8 0%, #EF3340 100%)', bg: 'rgba(0, 163, 224, 0.06)' },
  NYM: { primary: '#002D72', secondary: '#FF5910', accent: '#002D72', gradient: 'linear-gradient(135deg, #002D72 0%, #FF5910 100%)', bg: 'rgba(0, 45, 114, 0.06)' },
  PHI: { primary: '#E81828', secondary: '#002D72', accent: '#B8121F', gradient: 'linear-gradient(135deg, #E81828 0%, #002D72 100%)', bg: 'rgba(232, 24, 40, 0.06)' },
  WSN: { primary: '#AB0003', secondary: '#14225A', accent: '#990003', gradient: 'linear-gradient(135deg, #AB0003 0%, #14225A 100%)', bg: 'rgba(171, 0, 3, 0.06)' },
  WSH: { primary: '#AB0003', secondary: '#14225A', accent: '#990003', gradient: 'linear-gradient(135deg, #AB0003 0%, #14225A 100%)', bg: 'rgba(171, 0, 3, 0.06)' },

  // NL Central
  CHC: { primary: '#0E3386', secondary: '#CC3433', accent: '#0E3386', gradient: 'linear-gradient(135deg, #0E3386 0%, #CC3433 100%)', bg: 'rgba(14, 51, 134, 0.06)' },
  CIN: { primary: '#C6011F', secondary: '#000000', accent: '#A8001A', gradient: 'linear-gradient(135deg, #C6011F 0%, #000000 100%)', bg: 'rgba(198, 1, 31, 0.06)' },
  MIL: { primary: '#12284B', secondary: '#FFC52F', accent: '#12284B', gradient: 'linear-gradient(135deg, #12284B 0%, #FFC52F 100%)', bg: 'rgba(18, 40, 75, 0.06)' },
  PIT: { primary: '#27251F', secondary: '#FDB827', accent: '#27251F', gradient: 'linear-gradient(135deg, #27251F 0%, #B88300 100%)', bg: 'rgba(39, 37, 31, 0.06)' },
  STL: { primary: '#C41E3A', secondary: '#0C2340', accent: '#A61730', gradient: 'linear-gradient(135deg, #C41E3A 0%, #0C2340 100%)', bg: 'rgba(196, 30, 58, 0.06)' },

  // NL West
  ARI: { primary: '#A71930', secondary: '#E3D4AD', accent: '#8F1428', gradient: 'linear-gradient(135deg, #A71930 0%, #27251F 100%)', bg: 'rgba(167, 25, 48, 0.06)' },
  COL: { primary: '#33006F', secondary: '#C4CED4', accent: '#33006F', gradient: 'linear-gradient(135deg, #33006F 0%, #5B2C91 100%)', bg: 'rgba(51, 0, 111, 0.06)' },
  LAD: { primary: '#005A9C', secondary: '#EF3E42', accent: '#005A9C', gradient: 'linear-gradient(135deg, #005A9C 0%, #002F6C 100%)', bg: 'rgba(0, 90, 156, 0.06)' },
  SDP: { primary: '#2F241D', secondary: '#FFC425', accent: '#2F241D', gradient: 'linear-gradient(135deg, #2F241D 0%, #B8860B 100%)', bg: 'rgba(47, 36, 29, 0.06)' },
  SD:  { primary: '#2F241D', secondary: '#FFC425', accent: '#2F241D', gradient: 'linear-gradient(135deg, #2F241D 0%, #B8860B 100%)', bg: 'rgba(47, 36, 29, 0.06)' },
  SFG: { primary: '#FD5A1E', secondary: '#27251F', accent: '#C43E0B', gradient: 'linear-gradient(135deg, #FD5A1E 0%, #27251F 100%)', bg: 'rgba(253, 90, 30, 0.06)' },
  SF:  { primary: '#FD5A1E', secondary: '#27251F', accent: '#C43E0B', gradient: 'linear-gradient(135deg, #FD5A1E 0%, #27251F 100%)', bg: 'rgba(253, 90, 30, 0.06)' },
};

const defaultColors: TeamColors = {
  primary: '#0C2340',
  secondary: '#C41E3A',
  accent: '#0C2340',
  gradient: 'linear-gradient(135deg, #0C2340 0%, #1A3F6F 100%)',
  bg: 'rgba(12, 35, 64, 0.06)',
};

export function getTeamColors(team: string | undefined | null): TeamColors {
  if (!team) return defaultColors;
  return teamColorMap[team.toUpperCase()] || defaultColors;
}

export function getTeamName(abbrev: string): string {
  const names: Record<string, string> = {
    ARI: 'Arizona Diamondbacks', ATL: 'Atlanta Braves', BAL: 'Baltimore Orioles',
    BOS: 'Boston Red Sox', CHC: 'Chicago Cubs', CHW: 'Chicago White Sox',
    CIN: 'Cincinnati Reds', CLE: 'Cleveland Guardians', COL: 'Colorado Rockies',
    DET: 'Detroit Tigers', HOU: 'Houston Astros', KC: 'Kansas City Royals', KCR: 'Kansas City Royals',
    LAA: 'Los Angeles Angels', LAD: 'Los Angeles Dodgers', MIA: 'Miami Marlins',
    MIL: 'Milwaukee Brewers', MIN: 'Minnesota Twins', NYM: 'New York Mets',
    NYY: 'New York Yankees', ATH: 'Athletics', OAK: 'Oakland Athletics', PHI: 'Philadelphia Phillies',
    PIT: 'Pittsburgh Pirates', SD: 'San Diego Padres', SDP: 'San Diego Padres',
    SF: 'San Francisco Giants', SFG: 'San Francisco Giants',
    SEA: 'Seattle Mariners', STL: 'St. Louis Cardinals', TB: 'Tampa Bay Rays', TBR: 'Tampa Bay Rays',
    TEX: 'Texas Rangers', TOR: 'Toronto Blue Jays', WSH: 'Washington Nationals', WSN: 'Washington Nationals',
    FA: 'Free Agent',
  };
  return names[abbrev.toUpperCase()] || abbrev;
}
