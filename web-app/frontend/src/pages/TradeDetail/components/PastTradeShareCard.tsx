import { forwardRef } from 'react';
import {
  PastTradeDetail,
  TradeSideDetail,
  TradePlayerDetail,
} from '../../../services/api';
import { getTeamColors } from '../../../utils/teamColors';

export interface PastTradeShareCardProps {
  trade: PastTradeDetail;
  sortedSides: TradeSideDetail[];
  cashReceiver: string | null;
}

function fmtShortDate(d: string): string {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function fmtSignedDollars(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '$0';
  const abs = Math.abs(n);
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}K`;
  return '$0';
}

function fmtAbsDollars(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '$0';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${Math.round(abs / 1_000)}K`;
  return '$0';
}

function getTeamShortName(teamName: string, code: string): string {
  if (!teamName) return code.toUpperCase();
  const parts = teamName.split(' ');
  if (parts.length >= 3 && (parts[parts.length - 1] === 'Sox' || parts[parts.length - 1] === 'Jays')) {
    return parts.slice(-2).join(' ');
  }
  return parts[parts.length - 1] || code.toUpperCase();
}

function getPlayerRemProjWar(p: TradePlayerDetail): number {
  const actualYears = p.yearly_war || [];
  const lastActual = actualYears.length > 0 ? Math.max(...actualYears.map((y) => y.year)) : null;
  let sum = 0;
  for (const yw of p.projected_yearly_war || []) {
    if (lastActual != null && yw.year <= lastActual) continue;
    if (p.control_through != null && yw.year > p.control_through) continue;
    sum += Number(yw.war || 0);
  }
  return sum;
}

function isPlayerGenuinelyActive(p: TradePlayerDetail): boolean {
  const hasFwdValue = Math.abs(p.forward_trade_value ?? 0) >= 50_000;
  const hasRemProjWar = getPlayerRemProjWar(p) > 0.05;
  const hasFutureControl = (p.control_through ?? 0) >= 2027 && Boolean(p.still_on_team);
  return hasFwdValue || hasRemProjWar || hasFutureControl;
}

function getSideRemProjWar(side: TradeSideDetail): number {
  return (side.players_received || []).reduce((acc, p) => acc + getPlayerRemProjWar(p), 0);
}

function getPlayerDisplaySurplus(p: TradePlayerDetail, isProjectedTrade: boolean): number {
  const isPureProspect = !!p.prospect_fv && p.seasons_with_team === 0 && p.war_with_team === 0;
  if (isPureProspect) return p.prospect_value ?? 0;
  if (isProjectedTrade) return p.projected_surplus ?? p.surplus ?? 0;
  return p.surplus ?? 0;
}

function getPlayerSubline(p: TradePlayerDetail, isProjectedTrade: boolean): string {
  const isPureProspect = !!p.prospect_fv && p.seasons_with_team === 0 && p.war_with_team === 0;
  const fv = p.trade_prospect_fv ?? p.prospect_fv;

  if (isPureProspect) {
    return ['Prospect', fv ? `FV ${fv}` : null, p.prospect_level || null]
      .filter(Boolean)
      .join(' · ');
  }

  const zeroMlb = p.seasons_with_team === 0 && p.war_with_team === 0 && !isProjectedTrade;
  if (zeroMlb) {
    if (p.contract_absorbed) return 'Contract absorbed';
    return fv ? `Did not reach MLB · FV ${fv}` : 'Did not reach MLB';
  }

  const war = isProjectedTrade ? (p.projected_war ?? p.war_with_team) : p.war_with_team;
  const remWar = isProjectedTrade ? 0 : getPlayerRemProjWar(p);
  const parts: string[] = [`${Number(war || 0).toFixed(1)} WAR`];
  if (remWar > 0.05 && isPlayerGenuinelyActive(p)) {
    parts.push(`+${remWar.toFixed(1)} proj.`);
  } else if (isProjectedTrade) {
    parts.push('proj.');
  }
  if (!isProjectedTrade && p.seasons_with_team > 0) {
    parts.push(`${p.seasons_with_team} ${p.seasons_with_team === 1 ? 'yr' : 'yrs'}`);
  }
  return parts.join(' · ');
}

const MAX_ROWS_PER_SIDE = 6;

const PastTradeShareCard = forwardRef<HTMLDivElement, PastTradeShareCardProps>(
  ({ trade, sortedSides, cashReceiver }, ref) => {
    const isProjected = trade.evaluation_type === 'projected';

    const getSideSurplus = (s: TradeSideDetail) =>
      isProjected ? (s.projected_total_surplus ?? s.total_surplus) : s.total_surplus;
    const getSideWar = (s: TradeSideDetail) =>
      isProjected ? (s.projected_total_war ?? s.total_war) : s.total_war;

    // Only treat a trade as active if at least one player genuinely has projected remaining 2027+ value/control
    const hasProjectedRemaining =
      isProjected ||
      sortedSides.some((s) => (s.players_received || []).some((p) => isPlayerGenuinelyActive(p)));

    const maxPlayersAnySide = Math.max(
      ...sortedSides.map((s) => (s.players_received || []).length),
      1
    );
    const isCompactDeal = maxPlayersAnySide <= 3 && sortedSides.length <= 2;

    const gridColsClass =
      sortedSides.length === 3
        ? 'grid-cols-3'
        : sortedSides.length === 1
        ? 'grid-cols-1 max-w-[720px]'
        : 'grid-cols-2';

    return (
      <div
        ref={ref}
        data-testid="past-trade-share-card"
        style={{
          width: '1200px',
          minHeight: '600px',
          backgroundColor: '#FFFFFF',
          color: '#0F172A',
          fontFamily: "'IBM Plex Sans', system-ui, -apple-system, sans-serif",
          boxSizing: 'border-box',
        }}
        className="px-10 py-9 flex flex-col justify-between"
      >
        {/* 1. Minimal Top Bar */}
        <div
          className="flex items-center justify-between pb-3.5"
          style={{ borderBottom: '2px solid #0E1F3D' }}
        >
          <div className="flex items-baseline gap-3.5">
            <span
              style={{
                fontFamily: "'Source Serif 4', Georgia, serif",
                color: '#0E1F3D',
                letterSpacing: '-0.01em',
              }}
              className="text-[22px] font-bold leading-none"
            >
              BASEBALLVALUES.COM
            </span>
            <span
              style={{
                fontFamily: "'IBM Plex Mono', monospace",
                color: '#64748B',
              }}
              className="text-[13px] font-medium"
            >
              {fmtShortDate(trade.date)}
            </span>
          </div>

          <span
            style={{
              fontFamily: "'IBM Plex Mono', monospace",
              color: '#0E1F3D',
            }}
            className="text-[13.5px] font-semibold"
          >
            @bbvalues
          </span>
        </div>

        {/* 2. Side-by-Side Team Cards (Zero Editorial Verdict Headline) */}
        <div className="my-auto py-8">
          <div className={`grid gap-6 ${gridColsClass}`}>
            {sortedSides.map((side) => {
              const code = side.team.toUpperCase();
              const colors = getTeamColors(code);
              const sideSurplus = getSideSurplus(side);
              const sideWar = getSideWar(side);
              const sideSalary = isProjected
                ? (side.projected_total_salary ?? side.total_salary)
                : side.total_salary;
              const remProjWar = isProjected ? 0 : getSideRemProjWar(side);
              const netColor =
                sideSurplus > 500_000
                  ? '#047857'
                  : sideSurplus < -500_000
                  ? '#B91C1C'
                  : '#475569';

              const sortedPlayers = [...(side.players_received || [])].sort((a, b) => {
                const av = getPlayerDisplaySurplus(a, isProjected);
                const bv = getPlayerDisplaySurplus(b, isProjected);
                return bv - av || (b.war_with_team ?? 0) - (a.war_with_team ?? 0);
              });

              const showRollup = sortedPlayers.length > MAX_ROWS_PER_SIDE;
              const visiblePlayers = showRollup
                ? sortedPlayers.slice(0, MAX_ROWS_PER_SIDE - 1)
                : sortedPlayers;
              const hiddenPlayers = showRollup
                ? sortedPlayers.slice(MAX_ROWS_PER_SIDE - 1)
                : [];
              const hiddenSum = hiddenPlayers.reduce(
                (acc, p) => acc + getPlayerDisplaySurplus(p, isProjected),
                0
              );

              const cashTransfers: Array<{
                from_team: string;
                to_team: string;
                amount: number;
                direction: 'received' | 'sent';
              }> = (side as any).cash_transfers || [];
              const receivedUndisclosedCash =
                cashTransfers.length === 0 && cashReceiver === side.team;

              return (
                <div
                  key={code}
                  style={{
                    border: '1px solid #E2E8F0',
                    backgroundColor: '#FFFFFF',
                    borderTop: `4px solid ${colors.primary}`,
                  }}
                  className="flex flex-col rounded-sm overflow-hidden"
                >
                  {/* Column Header: Team on Left; Total $ + Total WAR on Right */}
                  <div
                    className={`${isCompactDeal ? 'px-6 py-4' : 'px-5 py-3.5'} flex items-center justify-between gap-3`}
                    style={{
                      backgroundColor: '#F8FAFC',
                      borderBottom: '1px solid #E2E8F0',
                    }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        style={{
                          width: '36px',
                          height: '36px',
                          backgroundColor: colors.primary,
                          color: '#FFFFFF',
                          fontFamily: "'IBM Plex Mono', monospace",
                        }}
                        className="inline-flex items-center justify-center rounded-sm text-[12.5px] font-bold shrink-0"
                      >
                        {code.slice(0, 3)}
                      </span>
                      <div className="min-w-0">
                        <div
                          style={{ color: '#0E1F3D' }}
                          className="text-[18px] font-bold leading-tight truncate"
                        >
                          {sortedSides.length === 3
                            ? getTeamShortName(side.team_name, code)
                            : side.team_name}
                        </div>
                        <div
                          style={{ color: '#64748B', letterSpacing: '0.07em' }}
                          className="text-[11px] font-semibold uppercase mt-0.5"
                        >
                          Received
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        style={{
                          color: netColor,
                          fontFamily: "'IBM Plex Mono', monospace",
                          fontVariantNumeric: 'tabular-nums',
                        }}
                        className="text-[22px] font-bold leading-none whitespace-nowrap"
                      >
                        {fmtSignedDollars(sideSurplus)}
                      </div>
                      <div
                        style={{
                          color: '#64748B',
                          fontFamily: "'IBM Plex Mono', monospace",
                          fontVariantNumeric: 'tabular-nums',
                        }}
                        className="text-[12.5px] font-medium mt-1 whitespace-nowrap"
                      >
                        {Number(sideWar || 0).toFixed(1)} WAR
                        {remProjWar > 0.05 ? ` (+${remProjWar.toFixed(1)})` : ''}
                        {sideSalary > 0
                          ? ` · ${fmtAbsDollars(sideSalary)} ${isProjected ? 'proj. sal' : 'paid'}`
                          : ''}
                      </div>
                    </div>
                  </div>

                  {/* Player & Cash Rows (No Redundant Footer Row) */}
                  <div className="divide-y flex-1" style={{ borderColor: '#E2E8F0' }}>
                    {visiblePlayers.map((p, idx) => {
                      const val = getPlayerDisplaySurplus(p, isProjected);
                      const valColor =
                        val > 50_000 ? '#0F172A' : val < -50_000 ? '#B91C1C' : '#64748B';
                      return (
                        <div
                          key={`${p.mlb_id ?? idx}-${p.name}`}
                          className={`${isCompactDeal ? 'px-6 py-4' : 'px-5 py-3'} flex items-center justify-between gap-4`}
                          style={{ backgroundColor: '#FFFFFF' }}
                        >
                          <div className="min-w-0">
                            <div
                              style={{ color: '#0F172A' }}
                              className={`${isCompactDeal ? 'text-[19px]' : 'text-[17px]'} font-semibold leading-snug truncate`}
                            >
                              {p.name}
                            </div>
                            <div
                              style={{ color: '#64748B' }}
                              className={`${isCompactDeal ? 'text-[13.5px]' : 'text-[12.5px]'} leading-snug mt-0.5 truncate`}
                            >
                              {getPlayerSubline(p, isProjected)}
                            </div>
                          </div>
                          <span
                            style={{
                              color: valColor,
                              fontFamily: "'IBM Plex Mono', monospace",
                              fontVariantNumeric: 'tabular-nums',
                            }}
                            className={`${isCompactDeal ? 'text-[19px]' : 'text-[17px]'} font-bold whitespace-nowrap shrink-0`}
                          >
                            {fmtSignedDollars(val)}
                          </span>
                        </div>
                      );
                    })}

                    {showRollup && hiddenPlayers.length > 0 && (
                      <div
                        className="px-5 py-2.5 flex items-center justify-between gap-3 text-[13px]"
                        style={{ backgroundColor: '#F8FAFC', color: '#64748B' }}
                      >
                        <span className="font-medium">
                          + {hiddenPlayers.length} additional{' '}
                          {hiddenPlayers.length === 1 ? 'player' : 'players'}
                        </span>
                        <span
                          style={{
                            fontFamily: "'IBM Plex Mono', monospace",
                            fontVariantNumeric: 'tabular-nums',
                            color: '#475569',
                          }}
                          className="font-semibold whitespace-nowrap"
                        >
                          {fmtSignedDollars(hiddenSum)}
                        </span>
                      </div>
                    )}

                    {cashTransfers.map((tr, i) => {
                      const isRec = tr.direction === 'received';
                      return (
                        <div
                          key={`cash-${i}`}
                          className={`${isCompactDeal ? 'px-6 py-3' : 'px-5 py-2.5'} flex items-center justify-between gap-3`}
                          style={{ backgroundColor: isRec ? '#ECFDF5' : '#FEF2F2' }}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              style={{
                                backgroundColor: isRec ? '#047857' : '#B91C1C',
                                color: '#FFFFFF',
                                fontFamily: "'IBM Plex Mono', monospace",
                              }}
                              className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase shrink-0"
                            >
                              CASH
                            </span>
                            <span
                              style={{ color: isRec ? '#065F46' : '#991B1B' }}
                              className="text-[13.5px] font-semibold truncate"
                            >
                              {isRec
                                ? `Cash from ${tr.from_team}`
                                : `Cash sent to ${tr.to_team}`}
                            </span>
                          </div>
                          <span
                            style={{
                              color: isRec ? '#047857' : '#B91C1C',
                              fontFamily: "'IBM Plex Mono', monospace",
                              fontVariantNumeric: 'tabular-nums',
                            }}
                            className="text-[15px] font-bold whitespace-nowrap shrink-0"
                          >
                            {isRec ? `+${fmtAbsDollars(tr.amount)}` : `-${fmtAbsDollars(tr.amount)}`}
                          </span>
                        </div>
                      );
                    })}

                    {receivedUndisclosedCash && (
                      <div
                        className="px-5 py-2.5 flex items-center justify-between gap-3 text-[13px]"
                        style={{ backgroundColor: '#F8FAFC', color: '#475569' }}
                      >
                        <span className="font-medium">+ Undisclosed cash considerations</span>
                        <span style={{ color: '#94A3B8' }} className="font-mono">
                          Excl.
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Clean Minimal Watermark Footer */}
        <div
          className="pt-3.5 flex items-center justify-between text-[12.5px]"
          style={{ borderTop: '1px solid #E2E8F0' }}
        >
          <span
            style={{
              fontFamily: "'IBM Plex Mono', monospace",
              color: '#0E1F3D',
            }}
            className="font-semibold"
          >
            baseballvalues.com/trades/{trade.trade_id}
          </span>
          {hasProjectedRemaining && (
            <span style={{ color: '#64748B' }} className="font-medium">
              Includes projected remaining value
            </span>
          )}
        </div>
      </div>
    );
  }
);

PastTradeShareCard.displayName = 'PastTradeShareCard';

export default PastTradeShareCard;
