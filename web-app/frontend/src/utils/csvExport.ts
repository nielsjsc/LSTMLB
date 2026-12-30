/**
 * Shared CSV export helpers:
 * - Prepends UTF-8 BOM (\uFEFF) so Excel opens accented names cleanly.
 * - Uses RFC-4180 quoting and sanitizes spreadsheet formula prefixes (=, +, @)
 *   without corrupting numeric values or negative numbers like -1.5.
 */

export function sanitizeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    return Number.isNaN(val) ? '' : String(val);
  }
  const s = String(val);
  if (!s) return '';
  const first = s[0];
  if (first === '=' || first === '+' || first === '@' || first === '\t' || first === '\r') {
    return `'${s}`;
  }
  return s;
}

function escapeCsvCell(val: unknown): string {
  const s = sanitizeCsvCell(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsvString(
  headers: string[],
  rows: Array<Array<unknown>>
): string {
  const lines: string[] = [];
  lines.push(headers.map(escapeCsvCell).join(','));
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>
): void {
  const csv = buildCsvString(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, filename);
}

export async function downloadCsvFromUrl(
  url: string,
  fallbackFilename: string,
  headers?: Record<string, string>
): Promise<void> {
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`CSV export failed (${res.status})`);
  }
  let filename = fallbackFilename;
  const cd = res.headers.get('Content-Disposition');
  if (cd) {
    const m = cd.match(/filename="?([^"]+)"?/i);
    if (m && m[1]) filename = m[1];
  }
  const blob = await res.blob();
  triggerBlobDownload(blob, filename);
}
