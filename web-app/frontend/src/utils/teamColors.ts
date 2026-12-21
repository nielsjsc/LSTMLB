/**
 * MLB team color mappings tuned for high-contrast legibility on light surfaces (#F5F3EE / #FFFFFF).
 */

export interface TeamColors {
  primary: string;     // Primary club color (bars, dots, borders)
  secondary: string;   // Secondary club color
  accent: string;      // High-contrast ink color safe for text on white/cream surfaces
}

const teamColorMap: Record<string, TeamColors> = {
  // AL East
  BAL: { primary: '#DF4601', secondary: '#27251F', accent: '#B83900' },
  BOS: { primary: '#BD3039', secondary: '#0C2340', accent: '#9E222B' },
  NYY: { primary: '#003087', secondary: '#132448', accent: '#003087' },
  TBR: { primary: '#092C5C', secondary: '#8FBCE6', accent: '#092C5C' },
  TB:  { primary: '#092C5C', secondary: '#8FBCE6', accent: '#092C5C' },
  TOR: { primary: '#134A8E', secondary: '#1D2D5C', accent: '#134A8E' },

  // AL Central
  CHW: { primary: '#27251F', secondary: '#C4CED4', accent: '#27251F' },
  CLE: { primary: '#00385D', secondary: '#E31937', accent: '#00385D' },
  DET: { primary: '#0C2340', secondary: '#FA4616', accent: '#0C2340' },
  KCR: { primary: '#004687', secondary: '#BD9B60', accent: '#004687' },
  KC:  { primary: '#004687', secondary: '#BD9B60', accent: '#004687' },
  MIN: { primary: '#002B5C', secondary: '#D31145', accent: '#002B5C' },

  // AL West
  HOU: { primary: '#002D62', secondary: '#EB6E1F', accent: '#002D62' },
  LAA: { primary: '#BA0021', secondary: '#003263', accent: '#9E001C' },
  OAK: { primary: '#003831', secondary: '#EFB21E', accent: '#005A4E' },
  ATH: { primary: '#003831', secondary: '#EFB21E', accent: '#005A4E' },
  SEA: { primary: '#0C2C56', secondary: '#005C5C', accent: '#005C5C' },
  TEX: { primary: '#003278', secondary: '#C0111F', accent: '#003278' },

  // NL East
  ATL: { primary: '#CE1141', secondary: '#13274F', accent: '#13274F' },
  MIA: { primary: '#00A3E0', secondary: '#EF3340', accent: '#006F9B' },
  NYM: { primary: '#002D72', secondary: '#FF5910', accent: '#002D72' },
  PHI: { primary: '#E81828', secondary: '#002D72', accent: '#B8121F' },
  WSN: { primary: '#AB0003', secondary: '#14225A', accent: '#990003' },
  WSH: { primary: '#AB0003', secondary: '#14225A', accent: '#990003' },

  // NL Central
  CHC: { primary: '#0E3386', secondary: '#CC3433', accent: '#0E3386' },
  CIN: { primary: '#C6011F', secondary: '#000000', accent: '#A8001A' },
  MIL: { primary: '#12284B', secondary: '#FFC52F', accent: '#12284B' },
  PIT: { primary: '#27251F', secondary: '#FDB827', accent: '#27251F' },
  STL: { primary: '#C41E3A', secondary: '#0C2340', accent: '#A61730' },

  // NL West
  ARI: { primary: '#A71930', secondary: '#E3D4AD', accent: '#8F1428' },
  COL: { primary: '#33006F', secondary: '#C4CED4', accent: '#33006F' },
  LAD: { primary: '#005A9C', secondary: '#EF3E42', accent: '#005A9C' },
  SDP: { primary: '#2F241D', secondary: '#FFC425', accent: '#2F241D' },
  SD:  { primary: '#2F241D', secondary: '#FFC425', accent: '#2F241D' },
  SFG: { primary: '#FD5A1E', secondary: '#27251F', accent: '#C43E0B' },
  SF:  { primary: '#FD5A1E', secondary: '#27251F', accent: '#C43E0B' },
};

const defaultColors: TeamColors = {
  primary: '#0C2340',
  secondary: '#C41E3A',
  accent: '#0C2340',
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
