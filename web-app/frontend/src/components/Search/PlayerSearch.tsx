import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { filterPlayers } from '../../services/api';
import { CURRENT_YEAR } from '../../config';
import { trackEvent } from '../../utils/analytics';

interface PlayerResult {
  id: number;
  prospect_id?: number;
  mlbam_id: number | null;
  name: string;
  team: string;
  position: string;
  war_bat?: number | null;
  war_pit?: number | null;
  fv?: string | null;
  level?: string | null;
  is_prospect?: boolean;
  is_historical?: boolean;
  career_war?: number;
  first_year?: number;
  last_year?: number;
}

const PlayerSearch: React.FC<{ enableShortcut?: boolean }> = ({ enableShortcut = false }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlayerResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [focusedIdx, setFocusedIdx] = useState(-1);
  const [isFocused, setIsFocused] = useState(false);
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emptyTrackRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setResults([]);
        setHasSearched(false);
        setSearching(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Global "/" shortcut to focus navbar search when not typing in another input
  useEffect(() => {
    if (!enableShortcut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        (e.target as HTMLElement | null)?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enableShortcut]);

  const handleSearch = (value: string) => {
    setQuery(value);
    setFocusedIdx(-1);

    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (emptyTrackRef.current) clearTimeout(emptyTrackRef.current);

    if (value.trim().length < 2) {
      setResults([]);
      setSearching(false);
      setHasSearched(false);
      return;
    }

    setSearching(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const response = await filterPlayers({ year: CURRENT_YEAR, search: value.trim() });
        const mappedResults: PlayerResult[] =
          !response || !response.players
            ? []
            : response.players.map((p: any) => ({
                id: p.fg_id ?? p.id,
                prospect_id: p.prospect_id,
                mlbam_id: p.mlbam_id,
                name: p.name,
                team: p.team,
                position: p.position,
                war_bat: p.war_bat,
                war_pit: p.war_pit,
                fv: p.fv,
                level: p.level,
                is_prospect: p.is_prospect ?? false,
                is_historical: p.is_historical ?? false,
                career_war: p.career_war,
                first_year: p.first_year,
                last_year: p.last_year,
              }));
        setResults(mappedResults);
        setHasSearched(true);
        const trimmed = value.trim();
        if (mappedResults.length === 0 && trimmed.length >= 3) {
          if (emptyTrackRef.current) clearTimeout(emptyTrackRef.current);
          emptyTrackRef.current = setTimeout(() => {
            trackEvent('player_search_empty', { query: trimmed });
          }, 800);
        }
      } catch {
        // Ignore aborted / transient search errors
      } finally {
        setSearching(false);
      }
    }, 220);
  };

  const handleSelect = (player: PlayerResult) => {
    if (emptyTrackRef.current) clearTimeout(emptyTrackRef.current);
    trackEvent('player_search_select', {
      player_name: player.name,
      source: player.is_prospect ? 'prospect' : player.is_historical ? 'historical' : 'mlb',
    });
    setQuery('');
    setResults([]);
    setHasSearched(false);
    setSearching(false);
    inputRef.current?.blur();
    if (player.is_prospect) {
      navigate(player.mlbam_id ? `/players/${player.mlbam_id}` : `/prospects/${player.prospect_id || player.id}`);
    } else {
      navigate(`/players/${player.mlbam_id || player.id}`);
    }
  };

  const activeResults = results.filter((p) => !p.is_historical && !p.is_prospect);
  const prospectResults = results.filter((p) => p.is_prospect);
  const historicalResults = results.filter((p) => p.is_historical);
  const allFlat = [...activeResults, ...prospectResults, ...historicalResults];

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setResults([]);
      setHasSearched(false);
      setSearching(false);
      inputRef.current?.blur();
      return;
    }
    if (!allFlat.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusedIdx((prev) => Math.min(prev + 1, allFlat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusedIdx((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter' && focusedIdx >= 0) {
      e.preventDefault();
      handleSelect(allFlat[focusedIdx]);
    } else if (e.key === 'Enter' && allFlat.length > 0) {
      e.preventDefault();
      handleSelect(allFlat[0]);
    }
  };

  const formatPosition = (player: PlayerResult) => {
    if (player.is_historical) return player.position === 'P' ? 'P' : 'Pos';
    return player.position || '—';
  };

  const showDropdown =
    query.trim().length >= 2 && (searching || allFlat.length > 0 || hasSearched);

  let flatIdx = -1;

  return (
    <div className="relative" ref={containerRef}>
      <div className="relative">
        <svg
          className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-navy-200 pointer-events-none"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          onChange={(e) => handleSearch(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Search players..."
          className="w-full pl-7 pr-6 py-1 rounded-sm text-[16px] md:text-xs leading-tight bg-navy-800/80 border border-navy-600 text-white placeholder-navy-200
                     focus:outline-none focus:ring-1 focus:ring-white/30 focus:border-white/40 focus:bg-navy-800 transition-colors"
        />
        {enableShortcut && !isFocused && !query && (
          <kbd className="hidden lg:inline-flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono text-navy-200 bg-navy-700/80 border border-navy-500 rounded pointer-events-none">
            /
          </kbd>
        )}
      </div>

      {showDropdown && (
        <div className="absolute right-0 z-50 w-[min(calc(100vw-24px),320px)] sm:w-80 mt-1 bg-white border border-slate-200 rounded-sm shadow-lg overflow-hidden max-h-80 overflow-y-auto">
          {searching && allFlat.length === 0 ? (
            <div className="px-3 py-3 text-xs text-slate-500 flex items-center gap-2">
              <span className="w-3.5 h-3.5 rounded-full border-2 border-slate-200 border-t-navy-700 animate-spin" />
              Searching…
            </div>
          ) : allFlat.length === 0 ? (
            <div className="px-3 py-3 text-xs text-slate-500">
              No players or prospects matching &ldquo;{query.trim()}&rdquo;
            </div>
          ) : (
            <>
              {activeResults.map((player) => {
                flatIdx++;
                const idx = flatIdx;
                return (
                  <button
                    key={`active-${player.id}-${player.name}`}
                    onClick={() => handleSelect(player)}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors border-b border-slate-100 last:border-b-0 ${
                      idx === focusedIdx ? 'bg-slate-100' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="text-xs font-semibold text-slate-900 truncate">{player.name}</span>
                    <span className="text-[11px] font-mono text-slate-500 shrink-0">
                      {player.team?.toUpperCase()} · {formatPosition(player)}
                    </span>
                  </button>
                );
              })}

              {prospectResults.length > 0 && (
                <>
                  <div className="px-3 py-1 text-[10px] font-semibold text-slate-500 uppercase tracking-wider bg-paper border-y border-hairline">
                    Prospects
                  </div>
                  {prospectResults.map((player) => {
                    flatIdx++;
                    const idx = flatIdx;
                    return (
                      <button
                        key={`pros-${player.prospect_id ?? player.id}-${player.name}`}
                        onClick={() => handleSelect(player)}
                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors border-b border-slate-100 last:border-b-0 ${
                          idx === focusedIdx ? 'bg-slate-100' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-slate-900 truncate">{player.name}</span>
                          {player.fv && (
                            <span className="text-[10px] font-mono font-semibold px-1 rounded-sm bg-paper text-slate-700 border border-hairline shrink-0">
                              FV {player.fv}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-mono text-slate-500 shrink-0">
                          {player.team} · {formatPosition(player)}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}

              {historicalResults.length > 0 && (
                <>
                  {(activeResults.length > 0 || prospectResults.length > 0) && (
                    <div className="px-3 py-1 text-[10px] font-semibold text-slate-500 uppercase tracking-wider bg-slate-50 border-y border-slate-200">
                      Historical Players
                    </div>
                  )}
                  {historicalResults.map((player) => {
                    flatIdx++;
                    const idx = flatIdx;
                    return (
                      <button
                        key={`hist-${player.id}-${player.name}`}
                        onClick={() => handleSelect(player)}
                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors border-b border-slate-100 last:border-b-0 ${
                          idx === focusedIdx ? 'bg-slate-100' : 'hover:bg-slate-50'
                        }`}
                      >
                        <span className="text-xs font-medium text-slate-800 truncate">{player.name}</span>
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                          {formatPosition(player)} · {player.first_year}&ndash;{player.last_year}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default PlayerSearch;
