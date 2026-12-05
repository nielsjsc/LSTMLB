import React, { useState, useMemo } from 'react';
import { METRIC_GLOSSARY } from '../../InfoTooltip';

interface CombinedHittingTableProps {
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
    hitting: {
      g_bat: number;
      war_bat: number;
      bb_pct_bat: number;
      k_pct_bat: number;
      avg: number;
      obp: number;
      slg: number;
      ops: number;
      woba: number;
      wrc_plus: number;
      off?: number;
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
  }>;
  dividerYear?: number;
  showCareerTotals?: boolean;
  hideXStats?: boolean;
  defaultSortDirection?: 'asc' | 'desc';
}
interface FormattedRow extends Record<string, any> {
  year: number;
  age: number;
  team: string;
  status: string;
  production_value: number;
  salary_cost: number;
  annual_surplus: number;
  g_bat: number;
  war_bat: number;
  bb_pct_bat: number;
  k_pct_bat: number;
  avg: number;
  obp: number;
  slg: number;
  ops: number;
  woba: number;
  wrc_plus: number;
  off: number;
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
}
const CombinedHittingTable: React.FC<CombinedHittingTableProps> = ({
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
    { key: 'g_bat', label: 'G' },
    { key: 'war_bat', label: 'WAR' },
    { key: 'avg', label: 'AVG' },
    { key: 'obp', label: 'OBP' },
    { key: 'slg', label: 'SLG' },
    { key: 'ops', label: 'OPS' },
    { key: 'hr', label: 'HR' },
    { key: 'r', label: 'R' },
    { key: 'rbi', label: 'RBI' },
    { key: 'sb', label: 'SB' },
    { key: 'woba', label: 'wOBA' },
    { key: 'wrc_plus', label: 'wRC+' },
    { key: 'bb_pct_bat', label: 'BB%' },
    { key: 'k_pct_bat', label: 'K%' },
    ...(!hideXStats ? [{ key: 'xwoba', label: 'xwOBA' }] : []),
    { key: 'bat', label: 'Bat' },
    { key: 'bsr', label: 'BsR' },
    { key: 'def_value', label: 'Def' },
    { key: 'production_value', label: 'Prod' },
    { key: 'salary_cost', label: 'Sal' },
    { key: 'annual_surplus', label: 'Surp' },
    { key: 'status', label: 'Status' },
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

  const formatDecimal = (value: number | undefined | null, digits: number = 3) => {
    if (value === undefined || value === null) return '-';
    return value.toFixed(digits);
  };

  const formatCell = (key: string, value: any) => {
    if (value === undefined || value === null) return '-';
    
    switch (key) {
      case 'wrc_plus':
        return formatDecimal(value, 0);
      case 'war_bat':
      case 'bat':
      case 'bsr':
      case 'def_value':
      
        return formatDecimal(value, 1);
      case 'avg':
      case 'obp':
      case 'slg':
      case 'ops':
      case 'woba':
      case 'xba':
      case 'xslg':
      case 'xwoba':
        return formatDecimal(value, 3);
      case 'bb_pct_bat':
      case 'k_pct_bat':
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
    ...row.hitting
  })) as FormattedRow[];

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

    const gamesWeightedAvg = (key: string): number | null => {
      let weightedSum = 0;
      let totalWeight = 0;
      for (const row of formattedData) {
        const v = row[key];
        const w = row.g_bat;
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
      g_bat: sum('g_bat'),
      war_bat: sum('war_bat'),
      hr: sum('hr'),
      doubles: sum('doubles'),
      triples: sum('triples'),
      r: sum('r'),
      rbi: sum('rbi'),
      sb: sum('sb'),
      cs: sum('cs'),
      bat: sum('bat'),
      bsr: sum('bsr'),
      def_value: sum('def_value'),
      avg: gamesWeightedAvg('avg'),
      obp: gamesWeightedAvg('obp'),
      slg: gamesWeightedAvg('slg'),
      ops: gamesWeightedAvg('ops'),
      woba: gamesWeightedAvg('woba'),
      wrc_plus: gamesWeightedAvg('wrc_plus'),
      bb_pct_bat: gamesWeightedAvg('bb_pct_bat'),
      k_pct_bat: gamesWeightedAvg('k_pct_bat'),
      xba: gamesWeightedAvg('xba'),
      xslg: gamesWeightedAvg('xslg'),
      xwoba: gamesWeightedAvg('xwoba'),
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

  const sortedData = [...formattedData].sort((a: FormattedRow, b: FormattedRow) => {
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
                    } ${header.key === 'year' || header.key === 'war_bat' ? 'font-semibold text-slate-900' : 'text-slate-700'} ${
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
}
export default CombinedHittingTable;