import React, { useState, useEffect } from 'react';
import { FaChevronDown } from 'react-icons/fa';

const SectionCard = ({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) => (
  <details
    className="group border border-gray-200 rounded-md bg-white overflow-hidden shadow-card"
    open={defaultOpen}
  >
    <summary className="cursor-pointer px-5 py-3.5 font-bold text-gray-900 font-display flex justify-between items-center bg-gray-50/80 hover:bg-gray-100/70 transition-colors list-none [&::-webkit-details-marker]:hidden">
      <span className="text-sm uppercase tracking-wide">{title}</span>
      <FaChevronDown className="h-3.5 w-3.5 text-gray-400 group-open:rotate-180 transition-transform duration-200" />
    </summary>
    <div className="p-5 space-y-3.5 text-sm text-gray-700 leading-relaxed border-t border-gray-200">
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

const About = () => {
  useEffect(() => {
    document.title = 'Methodology & Contact | BaseballValues';
  }, []);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-4">
      <div className="mb-6">
        <h1 className="font-display text-2xl font-bold text-gray-900 tracking-tight mb-1.5">
          Methodology &amp; Documentation
        </h1>
        <p className="text-xs text-gray-500 leading-relaxed max-w-2xl">
          How BaseballValues forecasts multi-year MLB player performance, prices contract options and arbitration paths, and evaluates trade packages.
        </p>
      </div>

      <SectionCard title="1. Causal Kalman State-Space Projections" defaultOpen>
        <p>
          Rather than relying solely on fixed 3-year weighted averages, BaseballValues models each player&apos;s underlying true talent using a state-space <strong>Causal Kalman Filter</strong> over an 8-stat offensive DAG and Statcast process indicators.
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-xs text-gray-600">
          <li>
            <strong>Skill-specific signal-to-noise:</strong> High-stabilization skills (strikeout rate, walk rate, exit velocity, barrel rate, pitch velocity/movement, swinging-strike rate) update rapidly, while noisy surface outcomes (BABIP, HR/FB, ERA) shrink toward Statcast-informed priors (<code>xwOBA</code>, <code>xERA</code>, batted-ball quality).
          </li>
          <li>
            <strong>Role &amp; workload modeling:</strong> Playing time and starter/reliever roles account for durability track records, single-injury recovery protection, catcher workload caps, and empirical role survival curves across a 15-year horizon.
          </li>
          <li>
            <strong>Park &amp; defensive context:</strong> Hitting, baserunning, and Statcast fielding run values (<code>OAA</code>, framing, arm value) are park-neutralized and aged along position-specific curves.
          </li>
        </ul>
      </SectionCard>

      <SectionCard title="2. Contract Surplus & Monte Carlo Option Valuation" defaultOpen>
        <p>
          A player&apos;s trade value represents the expected net present surplus generated over their remaining club-controlled seasons — projected on-field value minus contractual or arbitration obligations.
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-xs text-gray-600">
          <li>
            <strong>Sattinger-Rosen scarcity pricing:</strong> Roster spots are scarce, so elite regulars and frontline starters carry strictly convex marginal value above a roster hurdle. Both batters and starting pitchers are priced via a Sattinger-Rosen scarcity-assignment equilibrium anchored to 30-club payrolls, with future $/WAR inflating alongside league revenue growth and discounted to present value.
          </li>
          <li>
            <strong>Path-dependent Monte Carlo simulation:</strong> Every controlled player is simulated across thousands of correlated career trajectories (<code>P10</code>&ndash;<code>P90</code> bands). Along each path, arbitration raises scale dynamically with cumulative performance, non-profitable arb years are non-tendered, club options are exercised only when positive-EV, and player opt-outs trigger when open-market value exceeds remaining guaranteed money.
          </li>
          <li>
            <strong>Deferrals &amp; CBT accounting:</strong> Heavily deferred contracts are valued at their CBA Article XVI present-value luxury-tax escrow obligation rather than nominal cash payout dates.
          </li>
        </ul>
      </SectionCard>

      <SectionCard title="3. Prospect Valuations & Rookie Blending">
        <p>
          Pre-debut prospects combine consensus scouting Future Value (<code>20&ndash;80 FV</code>) and tool grades with age-relative Minor League production across <code>AAA</code> through <code>Complex</code> levels. As rookies accumulate MLB plate appearances or innings, their valuation transitions smoothly from scouting priors into the MLB Kalman state-space filter.
        </p>
      </SectionCard>

      <SectionCard title="4. Trade Package Consolidation">
        <p>
          In the Trade Simulator, trading one elite star for four mid-tier assets applies a 40-man roster consolidation adjustment (<code>Package Gamma</code>). Because an acquiring club must clear roster spots and absorb opportunity cost at those positions, multi-asset packages are evaluated on consolidated net impact rather than naive linear sums alone. Cash considerations and salary retention shift net surplus 1:1.
        </p>
      </SectionCard>

      <SectionCard title="5. Data Pipeline">
        <p>
          Rosters, MLB &amp; MiLB seasonal statistics, Statcast batted-ball and arsenal leaderboards, MLB trade logs, and 30-club Spotrac contract matrices (salaries, buyouts, options, arbitration status, and CBT figures) are ingested and reconciled via a cross-platform MLBAM / FanGraphs ID crosswalk.
        </p>
      </SectionCard>

      <SectionCard title="Contact & Feedback" defaultOpen>
        <p className="text-xs text-gray-500">
          Spot a contract option discrepancy, an ID mismatch, or have a question about a player&apos;s projection? Send a note below.
        </p>
        <FeedbackForm />
      </SectionCard>
    </div>
  );
};

export default About;
