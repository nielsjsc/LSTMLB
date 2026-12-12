import React from 'react';

/**
 * Lightweight glossary definitions for baseball valuation & projection metrics.
 * Used as native title tooltips and subtle dotted underlines on table headers / badges.
 */
export const METRIC_GLOSSARY: Record<string, string> = {
  trade_value: 'Expected net present surplus over remaining club-controlled seasons (On-field Production Value minus Contract/Arb Cost).',
  trade_value_p10: '10th percentile surplus floor across 1,000 Monte Carlo career paths — highlights the safest, lowest-downside assets.',
  trade_value_p90: '90th percentile surplus ceiling across 1,000 Monte Carlo career paths — highlights the highest-upside breakout potential.',
  p10_p90: '10th to 90th percentile surplus range across Monte Carlo career simulations.',
  control_war: 'Projected total WAR over remaining club-controlled years.',
  years_control: 'Remaining seasons of club control (pre-arb, arbitration, guaranteed contract, or expected club options).',
  control_through: 'Final projected season under club control before free agency.',
  control_production_value: 'Present-value, risk-adjusted on-field production value across remaining club control (Prod Value minus Contract Cost equals Trade Value, before any rookie prospect blend).',
  control_salary_cost: 'Present-value expected salary, arbitration, buyout, or contract cost across remaining club control.',
  production_value: 'Effective present-value, risk-adjusted on-field production value for this season (matches Trade Value).',
  raw_production_value: 'Nominal single-season open-market value of projected WAR before injury/durability, option, discounting, or risk adjustments.',
  raw_salary_cost: 'Nominal contracted or projected arbitration salary for this season before present-value discounting or option probabilities.',
  tv_durability_adj: 'Adjustment for pitcher arm-injury/attrition survival (Markov hazard) and non-guaranteed playing-time washout across simulated paths.',
  tv_variance_opt_adj: 'Impact of convex star upside (Sattinger scarcity curve), Empirical Bayes youth prior, and contract optionality (opt-outs, club options, non-tender probabilities).',
  tv_discount_adj: 'Present-value time discounting (8%/yr baseline + epistemic uncertainty spread for unproven players) converting future dollars to today.',
  tv_risk_adj: 'Certainty-equivalent downside risk adjustment reflecting GM aversion to downside contract volatility (semideviation).',
  tv_prospect_adj: 'Rookie pedigree smoothing blending freshly debuted prospects (<150 PA / <39 IP) with their pre-debut FV / Top-100 scouting valuation.',
  salary_cost: 'Effective present-value expected salary or arbitration cost for this season.',
  annual_surplus: 'Effective single-season net value (Effective Production Value minus Effective Contract Cost); sums to Trade Value.',
  fv: 'Future Value scouting grade on the 20–80 baseball scale (50 = MLB average regular).',
  top_100: 'Consensus Top-100 overall prospect rank.',
  org_rank: 'Prospect rank within their MLB organization.',
  wrc_plus: 'Weighted Runs Created Plus — park- and league-adjusted hitting where 100 is MLB average.',
  woba: 'Weighted On-Base Average — overall offensive value per plate appearance.',
  fip: 'Fielding Independent Pitching — ERA estimator based on K, BB, HBP, and HR.',
  bsr: 'Base Running Runs above average (stolen bases, extra bases taken, avoiding GIDP).',
  def_value: 'Defensive Runs above average including positional adjustment.',
  consolidation: 'Roster Consolidation Discount (Package Gamma): trading multiple mid-tier pieces for one star incurs 40-man roster & opportunity cost.',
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
