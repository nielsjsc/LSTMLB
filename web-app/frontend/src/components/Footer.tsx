import { Link } from 'react-router-dom';

const Footer = () => (
  <footer className="border-t border-slate-200 bg-slate-50 mt-auto">
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
      <div className="flex items-center gap-2">
        <span className="font-display font-bold text-slate-900 tracking-tight text-sm">
          BaseballValues
        </span>
        <span className="text-slate-300">&middot;</span>
        <span>MLB surplus valuations, projections &amp; trade analysis</span>
      </div>
      <div className="flex items-center flex-wrap justify-center gap-x-5 gap-y-1">
        <Link to="/tradevalues" className="hover:text-slate-900 transition-colors">Trade Values</Link>
        <Link to="/projections" className="hover:text-slate-900 transition-colors">Projections</Link>
        <Link to="/prospects" className="hover:text-slate-900 transition-colors">Prospects</Link>
        <Link to="/teams" className="hover:text-slate-900 transition-colors">Teams</Link>
        <Link to="/tradesimulator" className="hover:text-slate-900 transition-colors">Trade Simulator</Link>
        <Link to="/trades" className="hover:text-slate-900 transition-colors">Past Trades</Link>
        <Link to="/about" className="hover:text-slate-900 transition-colors">Methodology</Link>
      </div>
    </div>
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-5 pt-2 border-t border-slate-200/70 text-[11px] text-slate-400 text-center sm:text-left">
      BaseballValues is an independent baseball analytics project and is not affiliated with MLB, the MLBPA, or any MLB club.
    </div>
  </footer>
);

export default Footer;
