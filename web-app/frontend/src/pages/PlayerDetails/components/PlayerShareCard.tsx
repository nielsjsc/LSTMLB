import { forwardRef } from 'react';
import { PlayerPercentiles, PlayerStats } from '../../../services/api';
import { getTeamColors } from '../../../utils/teamColors';
import { getPercentileColor } from '../../../utils/percentileColor';

export interface PlayerShareCardProps {
  player: PlayerStats;
  currentYear: number;
  isPitcher: boolean;
  percentiles?: PlayerPercentiles | null;
  contractSummaryLine?: string | null;
  tradeValue: number | null;
  p10: number | null;
  p90: number | null;
  controlWar: number | null;
  controlProd: number | null;
  controlSal: number | null;
  yearsControl: number | null;
  controlThrough: number | null;
  age?: number | null;
  headshotUrl?: string | null;
}

const fmtDollar = (v: number | null | undefined, signed = false) => {
  if (v == null || Number.isNaN(v)) return '—';
  const abs = Math.abs(v);
  const prefix = v < 0 ? '-' : signed && v > 0 ? '+' : '';
  if (abs >= 1_000_000) return `${prefix}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${prefix}$${Math.round(abs / 1_000)}K`;
  return `${prefix}$${abs.toFixed(0)}`;
};

const fmtDec = (v: number | null | undefined, d = 3, stripZero = false) => {
  if (v == null || Number.isNaN(v)) return '—';
  const s = v.toFixed(d);
  return stripZero ? s.replace(/^0/, '') : s;
};

const fmtPct = (v: number | null | undefined) => {
  if (v == null || Number.isNaN(v)) return '—';
  const pct = Math.abs(v) <= 1 ? v * 100 : v;
  return `${pct.toFixed(1)}%`;
};

function getMonthYearStamp(): string {
  return new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

interface BarRow {
  label: string;
  pct: number;
  rawText: string;
}

const PlayerShareCard = forwardRef<HTMLDivElement, PlayerShareCardProps>(
  (
    {
      player,
      currentYear,
      isPitcher,
      percentiles,
      contractSummaryLine,
      tradeValue,
      p10,
      p90,
      controlWar,
      controlProd,
      controlSal,
      yearsControl,
      controlThrough,
      age,
      headshotUrl,
    },
    ref
  ) => {
    const teamCode = (player.team || 'MLB').toUpperCase();
    const colors = getTeamColors(teamCode);
    const nextProj = (player.projections || []).find((p) => p.year === currentYear + 1);
    const isTwoWay =
      Boolean(percentiles?.is_two_way) ||
      Boolean(
        nextProj?.hitting &&
          nextProj?.pitching &&
          (nextProj.hitting.g_bat ?? 0) >= 50 &&
          (nextProj.pitching.ip ?? 0) >= 30
      );

    const bars: BarRow[] = [];
    if (percentiles) {
      if (percentiles.trade_value_pct != null && percentiles.trade_value_raw != null) {
        bars.push({
          label: 'Trade Value',
          pct: percentiles.trade_value_pct,
          rawText: fmtDollar(percentiles.trade_value_raw, true),
        });
      }
      if (isTwoWay) {
        const wPct = percentiles.war_pct ?? percentiles.war_y1_pct;
        const wVal = percentiles.war_val ?? percentiles.war_y1_raw;
        if (wPct != null && wVal != null) {
          bars.push({
            label: `${currentYear + 1} Total WAR`,
            pct: wPct,
            rawText: wVal.toFixed(1),
          });
        }
        const oVal = percentiles.offense_val ?? percentiles.offense_raw;
        if (percentiles.offense_pct != null && oVal != null) {
          bars.push({
            label: `${currentYear + 1} wRC+`,
            pct: percentiles.offense_pct,
            rawText: String(Math.round(oVal)),
          });
        }
        const fPct = percentiles.fip_pct ?? percentiles.run_prevention_pct;
        const fVal = percentiles.fip_val ?? percentiles.run_prevention_raw;
        if (fPct != null && fVal != null) {
          bars.push({
            label: `${currentYear + 1} FIP`,
            pct: fPct,
            rawText: fVal.toFixed(2),
          });
        }
      } else {
        if (percentiles.war_y1_pct != null && percentiles.war_y1_raw != null) {
          bars.push({
            label: `${currentYear + 1} WAR`,
            pct: percentiles.war_y1_pct,
            rawText: percentiles.war_y1_raw.toFixed(1),
          });
        }
        if (isPitcher) {
          if (percentiles.run_prevention_pct != null && percentiles.run_prevention_raw != null) {
            bars.push({
              label: `${currentYear + 1} FIP`,
              pct: percentiles.run_prevention_pct,
              rawText: percentiles.run_prevention_raw.toFixed(2),
            });
          }
          if (percentiles.strikeout_pct != null && percentiles.strikeout_raw != null) {
            bars.push({
              label: `${currentYear + 1} K%`,
              pct: percentiles.strikeout_pct,
              rawText: fmtPct(percentiles.strikeout_raw),
            });
          }
        } else {
          if (percentiles.offense_pct != null && percentiles.offense_raw != null) {
            bars.push({
              label: `${currentYear + 1} wRC+`,
              pct: percentiles.offense_pct,
              rawText: String(Math.round(percentiles.offense_raw)),
            });
          }
          if (percentiles.defense_pct != null && percentiles.defense_raw != null) {
            const d = percentiles.defense_raw;
            const posTag = percentiles.defense_pos ? ` (${percentiles.defense_pos})` : '';
            bars.push({
              label: `${currentYear + 1} Fielding${posTag}`,
              pct: percentiles.defense_pct,
              rawText: `${d > 0 ? '+' : ''}${d.toFixed(1)}`,
            });
          }
        }
      }
    }

    const tvColor =
      tradeValue != null && tradeValue < -50_000 ? '#B91C1C' : '#0E1F3D';

    const subtitleParts = [
      teamCode,
      isTwoWay ? 'SP/DH' : player.primary_position || player.position,
      age ? `Age ${Math.round(age)}` : null,
      yearsControl && yearsControl > 0
        ? `${yearsControl}y ctrl${controlThrough ? ` (thru ${controlThrough})` : ''}`
        : null,
    ].filter(Boolean);

    const initials = (player.name || 'P')
      .split(' ')
      .map((s) => s[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();

    return (
      <div
        ref={ref}
        data-testid="player-share-card"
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
        {/* 1. Masthead */}
        <div
          className="flex items-center justify-between pb-3"
          style={{ borderBottom: `3px solid ${colors.primary}` }}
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
            <span style={{ color: '#64748B' }} className="text-[13px] font-medium">
              Player Valuation Card · {currentYear + 1} Projections
            </span>
          </div>
          <div className="flex items-center gap-2 text-[13px]">
            <span
              style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif", color: '#0E1F3D' }}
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

        {/* 2. Player Identity & Headline Trade Value */}
        <div
          className="py-6 flex items-center justify-between gap-6"
          style={{ borderBottom: '1px solid #E2E8F0' }}
        >
          <div className="flex items-center gap-5 min-w-0">
            <div
              style={{
                width: '84px',
                height: '105px',
                backgroundColor: '#F1F5F9',
                border: '1px solid #E2E8F0',
                overflow: 'hidden',
              }}
              className="rounded-sm shrink-0 flex items-end justify-center"
            >
              {headshotUrl ? (
                <img
                  src={headshotUrl}
                  alt={player.name}
                  crossOrigin="anonymous"
                  style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'bottom' }}
                />
              ) : (
                <div
                  style={{ backgroundColor: colors.primary, color: '#FFFFFF' }}
                  className="w-full h-full flex items-center justify-center text-[24px] font-bold"
                >
                  {initials}
                </div>
              )}
            </div>

            <div className="min-w-0">
              <h1
                style={{
                  fontFamily: "'Newsreader', Georgia, serif",
                  color: '#0E1F3D',
                  letterSpacing: '-0.02em',
                }}
                className="text-[40px] font-bold leading-none truncate"
              >
                {player.name}
              </h1>
              <div
                style={{ color: '#475569' }}
                className="text-[15.5px] font-medium mt-2 truncate"
              >
                {subtitleParts.join(' · ')}
              </div>
              {contractSummaryLine && (
                <div
                  style={{ color: '#64748B', fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }}
                  className="text-[12.5px] mt-1.5 truncate"
                >
                  {contractSummaryLine}
                </div>
              )}
            </div>
          </div>

          <div className="text-right shrink-0">
            <div
              style={{ color: '#64748B', letterSpacing: '0.08em' }}
              className="text-[11px] font-semibold uppercase"
            >
              Trade Value
            </div>
            <div
              style={{
                color: tvColor,
                fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
                fontVariantNumeric: 'tabular-nums',
              }}
              className="text-[44px] font-bold leading-none mt-1 whitespace-nowrap"
            >
              {fmtDollar(tradeValue, true)}
            </div>
            <div
              style={{ color: '#64748B', fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }}
              className="text-[12.5px] mt-2 whitespace-nowrap"
            >
              {p10 != null && p90 != null
                ? `P10 ${fmtDollar(p10, true)} · P90 ${fmtDollar(p90, true)}`
                : ''}
              {player.trade_value_rank ? ` · #${player.trade_value_rank} MLB` : ''}
            </div>
          </div>
        </div>

        {/* 3. Two-Column Body: Projections + Control Summary | Savant Percentile Bars */}
        <div className="py-6 grid grid-cols-[1.15fr_1fr] gap-10 items-start flex-1">
          {/* Left: 2027 Stat Line + Control Window Metrics */}
          <div>
            <div
              style={{ color: '#0E1F3D', borderBottom: '1.5px solid #0E1F3D' }}
              className="text-[12px] font-bold uppercase tracking-wider pb-1.5"
            >
              {currentYear + 1} Projected Performance
            </div>

            {isTwoWay && nextProj?.hitting && nextProj?.pitching ? (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-5 gap-2 text-center py-2.5 px-3 rounded-sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">Bat WAR</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.hitting.war_bat, 1)}</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">wRC+</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">{nextProj.hitting.wrc_plus != null ? Math.round(nextProj.hitting.wrc_plus) : '—'}</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">HR</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">{Math.round(nextProj.hitting.hr)}</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">OBP</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.hitting.obp, 3, true)}</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">SLG</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.hitting.slg, 3, true)}</div>
                  </div>
                </div>
                <div className="grid grid-cols-5 gap-2 text-center py-2.5 px-3 rounded-sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">Pit WAR</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.pitching.war_pit, 1)}</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">IP</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.pitching.ip, 1)}</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">ERA</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.pitching.era, 2)}</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">FIP</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.pitching.fip, 2)}</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">Total WAR</div>
                    <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif", color: '#047857' }} className="text-[18px] font-bold mt-0.5">{fmtDec((nextProj.hitting.war_bat ?? 0) + (nextProj.pitching.war_pit ?? 0), 1)}</div>
                  </div>
                </div>
              </div>
            ) : !isPitcher && nextProj?.hitting ? (
              <div className="mt-3 grid grid-cols-5 gap-2 text-center py-3 px-3 rounded-sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">WAR</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif", color: '#047857' }} className="text-[20px] font-bold mt-0.5">{fmtDec(nextProj.hitting.war_bat, 1)}</div>
                </div>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">wRC+</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[20px] font-bold text-slate-900 mt-0.5">{nextProj.hitting.wrc_plus != null ? Math.round(nextProj.hitting.wrc_plus) : '—'}</div>
                </div>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">AVG</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[20px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.hitting.avg, 3, true)}</div>
                </div>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">OPS</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[20px] font-bold text-slate-900 mt-0.5">{fmtDec((nextProj.hitting.obp ?? 0) + (nextProj.hitting.slg ?? 0), 3, true)}</div>
                </div>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">HR</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[20px] font-bold text-slate-900 mt-0.5">{Math.round(nextProj.hitting.hr)}</div>
                </div>
              </div>
            ) : isPitcher && nextProj?.pitching ? (
              <div className="mt-3 grid grid-cols-5 gap-2 text-center py-3 px-3 rounded-sm" style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">WAR</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif", color: '#047857' }} className="text-[20px] font-bold mt-0.5">{fmtDec(nextProj.pitching.war_pit, 1)}</div>
                </div>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">IP</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[20px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.pitching.ip, 1)}</div>
                </div>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">ERA</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[20px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.pitching.era, 2)}</div>
                </div>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">FIP</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[20px] font-bold text-slate-900 mt-0.5">{fmtDec(nextProj.pitching.fip, 2)}</div>
                </div>
                <div>
                  <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">K%</div>
                  <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[20px] font-bold text-slate-900 mt-0.5">{fmtPct(nextProj.pitching.k_pct_pit)}</div>
                </div>
              </div>
            ) : null}

            {/* Control Window Accounting Strip */}
            <div className="mt-5 grid grid-cols-3 gap-3">
              <div className="px-3 py-2.5 rounded-sm" style={{ border: '1px solid #E2E8F0' }}>
                <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">Control WAR</div>
                <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">
                  {controlWar != null ? controlWar.toFixed(1) : '—'}
                </div>
              </div>
              <div className="px-3 py-2.5 rounded-sm" style={{ border: '1px solid #E2E8F0' }}>
                <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">Field Value</div>
                <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">
                  {fmtDollar(controlProd)}
                </div>
              </div>
              <div className="px-3 py-2.5 rounded-sm" style={{ border: '1px solid #E2E8F0' }}>
                <div style={{ color: '#64748B' }} className="text-[10.5px] uppercase font-semibold">Contract Cost</div>
                <div style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }} className="text-[18px] font-bold text-slate-900 mt-0.5">
                  {fmtDollar(controlSal)}
                </div>
              </div>
            </div>
          </div>

          {/* Right: Continuous-Color Savant Percentile Bars */}
          <div>
            <div
              style={{ borderBottom: '1.5px solid #0E1F3D' }}
              className="grid grid-cols-[160px_1fr_64px] items-center gap-3 pb-1.5 text-[11px] font-bold uppercase tracking-wider"
            >
              <span style={{ color: '#0E1F3D' }} className="truncate">
                {percentiles?.pool_label ? `vs. ${percentiles.pool_label}` : 'MLB Percentiles'}
              </span>
              <div className="flex items-center justify-between text-[10px]">
                <span style={{ color: '#1D4ED8' }}>Poor</span>
                <span style={{ color: '#768396' }}>Avg</span>
                <span style={{ color: '#B31B1B' }}>Great</span>
              </div>
              <span style={{ color: '#64748B' }} className="text-right">Val</span>
            </div>

            <div className="mt-4 space-y-4">
              {bars.map((b) => {
                const clamped = Math.max(1, Math.min(99, Math.round(b.pct)));
                const fill = getPercentileColor(clamped);
                const D = 22;
                const t = (clamped - 1) / 98;
                return (
                  <div
                    key={b.label}
                    className="grid grid-cols-[160px_1fr_64px] items-center gap-3 text-[13.5px]"
                  >
                    <span style={{ color: '#334155' }} className="font-semibold truncate">
                      {b.label}
                    </span>
                    <div
                      className="relative h-[8px] rounded-full flex items-center"
                      style={{ backgroundColor: '#E2E8F0' }}
                    >
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `calc(${t * 100}% - ${t * D}px + ${D / 2}px)`,
                          backgroundColor: fill,
                        }}
                      />
                      <span
                        className="absolute rounded-full text-[11px] font-bold text-white flex items-center justify-center"
                        style={{
                          width: `${D}px`,
                          height: `${D}px`,
                          left: `calc(${t * 100}% - ${t * D}px)`,
                          backgroundColor: fill,
                          boxShadow: '0 0 0 2px #FFFFFF',
                          fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
                        }}
                      >
                        {clamped}
                      </span>
                    </div>
                    <span
                      style={{
                        color: '#0F172A',
                        fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
                        fontVariantNumeric: 'tabular-nums',
                      }}
                      className="text-right font-bold whitespace-nowrap"
                    >
                      {b.rawText}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* 4. Minimal Footer */}
        <div
          className="pt-3 flex items-center justify-between text-[12.5px]"
          style={{ borderTop: '1px solid #E2E8F0' }}
        >
          <span style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif", color: '#0E1F3D' }} className="font-semibold">
            baseballvalues.com/players/{player.mlbam_id}
          </span>
          <span style={{ color: '#64748B' }}>
            Monte Carlo Surplus Valuation · Risk &amp; PV Adjusted
          </span>
        </div>
      </div>
    );
  }
);

PlayerShareCard.displayName = 'PlayerShareCard';

export default PlayerShareCard;
