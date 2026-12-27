import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import PlayerSearch from './Search/PlayerSearch';
import { FaBars, FaTimes } from 'react-icons/fa';

const navLinks = [
  { to: '/tradevalues', label: 'Trade Values', matchPrefix: '/tradevalues' },
  { to: '/projections', label: 'Projections', matchPrefix: '/projections' },
  { to: '/prospects', label: 'Prospects', matchPrefix: '/prospects' },
  { to: '/teams', label: 'Teams', matchPrefix: '/teams' },
  { to: '/tradesimulator', label: 'Trade Simulator', matchPrefix: '/tradesimulator' },
  { to: '/trades', label: 'Past Trades', matchPrefix: '/trades' },
  { to: '/about', label: 'Methodology', matchPrefix: '/about' },
];

const BrandMark = () => (
  <svg
    width="22"
    height="22"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="shrink-0"
    aria-hidden="true"
  >
    <path
      d="M12 2.5L21.5 12L12 21.5L2.5 12L12 2.5Z"
      stroke="white"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
    <path
      d="M12 16.5L15 19.5L12 21.5L9 19.5L12 16.5Z"
      fill="#E8384F"
    />
    <circle cx="12" cy="11.5" r="2" fill="white" />
  </svg>
);

const Navbar = () => {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  // Auto-close mobile drawer on any route or query navigation
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  const checkActive = (to: string, prefix: string) => {
    if (to === '/trades') {
      return location.pathname === '/trades' || location.pathname.startsWith('/trades/');
    }
    return location.pathname === to || location.pathname.startsWith(`${prefix}/`);
  };

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-navy-700 border-b border-navy-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between h-[54px]">
          {/* Brand Mark */}
          <Link to="/" onClick={() => setMobileOpen(false)} className="flex items-center gap-2 shrink-0 group">
            <BrandMark />
            <span className="font-display text-[17px] font-extrabold tracking-tight text-white group-hover:opacity-90 transition-opacity">
              BaseballValues
            </span>
          </Link>

          {/* Desktop Navigation — flush bottom-bordered tabs */}
          <div className="hidden md:flex items-stretch h-full ml-4 xl:ml-6 gap-0.5 xl:gap-1 shrink-0">
            {navLinks.map(({ to, label, matchPrefix }) => {
              const isActive = checkActive(to, matchPrefix);
              return (
                <Link
                  key={to}
                  to={to}
                  className={`relative flex items-center px-2 xl:px-3 text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {label}
                  {isActive && (
                    <span className="absolute bottom-0 left-2 right-2 h-[2.5px] bg-brand-400" />
                  )}
                </Link>
              );
            })}
          </div>

          {/* Desktop Search */}
          <div className="hidden md:flex flex-1 justify-end ml-3 xl:ml-4 min-w-[200px]">
            <div className="w-full min-w-[200px] max-w-[250px]">
              <PlayerSearch enableShortcut />
            </div>
          </div>

          {/* Mobile Hamburger */}
          <button
            onClick={() => setMobileOpen(!mobileOpen)}
            className="md:hidden p-2 rounded text-slate-200 hover:text-white hover:bg-white/[0.08] transition-colors"
            aria-label="Toggle navigation menu"
          >
            {mobileOpen ? <FaTimes className="h-4 w-4" /> : <FaBars className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-navy-600 bg-navy-800">
          <div className="px-4 py-2 space-y-0.5">
            {navLinks.map(({ to, label, matchPrefix }) => {
              const isActive = checkActive(to, matchPrefix);
              return (
                <Link
                  key={to}
                  to={to}
                  onClick={() => setMobileOpen(false)}
                  className={`block px-3 py-2 text-sm font-medium border-l-2 transition-colors ${
                    isActive
                      ? 'text-white border-brand-400 bg-white/[0.06]'
                      : 'text-slate-300 border-transparent hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  {label}
                </Link>
              );
            })}
          </div>
          <div className="px-4 pb-3.5 pt-1">
            <PlayerSearch />
          </div>
        </div>
      )}
    </nav>
  );
};

export default Navbar;
