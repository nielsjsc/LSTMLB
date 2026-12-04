import { useState } from 'react';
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

const Navbar = () => {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const checkActive = (to: string, prefix: string) => {
    if (to === '/trades') {
      return location.pathname === '/trades' || location.pathname.startsWith('/trades/');
    }
    return location.pathname === to || location.pathname.startsWith(`${prefix}/`);
  };

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-navy-700 border-b border-navy-800 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between h-13 min-h-[52px]">
          {/* Masthead */}
          <Link to="/" className="flex items-center gap-2 shrink-0 group">
            <span className="font-display text-lg font-extrabold tracking-tight text-white group-hover:opacity-90 transition-opacity">
              BASEBALL<span className="text-brand-400">VALUES</span>
            </span>
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center gap-0.5 ml-6">
            {navLinks.map(({ to, label, matchPrefix }) => {
              const isActive = checkActive(to, matchPrefix);
              return (
                <Link
                  key={to}
                  to={to}
                  className={`relative px-3 py-1.5 rounded text-[13px] font-medium transition-colors ${
                    isActive
                      ? 'text-white bg-white/[0.12]'
                      : 'text-navy-100/85 hover:text-white hover:bg-white/[0.07]'
                  }`}
                >
                  {label}
                  {isActive && (
                    <span className="absolute bottom-0 left-2.5 right-2.5 h-[2px] bg-brand-400" />
                  )}
                </Link>
              );
            })}
          </div>

          {/* Desktop Search */}
          <div className="hidden md:flex flex-1 justify-end ml-4">
            <div className="w-full max-w-[240px]">
              <PlayerSearch enableShortcut />
            </div>
          </div>

          {/* Mobile Hamburger */}
          <button
            onClick={() => setMobileOpen(!mobileOpen)}
            className="md:hidden p-2 rounded text-navy-100 hover:text-white hover:bg-white/[0.08] transition-colors"
            aria-label="Toggle navigation menu"
          >
            {mobileOpen ? <FaTimes className="h-4 w-4" /> : <FaBars className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-navy-600 bg-navy-700">
          <div className="px-4 py-2.5 space-y-1">
            {navLinks.map(({ to, label, matchPrefix }) => {
              const isActive = checkActive(to, matchPrefix);
              return (
                <Link
                  key={to}
                  to={to}
                  onClick={() => setMobileOpen(false)}
                  className={`block px-3 py-2 rounded text-sm font-medium transition-colors ${
                    isActive
                      ? 'text-white bg-white/[0.12]'
                      : 'text-navy-100 hover:text-white hover:bg-white/[0.08]'
                  }`}
                >
                  {label}
                </Link>
              );
            })}
          </div>
          <div className="px-4 pb-3.5">
            <PlayerSearch />
          </div>
        </div>
      )}
    </nav>
  );
};

export default Navbar;
