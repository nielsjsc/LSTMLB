import { useState, useEffect } from 'react';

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
        <p className="text-emerald-800 font-medium text-sm">
          Thanks for the note — feedback is reviewed regularly.
        </p>
        <button
          onClick={() => setStatus('idle')}
          className="mt-2 text-xs text-gain underline underline-offset-2 hover:text-emerald-900"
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
          <label className="block text-xs font-medium text-slate-600 mb-1">Name (optional)</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:border-navy-700 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Email (optional)</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:border-navy-700 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Topic</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-navy-700 focus:outline-none"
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
        <label className="block text-xs font-medium text-slate-600 mb-1">
          Message <span className="text-slate-400">(required)</span>
        </label>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={4}
          placeholder="Specific contract questions, players that look mispriced, or methodology notes..."
          className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-navy-700 focus:outline-none resize-none"
        />
      </div>

      {status === 'error' && <p className="text-xs text-loss">{errorMsg}</p>}

      <button
        onClick={handleSubmit}
        disabled={status === 'submitting' || !message.trim()}
        className="px-4 py-1.5 rounded bg-navy-700 hover:bg-navy-800 disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors text-white text-xs font-semibold"
      >
        {status === 'submitting' ? 'Sending…' : 'Submit Feedback'}
      </button>
    </div>
  );
};

const SECTIONS = [
  { id: 'overview', label: 'Intro' },
  { id: 'projections', label: 'Projections' },
  { id: 'market-value', label: 'Market Value' },
  { id: 'monte-carlo', label: 'Contracts & Risk' },
  { id: 'prospects', label: 'Prospects' },
  { id: 'simulator', label: 'Trade Simulator' },
  { id: 'past-trades', label: 'Past Trades' },
  { id: 'accuracy', label: 'Accuracy' },
  { id: 'sources', label: 'Sources & Limits' },
  { id: 'contact', label: 'Contact' },
];

const About = () => {
  useEffect(() => {
    document.title = 'Methodology | BaseballValues';
  }, []);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8">
      {/* Library-style Section Jump Bar */}
      <nav
        aria-label="Methodology sections"
        className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs font-medium text-navy-700 border-b border-slate-200 pb-3 mb-6"
      >
        {SECTIONS.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            className="hover:text-brand-500 hover:underline underline-offset-2 transition-colors"
          >
            {s.label}
          </a>
        ))}
        <a
          href="https://github.com/nielsjsc/LSTMLB/blob/main/docs/methodology.md"
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto text-slate-500 hover:text-navy-700 hover:underline underline-offset-2"
        >
          Full Math Spec (GitHub) &rarr;
        </a>
      </nav>

      {/* Article Header */}
      <article className="space-y-8 text-[15px] text-slate-800 leading-[1.75]">
        <header id="overview" className="scroll-mt-20 space-y-2 border-b border-slate-200 pb-5">
          <h1 className="font-display text-3xl font-bold text-slate-900 tracking-tight">
            Trade Value &amp; Projections
          </h1>
          <p className="text-xs text-slate-500">
            BaseballValues Methodology &middot; Last Updated: December 2026 (2026 ROS Cutoff) &middot;{' '}
            <a
              href="https://github.com/nielsjsc/LSTMLB/blob/main/docs/methodology.md"
              target="_blank"
              rel="noopener noreferrer"
              className="text-navy-700 hover:underline"
            >
              Technical Reference (GitHub)
            </a>
          </p>
        </header>

        {/* Intro */}
        <section className="space-y-4">
          <p>
            <strong>Trade Value</strong> is a single-number estimate of how much surplus value an MLB player&apos;s contract is worth on the open trade market. It is built on a simple concept: a player&apos;s value in a trade is not just how good they are, but how much on-field production they are expected to deliver <em>above</em> what their team has to pay them over the years they remain under club control.
          </p>
          <p>
            You can think of it like a house with a mortgage. A five-win superstar earning $45 million a year is a wonderful baseball player, but if teams can buy five wins in free agency for roughly $45 million, his contract carries very little surplus. Meanwhile, a three-win shortstop making the league minimum for the next three seasons generates tens of millions of dollars of value every year, because his team gets star-level production at a fraction of the market rate.
          </p>
          <p>
            On BaseballValues, every player&apos;s Trade Value reconciles to within $1 of their projected on-field value minus their projected salary or arbitration cost (plus a smooth prospect blend for recent debutants):
          </p>
          <pre className="bg-slate-50 border border-slate-200 rounded px-4 py-3 font-mono text-xs sm:text-sm text-slate-900 overflow-x-auto">
            Trade Value = PV(On-Field Production) &minus; PV(Salary / Arb) + Prospect Blend
          </pre>
          <p>
            Because baseball careers are uncertain, we do not just compute one point estimate. Every player is simulated across 1,000 correlated career trajectories so you can see their <strong>Expected</strong> value alongside their <strong>P10</strong> (downside floor), <strong>P50</strong> (median outcome), and <strong>P90</strong> (90th-percentile breakout ceiling).
          </p>
        </section>

        {/* Projections */}
        <section id="projections" className="scroll-mt-20 space-y-4">
          <h2 className="font-display text-xl font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            How Projections Work
          </h2>
          <p>
            Before you can value a contract, you need a reliable 15-year forecast of how a player will perform. Traditional projection systems like Marcel do a great job by taking a weighted three-year average, regressing it toward league average, and applying an aging curve. That works well for established veterans, but it treats every stat the same way and has a hard time with rookies, injured players, or pitchers who suddenly add two miles per hour to their fastball.
          </p>
          <p>
            BaseballValues starts with the same baseball intuition as Marcel, then improves on it in four ways:
          </p>
          <p>
            <strong>1. Filtering signal from noise (Kalman state-space + Statcast).</strong> Not all stats stabilize at the same speed. Strikeout rate, walk rate, exit velocity, and pitch velocity tell you a lot about a player&apos;s true talent after just a couple hundred plate appearances. Batting average on balls in play (BABIP) and home run per fly ball rate are much noisier. Our state-space Kalman filter updates fast on high-signal Statcast process metrics and regresses noisy surface outcomes heavily (enforcing minimum stabilization floors of 950 PA for BABIP and 700 PA for line-drive rate and expected BABIP). Every season is centered against its league-year run environment, and park-distorted batting stats are neutralized upstream using Baseball Savant residual park factors (including Sutter Health Park for the Athletics at 109 and Coors Field at 112).
          </p>
          <p>
            <strong>2. Handling rookies and breakouts carefully.</strong> Every player initializes from a scouting prior based on their peak Future Value (FV) grade and age. When a player has only one MLB season on record, we apply a 1.55&times; measurement-noise floor so a single hot or cold rookie year does not get locked in as their permanent baseline. At the same time, if a pitcher switches roles (starter to reliever or vice versa) or adds at least 1.5 mph of velocity, the filter resets its uncertainty so genuine physical breakouts are not held back by old data. For hitters under 600 MLB PA and pitchers under 150 MLB IP, projections blend smoothly with a causal Minor League translation model trained on 2014&ndash;2025 upper-MiLB (AAA, AA, A+) transitions.
          </p>
          <p>
            <strong>3. Defense, baserunning, and injury-aware positions.</strong> Fielding projections use Statcast run values (OAA, framing, arm, and blocking) with empirically tuned reliability shrinkage, plus an extra 0.65&times; shrinkage multiplier for one-season rookies so 120 games of defense do not project as an elite glove for the next eight years. Baserunning (BsR) regresses toward a causal Statcast sprint-speed prior rather than a flat zero. Multi-position profiles blend a player&apos;s last two seasons using games fielded (G) rather than games started (GS) so defensive replacements are not mislabeled as DHs. If a young defender (age 26 or younger, non-C/1B/DH) logs a spike in DH games during an injury-shortened season, that temporary DH share regresses back toward a healthy defensive baseline rather than penalizing them for the rest of their career.
          </p>
          <p>
            <strong>4. Individualized playing time.</strong> Projected PA and IP combine three-year playing-time history with skill-earned usage (incorporating a 0.50&times; run-equivalent glove and baserunning adjustment, clamped to &plusmn;15 wRC+ points), injury-recovery protection, post-debut Triple-A demotion guards, and catcher workload rules. One-season rookies are capped at 635 PA (515 PA for unranked or FV &le; 45 rookies) until they prove everyday durability in year two.
          </p>
        </section>

        {/* Market Value */}
        <section id="market-value" className="scroll-mt-20 space-y-4">
          <h2 className="font-display text-xl font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            Why Linear $/WAR Breaks Down (Market Pricing)
          </h2>
          <p>
            A common shortcut in baseball analysis is to multiply projected WAR by a flat number like $9 million per win. It is easy to do on a napkin, and for a solid 2.5-WAR regular it gets you in the right ballpark. Where it breaks down is at the extremes.
          </p>
          <p>
            A major league roster only has 26 active spots. Five 1-WAR players do not equal one 5-WAR superstar, because you cannot put five people in the same spot in the batting order. In real MLB free agency, teams pay a steep scarcity premium for stars who pack four, five, or seven wins into a single roster spot, while paying very little for replacement-adjacent depth.
          </p>
          <p>
            To reflect how clubs actually spend, BaseballValues prices batters, starting pitchers, and relievers using a smooth, revenue-neutral <strong>analytical <code>softplus</code> Contender S-Curve</strong> (with 4.0% annual salary inflation). Replacement-adjacent depth earns a modest floor ($1.4M&ndash;$3.8M/WAR), marginal value ramps steeply across the playoff-leverage zone, and top-end marginal rates taper smoothly so elite seasons stay grounded in MLB free-agent reality:
          </p>
          <pre className="bg-slate-50 border border-slate-200 rounded px-4 py-3 font-mono text-xs sm:text-sm text-slate-900 overflow-x-auto">
{`Batters:   m0 = $1.5M/WAR | ramp c1 = 2.50 (2.15 C), m_peak = $25.2M | taper c2 = 5.60, m_cap = $14.5M
Starters:  m0 = $3.8M/WAR | ramp c1 = 2.72, m_peak = $21.0M | taper c2 = 5.05, m_cap = $12.2M
           + Ace FIP kicker ($1.20M per run below 4.05 FIP above 2.00 WAR)
           + Swingman role blend (GS >= 10 -> SP; 4-9 GS blended by GS/10)
Relievers: Rate-weighted w_eff = max(WAR, 0) * (60 / clip(IP, 30, 95))^0.70
           m0 = $1.4M/WAR | ramp c1 = 0.58, m_peak = $20.0M | taper c2 = 1.45, m_cap = $11.5M
           + Leverage FIP kicker ($5.50M per run below 3.82 FIP, gated 0.48-0.73 w_eff)
           + Zero-mean Split-Normal Stuff upside (vFA, SwStr%, K%) for real-option closer ceiling
Two-Way:   Higher of Batter/SP S-Curve + smooth 0.75 WAR midpoint shift (pitching-only FIP kicker)`}
          </pre>
          <p>
            We also account for a well-known fact of MLB free agency: teams pay full price for offense, rarely pay 100 cents on the dollar for glove-only value (with higher positional credit for catchers), and modestly attenuate negative defensive/DH drag. Instead of pricing raw WAR for batters, we price <strong>economic WAR</strong>:
          </p>
          <pre className="bg-slate-50 border border-slate-200 rounded px-4 py-3 font-mono text-xs sm:text-sm text-slate-900 overflow-x-auto">
            W_econ = Off + (0.72 / 0.85 C) &times; max(Pos, 0) + 0.80 &times; min(Pos, 0) + 0.55 &times; max(Fld, 0) + 0.80 &times; min(Fld, 0)
          </pre>
          <p>
            Notice the asymmetry. If a player is a great defensive center fielder, their positive positional (0.72&times;) and fielding (0.55&times;) runs are discounted to match what free-agent contracts actually pay for defense, while negative positional adjustments (&minus;17.5 runs per 162 games for DH) and negative fielding retain an 0.80&times; penalty.
          </p>
        </section>

        {/* Contracts, Options & Monte Carlo */}
        <section id="monte-carlo" className="scroll-mt-20 space-y-4">
          <h2 className="font-display text-xl font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            Contracts, Options, and Simulating 1,000 Careers
          </h2>
          <p>
            Once we know what a season of production is worth, we still have to price the contract attached to it. You cannot do that accurately with a single straight-line projection, because MLB contracts are full of one-sided options: arbitration raises scale with performance, teams can non-tender struggling players, clubs only exercise team options when they are profitable, and players only exercise opt-outs when they can beat their remaining guarantee on the open market.
          </p>
          <p>
            Take <strong>Bobby Witt Jr.</strong> as an example. He is projected for 7.93 WAR in 2027, 7.75 in 2028, 7.48 in 2029, and 7.14 in 2030 (30.3 controlled WAR), followed by four consecutive player opt-outs starting in 2031. In nearly every simulated career where Witt stays elite, he opts out after 2030, capping Kansas City&apos;s upside at four seasons; in the downside tail where injury or decline makes his remaining guarantee worth more than his open-market value, he opts <em>in</em>, leaving the club holding the salary. Simulating 1,000 paths captures that asymmetry directly: Witt&apos;s present-value production is $392.8M against $106.2M in salary, giving him a Trade Value of <strong>+$286.6M</strong> (P10: +$191.5M, P50: +$292.6M, P90: +$385.5M).
          </p>
          <p>
            Or take a young extended star like <strong>Konnor Griffin</strong> (age 20, FV 70, eight years of control, projected 3.50 &rarr; 3.97 WAR). Our empirical study of 2015&ndash;2026 MLB outcomes showed that roughly half of annual WAR variance is permanent true-talent uncertainty (54% for batters, 50% for starters), not just one-year luck. For batters, projected means come directly from our injury-weighted Causal Kalman + MiLB engine, while Monte Carlo draws zero-mean permanent offensive spread around that Kalman mean from a strictly causal quantile ensemble (<code>QuantileRegressor + HistGradientBoosting</code> over park-neutral wRC+, keeping every simulated mean anchored to the displayed WAR projection via exact Newton-Raphson Martingale calibration). Because Griffin still has under 600 MLB PA, his gross production value blends smoothly with his prospect prior (&minus;$38.3M blend), giving him a Trade Value of <strong>+$121.6M</strong> (P10: &minus;$55.8M, P50: +$102.0M, P90: +$351.2M).
          </p>
          <p>
            Four other contract rules matter in the simulation:
          </p>
          <p>
            <strong>Arbitration, Super Two &amp; CBA anchoring.</strong> Pre-arb salaries track MLB minimum inflation (4.0%/yr). Arbitration salaries scale dynamically with simulated performance across Arb-1 through Arb-3 (and Arb-4 for Super Two qualifiers), anchored to each player&apos;s prior-year salary with MLB&apos;s 20% maximum-cut floor and monotonic tier progression.
          </p>
          <p>
            <strong>Washout paths.</strong> Non-guaranteed pre-arb or unproven players who post two consecutive below-threshold seasons (&lt; 1.15 WAR for batters/SPs, &lt; 0.40 WAR for RPs) wash out to zero playing time, reflecting real-world demotions and DFAs.
          </p>
          <p>
            <strong>Risk-matched discounting.</strong> Uncertain on-field production and non-tenderable arbitration salaries are discounted at 8.5% per year (4.33% real vs. 4.0% salary inflation), while guaranteed contract obligations are discounted at 7.0% (a clean 1.5% risk spread reflecting that a team owes the money whether the player stays healthy or not), paired with downside-only semi-deviation risk aversion so high-upside P90 tails are never penalized. Heavily deferred contracts are valued at their CBA Article XVI luxury-tax escrow obligation rather than nominal cash payout dates.
          </p>
          <p>
            <strong>Smooth rookie blending.</strong> A prospect who has 40 MLB plate appearances should not suddenly jump $20 million in value overnight. As rookies accumulate MLB volume, their valuation blends linearly from their prospect list value (or an FV 42.5 baseline for unranked batters) into pure MLB Monte Carlo over 600 PA for batters, 90 IP for starters, and 40 IP for relievers — including horizon-scaled gross production blending for signed rookies under 600 PA.
          </p>
        </section>

        {/* Prospects */}
        <section id="prospects" className="scroll-mt-20 space-y-4">
          <h2 className="font-display text-xl font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            Pre-Debut Prospects
          </h2>
          <p>
            Players who have not yet debuted in MLB are valued using a closed-form model that combines consensus Future Value (35&ndash;70 FV), Top-100 rank, hitter vs. pitcher attrition, ETA discounting, and age-relative Minor League performance from Complex ball through Triple-A.
          </p>
          <p>
            Because prospect outcomes are heavily right-skewed with a real chance of never contributing in the majors, we generate each prospect&apos;s P10, P50, and P90 from an exact mean-preserving zero-inflated lognormal distribution calibrated to historical bust rates by FV tier. For example, #1 overall prospect <strong>Jes&uacute;s Made</strong> (FV 65, age 19.1 in AA) carries an Expected Trade Value of <strong>+$77.6M</strong>, with a P10 of $0.0M, a P50 of +$61.6M, and a P90 of +$164.2M.
          </p>
        </section>

        {/* Trade Simulator */}
        <section id="simulator" className="scroll-mt-20 space-y-4">
          <h2 className="font-display text-xl font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            Trade Simulator &amp; Value Tiers
          </h2>
          <p>
            The Trade Simulator supports both <strong>2-team</strong> and <strong>3-team</strong> deals across MLB players and pre-debut prospects. Because four quarters do not equal a dollar on a 40-man roster, bundling multiple positive assets for a single headliner applies a superadditive package consolidation curve (<code>Package Gamma = 1.18</code>) plus a <code>$0.5M</code> roster-slot shadow cost for each additional MLB roster spot beyond one. Cash considerations and salary retention move net value 1:1 between clubs.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full max-w-xl text-left border-collapse text-sm border border-slate-200">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wide text-slate-600">
                  <th className="py-2 px-3.5 font-semibold">Tier</th>
                  <th className="py-2 px-3.5 font-semibold">Trade Value</th>
                  <th className="py-2 px-3.5 font-semibold">Typical Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-800">
                <tr>
                  <td className="py-2 px-3.5 font-semibold">Untouchable Franchise Cornerstone</td>
                  <td className="py-2 px-3.5 font-mono">+$200M+</td>
                  <td className="py-2 px-3.5 text-slate-600">MVP-caliber star on team-friendly control (Witt, PCA, Ohtani)</td>
                </tr>
                <tr>
                  <td className="py-2 px-3.5 font-semibold">All-Star Core Asset</td>
                  <td className="py-2 px-3.5 font-mono">+$100M &ndash; $200M</td>
                  <td className="py-2 px-3.5 text-slate-600">Frontline ace or 4+ WAR regular with 4&ndash;8 years left</td>
                </tr>
                <tr>
                  <td className="py-2 px-3.5 font-semibold">High-Impact Headliner</td>
                  <td className="py-2 px-3.5 font-mono">+$50M &ndash; $100M</td>
                  <td className="py-2 px-3.5 text-slate-600">Top-25 prospect, #2 starter, or multi-year above-average regular</td>
                </tr>
                <tr>
                  <td className="py-2 px-3.5 font-semibold">Solid Regular / Strong Rental</td>
                  <td className="py-2 px-3.5 font-mono">+$15M &ndash; $50M</td>
                  <td className="py-2 px-3.5 text-slate-600">2&ndash;3 WAR starter in Arb, high-leverage RP, or top-100 prospect</td>
                </tr>
                <tr>
                  <td className="py-2 px-3.5 font-semibold">Depth / Fair-Market Deal</td>
                  <td className="py-2 px-3.5 font-mono">&minus;$5M &ndash; +$15M</td>
                  <td className="py-2 px-3.5 text-slate-600">Bench/platoon piece, depth arm, or fairly paid veteran</td>
                </tr>
                <tr>
                  <td className="py-2 px-3.5 font-semibold">Underwater Contract</td>
                  <td className="py-2 px-3.5 font-mono">Below &minus;$15M</td>
                  <td className="py-2 px-3.5 text-slate-600">Guaranteed salary exceeds projected remaining market value</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* Past Trades Grading */}
        <section id="past-trades" className="scroll-mt-20 space-y-4">
          <h2 className="font-display text-xl font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            Past Trades Grading (2014&ndash;2026)
          </h2>
          <p>
            Our Past Trades ledger grades <strong>2,676 MLB trades</strong> from 2014 through 2026 on a single cumulative scale:
          </p>
          <pre className="bg-slate-50 border border-slate-200 rounded px-4 py-3 font-mono text-xs sm:text-sm text-slate-900 overflow-x-auto">
            Cumulative Value = Realized Surplus (while on acquiring club) + Forward Trade Value (if still on club)
          </pre>
          <ul className="list-disc pl-5 space-y-2 text-sm text-slate-700">
            <li>
              <strong>Strict acquiring-club tenure &amp; nonlinear realized value:</strong> Realized WAR is valued per season using the same historical-inflation-adjusted S-curves (<code>SCURVE_BAT</code>, <code>SCURVE_SP</code>, <code>SCURVE_RP</code>, floored at $0) as our Trade Simulator — scaling 2020 (<code>60/162</code>) and mid-season acquisition stints to full-season pace before pricing, then prorating back. Value and salary count only while the player remains with the acquiring club: pre-free-agency extensions signed under exclusive club control (e.g., Matt Olson, Mookie Betts, Fernando Tatis Jr.) continue the stint, while Free Agency departures — including same-team FA re-signings after an opt-out or contract expiry — close the stint immediately so open-market contracts never bleed into an earlier trade.
            </li>
            <li>
              <strong>Salary proration:</strong> Mid-season acquisitions prorate the trade-year salary by the remaining fraction of the regular season, and all 2020 MLB salaries are prorated by <code>60/162</code> to match the 60-game schedule.
            </li>
            <li>
              <strong>Cash considerations &amp; PTBNLs:</strong> Major publicly reported salary-retention offsets (11 curated blockbuster trades such as Zack Greinke, Nolan Arenado, and Max Scherzer) are credited 1:1 to the receiving club and debited from the sending club. Trades with undisclosed cash considerations carry an explicit footnote and are excluded from net surplus. One-sided PTBNL completion records are clearly flagged as part of a prior deal rather than graded as a giveaway.
            </li>
          </ul>
        </section>

        {/* Backtest & Multi-Year Accuracy */}
        <section id="accuracy" className="scroll-mt-20 space-y-4">
          <h2 className="font-display text-xl font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            Why 15 Years? (Backtest &amp; Multi-Year Accuracy)
          </h2>
          <p>
            A fair question whenever someone sees a projection running out to 2040 is: <em>nobody knows what a 22-year-old will hit twelve years from now, so why project 15 seasons at all?</em> The answer is that MLB teams routinely sign 7-to-15-year contracts and extensions, and you cannot price a 12-year guarantee without a structured aging baseline for every season of the deal. A 15-year forecast is not a crystal ball — because future dollars are discounted and most club-control windows span 1&ndash;6 years, <strong>Years 1&ndash;5 drive the overwhelming majority of Trade Value</strong>, while widening <code>P10&ndash;P90</code> bands show how quickly uncertainty grows in the out-years.
          </p>
          <p>
            To test how well our projections actually hold up out of sample, we ran a strictly causal walk-forward backtest across <strong>28,853 player-seasons</strong> (cutoffs 2018&ndash;2025 evaluated against actual 2019&ndash;2026 MLB outcomes, excluding the 60-game 2020 season, using zero future data, and assigning <code>0.0</code> actual WAR to injured or washed-out players so there is no survivorship bias). We benchmarked every cohort against a classic 3-year Marcel baseline on the exact same players:
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm border border-slate-200">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-600">
                  <th className="py-2 px-3 font-semibold">Qualified Rate Stat</th>
                  <th className="py-2 px-3 font-semibold">Year 1 (t+1)</th>
                  <th className="py-2 px-3 font-semibold">Year 3 (t+3)</th>
                  <th className="py-2 px-3 font-semibold">Year 5 (t+5)</th>
                  <th className="py-2 px-3 font-semibold">Year 7&ndash;8</th>
                  <th className="py-2 px-3 font-semibold">RMSE vs. Marcel</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-800 font-mono text-xs">
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold">Batter wOBA</td>
                  <td className="py-2 px-3">.022 MAE / .028 RMSE</td>
                  <td className="py-2 px-3">.024 / .030</td>
                  <td className="py-2 px-3">.025 / .032</td>
                  <td className="py-2 px-3">.025 / .033</td>
                  <td className="py-2 px-3 text-gain font-semibold">+14.0% to +16.5%</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold">Batter OPS</td>
                  <td className="py-2 px-3">.057 MAE / .072 RMSE</td>
                  <td className="py-2 px-3">.060 / .076</td>
                  <td className="py-2 px-3">.065 / .084</td>
                  <td className="py-2 px-3">.065 / .086</td>
                  <td className="py-2 px-3 text-gain font-semibold">+19.5% to +21.0%</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold">Batter ISO</td>
                  <td className="py-2 px-3">.030 MAE / .039 RMSE</td>
                  <td className="py-2 px-3">.034 / .043</td>
                  <td className="py-2 px-3">.036 / .045</td>
                  <td className="py-2 px-3">.036 / .046</td>
                  <td className="py-2 px-3 text-gain font-semibold">+29.0% to +33.0%</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold">Batter K%</td>
                  <td className="py-2 px-3">.025 MAE (r = 0.833)</td>
                  <td className="py-2 px-3">.030 (r = 0.741)</td>
                  <td className="py-2 px-3">.035 (r = 0.660)</td>
                  <td className="py-2 px-3">.033 (r = 0.666)</td>
                  <td className="py-2 px-3 text-gain font-semibold">+4.9% to +7.3% (Y1&ndash;3)</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold">Starter FIP</td>
                  <td className="py-2 px-3">0.52 MAE / 0.65 RMSE</td>
                  <td className="py-2 px-3">0.61 / 0.76</td>
                  <td className="py-2 px-3">0.67 / 0.82</td>
                  <td className="py-2 px-3">0.80 / 0.92</td>
                  <td className="py-2 px-3 text-slate-600">+0.01 bias at t+1</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold">Starter ERA</td>
                  <td className="py-2 px-3">0.70 MAE / 0.88 RMSE</td>
                  <td className="py-2 px-3">0.78 / 0.98</td>
                  <td className="py-2 px-3">0.88 / 1.07</td>
                  <td className="py-2 px-3">1.11 / 1.30</td>
                  <td className="py-2 px-3 text-slate-600">+0.07 bias at t+1</td>
                </tr>
              </tbody>
            </table>
          </div>

          <p>
            <strong>Cumulative multi-year WAR (what actually drives Trade Value):</strong> Single seasons are noisy, but multi-year talent separates cleanly. Across unconditional 3-year and 5-year windows (washouts counted as 0 WAR), projected Batter WAR correlates at <strong>r = 0.716</strong> over 3 years and <strong>r = 0.739</strong> over 5 years (+6.5% RMSE lift over Marcel on young rookies under 600 PA). For Starting Pitchers, cumulative WAR correlates at <strong>r = 0.586</strong> over 3 years (<strong>+6.8%</strong> vs. Marcel; <strong>+16.0%</strong> on young SP rookies) and <strong>r = 0.601</strong> over 5 years (<strong>+12.6%</strong> vs. Marcel; <strong>+17.4%</strong> on age &le; 24 starters).
          </p>

          <p>
            <strong>Calibrated uncertainty bands &amp; confidence scores:</strong> On each player&apos;s page, our display-layer <code>P10&ndash;P90</code> WAR range and <code>Conf</code> score (probability of finishing within &plusmn;1.0 WAR for batters/SPs, or &plusmn;0.5 WAR for RPs) are calibrated directly against these 2019&ndash;2026 unconditional residuals:
          </p>

          <div className="overflow-x-auto">
            <table className="w-full max-w-xl text-left border-collapse text-xs border border-slate-200">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-600">
                  <th className="py-2 px-3 font-semibold">Role</th>
                  <th className="py-2 px-3 font-semibold">t+1 Coverage (Target 80%)</th>
                  <th className="py-2 px-3 font-semibold">t+1 Pred vs. Realized Conf</th>
                  <th className="py-2 px-3 font-semibold">t+3 Pred vs. Realized Conf</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-800 font-mono">
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold">Batters</td>
                  <td className="py-2 px-3">82.5% (9.1% &lt;P10, 8.4% &gt;P90)</td>
                  <td className="py-2 px-3">60.2% vs. 55.9%</td>
                  <td className="py-2 px-3">57.9% vs. 63.4%</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold">Starters</td>
                  <td className="py-2 px-3">91.0% (4.0% &lt;P10, 5.0% &gt;P90)</td>
                  <td className="py-2 px-3">51.7% vs. 46.7%</td>
                  <td className="py-2 px-3">51.6% vs. 54.2%</td>
                </tr>
                <tr>
                  <td className="py-2 px-3 font-sans font-semibold">Relievers</td>
                  <td className="py-2 px-3">79.7% (8.2% &lt;P10, 12.1% &gt;P90)</td>
                  <td className="py-2 px-3">70.9% vs. 69.5%</td>
                  <td className="py-2 px-3">70.7% vs. 80.7%</td>
                </tr>
              </tbody>
            </table>
          </div>

          <p className="text-sm font-semibold text-slate-900 pt-1">
            Candid limitations to keep in mind:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-700">
            <li>
              <strong>Injuries dominate unconditional WAR error:</strong> Rate projections are nearly unbiased (<code>+.000</code> wOBA, <code>+0.01</code> SP FIP at t+1), but Tommy John surgery and IL stints create sharp playing-time drops that no pre-season rate stat can predict.
            </li>
            <li>
              <strong>Relievers are inherently volatile:</strong> Single-season RP FIP correlates at just <code>r = 0.344</code> even after Statcast filtering, which is why reliever Trade Values carry tighter horizons and lower ceiling multiples than starters or position players.
            </li>
            <li>
              <strong>Late-30s cliffs widen out-year uncertainty:</strong> Past age 33, playing-time collapse and retirement risk accelerate sharply, which is reflected in wider <code>P10&ndash;P90</code> bands rather than false precision.
            </li>
          </ul>
        </section>

        {/* Data Sources, Limitations & Key Reminders */}
        <section id="sources" className="scroll-mt-20 space-y-3">
          <h2 className="font-display text-xl font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            Data Sources &amp; Things to Remember
          </h2>
          <ul className="list-disc pl-5 space-y-2.5 text-slate-700">
            <li>
              <strong>Data sources:</strong> MLB &amp; MiLB stats, rosters, and transaction logs come from the <strong>MLB Stats API</strong>; batted-ball, sprint-speed, pitch-tracking, and fielding run values come from <strong>Baseball Savant</strong>; active contracts and historical salaries come from <strong>Spotrac</strong>, <strong>Cot&apos;s Baseball Contracts</strong>, and Lahman; and prospect grades combine <strong>MLB Pipeline</strong> and <strong>FanGraphs</strong>.
            </li>
            <li>
              <strong>Surplus is not talent.</strong> A negative Trade Value does not mean a player is bad — it means their remaining guaranteed salary is higher than what their projected future production would cost on the open market.
            </li>
            <li>
              <strong>Displayed WAR and simulated WAR always match.</strong> There are no hidden mean adjustments inside the Monte Carlo engine. Differences between WAR rank and Trade Value rank come from years of control, salary/arbitration cost, asymmetric <code>W_econ</code>, and <code>softplus</code> S-Curve convexity.
            </li>
            <li>
              <strong>Full math specification:</strong> Complete equations, parameters, and six end-to-end worked examples are documented in{' '}
              <a
                href="https://github.com/nielsjsc/LSTMLB/blob/main/docs/methodology.md"
                target="_blank"
                rel="noopener noreferrer"
                className="text-navy-700 hover:underline"
              >
                docs/methodology.md
              </a>.
            </li>
          </ul>
        </section>

        {/* Contact & Feedback */}
        <section id="contact" className="scroll-mt-20 space-y-3 pt-2 border-t border-slate-200">
          <h2 className="font-display text-xl font-bold text-slate-900">
            Contact &amp; Feedback
          </h2>
          <p className="text-sm text-slate-600">
            Spot a contract option discrepancy, a player who looks mispriced, or have a question about how a number was calculated? Send a note below.
          </p>
          <FeedbackForm />
        </section>
      </article>
    </div>
  );
};

export default About;
