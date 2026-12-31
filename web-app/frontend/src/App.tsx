import { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation, useNavigationType } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import Home from './pages/Home/Home';
import TradeSimulator from './pages/TradeSimulator/TradeSimulator';
import PlayerDetails from './pages/PlayerDetails/PlayerDetails';
import Projections from './pages/Projections/Projections';
import Prospects from './pages/Prospects/Prospects';
import ProspectDetail from './pages/Prospects/ProspectDetail';
import About from './pages/About/About';
import TradeValues from './pages/TradeValues/TradeValues';
import PastTrades from './pages/PastTrades/PastTrades';
import TradeDetail from './pages/TradeDetail/TradeDetail';
import TeamHub from './pages/TeamHub/TeamHub';
import NotFound from './pages/NotFound/NotFound';

/**
 * Scroll to top on forward navigation (PUSH), while letting the browser
 * naturally restore scroll position when pressing Back/Forward (POP) or
 * updating URL query filters in-place (REPLACE).
 */
function RouteScrollManager() {
  const { pathname } = useLocation();
  const navType = useNavigationType();

  useEffect(() => {
    if (navType === 'PUSH') {
      window.scrollTo(0, 0);
    }
  }, [pathname, navType]);

  return null;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <RouteScrollManager />
        <div className="min-h-screen w-full bg-slate-100 text-slate-900 flex flex-col">
          <Navbar />
          <main className="flex-1 md:pt-[54px] pb-[env(safe-area-inset-bottom)]">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/tradesimulator" element={<TradeSimulator />} />
              <Route path="/players/:playerId" element={<PlayerDetails />} />
              <Route path="/projections" element={<Projections />} />
              <Route path="/prospects" element={<Prospects />} />
              <Route path="/prospects/:prospectId" element={<ProspectDetail />} />
              <Route path="/about" element={<About />} />
              <Route path="/tradevalues" element={<TradeValues />} />
              <Route path="/trades" element={<PastTrades />} />
              <Route path="/trades/:tradeId" element={<TradeDetail />} />
              <Route path="/teams" element={<TeamHub />} />
              <Route path="/teams/:teamCode" element={<TeamHub />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </main>
          <Footer />
        </div>
      </Router>
    </QueryClientProvider>
  );
}

export default App;
