import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  analyzeTrade,
  Player,
  Prospect,
  TradeAnalysis,
} from '../../services/api';
import { useTradeAssets } from '../../hooks/useApi';
import { teamDivisions } from '../../config/teams';
import { formatCurrency } from '../../utils/tradeValue';
import TeamPlayerList from './components/PlayerSelector/TeamPlayerList';
import ValueDisplay from './components/TradeBreakdown/ValueDisplay';

const DIVISIONS = ['AL East', 'AL Central', 'AL West', 'NL East', 'NL Central', 'NL West'];

function encodeAssetToken(asset: Player | Prospect, isProspect: boolean): string {
  if (isProspect) {
    return `p:${(asset as Prospect).id}`;
  }
  const p = asset as Player;
  return `m:${p.mlbam_id || p.fg_id}`;
}

function parseAssetTokens(
  raw: string | null,
  players: Player[],
  prospects: Prospect[],
  sourceTeam: string | null
): Array<{ asset: Player | Prospect; isProspect: boolean }> {
  if (!raw) return [];
  const tokens = raw.split(',').map((t) => t.trim()).filter(Boolean);
  const out: Array<{ asset: Player | Prospect; isProspect: boolean }> = [];
  const srcLower = sourceTeam?.toLowerCase() ?? null;

  for (const tok of tokens) {
    const [kind, idStr] = tok.includes(':') ? tok.split(':', 2) : ['m', tok];
    const numId = Number(idStr);
    if (!numId || isNaN(numId)) continue;

    if (kind === 'p') {
      const match = prospects.find(
        (pr) =>
          (pr.id === numId || pr.mlbam_id === numId) &&
          (!srcLower || pr.org?.toLowerCase() === srcLower)
      );
      if (match && !out.some((x) => x.isProspect && (x.asset as Prospect).id === match.id)) {
        out.push({ asset: match, isProspect: true });
      }
    } else {
      const match = players.find(
        (pl) =>
          (pl.mlbam_id === numId || pl.fg_id === numId) &&
          (!srcLower || pl.team?.toLowerCase() === srcLower)
      );
      if (
        match &&
        !out.some(
          (x) =>
            !x.isProspect &&
            (((x.asset as Player).mlbam_id && (x.asset as Player).mlbam_id === match.mlbam_id) ||
              (x.asset as Player).fg_id === match.fg_id)
        )
      ) {
        out.push({ asset: match, isProspect: false });
      }
    }
  }
  return out;
}

const TradeAnalyzer = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { players, prospects, isLoading: initialLoading, error: assetsError } = useTradeAssets();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<TradeAnalysis | null>(null);
  const [copied, setCopied] = useState(false);
  const [quickPlayerQuery, setQuickPlayerQuery] = useState('');

  useEffect(() => {
    document.title = 'MLB Trade Simulator | BaseballValues';
  }, []);

  useEffect(() => {
    if (assetsError) setError(assetsError.message);
  }, [assetsError]);

  // Normalize team codes from URL query (?a=SEA&b=BOS)
  const rawA = searchParams.get('a')?.toLowerCase() || null;
  const rawB = searchParams.get('b')?.toLowerCase() || null;
  const teamA = rawA && teamDivisions[rawA] ? rawA : null;
  const teamB = rawB && teamDivisions[rawB] && rawB !== teamA ? rawB : null;

  const aInParam = searchParams.get('a_in');
  const bInParam = searchParams.get('b_in');
  const aCashM = Math.max(0, Number(searchParams.get('a_cash') || 0) || 0);
  const bCashM = Math.max(0, Number(searchParams.get('b_cash') || 0) || 0);

  const teamAReceiving = useMemo(
    () => (initialLoading ? [] : parseAssetTokens(aInParam, players, prospects, teamB)),
    [initialLoading, aInParam, players, prospects, teamB]
  );

  const teamBReceiving = useMemo(
    () => (initialLoading ? [] : parseAssetTokens(bInParam, players, prospects, teamA)),
    [initialLoading, bInParam, players, prospects, teamA]
  );

  const writeTradeToUrl = (
    nextA: string | null,
    nextB: string | null,
    nextARec: Array<{ asset: Player | Prospect; isProspect: boolean }>,
    nextBRec: Array<{ asset: Player | Prospect; isProspect: boolean }>,
    replace = true,
    nextACashM = aCashM,
    nextBCashM = bCashM
  ) => {
    const next = new URLSearchParams();
    if (nextA) next.set('a', nextA.toUpperCase());
    if (nextB) next.set('b', nextB.toUpperCase());
    if (nextARec.length > 0) {
      next.set('a_in', nextARec.map((x) => encodeAssetToken(x.asset, x.isProspect)).join(','));
    }
    if (nextBRec.length > 0) {
      next.set('b_in', nextBRec.map((x) => encodeAssetToken(x.asset, x.isProspect)).join(','));
    }
    if (nextACashM > 0) next.set('a_cash', String(nextACashM));
    if (nextBCashM > 0) next.set('b_cash', String(nextBCashM));
    setSearchParams(next, { replace });
  };

  // Automatically analyze whenever URL trade assets or cash change
  useEffect(() => {
    if (initialLoading) return;
    if (
      !teamA ||
      !teamB ||
      (teamAReceiving.length === 0 && teamBReceiving.length === 0 && aCashM === 0 && bCashM === 0)
    ) {
      setAnalysis(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      setLoading(true);
      try {
        const toReq = (items: Array<{ asset: Player | Prospect; isProspect: boolean }>) =>
          items.map((a) => ({
            name: a.asset.name,
            isProspect: a.isProspect,
            team: ('team' in a.asset ? a.asset.team : a.asset.org)?.toUpperCase(),
            fg_id:
              !a.isProspect && 'fg_id' in a.asset && typeof a.asset.fg_id === 'number'
                ? a.asset.fg_id
                : undefined,
            mlbam_id: a.asset.mlbam_id ?? undefined,
            prospect_id: a.isProspect ? (a.asset as Prospect).id : undefined,
          }));

        const res = await analyzeTrade(
          toReq(teamAReceiving),
          toReq(teamBReceiving),
          aCashM * 1_000_000,
          bCashM * 1_000_000
        );
        if (!cancelled) {
          setAnalysis(res);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to analyze trade');
          setAnalysis(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [initialLoading, teamA, teamB, teamAReceiving, teamBReceiving, aCashM, bCashM]);

  const handleTeamChange = (side: 'A' | 'B', nextTeam: string | null) => {
    if (side === 'A') {
      // Changing Team A invalidates Team B's incoming assets & cash (which came from Team A)
      writeTradeToUrl(nextTeam, teamB, teamAReceiving, [], true, aCashM, 0);
    } else {
      // Changing Team B invalidates Team A's incoming assets & cash (which came from Team B)
      writeTradeToUrl(teamA, nextTeam, [], teamBReceiving, true, 0, bCashM);
    }
  };

  const handleSwapSides = () => {
    writeTradeToUrl(teamB, teamA, teamBReceiving, teamAReceiving, true, bCashM, aCashM);
  };

  // Quick-start: search any MLB player or prospect across all 30 clubs to start a trade
  const quickPlayerMatches = useMemo(() => {
    const q = quickPlayerQuery.trim().toLowerCase();
    if (q.length < 2 || initialLoading) return [];
    const mlbMatches = players
      .filter((p) => p.team && teamDivisions[p.team.toLowerCase()] && p.name.toLowerCase().includes(q))
      .sort((a, b) => (b.trade_value ?? -999e6) - (a.trade_value ?? -999e6))
      .slice(0, 6)
      .map((p) => ({ asset: p as Player | Prospect, isProspect: false, teamCode: p.team.toLowerCase() }));
    const prosMatches = prospects
      .filter((pr) => pr.org && teamDivisions[pr.org.toLowerCase()] && pr.name.toLowerCase().includes(q))
      .sort((a, b) => (b.trade_value ?? 0) - (a.trade_value ?? 0))
      .slice(0, 4)
      .map((pr) => ({ asset: pr as Player | Prospect, isProspect: true, teamCode: pr.org.toLowerCase() }));
    return [...mlbMatches, ...prosMatches].slice(0, 8);
  }, [quickPlayerQuery, initialLoading, players, prospects]);

  const handleQuickPlayerPick = (
    asset: Player | Prospect,
    isProspect: boolean,
    ownerTeam: string
  ) => {
    setQuickPlayerQuery('');
    if (!teamA) {
      // Place owner as Club 1 sending this player (goes into b_in)
      writeTradeToUrl(ownerTeam, teamB === ownerTeam ? null : teamB, [], [{ asset, isProspect }], false, 0, 0);
    } else if (ownerTeam === teamA) {
      // Add to Club 1's outgoing package (b_in)
      const tok = encodeAssetToken(asset, isProspect);
      const already = teamBReceiving.some((x) => encodeAssetToken(x.asset, x.isProspect) === tok);
      if (!already) {
        writeTradeToUrl(teamA, teamB, teamAReceiving, [...teamBReceiving, { asset, isProspect }], false);
      }
    } else if (!teamB || ownerTeam === teamB) {
      // Set owner as Club 2 and add to Club 2's outgoing package (a_in)
      const tok = encodeAssetToken(asset, isProspect);
      const already = teamAReceiving.some((x) => encodeAssetToken(x.asset, x.isProspect) === tok);
      const nextARec = ownerTeam === teamB ? (already ? teamAReceiving : [...teamAReceiving, { asset, isProspect }]) : [{ asset, isProspect }];
      writeTradeToUrl(teamA, ownerTeam, nextARec, teamBReceiving, false);
    } else {
      // Both clubs already chosen and this player is from a 3rd club -> replace Club 2
      writeTradeToUrl(teamA, ownerTeam, [{ asset, isProspect }], teamBReceiving, false, 0, bCashM);
    }
  };

  const handleAssetAdd = (receivingSide: 'A' | 'B', asset: Player | Prospect, isProspect: boolean) => {
    if (receivingSide === 'A') {
      writeTradeToUrl(teamA, teamB, [...teamAReceiving, { asset, isProspect }], teamBReceiving);
    } else {
      writeTradeToUrl(teamA, teamB, teamAReceiving, [...teamBReceiving, { asset, isProspect }]);
    }
  };

  const handleAssetRemove = (
    receivingSide: 'A' | 'B',
    asset: Player | Prospect,
    isProspect: boolean
  ) => {
    const tok = encodeAssetToken(asset, isProspect);
    if (receivingSide === 'A') {
      writeTradeToUrl(
        teamA,
        teamB,
        teamAReceiving.filter((x) => encodeAssetToken(x.asset, x.isProspect) !== tok),
        teamBReceiving
      );
    } else {
      writeTradeToUrl(
        teamA,
        teamB,
        teamAReceiving,
        teamBReceiving.filter((x) => encodeAssetToken(x.asset, x.isProspect) !== tok)
      );
    }
  };

  const handleResetTrade = () => {
    setSearchParams(new URLSearchParams(), { replace: true });
    setAnalysis(null);
    setError(null);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  // Build 3 realistic quick-start trade templates from live data when empty
  const quickScenarios = useMemo(() => {
    if (initialLoading || players.length === 0 || prospects.length === 0) return [];

    const buildTemplate = (tA: string, tB: string, label: string) => {
      const topMlbFromB = players
        .filter((p) => p.team?.toLowerCase() === tB && (p.trade_value ?? 0) > 15e6 && (p.trade_value ?? 0) < 95e6)
        .sort((a, b) => (b.trade_value ?? 0) - (a.trade_value ?? 0))[0];
      if (!topMlbFromB) return null;

      const targetVal = topMlbFromB.trade_value ?? 30e6;
      const orgProspectsA = prospects
        .filter((pr) => pr.org?.toLowerCase() === tA && (pr.trade_value ?? 0) > 3e6)
        .sort((a, b) => (b.trade_value ?? 0) - (a.trade_value ?? 0));

      const pkg: Prospect[] = [];
      let sum = 0;
      for (const pr of orgProspectsA) {
        if (pkg.length >= 2) break;
        if (sum + (pr.trade_value ?? 0) <= targetVal * 1.35 || pkg.length === 0) {
          pkg.push(pr);
          sum += pr.trade_value ?? 0;
        }
      }
      if (pkg.length === 0) return null;

      return {
        label,
        teamA: tA,
        teamB: tB,
        headline: `${tA.toUpperCase()} acquires ${topMlbFromB.name} (${formatCurrency(topMlbFromB.trade_value)})`,
        subline: `${tB.toUpperCase()} acquires ${pkg.map((p) => p.name).join(' + ')}`,
        apply: () =>
          writeTradeToUrl(
            tA,
            tB,
            [{ asset: topMlbFromB, isProspect: false }],
            pkg.map((p) => ({ asset: p, isProspect: true })),
            false
          ),
      };
    };

    return [
      buildTemplate('bos', 'sea', 'MLB Starter / Prospect Package'),
      buildTemplate('lad', 'chw', 'Contender Upgrade'),
      buildTemplate('nym', 'mia', 'Division Deal'),
    ].filter((x): x is NonNullable<typeof x> => x !== null);
  }, [initialLoading, players, prospects]);

  const renderTeamSelector = (
    side: 'A' | 'B',
    team: string | null,
    otherTeam: string | null
  ) => {
    const label = side === 'A' ? 'Select Club 1...' : 'Select Club 2...';

    if (team) {
      return (
        <div className="flex items-center justify-between rounded-md border border-gray-200 bg-white px-3.5 py-2.5 shadow-card">
          <div className="flex items-center gap-3 min-w-0">
            <span className="px-2 py-1 rounded text-xs font-mono font-bold bg-navy-700 text-white shrink-0">
              {team.toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="text-gray-900 font-bold text-sm truncate">
                {teamDivisions[team]?.name || team.toUpperCase()}
              </p>
              <p className="text-gray-500 text-[11px]">{teamDivisions[team]?.division}</p>
            </div>
          </div>
          <button
            onClick={() => handleTeamChange(side, null)}
            className="px-2 py-1 rounded text-xs text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
            title="Change club"
          >
            Change
          </button>
        </div>
      );
    }

    return (
      <div className="rounded-md border border-gray-300 bg-white shadow-card">
        <select
          onChange={(e) => handleTeamChange(side, e.target.value || null)}
          className="w-full bg-transparent rounded-md px-3.5 py-3 text-gray-700 text-sm font-medium focus:outline-none cursor-pointer"
          value=""
        >
          <option value="">{label}</option>
          {DIVISIONS.map((div) => (
            <optgroup key={div} label={div}>
              {Object.entries(teamDivisions)
                .filter(([code, info]) => info.division === div && code !== otherTeam)
                .sort((a, b) => a[1].name.localeCompare(b[1].name))
                .map(([code, info]) => (
                  <option key={code} value={code}>
                    {code.toUpperCase()} &mdash; {info.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </div>
    );
  };

  // Note on TradeMeter direction: side_a is teamA, side_b is teamB.
  // In TradeMeter, differential > 0 fills to the RIGHT (toward team2Name) unless aligned:
  // Wait — let's check TradeMeter: left: differential > 0 ? '50%' : `${50 - fillPct}%`.
  // Let's keep TradeMeter consistent by checking TradeMeter's labels!
  const hasAnySelection = Boolean(teamA || teamB);
  const hasAssets = teamAReceiving.length > 0 || teamBReceiving.length > 0;

  return (
    <div className="max-w-7xl mx-auto py-7 px-4 sm:px-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-4">
        <h1 className="text-2xl font-bold text-gray-900 tracking-tight font-display">
          Trade Simulator
        </h1>

        {hasAnySelection && (
          <div className="flex items-center gap-2 shrink-0">
            {teamA && teamB && hasAssets && (
              <button
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-800 shadow-sm transition-colors"
              >
                <svg className="w-3.5 h-3.5 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                </svg>
                {copied ? 'Link Copied' : 'Share Trade Link'}
              </button>
            )}
            <button
              onClick={handleResetTrade}
              className="px-3 py-1.5 rounded border border-gray-200 bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-200 text-xs font-medium text-gray-600 transition-colors"
            >
              Clear Trade
            </button>
          </div>
        )}
      </div>

      {initialLoading ? (
        <div className="bg-white rounded-md border border-gray-200 p-16 flex flex-col items-center justify-center">
          <div className="w-6 h-6 rounded-full border-2 border-gray-200 border-t-navy-700 animate-spin" />
          <p className="mt-3 text-gray-500 text-xs">Loading 40-man rosters &amp; prospect systems…</p>
        </div>
      ) : (
        <>
          {error && (
            <div className="border border-red-200 rounded-md px-4 py-3 mb-5 bg-red-50 text-red-700 text-xs">
              {error}
            </div>
          )}

          {/* Quick-Start Player Search Bar */}
          {(!teamA || !teamB) && (
            <div className="relative mb-4">
              <div className="relative">
                <svg
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text"
                  value={quickPlayerQuery}
                  onChange={(e) => setQuickPlayerQuery(e.target.value)}
                  placeholder={
                    teamA
                      ? 'Quick start: search any player or prospect from another club to set Club 2...'
                      : 'Quick start: search any MLB player or prospect (e.g. Tarik Skubal) to begin a trade...'
                  }
                  className="w-full pl-9 pr-4 py-2.5 rounded-md border border-gray-300 bg-white shadow-card text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-navy-600 transition-colors"
                />
              </div>
              {quickPlayerMatches.length > 0 && (
                <div className="absolute left-0 right-0 z-30 mt-1 bg-white border border-gray-200 rounded-md shadow-lg divide-y divide-gray-100 max-h-64 overflow-y-auto">
                  {quickPlayerMatches.map(({ asset, isProspect, teamCode }) => (
                    <button
                      key={`${isProspect ? 'p' : 'm'}-${encodeAssetToken(asset, isProspect)}`}
                      onClick={() => handleQuickPlayerPick(asset, isProspect, teamCode)}
                      className="w-full px-3.5 py-2 text-left hover:bg-amber-50/50 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded bg-navy-700 text-white font-mono text-[10px] font-bold shrink-0">
                          {teamCode.toUpperCase()}
                        </span>
                        <span className="text-xs font-semibold text-gray-900 truncate">{asset.name}</span>
                        <span className="text-[11px] text-gray-400 shrink-0">
                          {asset.position}
                          {isProspect ? ' · Prospect' : ''}
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-gray-700 tabular-nums shrink-0">
                        {formatCurrency(asset.trade_value)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Club Selector Bar */}
          <div className="grid md:grid-cols-[1fr,auto,1fr] gap-3 items-center mb-6">
            {renderTeamSelector('A', teamA, teamB)}

            <div className="flex items-center justify-center">
              <button
                onClick={handleSwapSides}
                disabled={!teamA && !teamB}
                title="Swap clubs"
                className="px-2.5 py-1.5 rounded border border-gray-200 bg-white text-gray-500 hover:text-gray-900 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-default text-xs font-mono transition-colors"
              >
                &harr;
              </button>
            </div>

            {renderTeamSelector('B', teamB, teamA)}
          </div>

          {/* Active Trade Builder */}
          {teamA && teamB ? (
            <div className="space-y-6">
              {/* Live Verdict & Breakdown on TOP when assets exist so you don't have to scroll past 600px of pickers */}
              {loading && (
                <div className="bg-white rounded-md border border-gray-200 px-4 py-4 flex items-center justify-center gap-2.5 text-xs text-gray-500">
                  <div className="w-4 h-4 rounded-full border-2 border-gray-200 border-t-navy-700 animate-spin" />
                  Recalculating package surplus…
                </div>
              )}

              {analysis && !loading && (
                <ValueDisplay
                  analysis={analysis}
                  team1Name={teamA.toUpperCase()}
                  team2Name={teamB.toUpperCase()}
                />
              )}

              {/* Roster Pickers — Left = Club A Sends (Club A's roster), Right = Club B Sends (Club B's roster) */}
              <div className="grid md:grid-cols-2 gap-4">
                <TeamPlayerList
                  team={teamA}
                  otherTeam={teamB}
                  availablePlayers={players.filter(
                    (p) => p.team?.toLowerCase() === teamA.toLowerCase()
                  )}
                  availableProspects={prospects.filter(
                    (p) => p.org?.toLowerCase() === teamA.toLowerCase()
                  )}
                  sendingAssets={teamBReceiving}
                  onAssetSelect={(asset, isProspect) => handleAssetAdd('B', asset, isProspect)}
                  onAssetRemove={(asset, isProspect) => handleAssetRemove('B', asset, isProspect)}
                  cashSentM={bCashM}
                  onCashSentChange={(nextM) =>
                    writeTradeToUrl(teamA, teamB, teamAReceiving, teamBReceiving, true, aCashM, nextM)
                  }
                />

                <TeamPlayerList
                  team={teamB}
                  otherTeam={teamA}
                  availablePlayers={players.filter(
                    (p) => p.team?.toLowerCase() === teamB.toLowerCase()
                  )}
                  availableProspects={prospects.filter(
                    (p) => p.org?.toLowerCase() === teamB.toLowerCase()
                  )}
                  sendingAssets={teamAReceiving}
                  onAssetSelect={(asset, isProspect) => handleAssetAdd('A', asset, isProspect)}
                  onAssetRemove={(asset, isProspect) => handleAssetRemove('A', asset, isProspect)}
                  cashSentM={aCashM}
                  onCashSentChange={(nextM) =>
                    writeTradeToUrl(teamA, teamB, teamAReceiving, teamBReceiving, true, nextM, bCashM)
                  }
                />
              </div>
            </div>
          ) : (
            /* Clean Quick-Start Templates when 0 or 1 club is chosen */
            <div className="bg-white rounded-md border border-gray-200 shadow-card p-5">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-gray-700 font-display">
                    {teamA || teamB
                      ? 'Select a second club above to begin adding players'
                      : 'Select two clubs above — or load an example framework'}
                  </h2>
                </div>
              </div>

              {!teamA && !teamB && quickScenarios.length > 0 && (
                <div className="grid sm:grid-cols-3 gap-3 mt-2">
                  {quickScenarios.map((sc, i) => (
                    <button
                      key={i}
                      onClick={sc.apply}
                      className="text-left p-3.5 rounded border border-gray-200 bg-[#FAF9F6] hover:bg-amber-50/40 hover:border-gray-300 transition-colors"
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          {sc.label}
                        </span>
                        <span className="text-[11px] font-mono font-bold text-accent-blue">
                          {sc.teamA.toUpperCase()} &harr; {sc.teamB.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-gray-900 truncate">{sc.headline}</p>
                      <p className="text-[11px] text-gray-500 truncate mt-0.5">{sc.subline}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default TradeAnalyzer;
