import React, { useState } from 'react';

export type RuleOp = 'gte' | 'lte' | 'gt' | 'lt';

export interface StatRuleDef {
  field: string;
  label: string;
  unit?: 'raw' | 'pct' | 'millions';
  step?: string;
  placeholder?: string;
}

export interface CustomFilterRule {
  field: string;
  op: RuleOp;
  value: string;
}

const OP_SYMBOLS: Record<RuleOp, string> = {
  gte: '≥',
  lte: '≤',
  gt: '>',
  lt: '<',
};

const VALID_OPS = new Set<string>(['gt', 'gte', 'lt', 'lte']);

export function parseRulesParam(
  raw: string | null | undefined,
  defs: StatRuleDef[]
): CustomFilterRule[] {
  if (!raw || !raw.trim()) return [];
  const allowed = new Set(defs.map((d) => d.field));
  const out: CustomFilterRule[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const pieces = trimmed.split(':');
    if (pieces.length !== 3) continue;
    const [field, op, value] = pieces.map((s) => s.trim());
    if (!allowed.has(field) || !VALID_OPS.has(op) || value === '' || isNaN(Number(value))) {
      continue;
    }
    out.push({ field, op: op as RuleOp, value });
  }
  return out;
}

export function serializeRulesParam(rules: CustomFilterRule[]): string | undefined {
  if (!rules.length) return undefined;
  return rules.map((r) => `${r.field}:${r.op}:${r.value}`).join(',');
}

export function formatRuleChip(rule: CustomFilterRule, defs: StatRuleDef[]): string {
  const def = defs.find((d) => d.field === rule.field);
  const label = def?.label || rule.field;
  const sym = OP_SYMBOLS[rule.op] || rule.op;
  let valStr = rule.value;
  if (def?.unit === 'pct') {
    valStr = `${rule.value}%`;
  } else if (def?.unit === 'millions') {
    const n = Number(rule.value);
    valStr = !isNaN(n) && n < 0 ? `-$${Math.abs(n)}M` : `$${rule.value}M`;
  }
  return `${label} ${sym} ${valStr}`;
}

interface CustomFilterBuilderProps {
  stats: StatRuleDef[];
  rules: CustomFilterRule[];
  onChange: (nextRules: CustomFilterRule[]) => void;
}

const CustomFilterBuilder: React.FC<CustomFilterBuilderProps> = ({
  stats,
  rules,
  onChange,
}) => {
  const [field, setField] = useState<string>(stats[0]?.field || '');
  const [op, setOp] = useState<RuleOp>('gte');
  const [value, setValue] = useState<string>('');

  // Keep selected field valid when switching hitter <-> pitcher
  const activeField = stats.some((s) => s.field === field) ? field : stats[0]?.field || '';
  const activeDef = stats.find((s) => s.field === activeField);

  const handleAdd = () => {
    const trimmed = value.trim();
    if (!activeField || trimmed === '' || isNaN(Number(trimmed))) return;
    const next: CustomFilterRule[] = [
      ...rules.filter((r) => !(r.field === activeField && r.op === op)),
      { field: activeField, op, value: trimmed },
    ];
    onChange(next);
    setValue('');
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mr-0.5">
        Custom Rule
      </span>
      <select
        aria-label="Custom filter stat"
        value={activeField}
        onChange={(e) => setField(e.target.value)}
        className="h-7 py-0 px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs font-medium text-slate-800 focus:outline-none focus:border-navy-600"
      >
        {stats.map((s) => (
          <option key={s.field} value={s.field}>
            {s.label}
            {s.unit === 'pct' ? ' (%)' : s.unit === 'millions' ? ' ($M)' : ''}
          </option>
        ))}
      </select>

      <select
        aria-label="Custom filter operator"
        value={op}
        onChange={(e) => setOp(e.target.value as RuleOp)}
        className="h-7 py-0 px-1.5 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs font-semibold text-slate-800 focus:outline-none focus:border-navy-600"
      >
        <option value="gte">&ge;</option>
        <option value="gt">&gt;</option>
        <option value="lte">&le;</option>
        <option value="lt">&lt;</option>
      </select>

      <input
        type="number"
        step={activeDef?.step || 'any'}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            handleAdd();
          }
        }}
        placeholder={
          activeDef?.placeholder ||
          (activeDef?.unit === 'pct' ? 'e.g. 18' : activeDef?.unit === 'millions' ? 'e.g. 20' : 'Value')
        }
        aria-label="Custom filter value"
        className="h-7 py-0 w-24 px-2 bg-white border border-slate-300 rounded-sm text-[16px] md:text-xs text-slate-900 placeholder-slate-400 tabular-nums focus:outline-none focus:border-navy-600"
      />

      <button
        type="button"
        onClick={handleAdd}
        disabled={value.trim() === '' || isNaN(Number(value.trim()))}
        className="h-7 px-2.5 rounded-sm border border-navy-700 bg-navy-700 text-white text-xs font-semibold hover:bg-navy-800 disabled:opacity-40 transition-colors"
      >
        + Add
      </button>
    </div>
  );
};

export default CustomFilterBuilder;
