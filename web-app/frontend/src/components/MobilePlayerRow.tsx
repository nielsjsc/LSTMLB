import React from 'react';
import { Link } from 'react-router-dom';
import TeamLogo from './TeamLogo';

export interface MobilePlayerRowData {
  href: string;
  rank: number;
  name: string;
  team: string;
  position: string;
  age?: number | null;
  yearsControl?: number | null;
  status?: string | null;
  tradeValue: number | null | undefined;
  tradeValueP10?: number | null;
  tradeValueP90?: number | null;
  varianceSpread?: number | null;
  controlWar?: number | null;
  controlSalaryCost?: number | null;
  isProspect?: boolean;
  fv?: string | number | null;
  top100?: number | null;
  eta?: number | null;
}

const fmtMillions = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const m = v / 1_000_000;
  const abs = Math.abs(m).toFixed(1);
  if (m < -0.04) return `-$${abs}M`;
  if (signed && m > 0.04) return `+$${abs}M`;
  return `$${abs}M`;
};

const fmtWholeMillions = (v: number | null | undefined, signed = false) => {
  if (v == null || isNaN(v)) return '—';
  const m = Math.round(v / 1_000_000);
  if (m < 0) return `-$${Math.abs(m)}M`;
  if (signed && m > 0) return `+$${m}M`;
  return `$${m}M`;
};

interface MobilePlayerRowProps {
  player: MobilePlayerRowData;
  variant?: 'default' | 'underwater' | 'high_variance';
}

const MobilePlayerRow: React.FC<MobilePlayerRowProps> = ({ player, variant = 'default' }) => {
  const isNeg = (player.tradeValue ?? 0) < -40_000;
  const isPos = (player.tradeValue ?? 0) > 40_000;
  const isPros = Boolean(player.isProspect);

  const metaParts: string[] = [];
  if (player.team) metaParts.push(player.team);
  if (player.position) metaParts.push(player.position);
  if (player.age != null) metaParts.push(`Age ${Math.floor(player.age)}`);
  if (isPros) {
    if (player.fv) metaParts.push(`FV ${player.fv}`);
    if (player.eta) metaParts.push(`ETA ${player.eta}`);
  } else {
    if (player.yearsControl != null) metaParts.push(`${player.yearsControl}y ctrl`);
    if (player.status) metaParts.push(player.status);
  }

  const computedSpread =
    player.varianceSpread ??
    (player.tradeValueP90 != null && player.tradeValueP10 != null
      ? player.tradeValueP90 - player.tradeValueP10
      : null);

  let rightLine1: string;
  let rightLine2: string;
  let rightLine1Color = isNeg ? 'text-loss' : isPos ? 'text-gain' : 'text-slate-900';

  if (variant === 'high_variance') {
    rightLine1Color = 'text-slate-900';
    if (player.tradeValueP10 != null && player.tradeValueP90 != null) {
      rightLine1 = `${fmtWholeMillions(player.tradeValueP10)} to ${fmtWholeMillions(player.tradeValueP90)}`;
    } else if (computedSpread != null) {
      rightLine1 = `${fmtWholeMillions(computedSpread)} spread`;
    } else {
      rightLine1 = '—';
    }
    rightLine2 = `Surp ${fmtMillions(player.tradeValue, true)}`;
  } else {
    rightLine1 = fmtMillions(player.tradeValue, true);
    if (isPros) {
      const subParts: string[] = [];
      if (player.fv) subParts.push(`FV ${player.fv}`);
      if (player.top100) subParts.push(`#${player.top100}`);
      rightLine2 = subParts.join(' · ') || 'MiLB';
    } else {
      const subParts: string[] = [];
      if (player.controlWar != null) subParts.push(`${player.controlWar.toFixed(1)} WAR`);
      if (player.controlSalaryCost != null) subParts.push(fmtWholeMillions(player.controlSalaryCost));
      rightLine2 = subParts.join(' · ') || '—';
    }
  }

  return (
    <Link
      to={player.href}
      className="flex items-center gap-2.5 py-2.5 px-3 sm:px-4 min-h-[54px] hover:bg-slate-50 active:bg-slate-100/80 transition-colors"
    >
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-xs font-mono text-slate-400 tabular-nums w-6 text-right">
          {player.rank}
        </span>
        <TeamLogo team={player.team} size={22} className="shrink-0" />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[15px] font-semibold text-slate-900 truncate leading-snug">
            {player.name}
          </span>
          {isPros && (
            <span className="px-1.5 py-px text-[10px] font-mono font-semibold uppercase tracking-wider rounded-sm bg-slate-100 text-slate-600 border border-slate-200 shrink-0 leading-tight">
              MiLB
            </span>
          )}
        </div>
        <div className="text-xs text-slate-500 truncate leading-snug mt-0.5">
          {metaParts.join(' · ')}
        </div>
      </div>

      <div className="shrink-0 pl-2 text-right whitespace-nowrap tabular-nums">
        <div className={`text-[15px] font-bold leading-snug ${rightLine1Color}`}>
          {rightLine1}
        </div>
        <div className="text-xs text-slate-500 leading-snug mt-0.5">
          {rightLine2}
        </div>
      </div>
    </Link>
  );
};

export default MobilePlayerRow;
