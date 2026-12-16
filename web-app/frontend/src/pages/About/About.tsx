import React, { useState, useEffect } from 'react';
import { FaChevronDown, FaGithub, FaExternalLinkAlt } from 'react-icons/fa';

const SectionCard = ({
  title,
  subtitle,
  defaultOpen = false,
  children,
}: {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) => (
  <details
    className="group border border-gray-200 rounded-md bg-white overflow-hidden shadow-card"
    open={defaultOpen}
  >
    <summary className="cursor-pointer px-5 py-3.5 font-bold text-gray-900 font-display flex justify-between items-center bg-gray-50/80 hover:bg-gray-100/70 transition-colors list-none [&::-webkit-details-marker]:hidden">
      <div>
        <span className="text-sm uppercase tracking-wide">{title}</span>
        {subtitle && (
          <p className="text-[11px] font-sans font-normal text-gray-500 mt-0.5">{subtitle}</p>
        )}
      </div>
      <FaChevronDown className="h-3.5 w-3.5 text-gray-400 shrink-0 ml-3 group-open:rotate-180 transition-transform duration-200" />
    </summary>
    <div className="p-5 space-y-3.5 text-sm text-gray-700 leading-relaxed border-t border-gray-200">
      {children}
    </div>
  </details>
);

const FaqItem = ({ question, children }: { question: string; children: React.ReactNode }) => (
  <details className="group border border-gray-200/90 rounded bg-gray-50/40 overflow-hidden">
    <summary className="cursor-pointer px-4 py-3 text-xs font-semibold text-gray-900 flex justify-between items-center hover:bg-gray-100/60 transition-colors list-none [&::-webkit-details-marker]:hidden">
      <span>{question}</span>
      <FaChevronDown className="h-3 w-3 text-gray-400 shrink-0 ml-3 group-open:rotate-180 transition-transform duration-200" />
    </summary>
    <div className="px-4 pb-3.5 pt-2 text-xs text-gray-600 leading-relaxed border-t border-gray-200/70 bg-white space-y-2">
      {children}
    </div>
  </details>
);

type FeedbackStatus = 'idle' | 'submitting' | 'success' | 'error';

const FeedbackForm = () => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [category, setCategory] = useState('general');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<FeedbackStatus>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async () => {
    if (!message.trim()) return;
    setStatus('submitting');
    setErrorMsg('');

    try {
      const res = await fetch('https://formspree.io/f/mbdezljq', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ name, email, category, message }),
      });

      if (res.ok) {
        setStatus('success');
        setName('');
        setEmail('');
        setCategory('general');
        setMessage('');
      } else {
        const data = await res.json();
        setErrorMsg(data?.errors?.[0]?.message ?? 'Something went wrong. Please try again.');
        setStatus('error');
      }
    } catch {
      setErrorMsg('Network error. Please check your connection and try again.');
      setStatus('error');
    }
  };

  if (status === 'success') {
    return (
      <div className="rounded border border-emerald-200 bg-emerald-50 p-4 text-center">
        <p className="text-emerald-800 font-medium text-xs">
          Thanks for the note — feedback is reviewed regularly.
        </p>
        <button
          onClick={() => setStatus('idle')}
          className="mt-2 text-xs text-emerald-700 underline underline-offset-2 hover:text-emerald-900"
        >
          Send another message
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-gray-500 mb-1">Name (optional)</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            className="w-full rounded border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-900 placeholder-gray-400 focus:border-gray-400 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-gray-500 mb-1">Email (optional)</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full rounded border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-900 placeholder-gray-400 focus:border-gray-400 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-gray-500 mb-1">Topic</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-900 focus:border-gray-400 focus:outline-none"
          >
            <option value="general">General feedback</option>
            <option value="trade-values">Player / contract valuation</option>
            <option value="projections">Projection system</option>
            <option value="bug">Data or UI issue</option>
            <option value="feature">Feature suggestion</option>
          </select>
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-medium text-gray-500 mb-1">
          Message <span className="text-gray-400">(required)</span>
        </label>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={4}
          placeholder="Specific contract questions, players that look mispriced, or methodology notes..."
          className="w-full rounded border border-gray-200 bg-white px-3 py-2 text-xs text-gray-900 placeholder-gray-400 focus:border-gray-400 focus:outline-none resize-none"
        />
      </div>

      {status === 'error' && <p className="text-xs text-red-600">{errorMsg}</p>}

      <button
        onClick={handleSubmit}
        disabled={status === 'submitting' || !message.trim()}
        className="px-4 py-1.5 rounded bg-navy-700 hover:bg-navy-800 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors text-white text-xs font-semibold"
      >
        {status === 'submitting' ? 'Sending…' : 'Submit Feedback'}
      </button>
    </div>
  );
};

const PIPELINE_STEPS = [
  {
    num: '01',
    title: 'Talent Projections',
    desc: 'Era-neutral Student-t Kalman filter, Causal Ridge DAG, and 50/50 Ridge + GBDT MiLB ensemble.',
  },
  {
    num: '02',
    title: 'Playing Time & fWAR',
    desc: 'Individualized PA/IP, injury-aware position profiles, reliability-shrunk FRV/BsR, and park-neutral fWAR.',
  },
  {
    num: '03',
    title: 'Market Scarcity Pricing',
    desc: 'Sattinger-Rosen convex curves with asymmetric hedonic W_econ, SP FIP kicker, and two-way slot bonus.',
  },
  {
    num: '04',
    title: '1,000-Path Monte Carlo',
    desc: 'Empirical permanent variance, FV Boom/Bust tails, dynamic Arb, non-tenders, options, and opt-outs.',
  },
];

const About = () => {
  useEffect(() => {
    document.title = 'Methodology & Documentation | BaseballValues';
  }, []);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 pb-4 border-b border-gray-200">
        <div>
          <h1 className="font-display text-2xl font-bold text-gray-900 tracking-tight mb-1">
            Methodology &amp; Documentation
          </h1>
          <p className="text-xs text-gray-500 leading-relaxed max-w-2xl">
            How BaseballValues forecasts 15-year MLB performance, prices free-agent scarcity, and simulates contracts, options, and risk across 1,000 career paths.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <a
            href="https://github.com/nielsjsc/LSTMLB"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-navy-700 hover:bg-navy-800 text-white text-xs font-semibold transition-colors"
          >
            <FaGithub className="h-3.5 w-3.5" />
            <span>Open Source on GitHub</span>
          </a>
          <a
            href="https://github.com/nielsjsc/LSTMLB/blob/main/docs/methodology.md"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold transition-colors"
          >
            <span>Full Math Spec</span>
            <FaExternalLinkAlt className="h-2.5 w-2.5 text-gray-400" />
          </a>
        </div>
      </div>

      {/* Tier 1: Executive Overview (60-Second Read) */}
      <div className="rounded-md border border-gray-200 bg-white shadow-card p-5 space-y-4">
        <div className="space-y-2">
          <div className="text-[11px] font-mono uppercase tracking-wider text-navy-700 font-semibold">
            60-Second Overview
          </div>
          <p className="text-sm text-gray-800 leading-relaxed">
            <strong>Trade Value</strong> is the expected net present surplus a club receives over a player&apos;s remaining years of team control — projected open-market value of on-field production minus remaining salary or arbitration cost, plus a smooth prospect-value blend for recent debutants. Every player&apos;s page reconciles to within <strong>$1</strong>:
          </p>
          <div className="rounded bg-gray-50 border border-gray-200/80 px-3.5 py-2 font-mono text-xs text-gray-800 overflow-x-auto">
            Trade Value = PV(On-Field Production) &minus; PV(Salary / Arb) + Prospect Blend
          </div>
          <p className="text-xs text-gray-600 leading-relaxed">
            Because baseball careers are uncertain and skewed, we simulate <strong>1,000 correlated career trajectories</strong> per player and report four numbers: <strong>Expected</strong> (risk-adjusted mean surplus), <strong>P10</strong> (downside floor), <strong>P50</strong> (median outcome), and <strong>P90</strong> (90th-percentile breakout ceiling).
          </p>
        </div>

        {/* 4-Step Visual Pipeline */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          {PIPELINE_STEPS.map((step) => (
            <div
              key={step.num}
              className="rounded border border-gray-200 bg-gray-50/60 p-3 flex flex-col justify-between"
            >
              <div>
                <div className="font-mono text-[11px] font-semibold text-brand-500 mb-1">
                  STEP {step.num}
                </div>
                <div className="font-display text-xs font-bold text-gray-900 mb-1">
                  {step.title}
                </div>
                <p className="text-[11px] text-gray-600 leading-snug">{step.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Tier 2: Deep-Dive Sections */}
      <div className="space-y-3">
        <SectionCard
          title="1. Projection Engine"
          subtitle="Causal Kalman Filter, Ridge DAG, MiLB GBDT Ensemble & Injury-Aware Position Profiles"
          defaultOpen
        >
          <p className="text-xs text-gray-700 leading-relaxed">
            BaseballValues forecasts 15-year stat lines without black-box neural networks (which overfit noisy baseball rates). Instead, batting and pitching talent are filtered through an era-neutral <strong>Student-t Robust Kalman Filter</strong> coupled to a <strong>Causal Ridge DAG</strong>, while fielding and baserunning use reliability-shrunk Marcel models.
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-xs text-gray-600">
            <li>
              <strong>Era &amp; park neutralization:</strong> Every historical season is centered against its league-year environment. Park-distorted surface rates (<code>ISO</code>, <code>BABIP</code>, <code>HR/FB</code>) are neutralized upstream using Savant residual park factors (including Sutter Health Park <code>ATH = 109</code> and Coors Field <code>COL = 112</code>).
            </li>
            <li>
              <strong>Fay-Herriot scouting priors &amp; Student-t damping:</strong> Every player initializes from a hierarchical prior conditioned on peak scouting <code>FV</code> and debut age. Established players use Student-t robust updates (floored at <code>&ge; 1.0&times;</code> measurement noise), while 1-season rookies carry a <code>1.55&times;</code> variance floor so single-season surges/slumps regress realistically. Verified physical regime shifts (<code>SP &harr; RP</code> transitions or <code>+1.5 mph</code> fastball jumps) reset filter variance so genuine breakouts aren&apos;t suppressed.
            </li>
            <li>
              <strong>Causal Ridge DAG &amp; stabilization floors:</strong> High-signal Statcast process metrics (<code>K%</code>, <code>BB%</code>, <code>EV50</code>, <code>xISO</code>, <code>Stuff</code>, <code>SwStr%</code>) predict noisier surface outcomes with strict stabilization floors (<code>BABIP &ge; 950 PA</code>, <code>LD% &ge; 700 PA</code>, <code>xBABIP &ge; 700 PA</code>). Multi-year rollouts revert toward each player&apos;s youth-aware prior via epistemic persistence <code>&kappa;</code> (faster reversion for low-sample <code>FV &le; 45</code> hitters).
            </li>
            <li>
              <strong>MiLB-to-MLB translation ensemble:</strong> For hitters under <code>600 PA</code> and pitchers under <code>150 IP</code>, projections blend with a strictly causal 50/50 <strong>Ridge + Monotonic HistGradientBoosting</strong> model trained on 2014–2025 upper-MiLB-to-MLB transitions (level-adjusted <code>AAA / AA / A+</code> rates plus age-to-level).
            </li>
            <li>
              <strong>Fielding, baserunning &amp; injury-aware position profiles:</strong> Statcast fielding run values (<code>OAA</code>, framing, arm, blocking) apply out-of-sample reliability shrinkage plus an extra <code>0.65&times;</code> multiplier for 1-season rookies. Position splits use fielding games played (<code>G</code>, not just <code>GS</code>) to avoid misclassifying defensive replacements as DH, and regress temporary IL-season DH spikes back toward healthy defensive shares for young non-C/1B/DH defenders (<code>Age &le; 26.5</code>).
            </li>
            <li>
              <strong>Individualized playing time:</strong> Projected <code>PA</code> and <code>IP</code> combine 3-year revealed usage, durability recovery, catcher workload rules, and 1-season rookie ceilings (<code>515 PA</code> for <code>FV &le; 45</code> / unranked; <code>635 PA</code> general) without artificial league-wide caps.
            </li>
          </ul>
        </SectionCard>

        <SectionCard
          title="2. Market Pricing (Sattinger-Rosen Scarcity Curves)"
          subtitle="Why linear $/WAR breaks down, asymmetric W_econ, SP ace kicker & two-way roster bonus"
        >
          <p className="text-xs text-gray-700 leading-relaxed">
            A 26-man MLB roster has a fixed number of lineup spots and rotation slots. Paying a flat <code>$9M/WAR</code> implies five 1-WAR players equal one 5-WAR superstar — which real MLB free agency strongly rejects. BaseballValues prices talent using a <strong>Sattinger-Rosen scarcity-assignment equilibrium</strong> anchored to 30-club payrolls, with <code>4.0%</code> annual salary inflation.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-[11px] text-gray-500 uppercase">
                  <th className="py-2 px-3 font-semibold">Role</th>
                  <th className="py-2 px-3 font-semibold">Roster Hurdle</th>
                  <th className="py-2 px-3 font-semibold">Curve Parameters</th>
                  <th className="py-2 px-3 font-semibold">Special Adjustments</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-gray-700">
                <tr>
                  <td className="py-2 px-3 font-semibold">Batters</td>
                  <td className="py-2 px-3 font-mono">1.15 WAR</td>
                  <td className="py-2 px-3 font-mono">Base $11.2M · &gamma; = 1.15</td>
                  <td className="py-2 px-3">Asymmetric hedonic <code>W_econ</code></td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-semibold">Starting Pitchers</td>
                  <td className="py-2 px-3 font-mono">1.15 WAR</td>
                  <td className="py-2 px-3 font-mono">Base $10.5M · &gamma; = 1.13</td>
                  <td className="py-2 px-3">Ace FIP kicker (<code>$1.55M</code> per run below <code>4.05 FIP</code>)</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-semibold">Relief Pitchers</td>
                  <td className="py-2 px-3 font-mono">0.60 WAR</td>
                  <td className="py-2 px-3 font-mono">Rate $10.5M · Closer &beta; = 1.25</td>
                  <td className="py-2 px-3">Sub-<code>3.68 FIP</code> dominance bonus + closer convexity above <code>0.85 WAR</code></td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-semibold">Two-Way (SP/DH)</td>
                  <td className="py-2 px-3 font-mono">1.15 &rarr; 0.40 WAR</td>
                  <td className="py-2 px-3 font-mono">max(Batter, SP) curve</td>
                  <td className="py-2 px-3">Smooth <code>0.75 WAR</code> roster-slot reduction for saving an active roster spot</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-600 leading-relaxed">
            <strong>Asymmetric Hedonic <code>W_econ</code>:</strong> Open-market contracts pay full freight for offense and penalize bad defense/DHs in full, while paying less than 100% for glove-only value. We therefore price batters on <code>W_econ = Off + 0.78&middot;max(Pos, 0) + 1.0&middot;min(Pos, 0) + 0.55&middot;max(Fld, 0) + 1.0&middot;min(Fld, 0)</code> — never shrinking negative positional or defensive penalties.
          </p>
        </SectionCard>

        <SectionCard
          title="3. 1,000-Path Monte Carlo & Risk Pricing"
          subtitle="Empirical permanent variance, FV Boom/Bust tails, exact Martingale alignment & dynamic options"
        >
          <p className="text-xs text-gray-700 leading-relaxed">
            Every club-controlled player is simulated across <strong>1,000 deterministic career paths</strong> (<code>SEED = 42</code>). Displayed projected WAR and simulated expected WAR are strictly aligned — there are no hidden mean overwrites.
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-xs text-gray-600">
            <li>
              <strong>Empirical permanent vs. transitory variance:</strong> Measured directly from 2015–2026 multi-year intraclass correlations, permanent talent share <code>w_perm</code> is <code>0.54</code> for Batters (tapering to <code>0.44</code> past age 28), <code>0.50</code> for SPs (tapering to <code>0.46</code>), and <code>0.336</code> for RPs, paired with an <code>AR(1)</code> transitory shock (<code>&rho; = 0.75</code>).
            </li>
            <li>
              <strong>Probabilistic <code>FV &ge; 55</code> Boom/Regular/Bust mixture:</strong> Young unproven high-pedigree players (<code>Age &le; 24</code>, <code>FV &ge; 55</code>) draw probabilistically per path from a zero-mean-centered 3-regime mixture (up to <code>23%</code> breakout / <code>20%</code> bust at <code>FV 65</code>), tapered smoothly off the mixture as baseline WAR approaches <code>5+ WAR</code>. Exact vectorized Newton-Raphson Martingale shifts guarantee <code>E[max(m + Z, 0)] == &mu;+</code>. Low-FV (<code>&le; 52.5</code>) unproven players stay on the split-normal with empirically grounded downside skew.
            </li>
            <li>
              <strong>Endogenous washout (<code>0.0&times;</code>):</strong> Non-guaranteed pre-arb/unproven paths that post two consecutive below-threshold seasons lose playing time permanently (terminal demotion/DFA).
            </li>
            <li>
              <strong>Non-anticipative contracts, Arb &amp; options:</strong> Along each path, future arbitration raises scale dynamically with cumulative simulated value; unprofitable Arb years are non-tendered; team options are exercised only when positive-EV vs. buyout; and player opt-outs trigger whenever remaining open-market value exceeds remaining guaranteed salary. Deferred contracts use CBA Article XVI luxury-tax escrow obligations.
            </li>
            <li>
              <strong>Discounting, risk aversion &amp; debut blending:</strong> Risky production and non-tenderable Arb cash flows discount at <code>7.0%</code>, while guaranteed contract obligations discount at <code>5.5%</code>. Mild certainty-equivalent downside risk aversion scales smoothly from <code>&lambda; = 0.04</code> (proven veterans) to <code>0.14</code> (unproven rookies). Recent debutants blend linearly from prospect list value into pure MLB Monte Carlo over <code>375 PA</code> (Batters), <code>90 IP</code> (SPs), or <code>40 IP</code> (RPs).
            </li>
          </ul>
        </SectionCard>

        <SectionCard
          title="4. Pre-Debut Prospect Valuations"
          subtitle="Closed-form FV × Rank × Role × ETA × MiLB Age-Performance + zero-inflated lognormal quantiles"
        >
          <p className="text-xs text-gray-700 leading-relaxed">
            Pre-debut prospects are valued via a closed-form model combining scouting Future Value (<code>35&ndash;70 FV</code>), Top-100 rank premium, hitter/pitcher attrition split, ETA discounting, and age-relative Minor League performance across <code>AAA</code> through <code>Complex</code> levels.
          </p>
          <p className="text-xs text-gray-600 leading-relaxed">
            Because prospect careers are heavily right-skewed with meaningful zero-value bust probability, we compute <strong>P10</strong>, <strong>P50</strong>, and <strong>P90</strong> from an exact mean-preserving <strong>zero-inflated lognormal</strong> distribution calibrated to historical bust rates by FV tier — ensuring the displayed Expected value equals the exact analytical mean of the distribution.
          </p>
        </SectionCard>

        <SectionCard
          title="5. Trade Package Consolidation & Data Pipeline"
          subtitle="40-man roster consolidation (Package Gamma) & pure MLBAM data ingestion"
        >
          <ul className="list-disc pl-5 space-y-1.5 text-xs text-gray-600">
            <li>
              <strong>Trade Package Consolidation:</strong> In the Trade Simulator, packaging multiple mid-tier assets for one star incurs a 40-man roster consolidation adjustment (<code>Package Gamma = 1.45</code>) reflecting the opportunity cost of clearing active roster spots. Cash considerations and salary retention shift net surplus 1:1.
            </li>
            <li>
              <strong>Data Pipeline:</strong> Powered directly by the MLB Stats API (rosters, MLB &amp; MiLB seasonal stats, transaction/trade logs), Baseball Savant (Statcast batted-ball, pitch-arsenal, OAA, framing, and residual park factors), and 30-club Spotrac contract matrices (salaries, options, buyouts, arbitration status, and CBT figures), unified natively on <code>mlbam_id</code>.
            </li>
          </ul>
        </SectionCard>
      </div>

      {/* FAQ: How to Read the Rankings */}
      <div className="rounded-md border border-gray-200 bg-white shadow-card p-5 space-y-3">
        <div>
          <h2 className="font-display text-base font-bold text-gray-900">
            How to Read the Rankings (FAQ)
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Quick answers to the most common questions about Trade Value rankings and player pages.
          </p>
        </div>

        <div className="space-y-2">
          <FaqItem question="Why can a superstar on a mega-contract (like Juan Soto) have negative Trade Value?">
            <p>
              Trade Value measures <strong>surplus</strong> — projected on-field production minus remaining guaranteed salary — not raw talent. Even an elite hitter projected for 30+ WAR over the rest of a 12-to-15-year deal can carry negative surplus if the guaranteed salary commitment in his mid-to-late 30s (discounted at a safer <code>5.5%</code> rate) exceeds his risk-discounted late-career production (discounted at <code>7.0%</code>). Negative Trade Value means the club would have to include cash or prospects to move the entire contract as-is.
            </p>
          </FaqItem>

          <FaqItem question="Why do young stars have such wide P10 to P90 ranges?">
            <p>
              Because multi-year outcomes compound. Our 2015–2026 empirical study found that roughly half of annual WAR variance is <strong>permanent true-talent uncertainty</strong> (<code>w_perm = 0.54</code> for batters, <code>0.50</code> for SPs). Over 6–8 years of team control, a young star who breaks out to a 6-WAR perennial All-Star generates hundreds of millions on our convex Sattinger-Rosen curve (<code>P90</code>), while a player on a guaranteed extension who stalls at 1–2 WAR can turn negative (<code>P10</code>).
            </p>
          </FaqItem>

          <FaqItem question="Why are player opt-outs (like Bobby Witt Jr.'s 2031 opt-out) priced asymmetrically?">
            <p>
              A player opt-out is a one-sided option owned by the player, not the team. In the <code>~98%</code> of simulated paths where Bobby Witt Jr. stays elite through 2030, he opts out to re-enter free agency — capping the Royals&apos; upside at 4 years (2027–2030). In the small downside tail where injury or decline makes his remaining guarantee exceed his market value, he opts <em>in</em>, leaving the club holding the downside. That asymmetry is priced path-by-path inside the Monte Carlo engine.
            </p>
          </FaqItem>

          <FaqItem question="Why don't projected WAR and Trade Value rank identically?">
            <p>
              Four drivers separate Trade Value from single-year or total WAR: (1) <strong>Years of control</strong> (a 3.5-WAR player with 6 cheap years beats a 5-WAR rental); (2) <strong>Contract &amp; arbitration cost</strong>; (3) <strong>Asymmetric <code>W_econ</code></strong> (offense is rewarded at <code>1.0&times;</code> while positive fielding is priced at <code>0.55&times;</code>); and (4) <strong>Convexity &amp; upside skew</strong> (higher-ceiling players benefit disproportionately from Sattinger-Rosen scarcity pricing).
            </p>
          </FaqItem>
        </div>
      </div>

      {/* Contact & Feedback */}
      <SectionCard title="Contact & Feedback" defaultOpen>
        <p className="text-xs text-gray-500">
          Spot a contract option discrepancy, a player that looks mispriced, or have a methodology question? Send a note below.
        </p>
        <FeedbackForm />
      </SectionCard>
    </div>
  );
};

export default About;
