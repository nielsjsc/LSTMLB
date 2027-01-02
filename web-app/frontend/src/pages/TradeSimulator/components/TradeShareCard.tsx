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
  ({ isThreeTeam, columns }, ref) => {
    const maxItemsAnySide = Math.max(
      ...columns.map((c) => c.assets.length + c.cashItems.length),
      1
    );
    const isCompactDeal = maxItemsAnySide <= 3 && !isThreeTeam;
    const cardTitle = isThreeTeam
      ? `3-Team Trade: ${columns.map((c) => getTeamShortName(c.teamCode)).join(' · ')}`
      : columns.length === 2
      ? `${getTeamShortName(columns[0].teamCode)} ↔ ${getTeamShortName(columns[1].teamCode)} Trade`
      : 'Proposed MLB Trade';

    return (
      <div
        ref={ref}
        data-testid="trade-share-card"
        style={{
          width: '1200px',
          minHeight: '620px',
          backgroundColor: '#FFFFFF',
          color: '#0F172A',
          fontFamily: "'IBM Plex Sans', system-ui, -apple-system, sans-serif",
          boxSizing: 'border-box',
        }}
        className="px-10 py-8 flex flex-col justify-between"
      >
        {/* 1. Minimal Top Bar */}
        <div
          className="flex items-center justify-between pb-3"
          style={{ borderBottom: '2px solid #0E1F3D' }}
        >
          <div className="flex items-baseline gap-3.5">
            <span
              style={{
                fontFamily: "'Newsreader', Georgia, serif",
                color: '#0E1F3D',
                letterSpacing: '-0.01em',
              }}
              className="text-[20px] font-bold leading-none"
            >
              BASEBALLVALUES.COM
            </span>
            <span
              style={{ color: '#64748B' }}
              className="text-[13px] font-medium"
            >
              Trade Simulator
            </span>
          </div>

          <div className="flex items-center gap-2 text-[13px]">
            <span
              style={{
                fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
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

        {/* 1b. Crisp Editorial Card Title */}
        <div className="pt-5 pb-1 flex items-baseline justify-between gap-4">
          <h1
            style={{
              fontFamily: "'Newsreader', Georgia, serif",
              color: '#0E1F3D',
              letterSpacing: '-0.015em',
            }}
            className="text-[32px] font-bold leading-tight truncate"
          >
            {cardTitle}
          </h1>
          <span
            style={{
              color: '#64748B',
              fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
            }}
            className="text-[12.5px] font-medium whitespace-nowrap shrink-0"
          >
            2027+ Surplus Valuation
          </span>
        </div>

        {/* 2. Side-by-Side Team Cards */}
        <div className="my-auto py-5">
          <div className={`grid gap-6 ${isThreeTeam ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {columns.map((col) => {
              const code = col.teamCode.toUpperCase();
              const colors = getTeamColors(code);
              const teamName = teamDivisions[col.teamCode.toLowerCase()]?.name || code;
              const netColor =
                col.netSurplus > 50_000
                  ? '#047857'
                  : col.netSurplus < -50_000
                  ? '#B91C1C'
                  : '#64748B';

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
                  {/* Self-Contained Column Header: Team on Left; Total Received + Net on Right */}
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
                          fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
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
                          {isThreeTeam ? getTeamShortName(code) : teamName}
                        </div>
                        <div
                          style={{ color: '#64748B', letterSpacing: '0.07em' }}
                          className="text-[11px] font-semibold uppercase mt-0.5"
                        >
                          Receives
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        style={{
                          color: '#0E1F3D',
                          fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
                          fontVariantNumeric: 'tabular-nums',
                        }}
                        className="text-[22px] font-bold leading-none whitespace-nowrap"
                      >
                        {formatCurrency(col.totalReceived)}
                      </div>
                      <div
                        style={{
                          color: netColor,
                          fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
                          fontVariantNumeric: 'tabular-nums',
                        }}
                        className="text-[13px] font-semibold mt-1 whitespace-nowrap"
                      >
                        Net {formatSignedCurrency(col.netSurplus)}
                      </div>
                    </div>
                  </div>

                  {/* Asset, Cash & Package Consolidation Rows (No Redundant Gray Footer) */}
                  <div className="divide-y flex-1" style={{ borderColor: '#E2E8F0' }}>
                    {col.assets.length === 0 && col.cashItems.length === 0 ? (
                      <div
                        className="px-6 py-8 text-[14px] italic"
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
                              className={`${isCompactDeal ? 'px-6 py-4' : 'px-5 py-3'} flex items-center justify-between gap-4`}
                              style={{ backgroundColor: '#FFFFFF' }}
                            >
                              <div className="min-w-0">
                                <div
                                  style={{ color: '#0F172A' }}
                                  className={`${isCompactDeal ? 'text-[19px]' : 'text-[17px]'} font-semibold leading-snug truncate`}
                                >
                                  {entry.asset.name}
                                </div>
                                <div
                                  style={{ color: '#64748B' }}
                                  className={`${isCompactDeal ? 'text-[13.5px]' : 'text-[12.5px]'} leading-snug mt-0.5 truncate`}
                                >
                                  {getAssetSubline(entry)}
                                </div>
                              </div>
                              <span
                                style={{
                                  color: tvColor,
                                  fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
                                  fontVariantNumeric: 'tabular-nums',
                                }}
                                className={`${isCompactDeal ? 'text-[19px]' : 'text-[17px]'} font-bold whitespace-nowrap shrink-0`}
                              >
                                {formatSignedCurrency(tv)}
                              </span>
                            </div>
                          );
                        })}

                        {col.cashItems.map((cash) => (
                          <div
                            key={`cash-${cash.fromTeam}`}
                            className={`${isCompactDeal ? 'px-6 py-3.5' : 'px-5 py-2.5'} flex items-center justify-between gap-3`}
                            style={{ backgroundColor: '#ECFDF5' }}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                style={{
                                  backgroundColor: '#047857',
                                  color: '#FFFFFF',
                                  fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
                                }}
                                className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase shrink-0"
                              >
                                CASH
                              </span>
                              <span
                                style={{ color: '#065F46' }}
                                className={`${isCompactDeal ? 'text-[15px]' : 'text-[13.5px]'} font-semibold truncate`}
                              >
                                Cash from {cash.fromTeam.toUpperCase()}
                              </span>
                            </div>
                            <span
                              style={{
                                color: '#047857',
                                fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
                                fontVariantNumeric: 'tabular-nums',
                              }}
                              className={`${isCompactDeal ? 'text-[17px]' : 'text-[15px]'} font-bold whitespace-nowrap shrink-0`}
                            >
                              +${cash.amountM.toFixed(1)}M
                            </span>
                          </div>
                        ))}

                        {Math.abs(col.consolidationPenalty) >= 100_000 && (
                          <div
                            className={`${isCompactDeal ? 'px-6 py-3' : 'px-5 py-2.5'} flex items-center justify-between gap-3 text-[13px]`}
                            style={{ backgroundColor: '#F8FAFC' }}
                          >
                            <span style={{ color: '#64748B' }} className="font-medium">
                              Package Consolidation
                            </span>
                            <span
                              style={{
                                color: '#92400E',
                                fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
                                fontVariantNumeric: 'tabular-nums',
                              }}
                              className="font-semibold whitespace-nowrap"
                            >
                              {formatSignedCurrency(col.consolidationPenalty)}
                            </span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Minimal Bottom Watermark Footer */}
        <div
          className="pt-3.5 flex items-center justify-between text-[12.5px]"
          style={{ borderTop: '1px solid #E2E8F0' }}
        >
          <span
            style={{
              fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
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
