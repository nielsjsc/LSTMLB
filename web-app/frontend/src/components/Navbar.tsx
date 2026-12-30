import { Link, useLocation } from 'react-router-dom';
import PlayerSearch from './Search/PlayerSearch';

const navLinks = [
  { to: '/tradevalues', label: 'Trade Values', mobileLabel: 'Values', matchPrefix: '/tradevalues' },
  { to: '/projections', label: 'Projections', mobileLabel: 'Projections', matchPrefix: '/projections' },
  { to: '/prospects', label: 'Prospects', mobileLabel: 'Prospects', matchPrefix: '/prospects' },
  { to: '/tradesimulator', label: 'Trade Simulator', mobileLabel: 'Simulator', matchPrefix: '/tradesimulator' },
  { to: '/teams', label: 'Teams', mobileLabel: 'Teams', matchPrefix: '/teams' },
  { to: '/trades', label: 'Past Trades', mobileLabel: 'Trades', matchPrefix: '/trades' },
  { to: '/about', label: 'Methodology', mobileLabel: 'About', matchPrefix: '/about' },
];

const BrandMark = ({ size = 20 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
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
    <path d="M12 16.5L15 19.5L12 21.5L9 19.5L12 16.5Z" fill="#E8384F" />
    <circle cx="12" cy="11.5" r="2" fill="white" />
  </svg>
);

const Navbar = () => {
  const location = useLocation();

  const checkActive = (to: string, prefix: string) => {
    if (to === '/trades') {
      return location.pathname === '/trades' || location.pathname.startsWith('/trades/');
    }
    return location.pathname === to || location.pathname.startsWith(`${prefix}/`);
  };

  return (
    <header className="relative md:fixed md:top-0 md:left-0 md:right-0 z-50 bg-navy-700 border-b border-navy-800">
      {/* Row 1: Brand + Desktop Nav + Search (44px on mobile & desktop) */}
      <div className="max-w-7xl mx-auto px-3 md:px-6">
        <div className="flex items-center justify-between gap-2.5 h-[44px]">
          <Link to="/" className="flex items-center gap-1.5 md:gap-2 shrink-0 group">
            <BrandMark size={18} />
            <span className="font-display text-[15px] md:text-[16px] font-extrabold tracking-tight text-white group-hover:opacity-90 transition-opacity">
              BaseballValues
            </span>
          </Link>

          {/* Desktop Navigation — flush bottom-bordered tabs */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-stretch h-full ml-4 xl:ml-6 gap-0.5 xl:gap-1 shrink-0"
          >
            {navLinks.map(({ to, label, matchPrefix }) => {
              const isActive = checkActive(to, matchPrefix);
              return (
                <Link
                  key={to}
                  to={to}
                  className={`relative flex items-center px-2 xl:px-2.5 text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isActive ? 'text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {label}
                  {isActive && (
                    <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-brand-400" />
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Inline Global Search (always visible on mobile & desktop) */}
          <div className="flex-1 flex justify-end min-w-0 max-w-[205px] md:max-w-[250px] md:ml-3 xl:ml-4">
            <div className="w-full">
              <PlayerSearch enableShortcut />
            </div>
          </div>
        </div>
      </div>

      {/* Row 2 (Mobile only, non-sticky — scrolls naturally with page; 44px touch targets) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden bg-white border-t border-navy-800 border-b border-slate-200 overflow-x-auto scrollbar-none"
      >
        <div className="flex items-center h-[44px] px-2.5 gap-3 min-w-max">
          {navLinks.map(({ to, mobileLabel, matchPrefix }) => {
            const isActive = checkActive(to, matchPrefix);
            return (
              <Link
                key={to}
                to={to}
                className={`relative h-full inline-flex items-center px-1 text-[13px] tracking-[-0.01em] whitespace-nowrap transition-colors ${
                  isActive
                    ? 'font-bold text-navy-700'
                    : 'font-medium text-slate-600 hover:text-navy-700'
                }`}
              >
                {mobileLabel}
                {isActive && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-navy-700" />
                )}
              </Link>
            );
          })}
        </div>
      </nav>
    </header>
  );
};

export default Navbar;
