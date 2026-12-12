import type { MiLBHittingSeason, MiLBPitchingSeason } from '../services/api';

export const MILB_LEVEL_ORDER: Record<string, number> = {
  DSL: 0,
  FCL: 1,
  CPX: 2,
  R: 3,
  Rk: 3,
  'A-': 4,
  'A (Short)': 5,
  A: 6,
  'A+': 7,
  AA: 8,
  AAA: 9,
  MLB: 10,
};

export const milbLevelOrder = (lvl: string): number => MILB_LEVEL_ORDER[lvl] ?? 20;

export interface MiLBYearGroup<T> {
  season: number;
  rows: T[];
  combined: T;
}

/** Convert baseball IP notation (e.g. 12.1 = 12 1/3, 12.2 = 12 2/3) to true decimal innings. */
export function baseballIpToTrue(ip: number | null | undefined): number {
  if (ip == null || Number.isNaN(ip)) return 0;
  const whole = Math.trunc(ip);
  const tenths = Math.round((ip - whole) * 10);
  return whole + tenths / 3;
}

/** Convert true decimal innings back to baseball IP notation (.0, .1, .2). */
export function trueIpToBaseball(trueIp: number): number {
  const outs = Math.round(trueIp * 3);
  const whole = Math.floor(outs / 3);
  const rem = outs % 3;
  return Number((whole + rem * 0.1).toFixed(1));
}

function formatTeamSpan(rows: Array<{ team: string }>): string {
  const unique = Array.from(new Set(rows.map((r) => r.team).filter(Boolean)));
  if (unique.length === 0) return '';
  if (unique.length === 1) return unique[0];
  return `${unique.length} Tm`;
}

function formatLevelSpan(rows: Array<{ level: string }>): string {
  const unique = Array.from(new Set(rows.map((r) => r.level).filter(Boolean)));
  if (unique.length === 0) return '';
  if (unique.length === 1) return unique[0];
  return `${unique[0]}–${unique[unique.length - 1]}`;
}

function sumNullable(values: Array<number | null | undefined>): number | null {
  let total = 0;
  let found = false;
  for (const v of values) {
    if (v != null && !Number.isNaN(v)) {
      total += v;
      found = true;
    }
  }
  return found ? total : null;
}

function weightedAvg(
  rows: Array<{ weight: number; value: number | null | undefined }>,
): number | null {
  let num = 0;
  let den = 0;
  for (const r of rows) {
    if (r.value != null && !Number.isNaN(r.value) && r.weight > 0) {
      num += r.value * r.weight;
      den += r.weight;
    }
  }
  return den > 0 ? num / den : null;
}

export function rollupMiLBHittingSeason(rows: MiLBHittingSeason[]): MiLBHittingSeason {
  if (rows.length === 1) return rows[0];
  const sorted = [...rows].sort((a, b) => milbLevelOrder(a.level) - milbLevelOrder(b.level));
  const w = (getter: (r: MiLBHittingSeason) => number | null | undefined) =>
    weightedAvg(sorted.map((r) => ({ weight: Math.max(r.pa || 0, 0), value: getter(r) })));

  const obp = w((r) => r.obp);
  const slg = w((r) => r.slg);
  const avg = w((r) => r.avg);

  return {
    season: sorted[0].season,
    team: formatTeamSpan(sorted),
    level: formatLevelSpan(sorted),
    age: sorted[sorted.length - 1].age,
    g: sumNullable(sorted.map((r) => r.g)),
    pa: sorted.reduce((acc, r) => acc + (r.pa || 0), 0),
    hr: sumNullable(sorted.map((r) => r.hr)),
    r: sumNullable(sorted.map((r) => r.r)),
    rbi: sumNullable(sorted.map((r) => r.rbi)),
    sb: sumNullable(sorted.map((r) => r.sb)),
    avg,
    obp,
    slg,
    ops: obp != null && slg != null ? obp + slg : w((r) => r.ops),
    iso: slg != null && avg != null ? Math.max(0, slg - avg) : w((r) => r.iso),
    babip: w((r) => r.babip),
    bb_pct: w((r) => r.bb_pct),
    k_pct: w((r) => r.k_pct),
    woba: w((r) => r.woba),
    wrc_plus: w((r) => r.wrc_plus),
    spd: w((r) => r.spd),
  };
}

export function rollupMiLBPitchingSeason(rows: MiLBPitchingSeason[]): MiLBPitchingSeason {
  if (rows.length === 1) return rows[0];
  const sorted = [...rows].sort((a, b) => milbLevelOrder(a.level) - milbLevelOrder(b.level));
  const trueIps = sorted.map((r) => baseballIpToTrue(r.ip));
  const totalTrueIp = trueIps.reduce((a, b) => a + b, 0);

  const w = (getter: (r: MiLBPitchingSeason) => number | null | undefined) =>
    weightedAvg(sorted.map((r, idx) => ({ weight: trueIps[idx], value: getter(r) })));

  const k9 = w((r) => r.k_9);
  const bb9 = w((r) => r.bb_9);

  return {
    season: sorted[0].season,
    team: formatTeamSpan(sorted),
    level: formatLevelSpan(sorted),
    age: sorted[sorted.length - 1].age,
    w: sumNullable(sorted.map((r) => r.w)),
    l: sumNullable(sorted.map((r) => r.l)),
    g: sumNullable(sorted.map((r) => r.g)),
    gs: sumNullable(sorted.map((r) => r.gs)),
    sv: sumNullable(sorted.map((r) => r.sv)),
    ip: totalTrueIp > 0 ? trueIpToBaseball(totalTrueIp) : null,
    era: w((r) => r.era),
    fip: w((r) => r.fip),
    xfip: w((r) => r.xfip),
    k_9: k9,
    bb_9: bb9,
    k_bb: k9 != null && bb9 != null && bb9 > 0 ? k9 / bb9 : w((r) => r.k_bb),
    hr_9: w((r) => r.hr_9),
    k_pct: w((r) => r.k_pct),
    bb_pct: w((r) => r.bb_pct),
    avg: w((r) => r.avg),
    whip: w((r) => r.whip),
    babip: w((r) => r.babip),
  };
}

export function groupMiLBHittingBySeason(data: MiLBHittingSeason[]): MiLBYearGroup<MiLBHittingSeason>[] {
  const sorted = [...data].sort(
    (a, b) => a.season - b.season || milbLevelOrder(a.level) - milbLevelOrder(b.level),
  );
  const map = new Map<number, MiLBHittingSeason[]>();
  for (const row of sorted) {
    const arr = map.get(row.season) ?? [];
    arr.push(row);
    map.set(row.season, arr);
  }
  return Array.from(map.entries()).map(([season, rows]) => ({
    season,
    rows,
    combined: rollupMiLBHittingSeason(rows),
  }));
}

export function groupMiLBPitchingBySeason(data: MiLBPitchingSeason[]): MiLBYearGroup<MiLBPitchingSeason>[] {
  const sorted = [...data].sort(
    (a, b) => a.season - b.season || milbLevelOrder(a.level) - milbLevelOrder(b.level),
  );
  const map = new Map<number, MiLBPitchingSeason[]>();
  for (const row of sorted) {
    const arr = map.get(row.season) ?? [];
    arr.push(row);
    map.set(row.season, arr);
  }
  return Array.from(map.entries()).map(([season, rows]) => ({
    season,
    rows,
    combined: rollupMiLBPitchingSeason(rows),
  }));
}
