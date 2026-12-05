import React, { useState, useMemo } from 'react';
import { METRIC_GLOSSARY } from '../../InfoTooltip';

interface CombinedPitchingTableProps {
  data: Array<{
    year: number;
    age: number;
    team?: string;
    status: string;
    value: {
      production_value: number;
      salary_cost: number;
      annual_surplus: number;
    };
    pitching: {
      g_pit: number;
      gs: number;
      ip?: number;
      war_pit: number;
      era: number;
      fip: number;
      k_pct_pit: number;
      bb_pct_pit: number;
      gb_pct?: number;
      fb_pct?: number;
      hr_fb?: number;
      hr_9?: number;
      xera?: number;
    };
  }>;
  dividerYear?: number;
  showCareerTotals?: boolean;
  hideXStats?: boolean;
  defaultSortDirection?: 'asc' | 'desc';
}
interface FormattedPitchingRow extends Record<string, any> {
  year: number;
  age: number;
  team: string;
  status: string;
  production_value: number;
  salary_cost: number;
  annual_surplus: number;
  g_pit: number;
  gs: number;
  ip: number;
  war_pit: number;
  era: number;
  fip: number;
  k_pct_pit: number;
  bb_pct_pit: number;
  gb_pct?: number;
  fb_pct?: number;
  hr_fb?: number;
  hr_9?: number;
  xera?: number;
}
const CombinedPitchingTable: React.FC<CombinedPitchingTableProps> = ({
  data,
  showCareerTotals = false,
  hideXStats = false,
  defaultSortDirection = 'asc',
}) => {
  const [sortKey, setSortKey] = useState<string>('year');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>(defaultSortDirection);

  const headers = [
    { key: 'year', label: 'Year' },
    { key: 'team', label: 'Tm' },
    { key: 'age', label: 'Age' },
    { key: 'g_pit', label: 'G' },
    { key: 'gs', label: 'GS' },
    { key: 'ip', label: 'IP' },
    { key: 'war_pit', label: 'WAR' },
    { key: 'era', label: 'ERA' },
    { key: 'fip', label: 'FIP' },
    { key: 'k_pct_pit', label: 'K%' },
    { key: 'bb_pct_pit', label: 'BB%' },
    { key: 'gb_pct', label: 'GB%' },
    { key: 'fb_pct', label: 'FB%' },
    { key: 'hr_9', label: 'HR/9' },
    { key: 'hr_fb', label: 'HR/FB' },
    ...(!hideXStats ? [{ key: 'xera', label: 'xERA' }] : []),
    { key: 'production_value', label: 'Prod' },
    { key: 'salary_cost', label: 'Sal' },
    { key: 'annual_surplus', label: 'Surp' },
    { key: 'status', label: 'Status' }
  ];

  const formatValue = (value: number | undefined | null) => {
    if (value === undefined || value === null) return '—';
    const m = value / 1000000;
    return m < 0 ? `-$${Math.abs(m).toFixed(1)}M` : `$${m.toFixed(1)}M`;
  };

  const formatPercent = (value: number | undefined | null) => {
    if (value === undefined || value === null) return '-';
    return `${(value * 100).toFixed(1)}%`;
  };

  const formatDecimal = (value: number | undefined | null, digits: number = 2) => {
    if (value === undefined || value === null) return '-';
    return value.toFixed(digits);
  };

  const formatCell = (key: string, value: any) => {
    if (value === undefined || value === null) return '-';
    
    switch (key) {
      case 'war_pit':
        return formatDecimal(value, 1);
      case 'era':
      case 'fip':
      case 'hr_9':
      case 'xera':
        return formatDecimal(value, 2);
      case 'ip':
        return formatDecimal(value, 1);
      case 'k_pct_pit':
      case 'bb_pct_pit':
      case 'gb_pct':
      case 'fb_pct':
      case 'hr_fb':
        return formatPercent(value);
      case 'production_value':
      case 'salary_cost':
      case 'annual_surplus':
        return formatValue(value);
      default:
        return value.toString();
    }
  };

  const formattedData = data.map(row => ({
    ...row,
    team: row.team ?? '',
    production_value: row.value.production_value,
    salary_cost: row.value.salary_cost,
    annual_surplus: row.value.annual_surplus,
    status: row.status,
    ...row.pitching
  })) as FormattedPitchingRow[];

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

    const ipWeightedAvg = (key: string): number | null => {
      let weightedSum = 0;
      let totalWeight = 0;
      for (const row of formattedData) {
        const v = row[key];
        const w = row.ip;
        if (v != null && typeof v === 'number' && !isNaN(v) && w != null && w > 0) {
          weightedSum += v * w;
          totalWeight += w;
        }
      }
      return totalWeight > 0 ? weightedSum / totalWeight : null;
    };

    return {
      year: 'Career',
      age: '',
      team: '',
      status: '',
      g_pit: sum('g_pit'),
      gs: sum('gs'),
      ip: sum('ip'),
      war_pit: sum('war_pit'),
      era: ipWeightedAvg('era'),
      fip: ipWeightedAvg('fip'),
      k_pct_pit: ipWeightedAvg('k_pct_pit'),
      bb_pct_pit: ipWeightedAvg('bb_pct_pit'),
      gb_pct: ipWeightedAvg('gb_pct'),
      fb_pct: ipWeightedAvg('fb_pct'),
      hr_fb: ipWeightedAvg('hr_fb'),
      hr_9: ipWeightedAvg('hr_9'),
      xera: ipWeightedAvg('xera'),
      production_value: sum('production_value'),
      salary_cost: sum('salary_cost'),
      annual_surplus: sum('annual_surplus'),
    };
  }, [formattedData]);

  const handleSort = (key: string) => {
    const newDirection = sortKey === key && sortDirection === 'asc' ? 'desc' : 'asc';
    setSortKey(key);
    setSortDirection(newDirection);
  };

  const sortedData = [...formattedData].sort((a: FormattedPitchingRow, b: FormattedPitchingRow) => {
    const aValue = a[sortKey] ?? -Infinity;
    const bValue = b[sortKey] ?? -Infinity;
    return sortDirection === 'asc' 
      ? (aValue > bValue ? 1 : -1)
      : (bValue > aValue ? 1 : -1);
  });

  const isLeftCol = (key: string) => key === 'year' || key === 'team' || key === 'status';

  return (
    <div className="overflow-x-auto bg-white">
      <table className="min-w-full border-collapse">
        <thead className="sticky top-0 z-10">
          <tr className="bg-gray-50 border-b border-gray-200">
            {headers.map((header) => {
              const left = isLeftCol(header.key);
              const isYear = header.key === 'year';
              const tip = METRIC_GLOSSARY[header.key];
              return (
                <th
                  key={header.key}
                  onClick={() => handleSort(header.key)}
                  title={tip}
                  className={`px-1.5 py-2 text-[10px] font-semibold text-gray-500 uppercase tracking-tight cursor-pointer hover:text-gray-900 hover:bg-gray-100/70 select-none transition-colors whitespace-nowrap ${
                    left ? 'text-left' : 'text-right'
                  } ${isYear ? 'sticky left-0 z-20 bg-gray-50 shadow-[1px_0_0_rgba(0,0,0,0.06)]' : ''}`}
                >
                  <span className={`inline-flex items-center gap-0.5 ${tip ? 'border-b border-dotted border-gray-300' : ''}`}>
                    {!left && sortKey === header.key && (
                      <span className="text-brand-500">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                    )}
                    <span>{header.label}</span>
                    {left && sortKey === header.key && (
                      <span className="text-brand-500">{sortDirection === 'asc' ? '↑' : '↓'}</span>
                    )}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {sortedData.map((row, i) => (
            <tr
              key={i}
              className={`group text-xs hover:bg-slate-50 transition-colors ${
                i % 2 === 0 ? 'bg-white' : 'bg-slate-50/40'
              }`}
            >
              {headers.map((header) => {
                const left = isLeftCol(header.key);
                const isYear = header.key === 'year';
                return (
                  <td
                    key={header.key}
                    className={`px-1.5 py-1.5 whitespace-nowrap ${
                      left ? 'text-left' : 'text-right tabular-nums'
                    } ${header.key === 'year' || header.key === 'war_pit' ? 'font-semibold text-slate-900' : 'text-slate-700'} ${
                      isYear
                        ? `sticky left-0 z-[1] shadow-[1px_0_0_rgba(15,23,42,0.06)] ${
                            i % 2 === 0 ? 'bg-white' : 'bg-[#FBFDFE]'
                          } group-hover:bg-slate-50`
                        : ''
                    }`}
                  >
                    {formatCell(header.key, row[header.key])}
                  </td>
                );
              })}
            </tr>
          ))}
          {showCareerTotals && careerTotals && (
            <tr className="bg-gray-50 border-t-2 border-gray-300 text-xs font-bold sticky bottom-0">
              {headers.map((header) => {
                const left = isLeftCol(header.key);
                const isYear = header.key === 'year';
                return (
                  <td
                    key={header.key}
                    className={`px-2 py-2 whitespace-nowrap text-gray-900 ${
                      left ? 'text-left' : 'text-right tabular-nums'
                    } ${isYear ? 'sticky left-0 z-10 bg-gray-50 shadow-[1px_0_0_rgba(0,0,0,0.06)]' : ''}`}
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

export default CombinedPitchingTable;