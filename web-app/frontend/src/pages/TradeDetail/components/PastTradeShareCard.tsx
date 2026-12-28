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
  if (remWar > 0.05 && p.still_on_team) {
    parts.push(`+${remWar.toFixed(1)} proj.`);
  } else if (isProjectedTrade) {
    parts.push('proj.');
  }
  if (!isProjectedTrade && p.seasons_with_team > 0) {
    parts.push(`${p.seasons_with_team} ${p.seasons_with_team === 1 ? 'yr' : 'yrs'}`);
  }
  if (p.still_on_team && !isProjectedTrade) {
    parts.push('Active');
  }
  return parts.join(' · ');
}

const MAX_ROWS_PER_SIDE = 6;

const PastTradeShareCard = forwardRef<HTMLDivElement, PastTradeShareCardProps>(
  ({ trade, sortedSides, cashReceiver }, ref) => {
    const isProjected = trade.evaluation_type === 'projected';
    const isOneSided = sortedSides.length < 2;

    const getSideSurplus = (s: TradeSideDetail) =>
      isProjected ? (s.projected_total_surplus ?? s.total_surplus) : s.total_surplus;
    const getSideWar = (s: TradeSideDetail) =>
      isProjected ? (s.projected_total_war ?? s.total_war) : s.total_war;

    // Determine Active vs Final badge
    const hasActivePlayers =
      isProjected ||
      sortedSides.some((s) => (s.players_received || []).some((p) => p.still_on_team));

    // Realized vs Remaining summary across the trade (for active historical trades)
    let totalRealizedSum = 0;
    let totalForwardSum = 0;
    let hasBothRealizedAndForward = false;
    if (!isProjected) {
      let anyRealized = false;
      let anyForward = false;
      for (const s of sortedSides) {
        for (const p of s.players_received || []) {
          const r = p.realized_surplus ?? 0;
          const f = p.forward_trade_value ?? 0;
          if (Math.abs(r) > 50_000) anyRealized = true;
          if (Math.abs(f) > 50_000) anyForward = true;
          totalRealizedSum += r;
          totalForwardSum += f;
        }
      }
      hasBothRealizedAndForward = anyRealized && anyForward;
    }

    // Verdict headline & 2-team comparison bar
    const s0 = sortedSides[0];
    const s1 = sortedSides[1];
    const topSurplus = s0 ? getSideSurplus(s0) : 0;
    const secondSurplus = s1 ? getSideSurplus(s1) : 0;
    const surplusGap = isOneSided ? Math.abs(topSurplus) : Math.abs(topSurplus - secondSurplus);
    const isClose = !isOneSided && surplusGap < 2_000_000;

    let verdictHeadline = 'Even Trade';
    if (isOneSided && s0) {
      verdictHeadline = `${getTeamShortName(s0.team_name, s0.team)} ${fmtSignedDollars(topSurplus)} Recorded Surplus`;
    } else if (!isClose && s0) {
      const winnerShort = getTeamShortName(trade.winner_name || s0.team_name, trade.winner || s0.team);
      verdictHeadline = `${winnerShort} +${fmtAbsDollars(surplusGap)} Net Value Advantage`;
    } else if (!isOneSided) {
      verdictHeadline = `Even Trade (±${fmtAbsDollars(surplusGap)})`;
    }

    // Compute leader vs runner-up Realized / Remaining split for 2-team active deals
    let realizedRemainingLine: string | null = null;
    if (hasBothRealizedAndForward && !isOneSided && s0 && s1) {
      const sideSplit = (side: TradeSideDetail) => {
        let real = 0;
        let fwd = 0;
        for (const p of side.players_received || []) {
          real += p.realized_surplus ?? 0;
          fwd += p.forward_trade_value ?? 0;
        }
        return { real, fwd };
      };
      const sp0 = sideSplit(s0);
      const sp1 = sideSplit(s1);
      realizedRemainingLine = `${s0.team}: ${fmtSignedDollars(sp0.real)} realized, ${fmtSignedDollars(sp0.fwd)} remaining  ·  ${s1.team}: ${fmtSignedDollars(sp1.real)} realized, ${fmtSignedDollars(sp1.fwd)} remaining`;
    } else if (hasBothRealizedAndForward) {
      realizedRemainingLine = `Combined trade value: ${fmtSignedDollars(totalRealizedSum)} realized · ${fmtSignedDollars(totalForwardSum)} projected remaining`;
    }

    // 2-team visual balance bar
    let barLeftPct = 50;
    if (sortedSides.length === 2 && s0 && s1) {
      const diff = topSurplus - secondSurplus;
      const span = Math.max(Math.abs(topSurplus) + Math.abs(secondSurplus), 1);
      const ratio = 0.5 + (diff / span) * 0.42;
      barLeftPct = Math.max(14, Math.min(86, Math.round(ratio * 100)));
    }

    const leftColor = s0 ? getTeamColors(s0.team).primary : '#0E1F3D';
    const rightColor = s1 ? getTeamColors(s1.team).primary : '#64748B';

    const gridColsClass =
      sortedSides.length === 3
        ? 'grid-cols-3'
        : sortedSides.length === 1
        ? 'grid-cols-1 max-w-[680px]'
        : 'grid-cols-2';

    return (
      <div
        ref={ref}
        data-testid="past-trade-share-card"
        style={{
          width: '1200px',
          minHeight: '630px',
          backgroundColor: '#FFFFFF',
          color: '#0F172A',
          fontFamily: "'IBM Plex Sans', system-ui, -apple-system, sans-serif",
          boxSizing: 'border-box',
        }}
        className="p-10 flex flex-col justify-between"
      >
        <div>
          {/* 1. Top Editorial Header Bar */}
          <div
            className="flex items-center justify-between pb-4"
            style={{ borderBottom: '2px solid #0E1F3D' }}
          >
            <div className="flex items-center gap-3">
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
              <span style={{ color: '#CBD5E1' }} className="text-lg font-light">
                |
              </span>
              <span
                style={{
                  color: '#D62839',
                  letterSpacing: '0.10em',
                }}
                className="text-[12px] font-bold uppercase"
              >
                PAST TRADE ANALYSIS
              </span>
              <span style={{ color: '#94A3B8' }}>&middot;</span>
              <span
                style={{
                  fontFamily: "'IBM Plex Mono', monospace",
                  color: '#475569',
                }}
                className="text-[13px] font-medium"
              >
                {fmtShortDate(trade.date)}
              </span>
            </div>

            <div className="flex items-center gap-2.5 text-[13px]">
              <span
                style={{
                  fontFamily: "'IBM Plex Mono', monospace",
                  color: '#0E1F3D',
                }}
                className="font-semibold"
              >
                @bbvalues
              </span>
              <span
                style={{
                  color: hasActivePlayers ? '#1D4ED8' : '#475569',
                  backgroundColor: hasActivePlayers ? '#EFF6FF' : '#F1F5F9',
                  border: `1px solid ${hasActivePlayers ? '#BFDBFE' : '#CBD5E1'}`,
                  letterSpacing: '0.07em',
                }}
                className="px-2 py-0.5 rounded text-[10px] font-bold uppercase"
              >
                {hasActivePlayers ? 'ACTIVE' : 'FINAL'}
              </span>
            </div>
          </div>

          {/* 2. Verdict Strip */}
          <div className="pt-5 pb-6 flex items-center justify-between gap-6">
            <div className="min-w-0">
              <h2
                style={{
                  fontFamily: "'Source Serif 4', Georgia, serif",
                  color: '#0E1F3D',
                  letterSpacing: '-0.015em',
                }}
                className="text-[32px] font-bold leading-tight"
              >
                {verdictHeadline}
              </h2>
              {realizedRemainingLine ? (
                <p
                  style={{
                    color: '#64748B',
                    fontFamily: "'IBM Plex Mono', monospace",
                    fontVariantNumeric: 'tabular-nums',
                  }}
                  className="text-[12px] mt-1.5 font-medium"
                >
                  {realizedRemainingLine}
                </p>
              ) : (
                <p style={{ color: '#64748B' }} className="text-[13px] mt-1 font-medium">
                  Combined Trade WAR:{' '}
                  <span
                    style={{
                      color: '#0E1F3D',
                      fontFamily: "'IBM Plex Mono', monospace",
                      fontVariantNumeric: 'tabular-nums',
                    }}
                    className="font-semibold"
                  >
                    {(isProjected ? (trade.projected_total_war ?? trade.total_trade_war) : trade.total_trade_war).toFixed(1)} WAR
                  </span>
                  {trade.ws_championship_years && trade.ws_championship_years.length > 0
                    ? `  ·  ★ WS Champ (${trade.ws_championship_years.join(', ')})`
                    : ''}
                </p>
              )}
            </div>

            {sortedSides.length === 2 && s0 && s1 && (
              <div className="w-[220px] shrink-0">
                <div
                  className="h-2.5 w-full rounded-full overflow-hidden flex"
                  style={{ backgroundColor: '#E2E8F0' }}
                >
                  <div
                    style={{
                      width: `${barLeftPct}%`,
                      backgroundColor: leftColor,
                      borderRight: '2px solid #FFFFFF',
                      boxSizing: 'border-box',
                    }}
                  />
                  <div style={{ width: `${100 - barLeftPct}%`, backgroundColor: rightColor }} />
                </div>
                <div
                  className="flex justify-between text-[11px] font-semibold mt-1"
                  style={{ fontFamily: "'IBM Plex Mono', monospace", color: '#64748B' }}
                >
                  <span>
                    {s0.team} {fmtSignedDollars(topSurplus)}
                  </span>
                  <span>
                    {s1.team} {fmtSignedDollars(secondSurplus)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* 3. Team Columns */}
          <div className={`grid gap-6 ${gridColsClass}`}>
            {sortedSides.map((side) => {
              const code = side.team.toUpperCase();
              const colors = getTeamColors(code);
              const sideSurplus = getSideSurplus(side);
              const sideWar = getSideWar(side);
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
                    backgroundColor: '#F8FAFC',
                    borderTop: `4px solid ${colors.primary}`,
                  }}
                  className="flex flex-col justify-between rounded-sm overflow-hidden"
                >
                  <div>
                    {/* Column Header */}
                    <div
                      className="px-5 py-4 flex items-center justify-between gap-3"
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderBottom: '1px solid #E2E8F0',
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          style={{
                            width: '34px',
                            height: '34px',
                            backgroundColor: colors.primary,
                            color: '#FFFFFF',
                            fontFamily: "'IBM Plex Mono', monospace",
                          }}
                          className="inline-flex items-center justify-center rounded-sm text-[12px] font-bold shrink-0"
                        >
                          {code.slice(0, 3)}
                        </span>
                        <div className="min-w-0">
                          <div
                            style={{ color: '#0E1F3D' }}
                            className="text-[16px] font-bold leading-tight truncate"
                          >
                            {sortedSides.length === 3
                              ? getTeamShortName(side.team_name, code)
                              : side.team_name}
                          </div>
                          <div
                            style={{ color: '#64748B', letterSpacing: '0.06em' }}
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
                          className="text-[18px] font-bold leading-none whitespace-nowrap"
                        >
                          {fmtSignedDollars(sideSurplus)}
                        </div>
                        <div
                          style={{ color: '#64748B', letterSpacing: '0.05em' }}
                          className="text-[10px] font-semibold uppercase mt-1"
                        >
                          Net Surplus
                        </div>
                      </div>
                    </div>

                    {/* Player & Cash Rows */}
                    <div className="divide-y" style={{ borderColor: '#E2E8F0' }}>
                      {visiblePlayers.map((p, idx) => {
                        const val = getPlayerDisplaySurplus(p, isProjected);
                        const valColor =
                          val > 50_000 ? '#0F172A' : val < -50_000 ? '#B91C1C' : '#64748B';
                        return (
                          <div
                            key={`${p.mlb_id ?? idx}-${p.name}`}
                            className="px-5 py-2.5 flex items-center justify-between gap-3"
                            style={{ backgroundColor: '#FFFFFF' }}
                          >
                            <div className="min-w-0">
                              <div
                                style={{ color: '#0F172A' }}
                                className="text-[14.5px] font-semibold leading-snug truncate"
                              >
                                {p.name}
                              </div>
                              <div
                                style={{ color: '#64748B' }}
                                className="text-[12px] leading-snug mt-0.5 truncate"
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
                              className="text-[14.5px] font-bold whitespace-nowrap shrink-0"
                            >
                              {fmtSignedDollars(val)}
                            </span>
                          </div>
                        );
                      })}

                      {showRollup && hiddenPlayers.length > 0 && (
                        <div
                          className="px-5 py-2 flex items-center justify-between gap-3 text-[12px]"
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
                            className="px-5 py-2.5 flex items-center justify-between gap-3"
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
                                className="text-[12.5px] font-semibold truncate"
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
                              className="text-[13.5px] font-bold whitespace-nowrap shrink-0"
                            >
                              {isRec ? `+${fmtAbsDollars(tr.amount)}` : `-${fmtAbsDollars(tr.amount)}`}
                            </span>
                          </div>
                        );
                      })}

                      {receivedUndisclosedCash && (
                        <div
                          className="px-5 py-2 flex items-center justify-between gap-3 text-[12px]"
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

                  {/* Column Footer Totals */}
                  <div
                    className="px-5 py-3 flex items-center justify-between gap-2 text-[12px]"
                    style={{
                      backgroundColor: '#F1F5F9',
                      borderTop: '1px solid #E2E8F0',
                    }}
                  >
                    <span style={{ color: '#475569' }} className="font-semibold">
                      Total Value
                    </span>
                    <div
                      className="flex items-center gap-3 whitespace-nowrap"
                      style={{
                        fontFamily: "'IBM Plex Mono', monospace",
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      <span style={{ color: netColor }} className="font-bold text-[13px]">
                        {fmtSignedDollars(sideSurplus)}
                      </span>
                      <span style={{ color: '#94A3B8' }}>&middot;</span>
                      <span style={{ color: '#0E1F3D' }} className="font-bold text-[13px]">
                        {Number(sideWar || 0).toFixed(1)} WAR
                        {remProjWar > 0.05 ? ` (+${remProjWar.toFixed(1)})` : ''}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 4. Bottom Watermark Footer */}
        <div
          className="pt-4 mt-8 flex items-center justify-between text-[12px]"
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
          <span style={{ color: '#64748B' }} className="font-medium">
            Total Value = Post-Trade Realized + Projected Remaining Surplus
          </span>
        </div>
      </div>
    );
  }
);

PastTradeShareCard.displayName = 'PastTradeShareCard';

export default PastTradeShareCard;
