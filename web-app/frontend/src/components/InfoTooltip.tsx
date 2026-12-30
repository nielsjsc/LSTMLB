import React, { useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';

/**
 * Concise, plain-English stat definitions ("what it is", not textbook background).
 */
export const METRIC_GLOSSARY: Record<string, string> = {
  // Trade Value & Contract
  trade_value: 'Net trade value over remaining club control',
  trade_value_p10: '10th percentile trade value floor',
  trade_value_p90: '90th percentile trade value ceiling',
  p10_p90: '10th to 90th percentile trade value range',
  control_war: 'Projected WAR over remaining club control',
  avg_war: 'Average projected WAR per controlled season',
  years_control: 'Remaining seasons of club control',
  control_through: 'Final season under club control',
  control_production_value: 'Total adjusted on-field value over club control',
  control_salary_cost: 'Total adjusted salary/arb cost over club control',
  production_value: 'Adjusted on-field dollar value for this season',
  raw_production_value: 'Projected open-market on-field value before discounting & risk',
  raw_salary_cost: 'Scheduled salary or projected arbitration cost',
  salary_cost: 'Adjusted salary or arbitration cost for this season',
  annual_surplus: 'On-field value minus salary cost',
  status: 'Contract or arbitration status',
  tv_durability_adj: 'Playing-time and durability adjustment',
  tv_variance_opt_adj: 'Performance risk and contract option adjustment',
  tv_discount_adj: 'Future-year discounting adjustment',
  tv_risk_adj: 'Performance risk and contract option adjustment',
  tv_prospect_adj: 'Prospect value blend for recent call-ups',
  consolidation: 'Roster-spot adjustment for multi-player packages',

  // Projection Confidence
  proj_accuracy_prob: 'Probability of finishing within 1 WAR of projected WAR (±0.5 WAR for relievers)',
  war_range_80: '80% likely WAR range',

  // Prospects & Scouting
  fv: 'Future Value scouting grade (20–80 scale; 50 = MLB average)',
  top_100: 'Overall Top-100 prospect rank',
  org_rank: 'Prospect rank within organization',
  hit: 'Hit tool grade (20–80)',
  game_power: 'Game power grade (20–80)',
  raw_power: 'Raw power grade (20–80)',
  speed: 'Speed grade (20–80)',
  fastball: 'Fastball grade (20–80)',
  slider: 'Slider grade (20–80)',
  curve: 'Curveball grade (20–80)',
  changeup: 'Changeup grade (20–80)',
  command: 'Command grade (20–80)',

  // General
  year: 'Season',
  season: 'Season',
  team: 'Team',
  age: 'Player age for the season',
  pos: 'Fielding position',
  level: 'Minor league level',

  // Batting
  g: 'Games played',
  g_bat: 'Games played',
  pa: 'Plate appearances',
  ab: 'At-bats',
  h: 'Hits',
  war: 'Wins Above Replacement',
  war_bat: 'Batting Wins Above Replacement',
  avg: 'Batting average (H / AB)',
  obp: 'On-base percentage',
  slg: 'Slugging percentage (TB / AB)',
  ops: 'On-base plus slugging (OBP + SLG)',
  hr: 'Home runs',
  doubles: 'Doubles',
  triples: 'Triples',
  r: 'Runs scored',
  rbi: 'Runs batted in',
  sb: 'Stolen bases',
  cs: 'Caught stealing',
  woba: 'Weighted On-Base Average',
  wrc_plus: 'Park- and league-adjusted offense (100 = MLB average)',
  bb_pct: 'Walk rate (BB / PA)',
  bb_pct_bat: 'Walk rate (BB / PA)',
  k_pct: 'Strikeout rate (SO / PA)',
  k_pct_bat: 'Strikeout rate (SO / PA)',
  bb_k: 'Walk-to-strikeout ratio',
  iso: 'Isolated power (SLG − AVG)',
  babip: 'Batting average on balls in play',
  spd: 'Speed score',
  wsb: 'Stolen base runs above average',
  xba: 'Expected batting average from batted-ball quality',
  xslg: 'Expected slugging from batted-ball quality',
  xwoba: 'Expected wOBA from batted-ball quality',
  bat: 'Batting runs above average',
  off: 'Offensive runs above average (Bat + BsR)',
  bsr: 'Baserunning runs above average',
  def_value: 'Defensive + positional runs above average',

  // Pitching
  g_pit: 'Games pitched',
  gs: 'Games started',
  ip: 'Innings pitched',
  w: 'Wins',
  l: 'Losses',
  sv: 'Saves',
  war_pit: 'Pitching Wins Above Replacement',
  era: 'Earned run average (earned runs per 9 IP)',
  fip: 'Fielding Independent Pitching (ERA scale)',
  xfip: 'Expected FIP using league-average HR/FB rate',
  siera: 'Skill-Interactive ERA',
  xera: 'Expected ERA from batted-ball quality',
  whip: 'Walks + hits per inning pitched',
  k_pct_pit: 'Strikeout rate (SO / BF)',
  bb_pct_pit: 'Walk rate (BB / BF)',
  k_bb: 'Strikeout-to-walk ratio',
  k_bb_pct: 'Strikeout rate minus walk rate',
  k_9: 'Strikeouts per 9 innings',
  bb_9: 'Walks per 9 innings',
  hr_9: 'Home runs allowed per 9 innings',
  gb_pct: 'Ground-ball rate',
  fb_pct: 'Fly-ball rate',
  hr_fb: 'Home run per fly-ball rate',
  lob_pct: 'Left-on-base percentage',
  e_f: 'ERA minus FIP',

  // Fielding
  inn: 'Innings played at position',
  sc_total_runs: 'Statcast Fielding Run Value (total defensive runs)',
  sc_range_runs: 'Statcast range runs (Outs Above Average)',
  sc_arm_runs: 'Statcast outfield arm runs',
  sc_dp_runs: 'Statcast double-play turn runs',
  sc_framing_runs: 'Statcast catcher framing runs',
  sc_throwing_runs: 'Statcast catcher throwing runs',
  sc_blocking_runs: 'Statcast catcher blocking runs',
  oaa: 'Outs Above Average',
  drs: 'Defensive Runs Saved',
  uzr: 'Ultimate Zone Rating (runs)',
  uzr_150: 'UZR prorated per 150 games',
  errors: 'Fielding errors',
  fp: 'Fielding percentage',
};

interface InfoTooltipProps {
  term?: string;
  text?: string;
  children: React.ReactNode;
  className?: string;
  underline?: boolean;
}

const InfoTooltip: React.FC<InfoTooltipProps> = ({
  term,
  text,
  children,
  className = '',
  underline = true,
}) => {
  const tip = text || (term ? METRIC_GLOSSARY[term] : undefined);
  const [coords, setCoords] = useState<{ top: number; left: number; below: boolean } | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);

  const show = useCallback(() => {
    // Hover-only on pointer/hover-capable devices; touch users use the Glossary sheet.
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      !window.matchMedia('(hover: hover)').matches
    ) {
      return;
    }
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const below = rect.top < 56;
    const rawLeft = rect.left + rect.width / 2;
    const clampedLeft = Math.min(Math.max(rawLeft, 120), window.innerWidth - 120);
    setCoords({
      top: below ? rect.bottom + 6 : rect.top - 6,
      left: clampedLeft,
      below,
    });
  }, []);

  const hide = useCallback(() => setCoords(null), []);

  if (!tip) return <>{children}</>;

  return (
    <>
      <span
        ref={triggerRef}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        className={`inline-flex items-center cursor-help ${
          underline ? 'border-b border-dotted border-slate-300' : ''
        } ${className}`}
      >
        {children}
      </span>
      {coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              transform: coords.below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
              zIndex: 9999,
            }}
            className="pointer-events-none max-w-[230px] px-2.5 py-1.5 rounded-sm bg-slate-900/95 text-white text-[11px] font-normal normal-case tracking-normal leading-snug shadow-lg border border-slate-700/70 text-center"
          >
            {tip}
          </div>,
          document.body
        )}
    </>
  );
};

export default InfoTooltip;
