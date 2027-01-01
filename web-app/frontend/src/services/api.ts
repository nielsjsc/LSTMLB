import { API_BASE as CONFIG_API_BASE, PROSPECT_DEFAULT_YEAR, CURRENT_YEAR } from '../config';
import { downloadCsvFromUrl } from '../utils/csvExport';

const API_BASE = CONFIG_API_BASE;

const createApiHeaders = () => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',

    'User-Agent': 'BaseballValues/1.0',
  };
  // Attach API key when configured (production)
  const apiKey = import.meta.env.VITE_API_KEY;
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
  }
  return headers;
};

// ── Request cancellation ────────────────────────────────────────────────
// Tracks one AbortController per keyed request group. Calling `cancellableFetch`
// with the same key aborts any in-flight request, preventing stale-response races.
const _controllers = new Map<string, AbortController>();

async function cancellableFetch(key: string, url: string, init: RequestInit = {}): Promise<Response> {
  _controllers.get(key)?.abort();
  const controller = new AbortController();
  _controllers.set(key, controller);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return response;
  } finally {
    // Only clean up if this controller is still the active one
    if (_controllers.get(key) === controller) _controllers.delete(key);
  }
}


export interface Player {
  id: number;
  fg_id: number;
  mlbam_id: number | null;
  name: string;
  team: string;
  position: string;
  player_role?: string | null;
  status: string | null;
  year: number;
  age: number | null;
  war_bat?: number | null;
  war_pit?: number | null;
  production_value: number;
  salary_cost: number;
  annual_surplus: number;
  trade_value: number | null;
  trade_value_p10?: number | null;
  trade_value_p90?: number | null;
  fa_year: number | null;
  probable_fa_year: number | null;
  earliest_fa_year: number | null;
  years_control?: number | null;
}

export interface PlayerFilter {
  year?: number;
  team?: string;
  position?: string;
  sort_by?: 'war' | 'value';
  search?: string;
}

export interface PlayerResponse {
  count: number;
  players: Array<
    Player & {
      is_historical?: boolean;
      is_prospect?: boolean;
      prospect_id?: number;
      fv?: string | null;
      level?: string | null;
      career_war?: number;
      first_year?: number;
      last_year?: number;
    }
  >;
}

export const getAllProspects = async (
  playerType: 'hitter' | 'pitcher',
  year: number = PROSPECT_DEFAULT_YEAR
): Promise<Prospect[]> => {
  const params = new URLSearchParams({
    player_type: playerType,
    year: year.toString(),
    page_size: '500',
    slim: 'true',
  });
  const response = await fetch(`${API_BASE}/prospects?${params}`, {
    headers: createApiHeaders(),
  });
  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(`Failed to fetch all prospects: ${JSON.stringify(errorData.detail)}`);
  }
  const data = await response.json();
  return data.players;
};

export interface BaseTradeAsset {
  id: number;
  fg_id?: number | string | null;
  mlbam_id?: number | null;
  name: string;
  team: string;
  position: string;
  trade_value: number;
  trade_value_p10?: number | null;
  trade_value_p90?: number | null;
  control_salary_cost: number;
  control_production_value: number;
  years_control?: number | null;
  probable_fa_year?: number | null;
  fa_year?: number | null;
  projections?: Array<{ year: number; status: string }>;
}

export interface PlayerTradeAsset extends BaseTradeAsset {
  type: 'player';
  control_war: number;
}

export interface ProspectTradeAsset extends BaseTradeAsset {
  type: 'prospect';
  prospect_id?: number;
  fv: string;
  level?: string | null;
  eta?: number | null;
}

export type TradeAsset = PlayerTradeAsset | ProspectTradeAsset;

export interface TradeSideAnalysis {
  consolidated_surplus: number;
  raw_surplus_sum: number;
  consolidation_penalty: number;
  cash_received?: number;
  surplus_p10: number;
  surplus_p90: number;
  control_salary_cost: number;
  control_production_value: number;
  assets: TradeAsset[];
}

export interface TradeAnalysis {
  side_a: TradeSideAnalysis;
  side_b: TradeSideAnalysis;
  package_gamma?: number;
}

export interface TradeAssetRequest {
  name: string;
  isProspect: boolean;
  team?: string;
  fg_id?: number | null;
  mlbam_id?: number | null;
  prospect_id?: number | null;
}

export interface TradeRequest {
  side_a_assets: TradeAssetRequest[];
  side_b_assets: TradeAssetRequest[];
  side_a_cash?: number;
  side_b_cash?: number;
}

export const analyzeTrade = async (
  sideAAssets: TradeAssetRequest[],
  sideBAssets: TradeAssetRequest[],
  sideACash: number = 0,
  sideBCash: number = 0
): Promise<TradeAnalysis> => {
  const response = await fetch(`${API_BASE}/trades/analyze`, {
    method: 'POST',
    headers: createApiHeaders(),
    body: JSON.stringify({
      side_a_assets: sideAAssets,
      side_b_assets: sideBAssets,
      side_a_cash: sideACash,
      side_b_cash: sideBCash,
    }),
  });

  if (!response.ok) {
    const errorData = await response.json();
    const errorMessage =
      typeof errorData.detail === 'object'
        ? JSON.stringify(errorData.detail)
        : errorData.detail || 'Unknown error';
    throw new Error(`Failed to analyze trade: ${errorMessage}`);
  }

  return response.json();
};


export interface MultiTeamSideInput {
  team: string;
  receiving_assets: TradeAssetRequest[];
  sending_assets: TradeAssetRequest[];
  cash_received?: number;
  cash_sent?: number;
}

export interface MultiTeamSideResult {
  team: string;
  receiving: TradeSideAnalysis;
  sending: TradeSideAnalysis;
  net_surplus: number;
  net_salary: number;
  net_war: number;
  receiving_war: number;
  sending_war: number;
}

export interface MultiTeamTradeAnalysis {
  sides: MultiTeamSideResult[];
  package_gamma?: number;
}

export const analyzeMultiTeamTrade = async (
  sides: MultiTeamSideInput[]
): Promise<MultiTeamTradeAnalysis> => {
  const response = await fetch(`${API_BASE}/trades/analyze`, {
    method: 'POST',
    headers: createApiHeaders(),
    body: JSON.stringify({ sides }),
  });

  if (!response.ok) {
    const errorData = await response.json();
    const errorMessage =
      typeof errorData.detail === 'object'
        ? JSON.stringify(errorData.detail)
        : errorData.detail || 'Unknown error';
    throw new Error(`Failed to analyze multi-team trade: ${errorMessage}`);
  }

  return response.json();
};


export const getPlayers = async (year: number = CURRENT_YEAR): Promise<Player[]> => {
    try {
        const response = await fetch(`${API_BASE}/players?year=${year}`, {
          headers: createApiHeaders()  // Add this line
        });
        if (!response.ok) throw new Error('Failed to fetch players');
        const data = await response.json();
        return data.players; // Return just the players array for Trade Analyzer
    } catch (error) {
        throw error;
    }
};



export const filterPlayers = async (filters: PlayerFilter): Promise<PlayerResponse> => {
  const params = new URLSearchParams();
  
  // Add all filter parameters
  if (filters.year) params.append('year', filters.year.toString());
  if (filters.team) params.append('team', filters.team);
  if (filters.position) params.append('position', filters.position);
  if (filters.sort_by) params.append('sort_by', filters.sort_by);
  if (filters.search) params.append('search', filters.search);

  const url = `${API_BASE}/players?${params}`;

  const response = await cancellableFetch('filterPlayers', url, {
    headers: createApiHeaders()
  });
  if (!response.ok) throw new Error('Failed to fetch players');
  return response.json();
};

export interface PlayerPercentiles {
  pool_label?: string | null;
  is_two_way?: boolean;
  trade_value_pct?: number | null;
  trade_value_raw?: number | null;
  war_y1_pct?: number | null;
  war_y1_raw?: number | null;
  war_pct?: number | null;
  war_val?: number | null;
  offense_pct?: number | null;
  offense_raw?: number | null;
  offense_val?: number | null;
  defense_pct?: number | null;
  defense_raw?: number | null;
  defense_pos?: string | null;
  baserunning_pct?: number | null;
  baserunning_raw?: number | null;
  run_prevention_pct?: number | null;
  run_prevention_raw?: number | null;
  fip_pct?: number | null;
  fip_val?: number | null;
  strikeout_pct?: number | null;
  strikeout_raw?: number | null;
  command_pct?: number | null;
  command_raw?: number | null;
  surplus_pct?: number | null;
  surplus_raw?: number | null;
}

export interface PlayerStats {
  name: string;
  team: string;
  position: string;
  fg_id?: number | string | null;
  mlbam_id: number | null;
  isHistorical?: boolean;
  isProspectOnly?: boolean;
  headshot_url?: string;
  trade_value_rank?: number | null;
  position_rank?: number | null;
  primary_position?: string | null;
  clause_summary?: string | null;
  percentiles?: PlayerPercentiles | null;
  prospectData?: {
    prospect_id: number;
    fg_id: string | null;
    mlbam_id: number | null;
    name: string;
    org: string;
    position: string;
    level?: string | null;
    eta?: number | null;
    age: number | null;
    fv: string;
    trade_value?: number | null;
    trade_value_p10?: number | null;
    trade_value_p90?: number | null;
    has_mlb: boolean;
    is_pitcher: boolean;
    tools: Record<string, string | null>;
    history: ProspectDetailHistory[];
  };
  historicalMeta?: {
    idfg: number;
    bbref: string | null;
    birth_year: number | null;
    death_year: number | null;
    first_year: number;
    last_year: number;
    teams: string[];
    career_war: number;
    career_bat_war: number;
    career_pit_war: number;
    career_salary: number | null;
    career_war_value: number;
    career_surplus: number | null;
  };
  projections: Array<{
    year: number;
    age: number;
    status: string;
    display_status?: string | null;
    position: string;
    fa_year: number;
    team: string;
    probable_fa_year: number;
    earliest_fa_year: number;
    value: {
      war_p10?: number | null;
      war_p90?: number | null;
      proj_accuracy_prob?: number | null;
      production_value: number;
      salary_cost: number;
      annual_surplus: number;
      raw_production_value?: number | null;
      raw_salary_cost?: number | null;
      salary_is_projected?: boolean;
      tv_durability_adj?: number | null;
      tv_variance_opt_adj?: number | null;
      tv_discount_adj?: number | null;
      tv_risk_adj?: number | null;
      tv_prospect_adj?: number | null;
      control_alive_prob?: number | null;
      trade_value: number | null;
      trade_value_p10?: number | null;
      trade_value_p50?: number | null;
      trade_value_p90?: number | null;
      control_war: number;
      avg_war: number;
      control_salary_cost: number;
      avg_salary_cost: number;
      control_production_value: number;
      control_surplus?: number;
      years_control: number;
      control_through: number;
      projected_15yr_war: number;
      projected_15yr_value: number;
      career_war: number;
      career_production_value: number;
      past_career_war: number;
      past_career_value: number;
    };
        salary?: number | null;
        war_value?: number | null;
        hitting?: {
            g_bat: number;
            pa?: number | null;
            war_bat: number;
            bb_pct_bat: number;
            k_pct_bat: number;
            avg: number;
            obp: number;
            slg: number;
            ops: number;
            woba: number;
            wrc_plus: number;
            bat: number;
            bsr: number;
            def_value: number;
            hr: number;
            doubles: number;
            triples: number;
            r: number;
            rbi: number;
            sb: number;
            cs: number;
            xba?: number;
            xslg?: number;
            xwoba?: number;
        };
        pitching?: {
            g_pit: number;
            gs: number;
            war_pit: number;
            era: number;
            fip: number;
            k_pct_pit: number;
            bb_pct_pit: number;
            w?: number;
            l?: number;
            sv?: number;
            ip?: number;
            whip?: number;
            so?: number;
            bb?: number;
            k_9?: number;
            bb_9?: number;
            hr_9?: number;
            xera?: number;
        };
        
    }>;
    currentSeasonStats?: {
        batting?: {
            season: number;
            team: string;
            g: number | null;
            pa: number | null;
            ab: number | null;
            h: number | null;
            hr: number | null;
            doubles: number | null;
            triples: number | null;
            r: number | null;
            rbi: number | null;
            sb: number | null;
            cs: number | null;
            bb: number | null;
            so: number | null;
            avg: number | null;
            obp: number | null;
            slg: number | null;
            ops: number | null;
            woba: number | null;
            wrc_plus: number | null;
            bb_pct: number | null;
            k_pct: number | null;
            babip: number | null;
            war: number | null;
            bat: number | null;
            bsr: number | null;
            def_value: number | null;
            production_value?: number | null;
            salary_cost?: number | null;
            annual_surplus?: number | null;
        };
        pitching?: {
            season: number;
            team: string;
            g: number | null;
            gs: number | null;
            ip: number | null;
            w: number | null;
            l: number | null;
            sv: number | null;
            era: number | null;
            fip: number | null;
            k_pct: number | null;
            bb_pct: number | null;
            k_9: number | null;
            bb_9: number | null;
            hr_9: number | null;
            babip: number | null;
            whip: number | null;
            gb_pct: number | null;
            fb_pct: number | null;
            hr_fb: number | null;
            war: number | null;
            production_value?: number | null;
            salary_cost?: number | null;
            annual_surplus?: number | null;
        };
    };
}
  
export const getPlayerDetails = async (playerId: number): Promise<PlayerStats> => {
  const url = `${API_BASE}/players/${playerId}/details`;
  const response = await fetch(url, { headers: createApiHeaders() });
  if (!response.ok) {
    throw new Error('Failed to fetch player details');
  }
  return response.json();
};

export type BasePosition = 'C' | '1B' | '2B' | '3B' | 'SS' | 'OF' | 'LF' | 'CF' | 'RF' | 'DH' | 'SP' | 'RP';
export type PlayerPosition = string;
export interface ProjectionResponse {
  count?: number;
  players: Array<{
    fg_id: number;
    mlbam_id: number | null;
    name: string;
    team: string;
    position: string;
    player_role?: string | null;
    age: number;
    fa_year: number;
    probable_fa_year: number;
    earliest_fa_year: number;
    status: string;
    value: {
      war_p10?: number | null;
      war_p90?: number | null;
      proj_accuracy_prob?: number | null;
      production_value: number;
      salary_cost: number;
      raw_salary_cost?: number | null;
      annual_surplus: number;
      trade_value?: number | null;
      trade_value_p10?: number | null;
      trade_value_p90?: number | null;
    };
        hitting?: {
            g_bat: number;
            pa?: number | null;
            war_bat: number;
            bb_pct_bat: number;
            k_pct_bat: number;
            avg: number;
            obp: number;
            slg: number;
            ops: number;
            woba: number;
            wrc_plus: number;
            bat: number;
            bsr: number;
            def_value: number;
            hr: number;
            doubles: number;
            triples: number;
            r: number;
            rbi: number;
            sb: number;
            cs: number;
        };
        pitching?: {
            g_pit: number;
            gs: number;
            ip: number;
            war_pit: number;
            era: number;
            fip: number;
            k_pct_pit: number;
            bb_pct_pit: number;
            gb_pct: number;
            fb_pct: number;
            hr_fb: number;
            hr_9: number;
            stuff_plus: number;
            location_plus: number;
            pitching_plus: number;
            fbv: number;
        };
    }>;
    total_count: number;
    page: number;
    page_size: number;
    total_pages: number;
}


  
export interface MiLBStatRow {
  season: number;
  team: string;
  level: string;
  age: number;
  // Hitter stats
  pa?: number;
  bb_pct?: number | null;
  k_pct?: number | null;
  avg?: number | null;
  obp?: number | null;
  slg?: number | null;
  ops?: number | null;
  iso?: number | null;
  babip?: number | null;
  woba?: number | null;
  wrc_plus?: number | null;
  spd?: number | null;
  // Pitcher stats
  ip?: number | null;
  k_9?: number | null;
  bb_9?: number | null;
  k_bb?: number | null;
  hr_9?: number | null;
  whip?: number | null;
  era?: number | null;
  fip?: number | null;
  xfip?: number | null;
}

export interface Prospect {
  id: number;
  fg_id: string | null;
  mlbam_id: number | null;
  name: string;
  has_mlb: boolean;
  org: string;
  position: string;
  player_role?: string | null;
  age: number | null;
  level: string | null;
  eta?: number | null;
  fv: string;
  trade_value: number | null;
  trade_value_p10?: number | null;
  trade_value_p50?: number | null;
  trade_value_p90?: number | null;
  variance_spread?: number | null;
  composite: number | null;
  top_100: number | null;
  org_rank: number | null;

  // Hitter Tool Grades
  hit?: string;
  game?: string;
  raw?: string;
  speed?: string;

  // Pitcher Tool Grades
  fastball?: string;
  slider?: string;
  curve?: string;
  change?: string;
  command?: string;

  // Stats (populated when view=stats or view=all_stats)
  latest_stats?: MiLBStatRow;
  all_stats?: MiLBStatRow[];
}
  
  export interface ProspectResponse {
    count: number;
    page: number;
    pages: number;
    players: Prospect[];
  }
  
  export const getProspects = async (
  playerType: 'all' | 'hitter' | 'pitcher' = 'all',
  team?: string,
  position?: string,
  year: number = PROSPECT_DEFAULT_YEAR,
  page: number = 1,
  pageSize: number = 25,
  sortBy?: string,
  sortDirection: 'asc' | 'desc' = 'asc',
  view: 'grades' | 'stats' | 'all_stats' = 'grades',
  minPa?: number,
  minIp?: number,
  minG?: number,
  search?: string,
  includeGraduated: boolean = false,
): Promise<ProspectResponse> => {
  const params = new URLSearchParams();
  params.append('player_type', playerType);
  params.append('year', year.toString());
  params.append('page', page.toString());
  params.append('page_size', pageSize.toString());
  params.append('view', view);
  if (includeGraduated) params.append('include_graduated', 'true');
  if (team) params.append('team', team);
  if (position) params.append('position', position);
  if (search && search.trim()) params.append('search', search.trim());
  if (sortBy) params.append('sort_by', sortBy);
  params.append('sort_direction', sortDirection);
  if (minPa && minPa > 0) params.append('min_pa', minPa.toString());
  if (minIp && minIp > 0) params.append('min_ip', minIp.toString());
  if (minG && minG > 0) params.append('min_g', minG.toString());
  
  const response = await fetch(`${API_BASE}/prospects?${params}`, {
    headers: createApiHeaders()
  });
  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(`Failed to fetch prospects: ${errorData.detail || 'Unknown error'}`);
  }
  return response.json();
};

// ── Prospect Detail ──────────────────────────────────────────────────

export interface ProspectDetailHistory {
  year: number;
  age: number | null;
  org: string;
  position: string;
  level?: string | null;
  eta?: number | null;
  fv: string;
  trade_value: number | null;
  trade_value_p10?: number | null;
  trade_value_p90?: number | null;
  composite: number | null;
  top_100: number | null;
  org_rank: number | null;
  hit?: string;
  game_power?: string;
  raw_power?: string;
  speed?: string;
  fastball?: string;
  slider?: string;
  curve?: string;
  changeup?: string;
  command?: string;
}

export interface ProspectDetail {
  id: number;
  fg_id: string | null;
  mlbam_id: number | null;
  name: string;
  org: string;
  position: string;
  level?: string | null;
  eta?: number | null;
  age: number | null;
  fv: string;
  trade_value?: number | null;
  trade_value_p10?: number | null;
  trade_value_p90?: number | null;
  has_mlb: boolean;
  is_pitcher: boolean;
  tools: Record<string, string | null>;
  history: ProspectDetailHistory[];
  mlb_info: {
    mlbam_id?: number;
    headshot_url: string;
  } | null;
}

export const getProspectDetail = async (prospectId: number): Promise<ProspectDetail> => {
  const url = `${API_BASE}/prospects/${prospectId}`;
  const response = await fetch(url, { headers: createApiHeaders() });
  if (!response.ok) {
    throw new Error(`Failed to fetch prospect detail: ${response.status}`);
  }
  return response.json();
};

// ── MiLB Stats ────────────────────────────────────────────────────────

export interface MiLBHittingSeason {
  season: number;
  g?: number | null;
  hr?: number | null;
  r?: number | null;
  rbi?: number | null;
  sb?: number | null;
  team: string;
  level: string;
  age: number;
  pa: number;
  bb_pct: number | null;
  k_pct: number | null;
  avg: number | null;
  obp: number | null;
  slg: number | null;
  ops: number | null;
  iso: number | null;
  babip: number | null;
  woba: number | null;
  wrc_plus: number | null;
  spd: number | null;
}

export interface MiLBPitchingSeason {
  season: number;
  w?: number | null;
  l?: number | null;
  g?: number | null;
  gs?: number | null;
  sv?: number | null;
  team: string;
  level: string;
  age: number;
  ip: number | null;
  k_9: number | null;
  bb_9: number | null;
  k_bb: number | null;
  hr_9: number | null;
  k_pct: number | null;
  bb_pct: number | null;
  avg: number | null;
  whip: number | null;
  babip: number | null;
  era: number | null;
  fip: number | null;
  xfip: number | null;
}

export interface MiLBStatsResponse {
  hitting: MiLBHittingSeason[];
  pitching: MiLBPitchingSeason[];
}

export interface MlbTeamSplit {
  season: number;
  team: string;
  split_order: number;
  g: number | null;
  gs: number | null;
  pa: number | null;
  ip: number | null;
  avg: number | null;
  obp: number | null;
  slg: number | null;
  ops: number | null;
  hr: number | null;
  r: number | null;
  rbi: number | null;
  sb: number | null;
  woba: number | null;
  wrc_plus: number | null;
  bb_pct: number | null;
  k_pct: number | null;
  era: number | null;
  fip: number | null;
  hr_9: number | null;
  war: number | null;
}

export interface MlbTeamSplitsResponse {
  hitting: MlbTeamSplit[];
  pitching: MlbTeamSplit[];
}

export const getPlayerTeamSplits = async (playerId: number): Promise<MlbTeamSplitsResponse> => {
  const url = `${API_BASE}/players/${playerId}/team-splits`;
  const response = await fetch(url, { headers: createApiHeaders() });
  if (!response.ok) {
    return { hitting: [], pitching: [] };
  }
  return response.json();
};

export const getPlayerMiLBStats = async (playerId: number): Promise<MiLBStatsResponse> => {
  const url = `${API_BASE}/players/${playerId}/milb-stats`;
  const response = await fetch(url, { headers: createApiHeaders() });
  if (!response.ok) {
    return { hitting: [], pitching: [] };
  }
  return response.json();
};

  export interface ProjectionsFilterParams {
  year: number;
  playerType: 'hitter' | 'pitcher';
  team?: string;
  position?: string;
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
  projectionType?: 'ros' | 'preseason';
  search?: string;
  minG?: number;
  maxG?: number;
  minIp?: number;
  minGs?: number;
  minAge?: number;
  maxAge?: number;
  status?: string;
  minWar?: number;
  minWrcPlus?: number;
  maxFip?: number;
  surplus?: string;
  maxSalary?: number;
  rules?: string;
}

function cleanParam(v?: string): string | undefined {
  if (!v) return undefined;
  const s = v.trim();
  if (!s || s.toLowerCase() === 'all' || s.toLowerCase() === 'undefined' || s.toLowerCase() === 'null') {
    return undefined;
  }
  return s;
}

function buildProjectionsParams(p: ProjectionsFilterParams, format: 'json' | 'csv' = 'json'): URLSearchParams {
  const params = new URLSearchParams({
    year: p.year.toString(),
    player_type: p.playerType,
    page: (p.page ?? 1).toString(),
    page_size: (p.pageSize ?? 50).toString(),
    projection_type: p.projectionType ?? 'ros',
  });
  if (format === 'csv') params.append('format', 'csv');
  const team = cleanParam(p.team);
  const pos = cleanParam(p.position);
  const status = cleanParam(p.status);
  const surplus = cleanParam(p.surplus);
  if (team) params.append('team', team);
  if (pos) params.append('position', pos);
  if (p.search && p.search.trim()) params.append('search', p.search.trim());
  if (p.minG !== undefined && p.minG > 0) params.append('min_g', p.minG.toString());
  if (p.maxG !== undefined && p.maxG > 0) params.append('max_g', p.maxG.toString());
  if (p.minIp !== undefined && p.minIp > 0) params.append('min_ip', p.minIp.toString());
  if (p.minGs !== undefined && p.minGs > 0) params.append('min_gs', p.minGs.toString());
  if (p.minAge !== undefined) params.append('min_age', p.minAge.toString());
  if (p.maxAge !== undefined) params.append('max_age', p.maxAge.toString());
  if (status) params.append('status', status);
  if (p.minWar !== undefined) params.append('min_war', p.minWar.toString());
  if (p.minWrcPlus !== undefined) params.append('min_wrc_plus', p.minWrcPlus.toString());
  if (p.maxFip !== undefined) params.append('max_fip', p.maxFip.toString());
  if (surplus) params.append('surplus', surplus);
  if (p.maxSalary !== undefined) params.append('max_salary', p.maxSalary.toString());
  if (p.rules) params.append('rules', p.rules);
  if (p.sortBy) params.append('sort_by', p.sortBy);
  if (p.sortDirection) params.append('sort_direction', p.sortDirection);
  return params;
}

  export const getProjections = async (
  yearOrParams: number | ProjectionsFilterParams,
  playerType?: 'hitter' | 'pitcher',
  team?: string,
  position?: string,
  page: number = 1,
  pageSize: number = 50,
  sortBy?: string,
  sortDirection: 'asc' | 'desc' = 'desc',
  projectionType: 'ros' | 'preseason' = 'ros',
  search?: string,
  minG?: number,
  minIp?: number,
): Promise<ProjectionResponse> => {
  const filterObj: ProjectionsFilterParams =
    typeof yearOrParams === 'object'
      ? yearOrParams
      : {
          year: yearOrParams,
          playerType: playerType ?? 'hitter',
          team,
          position,
          page,
          pageSize,
          sortBy,
          sortDirection,
          projectionType,
          search,
          minG,
          minIp,
        };
  const params = buildProjectionsParams(filterObj, 'json');
  const response = await fetch(`${API_BASE}/projections/?${params}`, {
    headers: createApiHeaders()
  });
  if (!response.ok) throw new Error('Failed to fetch projections');
  return response.json();
};

export const exportProjectionsCsv = async (p: ProjectionsFilterParams): Promise<void> => {
  const params = buildProjectionsParams(p, 'csv');
  const fname = `baseballvalues-projections-${p.playerType}s-${p.year}.csv`;
  await downloadCsvFromUrl(`${API_BASE}/projections/?${params}`, fname, createApiHeaders());
};

export const exportProspectsCsv = async (p: {
  playerType: 'all' | 'hitter' | 'pitcher';
  team?: string;
  position?: string;
  year?: number;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
  search?: string;
  includeGraduated?: boolean;
}): Promise<void> => {
  const year = p.year ?? PROSPECT_DEFAULT_YEAR;
  const params = new URLSearchParams({
    player_type: p.playerType,
    year: year.toString(),
    format: 'csv',
    sort_direction: p.sortDirection ?? 'asc',
  });
  if (p.includeGraduated) params.append('include_graduated', 'true');
  if (p.team) params.append('team', p.team);
  if (p.position) params.append('position', p.position);
  if (p.search && p.search.trim()) params.append('search', p.search.trim());
  if (p.sortBy) params.append('sort_by', p.sortBy);
  await downloadCsvFromUrl(
    `${API_BASE}/prospects/?${params}`,
    `baseballvalues-prospects-${year}.csv`,
    createApiHeaders()
  );
};

export const exportPastTradesCsv = async (p: {
  sortBy?: string;
  sortDir?: string;
  team?: string;
  year?: number | '';
  search?: string;
  featured?: boolean;
  confidence?: string;
  minWar?: number;
}): Promise<void> => {
  const params = new URLSearchParams({ format: 'csv' });
  if (p.sortBy) params.append('sort_by', p.sortBy);
  if (p.sortDir) params.append('sort_dir', p.sortDir);
  if (p.team) params.append('team', p.team);
  if (p.year) params.append('year', String(p.year));
  if (p.search && p.search.trim()) params.append('search', p.search.trim());
  if (p.featured !== undefined) params.append('featured', String(p.featured));
  if (p.confidence) params.append('confidence', p.confidence);
  if (p.minWar !== undefined) params.append('min_war', String(p.minWar));
  await downloadCsvFromUrl(
    `${API_BASE}/trades/past-trades?${params}`,
    'baseballvalues-past-trades.csv',
    createApiHeaders()
  );
};

// TRADE VALUE RANKING

export interface TradeValueRankings {
  fg_id?: number;
  mlbam_id: number | null;
  name: string;
  team: string;
  position: string;
  player_role?: string | null;
  status?: string | null;
  age?: number | null;
  trade_value: number;
  trade_value_p10?: number | null;
  trade_value_p50?: number | null;
  trade_value_p90?: number | null;
  variance_spread?: number | null;
  projected_war_y1?: number | null;
  wrc_plus?: number | null;
  fip?: number | null;
  era?: number | null;
  control_war: number | null;
  avg_war: number | null;
  control_salary_cost: number | null;
  avg_salary_cost: number | null;
  control_production_value: number | null;
  control_surplus?: number | null;
  control_through: number | null;
  years_control: number | null;
  projected_15yr_war: number | null;
  projected_15yr_value: number | null;
  past_career_war: number | null;
  past_career_value: number | null;
  asset_type?: 'mlb' | 'prospect';
  is_prospect?: boolean;
  fv?: string | null;
  top_100?: number | null;
  org_rank?: number | null;
  eta?: number | null;
  prospect_level?: string | null;
}

export interface TradeValueRankingsResponse {
  players: TradeValueRankings[];
  total_count: number;
  total_pages: number;
  current_page: number;
}

export interface TradeValueFilterParams {
  level?: 'all' | 'mlb' | 'prospects';
  team?: string;
  position?: string;
  playerType?: 'hitter' | 'pitcher';
  control?: string;
  status?: string;
  minCtrl?: number;
  maxCtrl?: number;
  surplus?: string;
  search?: string;
  ageOperator?: '>=' | '<=' | '=';
  ageValue?: number;
  minAge?: number;
  maxAge?: number;
  minTv?: number;
  maxTv?: number;
  minWarY1?: number;
  minCtrlWar?: number;
  maxCtrlSalary?: number;
  minFv?: number;
  minG?: number;
  minIp?: number;
  rules?: string;
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
}

function buildTradeValuesParams(params: TradeValueFilterParams, format: 'json' | 'csv' = 'json'): URLSearchParams {
  const {
    level = 'all',
    team,
    position,
    playerType,
    control,
    status,
    minCtrl,
    maxCtrl,
    surplus,
    search,
    ageOperator,
    ageValue,
    minAge,
    maxAge,
    minTv,
    maxTv,
    minWarY1,
    minCtrlWar,
    maxCtrlSalary,
    minFv,
    minG,
    minIp,
    rules,
    page = 1,
    pageSize = 50,
    sortBy = 'trade_value',
    sortDirection = 'desc',
  } = params;

  const queryParams = new URLSearchParams({
    level,
    page: page.toString(),
    page_size: pageSize.toString(),
    sort_by: sortBy,
    sort_direction: sortDirection,
  });
  if (format === 'csv') queryParams.append('format', 'csv');
  if (team) queryParams.append('team', team);
  if (position) queryParams.append('position', position);
  if (playerType) queryParams.append('player_type', playerType);
  if (control) queryParams.append('control', control);
  if (status) queryParams.append('status', status);
  if (minCtrl !== undefined) queryParams.append('min_ctrl', String(minCtrl));
  if (maxCtrl !== undefined) queryParams.append('max_ctrl', String(maxCtrl));
  if (surplus) queryParams.append('surplus', surplus);
  if (search && search.trim()) queryParams.append('search', search.trim());
  if (ageValue !== undefined && ageOperator) {
    queryParams.append('age_operator', ageOperator);
    queryParams.append('age_value', ageValue.toString());
  }
  if (minAge !== undefined) queryParams.append('min_age', String(minAge));
  if (maxAge !== undefined) queryParams.append('max_age', String(maxAge));
  if (minTv !== undefined) queryParams.append('min_tv', String(minTv));
  if (maxTv !== undefined) queryParams.append('max_tv', String(maxTv));
  if (minWarY1 !== undefined) queryParams.append('min_war_y1', String(minWarY1));
  if (minCtrlWar !== undefined) queryParams.append('min_ctrl_war', String(minCtrlWar));
  if (maxCtrlSalary !== undefined) queryParams.append('max_ctrl_salary', String(maxCtrlSalary));
  if (minFv !== undefined) queryParams.append('min_fv', String(minFv));
  if (minG !== undefined && minG > 0) queryParams.append('min_g', String(minG));
  if (minIp !== undefined && minIp > 0) queryParams.append('min_ip', String(minIp));
  if (rules) queryParams.append('rules', rules);
  return queryParams;
}

export const getTradeValueRankings = async (
  params: TradeValueFilterParams = {}
): Promise<TradeValueRankingsResponse> => {
  const queryParams = buildTradeValuesParams(params, 'json');
  const url = `${API_BASE}/trades/trade-val-rank?${queryParams}`;

  const response = await fetch(url, {
    headers: createApiHeaders()
  });
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to fetch trade value rankings: ${errorText}`);
  }
  return response.json();
};

export const exportTradeValuesCsv = async (params: TradeValueFilterParams = {}): Promise<void> => {
  const queryParams = buildTradeValuesParams(params, 'csv');
  await downloadCsvFromUrl(
    `${API_BASE}/trades/trade-val-rank?${queryParams}`,
    'baseballvalues-trade-values.csv',
    createApiHeaders()
  );
};

export interface TeamSummaryRow {
  team: string;
  net_surplus: number;
  farm_value: number;
  control_war: number;
  payroll: number;
  mlb_count: number;
  farm_count: number;
}

export const getTeamsSummary = async (): Promise<{ teams: TeamSummaryRow[] }> => {
  const response = await fetch(`${API_BASE}/trades/teams-summary`, {
    headers: createApiHeaders(),
  });
  if (!response.ok) {
    throw new Error('Failed to fetch teams summary');
  }
  return response.json();
};

// ── Trade Value History (per-player timeline) ─────────────────────────────
export interface TradeValuePoint {
  year: number;
  date: string | null;
  value: number;
  valueP10?: number | null;
  valueP90?: number | null;
  valueType: 'prospect' | 'mlb_surplus' | 'free_agent';
  transactionType: string | null;
  label: string;
  yearsControl: number | null;
  optOutYear: number | null;
  status?: string | null;
  projectedWar: number | null;
  projectedSalary: number | null;
  warPerYear: number | null;
}

export const getTradeValueHistory = async (
  playerId: number,
  opts?: { granularity?: string; startDate?: string; endDate?: string },
): Promise<TradeValuePoint[]> => {
  const params = new URLSearchParams();
  if (opts?.granularity) params.set('granularity', opts.granularity);
  if (opts?.startDate) params.set('start_date', opts.startDate);
  if (opts?.endDate) params.set('end_date', opts.endDate);
  const qs = params.toString();
  const url = `${API_BASE}/players/${playerId}/trade-value-history${qs ? `?${qs}` : ''}`;
  try {
    const response = await fetch(url, { headers: createApiHeaders() });
    if (!response.ok) return [];
    return await response.json();
  } catch {
    return [];
  }
};

// ── Fielding Stats ────────────────────────────────────────────────────────
export interface FieldingStat {
  season: number;
  team: string | null;
  pos: string;
  age: number | null;
  g: number | null;
  gs: number | null;
  inn: number | null;
  sc_total_runs: number | null;
  sc_range_runs: number | null;
  sc_arm_runs: number | null;
  sc_dp_runs: number | null;
  sc_framing_runs: number | null;
  sc_throwing_runs: number | null;
  sc_blocking_runs: number | null;
  drs: number | null;
  uzr: number | null;
  uzr_150: number | null;
  oaa: number | null;
  errors: number | null;
  fp: number | null;
  is_projection: boolean;
}

export const getPlayerFieldingStats = async (playerId: number): Promise<FieldingStat[]> => {
  const url = `${API_BASE}/players/${playerId}/fielding-stats`;
  try {
    const response = await fetch(url, { headers: createApiHeaders() });
    if (!response.ok) return [];
    return await response.json();
  } catch {
    return [];
  }
};

// ── Player Bio / Awards / Draft ───────────────────────────────────────────
export interface PlayerAward {
  name: string;
  season: string;
}

export interface PlayerDraft {
  year: string;
  round: string;
  pickNumber: number;
  school: string | null;
  team: string | null;
}

export interface PlayerBio {
  height: string | null;
  weight: number | null;
  birthDate: string | null;
  birthCity: string | null;
  birthStateProvince: string | null;
  birthCountry: string | null;
  batSide: string | null;
  pitchHand: string | null;
  mlbDebutDate: string | null;
  primaryNumber: string | null;
  nickName: string | null;
}

export interface PlayerInfo {
  bio: PlayerBio;
  awards: PlayerAward[];
  draft: PlayerDraft | null;
}

export const getPlayerInfo = async (playerId: number): Promise<PlayerInfo | null> => {
  const url = `${API_BASE}/players/${playerId}/info`;
  try {
    const response = await fetch(url, { headers: createApiHeaders() });
    if (!response.ok) return null;
    const data = await response.json();
    if (!data.bio) return null;
    return data;
  } catch {
    return null;
  }
};

// ── Transaction History ───────────────────────────────────────────────────
export interface LinkedPlayer {
  name: string;
  mlbId: number;
  fgId: number | null;
}

export interface Transaction {
  id: number | string;
  date: string;
  typeCode: string;
  typeDesc: string;
  description: string;
  fromTeam: string;
  fromTeamName: string;
  toTeam: string;
  toTeamName: string;
  linkedPlayers: LinkedPlayer[];
}

export const getPlayerTransactions = async (playerId: number): Promise<Transaction[]> => {
  const url = `${API_BASE}/players/${playerId}/transactions`;
  try {
    const response = await fetch(url, { headers: createApiHeaders() });
    if (!response.ok) return [];
    return await response.json();
  } catch {
    return [];
  }
};

// ═══════════════════════════════════════════════════════════════════════════════
//  PAST TRADES
// ═══════════════════════════════════════════════════════════════════════════════

export interface TradePlayerSummary {
  mlb_id: number;
  name: string;
  war_with_team: number;
  surplus: number;
  realized_surplus?: number;
  forward_trade_value?: number;
  cumulative_value?: number;
  still_on_team?: boolean;
  ws_championships?: number[];
  prospect_fv: number | null;
  trade_prospect_fv?: number | null;
  from_team: string;
  from_team_name: string;
  // Prospect linking
  prospect_id?: number | null;
  prospect_value?: number | null;
  has_player_page?: boolean;
  has_data?: boolean;
  seasons_with_team?: number;
  // Projected fields (present for "projected" evaluation_type trades)
  projected_war?: number | null;
  projected_surplus?: number | null;
  has_projection?: boolean;
}

export interface TradePlayerDetail extends TradePlayerSummary {
  to_team: string;
  to_team_name: string;
  seasons_with_team: number;
  yearly_war: { year: number; war: number }[];
  salary_with_team: number;
  war_value: number;
  still_on_team: boolean;
  departure_year: number | null;
  control_expired?: boolean;
  contract_absorbed?: boolean;
  prospect_rank: number | null;
  prospect_top_100: boolean | null;
  prospect_level: string | null;
  prospect_value?: number | null;
  years_control?: number | null;
  control_through?: number | null;
  // Projected fields (present for "projected" evaluation_type trades)
  projected_war_value?: number | null;
  projected_salary?: number | null;
  projected_yearly_war?: { year: number; war: number }[];
  contract_remaining?: number | null;
  has_player_page?: boolean;
  milb_summary?: {
    season: number;
    level: string;
    team: string;
    stat_line: string;
  } | null;
}

export interface TradeSideSummary {
  team: string;
  team_name: string;
  total_war: number;
  total_salary: number;
  total_war_value: number;
  total_surplus: number;
  players_received: TradePlayerSummary[];
  // Projected side totals (present for "projected" trades)
  projected_total_war?: number;
  projected_total_surplus?: number;
}

export interface TradeSideDetail {
  team: string;
  team_name: string;
  total_war: number;
  total_salary: number;
  total_war_value: number;
  total_surplus: number;
  players_received: TradePlayerDetail[];
  // Projected side totals (present for "projected" trades)
  projected_total_war?: number;
  projected_total_war_value?: number;
  projected_total_salary?: number;
  projected_total_surplus?: number;
}

export type EvaluationType = 'actual' | 'projected';
export type EvaluationConfidence = 'definitive' | 'maturing' | 'early' | 'projected';

export interface PastTradeSummary {
  trade_id: number;
  date: string;
  year: number;
  description: string;
  has_cash: boolean;
  has_ptbnl: boolean;
  n_teams: number;
  n_players: number;
  winner: string;
  winner_name: string;
  loser: string;
  loser_name: string;
  surplus_diff: number;
  total_trade_war: number;
  max_prospect_fv: number | null;
  evaluation_type: EvaluationType;
  evaluation_confidence: EvaluationConfidence;
  is_featured: boolean;
  ws_championship_years?: number[];
  projected_total_war?: number;
  projected_surplus_diff?: number;
  sides: TradeSideSummary[];
}

export interface PastTradeDetail {
  trade_id: number;
  date: string;
  year: number;
  description: string;
  has_cash: boolean;
  has_ptbnl: boolean;
  n_teams: number;
  n_players: number;
  winner: string;
  winner_name: string;
  loser: string;
  loser_name: string;
  surplus_diff: number;
  total_trade_war: number;
  max_prospect_fv: number | null;
  evaluation_type: EvaluationType;
  evaluation_confidence: EvaluationConfidence;
  is_featured: boolean;
  ws_championship_years?: number[];
  projected_total_war?: number;
  projected_surplus_diff?: number;
  sides: TradeSideDetail[];
}

export interface PastTradesResponse {
  trades: PastTradeSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export const getPastTrades = async (params?: {
  page?: number;
  page_size?: number;
  sort_by?: string;
  sort_dir?: string;
  team?: string;
  year?: number;
  min_war?: number;
  search?: string;
  featured?: boolean;
  confidence?: string;
}): Promise<PastTradesResponse> => {
  const searchParams = new URLSearchParams();
  if (params?.page) searchParams.set('page', String(params.page));
  if (params?.page_size) searchParams.set('page_size', String(params.page_size));
  if (params?.sort_by) searchParams.set('sort_by', params.sort_by);
  if (params?.sort_dir) searchParams.set('sort_dir', params.sort_dir);
  if (params?.team) searchParams.set('team', params.team);
  if (params?.year) searchParams.set('year', String(params.year));
  if (params?.min_war) searchParams.set('min_war', String(params.min_war));
  if (params?.search) searchParams.set('search', params.search);
  if (params?.featured !== undefined) searchParams.set('featured', String(params.featured));
  if (params?.confidence) searchParams.set('confidence', params.confidence);

  const url = `${API_BASE}/trades/past-trades?${searchParams.toString()}`;
  const response = await fetch(url, { headers: createApiHeaders() });
  if (!response.ok) throw new Error('Failed to fetch past trades');
  return response.json();
};

export interface FeaturedDailyTradePlayer {
  name: string;
  mlb_id: number | null;
  surplus: number | null;
  war: number | null;
}

export interface FeaturedDailyTradeSide {
  team: string;
  team_name: string;
  total_surplus: number | null;
  total_war: number | null;
  n_players: number;
  headline_players: FeaturedDailyTradePlayer[];
}

export interface FeaturedDailyTrade {
  match_type: 'on_this_day' | 'featured';
  date_used: string;
  trade_id: number;
  date: string;
  year: number;
  evaluation_type: string;
  winner: string | null;
  winner_name: string | null;
  loser: string | null;
  loser_name: string | null;
  surplus_diff: number;
  total_trade_war: number;
  sides: FeaturedDailyTradeSide[];
}

export const getFeaturedDailyTrade = async (date?: string): Promise<FeaturedDailyTrade> => {
  const qs = date ? `?date=${encodeURIComponent(date)}` : '';
  const url = `${API_BASE}/trades/past-trades/featured-daily${qs}`;
  const response = await fetch(url, { headers: createApiHeaders() });
  if (!response.ok) {
    if (import.meta.env.DEV) {
      console.warn(`[featured-daily] ${url} returned HTTP ${response.status}`);
    }
    throw new Error(`Failed to fetch featured daily trade (${response.status})`);
  }
  return response.json();
};

export const getPastTradeDetail = async (tradeId: number): Promise<PastTradeDetail> => {
  const url = `${API_BASE}/trades/past-trades/${tradeId}`;
  const response = await fetch(url, { headers: createApiHeaders() });
  if (!response.ok) throw new Error('Trade not found');
  return response.json();
};

export const getPlayerPastTrades = async (mlbId: number): Promise<{ trades: PastTradeDetail[] }> => {
  const url = `${API_BASE}/trades/player-trades/${mlbId}`;
  const response = await fetch(url, { headers: createApiHeaders() });
  if (!response.ok) return { trades: [] };
  return response.json();
};

// ── Historical Player Search ──────────────────────────────────────────

export interface HistoricalPlayerSummary {
  idfg: number;
  mlbam: number | null;
  name: string;
  teams: string[];
  first_year: number;
  last_year: number;
  career_war: number;
  is_pitcher: boolean;
}

export interface HistoricalSearchResponse {
  total: number;
  offset: number;
  limit: number;
  players: HistoricalPlayerSummary[];
}

// ── Exact-Parity Single-Player Revaluation ────────────────────────────

export interface RevalueBaseline {
  mlbam_id: number;
  team: string;
  role: string;
  position: string;
  is_two_way: boolean;
  default_mode: 'hitting' | 'pitching';
  year1: number;
  years_control: number;
  has_signed_extension: boolean;
  baseline_summary: {
    trade_value?: number;
    trade_value_p10?: number;
    trade_value_p50?: number;
    trade_value_p90?: number;
    tv_prospect_adj?: number;
  };
  hitting: {
    woba: number | null;
    wrc_plus: number | null;
    g_bat: number | null;
    pa: number | null;
    position: string;
    fielding_runs: number;
    bsr: number;
    war_bat: number | null;
  };
  pitching: {
    fip: number | null;
    ip: number | null;
    g_pit: number | null;
    gs: number | null;
    role: 'SP' | 'RP';
    gmli: number;
    war_pit: number | null;
  };
  yearly: Array<{
    year: number;
    age: number;
    status: string;
    status_code: number;
    war: number;
    salary_m: number;
  }>;
}

export interface RevaluePayload {
  mode?: 'hitting' | 'pitching';
  woba?: number;
  g_bat?: number;
  pa?: number;
  position?: string;
  fielding_runs?: number;
  bsr?: number;
  fip?: number;
  ip?: number;
  role?: 'SP' | 'RP';
  gmli?: number;
  years_control?: number;
  contract_status?: 'current' | 'signed' | 'arb';
  annual_salary_m?: number;
  yearly_salaries_m?: Record<number, number>;
  yearly_statuses?: Record<number, string>;
  yearly_buyouts_m?: Record<number, number>;
  yearly_wars?: Record<number, number>;
}

export interface RevalueYearRow {
  year: number;
  age: number;
  status: string;
  status_code: number;
  war: number;
  nominal_prod: number;
  nominal_sal: number;
  nominal_surplus: number;
  pv_prod: number;
  pv_sal: number;
  pv_surplus: number;
  alive_prob: number;
  salary_is_projected: boolean;
}

export interface RevalueResult {
  mlbam_id: number;
  baseline_trade_value: number;
  custom_trade_value: number;
  delta_trade_value: number;
  baseline_p10: number;
  baseline_p50: number;
  baseline_p90: number;
  custom_p10: number;
  custom_p50: number;
  custom_p90: number;
  baseline_year1_war: number;
  custom_year1_war: number;
  year1_wrc_plus: number | null;
  total_war: number;
  total_nominal_prod: number;
  total_nominal_sal: number;
  total_nominal_surplus: number;
  pv_risk_adj: number;
  prospect_adj: number;
  rows: RevalueYearRow[];
}

export const getPlayerRevalueBaseline = async (
  mlbamId: number,
  signal?: AbortSignal
): Promise<RevalueBaseline> => {
  const response = await fetch(`${API_BASE}/players/${mlbamId}/revalue-baseline`, {
    headers: createApiHeaders(),
    signal,
  });
  if (!response.ok) {
    throw new Error('Revaluation baseline unavailable for this player');
  }
  return response.json();
};

export const revaluePlayer = async (
  mlbamId: number,
  payload: RevaluePayload,
  signal?: AbortSignal
): Promise<RevalueResult> => {
  const response = await fetch(`${API_BASE}/players/${mlbamId}/revalue`, {
    method: 'POST',
    headers: createApiHeaders(),
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) {
    throw new Error('Revaluation failed');
  }
  return response.json();
};

