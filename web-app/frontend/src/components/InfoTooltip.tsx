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
  control_production_value: 'Present value of projected on-field production over club control using convex scarcity pricing.',
  control_salary_cost: 'Present value of projected salary, arbitration, buyout, or luxury-tax contract obligations.',
  production_value: 'Single-season projected on-field dollar value under convex scarcity pricing.',
  salary_cost: 'Single-season projected salary or arbitration cost.',
  annual_surplus: 'Single-season surplus (Production Value minus Salary Cost).',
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
