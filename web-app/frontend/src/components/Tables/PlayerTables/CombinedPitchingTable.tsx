import React, { useMemo, useState } from 'react';
import InfoTooltip from '../../InfoTooltip';
import type { MiLBPitchingSeason, MlbTeamSplit } from '../../../services/api';
import { groupMiLBPitchingBySeason, MILB_LEVEL_ORDER } from '../../../utils/milbRollup';

interface CombinedPitchingTableProps {
  data: Array<{
    year: number;
    age: number;
    team?: string;
    status: string;
    value: {
      war_p10?: number | null;
      war_p90?: number | null;
      proj_accuracy_prob?: number | null;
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
  milbData?: MiLBPitchingSeason[];
  teamSplits?: MlbTeamSplit[];
  dividerYear?: number;
  showCareerTotals?: boolean;
  hideXStats?: boolean;
  defaultSortDirection?: 'asc' | 'desc';
  isSecondaryTwoWay?: boolean;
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
const STANDARD_PITCHING_KEYS = new Set([
  'year', 'team', 'age', 'g_pit', 'gs', 'ip', 'war_pit', 'era', 'fip', 'k_pct_pit', 'bb_pct_pit', 'hr_9',
]);

const CombinedPitchingTable: React.FC<CombinedPitchingTableProps> = ({
  data,
  milbData,
  teamSplits,
  dividerYear,
  showCareerTotals = false,
  hideXStats = false,
  isSecondaryTwoWay = false,
}) => {
  const [showMinors, setShowMinors] = useState(false);
  const [viewMode, setViewMode] = useState<'standard' | 'advanced'>('advanced');
  const [expandedMilbYears, setExpandedMilbYears] = useState<Set<number>>(() => new Set());
  const [expandedMlbYears, setExpandedMlbYears] = useState<Set<number>>(() => new Set());

  const toggleMilbYear = (season: number) => {
    setExpandedMilbYears((prev) => {
      const next = new Set(prev);
      if (next.has(season)) next.delete(season);
      else next.add(season);
      return next;
    });
  };

  const toggleMlbYear = (season: number) => {
    setExpandedMlbYears((prev) => {
      const next = new Set(prev);
      if (next.has(season)) next.delete(season);
      else next.add(season);
      return next;
    });
  };

  const hasConfidence = useMemo(
    () => data.some((r) => r.value?.war_p10 != null && r.value?.war_p90 != null),
    [data]
  );

  const headers = [
    { key: 'year', label: 'Year' },
    { key: 'team', label: 'Tm' },
    { key: 'age', label: 'Age' },
    { key: 'g_pit', label: 'G' },
    { key: 'gs', label: 'GS' },
    { key: 'ip', label: 'IP' },
    { key: 'war_pit', label: 'WAR' },
    ...(hasConfidence ? [{ key: 'proj_accuracy_prob', label: 'Conf.' }] : []),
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
      case 'proj_accuracy_prob':
        return `${Math.round(Number(value) * 100)}%`;
      default:
        return value.toString();
    }
  };

  const formattedData = data.map(row => ({
    ...row,
    team: row.team ?? '',
    war_range_80:
      row.value?.war_p10 != null && row.value?.war_p90 != null
        ? `${row.value.war_p10.toFixed(1)}–${row.value.war_p90.toFixed(1)}`
        : null,
    proj_accuracy_prob: row.value?.proj_accuracy_prob ?? null,
    production_value: row.value.production_value,
    salary_cost: isSecondaryTwoWay ? (null as any) : ((row.value as any).raw_salary_cost ?? row.value.salary_cost),
    annual_surplus: isSecondaryTwoWay ? (null as any) : row.value.annual_surplus,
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

  const toMilbRow = (
    m: MiLBPitchingSeason,
    opts?: { multiLevel?: boolean; isSplit?: boolean; splitCount?: number },
  ): FormattedPitchingRow => ({
    year: m.season,
    age: m.age ? Math.round(m.age) : (null as any),
    team: m.team ? `${m.team} · ${m.level}` : m.level,
    status: null as any,
    production_value: null as any,
    salary_cost: null as any,
    annual_surplus: null as any,
    g_pit: (m.g ?? null) as any,
    gs: (m.gs ?? null) as any,
    ip: m.ip as any,
    war_pit: null as any,
    era: m.era as any,
    fip: m.fip as any,
    k_pct_pit: m.k_pct != null ? (m.k_pct > 1 ? m.k_pct / 100 : m.k_pct) : (null as any),
    bb_pct_pit: m.bb_pct != null ? (m.bb_pct > 1 ? m.bb_pct / 100 : m.bb_pct) : (null as any),
    hr_9: m.hr_9 as any,
    _isMilb: true,
    _isMilbMulti: Boolean(opts?.multiLevel),
    _isMilbSplit: Boolean(opts?.isSplit),
    _splitCount: opts?.splitCount ?? 1,
    _levelOrder: opts?.isSplit ? (MILB_LEVEL_ORDER[m.level] ?? 5) : -1,
  });

  const milbGroups = useMemo(() => {
    if (!milbData || milbData.length === 0) return [];
    return groupMiLBPitchingBySeason(milbData);
  }, [milbData]);

  const milbRows = useMemo((): FormattedPitchingRow[] => {
    if (milbGroups.length === 0) return [];
    const out: FormattedPitchingRow[] = [];
    for (const grp of milbGroups) {
      const multi = grp.rows.length > 1;
      out.push(toMilbRow(grp.combined, { multiLevel: multi, splitCount: grp.rows.length }));
      if (multi && expandedMilbYears.has(grp.season)) {
        for (const split of grp.rows) {
          out.push(toMilbRow(split, { isSplit: true }));
        }
      }
    }
    return out;
  }, [milbGroups, expandedMilbYears]);

  const teamSplitsByYear = useMemo(() => {
    const map = new Map<number, MlbTeamSplit[]>();
    if (!teamSplits || teamSplits.length === 0) return map;
    for (const sp of teamSplits) {
      const arr = map.get(sp.season) ?? [];
      arr.push(sp);
      map.set(sp.season, arr);
    }
    for (const [yr, arr] of map.entries()) {
      if (arr.length < 2) map.delete(yr);
      else arr.sort((a, b) => a.split_order - b.split_order);
    }
    return map;
  }, [teamSplits]);

  const sortedData = useMemo((): FormattedPitchingRow[] => {
    const mlbRows: FormattedPitchingRow[] = [];
    for (const r of formattedData) {
      const splits = teamSplitsByYear.get(r.year);
      const hasMultiTeam = Boolean(splits && splits.length >= 2);
      const multiLabel = hasMultiTeam
        ? Array.from(new Set(splits!.map((s) => s.team))).join('/')
        : r.team;
      mlbRows.push({
        ...r,
        team: hasMultiTeam ? multiLabel : r.team,
        _isMilb: false,
        _isMlbMulti: hasMultiTeam,
        _splitCount: splits?.length ?? 1,
        _levelOrder: 10,
      });
      if (hasMultiTeam && expandedMlbYears.has(r.year)) {
        const totalSplitIp = splits!.reduce((acc, s) => acc + (Number(s.ip) || 0), 0) || Number(r.ip) || 1;
        splits!.forEach((sp, idx) => {
          const share = (Number(sp.ip) || 0) / totalSplitIp;
          const spProd = r.production_value != null ? Math.round(r.production_value * share) : null;
          const spSal = r.salary_cost != null ? Math.round(r.salary_cost * share) : null;
          const spSurp = spProd != null && spSal != null ? spProd - spSal : (r.annual_surplus != null ? Math.round(r.annual_surplus * share) : null);
          mlbRows.push({
            year: sp.season,
            age: r.age,
            team: sp.team,
            status: r.status,
            production_value: spProd as any,
            salary_cost: spSal as any,
            annual_surplus: spSurp as any,
            g_pit: (sp.g ?? null) as any,
            gs: (sp.gs ?? null) as any,
            ip: (sp.ip ?? null) as any,
            war_pit: (sp.war ?? null) as any,
            era: (sp.era ?? null) as any,
            fip: (sp.fip ?? null) as any,
            k_pct_pit: (sp.k_pct ?? null) as any,
            bb_pct_pit: (sp.bb_pct ?? null) as any,
            hr_9: (sp.hr_9 ?? null) as any,
            _isMilb: false,
            _isMlbSplit: true,
            _levelOrder: 11 + idx,
          });
        });
      }
    }
    const combined: FormattedPitchingRow[] = showMinors ? [...mlbRows, ...milbRows] : mlbRows;
    return combined.sort((a, b) => a.year - b.year || (a._levelOrder ?? 10) - (b._levelOrder ?? 10));
  }, [formattedData, milbRows, showMinors, teamSplitsByYear, expandedMlbYears]);

  const visibleHeaders = useMemo(
    () => (viewMode === 'advanced' ? headers : headers.filter((h) => STANDARD_PITCHING_KEYS.has(h.key))),
    [headers, viewMode]
  );

  const histCareerTotals = useMemo(() => {
    if (!dividerYear) return careerTotals;
    const histOnly = formattedData.filter((r) => !r._isMilb && r.year < dividerYear);
    if (!histOnly.length) return null;
    const ipSum = histOnly.reduce((s, r) => s + (r.ip || 0), 0);
    const wAvg = (k: string) => {
      let num = 0;
      let den = 0;
      for (const r of histOnly) {
        const w = r.ip || 0;
        if (r[k] != null && w > 0) {
          num += r[k] * w;
          den += w;
        }
      }
      return den > 0 ? num / den : null;
    };
    const sum = (k: string) => histOnly.reduce((s, r) => s + (r[k] || 0), 0);
    return {
      year: 'MLB Career',
      team: `${histOnly.length}y`,
      age: null,
      g_pit: sum('g_pit'),
      gs: sum('gs'),
      ip: ipSum,
      war_pit: sum('war_pit'),
      era: wAvg('era'),
      fip: wAvg('fip'),
      k_pct_pit: wAvg('k_pct_pit'),
      bb_pct_pit: wAvg('bb_pct_pit'),
      gb_pct: wAvg('gb_pct'),
      fb_pct: wAvg('fb_pct'),
      hr_9: wAvg('hr_9'),
      hr_fb: wAvg('hr_fb'),
      xera: wAvg('xera'),
      production_value: sum('production_value'),
      salary_cost: sum('salary_cost'),
      annual_surplus: sum('annual_surplus'),
      status: '',
    } as Record<string, any>;
  }, [formattedData, dividerYear, careerTotals]);

  const firstProjIdx = useMemo(() => {
    if (!dividerYear) return -1;
    return sortedData.findIndex((r) => !r._isMilb && r.year >= dividerYear);
  }, [sortedData, dividerYear]);

  const hasHistAndProj = Boolean(
    dividerYear && firstProjIdx > 0 && sortedData.slice(0, firstProjIdx).some((r) => !r._isMilb)
  );

  const isLeftCol = (key: string) => key === 'year' || key === 'team' || key === 'status';

  const groupBreakAfter = new Set(
    viewMode === 'standard'
      ? ['age', 'ip', 'war_pit', 'fip']
      : ['age', 'ip', hasConfidence ? 'proj_accuracy_prob' : 'war_pit', 'fip', 'bb_pct_pit', !hideXStats ? 'xera' : 'hr_fb']
  );

  return (
    <div className="bg-white">
      {/* Understated Inline View Mode & MiLB Toggle */}
      <div className="pb-2 flex items-center justify-between gap-2 text-[11px]">
        <div className="inline-flex items-center gap-3">
          <button
            type="button"
            onClick={() => setViewMode('standard')}
            className={`pb-0.5 font-semibold transition-colors border-b-2 ${
              viewMode === 'standard'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Standard
          </button>
          <button
            type="button"
            onClick={() => setViewMode('advanced')}
            className={`pb-0.5 font-semibold transition-colors border-b-2 ${
              viewMode === 'advanced'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Advanced
          </button>
        </div>

        {milbRows.length > 0 && (
          <button
            type="button"
            onClick={() => setShowMinors((v) => !v)}
            className={`px-2 py-0.5 rounded border text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
              showMinors
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-300 text-slate-700 hover:border-slate-500 hover:text-slate-900'
            }`}
          >
            <span>{showMinors ? '− Hide MiLB' : '+ Show MiLB'}</span>
          </button>
        )}
      </div>

      <div className="relative">
      <div className="overflow-x-auto bg-white">
      <table className="min-w-full border-separate border-spacing-0 text-[10.5px] md:text-[11px] leading-tight text-slate-900 tabular-nums">
        <thead className="sticky top-0 z-10">
          <tr className="bg-white">
            {visibleHeaders.map((header) => {
              const left = isLeftCol(header.key);
              const isYear = header.key === 'year';
              const hasBreak = groupBreakAfter.has(header.key);
              return (
                <th
                  key={header.key}
                  className={`px-1 2xl:px-1.5 py-1.5 text-[9.5px] md:text-[10px] font-semibold text-slate-500 uppercase tracking-wider select-none whitespace-nowrap border-b-[1.5px] border-slate-900 bg-white ${
                    left ? 'text-left' : 'text-right'
                  } ${isYear ? 'sticky left-0 z-20 min-w-[44px] border-r border-slate-200' : ''} ${
                    hasBreak ? 'border-r border-slate-300/90' : ''
                  }`}
                >
                  <InfoTooltip term={header.key} underline={false}>{header.label}</InfoTooltip>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedData.map((row, i) => {
            const isMilb = Boolean(row._isMilb);
            const isMilbMulti = Boolean(row._isMilbMulti);
            const isMilbSplit = Boolean(row._isMilbSplit);
            const isMlbMulti = Boolean(row._isMlbMulti);
            const isMlbSplit = Boolean(row._isMlbSplit);
            const isMulti = isMilbMulti || isMlbMulti;
            const isSplit = isMilbSplit || isMlbSplit;
            const isProj = Boolean(dividerYear && !isMilb && row.year >= dividerYear);
            const showCareerBandBefore = hasHistAndProj && i === firstProjIdx && histCareerTotals;
            const isExpanded =
              (isMilbMulti && expandedMilbYears.has(row.year)) ||
              (isMlbMulti && expandedMlbYears.has(row.year));
            const handleRowClick = isMilbMulti
              ? () => toggleMilbYear(row.year)
              : isMlbMulti
              ? () => toggleMlbYear(row.year)
              : undefined;
            const rowBg = isSplit
              ? 'bg-slate-100/80'
              : isMilb
              ? 'bg-slate-50/90'
              : isProj
              ? 'bg-emerald-50/75'
              : i % 2 === 1
              ? 'bg-slate-50/50'
              : 'bg-white';
            const stickyBg = isSplit
              ? 'bg-slate-100'
              : isMilb
              ? 'bg-slate-50'
              : isProj
              ? 'bg-[#ecfdf5]'
              : i % 2 === 1
              ? 'bg-[#f8fafc]'
              : 'bg-white';
            return (
            <React.Fragment key={`${row.year}-${row.team}-${row._levelOrder ?? i}`}>
              {showCareerBandBefore && (
                <tr className="bg-slate-100/90 font-semibold text-slate-900">
                  {visibleHeaders.map((header) => {
                    const left = isLeftCol(header.key);
                    const isYear = header.key === 'year';
                    const hasBreak = groupBreakAfter.has(header.key);
                    return (
                      <td
                        key={header.key}
                        className={`px-1 2xl:px-1.5 py-1 whitespace-nowrap border-t border-b border-slate-400/80 ${
                          left ? 'text-left' : 'text-right'
                        } ${isYear ? 'sticky left-0 z-10 min-w-[44px] bg-slate-100 border-r border-slate-300 font-bold text-[10px] uppercase tracking-wider' : ''} ${
                          hasBreak ? 'border-r border-slate-300/90' : ''
                        }`}
                      >
                        {isYear ? 'Career' : formatCell(header.key, histCareerTotals[header.key])}
                      </td>
                    );
                  })}
                </tr>
              )}
            <tr
              onClick={handleRowClick}
              title={
                isMulti
                  ? `Click to ${isExpanded ? 'collapse' : 'expand'} ${row._splitCount} ${isMlbMulti ? 'team' : 'level'} splits`
                  : undefined
              }
              className={`group transition-colors ${rowBg} hover:bg-blue-50/40 ${
                isSplit ? 'text-slate-600' : isMilb ? 'text-slate-600' : 'text-slate-900'
              } ${isMulti ? 'cursor-pointer select-none' : ''}`}
            >
              {visibleHeaders.map((header) => {
                const left = isLeftCol(header.key);
                const isYear = header.key === 'year';
                const hasBreak = groupBreakAfter.has(header.key);
                const val = formatCell(header.key, row[header.key]);
                const isRpRow = (row.gs ?? 0) === 0 && (row.g_pit ?? 0) > 0;
                const warTip =
                  !isMilb &&
                  !isMlbSplit &&
                  (header.key === 'war_pit' || header.key === 'proj_accuracy_prob') &&
                  row.war_range_80
                    ? `${
                        row.proj_accuracy_prob != null
                          ? `${Math.round(row.proj_accuracy_prob * 100)}% chance within ${isRpRow ? '±0.5' : '±1.0'} WAR · `
                          : ''
                      }80% likely range: ${row.war_range_80} WAR`
                    : undefined;
                return (
                  <td
                    key={header.key}
                    className={`px-1 2xl:px-1.5 py-[3px] whitespace-nowrap border-b border-slate-200/75 ${
                      left ? 'text-left' : 'text-right'
                    } ${
                      header.key === 'year' || header.key === 'war_pit'
                        ? 'font-semibold text-slate-900'
                        : header.key === 'annual_surplus' && row.annual_surplus != null
                        ? row.annual_surplus >= 0
                          ? 'font-semibold text-emerald-700'
                          : 'font-semibold text-red-600'
                        : ''
                    } ${
                      isYear
                        ? `sticky left-0 z-10 min-w-[44px] border-r border-slate-200/80 ${stickyBg} group-hover:bg-blue-50`
                        : ''
                    } ${hasBreak ? 'border-r border-slate-300/90' : ''}`}
                  >
                    {isYear && isMulti ? (
                      <span className="inline-flex items-center gap-1">
                        <span className="text-[9.5px] text-slate-400">{isExpanded ? '▾' : '▸'}</span>
                        <span>{val}</span>
                      </span>
                    ) : isYear && isSplit ? (
                      <span className="pl-2.5 text-slate-400">↳</span>
                    ) : warTip ? (
                      <InfoTooltip text={warTip} underline={false}>
                        {val}
                      </InfoTooltip>
                    ) : (
                      val
                    )}
                  </td>
                );
              })}
            </tr>
            </React.Fragment>
            );
          })}
          {showCareerTotals && !hasHistAndProj && careerTotals && (
            <tr className="bg-slate-100/90 font-bold">
              {visibleHeaders.map((header) => {
                const left = isLeftCol(header.key);
                const isYear = header.key === 'year';
                const hasBreak = groupBreakAfter.has(header.key);
                return (
                  <td
                    key={header.key}
                    className={`px-1 2xl:px-1.5 py-1 whitespace-nowrap text-slate-900 border-t border-b border-slate-400/80 ${
                      left ? 'text-left' : 'text-right'
                    } ${isYear ? 'sticky left-0 z-10 min-w-[44px] bg-slate-100 border-r border-slate-300' : ''} ${
                      hasBreak ? 'border-r border-slate-300/90' : ''
                    }`}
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
      <div
        aria-hidden="true"
        className="md:hidden pointer-events-none absolute top-0 right-0 bottom-0 w-4 bg-gradient-to-l from-white/95 to-transparent"
      />
      </div>
      {isSecondaryTwoWay && (
        <p className="pt-1.5 text-[10.5px] text-slate-500">
          Contract salary and combined annual surplus are accounted for in the Batting table.
        </p>
      )}
    </div>
  );
};

export default CombinedPitchingTable;