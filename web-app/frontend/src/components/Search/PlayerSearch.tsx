import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { filterPlayers } from '../../services/api';
import { CURRENT_YEAR } from '../../config';

interface PlayerResult {
  id: number;
  mlbam_id: number | null;
  name: string;
  team: string;
  position: string;
  war_bat?: number | null;
  war_pit?: number | null;
  is_historical?: boolean;
  career_war?: number;
  first_year?: number;
  last_year?: number;
}

const PlayerSearch: React.FC<{ enableShortcut?: boolean }> = ({ enableShortcut = false }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlayerResult[]>([]);
  const [focusedIdx, setFocusedIdx] = useState(-1);
  const [isFocused, setIsFocused] = useState(false);
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setResults([]);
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
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) {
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

    if (value.length < 2) {
      setResults([]);
      return;
    }

    debounceRef.current = setTimeout(async () => {
      try {
        const response = await filterPlayers({ year: CURRENT_YEAR, search: value });
        if (!response || !response.players) return;

        setResults(
          response.players.map((p: any) => ({
            id: p.fg_id ?? p.id,
            mlbam_id: p.mlbam_id,
            name: p.name,
            team: p.team,
            position: p.position,
            war_bat: p.war_bat,
            war_pit: p.war_pit,
            is_historical: p.is_historical ?? false,
            career_war: p.career_war,
            first_year: p.first_year,
            last_year: p.last_year,
          }))
        );
      } catch {
        // Ignore transient search errors
      }
    }, 220);
  };

  const handleSelect = (player: PlayerResult) => {
    setQuery('');
    setResults([]);
    inputRef.current?.blur();
    navigate(`/players/${player.mlbam_id || player.id}`);
  };

  const activeResults = results.filter((p) => !p.is_historical);
  const historicalResults = results.filter((p) => p.is_historical);
  const allFlat = [...activeResults, ...historicalResults];

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setResults([]);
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
          placeholder="Find player..."
          className="w-full pl-8 pr-8 py-1.5 rounded-md text-xs bg-navy-800/80 border border-navy-600 text-white placeholder-navy-200
                     focus:outline-none focus:ring-1 focus:ring-white/30 focus:border-white/40 focus:bg-navy-800 transition-colors"
        />
        {enableShortcut && !isFocused && !query && (
          <kbd className="hidden lg:inline-flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono text-navy-200 bg-navy-700/80 border border-navy-500 rounded pointer-events-none">
            /
          </kbd>
        )}
      </div>

      {results.length > 0 && (
        <div className="absolute right-0 z-50 w-full sm:w-80 mt-1.5 bg-white border border-gray-200 rounded-md shadow-lg overflow-hidden max-h-80 overflow-y-auto">
          {activeResults.map((player) => {
            flatIdx++;
            const idx = flatIdx;
            return (
              <button
                key={`active-${player.id}`}
                onClick={() => handleSelect(player)}
                className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors border-b border-gray-100 last:border-b-0 ${
                  idx === focusedIdx ? 'bg-gray-100' : 'hover:bg-gray-50'
                }`}
              >
                <span className="text-xs font-semibold text-gray-900 truncate">{player.name}</span>
                <span className="text-[11px] font-mono text-gray-500 shrink-0">
                  {player.team?.toUpperCase()} · {formatPosition(player)}
                </span>
              </button>
            );
          })}
          {historicalResults.length > 0 && (
            <>
              {activeResults.length > 0 && (
                <div className="px-3 py-1 text-[10px] font-semibold text-gray-500 uppercase tracking-wider bg-gray-50 border-y border-gray-200">
                  Historical Players
                </div>
              )}
              {historicalResults.map((player) => {
                flatIdx++;
                const idx = flatIdx;
                return (
                  <button
                    key={`hist-${player.id}`}
                    onClick={() => handleSelect(player)}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors border-b border-gray-100 last:border-b-0 ${
                      idx === focusedIdx ? 'bg-gray-100' : 'hover:bg-gray-50'
                    }`}
                  >
                    <span className="text-xs font-medium text-gray-800 truncate">{player.name}</span>
                    <span className="text-[11px] font-mono text-gray-400 shrink-0">
                      {formatPosition(player)} · {player.first_year}&ndash;{player.last_year}
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default PlayerSearch;
