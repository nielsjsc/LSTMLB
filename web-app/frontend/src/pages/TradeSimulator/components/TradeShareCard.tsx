import { forwardRef } from 'react';
import { Player, Prospect, TradeAnalysis, MultiTeamTradeAnalysis } from '../../../services/api';
import { teamDivisions } from '../../../config/teams';
import { getTeamColors } from '../../../utils/teamColors';
import { formatCurrency } from '../../../utils/tradeValue';

export interface ShareCardAssetEntry {
  asset: Player | Prospect;
  isProspect: boolean;
}

export interface ShareCardCashItem {
  fromTeam: string;
  amountM: number;
}

export interface ShareCardColumnData {
  teamCode: string;
  assets: ShareCardAssetEntry[];
  cashItems: ShareCardCashItem[];
  totalReceived: number;
  netSurplus: number;
  consolidationPenalty: number;
}

export interface TradeShareCardProps {
  isThreeTeam: boolean;
  columns: ShareCardColumnData[];
  analysis: TradeAnalysis | null;
  multiAnalysis: MultiTeamTradeAnalysis | null;
}

function formatSignedCurrency(val: number): string {
  const abs = Math.abs(val);
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${Math.round(abs / 1_000)}K`;
  }
  return '$0';
}

function getTeamShortName(code: string): string {
  const lower = code.toLowerCase();
  const full = teamDivisions[lower]?.name;
  if (!full) return code.toUpperCase();
  // Keep multi-word nicknames intact (Red Sox, White Sox, Blue Jays)
  const parts = full.split(' ');
  if (parts.length >= 3 && (parts[parts.length - 1] === 'Sox' || parts[parts.length - 1] === 'Jays')) {
    return parts.slice(-2).join(' ');
  }
  return parts[parts.length - 1] || code.toUpperCase();
}

function getAssetSubline(entry: ShareCardAssetEntry): string {
  if (entry.isProspect) {
    const pr = entry.asset as Prospect;
    const pos = pr.position || 'Prospect';
    const fv = pr.fv ? `FV ${pr.fv}` : null;
    const rank = pr.top_100 ? `#${pr.top_100} OVR` : null;
    return [pos, 'Prospect', fv, rank].filter(Boolean).join(' · ');
  }
  const pl = entry.asset as Player;
  const pos = pl.position || 'MLB';
  const ctrl =
    typeof pl.years_control === 'number' && pl.years_control > 0
      ? `${pl.years_control} ${pl.years_control === 1 ? 'yr' : 'yrs'} ctrl`
      : null;
  return [pos, ctrl].filter(Boolean).join(' · ');
}

function getMonthYearStamp(): string {
  const now = new Date();
  return now.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

const TradeShareCard = forwardRef<HTMLDivElement, TradeShareCardProps>(
  ({ isThreeTeam, columns, analysis, multiAnalysis }, ref) => {
    const hasConsolidation = columns.some((c) => Math.abs(c.consolidationPenalty) >= 50_000);

    // Compute verdict headline & fairness
    let verdictHeadline = 'Trade Summary';
    let fairnessLabel = 'EVEN';
    let fairnessColor = '#047857';
    let fairnessBg = '#ECFDF5';
    let fairnessBorder = '#A7F3D0';
    let barLeftPct = 50;

    if (!isThreeTeam && analysis && columns.length === 2) {
      const aVal = columns[0].totalReceived;
      const bVal = columns[1].totalReceived;
      const diff = aVal - bVal;
      const absDiff = Math.abs(diff);

      if (absDiff <= 2_000_000) {
        verdictHeadline =
          absDiff < 100_000 ? 'Even Trade' : `Even Trade (±${formatCurrency(absDiff)})`;
      } else {
        const winner = diff > 0 ? columns[0] : columns[1];
        verdictHeadline = `${getTeamShortName(winner.teamCode)} +${formatCurrency(absDiff)} Surplus Advantage`;
      }

      const hi = Math.max(aVal, bVal);
      const lo = Math.min(aVal, bVal);
      const valRatio =
        lo > 0 ? hi / lo : hi > 5_000_000 ? 3.0 : hi > 2_000_000 ? 1.8 : 1.0;

      if (absDiff <= 2_000_000) {
        fairnessLabel = 'EVEN';
        fairnessColor = '#047857';
        fairnessBg = '#ECFDF5';
        fairnessBorder = '#A7F3D0';
      } else if (absDiff > 20_000_000 || valRatio >= 2.5) {
        fairnessLabel = 'LOPSIDED';
        fairnessColor = '#B91C1C';
        fairnessBg = '#FEF2F2';
        fairnessBorder = '#FECACA';
      } else if (absDiff <= 8_000_000 && valRatio < 1.5) {
        fairnessLabel = 'SLIGHT EDGE';
        fairnessColor = '#B45309';
        fairnessBg = '#FFFBEB';
        fairnessBorder = '#FDE68A';
      } else {
        fairnessLabel = 'CLEAR ADVANTAGE';
        fairnessColor = '#C2410C';
        fairnessBg = '#FFF7ED';
        fairnessBorder = '#FED7AA';
      }

      const span = Math.max(Math.abs(aVal) + Math.abs(bVal), 1);
      const ratio = 0.5 + (diff / span) * 0.42;
      barLeftPct = Math.max(12, Math.min(88, Math.round(ratio * 100)));
    } else if (isThreeTeam && multiAnalysis && columns.length === 3) {
      const sorted = [...columns].sort((a, b) => b.netSurplus - a.netSurplus);
      const top = sorted[0];
      const maxSpread = Math.max(...columns.map((c) => Math.abs(c.netSurplus)));

      if (maxSpread <= 2_000_000) {
        verdictHeadline = 'Even 3-Team Trade';
      } else {
        verdictHeadline = `${getTeamShortName(top.teamCode)} ${formatSignedCurrency(top.netSurplus)} Net Surplus Leader`;
      }

      if (maxSpread <= 2_000_000) {
        fairnessLabel = 'EVEN';
        fairnessColor = '#047857';
        fairnessBg = '#ECFDF5';
        fairnessBorder = '#A7F3D0';
      } else if (maxSpread > 20_000_000) {
        fairnessLabel = 'LOPSIDED';
        fairnessColor = '#B91C1C';
        fairnessBg = '#FEF2F2';
        fairnessBorder = '#FECACA';
      } else if (maxSpread <= 8_000_000) {
        fairnessLabel = 'SLIGHT EDGE';
        fairnessColor = '#B45309';
        fairnessBg = '#FFFBEB';
        fairnessBorder = '#FDE68A';
      } else {
        fairnessLabel = 'CLEAR ADVANTAGE';
        fairnessColor = '#C2410C';
        fairnessBg = '#FFF7ED';
        fairnessBorder = '#FED7AA';
      }
    }

    const leftColor = columns[0] ? getTeamColors(columns[0].teamCode).primary : '#0E1F3D';
    const rightColor = columns[1] ? getTeamColors(columns[1].teamCode).primary : '#64748B';

    return (
      <div
        ref={ref}
        data-testid="trade-share-card"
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
                TRADE SIMULATOR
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
              <span style={{ color: '#94A3B8' }}>&middot;</span>
              <span style={{ color: '#64748B' }} className="font-medium">
                {getMonthYearStamp()}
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
              {hasConsolidation && (
                <p style={{ color: '#64748B' }} className="text-[13px] mt-1 font-medium">
                  Incl. package consolidation adjustment
                </p>
              )}
            </div>

            <div className="flex flex-col items-end gap-2.5 shrink-0">
              <span
                style={{
                  color: fairnessColor,
                  backgroundColor: fairnessBg,
                  border: `1px solid ${fairnessBorder}`,
                  letterSpacing: '0.06em',
                }}
                className="px-3 py-1 rounded text-[12px] font-bold uppercase whitespace-nowrap shrink-0 leading-none"
              >
                {fairnessLabel}
              </span>

              {!isThreeTeam && columns.length === 2 && (
                <div className="w-[220px]">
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
                    <div
                      style={{
                        width: `${100 - barLeftPct}%`,
                        backgroundColor: rightColor,
                      }}
                    />
                  </div>
                  <div
                    className="flex justify-between text-[11px] font-semibold mt-1"
                    style={{ fontFamily: "'IBM Plex Mono', monospace", color: '#64748B' }}
                  >
                    <span>{columns[0].teamCode.toUpperCase()}</span>
                    <span>{columns[1].teamCode.toUpperCase()}</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 3. Team Columns */}
          <div
            className={`grid gap-6 ${isThreeTeam ? 'grid-cols-3' : 'grid-cols-2'}`}
          >
            {columns.map((col) => {
              const code = col.teamCode.toUpperCase();
              const colors = getTeamColors(code);
              const teamName = teamDivisions[col.teamCode.toLowerCase()]?.name || code;
              const netColor =
                col.netSurplus > 50_000
                  ? '#047857'
                  : col.netSurplus < -50_000
                  ? '#B91C1C'
                  : '#475569';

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
                            {isThreeTeam ? getTeamShortName(code) : teamName}
                          </div>
                          <div
                            style={{ color: '#64748B', letterSpacing: '0.06em' }}
                            className="text-[11px] font-semibold uppercase mt-0.5"
                          >
                            Receives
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
                          {formatSignedCurrency(col.netSurplus)}
                        </div>
                        <div
                          style={{ color: '#64748B', letterSpacing: '0.05em' }}
                          className="text-[10px] font-semibold uppercase mt-1"
                        >
                          Net Surplus
                        </div>
                      </div>
                    </div>

                    {/* Asset Rows */}
                    <div className="divide-y" style={{ borderColor: '#E2E8F0' }}>
                      {col.assets.length === 0 && col.cashItems.length === 0 ? (
                        <div
                          className="px-5 py-6 text-[13px] italic"
                          style={{ color: '#94A3B8' }}
                        >
                          No assets received
                        </div>
                      ) : (
                        <>
                          {col.assets.map((entry) => {
                            const tv = entry.asset.trade_value ?? 0;
                            const tvColor =
                              tv > 0 ? '#0F172A' : tv < 0 ? '#B91C1C' : '#64748B';
                            return (
                              <div
                                key={`${entry.isProspect ? 'p' : 'm'}-${entry.asset.mlbam_id || entry.asset.name}`}
                                className="px-5 py-3 flex items-center justify-between gap-3"
                                style={{ backgroundColor: '#FFFFFF' }}
                              >
                                <div className="min-w-0">
                                  <div
                                    style={{ color: '#0F172A' }}
                                    className="text-[15px] font-semibold leading-snug truncate"
                                  >
                                    {entry.asset.name}
                                  </div>
                                  <div
                                    style={{ color: '#64748B' }}
                                    className="text-[12px] leading-snug mt-0.5 truncate"
                                  >
                                    {getAssetSubline(entry)}
                                  </div>
                                </div>
                                <span
                                  style={{
                                    color: tvColor,
                                    fontFamily: "'IBM Plex Mono', monospace",
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                  className="text-[15px] font-bold whitespace-nowrap shrink-0"
                                >
                                  {formatSignedCurrency(tv)}
                                </span>
                              </div>
                            );
                          })}

                          {col.cashItems.map((cash) => (
                            <div
                              key={`cash-${cash.fromTeam}`}
                              className="px-5 py-2.5 flex items-center justify-between gap-3"
                              style={{ backgroundColor: '#ECFDF5' }}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  style={{
                                    backgroundColor: '#047857',
                                    color: '#FFFFFF',
                                    fontFamily: "'IBM Plex Mono', monospace",
                                  }}
                                  className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase shrink-0"
                                >
                                  CASH
                                </span>
                                <span
                                  style={{ color: '#065F46' }}
                                  className="text-[13px] font-semibold truncate"
                                >
                                  Cash from {cash.fromTeam.toUpperCase()}
                                </span>
                              </div>
                              <span
                                style={{
                                  color: '#047857',
                                  fontFamily: "'IBM Plex Mono', monospace",
                                  fontVariantNumeric: 'tabular-nums',
                                }}
                                className="text-[14px] font-bold whitespace-nowrap shrink-0"
                              >
                                +${cash.amountM.toFixed(1)}M
                              </span>
                            </div>
                          ))}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Explicit Package Consolidation Row + Column Footer Totals */}
                  <div>
                    {Math.abs(col.consolidationPenalty) >= 100_000 && (
                      <div
                        className="px-5 py-2 flex items-center justify-between gap-2 text-[12px]"
                        style={{
                          backgroundColor: '#F8FAFC',
                          borderTop: '1px solid #E2E8F0',
                        }}
                      >
                        <span style={{ color: '#64748B' }} className="font-medium">
                          Package Consolidation
                        </span>
                        <span
                          style={{
                            color: '#92400E',
                            fontFamily: "'IBM Plex Mono', monospace",
                            fontVariantNumeric: 'tabular-nums',
                          }}
                          className="font-semibold whitespace-nowrap"
                        >
                          {formatSignedCurrency(col.consolidationPenalty)}
                        </span>
                      </div>
                    )}
                    <div
                      className="px-5 py-3 flex items-center justify-between gap-2 text-[12px]"
                      style={{
                        backgroundColor: '#F1F5F9',
                        borderTop: '1px solid #E2E8F0',
                      }}
                    >
                      <span style={{ color: '#475569' }} className="font-semibold">
                        Total Value Received
                      </span>
                      <div
                        className="flex items-center gap-3 whitespace-nowrap"
                        style={{
                          fontFamily: "'IBM Plex Mono', monospace",
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        <span style={{ color: '#0E1F3D' }} className="font-bold text-[13px]">
                          {formatCurrency(col.totalReceived)}
                        </span>
                        <span style={{ color: '#94A3B8' }}>&middot;</span>
                        <span style={{ color: netColor }} className="font-bold text-[13px]">
                          Net {formatSignedCurrency(col.netSurplus)}
                        </span>
                      </div>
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
            baseballvalues.com/tradesimulator
          </span>
          <span style={{ color: '#64748B' }} className="font-medium">
            Surplus Value = Projected On-Field Value &minus; Remaining Salary
          </span>
        </div>
      </div>
    );
  }
);

TradeShareCard.displayName = 'TradeShareCard';

export default TradeShareCard;
