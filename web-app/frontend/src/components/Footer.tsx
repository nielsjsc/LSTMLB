import { Link } from 'react-router-dom';

const Footer = () => (
  <footer className="border-t border-gray-200/80 bg-[#EFECE6] mt-auto">
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-gray-500">
      <div className="flex items-center gap-2">
        <span className="font-display font-bold text-gray-800 tracking-tight">BASEBALLVALUES</span>
        <span className="text-gray-300">&middot;</span>
        <span>Independent MLB surplus &amp; projection estimates</span>
      </div>
      <div className="flex items-center flex-wrap justify-center gap-x-4 gap-y-1">
        <Link to="/tradevalues" className="hover:text-gray-800 transition-colors">Trade Values</Link>
        <Link to="/projections" className="hover:text-gray-800 transition-colors">Projections</Link>
        <Link to="/prospects" className="hover:text-gray-800 transition-colors">Prospects</Link>
        <Link to="/teams" className="hover:text-gray-800 transition-colors">Teams</Link>
        <Link to="/tradesimulator" className="hover:text-gray-800 transition-colors">Trade Simulator</Link>
        <Link to="/trades" className="hover:text-gray-800 transition-colors">Past Trades</Link>
        <Link to="/about" className="hover:text-gray-800 transition-colors">Methodology &amp; Contact</Link>
      </div>
    </div>
  </footer>
);

export default Footer;
