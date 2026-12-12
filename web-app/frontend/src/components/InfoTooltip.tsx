import React from 'react';

/**
 * Lightweight glossary definitions for baseball valuation & projection metrics.
 * Used as native title tooltips and subtle dotted underlines on table headers / badges.
 */
export const METRIC_GLOSSARY: Record<string, string> = {
  trade_value: 'Estimated net trade surplus over remaining years of club control (projected on-field value minus contract or arbitration cost, adjusted for future-year discounting and risk).',
  trade_value_p10: 'Low-end (10th percentile) outcome across simulated career paths — highlights the safest, lowest-downside players.',
  trade_value_p90: 'High-end (90th percentile) outcome across simulated career paths — highlights players with the biggest star upside.',
  p10_p90: 'Low-end (10th percentile) to high-end (90th percentile) range of projected trade value outcomes.',
  control_war: 'Projected total WAR over remaining club-controlled years.',
  years_control: 'Remaining seasons of club control (pre-arb, arbitration, guaranteed contract, or expected club options).',
  control_through: 'Final projected season under club control before free agency.',
  control_production_value: 'Total projected on-field dollar value over remaining club control, adjusted for future-year discounting and risk (matches Trade Value + Contract Cost).',
  control_salary_cost: 'Total projected salary, arbitration, or contract cost over remaining club control, adjusted for future-year discounting and options.',
  production_value: 'Projected on-field dollar value for this season after future-year discounting and risk adjustments.',
  raw_production_value: 'Projected open-market value of this season’s on-field production, including star upside, before future-year discounting and risk.',
  raw_salary_cost: 'Scheduled contract salary or projected arbitration salary for this season before future-year discounting.',
  tv_durability_adj: 'Adjustment for expected playing-time and durability.',
  tv_variance_opt_adj: 'Adjustment for performance risk, injury uncertainty, and contract options (opt-outs, club options, or non-tender protection).',
  tv_discount_adj: 'Future-year discounting — production and salary further in the future are worth slightly less than value delivered today.',
  tv_risk_adj: 'Adjustment for performance risk, injury uncertainty, and contract options (opt-outs, club options, or non-tender protection).',
  tv_prospect_adj: 'Prospect value blend for recently debuted players with limited MLB playing time, incorporating their scouting grade and prospect ranking.',
  salary_cost: 'Projected salary or arbitration cost for this season after future-year discounting and contract option adjustments.',
  annual_surplus: 'Net value for this season (Adjusted Value minus Adjusted Cost); sums directly to Trade Value.',
  war_range_80: '80% Likely WAR Range (10th to 90th percentile): an 80% chance the player finishes inside this range, widening further into the future.',
  proj_accuracy_prob: 'Calibrated probability of finishing within ±1.0 WAR of the projection (±0.5 WAR for relievers) based on MLB track record, role, and forecast horizon.',
  fv: 'Future Value scouting grade on the 20–80 baseball scale (50 = MLB average regular).',
  top_100: 'Consensus Top-100 overall prospect rank.',
  org_rank: 'Prospect rank within their MLB organization.',
  wrc_plus: 'Weighted Runs Created Plus — park- and league-adjusted hitting where 100 is MLB average.',
  woba: 'Weighted On-Base Average — overall offensive value per plate appearance.',
  fip: 'Fielding Independent Pitching — ERA estimator based on K, BB, HBP, and HR.',
  bsr: 'Base Running Runs above average (stolen bases, extra bases taken, avoiding GIDP).',
  def_value: 'Defensive Runs above average including positional adjustment.',
  consolidation: 'Quality-over-quantity adjustment: trading several depth pieces for one star carries extra roster-spot and opportunity cost.',
};

interface InfoTooltipProps {
  term: string;
  text?: string;
  children: React.ReactNode;
  className?: string;
}

const InfoTooltip: React.FC<InfoTooltipProps> = ({ term, text, children, className = '' }) => {
  const tip = text || METRIC_GLOSSARY[term];
  if (!tip) return <>{children}</>;
  return (
    <span
      title={tip}
      className={`border-b border-dotted border-gray-300 cursor-help ${className}`}
    >
      {children}
    </span>
  );
};

export default InfoTooltip;
