import React, { useState, useMemo } from 'react';
import InfoTooltip from '../../InfoTooltip';

interface CombinedFieldingTableProps {
  data: Array<{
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
  }>;
  showCareerTotals?: boolean;
  hideTraditional?: boolean;
}

interface FormattedRow extends Record<string, any> {
  season: number;
  team: string;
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
}

const CombinedFieldingTable: React.FC<CombinedFieldingTableProps> = ({
  data,
  showCareerTotals = false,
  hideTraditional = false,
}) => {
  const [sortKey, setSortKey] = useState<string>('season');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  // Determine if any rows have catcher stats
  const hasCatcherStats = useMemo(
    () => data.some((d) => d.pos === 'C'),
    [data]
  );

  // Determine if any rows have infield stats (DP runs)
  const hasInfieldStats = useMemo(
    () => data.some((d) => ['1B', '2B', '3B', 'SS'].includes(d.pos)),
    [data]
  );

  const headers = useMemo(() => {
    const hasVal = (key: keyof CombinedFieldingTableProps['data'][number]) =>
      data.some((d) => d[key] != null && !Number.isNaN(Number(d[key])));

    const h: Array<{ key: string; label: string }> = [
      { key: 'season', label: 'Year' },
      { key: 'team', label: 'Tm' },
      { key: 'pos', label: 'Pos' },
      { key: 'age', label: 'Age' },
      { key: 'g', label: 'G' },
      { key: 'gs', label: 'GS' },
      { key: 'inn', label: 'Inn' },
    ];

    if (hasVal('sc_total_runs')) h.push({ key: 'sc_total_runs', label: 'FRV' });
    if (hasVal('sc_range_runs')) h.push({ key: 'sc_range_runs', label: 'Rng' });
    if (hasVal('sc_arm_runs')) h.push({ key: 'sc_arm_runs', label: 'Arm' });
    if (hasInfieldStats && hasVal('sc_dp_runs')) h.push({ key: 'sc_dp_runs', label: 'DP' });

    if (hasCatcherStats) {
      if (hasVal('sc_framing_runs')) h.push({ key: 'sc_framing_runs', label: 'Framing' });
      if (hasVal('sc_throwing_runs')) h.push({ key: 'sc_throwing_runs', label: 'Throwing' });
      if (hasVal('sc_blocking_runs')) h.push({ key: 'sc_blocking_runs', label: 'Blocking' });
    }

    if (!hideTraditional) {
      if (hasVal('drs')) h.push({ key: 'drs', label: 'DRS' });
      if (hasVal('uzr_150')) h.push({ key: 'uzr_150', label: 'UZR/150' });
      h.push(
        { key: 'errors', label: 'E' },
        { key: 'fp', label: 'FPct' },
      );
    }

    return h;
  }, [data, hasCatcherStats, hasInfieldStats, hideTraditional]);

  const formatCell = (key: string, value: any): string => {
    if (value === undefined || value === null) return '—';

    switch (key) {
      case 'fp':
        return Number(value).toFixed(3);
      case 'inn':
        return Number(value).toFixed(1);
      case 'sc_total_runs':
      case 'sc_range_runs':
      case 'sc_arm_runs':
      case 'sc_dp_runs':
      case 'sc_framing_runs':
      case 'sc_throwing_runs':
      case 'sc_blocking_runs':
      case 'uzr':
      case 'uzr_150':
        return Number(value).toFixed(1);
      case 'drs':
      case 'oaa':
      case 'errors':
      case 'g':
      case 'gs':
      case 'age':
        return Math.round(Number(value)).toString();
      default:
        return String(value);
    }
  };

  // Color-code run values (green = positive, red = negative)
  const getRunValueColor = (key: string, value: any): string | undefined => {
    const runKeys = [
      'sc_total_runs', 'sc_range_runs', 'sc_arm_runs', 'sc_dp_runs',
      'sc_framing_runs', 'sc_throwing_runs', 'sc_blocking_runs',
      'drs', 'uzr', 'uzr_150', 'oaa',
    ];
    if (!runKeys.includes(key) || value === null || value === undefined) return undefined;
    const v = Number(value);
    if (v > 0) return '#16a34a'; // green-600
    if (v < 0) return '#dc2626'; // red-600
    return undefined;
  };

  const formattedData: FormattedRow[] = data.map((row) => ({
    ...row,
    team: row.team ?? '',
  }));

  const careerTotals = useMemo((): Record<string, any> | null => {
    if (formattedData.length === 0) return null;

    const sum = (key: string): number | null => {
      let total = 0;
      let hasValue = false;
      for (const row of formattedData) {
        const v = row[key];
        if (v != null && typeof v === 'number' && !isNaN(v)) {
          total += v;
          hasValue = true;
        }
      }
      return hasValue ? total : null;
    };

    return {
      season: 'Total',
      team: '',
      pos: '',
      age: null,
      g: sum('g'),
      gs: sum('gs'),
      inn: sum('inn'),
      sc_total_runs: sum('sc_total_runs'),
      sc_range_runs: sum('sc_range_runs'),
      sc_arm_runs: sum('sc_arm_runs'),
      sc_dp_runs: sum('sc_dp_runs'),
      sc_framing_runs: sum('sc_framing_runs'),
      sc_throwing_runs: sum('sc_throwing_runs'),
      sc_blocking_runs: sum('sc_blocking_runs'),
      drs: sum('drs'),
      oaa: sum('oaa'),
      errors: sum('errors'),
      uzr: sum('uzr'),
      uzr_150: null, // rate stat — don't sum
      fp: null, // rate stat — don't sum
    };
  }, [formattedData]);

  const handleSort = (key: string) => {
    const newDirection = sortKey === key && sortDirection === 'asc' ? 'desc' : 'asc';
    setSortKey(key);
    setSortDirection(newDirection);
  };

  const sortedData = [...formattedData].sort((a: FormattedRow, b: FormattedRow) => {
    const aValue = a[sortKey] ?? -Infinity;
    const bValue = b[sortKey] ?? -Infinity;
    return sortDirection === 'asc'
      ? (aValue > bValue ? 1 : -1)
      : (bValue > aValue ? 1 : -1);
  });

  const isLeftCol = (key: string) => key === 'season' || key === 'team' || key === 'pos';
  const lastStatcastKey = [...headers]
    .reverse()
    .find((h) => h.key.startsWith('sc_'))?.key;
  const groupBreakAfter = new Set([
    'age',
    'inn',
    'sc_total_runs',
    ...(lastStatcastKey && lastStatcastKey !== 'sc_total_runs' ? [lastStatcastKey] : []),
  ]);

  return (
    <div className="overflow-x-auto bg-white">
      <table className="min-w-full border-separate border-spacing-0 text-[10.5px] md:text-[11px] leading-tight text-slate-900 tabular-nums">
        <thead className="sticky top-0 z-10">
          <tr className="bg-white">
            {headers.map((header) => {
              const left = isLeftCol(header.key);
              const isYear = header.key === 'season';
              const hasBreak = groupBreakAfter.has(header.key);
              return (
                <th
                  key={header.key}
                  onClick={() => handleSort(header.key)}
                  className={`px-1.5 md:px-2 py-1.5 text-[9.5px] md:text-[10px] font-semibold text-slate-500 uppercase tracking-wider cursor-pointer hover:text-slate-900 select-none transition-colors whitespace-nowrap border-b-[1.5px] border-slate-900 bg-white ${
                    left ? 'text-left' : 'text-right'
                  } ${isYear ? 'sticky left-0 z-20 min-w-[48px] border-r border-slate-200' : ''} ${
                    hasBreak ? 'border-r border-slate-300/90' : ''
                  }`}
                >
                  <span className="inline-flex items-center gap-0.5">
                    {!left && sortKey === header.key && (
                      <span className="text-slate-900">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                    )}
                    <InfoTooltip term={header.key} underline={false}>{header.label}</InfoTooltip>
                    {left && sortKey === header.key && (
                      <span className="text-slate-900">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                    )}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedData.map((row, i) => {
            const isProj = Boolean(row.is_projection);
            const rowBg = isProj
              ? 'bg-emerald-50/75'
              : i % 2 === 1
              ? 'bg-slate-50/50'
              : 'bg-white';
            const stickyBg = isProj
              ? 'bg-[#ecfdf5]'
              : i % 2 === 1
              ? 'bg-[#f8fafc]'
              : 'bg-white';
            return (
              <tr
                key={i}
                className={`group hover:bg-blue-50/40 transition-colors ${rowBg}`}
              >
                {headers.map((header) => {
                  const left = isLeftCol(header.key);
                  const isYear = header.key === 'season';
                  const hasBreak = groupBreakAfter.has(header.key);
                  const color = getRunValueColor(header.key, row[header.key]);
                  return (
                    <td
                      key={header.key}
                      className={`px-1.5 md:px-2 py-[3px] whitespace-nowrap border-b border-slate-200/75 ${
                        left ? 'text-left' : 'text-right tabular-nums'
                      } ${isYear ? `sticky left-0 z-10 min-w-[48px] border-r border-slate-200/80 ${stickyBg} group-hover:bg-blue-50 font-semibold text-slate-900` : 'text-slate-900'} ${
                        hasBreak ? 'border-r border-slate-300/90' : ''
                      }`}
                      style={color ? { color, fontWeight: 600 } : undefined}
                    >
                      {formatCell(header.key, row[header.key])}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {showCareerTotals && careerTotals && (
            <tr className="bg-slate-100/90 font-bold">
              {headers.map((header) => {
                const left = isLeftCol(header.key);
                const isYear = header.key === 'season';
                const hasBreak = groupBreakAfter.has(header.key);
                const color = getRunValueColor(header.key, careerTotals[header.key]);
                return (
                  <td
                    key={header.key}
                    className={`px-1.5 md:px-2 py-1 whitespace-nowrap text-slate-900 border-t border-b border-slate-400/80 ${
                      left ? 'text-left' : 'text-right tabular-nums'
                    } ${isYear ? 'sticky left-0 z-10 min-w-[48px] bg-slate-100 border-r border-slate-300' : ''} ${
                      hasBreak ? 'border-r border-slate-300/90' : ''
                    }`}
                    style={color ? { color } : undefined}
                  >
                    {formatCell(header.key, careerTotals[header.key])}
                  </td>
                );
              })}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
};

export default CombinedFieldingTable;
