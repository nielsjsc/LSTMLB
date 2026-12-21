import { Link } from 'react-router-dom';

const NotFound = () => (
  <div className="max-w-7xl mx-auto px-4 py-20 text-center">
    <p className="text-xs font-mono uppercase tracking-widest text-slate-400 mb-2">Error 404</p>
    <h1 className="text-3xl font-bold font-display text-slate-900 mb-2">Page Not Found</h1>
    <p className="text-sm text-slate-500 mb-6">
      The requested page or player profile does not exist.
    </p>
    <Link
      to="/"
      className="inline-flex items-center px-4 py-2 rounded bg-navy-700 hover:bg-navy-800 text-white text-xs font-semibold transition-colors"
    >
      Return to Dashboard
    </Link>
  </div>
);

export default NotFound;
