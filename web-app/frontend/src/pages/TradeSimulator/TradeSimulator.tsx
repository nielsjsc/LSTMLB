import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  analyzeTrade,
  analyzeMultiTeamTrade,
  Player,
  Prospect,
  TradeAnalysis,
  MultiTeamTradeAnalysis,
} from '../../services/api';
import { useTradeAssets } from '../../hooks/useApi';
import { teamDivisions } from '../../config/teams';
import { formatCurrency } from '../../utils/tradeValue';
import TeamPlayerList from './components/PlayerSelector/TeamPlayerList';
import ValueDisplay from './components/TradeBreakdown/ValueDisplay';
import MultiTeamValueDisplay from './components/TradeBreakdown/MultiTeamValueDisplay';
import TeamLogo from '../../components/TeamLogo';

const DIVISIONS = ['AL East', 'AL Central', 'AL West', 'NL East', 'NL Central', 'NL West'];

type AssetEntry = { asset: Player | Prospect; isProspect: boolean };
type SideKey = 'A' | 'B' | 'C';

function encodeAssetToken(asset: Player | Prospect, isProspect: boolean): string {
  if (isProspect) {
    return `p:${(asset as Prospect).id}`;
  }
  const p = asset as Player;
  return `m:${p.mlbam_id || p.fg_id}`;
}

function getAssetOwnerTeam(asset: Player | Prospect, isProspect: boolean): string {
  return (isProspect ? (asset as Prospect).org : (asset as Player).team)?.toLowerCase() || '';
}

function parseAssetTokens(
  raw: string | null,
  players: Player[],
  prospects: Prospect[],
  allowedSourceTeams: Array<string | null>
): AssetEntry[] {
  if (!raw) return [];
  const tokens = raw.split(',').map((t) => t.trim()).filter(Boolean);
  const out: AssetEntry[] = [];
  const allowed = new Set(
    allowedSourceTeams.filter((t): t is string => Boolean(t)).map((t) => t.toLowerCase())
  );

  for (const tok of tokens) {
    const [kind, idStr] = tok.includes(':') ? tok.split(':', 2) : ['m', tok];
    const numId = Number(idStr);
    if (!numId || isNaN(numId)) continue;

    if (kind === 'p') {
      const match = prospects.find(
        (pr) =>
          (pr.id === numId || pr.mlbam_id === numId) &&
          (allowed.size === 0 || allowed.has((pr.org || '').toLowerCase()))
      );
      if (match && !out.some((x) => x.isProspect && (x.asset as Prospect).id === match.id)) {
        out.push({ asset: match, isProspect: true });
      }
    } else {
      const match = players.find(
        (pl) =>
          (pl.mlbam_id === numId || pl.fg_id === numId) &&
          (allowed.size === 0 || allowed.has((pl.team || '').toLowerCase()))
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

const toAssetRequests = (items: AssetEntry[]) =>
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

const TradeAnalyzer = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { players, prospects, isLoading: initialLoading, error: assetsError } = useTradeAssets();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<TradeAnalysis | null>(null);
  const [multiAnalysis, setMultiAnalysis] = useState<MultiTeamTradeAnalysis | null>(null);
  const [copied, setCopied] = useState(false);
  const [quickPlayerQuery, setQuickPlayerQuery] = useState('');

  // Per-club active destination target in 3-team mode
  const [destChoice, setDestChoice] = useState<Record<SideKey, string>>({ A: '', B: '', C: '' });

  useEffect(() => {
    document.title = 'MLB Trade Simulator | BaseballValues';
  }, []);

  useEffect(() => {
    if (assetsError) setError(assetsError.message);
  }, [assetsError]);

  // Normalize team codes & mode from URL query
  const rawA = searchParams.get('a')?.toLowerCase() || null;
  const rawB = searchParams.get('b')?.toLowerCase() || null;
  const rawC = searchParams.get('c')?.toLowerCase() || null;
  const isThreeTeam = searchParams.get('mode') === '3' || Boolean(rawC);

  const teamA = rawA && teamDivisions[rawA] ? rawA : null;
  const teamB = rawB && teamDivisions[rawB] && rawB !== teamA ? rawB : null;
  const teamC =
    isThreeTeam && rawC && teamDivisions[rawC] && rawC !== teamA && rawC !== teamB ? rawC : null;

  const aInParam = searchParams.get('a_in');
  const bInParam = searchParams.get('b_in');
  const cInParam = searchParams.get('c_in');

  // 2-team cash params
  const aCashM = Math.max(0, Number(searchParams.get('a_cash') || 0) || 0);
  const bCashM = Math.max(0, Number(searchParams.get('b_cash') || 0) || 0);

  // 3-team directional cash params (sender -> receiver in $M)
  const cashAB = Math.max(0, Number(searchParams.get('cash_ab') || 0) || 0);
  const cashAC = Math.max(0, Number(searchParams.get('cash_ac') || 0) || 0);
  const cashBA = Math.max(0, Number(searchParams.get('cash_ba') || 0) || 0);
  const cashBC = Math.max(0, Number(searchParams.get('cash_bc') || 0) || 0);
  const cashCA = Math.max(0, Number(searchParams.get('cash_ca') || 0) || 0);
  const cashCB = Math.max(0, Number(searchParams.get('cash_cb') || 0) || 0);

  const teamAReceiving = useMemo(
    () =>
      initialLoading
        ? []
        : parseAssetTokens(aInParam, players, prospects, isThreeTeam ? [teamB, teamC] : [teamB]),
    [initialLoading, aInParam, players, prospects, isThreeTeam, teamB, teamC]
  );

  const teamBReceiving = useMemo(
    () =>
      initialLoading
        ? []
        : parseAssetTokens(bInParam, players, prospects, isThreeTeam ? [teamA, teamC] : [teamA]),
    [initialLoading, bInParam, players, prospects, isThreeTeam, teamA, teamC]
  );

  const teamCReceiving = useMemo(
    () =>
      initialLoading || !isThreeTeam
        ? []
        : parseAssetTokens(cInParam, players, prospects, [teamA, teamB]),
    [initialLoading, isThreeTeam, cInParam, players, prospects, teamA, teamB]
  );

  // Outgoing assets per club in 3-team mode + destination map
  const { teamASending, teamBSending, teamCSending, assetDestMap } = useMemo(() => {
    const destMap: Record<string, string> = {};
    const aOut: AssetEntry[] = [];
    const bOut: AssetEntry[] = [];
    const cOut: AssetEntry[] = [];

    const register = (items: AssetEntry[], receiverTeam: string | null) => {
      if (!receiverTeam) return;
      for (const item of items) {
        const owner = getAssetOwnerTeam(item.asset, item.isProspect);
        const tok = encodeAssetToken(item.asset, item.isProspect);
        destMap[tok] = receiverTeam;
        if (owner === teamA) aOut.push(item);
        else if (owner === teamB) bOut.push(item);
        else if (owner === teamC) cOut.push(item);
      }
    };

    register(teamAReceiving, teamA);
    register(teamBReceiving, teamB);
    register(teamCReceiving, teamC);

    return {
      teamASending: aOut,
      teamBSending: bOut,
      teamCSending: cOut,
      assetDestMap: destMap,
    };
  }, [teamAReceiving, teamBReceiving, teamCReceiving, teamA, teamB, teamC]);

  const writeTradeToUrl = (opts: {
    mode3?: boolean;
    a?: string | null;
    b?: string | null;
    c?: string | null;
    aRec?: AssetEntry[];
    bRec?: AssetEntry[];
    cRec?: AssetEntry[];
    aCash?: number;
    bCash?: number;
    cAB?: number;
    cAC?: number;
    cBA?: number;
    cBC?: number;
    cCA?: number;
    cCB?: number;
    replace?: boolean;
  }) => {
    const m3 = opts.mode3 ?? isThreeTeam;
    const nA = opts.a !== undefined ? opts.a : teamA;
    const nB = opts.b !== undefined ? opts.b : teamB;
    const nC = m3 ? (opts.c !== undefined ? opts.c : teamC) : null;
    const nARec = opts.aRec ?? teamAReceiving;
    const nBRec = opts.bRec ?? teamBReceiving;
    const nCRec = m3 ? (opts.cRec ?? teamCReceiving) : [];

    const next = new URLSearchParams();
    if (m3) next.set('mode', '3');
    if (nA) next.set('a', nA.toUpperCase());
    if (nB) next.set('b', nB.toUpperCase());
    if (m3 && nC) next.set('c', nC.toUpperCase());

    if (nARec.length > 0) {
      next.set('a_in', nARec.map((x) => encodeAssetToken(x.asset, x.isProspect)).join(','));
    }
    if (nBRec.length > 0) {
      next.set('b_in', nBRec.map((x) => encodeAssetToken(x.asset, x.isProspect)).join(','));
    }
    if (m3 && nCRec.length > 0) {
      next.set('c_in', nCRec.map((x) => encodeAssetToken(x.asset, x.isProspect)).join(','));
    }

    if (!m3) {
      const nAC = opts.aCash ?? aCashM;
      const nBC = opts.bCash ?? bCashM;
      if (nAC > 0) next.set('a_cash', String(nAC));
      if (nBC > 0) next.set('b_cash', String(nBC));
    } else {
      const pairs: Array<[string, number]> = [
        ['cash_ab', opts.cAB ?? cashAB],
        ['cash_ac', opts.cAC ?? cashAC],
        ['cash_ba', opts.cBA ?? cashBA],
        ['cash_bc', opts.cBC ?? cashBC],
        ['cash_ca', opts.cCA ?? cashCA],
        ['cash_cb', opts.cCB ?? cashCB],
      ];
      for (const [k, v] of pairs) {
        if (v > 0) next.set(k, String(v));
      }
    }

    setSearchParams(next, { replace: opts.replace ?? true });
  };

  // Automatically analyze whenever URL trade assets or cash change
  useEffect(() => {
    if (initialLoading) return;

    if (isThreeTeam) {
      setAnalysis(null);
      const totalCash = cashAB + cashAC + cashBA + cashBC + cashCA + cashCB;
      if (
        !teamA ||
        !teamB ||
        !teamC ||
        (teamAReceiving.length === 0 &&
          teamBReceiving.length === 0 &&
          teamCReceiving.length === 0 &&
          totalCash === 0)
      ) {
        setMultiAnalysis(null);
        return;
      }

      let cancelled = false;
      const run = async () => {
        setLoading(true);
        try {
          const res = await analyzeMultiTeamTrade([
            {
              team: teamA.toUpperCase(),
              receiving_assets: toAssetRequests(teamAReceiving),
              sending_assets: toAssetRequests(teamASending),
              cash_received: (cashBA + cashCA) * 1_000_000,
              cash_sent: (cashAB + cashAC) * 1_000_000,
            },
            {
              team: teamB.toUpperCase(),
              receiving_assets: toAssetRequests(teamBReceiving),
              sending_assets: toAssetRequests(teamBSending),
              cash_received: (cashAB + cashCB) * 1_000_000,
              cash_sent: (cashBA + cashBC) * 1_000_000,
            },
            {
              team: teamC.toUpperCase(),
              receiving_assets: toAssetRequests(teamCReceiving),
              sending_assets: toAssetRequests(teamCSending),
              cash_received: (cashAC + cashBC) * 1_000_000,
              cash_sent: (cashCA + cashCB) * 1_000_000,
            },
          ]);
          if (!cancelled) {
            setMultiAnalysis(res);
            setError(null);
          }
        } catch (err) {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : 'Failed to analyze 3-team trade');
            setMultiAnalysis(null);
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      };
      run();
      return () => {
        cancelled = true;
      };
    }

    // Standard 2-team mode
    setMultiAnalysis(null);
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
        const res = await analyzeTrade(
          toAssetRequests(teamAReceiving),
          toAssetRequests(teamBReceiving),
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
  }, [
    initialLoading,
    isThreeTeam,
    teamA,
    teamB,
    teamC,
    teamAReceiving,
    teamBReceiving,
    teamCReceiving,
    teamASending,
    teamBSending,
    teamCSending,
    aCashM,
    bCashM,
    cashAB,
    cashAC,
    cashBA,
    cashBC,
    cashCA,
    cashCB,
  ]);

  const handleModeSwitch = (nextThreeTeam: boolean) => {
    if (nextThreeTeam === isThreeTeam) return;
    if (nextThreeTeam) {
      writeTradeToUrl({
        mode3: true,
        c: teamC,
        cAB: bCashM,
        cBA: aCashM,
        cAC: 0,
        cBC: 0,
        cCA: 0,
        cCB: 0,
        replace: false,
      });
    } else {
      // Switching back to 2-team drops Club C and any assets owned by or sent to Club C
      const cleanARec = teamAReceiving.filter(
        (x) => getAssetOwnerTeam(x.asset, x.isProspect) === teamB
      );
      const cleanBRec = teamBReceiving.filter(
        (x) => getAssetOwnerTeam(x.asset, x.isProspect) === teamA
      );
      writeTradeToUrl({
        mode3: false,
        c: null,
        aRec: cleanARec,
        bRec: cleanBRec,
        cRec: [],
        aCash: cashBA,
        bCash: cashAB,
        replace: false,
      });
    }
  };

  const handleTeamChange = (side: SideKey, nextTeam: string | null) => {
    if (!isThreeTeam) {
      if (side === 'A') {
        writeTradeToUrl({ a: nextTeam, bRec: [], bCash: 0 });
      } else {
        writeTradeToUrl({ b: nextTeam, aRec: [], aCash: 0 });
      }
      return;
    }

    // In 3-team mode, drop any assets owned by the replaced club
    const oldTeam = side === 'A' ? teamA : side === 'B' ? teamB : teamC;
    const dropOld = (items: AssetEntry[]) =>
      oldTeam ? items.filter((x) => getAssetOwnerTeam(x.asset, x.isProspect) !== oldTeam) : items;

    if (side === 'A') {
      writeTradeToUrl({
        a: nextTeam,
        aRec: teamAReceiving,
        bRec: dropOld(teamBReceiving),
        cRec: dropOld(teamCReceiving),
        cAB: 0,
        cAC: 0,
      });
    } else if (side === 'B') {
      writeTradeToUrl({
        b: nextTeam,
        aRec: dropOld(teamAReceiving),
        bRec: teamBReceiving,
        cRec: dropOld(teamCReceiving),
        cBA: 0,
        cBC: 0,
      });
    } else {
      writeTradeToUrl({
        c: nextTeam,
        aRec: dropOld(teamAReceiving),
        bRec: dropOld(teamBReceiving),
        cRec: teamCReceiving,
        cCA: 0,
        cCB: 0,
      });
    }
  };

  const handleSwapSides = () => {
    writeTradeToUrl({
      a: teamB,
      b: teamA,
      aRec: teamBReceiving,
      bRec: teamAReceiving,
      aCash: bCashM,
      bCash: aCashM,
    });
  };

  // Quick-start player search across all 30 clubs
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
    const tok = encodeAssetToken(asset, isProspect);
    if (!teamA) {
      writeTradeToUrl({
        a: ownerTeam,
        b: teamB === ownerTeam ? null : teamB,
        aRec: [],
        bRec: [{ asset, isProspect }],
        cRec: [],
        aCash: 0,
        bCash: 0,
        replace: false,
      });
    } else if (ownerTeam === teamA) {
      const already = teamBReceiving.some((x) => encodeAssetToken(x.asset, x.isProspect) === tok);
      if (!already) {
        writeTradeToUrl({ bRec: [...teamBReceiving, { asset, isProspect }], replace: false });
      }
    } else if (!teamB || ownerTeam === teamB) {
      const already = teamAReceiving.some((x) => encodeAssetToken(x.asset, x.isProspect) === tok);
      const nextARec =
        ownerTeam === teamB
          ? already
            ? teamAReceiving
            : [...teamAReceiving, { asset, isProspect }]
          : [{ asset, isProspect }];
      writeTradeToUrl({ b: ownerTeam, aRec: nextARec, replace: false });
    } else if (isThreeTeam && (!teamC || ownerTeam === teamC)) {
      const already = teamAReceiving.some((x) => encodeAssetToken(x.asset, x.isProspect) === tok);
      const nextARec = already ? teamAReceiving : [...teamAReceiving, { asset, isProspect }];
      writeTradeToUrl({ c: ownerTeam, aRec: nextARec, replace: false });
    } else {
      writeTradeToUrl({ b: ownerTeam, aRec: [{ asset, isProspect }], aCash: 0, replace: false });
    }
  };

  const handleAssetAdd = (receivingSide: SideKey, asset: Player | Prospect, isProspect: boolean) => {
    const tok = encodeAssetToken(asset, isProspect);
    // Ensure asset isn't duplicated in any receiving list
    const nextA = teamAReceiving.filter((x) => encodeAssetToken(x.asset, x.isProspect) !== tok);
    const nextB = teamBReceiving.filter((x) => encodeAssetToken(x.asset, x.isProspect) !== tok);
    const nextC = teamCReceiving.filter((x) => encodeAssetToken(x.asset, x.isProspect) !== tok);

    if (receivingSide === 'A') nextA.push({ asset, isProspect });
    else if (receivingSide === 'B') nextB.push({ asset, isProspect });
    else nextC.push({ asset, isProspect });

    writeTradeToUrl({ aRec: nextA, bRec: nextB, cRec: nextC });
  };

  const handleAssetRemove = (
    receivingSide: SideKey | 'ANY',
    asset: Player | Prospect,
    isProspect: boolean
  ) => {
    const tok = encodeAssetToken(asset, isProspect);
    const drop = (arr: AssetEntry[]) => arr.filter((x) => encodeAssetToken(x.asset, x.isProspect) !== tok);
    writeTradeToUrl({
      aRec: receivingSide === 'A' || receivingSide === 'ANY' ? drop(teamAReceiving) : teamAReceiving,
      bRec: receivingSide === 'B' || receivingSide === 'ANY' ? drop(teamBReceiving) : teamBReceiving,
      cRec: receivingSide === 'C' || receivingSide === 'ANY' ? drop(teamCReceiving) : teamCReceiving,
    });
  };

  const handleToggleAssetDestination = (
    senderSide: SideKey,
    asset: Player | Prospect,
    isProspect: boolean
  ) => {
    const tok = encodeAssetToken(asset, isProspect);
    const currentDestTeam = assetDestMap[tok];
    const partnerSides: SideKey[] =
      senderSide === 'A' ? ['B', 'C'] : senderSide === 'B' ? ['A', 'C'] : ['A', 'B'];
    const teamOf = (s: SideKey) => (s === 'A' ? teamA : s === 'B' ? teamB : teamC);
    const targetSide =
      currentDestTeam === teamOf(partnerSides[0]) ? partnerSides[1] : partnerSides[0];
    handleAssetAdd(targetSide, asset, isProspect);
  };

  const handleResetTrade = () => {
    const next = new URLSearchParams();
    if (isThreeTeam) next.set('mode', '3');
    setSearchParams(next, { replace: true });
    setAnalysis(null);
    setMultiAnalysis(null);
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

  const renderTeamSelector = (
    side: SideKey,
    team: string | null,
    excludedTeams: Array<string | null>
  ) => {
    const label =
      side === 'A' ? 'Select Team 1...' : side === 'B' ? 'Select Team 2...' : 'Select Team 3...';
    const excluded = new Set(excludedTeams.filter(Boolean));

    if (team) {
      return (
        <div className="flex items-center justify-between border border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <TeamLogo team={team} size={30} />
            <div className="min-w-0">
              <p className="text-slate-900 font-bold text-sm truncate">
                {teamDivisions[team]?.name || team.toUpperCase()}
              </p>
              <p className="text-slate-500 text-xs">{teamDivisions[team]?.division}</p>
            </div>
          </div>
          <button
            onClick={() => handleTeamChange(side, null)}
            className="px-2.5 py-1 rounded-sm text-xs font-medium text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors"
            title="Change team"
          >
            Change
          </button>
        </div>
      );
    }

    return (
      <div className="border border-slate-300 bg-white">
        <select
          onChange={(e) => handleTeamChange(side, e.target.value || null)}
          className="w-full bg-transparent px-3.5 py-3 text-slate-700 text-sm font-medium focus:outline-none cursor-pointer"
          value=""
        >
          <option value="">{label}</option>
          {DIVISIONS.map((div) => (
            <optgroup key={div} label={div}>
              {Object.entries(teamDivisions)
                .filter(([code, info]) => info.division === div && !excluded.has(code))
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

  const hasAnySelection = Boolean(teamA || teamB || teamC);
  const allTeamsReady = isThreeTeam ? Boolean(teamA && teamB && teamC) : Boolean(teamA && teamB);
  const hasAssets =
    teamAReceiving.length > 0 || teamBReceiving.length > 0 || teamCReceiving.length > 0;

  // Resolve active destination for each club in 3-team mode
  const activeDestA =
    destChoice.A && (destChoice.A === teamB || destChoice.A === teamC)
      ? destChoice.A
      : teamB || '';
  const activeDestB =
    destChoice.B && (destChoice.B === teamA || destChoice.B === teamC)
      ? destChoice.B
      : teamA || '';
  const activeDestC =
    destChoice.C && (destChoice.C === teamA || destChoice.C === teamB)
      ? destChoice.C
      : teamA || '';

  const sideKeyForTeam = (code: string): SideKey =>
    code === teamA ? 'A' : code === teamB ? 'B' : 'C';

  return (
    <div className="bg-white">
      {/* Header Band */}
      <div className="bg-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-900 tracking-tight font-display leading-none">
              MLB Trade Simulator
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Build a 2- or 3-team deal with live surplus values, package consolidation, and cash retention.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* 2-Team / 3-Team Mode Toggle */}
            <div className="inline-flex border border-slate-300 bg-white">
              <button
                type="button"
                onClick={() => handleModeSwitch(false)}
                className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                  !isThreeTeam
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                2-Team
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch(true)}
                className={`px-3 py-1.5 text-xs font-semibold border-l border-slate-300 transition-colors ${
                  isThreeTeam
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                3-Team
              </button>
            </div>

            {allTeamsReady && hasAssets && (
              <button
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 transition-colors"
              >
                <svg className="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                </svg>
                {copied ? 'Link Copied' : 'Share Trade Link'}
              </button>
            )}

            {hasAnySelection && (
              <button
                onClick={handleResetTrade}
                className="px-3 py-1.5 rounded-sm border border-slate-300 bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-200 text-xs font-medium text-slate-600 transition-colors"
              >
                Clear Trade
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto py-6 px-4 sm:px-6">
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
            {!allTeamsReady && (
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
                      isThreeTeam && teamA && teamB
                        ? 'Quick start: search any player or prospect to add Club 3...'
                        : teamA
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
            {isThreeTeam ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center mb-6">
                {renderTeamSelector('A', teamA, [teamB, teamC])}
                {renderTeamSelector('B', teamB, [teamA, teamC])}
                {renderTeamSelector('C', teamC, [teamA, teamB])}
              </div>
            ) : (
              <div className="grid md:grid-cols-[1fr,auto,1fr] gap-3 items-center mb-6">
                {renderTeamSelector('A', teamA, [teamB])}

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

                {renderTeamSelector('B', teamB, [teamA])}
              </div>
            )}

            {/* Active Trade Builder */}
            {allTeamsReady ? (
              <div className="space-y-6">
                {loading && (
                  <div className="bg-white rounded-md border border-gray-200 px-4 py-4 flex items-center justify-center gap-2.5 text-xs text-gray-500">
                    <div className="w-4 h-4 rounded-full border-2 border-gray-200 border-t-navy-700 animate-spin" />
                    Recalculating package surplus…
                  </div>
                )}

                {!isThreeTeam && analysis && !loading && teamA && teamB && (
                  <ValueDisplay
                    analysis={analysis}
                    team1Name={teamA.toUpperCase()}
                    team2Name={teamB.toUpperCase()}
                  />
                )}

                {isThreeTeam && multiAnalysis && !loading && (
                  <MultiTeamValueDisplay analysis={multiAnalysis} />
                )}

                {/* Roster Pickers */}
                {isThreeTeam && teamA && teamB && teamC ? (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <TeamPlayerList
                      team={teamA}
                      otherTeam={activeDestA}
                      destinationTeams={[teamB, teamC]}
                      activeDestination={activeDestA}
                      onActiveDestinationChange={(d) => setDestChoice((prev) => ({ ...prev, A: d }))}
                      assetDestinations={assetDestMap}
                      onAssetDestinationToggle={(asset, isP) =>
                        handleToggleAssetDestination('A', asset, isP)
                      }
                      availablePlayers={players.filter(
                        (p) => p.team?.toLowerCase() === teamA.toLowerCase()
                      )}
                      availableProspects={prospects.filter(
                        (p) => p.org?.toLowerCase() === teamA.toLowerCase()
                      )}
                      sendingAssets={teamASending}
                      onAssetSelect={(asset, isP) =>
                        handleAssetAdd(sideKeyForTeam(activeDestA), asset, isP)
                      }
                      onAssetRemove={(asset, isP) => handleAssetRemove('ANY', asset, isP)}
                      cashSentM={0}
                      onCashSentChange={() => {}}
                      cashSentByDest={{ [teamB]: cashAB, [teamC]: cashAC }}
                      onCashSentByDestChange={(dest, nextM) =>
                        dest === teamB
                          ? writeTradeToUrl({ cAB: nextM })
                          : writeTradeToUrl({ cAC: nextM })
                      }
                    />

                    <TeamPlayerList
                      team={teamB}
                      otherTeam={activeDestB}
                      destinationTeams={[teamA, teamC]}
                      activeDestination={activeDestB}
                      onActiveDestinationChange={(d) => setDestChoice((prev) => ({ ...prev, B: d }))}
                      assetDestinations={assetDestMap}
                      onAssetDestinationToggle={(asset, isP) =>
                        handleToggleAssetDestination('B', asset, isP)
                      }
                      availablePlayers={players.filter(
                        (p) => p.team?.toLowerCase() === teamB.toLowerCase()
                      )}
                      availableProspects={prospects.filter(
                        (p) => p.org?.toLowerCase() === teamB.toLowerCase()
                      )}
                      sendingAssets={teamBSending}
                      onAssetSelect={(asset, isP) =>
                        handleAssetAdd(sideKeyForTeam(activeDestB), asset, isP)
                      }
                      onAssetRemove={(asset, isP) => handleAssetRemove('ANY', asset, isP)}
                      cashSentM={0}
                      onCashSentChange={() => {}}
                      cashSentByDest={{ [teamA]: cashBA, [teamC]: cashBC }}
                      onCashSentByDestChange={(dest, nextM) =>
                        dest === teamA
                          ? writeTradeToUrl({ cBA: nextM })
                          : writeTradeToUrl({ cBC: nextM })
                      }
                    />

                    <TeamPlayerList
                      team={teamC}
                      otherTeam={activeDestC}
                      destinationTeams={[teamA, teamB]}
                      activeDestination={activeDestC}
                      onActiveDestinationChange={(d) => setDestChoice((prev) => ({ ...prev, C: d }))}
                      assetDestinations={assetDestMap}
                      onAssetDestinationToggle={(asset, isP) =>
                        handleToggleAssetDestination('C', asset, isP)
                      }
                      availablePlayers={players.filter(
                        (p) => p.team?.toLowerCase() === teamC.toLowerCase()
                      )}
                      availableProspects={prospects.filter(
                        (p) => p.org?.toLowerCase() === teamC.toLowerCase()
                      )}
                      sendingAssets={teamCSending}
                      onAssetSelect={(asset, isP) =>
                        handleAssetAdd(sideKeyForTeam(activeDestC), asset, isP)
                      }
                      onAssetRemove={(asset, isP) => handleAssetRemove('ANY', asset, isP)}
                      cashSentM={0}
                      onCashSentChange={() => {}}
                      cashSentByDest={{ [teamA]: cashCA, [teamB]: cashCB }}
                      onCashSentByDestChange={(dest, nextM) =>
                        dest === teamA
                          ? writeTradeToUrl({ cCA: nextM })
                          : writeTradeToUrl({ cCB: nextM })
                      }
                    />
                  </div>
                ) : teamA && teamB ? (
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
                      onCashSentChange={(nextM) => writeTradeToUrl({ bCash: nextM })}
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
                      onCashSentChange={(nextM) => writeTradeToUrl({ aCash: nextM })}
                    />
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="bg-white rounded-md border border-gray-200 shadow-card px-5 py-8 text-center">
                <p className="text-xs font-medium text-gray-500">
                  {isThreeTeam
                    ? 'Select all three clubs above (or search players) to start building your 3-team trade.'
                    : teamA || teamB
                    ? 'Select a second team above (or search a player) to start building your trade.'
                    : 'Select two teams above — or search any MLB player or prospect to start building a trade.'}
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default TradeAnalyzer;
