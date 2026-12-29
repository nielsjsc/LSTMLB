import { useState, useEffect, useMemo, useRef } from 'react';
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
import { foldText } from '../../utils/text';
import { trackEvent } from '../../utils/analytics';
import TeamPlayerList from './components/PlayerSelector/TeamPlayerList';
import ValueDisplay from './components/TradeBreakdown/ValueDisplay';
import MultiTeamValueDisplay from './components/TradeBreakdown/MultiTeamValueDisplay';
import {
  copyShareCardOrDownload,
  downloadShareCard,
  shareOrDownloadMobileCard,
} from '../../utils/shareCardExport';
import TeamLogo from '../../components/TeamLogo';
import ReferenceTable from '../../components/ReferenceTable';
import TradeShareCard, { ShareCardColumnData } from './components/TradeShareCard';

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
      const matchTok = match ? encodeAssetToken(match, false) : '';
      if (
        match &&
        !out.some((x) => !x.isProspect && encodeAssetToken(x.asset, false) === matchTok)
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
  const [cardExportStatus, setCardExportStatus] = useState<'idle' | 'busy' | 'copied' | 'downloaded'>('idle');
  const shareCardRef = useRef<HTMLDivElement | null>(null);
  const [quickPlayerQuery, setQuickPlayerQuery] = useState('');
  const [mobileAddSide, setMobileAddSide] = useState<SideKey | null>(null);
  const [mobileAddQuery, setMobileAddQuery] = useState('');
  const [mobileCashOpen, setMobileCashOpen] = useState<Record<SideKey, boolean>>({
    A: false,
    B: false,
    C: false,
  });
  const mobileSearchInputRef = useRef<HTMLInputElement | null>(null);

  // Lock body scroll when mobile search overlay or verdict breakdown sheet is open
  useEffect(() => {
    if (!mobileAddSide) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileAddSide]);

  useEffect(() => {
    if (mobileAddSide) {
      setTimeout(() => mobileSearchInputRef.current?.focus(), 30);
    } else {
      setMobileAddQuery('');
    }
  }, [mobileAddSide]);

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

  // Outgoing assets per club in 3-team mode + global set of already-picked tokens
  const { teamASending, teamBSending, teamCSending, usedAssetTokens } = useMemo(() => {
    const used = new Set<string>();
    const aOut: AssetEntry[] = [];
    const bOut: AssetEntry[] = [];
    const cOut: AssetEntry[] = [];

    const register = (items: AssetEntry[]) => {
      for (const item of items) {
        const owner = getAssetOwnerTeam(item.asset, item.isProspect);
        used.add(encodeAssetToken(item.asset, item.isProspect));
        if (owner === teamA) aOut.push(item);
        else if (owner === teamB) bOut.push(item);
        else if (owner === teamC) cOut.push(item);
      }
    };

    register(teamAReceiving);
    register(teamBReceiving);
    register(teamCReceiving);

    return {
      teamASending: aOut,
      teamBSending: bOut,
      teamCSending: cOut,
      usedAssetTokens: used,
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
    const q = foldText(quickPlayerQuery.trim());
    if (q.length < 2 || initialLoading) return [];
    const mlbMatches = players
      .filter((p) => p.team && teamDivisions[p.team.toLowerCase()] && foldText(p.name).includes(q))
      .sort((a, b) => (b.trade_value ?? -999e6) - (a.trade_value ?? -999e6))
      .slice(0, 6)
      .map((p) => ({ asset: p as Player | Prospect, isProspect: false, teamCode: p.team.toLowerCase() }));
    const prosMatches = prospects
      .filter((pr) => pr.org && teamDivisions[pr.org.toLowerCase()] && foldText(pr.name).includes(q))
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
    trackEvent('trade_sim_add_player', {
      team: ownerTeam.toUpperCase(),
      player_name: asset.name,
      position: asset.position || (isProspect ? 'Prospect' : 'MLB'),
    });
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
    const ownerTeam = getAssetOwnerTeam(asset, isProspect);
    trackEvent('trade_sim_add_player', {
      team: (ownerTeam || '').toUpperCase(),
      player_name: asset.name,
      position: asset.position || (isProspect ? 'Prospect' : 'MLB'),
    });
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

  const handleResetTrade = () => {
    trackEvent('trade_sim_reset', { mode: isThreeTeam ? '3-team' : '2-team' });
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
      trackEvent('trade_sim_share', { mode: isThreeTeam ? '3-team' : '2-team' });
      trackEvent('share_or_export', { feature: 'copy_trade_link', page: 'trade_simulator' });
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const teamsSelectedForCard = isThreeTeam
    ? Boolean(teamA && teamB && teamC)
    : Boolean(teamA && teamB);
  const totalCashForCard = isThreeTeam
    ? cashAB + cashAC + cashBA + cashBC + cashCA + cashCB
    : aCashM + bCashM;
  const hasAssetsOrCashForCard =
    teamAReceiving.length > 0 ||
    teamBReceiving.length > 0 ||
    teamCReceiving.length > 0 ||
    totalCashForCard > 0;
  const canExportCard = Boolean(
    teamsSelectedForCard &&
      hasAssetsOrCashForCard &&
      !loading &&
      ((!isThreeTeam && analysis && teamA && teamB) ||
        (isThreeTeam && multiAnalysis && teamA && teamB && teamC))
  );

  const shareCardColumns = useMemo<ShareCardColumnData[]>(() => {
    if (!isThreeTeam && analysis && teamA && teamB) {
      const aTotal = analysis.side_a.consolidated_surplus;
      const bTotal = analysis.side_b.consolidated_surplus;
      return [
        {
          teamCode: teamA,
          assets: teamAReceiving,
          cashItems: aCashM > 0 ? [{ fromTeam: teamB, amountM: aCashM }] : [],
          totalReceived: aTotal,
          netSurplus: aTotal - bTotal,
          consolidationPenalty: analysis.side_a.consolidation_penalty || 0,
        },
        {
          teamCode: teamB,
          assets: teamBReceiving,
          cashItems: bCashM > 0 ? [{ fromTeam: teamA, amountM: bCashM }] : [],
          totalReceived: bTotal,
          netSurplus: bTotal - aTotal,
          consolidationPenalty: analysis.side_b.consolidation_penalty || 0,
        },
      ];
    }
    if (isThreeTeam && multiAnalysis && teamA && teamB && teamC) {
      const sideSpecs = [
        {
          code: teamA,
          assets: teamAReceiving,
          cash: [
            ...(cashBA > 0 ? [{ fromTeam: teamB, amountM: cashBA }] : []),
            ...(cashCA > 0 ? [{ fromTeam: teamC, amountM: cashCA }] : []),
          ],
        },
        {
          code: teamB,
          assets: teamBReceiving,
          cash: [
            ...(cashAB > 0 ? [{ fromTeam: teamA, amountM: cashAB }] : []),
            ...(cashCB > 0 ? [{ fromTeam: teamC, amountM: cashCB }] : []),
          ],
        },
        {
          code: teamC,
          assets: teamCReceiving,
          cash: [
            ...(cashAC > 0 ? [{ fromTeam: teamA, amountM: cashAC }] : []),
            ...(cashBC > 0 ? [{ fromTeam: teamB, amountM: cashBC }] : []),
          ],
        },
      ];
      return sideSpecs.map((spec) => {
        const match = multiAnalysis.sides.find(
          (s) => s.team.toLowerCase() === spec.code.toLowerCase()
        );
        return {
          teamCode: spec.code,
          assets: spec.assets,
          cashItems: spec.cash,
          totalReceived: match?.receiving.consolidated_surplus ?? 0,
          netSurplus: match?.net_surplus ?? 0,
          consolidationPenalty: match?.receiving.consolidation_penalty ?? 0,
        };
      });
    }
    return [];
  }, [
    isThreeTeam,
    analysis,
    multiAnalysis,
    teamA,
    teamB,
    teamC,
    teamAReceiving,
    teamBReceiving,
    teamCReceiving,
    aCashM,
    bCashM,
    cashAB,
    cashAC,
    cashBA,
    cashBC,
    cashCA,
    cashCB,
  ]);

  const getExportFilename = () => {
    const codes = [teamA, teamB, isThreeTeam ? teamC : null]
      .filter((c): c is string => Boolean(c))
      .map((c) => c.toUpperCase());
    return `baseballvalues-${codes.join('-') || 'trade'}.png`;
  };

  const handleCopyCard = async () => {
    if (!canExportCard || cardExportStatus === 'busy' || !shareCardRef.current) return;
    setCardExportStatus('busy');
    try {
      const outcome = await copyShareCardOrDownload(shareCardRef.current, getExportFilename());
      trackEvent('share_or_export', {
        feature: outcome === 'copied' ? 'trade_card_copy' : 'trade_card_download',
        page: 'trade_simulator',
      });
      setCardExportStatus(outcome);
      setTimeout(() => setCardExportStatus('idle'), 2000);
    } catch {
      setCardExportStatus('idle');
    }
  };

  const handleDownloadCard = async () => {
    if (!canExportCard || cardExportStatus === 'busy' || !shareCardRef.current) return;
    setCardExportStatus('busy');
    try {
      await downloadShareCard(shareCardRef.current, getExportFilename());
      trackEvent('share_or_export', { feature: 'trade_card_download', page: 'trade_simulator' });
      setCardExportStatus('downloaded');
      setTimeout(() => setCardExportStatus('idle'), 2000);
    } catch {
      setCardExportStatus('idle');
    }
  };

  const handleMobileShareCard = async () => {
    if (!canExportCard || cardExportStatus === 'busy' || !shareCardRef.current) return;
    setCardExportStatus('busy');
    try {
      const outcome = await shareOrDownloadMobileCard(
        shareCardRef.current,
        getExportFilename(),
        'BaseballValues Trade'
      );
      trackEvent('share_or_export', {
        feature: outcome === 'shared' ? 'trade_card_share' : 'trade_card_download',
        page: 'trade_simulator',
      });
      setCardExportStatus(outcome === 'downloaded' ? 'downloaded' : 'idle');
      if (outcome === 'downloaded') {
        setTimeout(() => setCardExportStatus('idle'), 2000);
      }
    } catch {
      setCardExportStatus('idle');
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
            className="px-2.5 py-1 rounded-sm text-xs font-medium text-slate-500 hover:text-loss hover:bg-red-50 transition-colors"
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

  const fmtSignedM = (v: number) => {
    const m = v / 1_000_000;
    const sign = m > 0.04 ? '+' : m < -0.04 ? '-' : '';
    return `${sign}$${Math.abs(m).toFixed(1)}M`;
  };

  const fmtPlainM = (v: number) => {
    const m = v / 1_000_000;
    const sign = m < -0.04 ? '-' : '';
    return `${sign}$${Math.abs(m).toFixed(1)}M`;
  };

  // Partner pool for the active mobile "+ Add Player" top-aligned search overlay
  const mobileAddCandidates = useMemo(() => {
    if (!mobileAddSide) return [];
    const partnerTeams = (
      isThreeTeam
        ? mobileAddSide === 'A'
          ? [teamB, teamC]
          : mobileAddSide === 'B'
          ? [teamA, teamC]
          : [teamA, teamB]
        : mobileAddSide === 'A'
        ? [teamB]
        : [teamA]
    ).filter((t): t is string => Boolean(t));
    if (partnerTeams.length === 0) return [];
    const partnerSet = new Set(partnerTeams.map((t) => t.toLowerCase()));
    const q = foldText(mobileAddQuery.trim());

    const mlb = players
      .filter((p) => {
        const t = p.team?.toLowerCase() || '';
        if (!partnerSet.has(t)) return false;
        return !q || foldText(p.name).includes(q) || foldText(p.position || '').includes(q);
      })
      .map((p) => ({
        asset: p as Player | Prospect,
        isProspect: false,
        teamCode: (p.team || '').toUpperCase(),
        tv: p.trade_value ?? 0,
      }));

    const pros = prospects
      .filter((pr) => {
        const o = pr.org?.toLowerCase() || '';
        if (!partnerSet.has(o)) return false;
        return !q || foldText(pr.name).includes(q) || foldText(pr.position || '').includes(q);
      })
      .map((pr) => ({
        asset: pr as Player | Prospect,
        isProspect: true,
        teamCode: (pr.org || '').toUpperCase(),
        tv: pr.trade_value ?? 0,
      }));

    return [...mlb, ...pros]
      .filter((item) => !usedAssetTokens.has(encodeAssetToken(item.asset, item.isProspect)))
      .sort((a, b) => b.tv - a.tv)
      .slice(0, 60);
  }, [mobileAddSide, mobileAddQuery, isThreeTeam, teamA, teamB, teamC, players, prospects, usedAssetTokens]);

  const getMobileTeamReceived = (side: SideKey): number | null => {
    if (!isThreeTeam && analysis) {
      return side === 'A'
        ? analysis.side_a.consolidated_surplus
        : side === 'B'
        ? analysis.side_b.consolidated_surplus
        : null;
    }
    if (isThreeTeam && multiAnalysis) {
      const code = side === 'A' ? teamA : side === 'B' ? teamB : teamC;
      const found = multiAnalysis.sides.find((s) => s.team.toLowerCase() === code?.toLowerCase());
      return found ? found.receiving.consolidated_surplus : null;
    }
    return null;
  };

  const getMobileTeamNet = (side: SideKey): number | null => {
    if (!isThreeTeam && analysis) {
      const diff = analysis.side_a.consolidated_surplus - analysis.side_b.consolidated_surplus;
      if (side === 'A') return diff;
      if (side === 'B') return -diff;
      return null;
    }
    if (isThreeTeam && multiAnalysis) {
      const code = side === 'A' ? teamA : side === 'B' ? teamB : teamC;
      const found = multiAnalysis.sides.find((s) => s.team.toLowerCase() === code?.toLowerCase());
      return found ? found.net_surplus : null;
    }
    return null;
  };

  const getMobileTeamConsolidationPenalty = (side: SideKey): number => {
    if (!isThreeTeam && analysis) {
      return side === 'A'
        ? analysis.side_a.consolidation_penalty || 0
        : side === 'B'
        ? analysis.side_b.consolidation_penalty || 0
        : 0;
    }
    if (isThreeTeam && multiAnalysis) {
      const code = side === 'A' ? teamA : side === 'B' ? teamB : teamC;
      const found = multiAnalysis.sides.find((s) => s.team.toLowerCase() === code?.toLowerCase());
      return found?.receiving.consolidation_penalty || 0;
    }
    return 0;
  };

  // Flat list of all trade assets enriched with /trades/analyze accounting metrics
  const mobileBreakdownRows = useMemo(() => {
    const analyzedMap = new Map<string, any>();
    const indexAssets = (assets: any[] | undefined) => {
      for (const a of assets || []) {
        if (a.type === 'prospect') {
          analyzedMap.set(`p:${a.prospect_id ?? a.id}`, a);
        } else {
          analyzedMap.set(`m:${a.mlbam_id ?? a.id}`, a);
          analyzedMap.set(`m:${a.id}`, a);
        }
      }
    };
    if (!isThreeTeam && analysis) {
      indexAssets(analysis.side_a?.assets);
      indexAssets(analysis.side_b?.assets);
    } else if (isThreeTeam && multiAnalysis) {
      for (const s of multiAnalysis.sides) {
        indexAssets(s.receiving?.assets);
      }
    }

    const rows: Array<{
      key: string;
      name: string;
      toTeam: string;
      href: string;
      war27: number | null;
      ctrlWar: number | null;
      fieldVal: number | null;
      salCost: number | null;
      tv: number;
      isProspect: boolean;
      fv?: string | null;
    }> = [];
    const pushSide = (destTeam: string | null, list: AssetEntry[]) => {
      if (!destTeam) return;
      for (const item of list) {
        const anyA = item.asset as any;
        const lookupKey = item.isProspect
          ? `p:${anyA.id}`
          : `m:${anyA.mlbam_id ?? anyA.id}`;
        const analyzed = analyzedMap.get(lookupKey) || analyzedMap.get(`m:${anyA.id}`);
        const war27Raw = item.isProspect
          ? null
          : analyzed?.projected_war_y1 ?? anyA.projected_war_y1 ?? null;
        const war27 = war27Raw != null && !Number.isNaN(Number(war27Raw)) ? Number(war27Raw) : null;
        rows.push({
          key: `${destTeam}-${encodeAssetToken(item.asset, item.isProspect)}`,
          name: item.asset.name,
          toTeam: destTeam.toUpperCase(),
          href: item.isProspect
            ? anyA.mlbam_id
              ? `/players/${anyA.mlbam_id}`
              : `/prospects/${anyA.id}`
            : `/players/${anyA.mlbam_id || anyA.id}`,
          war27,
          ctrlWar: item.isProspect ? null : (analyzed?.control_war ?? anyA.control_war ?? null),
          fieldVal: item.isProspect ? null : (analyzed?.control_production_value ?? anyA.control_production_value ?? null),
          salCost: item.isProspect ? null : (analyzed?.control_salary_cost ?? anyA.control_salary_cost ?? null),
          tv: Number(analyzed?.trade_value ?? item.asset.trade_value ?? 0),
          isProspect: item.isProspect,
          fv: item.isProspect ? (item.asset as Prospect).fv : null,
        });
      }
    };
    pushSide(teamA, teamAReceiving);
    pushSide(teamB, teamBReceiving);
    if (isThreeTeam) pushSide(teamC, teamCReceiving);
    return rows;
  }, [isThreeTeam, teamA, teamB, teamC, teamAReceiving, teamBReceiving, teamCReceiving, analysis, multiAnalysis]);

  const hasMobileWar27 = useMemo(
    () => mobileBreakdownRows.some((r) => r.war27 != null),
    [mobileBreakdownRows]
  );

  const mobileConsolidationNotes = useMemo(() => {
    const notes: string[] = [];
    if (!isThreeTeam && analysis && teamA && teamB) {
      if (Math.abs(analysis.side_a.consolidation_penalty || 0) >= 100_000) {
        notes.push(`${teamA.toUpperCase()} ${fmtSignedM(-analysis.side_a.consolidation_penalty)}`);
      }
      if (Math.abs(analysis.side_b.consolidation_penalty || 0) >= 100_000) {
        notes.push(`${teamB.toUpperCase()} ${fmtSignedM(-analysis.side_b.consolidation_penalty)}`);
      }
    } else if (isThreeTeam && multiAnalysis) {
      for (const s of multiAnalysis.sides) {
        if (Math.abs(s.receiving.consolidation_penalty || 0) >= 100_000) {
          notes.push(`${s.team} ${fmtSignedM(-s.receiving.consolidation_penalty)}`);
        }
      }
    }
    return notes;
  }, [isThreeTeam, analysis, multiAnalysis, teamA, teamB]);

  const renderMobileTeamCard = (
    side: SideKey,
    team: string | null,
    excludedTeams: Array<string | null>,
    receiving: AssetEntry[],
    canAdd: boolean
  ) => {
    const excluded = new Set(excludedTeams.filter(Boolean));
    const receivedVal = getMobileTeamReceived(side);
    const netVal = getMobileTeamNet(side);
    const label = side === 'A' ? 'Team 1' : side === 'B' ? 'Team 2' : 'Team 3';

    // Cash sources flowing INTO this team (in $M)
    const cashSources: Array<{
      fromTeam: string;
      amountM: number;
      onChange: (nextM: number) => void;
    }> = [];
    if (!isThreeTeam) {
      if (side === 'A' && teamB) {
        cashSources.push({
          fromTeam: teamB,
          amountM: aCashM,
          onChange: (nextM) => writeTradeToUrl({ aCash: nextM }),
        });
      } else if (side === 'B' && teamA) {
        cashSources.push({
          fromTeam: teamA,
          amountM: bCashM,
          onChange: (nextM) => writeTradeToUrl({ bCash: nextM }),
        });
      }
    } else {
      if (side === 'A') {
        if (teamB) cashSources.push({ fromTeam: teamB, amountM: cashBA, onChange: (v) => writeTradeToUrl({ cBA: v }) });
        if (teamC) cashSources.push({ fromTeam: teamC, amountM: cashCA, onChange: (v) => writeTradeToUrl({ cCA: v }) });
      } else if (side === 'B') {
        if (teamA) cashSources.push({ fromTeam: teamA, amountM: cashAB, onChange: (v) => writeTradeToUrl({ cAB: v }) });
        if (teamC) cashSources.push({ fromTeam: teamC, amountM: cashCB, onChange: (v) => writeTradeToUrl({ cCB: v }) });
      } else if (side === 'C') {
        if (teamA) cashSources.push({ fromTeam: teamA, amountM: cashAC, onChange: (v) => writeTradeToUrl({ cAC: v }) });
        if (teamB) cashSources.push({ fromTeam: teamB, amountM: cashBC, onChange: (v) => writeTradeToUrl({ cBC: v }) });
      }
    }
    const activeCashSources = cashSources.filter((c) => c.amountM > 0);
    const isCashPanelOpen = mobileCashOpen[side];
    const hasConsolidationPenalty = Math.abs(getMobileTeamConsolidationPenalty(side)) >= 100_000;
    const showHeaderTotal =
      receiving.length >= 2 || activeCashSources.length > 0 || hasConsolidationPenalty;

    return (
      <div key={side} className="border-t-2 border-navy-700 border-b border-slate-200 bg-white">
        {/* Flat Team Header: Selector on Left; Net (plus Total only for multi-asset/cash sides) on Right */}
        <div className="px-2.5 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {team && <TeamLogo team={team} size={18} className="shrink-0" />}
            <select
              aria-label={`Select ${label}`}
              value={team || ''}
              onChange={(e) => handleTeamChange(side, e.target.value || null)}
              className="h-8 py-0 w-full bg-transparent text-[16px] font-bold text-slate-900 focus:outline-none truncate cursor-pointer"
            >
              <option value="">Select {label}...</option>
              {DIVISIONS.map((div) => (
                <optgroup key={div} label={div}>
                  {Object.entries(teamDivisions)
                    .filter(([code, info]) => info.division === div && !excluded.has(code))
                    .sort((a, b) => a[1].name.localeCompare(b[1].name))
                    .map(([code, info]) => (
                      <option key={code} value={code}>
                        {code.toUpperCase()} — {info.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </div>
          {receivedVal != null && netVal != null && (
            <div className="text-right font-mono tabular-nums leading-tight shrink-0">
              {showHeaderTotal && (
                <div className="text-[12.5px] font-bold text-slate-900 whitespace-nowrap">
                  {fmtPlainM(receivedVal)}
                </div>
              )}
              <div
                className={`${showHeaderTotal ? 'text-[10.5px]' : 'text-[12px]'} font-semibold whitespace-nowrap ${
                  netVal > 40_000 ? 'text-gain' : netVal < -40_000 ? 'text-loss' : 'text-slate-500'
                }`}
              >
                Net {fmtSignedM(netVal)}
              </div>
            </div>
          )}
        </div>

        {/* Receiving Assets + Inline Cash + Slim Footer Action Row */}
        {team && (
          <div>
            {(receiving.length > 0 || activeCashSources.length > 0) && (
              <div className="divide-y divide-slate-200/80">
                {receiving.map((item, idx) => {
                  const tok = encodeAssetToken(item.asset, item.isProspect);
                  const origTeam = getAssetOwnerTeam(item.asset, item.isProspect).toUpperCase();
                  const ctrlYrs = !item.isProspect ? (item.asset as Player).years_control : null;
                  return (
                    <div
                      key={tok}
                      className={`flex items-center justify-between gap-2 pl-2.5 pr-1 py-1.5 ${
                        idx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-semibold text-slate-900 truncate leading-tight">
                          {item.asset.name}
                        </div>
                        <div className="text-[10.5px] text-slate-500 truncate leading-tight mt-0.5">
                          {item.asset.position} &middot; from {origTeam}
                          {item.isProspect
                            ? ` · FV ${(item.asset as Prospect).fv}`
                            : ctrlYrs != null
                            ? ` · ${ctrlYrs}y ctrl`
                            : ''}
                        </div>
                      </div>
                      <span
                        className={`text-[12px] font-bold font-mono tabular-nums whitespace-nowrap shrink-0 ${
                          (item.asset.trade_value ?? 0) >= 0 ? 'text-gain' : 'text-loss'
                        }`}
                      >
                        {fmtPlainM(item.asset.trade_value ?? 0)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleAssetRemove(side, item.asset, item.isProspect)}
                        aria-label={`Remove ${item.asset.name}`}
                        className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-loss transition-colors shrink-0 text-base leading-none"
                      >
                        &times;
                      </button>
                    </div>
                  );
                })}
                {activeCashSources.map((cs) => (
                  <div
                    key={`cash-pill-${side}-${cs.fromTeam}`}
                    className="flex items-center justify-between gap-2 pl-2.5 pr-1 py-1.5 bg-emerald-50/40"
                  >
                    <div className="min-w-0 flex-1 text-[12px] font-medium text-slate-700 truncate">
                      Cash from <span className="font-semibold">{cs.fromTeam.toUpperCase()}</span>
                    </div>
                    <span className="text-[12px] font-bold font-mono tabular-nums text-gain whitespace-nowrap shrink-0">
                      +${cs.amountM.toFixed(1)}M
                    </span>
                    <button
                      type="button"
                      onClick={() => cs.onChange(0)}
                      aria-label={`Clear cash from ${cs.fromTeam.toUpperCase()}`}
                      className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-loss transition-colors shrink-0 text-base leading-none"
                    >
                      &times;
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Inline Cash Retention Editor */}
            {isCashPanelOpen && cashSources.length > 0 && (
              <div className="px-2.5 py-2 bg-slate-50 border-t border-slate-200 space-y-1.5">
                {cashSources.map((cs) => (
                  <div key={`cash-in-${side}-${cs.fromTeam}`} className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`mobile-cash-${side}-${cs.fromTeam}`}
                      className="text-xs font-medium text-slate-700 shrink-0"
                    >
                      Cash from {cs.fromTeam.toUpperCase()}
                    </label>
                    <div className="flex items-center gap-1">
                      <span className="text-xs font-mono text-slate-500">$</span>
                      <input
                        id={`mobile-cash-${side}-${cs.fromTeam}`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step={0.5}
                        value={cs.amountM === 0 ? '' : cs.amountM}
                        placeholder="0.0"
                        onChange={(e) => {
                          const raw = e.target.value;
                          const parsed = raw === '' ? 0 : Math.max(0, Number(raw) || 0);
                          cs.onChange(parsed);
                        }}
                        className="w-20 h-8 px-2 rounded-sm border border-slate-300 bg-white text-[16px] font-mono text-right text-slate-900 tabular-nums focus:outline-none focus:border-navy-600"
                      />
                      <span className="text-xs font-mono text-slate-500">M</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Slim Inline Footer Action Row */}
            <div className="px-2.5 py-1.5 border-t border-slate-200/80 bg-white flex items-center justify-between gap-3 text-[12px]">
              <button
                type="button"
                disabled={!canAdd}
                onClick={() => setMobileAddSide(side)}
                className="font-semibold text-navy-700 hover:underline disabled:opacity-40 py-0.5"
              >
                {canAdd ? `+ Add Player to ${team.toUpperCase()}` : 'Select another team'}
              </button>
              {cashSources.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setMobileCashOpen((prev) => ({ ...prev, [side]: !prev[side] }))
                  }
                  className={`font-semibold py-0.5 shrink-0 ${
                    isCashPanelOpen || activeCashSources.length > 0
                      ? 'text-gain'
                      : 'text-slate-600 hover:text-navy-700'
                  }`}
                >
                  {isCashPanelOpen ? 'Done' : '+ Cash'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="bg-white">
      {/* Header Band */}
      <div className="bg-slate-50 border-b border-slate-200">
        {/* Mobile Compact Utility Row (< 768px — zero redundant H1) */}
        <div className="md:hidden px-2.5 py-1.5 flex items-center justify-between gap-2">
          <div className="inline-flex h-8 border border-slate-300 bg-white rounded-sm overflow-hidden shrink-0">
            <button
              type="button"
              onClick={() => handleModeSwitch(false)}
              className={`px-2.5 py-0 text-[12px] font-semibold transition-colors ${
                !isThreeTeam ? 'bg-navy-700 text-white' : 'text-slate-600'
              }`}
            >
              2-Team
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch(true)}
              className={`px-2.5 py-0 text-[12px] font-semibold border-l border-slate-300 transition-colors ${
                isThreeTeam ? 'bg-navy-700 text-white' : 'text-slate-600'
              }`}
            >
              3-Team
            </button>
          </div>

          <div className="flex items-center gap-2.5 text-[11.5px] font-semibold shrink-0">
            {canExportCard && (
              <button
                type="button"
                onClick={handleMobileShareCard}
                disabled={cardExportStatus === 'busy'}
                data-testid="mobile-share-card-btn"
                className="text-navy-700 hover:underline disabled:opacity-50 whitespace-nowrap"
              >
                {cardExportStatus === 'busy'
                  ? '…'
                  : cardExportStatus === 'downloaded'
                  ? 'Saved'
                  : 'Share Card'}
              </button>
            )}
            {allTeamsReady && hasAssets && (
              <button
                type="button"
                onClick={handleCopyLink}
                className="text-slate-600 hover:text-navy-700 whitespace-nowrap"
              >
                {copied ? 'Copied' : 'Link'}
              </button>
            )}
            {hasAnySelection && (
              <button
                type="button"
                onClick={handleResetTrade}
                className="text-loss hover:underline whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Desktop Header (>= 768px) */}
        <div className="hidden md:flex max-w-7xl mx-auto px-4 sm:px-6 py-5 flex-row items-end justify-between gap-3">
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

            {canExportCard && (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyCard}
                  disabled={cardExportStatus === 'busy'}
                  data-testid="copy-share-card-btn"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm bg-navy-700 hover:bg-navy-800 disabled:opacity-60 text-xs font-semibold text-white transition-colors"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  {cardExportStatus === 'busy'
                    ? 'Rendering…'
                    : cardExportStatus === 'copied'
                    ? 'Copied!'
                    : cardExportStatus === 'downloaded'
                    ? 'Downloaded PNG'
                    : 'Copy Card'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCard}
                  disabled={cardExportStatus === 'busy'}
                  data-testid="download-share-card-btn"
                  title="Download PNG Share Card"
                  aria-label="Download PNG Share Card"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-sm border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-60 text-xs font-semibold text-slate-800 transition-colors"
                >
                  <svg className="w-3.5 h-3.5 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3" />
                  </svg>
                  PNG
                </button>
              </div>
            )}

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
                className="px-3 py-1.5 rounded-sm border border-slate-300 bg-white hover:bg-red-50 hover:text-loss hover:border-red-200 text-xs font-medium text-slate-600 transition-colors"
              >
                Clear Trade
              </button>
            )}
          </div>
        </div>
      </div>

      {/* MOBILE FLAT UTILITARIAN TRADE BUILDER (< 768px — zero sticky bottom bar, zero drawer) */}
      <div className="md:hidden pt-2 pb-8 space-y-3">
        {initialLoading ? (
          <div className="px-4 py-10 flex flex-col items-center justify-center">
            <div className="w-5 h-5 rounded-full border-2 border-slate-200 border-t-navy-700 animate-spin" />
            <p className="mt-2.5 text-slate-500 text-xs">Loading rosters &amp; prospects…</p>
          </div>
        ) : (
          <>
            {error && (
              <div className="mx-2.5 border border-red-200 rounded-sm px-2.5 py-1.5 bg-red-50 text-loss text-xs">
                {error}
              </div>
            )}

            {/* Quick-start global player search when teams aren't all chosen */}
            {!allTeamsReady && (
              <div className="px-2.5 relative">
                <input
                  type="text"
                  value={quickPlayerQuery}
                  onChange={(e) => setQuickPlayerQuery(e.target.value)}
                  placeholder="Quick start: search any player or prospect..."
                  className="h-9 w-full px-2.5 rounded-sm border border-slate-300 bg-white text-[16px] text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600"
                />
                {quickPlayerMatches.length > 0 && (
                  <div className="absolute left-2.5 right-2.5 z-30 mt-1 bg-white border border-slate-200 rounded-sm shadow-lg divide-y divide-slate-100 max-h-60 overflow-y-auto">
                    {quickPlayerMatches.map(({ asset, isProspect, teamCode }) => (
                      <button
                        key={`m-q-${isProspect ? 'p' : 'm'}-${encodeAssetToken(asset, isProspect)}`}
                        type="button"
                        onClick={() => handleQuickPlayerPick(asset, isProspect, teamCode)}
                        className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-navy-700 text-white font-mono text-[10px] font-bold shrink-0">
                            {teamCode.toUpperCase()}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {asset.name}
                          </span>
                        </div>
                        <span className="text-xs font-semibold text-slate-700 font-mono tabular-nums shrink-0">
                          {fmtPlainM(asset.trade_value ?? 0)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Flat Hairline Team Blocks */}
            {renderMobileTeamCard(
              'A',
              teamA,
              isThreeTeam ? [teamB, teamC] : [teamB],
              teamAReceiving,
              isThreeTeam ? Boolean(teamB || teamC) : Boolean(teamB)
            )}
            {renderMobileTeamCard(
              'B',
              teamB,
              isThreeTeam ? [teamA, teamC] : [teamA],
              teamBReceiving,
              isThreeTeam ? Boolean(teamA || teamC) : Boolean(teamA)
            )}
            {isThreeTeam &&
              renderMobileTeamCard(
                'C',
                teamC,
                [teamA, teamB],
                teamCReceiving,
                Boolean(teamA || teamB)
              )}

            {/* Open Full Accounting Breakdown Directly Below (Scroll, Don't Tap a Drawer) */}
            {mobileBreakdownRows.length > 0 && (
              <section className="pt-2">
                <div className="px-2.5 pb-1.5 flex items-baseline justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900 font-display">
                    Trade Valuation Breakdown
                  </h2>
                  {loading && <span className="text-[11px] text-slate-400">Updating…</span>}
                </div>
                <ReferenceTable
                  rows={mobileBreakdownRows}
                  rowKey={(r) => r.key}
                  frozenHeader="Player"
                  renderFrozenCell={(r) => ({
                    name: r.name,
                    to: r.href,
                    meta: r.toTeam,
                  })}
                  columns={[
                    ...(hasMobileWar27
                      ? [
                          {
                            key: 'war27',
                            label: "'27 WAR",
                            render: (r: (typeof mobileBreakdownRows)[number]) => (
                              <span className="font-mono text-slate-700">
                                {r.war27 != null ? r.war27.toFixed(1) : '—'}
                              </span>
                            ),
                          },
                        ]
                      : []),
                    {
                      key: 'ctrlWar',
                      label: 'Ctrl WAR',
                      render: (r) => (
                        <span className="font-mono text-slate-700">
                          {r.ctrlWar != null ? r.ctrlWar.toFixed(1) : r.isProspect && r.fv ? `FV ${r.fv}` : '—'}
                        </span>
                      ),
                    },
                    {
                      key: 'fieldVal',
                      label: 'Field $',
                      render: (r) => (
                        <span className="font-mono text-slate-700">
                          {r.fieldVal != null ? fmtPlainM(r.fieldVal) : '—'}
                        </span>
                      ),
                    },
                    {
                      key: 'salCost',
                      label: 'Sal $',
                      render: (r) => (
                        <span className="font-mono text-slate-600">
                          {r.salCost != null ? fmtPlainM(r.salCost) : '—'}
                        </span>
                      ),
                    },
                    {
                      key: 'tv',
                      label: 'TV',
                      render: (r) => (
                        <span className={`font-mono font-bold ${r.tv >= 0 ? 'text-gain' : 'text-loss'}`}>
                          {fmtPlainM(r.tv)}
                        </span>
                      ),
                    },
                  ]}
                  glossaryLead={
                    mobileConsolidationNotes.length > 0
                      ? `Package Consolidation: ${mobileConsolidationNotes.join(' · ')}`
                      : 'Surplus Value = Projected On-Field Value − Remaining Salary'
                  }
                />
              </section>
            )}
          </>
        )}
      </div>

      {/* FULL-HEIGHT MOBILE + ADD PLAYER SHEET (100dvh, zero footer bleed-through) */}
      {mobileAddSide && (
        <div
          className="md:hidden fixed inset-0 z-50 h-[100dvh] bg-white flex flex-col"
        >
          <div className="px-2.5 py-2 border-b border-slate-200 flex items-center gap-2 bg-slate-50 shrink-0">
            <input
              ref={mobileSearchInputRef}
              type="text"
              value={mobileAddQuery}
              onChange={(e) => setMobileAddQuery(e.target.value)}
              placeholder={`Add player to ${(
                (mobileAddSide === 'A' ? teamA : mobileAddSide === 'B' ? teamB : teamC) || ''
              ).toUpperCase()}...`}
              className="h-9 flex-1 min-w-0 px-2.5 rounded-sm border border-slate-300 bg-white text-[16px] text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600"
            />
            <button
              type="button"
              onClick={() => setMobileAddSide(null)}
              className="px-2.5 py-1.5 text-xs font-semibold text-navy-700 hover:underline shrink-0"
            >
              Done
            </button>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 pb-[env(safe-area-inset-bottom)]">
            {mobileAddCandidates.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                No matching available players or prospects.
              </div>
            ) : (
              mobileAddCandidates.map(({ asset, isProspect, teamCode }) => (
                <button
                  key={`${isProspect ? 'p' : 'm'}-${encodeAssetToken(asset, isProspect)}`}
                  type="button"
                  onClick={() => {
                    handleAssetAdd(mobileAddSide, asset, isProspect);
                    setMobileAddSide(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[13px] font-semibold text-slate-900 truncate">
                        {asset.name}
                      </span>
                      {isProspect && (
                        <span className="text-[10px] font-mono text-slate-500 shrink-0">
                          FV {(asset as Prospect).fv}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      {teamCode} &middot; {asset.position}
                    </div>
                  </div>
                  <span
                    className={`text-[12px] font-bold font-mono tabular-nums shrink-0 ${
                      (asset.trade_value ?? 0) >= 0 ? 'text-gain' : 'text-loss'
                    }`}
                  >
                    {fmtPlainM(asset.trade_value ?? 0)}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* DESKTOP TRADE BUILDER (>= 768px) */}
      <div className="hidden md:block max-w-7xl mx-auto py-6 px-4 sm:px-6">
        {initialLoading ? (
          <div className="bg-white rounded-sm border border-slate-200 p-16 flex flex-col items-center justify-center">
            <div className="w-6 h-6 rounded-full border-2 border-slate-200 border-t-navy-700 animate-spin" />
            <p className="mt-3 text-slate-500 text-xs">Loading 40-man rosters &amp; prospect systems…</p>
          </div>
        ) : (
          <>
            {error && (
              <div className="border border-red-200 rounded-sm px-4 py-3 mb-5 bg-red-50 text-loss text-xs">
                {error}
              </div>
            )}

            {/* Quick-Start Player Search Bar */}
            {!allTeamsReady && (
              <div className="relative mb-4">
                <div className="relative">
                  <svg
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none"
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
                    className="w-full pl-9 pr-4 py-2.5 rounded-sm border border-slate-300 bg-white shadow-card text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-navy-600 transition-colors"
                  />
                </div>
                {quickPlayerMatches.length > 0 && (
                  <div className="absolute left-0 right-0 z-30 mt-1 bg-white border border-slate-200 rounded-sm shadow-lg divide-y divide-slate-100 max-h-64 overflow-y-auto">
                    {quickPlayerMatches.map(({ asset, isProspect, teamCode }) => (
                      <button
                        key={`${isProspect ? 'p' : 'm'}-${encodeAssetToken(asset, isProspect)}`}
                        onClick={() => handleQuickPlayerPick(asset, isProspect, teamCode)}
                        className="w-full px-3.5 py-2 text-left hover:bg-slate-100/70 flex items-center justify-between gap-2 transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-navy-700 text-white font-mono text-[10px] font-bold shrink-0">
                            {teamCode.toUpperCase()}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 truncate">{asset.name}</span>
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {asset.position}
                            {isProspect ? ' · Prospect' : ''}
                          </span>
                        </div>
                        <span className="text-xs font-semibold text-slate-700 tabular-nums shrink-0">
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
                    className="px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-default text-xs font-mono transition-colors"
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
                  <div className="bg-white rounded-sm border border-slate-200 px-4 py-4 flex items-center justify-center gap-2.5 text-xs text-slate-500">
                    <div className="w-4 h-4 rounded-full border-2 border-slate-200 border-t-navy-700 animate-spin" />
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

                {/* Receiving Club Panels — each column shows what that club RECEIVES and browses partner rosters */}
                {isThreeTeam && teamA && teamB && teamC ? (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <TeamPlayerList
                      receivingTeam={teamA}
                      sourceTeams={[teamB, teamC]}
                      availablePlayers={players.filter((p) => {
                        const t = p.team?.toLowerCase();
                        return t === teamB || t === teamC;
                      })}
                      availableProspects={prospects.filter((p) => {
                        const o = p.org?.toLowerCase();
                        return o === teamB || o === teamC;
                      })}
                      receivingAssets={teamAReceiving}
                      usedAssetTokens={usedAssetTokens}
                      onAssetSelect={(asset, isP) => handleAssetAdd('A', asset, isP)}
                      onAssetRemove={(asset, isP) => handleAssetRemove('A', asset, isP)}
                      cashFromSourceM={{ [teamB]: cashBA, [teamC]: cashCA }}
                      onCashFromSourceChange={(src, nextM) =>
                        src === teamB
                          ? writeTradeToUrl({ cBA: nextM })
                          : writeTradeToUrl({ cCA: nextM })
                      }
                    />

                    <TeamPlayerList
                      receivingTeam={teamB}
                      sourceTeams={[teamA, teamC]}
                      availablePlayers={players.filter((p) => {
                        const t = p.team?.toLowerCase();
                        return t === teamA || t === teamC;
                      })}
                      availableProspects={prospects.filter((p) => {
                        const o = p.org?.toLowerCase();
                        return o === teamA || o === teamC;
                      })}
                      receivingAssets={teamBReceiving}
                      usedAssetTokens={usedAssetTokens}
                      onAssetSelect={(asset, isP) => handleAssetAdd('B', asset, isP)}
                      onAssetRemove={(asset, isP) => handleAssetRemove('B', asset, isP)}
                      cashFromSourceM={{ [teamA]: cashAB, [teamC]: cashCB }}
                      onCashFromSourceChange={(src, nextM) =>
                        src === teamA
                          ? writeTradeToUrl({ cAB: nextM })
                          : writeTradeToUrl({ cCB: nextM })
                      }
                    />

                    <TeamPlayerList
                      receivingTeam={teamC}
                      sourceTeams={[teamA, teamB]}
                      availablePlayers={players.filter((p) => {
                        const t = p.team?.toLowerCase();
                        return t === teamA || t === teamB;
                      })}
                      availableProspects={prospects.filter((p) => {
                        const o = p.org?.toLowerCase();
                        return o === teamA || o === teamB;
                      })}
                      receivingAssets={teamCReceiving}
                      usedAssetTokens={usedAssetTokens}
                      onAssetSelect={(asset, isP) => handleAssetAdd('C', asset, isP)}
                      onAssetRemove={(asset, isP) => handleAssetRemove('C', asset, isP)}
                      cashFromSourceM={{ [teamA]: cashAC, [teamB]: cashBC }}
                      onCashFromSourceChange={(src, nextM) =>
                        src === teamA
                          ? writeTradeToUrl({ cAC: nextM })
                          : writeTradeToUrl({ cBC: nextM })
                      }
                    />
                  </div>
                ) : teamA && teamB ? (
                  <div className="grid md:grid-cols-2 gap-4">
                    <TeamPlayerList
                      receivingTeam={teamA}
                      sourceTeams={[teamB]}
                      availablePlayers={players.filter(
                        (p) => p.team?.toLowerCase() === teamB.toLowerCase()
                      )}
                      availableProspects={prospects.filter(
                        (p) => p.org?.toLowerCase() === teamB.toLowerCase()
                      )}
                      receivingAssets={teamAReceiving}
                      usedAssetTokens={usedAssetTokens}
                      onAssetSelect={(asset, isProspect) => handleAssetAdd('A', asset, isProspect)}
                      onAssetRemove={(asset, isProspect) => handleAssetRemove('A', asset, isProspect)}
                      cashFromSourceM={{ [teamB]: aCashM }}
                      onCashFromSourceChange={(_src, nextM) => writeTradeToUrl({ aCash: nextM })}
                    />

                    <TeamPlayerList
                      receivingTeam={teamB}
                      sourceTeams={[teamA]}
                      availablePlayers={players.filter(
                        (p) => p.team?.toLowerCase() === teamA.toLowerCase()
                      )}
                      availableProspects={prospects.filter(
                        (p) => p.org?.toLowerCase() === teamA.toLowerCase()
                      )}
                      receivingAssets={teamBReceiving}
                      usedAssetTokens={usedAssetTokens}
                      onAssetSelect={(asset, isProspect) => handleAssetAdd('B', asset, isProspect)}
                      onAssetRemove={(asset, isProspect) => handleAssetRemove('B', asset, isProspect)}
                      cashFromSourceM={{ [teamA]: bCashM }}
                      onCashFromSourceChange={(_src, nextM) => writeTradeToUrl({ bCash: nextM })}
                    />
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="bg-white rounded-sm border border-slate-200 shadow-card px-5 py-8 text-center">
                <p className="text-xs font-medium text-slate-500">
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

      {/* OFF-SCREEN PRESENTATION-ONLY SHARE CARD FOR PNG EXPORT */}
      {canExportCard && shareCardColumns.length >= 2 && (
        <div
          className="fixed -left-[9999px] top-0 pointer-events-none"
          aria-hidden="true"
        >
          <TradeShareCard
            ref={shareCardRef}
            isThreeTeam={isThreeTeam}
            columns={shareCardColumns}
            analysis={analysis}
            multiAnalysis={multiAnalysis}
          />
        </div>
      )}
    </div>
  );
};

export default TradeAnalyzer;
