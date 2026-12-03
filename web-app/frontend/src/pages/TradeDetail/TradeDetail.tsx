import { useState, useEffect, useMemo } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  getPastTradeDetail,
  PastTradeDetail as PastTradeDetailType,
  TradeSideDetail,
  TradePlayerDetail,
  EvaluationConfidence,
} from '../../services/api';

const fmtDate = (d: string) => {
  const dt = new Date(d + 'T12:00:00');
  return dt.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
};

const fmtDollars = (n: number | null | undefined, signed = false) => {
  if (n == null || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : signed && n > 0 ? '+' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return `${sign}$${Math.round(abs)}`;
};

const fmtWar = (n: number | null | undefined, signed = false) => {
  if (n == null || Number.isNaN(n)) return '—';
  const v = Number(n);
  return `${signed && v > 0 ? '+' : ''}${v.toFixed(1)}`;
};

const STAGE_META: Record<EvaluationConfidence, { label: string; cls: string }> = {
  definitive: { label: 'Final', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
  maturing: { label: 'Developing', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  early: { label: 'Early', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  projected: { label: 'Projected', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
};

const LINE_COLORS = ['#1d4ed8', '#047857', '#b45309', '#6d28d9'];

const parseCashReceiver = (description: string, sides: TradeSideDetail[]): string | null => {
  const cashMatch = description.match(/and cash to ([A-Z][A-Za-z .]+?)(?:\s+for\b|\.$)/i);
  if (!cashMatch) return null;
  const receiverName = cashMatch[1].trim();
  for (const side of sides) {
    if (side.team_name === receiverName || receiverName.startsWith(side.team_name)) {
      return side.team;
    }
  }
  return null;
};

function getSideProjectedRemainingWar(side: TradeSideDetail): number {
  let sum = 0;
  for (const p of side.players_received || []) {
    const actualYears = p.yearly_war || [];
    const lastActual = actualYears.length > 0 ? Math.max(...actualYears.map((y) => y.year)) : null;
    for (const yw of p.projected_yearly_war || []) {
      if (lastActual != null && yw.year <= lastActual) continue;
      if (p.control_through != null && yw.year > p.control_through) continue;
      sum += Number(yw.war || 0);
    }
  }
  return sum;
}

/**
 * Cumulative Year-by-Year Trade WAR Chart (SVG, solid actuals + dashed projected)
 */
function CumulativeWarChart({ sides }: { sides: TradeSideDetail[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const chartData = useMemo(() => {
    const actualByTeamYear: Record<string, Record<number, number>> = {};
    const projByTeamYear: Record<string, Record<number, number>> = {};
    const allYears = new Set<number>();
    let maxActualYear = -Infinity;

    for (const side of sides) {
      actualByTeamYear[side.team] = {};
      projByTeamYear[side.team] = {};
      for (const p of side.players_received || []) {
        const pActual = p.yearly_war || [];
        const pLastActual = pActual.length > 0 ? Math.max(...pActual.map((y) => y.year)) : null;
        for (const yw of pActual) {
          actualByTeamYear[side.team][yw.year] =
            (actualByTeamYear[side.team][yw.year] || 0) + Number(yw.war || 0);
          allYears.add(yw.year);
          if (yw.year > maxActualYear) maxActualYear = yw.year;
        }
        for (const yw of p.projected_yearly_war || []) {
          if (pLastActual != null && yw.year <= pLastActual) continue;
          if (p.control_through != null && yw.year > p.control_through) continue;
          projByTeamYear[side.team][yw.year] =
            (projByTeamYear[side.team][yw.year] || 0) + Number(yw.war || 0);
          allYears.add(yw.year);
        }
      }
    }

    const years = Array.from(allYears).sort((a, b) => a - b);
    if (years.length < 2) return null;

    const series = sides.map((side, idx) => {
      let running = 0;
      const points = years.map((yr) => {
        const isProj = yr > maxActualYear;
        const delta = (actualByTeamYear[side.team][yr] || 0) + (projByTeamYear[side.team][yr] || 0);
        running += delta;
        return { year: yr, cumWar: running, yearWar: delta, isProj };
      });
      return {
        team: side.team,
        color: LINE_COLORS[idx % LINE_COLORS.length],
        points,
        finalWar: running,
      };
    });

    const allVals = series.flatMap((s) => s.points.map((pt) => pt.cumWar));
    const minVal = Math.min(0, ...allVals);
    const maxVal = Math.max(1, ...allVals);
    const pad = Math.max(0.8, (maxVal - minVal) * 0.14);

    return {
      years,
      series,
      maxActualYear,
      yMin: minVal - pad,
      yMax: maxVal + pad,
    };
  }, [sides]);

  if (!chartData) return null;

  const W = 760;
  const H = 220;
  const padL = 44;
  const padR = 20;
  const padT = 16;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const { years, series, maxActualYear, yMin, yMax } = chartData;
  const xPos = (i: number) => padL + (years.length === 1 ? plotW / 2 : (i / (years.length - 1)) * plotW);
  const yPos = (v: number) => padT + ((yMax - v) / Math.max(yMax - yMin, 1e-6)) * plotH;

  const yTicks = 4;
  const tickVals = Array.from({ length: yTicks + 1 }, (_, i) => yMin + ((yMax - yMin) * i) / yTicks);
  const zeroY = yPos(0);

  return (
    <div className="bg-white rounded-md border border-gray-200 shadow-card p-4 mb-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
          Cumulative WAR Timeline
        </h2>
        <div className="flex items-center gap-4 text-xs tabular-nums">
          {series.map((s) => (
            <span key={s.team} className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: s.color }}
              />
              <span className="font-semibold text-gray-800">{s.team}</span>
              <span className="text-gray-500">{fmtWar(s.finalWar, true)}</span>
            </span>
          ))}
          {years.some((y) => y > maxActualYear) && (
            <span className="text-[11px] text-gray-400">Dashed = projected</span>
          )}
        </div>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto select-none overflow-visible"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal gridlines */}
          {tickVals.map((tv, idx) => {
            const y = yPos(tv);
            return (
              <g key={idx}>
                <line
                  x1={padL}
                  x2={W - padR}
                  y1={y}
                  y2={y}
                  stroke="#f3f4f6"
                  strokeWidth={1}
                />
                <text
                  x={padL - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-gray-400 text-[10px] font-mono"
                >
                  {tv.toFixed(0)}
                </text>
              </g>
            );
          })}

          {/* Zero baseline */}
          {yMin < 0 && yMax > 0 && (
            <line
              x1={padL}
              x2={W - padR}
              y1={zeroY}
              y2={zeroY}
              stroke="#d1d5db"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          )}

          {/* Lines per club (split solid actual vs dashed projected) */}
          {series.map((s) => {
            const actualPts: string[] = [];
            const projPts: string[] = [];
            s.points.forEach((pt, i) => {
              const coord = `${xPos(i).toFixed(1)},${yPos(pt.cumWar).toFixed(1)}`;
              if (!pt.isProj) {
                actualPts.push(coord);
              } else {
                if (projPts.length === 0 && actualPts.length > 0) {
                  projPts.push(actualPts[actualPts.length - 1]);
                }
                projPts.push(coord);
              }
            });

            return (
              <g key={s.team}>
                {actualPts.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke={s.color}
                    strokeWidth={2.25}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={actualPts.join(' ')}
                  />
                )}
                {projPts.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke={s.color}
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    strokeOpacity={0.7}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={projPts.join(' ')}
                  />
                )}
                {s.points.map((pt, i) => (
                  <circle
                    key={pt.year}
                    cx={xPos(i)}
                    cy={yPos(pt.cumWar)}
                    r={hoverIdx === i ? 4.5 : 2.5}
                    fill={pt.isProj ? '#ffffff' : s.color}
                    stroke={s.color}
                    strokeWidth={1.75}
                  />
                ))}
              </g>
            );
          })}

          {/* X-axis year labels */}
          {years.map((yr, i) => {
            const showLabel =
              years.length <= 10 || i === 0 || i === years.length - 1 || i % 2 === 0;
            return (
              <g key={yr}>
                {showLabel && (
                  <text
                    x={xPos(i)}
                    y={H - 8}
                    textAnchor="middle"
                    className={`text-[10px] font-mono ${
                      yr > maxActualYear ? 'fill-gray-400' : 'fill-gray-500'
                    }`}
                  >
                    {yr}
                    {yr > maxActualYear ? 'p' : ''}
                  </text>
                )}
                <rect
                  x={xPos(i) - plotW / Math.max(years.length * 2, 2)}
                  y={padT}
                  width={plotW / Math.max(years.length, 1)}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(i)}
                />
              </g>
            );
          })}

          {/* Hover vertical guide */}
          {hoverIdx != null && (
            <line
              x1={xPos(hoverIdx)}
              x2={xPos(hoverIdx)}
              y1={padT}
              y2={H - padB}
              stroke="#9ca3af"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
          )}
        </svg>

        {/* Hover readout strip */}
        {hoverIdx != null && (
          <div className="mt-2 pt-2 border-t border-gray-100 flex flex-wrap items-center gap-4 text-xs tabular-nums text-gray-600">
            <span className="font-semibold text-gray-900">
              {years[hoverIdx]}
              {years[hoverIdx] > maxActualYear ? ' (Projected)' : ''}
            </span>
            {series.map((s) => {
              const pt = s.points[hoverIdx];
              return (
                <span key={s.team} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="font-semibold text-gray-800">{s.team}:</span>
                  <span>{fmtWar(pt.cumWar, true)} cum</span>
                  <span className="text-gray-400">({fmtWar(pt.yearWar, true)} yr)</span>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function PlayerCard({
  player,
  isProjectedTrade,
}: {
  player: TradePlayerDetail;
  isProjectedTrade: boolean;
}) {
  const isProspect = !!player.prospect_fv;
  const isPureProspect = isProspect && player.seasons_with_team === 0 && player.war_with_team === 0;
  const noData = player.has_data === false;

  const linkTo =
    player.mlb_id && !isPureProspect
      ? `/players/${player.mlb_id}`
      : player.prospect_id
      ? `/prospects/${player.prospect_id}`
      : player.mlb_id
      ? `/players/${player.mlb_id}`
      : null;

  const actualYears = player.yearly_war || [];
  const lastActualYear =
    actualYears.length > 0 ? Math.max(...actualYears.map((yw) => yw.year)) : null;
  const projectedYears = (player.projected_yearly_war || []).filter((yw) => {
    if (lastActualYear != null && yw.year <= lastActualYear) return false;
    if (player.control_through != null) return yw.year <= player.control_through;
    return true;
  });

  const remProjWar = projectedYears.reduce((acc, yw) => acc + Number(yw.war || 0), 0);
  const netSurplus = isProjectedTrade
    ? (player.projected_surplus ?? player.surplus)
    : player.surplus;
  const salaryShown = isProjectedTrade
    ? (player.projected_salary ?? player.salary_with_team)
    : player.salary_with_team;
  const prodValShown = isProjectedTrade
    ? (player.projected_war_value ?? player.war_value)
    : player.war_value;

  return (
    <div className="py-3.5 border-b border-gray-100 last:border-b-0">
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          {linkTo ? (
            <Link
              to={linkTo}
              className="text-[13.5px] font-semibold text-accent-blue hover:underline truncate"
            >
              {player.name}
            </Link>
          ) : (
            <span className="text-[13.5px] font-semibold text-gray-900 truncate">{player.name}</span>
          )}
          {player.prospect_fv && (
            <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
              FV {player.prospect_fv}
            </span>
          )}
          {player.prospect_top_100 && (
            <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 shrink-0">
              Top 100
            </span>
          )}
          {player.prospect_level && isPureProspect && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 border border-gray-200 shrink-0">
              {player.prospect_level}
            </span>
          )}
          {player.still_on_team && !isPureProspect && (
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 shrink-0">
              Active
            </span>
          )}
          {noData && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 shrink-0">
              Unrated
            </span>
          )}
        </div>

        {!noData && (
          <div className="text-right tabular-nums shrink-0">
            <span
              className={`text-xs font-bold ${
                netSurplus > 500_000
                  ? 'text-emerald-700'
                  : netSurplus < -500_000
                  ? 'text-rose-700'
                  : 'text-gray-600'
              }`}
            >
              {fmtDollars(netSurplus, true)}
            </span>
          </div>
        )}
      </div>

      {noData ? (
        <div className="text-xs text-gray-400">
          No MLB service or tracked prospect grade on file.
        </div>
      ) : isPureProspect ? (
        <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 tabular-nums">
          {player.prospect_rank && (
            <span>
              Org Rank <strong className="text-gray-900">#{player.prospect_rank}</strong>
            </span>
          )}
          {player.prospect_value != null && player.prospect_value > 0 && (
            <span>
              Prospect Value{' '}
              <strong className="text-gray-900">{fmtDollars(player.prospect_value)}</strong>
            </span>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 tabular-nums">
            <span>
              WAR{' '}
              <strong className="text-gray-900">
                {fmtWar(isProjectedTrade ? (player.projected_war ?? player.war_with_team) : player.war_with_team)}
              </strong>
              {!isProjectedTrade && remProjWar > 0.05 && (
                <span className="text-gray-400 font-normal"> (+{remProjWar.toFixed(1)} proj)</span>
              )}
            </span>
            {player.seasons_with_team > 0 && (
              <span>
                Seasons <strong className="text-gray-900">{player.seasons_with_team}</strong>
              </span>
            )}
            {prodValShown != null && prodValShown !== 0 && (
              <span>
                Value <strong className="text-gray-800">{fmtDollars(prodValShown)}</strong>
              </span>
            )}
            {salaryShown != null && salaryShown > 0 && (
              <span>
                Salary <strong className="text-gray-800">{fmtDollars(salaryShown)}</strong>
              </span>
            )}
            {player.contract_remaining != null && player.contract_remaining > 0 && (
              <span>
                Owed at Trade{' '}
                <strong className="text-gray-700">{fmtDollars(player.contract_remaining)}</strong>
              </span>
            )}
          </div>

          {(actualYears.length > 0 || projectedYears.length > 0) && (
            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
              {actualYears.map((yw) => (
                <span
                  key={yw.year}
                  className="text-[10px] px-1.5 py-0.5 rounded font-mono tabular-nums bg-gray-100 text-gray-800 border border-gray-200"
                >
                  {yw.year}: {yw.war > 0 ? '+' : ''}
                  {yw.war}
                </span>
              ))}

              {projectedYears.length > 0 && actualYears.length > 0 && (
                <span className="text-[10px] text-gray-300 mx-0.5">|</span>
              )}

              {projectedYears.map((yw) => (
                <span
                  key={`proj-${yw.year}`}
                  className="text-[10px] px-1.5 py-0.5 rounded font-mono tabular-nums border border-dashed border-gray-300 text-gray-500 bg-[#FAF9F6]"
                  title="Projected remaining control WAR"
                >
                  {yw.year}p: {yw.war > 0 ? '+' : ''}
                  {yw.war}
                </span>
              ))}
            </div>
          )}

          {!player.still_on_team && player.departure_year && (
            <div className="mt-1.5 text-[11px] text-gray-400">
              Departed club after {player.departure_year - 1}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function SidePanel({
  side,
  receivedCash,
  isProjectedTrade,
  isLeader,
}: {
  side: TradeSideDetail;
  receivedCash: boolean;
  isProjectedTrade: boolean;
  isLeader: boolean;
}) {
  const sortedPlayers = [...side.players_received].sort((a, b) => {
    const aPure = !!a.prospect_fv && a.seasons_with_team === 0 && a.war_with_team === 0;
    const bPure = !!b.prospect_fv && b.seasons_with_team === 0 && b.war_with_team === 0;
    if (aPure !== bPure) return aPure ? 1 : -1;
    if (aPure && bPure) return (b.prospect_value ?? 0) - (a.prospect_value ?? 0);
    return (b.surplus ?? 0) - (a.surplus ?? 0) || b.war_with_team - a.war_with_team;
  });

  const sideWar = isProjectedTrade ? (side.projected_total_war ?? side.total_war) : side.total_war;
  const remProjWar = isProjectedTrade ? 0 : getSideProjectedRemainingWar(side);
  const sideSurplus = isProjectedTrade
    ? (side.projected_total_surplus ?? side.total_surplus)
    : side.total_surplus;
  const sideSalary = isProjectedTrade
    ? (side.projected_total_salary ?? side.total_salary)
    : side.total_salary;

  return (
    <div className="bg-white rounded-md border border-gray-200 shadow-card overflow-hidden flex flex-col">
      <div className="px-4 py-3.5 bg-gray-50 border-b border-gray-200 flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-gray-900 font-display uppercase tracking-wide">
              {side.team_name}
            </h3>
            {isLeader && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                Value Leader
              </span>
            )}
          </div>
          <p className="text-[11px] text-gray-500 mt-0.5 tabular-nums">
            {side.players_received.length}{' '}
            {side.players_received.length === 1 ? 'player' : 'players'}
            {receivedCash ? ' + cash' : ''}
            {sideSalary > 0
              ? ` · ${fmtDollars(sideSalary)} ${isProjectedTrade ? 'proj. salary' : 'paid'}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-4 text-right tabular-nums shrink-0">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400">
              {isProjectedTrade ? 'Proj WAR' : 'WAR'}
            </div>
            <div className="text-sm font-bold text-gray-900">
              {fmtWar(sideWar)}
              {remProjWar > 0.05 && (
                <span className="text-[11px] font-normal text-gray-400">
                  {' '}
                  (+{remProjWar.toFixed(1)})
                </span>
              )}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-gray-400">Net Surplus</div>
            <div
              className={`text-sm font-bold ${
                sideSurplus > 500_000
                  ? 'text-emerald-700'
                  : sideSurplus < -500_000
                  ? 'text-rose-700'
                  : 'text-gray-900'
              }`}
            >
              {fmtDollars(sideSurplus, true)}
            </div>
          </div>
        </div>
      </div>

      <div className="px-4 py-1 flex-1">
        {sortedPlayers.map((p, idx) => (
          <PlayerCard
            key={`${p.mlb_id ?? idx}-${p.name}`}
            player={p}
            isProjectedTrade={isProjectedTrade}
          />
        ))}
        {receivedCash && (
          <div className="py-2.5 flex items-center gap-2 text-xs text-amber-800 font-medium">
            <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 font-mono text-[10px]">
              $
            </span>
            <span>Cash considerations received</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function TradeDetail() {
  const { tradeId } = useParams<{ tradeId: string }>();
  const navigate = useNavigate();
  const [trade, setTrade] = useState<PastTradeDetailType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!tradeId) return;
    setLoading(true);
    getPastTradeDetail(Number(tradeId))
      .then((res) => {
        setTrade(res);
        document.title = `${res.sides.map((s) => s.team).join(' / ')} Trade (${res.date}) | BaseballValues`;
      })
      .catch(() => setError('Trade not found'))
      .finally(() => setLoading(false));
  }, [tradeId]);

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[60vh]">
        <div className="w-6 h-6 border-2 border-gray-200 border-t-navy-700 rounded-full animate-spin" />
      </div>
    );
  }

  if (error || !trade) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center">
        <h2 className="text-lg font-bold text-gray-900 mb-2">Trade Not Found</h2>
        <p className="text-gray-500 text-sm mb-4">{error || 'This trade could not be loaded.'}</p>
        <Link to="/trades" className="text-accent-blue hover:underline text-sm font-medium">
          &larr; Return to Past Trades
        </Link>
      </div>
    );
  }

  const isProjected = trade.evaluation_type === 'projected';
  const stage = STAGE_META[trade.evaluation_confidence || 'definitive'] || STAGE_META.definitive;
  const cashReceiver = trade.has_cash ? parseCashReceiver(trade.description, trade.sides) : null;

  const sortedSides = [...trade.sides].sort((a, b) => {
    if (a.team === trade.winner) return -1;
    if (b.team === trade.winner) return 1;
    const aSurp = isProjected ? (a.projected_total_surplus ?? a.total_surplus) : a.total_surplus;
    const bSurp = isProjected ? (b.projected_total_surplus ?? b.total_surplus) : b.total_surplus;
    return (bSurp || 0) - (aSurp || 0);
  });

  const s0 = sortedSides[0];
  const s1 = sortedSides[1];
  const s0War = isProjected ? (s0?.projected_total_war ?? s0?.total_war ?? 0) : (s0?.total_war ?? 0);
  const s1War = isProjected ? (s1?.projected_total_war ?? s1?.total_war ?? 0) : (s1?.total_war ?? 0);
  const warAdv = s0War - s1War;

  const surplusGap = Math.abs(
    isProjected ? (trade.projected_surplus_diff ?? trade.surplus_diff ?? 0) : (trade.surplus_diff ?? 0)
  );
  const isClose = surplusGap < 2_500_000;

  // Proportional balance bar shares (using non-negative shifted surplus for visual clarity)
  const sideSurpluses = sortedSides.map((s) =>
    isProjected ? (s.projected_total_surplus ?? s.total_surplus ?? 0) : (s.total_surplus ?? 0)
  );
  const minS = Math.min(0, ...sideSurpluses);
  const shifted = sideSurpluses.map((v) => Math.max(0.5, v - minS));
  const shiftedSum = shifted.reduce((a, b) => a + b, 0) || 1;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7">
      <button
        onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/trades'))}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-900 mb-5 transition-colors"
      >
        <span>&larr;</span> Back to Past Trades
      </button>

      {/* Trade Summary & Scorecard */}
      <div className="bg-white rounded-md border border-gray-200 shadow-card p-5 mb-5">
        <div className="flex flex-wrap items-center gap-2 mb-2.5">
          <span className="text-xs font-semibold text-gray-800">{fmtDate(trade.date)}</span>
          <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${stage.cls}`}>
            {stage.label}
          </span>
          {trade.has_ptbnl && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 border border-gray-200">
              PTBNL
            </span>
          )}
          {trade.n_teams > 2 && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 border border-gray-200">
              {trade.n_teams}-Team Deal
            </span>
          )}
        </div>

        <p className="text-sm text-gray-700 leading-relaxed mb-4 max-w-4xl">{trade.description}</p>

        {/* 4-Metric Verdict Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3.5 border-t border-gray-100">
          <div>
            <div className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">
              {trade.evaluation_confidence === 'projected'
                ? 'Projected Leader'
                : trade.evaluation_confidence === 'early'
                ? 'Early Leader'
                : trade.evaluation_confidence === 'maturing'
                ? 'Current Leader'
                : 'Trade Winner'}
            </div>
            <div className="text-sm sm:text-base font-bold text-gray-900 mt-0.5">
              {!isClose && trade.winner_name ? trade.winner_name : 'Even'}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">
              Surplus Advantage
            </div>
            <div className="text-sm sm:text-base font-bold text-emerald-700 tabular-nums mt-0.5">
              {isClose ? 'Even' : `+${fmtDollars(surplusGap)}`}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">
              WAR Differential
            </div>
            <div
              className={`text-sm sm:text-base font-bold tabular-nums mt-0.5 ${
                warAdv > 0.2 ? 'text-emerald-700' : warAdv < -0.2 ? 'text-rose-700' : 'text-gray-800'
              }`}
            >
              {fmtWar(warAdv, true)} WAR
            </div>
          </div>

          <div>
            <div className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">
              Combined Trade WAR
            </div>
            <div className="text-sm sm:text-base font-bold text-gray-900 tabular-nums mt-0.5">
              {fmtWar(isProjected ? (trade.projected_total_war ?? trade.total_trade_war) : trade.total_trade_war)} WAR
            </div>
          </div>
        </div>

        {/* Visual Surplus Balance Bar */}
        {sortedSides.length >= 2 && (
          <div className="mt-4 pt-3.5 border-t border-gray-100">
            <div className="flex items-center justify-between text-[11px] text-gray-500 mb-1.5 tabular-nums">
              {sortedSides.map((s, idx) => (
                <span key={s.team} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                  />
                  <span className="font-semibold text-gray-800">{s.team}</span>
                  <span>{fmtDollars(sideSurpluses[idx], true)}</span>
                </span>
              ))}
            </div>
            <div className="w-full h-2 rounded-full overflow-hidden bg-gray-100 flex">
              {sortedSides.map((s, idx) => (
                <div
                  key={s.team}
                  style={{
                    width: `${(shifted[idx] / shiftedSum) * 100}%`,
                    backgroundColor: LINE_COLORS[idx % LINE_COLORS.length],
                  }}
                  className="h-full transition-all"
                  title={`${s.team}: ${fmtDollars(sideSurpluses[idx], true)}`}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Cumulative Year-by-Year Trade WAR Chart */}
      <CumulativeWarChart sides={sortedSides} />

      {/* Side-by-Side Breakdown Cards */}
      <div
        className={`grid grid-cols-1 gap-4 ${
          sortedSides.length >= 3 ? 'lg:grid-cols-3' : 'md:grid-cols-2'
        }`}
      >
        {sortedSides.map((side) => (
          <SidePanel
            key={side.team}
            side={side}
            receivedCash={cashReceiver === side.team}
            isProjectedTrade={isProjected}
            isLeader={!isClose && side.team === trade.winner}
          />
        ))}
      </div>
    </div>
  );
}
