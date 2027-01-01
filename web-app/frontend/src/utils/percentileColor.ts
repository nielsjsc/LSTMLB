/**
 * Continuous diverging percentile color ramp (1..99).
 * Neutral grey (#768396) occurs strictly at 50; values above 50 warm smoothly
 * toward crimson (#B31B1B) and values below 50 cool smoothly toward royal blue (#1D4ED8).
 * Designed for crisp white-text contrast inside percentile dots at every value.
 */

interface RgbStop {
  pct: number;
  r: number;
  g: number;
  b: number;
}

const STOPS: readonly RgbStop[] = [
  { pct: 1, r: 0x1d, g: 0x4e, b: 0xd8 },  // #1D4ED8
  { pct: 25, r: 0x35, g: 0x72, b: 0xb8 }, // #3572B8
  { pct: 45, r: 0x6b, g: 0x8f, b: 0xb5 }, // #6B8FB5
  { pct: 50, r: 0x76, g: 0x83, b: 0x96 }, // #768396 (only neutral grey)
  { pct: 55, r: 0xb9, g: 0x7b, b: 0x76 }, // #B97B76
  { pct: 75, r: 0xcf, g: 0x45, b: 0x3c }, // #CF453C
  { pct: 99, r: 0xb3, g: 0x1b, b: 0x1b }, // #B31B1B
];

const toHex = (n: number): string =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');

export function getPercentileColor(pct: number): string {
  const clamped = Math.max(1, Math.min(99, Number.isFinite(pct) ? pct : 50));
  for (let i = 0; i < STOPS.length - 1; i++) {
    const a = STOPS[i];
    const b = STOPS[i + 1];
    if (clamped >= a.pct && clamped <= b.pct) {
      const t = (clamped - a.pct) / (b.pct - a.pct);
      const r = a.r + (b.r - a.r) * t;
      const g = a.g + (b.g - a.g) * t;
      const bl = a.b + (b.b - a.b) * t;
      return `#${toHex(r)}${toHex(g)}${toHex(bl)}`.toUpperCase();
    }
  }
  return '#768396';
}
