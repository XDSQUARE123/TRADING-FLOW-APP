import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  FullTradeSignal,
  ManualOrderRequest,
  MarketMode,
  MarketPair,
  PaperPortfolioSettings,
  PaperPortfolioStats,
  PaperTrade,
} from '../types/market';
import type {
  AdaptiveLabPersistedState,
  EvolutionChangeEntry,
  ImprovedRuleLockKey,
  ImprovedSignalDecision,
  ImprovedStrategyProfile,
  InverseGeometryMode,
  LaneComparisonMetrics,
  LossCauseSummaryItem,
  TradeLaneId,
  TradePostMortem,
} from '../types/learningLab';
import {
  cancelPendingPaperTrade,
  computePortfolioStats,
  createPaperTradeFromSignal,
  evaluatePortfolioTick,
  isActiveTradeStatus,
  isTerminalTradeStatus,
  isWaitingOrderStatus,
  manualClosePaperTrade,
  modifyPaperTradeLevels,
  normalizePaperTrade,
  reversePaperPosition,
  submitManualPaperOrder,
  type PaperTradeLevelPatch,
} from '../utils/paperTradingEngine';
import {
  aggregateLossCauses,
  diagnoseClosedTrade,
} from '../services/tradePostMortemEngine';
import {
  buildInverseShadowTrade,
  computeLaneComparisonMetrics,
  createInitialImprovedProfile,
  evaluateAndEvolveProfile,
  evaluateSignalThroughImprovedProfile,
  exportImprovedProfileAsStrategyConfig,
  selectWinningLane,
  shouldDiagnoseClosedTrade,
} from '../services/adaptiveStrategyLearner';
import { exportStrategyToJson } from '../utils/strategyEngine';

const STORAGE_KEY = 'depthflow_adaptive_paper_lab_v1';
const MAX_LANE_TRADES = 120;
const MAX_SIGNAL_DECISIONS = 80;
const MAX_EVOLUTION_HISTORY = 40;

interface UseAdaptivePaperLabParams {
  marketMode: MarketMode;
  pairs: MarketPair[];
  signals: FullTradeSignal[];
  normalSpotTrades: PaperTrade[];
  normalFuturesTrades: PaperTrade[];
  spotSettings: PaperPortfolioSettings;
  futuresSettings: PaperPortfolioSettings;
  getLiveMarketQuote: (
    symbol: string,
    mode: MarketMode
  ) => { price: number; bid: number; ask: number };
  onNotify?: (
    title: string,
    message: string,
    kind?: 'success' | 'warning' | 'rejected'
  ) => void;
}

function createDefaultState(): AdaptiveLabPersistedState {
  const initialProfile = createInitialImprovedProfile();
  return {
    version: 1,
    inverseEnabled: true,
    inverseGeometry: 'symmetric_rr',
    autoEvolveEnabled: true,
    evolveEveryNTrades: 5,
    lastEvaluatedClosedCount: 0,
    inverseFuturesTrades: [],
    improvedSpotTrades: [],
    improvedFuturesTrades: [],
    profile: initialProfile,
    evolutionHistory: [
      {
        id: 'evo-v1-init',
        fromVersion: 1,
        toVersion: 1,
        timestamp: initialProfile.updatedAt,
        trigger: 'RESET',
        sampleSize: 0,
        summary: 'Initialized Improved Strategy v1 baseline rules',
        changes: [
          'All styles start in NORMAL mode · SL 1.00× · TP1 1.5R · Min ADX 20 · Min Confluence 75% · Min Vol 1.2×',
        ],
        evidenceStats: {
          normalClosedCount: 0,
          inverseClosedCount: 0,
          diagnosedLossCount: 0,
          normalWinRatePct: 0,
          inverseWinRatePct: 0,
          topLossCause: null,
          topLossCausePct: 0,
        },
        snapshot: initialProfile,
      },
    ],
    diagnoses: {},
    signalDecisions: [],
  };
}

function loadPersistedState(): AdaptiveLabPersistedState {
  const fallback = createDefaultState();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AdaptiveLabPersistedState>;
    const baseProfile = createInitialImprovedProfile();
    const profile: ImprovedStrategyProfile = {
      ...baseProfile,
      ...(parsed.profile ?? {}),
      styleModes: {
        ...baseProfile.styleModes,
        ...(parsed.profile?.styleModes ?? {}),
      },
      mutedSymbols: Array.isArray(parsed.profile?.mutedSymbols)
        ? parsed.profile.mutedSymbols
        : [],
      lockedRules: { ...(parsed.profile?.lockedRules ?? {}) },
    };

    return {
      version: 1,
      inverseEnabled: parsed.inverseEnabled ?? true,
      inverseGeometry:
        parsed.inverseGeometry === 'exact_swapped' ? 'exact_swapped' : 'symmetric_rr',
      autoEvolveEnabled: parsed.autoEvolveEnabled ?? true,
      evolveEveryNTrades: Math.max(2, Math.min(25, Number(parsed.evolveEveryNTrades) || 5)),
      lastEvaluatedClosedCount: Number(parsed.lastEvaluatedClosedCount) || 0,
      inverseFuturesTrades: Array.isArray(parsed.inverseFuturesTrades)
        ? parsed.inverseFuturesTrades.map((t) => ({
            ...normalizePaperTrade(t),
            lane: 'inverse' as const,
            marketMode: 'futures' as const,
          }))
        : [],
      improvedSpotTrades: Array.isArray(parsed.improvedSpotTrades)
        ? parsed.improvedSpotTrades.map((t) => ({
            ...normalizePaperTrade(t),
            lane: 'improved' as const,
            marketMode: 'spot' as const,
          }))
        : [],
      improvedFuturesTrades: Array.isArray(parsed.improvedFuturesTrades)
        ? parsed.improvedFuturesTrades.map((t) => ({
            ...normalizePaperTrade(t),
            lane: 'improved' as const,
            marketMode: 'futures' as const,
          }))
        : [],
      profile,
      evolutionHistory:
        Array.isArray(parsed.evolutionHistory) && parsed.evolutionHistory.length > 0
          ? parsed.evolutionHistory
          : fallback.evolutionHistory,
      diagnoses:
        parsed.diagnoses && typeof parsed.diagnoses === 'object' ? parsed.diagnoses : {},
      signalDecisions: Array.isArray(parsed.signalDecisions) ? parsed.signalDecisions : [],
    };
  } catch {
    return fallback;
  }
}

export interface UseAdaptivePaperLabReturn {
  inverseEnabled: boolean;
  inverseGeometry: InverseGeometryMode;
  autoEvolveEnabled: boolean;
  evolveEveryNTrades: number;
  inverseFuturesTrades: PaperTrade[];
  improvedSpotTrades: PaperTrade[];
  improvedFuturesTrades: PaperTrade[];
  inverseStats: PaperPortfolioStats;
  improvedSpotStats: PaperPortfolioStats;
  improvedFuturesStats: PaperPortfolioStats;
  profile: ImprovedStrategyProfile;
  evolutionHistory: EvolutionChangeEntry[];
  diagnoses: Record<string, TradePostMortem>;
  diagnosesList: TradePostMortem[];
  lossCauseBreakdown: LossCauseSummaryItem[];
  signalDecisions: ImprovedSignalDecision[];
  comparisonMetrics: LaneComparisonMetrics[];
  winningLane: TradeLaneId | null;
  setInverseEnabled: (enabled: boolean) => void;
  setInverseGeometry: (mode: InverseGeometryMode) => void;
  setAutoEvolveEnabled: (enabled: boolean) => void;
  setEvolveEveryNTrades: (n: number) => void;
  learnAndEvolveNow: () => { evolved: boolean; message: string };
  rollbackToVersion: (version: number) => void;
  toggleRuleLock: (key: ImprovedRuleLockKey) => void;
  updateProfileManual: (patch: Partial<ImprovedStrategyProfile>) => void;
  unmuteSymbol: (symbol: string) => void;
  resetLearningLab: () => void;
  resetLaneTrades: (lane: 'inverse' | 'improved', mode: MarketMode) => void;
  exportImprovedStrategyJson: (mode: MarketMode) => string;
  closeLaneTrade: (lane: 'inverse' | 'improved', tradeId: string) => void;
  cancelLaneOrder: (lane: 'inverse' | 'improved', tradeId: string) => void;
  modifyLaneTradeLevels: (
    lane: 'inverse' | 'improved',
    tradeId: string,
    patch: PaperTradeLevelPatch
  ) => void;
  reverseLaneTrade: (lane: 'inverse' | 'improved', tradeId: string) => void;
  submitLaneManualOrder: (
    lane: 'inverse' | 'improved',
    request: ManualOrderRequest
  ) => void;
}

export function useAdaptivePaperLab({
  marketMode,
  pairs,
  signals,
  normalSpotTrades,
  normalFuturesTrades,
  spotSettings,
  futuresSettings,
  getLiveMarketQuote,
  onNotify,
}: UseAdaptivePaperLabParams): UseAdaptivePaperLabReturn {
  const [state, setState] = useState<AdaptiveLabPersistedState>(() => loadPersistedState());
  const mirroredIdsRef = useRef<Set<string>>(new Set());
  const processedSignalKeysRef = useRef<Set<string>>(new Set());
  const latestQuoteRef = useRef(getLiveMarketQuote);
  const settingsRef = useRef({ spot: spotSettings, futures: futuresSettings });
  const pairsRef = useRef(pairs);

  useEffect(() => {
    latestQuoteRef.current = getLiveMarketQuote;
  }, [getLiveMarketQuote]);

  useEffect(() => {
    settingsRef.current = { spot: spotSettings, futures: futuresSettings };
  }, [spotSettings, futuresSettings]);

  useEffect(() => {
    pairsRef.current = pairs;
  }, [pairs]);

  // Seed mirroredIdsRef on initial mount from persisted inverse trades
  useEffect(() => {
    for (const inv of state.inverseFuturesTrades) {
      if (inv.linkedNormalTradeId) {
        mirroredIdsRef.current.add(inv.linkedNormalTradeId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist to localStorage (debounced gently via effect)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }, [state]);

  // Helper to build price/quote maps for a trade list
  const buildPriceSnapshot = useCallback((trades: PaperTrade[], mode: MarketMode) => {
    const prices: Record<string, number> = {};
    const quotes: Record<string, { bid: number; ask: number }> = {};
    const seen = new Set<string>();
    for (const t of trades) {
      if (seen.has(t.symbol)) continue;
      seen.add(t.symbol);
      const q = latestQuoteRef.current(t.symbol, mode);
      if (q.price > 0) {
        prices[t.symbol] = q.price;
        if (q.bid > 0 && q.ask > 0) {
          quotes[t.symbol] = { bid: q.bid, ask: q.ask };
        }
      }
    }
    return { prices, quotes };
  }, []);

  // Compute live portfolio stats for Inverse Shadow (Futures) and Improved Strategy (Spot & Futures)
  const inverseStats = useMemo(() => {
    const { prices } = buildPriceSnapshot(state.inverseFuturesTrades, 'futures');
    return computePortfolioStats(state.inverseFuturesTrades, futuresSettings, prices);
  }, [state.inverseFuturesTrades, futuresSettings, buildPriceSnapshot]);

  const improvedFuturesStats = useMemo(() => {
    const { prices } = buildPriceSnapshot(state.improvedFuturesTrades, 'futures');
    return computePortfolioStats(state.improvedFuturesTrades, futuresSettings, prices);
  }, [state.improvedFuturesTrades, futuresSettings, buildPriceSnapshot]);

  const improvedSpotStats = useMemo(() => {
    const { prices } = buildPriceSnapshot(state.improvedSpotTrades, 'spot');
    return computePortfolioStats(state.improvedSpotTrades, spotSettings, prices);
  }, [state.improvedSpotTrades, spotSettings, buildPriceSnapshot]);

  // 1. AUTO-MIRROR NEW NORMAL FUTURES TRADES INTO INVERSE SHADOW LANE
  useEffect(() => {
    if (!state.inverseEnabled) return;
    const newlyMirrored: PaperTrade[] = [];

    for (const normalTrade of normalFuturesTrades) {
      if (normalTrade.marketMode !== 'futures') continue;
      if (mirroredIdsRef.current.has(normalTrade.id)) continue;
      // Only mirror live/pending trades (do not retroactively mirror ancient already-closed history)
      if (isTerminalTradeStatus(normalTrade.status)) {
        mirroredIdsRef.current.add(normalTrade.id);
        continue;
      }

      const alreadyExists = state.inverseFuturesTrades.some(
        (inv) => inv.linkedNormalTradeId === normalTrade.id
      );
      if (alreadyExists) {
        mirroredIdsRef.current.add(normalTrade.id);
        continue;
      }

      const mirror = buildInverseShadowTrade({
        normalTrade,
        geometryMode: state.inverseGeometry,
        inverseSettings: futuresSettings,
        inverseEquityUsd: inverseStats.equityUsd,
      });

      mirroredIdsRef.current.add(normalTrade.id);
      if (mirror) {
        newlyMirrored.push(mirror);
      }
    }

    if (newlyMirrored.length > 0) {
      setState((prev) => ({
        ...prev,
        inverseFuturesTrades: [...newlyMirrored, ...prev.inverseFuturesTrades].slice(
          0,
          MAX_LANE_TRADES
        ),
      }));
    }
  }, [
    normalFuturesTrades,
    state.inverseEnabled,
    state.inverseGeometry,
    state.inverseFuturesTrades,
    futuresSettings,
    inverseStats.equityUsd,
  ]);

  // 2. INTERCEPT INCOMING SIGNALS THROUGH IMPROVED STRATEGY PROFILE
  useEffect(() => {
    if (!signals || signals.length === 0) return;

    const newDecisions: ImprovedSignalDecision[] = [];
    const newImprovedSpot: PaperTrade[] = [];
    const newImprovedFutures: PaperTrade[] = [];

    for (const sig of signals) {
      if (sig.isWaitCard || !Number.isFinite(sig.entryPrice) || sig.entryPrice <= 0) continue;
      const targetSettings = sig.marketMode === 'spot' ? spotSettings : futuresSettings;
      if (!targetSettings.autoTradeEnabled || targetSettings.circuitBreakerTripped) continue;

      const dedupeKey = `${sig.id}-v${state.profile.version}`;
      if (processedSignalKeysRef.current.has(dedupeKey)) continue;
      processedSignalKeysRef.current.add(dedupeKey);

      const pair = pairsRef.current.find((p) => p.symbol === sig.symbol) ?? null;
      const { decision, transformedSignal, earlyBreakevenAtR } =
        evaluateSignalThroughImprovedProfile(sig, state.profile, pair);

      newDecisions.push(decision);

      if (!transformedSignal) continue;

      const existingLaneTrades =
        sig.marketMode === 'spot'
          ? [...newImprovedSpot, ...state.improvedSpotTrades]
          : [...newImprovedFutures, ...state.improvedFuturesTrades];

      const openCount = existingLaneTrades.filter(
        (t) => isActiveTradeStatus(t.status) || isWaitingOrderStatus(t.status)
      ).length;
      if (openCount >= targetSettings.maxConcurrentTrades) continue;

      const hasDuplicateOpen = existingLaneTrades.some(
        (t) =>
          (isActiveTradeStatus(t.status) || isWaitingOrderStatus(t.status)) &&
          t.symbol === transformedSignal.symbol &&
          t.style === transformedSignal.style
      );
      if (hasDuplicateOpen) continue;

      const equityUsd =
        sig.marketMode === 'spot'
          ? improvedSpotStats.equityUsd
          : improvedFuturesStats.equityUsd;

      const created = createPaperTradeFromSignal(
        transformedSignal,
        targetSettings,
        equityUsd
      );
      const taggedTrade: PaperTrade = {
        ...created,
        lane: 'improved',
        earlyBreakevenAtR,
        earlyBreakevenTriggered: false,
      };

      if (sig.marketMode === 'spot') {
        newImprovedSpot.push(taggedTrade);
      } else {
        newImprovedFutures.push(taggedTrade);
      }
    }

    if (
      newDecisions.length > 0 ||
      newImprovedSpot.length > 0 ||
      newImprovedFutures.length > 0
    ) {
      setState((prev) => ({
        ...prev,
        signalDecisions: [...newDecisions, ...prev.signalDecisions].slice(
          0,
          MAX_SIGNAL_DECISIONS
        ),
        improvedSpotTrades:
          newImprovedSpot.length > 0
            ? [...newImprovedSpot, ...prev.improvedSpotTrades].slice(0, MAX_LANE_TRADES)
            : prev.improvedSpotTrades,
        improvedFuturesTrades:
          newImprovedFutures.length > 0
            ? [...newImprovedFutures, ...prev.improvedFuturesTrades].slice(
                0,
                MAX_LANE_TRADES
              )
            : prev.improvedFuturesTrades,
      }));
    }
  }, [
    signals,
    state.profile,
    state.improvedSpotTrades,
    state.improvedFuturesTrades,
    spotSettings,
    futuresSettings,
    improvedSpotStats.equityUsd,
    improvedFuturesStats.equityUsd,
  ]);

  // 3. LIVE 400ms TICK EVALUATION FOR INVERSE SHADOW & IMPROVED LANES
  useEffect(() => {
    const timer = window.setInterval(() => {
      setState((prev) => {
        const now = Date.now();
        let anyChanged = false;

        const evaluateList = (list: PaperTrade[], mode: MarketMode): PaperTrade[] => {
          const hasLive = list.some((t) => !isTerminalTradeStatus(t.status));
          if (!hasLive) return list;
          const prices: Record<string, number> = {};
          const quotes: Record<string, { bid: number; ask: number }> = {};
          for (const t of list) {
            if (isTerminalTradeStatus(t.status)) continue;
            const q = latestQuoteRef.current(t.symbol, mode);
            if (q.price > 0) {
              prices[t.symbol] = q.price;
              if (q.bid > 0 && q.ask > 0) {
                quotes[t.symbol] = { bid: q.bid, ask: q.ask };
              }
            }
          }
          if (Object.keys(prices).length === 0) return list;
          const nextSettings =
            mode === 'spot' ? settingsRef.current.spot : settingsRef.current.futures;
          const evaluated = evaluatePortfolioTick(
            list,
            prices,
            now,
            nextSettings,
            mode,
            quotes
          );
          if (evaluated.changed) {
            anyChanged = true;
          }
          return evaluated.updatedTrades;
        };

        const nextInverse = evaluateList(prev.inverseFuturesTrades, 'futures');
        const nextImpFutures = evaluateList(prev.improvedFuturesTrades, 'futures');
        const nextImpSpot = evaluateList(prev.improvedSpotTrades, 'spot');

        if (!anyChanged) return prev;
        return {
          ...prev,
          inverseFuturesTrades: nextInverse,
          improvedFuturesTrades: nextImpFutures,
          improvedSpotTrades: nextImpSpot,
        };
      });
    }, 400);

    return () => window.clearInterval(timer);
  }, []);

  // 4. AUTOMATIC POST-MORTEM LOSS DIAGNOSIS + AUTO-EVOLUTION TRIGGER
  useEffect(() => {
    const allDiagnosable = [
      ...normalFuturesTrades,
      ...normalSpotTrades,
      ...state.improvedFuturesTrades,
      ...state.improvedSpotTrades,
    ].filter(shouldDiagnoseClosedTrade);

    const inverseByNormal = new Map<string, PaperTrade>();
    for (const inv of state.inverseFuturesTrades) {
      if (inv.linkedNormalTradeId) {
        inverseByNormal.set(inv.linkedNormalTradeId, inv);
      }
    }

    const updatedDiagnoses: Record<string, TradePostMortem> = {};
    let hasNewDiagnosis = false;

    for (const tr of allDiagnosable) {
      const existing = state.diagnoses[tr.id];
      const pairedInv = inverseByNormal.get(tr.id) ?? null;
      const pairedNowClosed = pairedInv ? isTerminalTradeStatus(pairedInv.status) : false;

      // Skip if already diagnosed AND paired inverse outcome hasn't newly transitioned from OPEN -> closed
      if (
        existing &&
        !(pairedNowClosed && existing.pairedInverseOutcome === 'OPEN')
      ) {
        continue;
      }

      const livePx = latestQuoteRef.current(tr.symbol, tr.marketMode).price;
      const diag = diagnoseClosedTrade(tr, livePx > 0 ? livePx : undefined, pairedInv);
      updatedDiagnoses[tr.id] = diag;
      hasNewDiagnosis = true;
    }

    const normalClosedCount = [...normalFuturesTrades, ...normalSpotTrades].filter(
      (t) =>
        t.status === 'CLOSED_WIN' ||
        t.status === 'CLOSED_LOSS' ||
        t.status === 'CLOSED_BE' ||
        t.status === 'CLOSED_MANUAL' ||
        t.status === 'LIQUIDATED'
    ).length;

    const shouldAutoEvolve =
      state.autoEvolveEnabled &&
      normalClosedCount >= 4 &&
      normalClosedCount - state.lastEvaluatedClosedCount >= state.evolveEveryNTrades;

    if (!hasNewDiagnosis && !shouldAutoEvolve) return;

    setState((prev) => {
      const mergedDiagnoses = hasNewDiagnosis
        ? { ...prev.diagnoses, ...updatedDiagnoses }
        : prev.diagnoses;

      if (!shouldAutoEvolve) {
        return { ...prev, diagnoses: mergedDiagnoses };
      }

      const evo = evaluateAndEvolveProfile({
        currentProfile: prev.profile,
        normalTrades: [...normalFuturesTrades, ...normalSpotTrades],
        inverseTrades: prev.inverseFuturesTrades,
        diagnoses: Object.values(mergedDiagnoses),
        trigger: 'AUTO',
      });

      if (evo.evolved && evo.changelogEntry) {
        onNotify?.(
          `Improved Strategy Evolved to v${evo.nextProfile.version}`,
          evo.changelogEntry.changes[0] ?? evo.changelogEntry.summary,
          'success'
        );
        return {
          ...prev,
          diagnoses: mergedDiagnoses,
          lastEvaluatedClosedCount: normalClosedCount,
          profile: evo.nextProfile,
          evolutionHistory: [evo.changelogEntry, ...prev.evolutionHistory].slice(
            0,
            MAX_EVOLUTION_HISTORY
          ),
        };
      }

      return {
        ...prev,
        diagnoses: mergedDiagnoses,
        lastEvaluatedClosedCount: normalClosedCount,
      };
    });
  }, [
    normalFuturesTrades,
    normalSpotTrades,
    state.improvedFuturesTrades,
    state.improvedSpotTrades,
    state.inverseFuturesTrades,
    state.diagnoses,
    state.autoEvolveEnabled,
    state.evolveEveryNTrades,
    state.lastEvaluatedClosedCount,
    onNotify,
  ]);

  // 5. USER ACTIONS
  const setInverseEnabled = useCallback((enabled: boolean) => {
    setState((prev) => ({ ...prev, inverseEnabled: enabled }));
  }, []);

  const setInverseGeometry = useCallback((mode: InverseGeometryMode) => {
    setState((prev) => ({ ...prev, inverseGeometry: mode }));
  }, []);

  const setAutoEvolveEnabled = useCallback((enabled: boolean) => {
    setState((prev) => ({ ...prev, autoEvolveEnabled: enabled }));
  }, []);

  const setEvolveEveryNTrades = useCallback((n: number) => {
    setState((prev) => ({
      ...prev,
      evolveEveryNTrades: Math.max(2, Math.min(25, Math.round(n) || 5)),
    }));
  }, []);

  const learnAndEvolveNow = useCallback((): { evolved: boolean; message: string } => {
    let outcome = { evolved: false, message: 'No rule changes needed.' };
    setState((prev) => {
      const normalAll = [...normalFuturesTrades, ...normalSpotTrades];
      const evo = evaluateAndEvolveProfile({
        currentProfile: prev.profile,
        normalTrades: normalAll,
        inverseTrades: prev.inverseFuturesTrades,
        diagnoses: Object.values(prev.diagnoses),
        trigger: 'MANUAL',
      });

      if (evo.evolved && evo.changelogEntry) {
        outcome = {
          evolved: true,
          message: evo.changelogEntry.summary,
        };
        onNotify?.(
          `Strategy Evolved to v${evo.nextProfile.version}`,
          evo.changelogEntry.changes.join(' · '),
          'success'
        );
        return {
          ...prev,
          profile: evo.nextProfile,
          evolutionHistory: [evo.changelogEntry, ...prev.evolutionHistory].slice(
            0,
            MAX_EVOLUTION_HISTORY
          ),
        };
      }

      outcome = {
        evolved: false,
        message: evo.reasonIfUnchanged ?? 'No mutations triggered.',
      };
      onNotify?.('Learning Check Complete', outcome.message, 'warning');
      return prev;
    });
    return outcome;
  }, [normalFuturesTrades, normalSpotTrades, onNotify]);

  const rollbackToVersion = useCallback(
    (targetVersion: number) => {
      setState((prev) => {
        const entry = prev.evolutionHistory.find(
          (e) => e.toVersion === targetVersion || e.snapshot.version === targetVersion
        );
        const restoredSnapshot =
          entry?.snapshot ?? (targetVersion === 1 ? createInitialImprovedProfile() : null);
        if (!restoredSnapshot) return prev;

        const now = Date.now();
        const rolledProfile: ImprovedStrategyProfile = {
          ...restoredSnapshot,
          styleModes: { ...restoredSnapshot.styleModes },
          mutedSymbols: [...restoredSnapshot.mutedSymbols],
          lockedRules: { ...restoredSnapshot.lockedRules },
          updatedAt: now,
        };

        const rollbackEntry: EvolutionChangeEntry = {
          id: `evo-rollback-v${targetVersion}-${now}`,
          fromVersion: prev.profile.version,
          toVersion: targetVersion,
          timestamp: now,
          trigger: 'ROLLBACK',
          sampleSize: Object.keys(prev.diagnoses).length,
          summary: `Rolled back strategy rules v${prev.profile.version} → v${targetVersion}`,
          changes: [`Restored snapshot from v${targetVersion}.`],
          evidenceStats: entry?.evidenceStats ?? {
            normalClosedCount: 0,
            inverseClosedCount: 0,
            diagnosedLossCount: Object.keys(prev.diagnoses).length,
            normalWinRatePct: 0,
            inverseWinRatePct: 0,
            topLossCause: null,
            topLossCausePct: 0,
          },
          snapshot: rolledProfile,
        };

        onNotify?.(
          `Rolled Back to v${targetVersion}`,
          `Improved Strategy rules restored to v${targetVersion} snapshot.`,
          'success'
        );

        return {
          ...prev,
          profile: rolledProfile,
          evolutionHistory: [rollbackEntry, ...prev.evolutionHistory].slice(
            0,
            MAX_EVOLUTION_HISTORY
          ),
        };
      });
    },
    [onNotify]
  );

  const toggleRuleLock = useCallback((key: ImprovedRuleLockKey) => {
    setState((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        lockedRules: {
          ...prev.profile.lockedRules,
          [key]: !prev.profile.lockedRules[key],
        },
        updatedAt: Date.now(),
      },
    }));
  }, []);

  const updateProfileManual = useCallback((patch: Partial<ImprovedStrategyProfile>) => {
    setState((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        ...patch,
        styleModes: patch.styleModes
          ? { ...prev.profile.styleModes, ...patch.styleModes }
          : prev.profile.styleModes,
        mutedSymbols: patch.mutedSymbols ?? prev.profile.mutedSymbols,
        lockedRules: patch.lockedRules
          ? { ...prev.profile.lockedRules, ...patch.lockedRules }
          : prev.profile.lockedRules,
        updatedAt: Date.now(),
      },
    }));
  }, []);

  const unmuteSymbol = useCallback(
    (symbol: string) => {
      setState((prev) => ({
        ...prev,
        profile: {
          ...prev.profile,
          mutedSymbols: prev.profile.mutedSymbols.filter((s) => s !== symbol),
          updatedAt: Date.now(),
        },
      }));
      onNotify?.('Symbol Unmuted', `${symbol} restored to Improved Strategy trading universe.`, 'success');
    },
    [onNotify]
  );

  const resetLearningLab = useCallback(() => {
    mirroredIdsRef.current.clear();
    processedSignalKeysRef.current.clear();
    setState(createDefaultState());
    onNotify?.(
      'Self-Learning Lab Reset',
      'Reset Inverse Shadow, Improved Strategy v1 rules, and post-mortem history.',
      'warning'
    );
  }, [onNotify]);

  const resetLaneTrades = useCallback(
    (lane: 'inverse' | 'improved', mode: MarketMode) => {
      setState((prev) => {
        if (lane === 'inverse') {
          return { ...prev, inverseFuturesTrades: [] };
        }
        if (mode === 'spot') {
          return { ...prev, improvedSpotTrades: [] };
        }
        return { ...prev, improvedFuturesTrades: [] };
      });
      onNotify?.(
        `${lane === 'inverse' ? 'Inverse Shadow' : 'Improved Strategy'} Wallet Reset`,
        `Cleared ${mode.toUpperCase()} trades in ${lane} lane.`,
        'warning'
      );
    },
    [onNotify]
  );

  const exportImprovedStrategyJson = useCallback(
    (mode: MarketMode): string => {
      const cfg = exportImprovedProfileAsStrategyConfig(state.profile, mode);
      return exportStrategyToJson(cfg);
    },
    [state.profile]
  );

  // Interactive lane trade controls (Close / Cancel / Modify SL-TP / Reverse / Manual Order)
  const updateLaneTrades = useCallback(
    (
      lane: 'inverse' | 'improved',
      tradeId: string,
      updater: (trade: PaperTrade, mode: MarketMode) => PaperTrade | null
    ) => {
      setState((prev) => {
        const applyOn = (list: PaperTrade[], mode: MarketMode): { changed: boolean; next: PaperTrade[] } => {
          let changed = false;
          const next = list.map((t) => {
            if (t.id !== tradeId) return t;
            const res = updater(t, mode);
            if (!res) return t;
            changed = true;
            return res;
          });
          return { changed, next };
        };

        if (lane === 'inverse') {
          const r = applyOn(prev.inverseFuturesTrades, 'futures');
          return r.changed ? { ...prev, inverseFuturesTrades: r.next } : prev;
        }
        const rf = applyOn(prev.improvedFuturesTrades, 'futures');
        if (rf.changed) return { ...prev, improvedFuturesTrades: rf.next };
        const rs = applyOn(prev.improvedSpotTrades, 'spot');
        if (rs.changed) return { ...prev, improvedSpotTrades: rs.next };
        return prev;
      });
    },
    []
  );

  const closeLaneTrade = useCallback(
    (lane: 'inverse' | 'improved', tradeId: string) => {
      updateLaneTrades(lane, tradeId, (t, mode) => {
        const q = latestQuoteRef.current(t.symbol, mode);
        const livePx = q.price > 0 ? q.price : t.currentPrice;
        const targetSettings = mode === 'spot' ? settingsRef.current.spot : settingsRef.current.futures;
        return manualClosePaperTrade(t, livePx, Date.now(), targetSettings);
      });
    },
    [updateLaneTrades]
  );

  const cancelLaneOrder = useCallback(
    (lane: 'inverse' | 'improved', tradeId: string) => {
      updateLaneTrades(lane, tradeId, (t) => cancelPendingPaperTrade(t, Date.now()));
    },
    [updateLaneTrades]
  );

  const modifyLaneTradeLevels = useCallback(
    (lane: 'inverse' | 'improved', tradeId: string, patch: PaperTradeLevelPatch) => {
      updateLaneTrades(lane, tradeId, (t) => {
        const res = modifyPaperTradeLevels(t, patch);
        return res.ok ? res.trade : null;
      });
    },
    [updateLaneTrades]
  );

  const reverseLaneTrade = useCallback(
    (lane: 'inverse' | 'improved', tradeId: string) => {
      setState((prev) => {
        const list = lane === 'inverse' ? prev.inverseFuturesTrades : prev.improvedFuturesTrades;
        const target = list.find((t) => t.id === tradeId);
        if (!target || target.marketMode !== 'futures') return prev;
        const q = latestQuoteRef.current(target.symbol, 'futures');
        const livePx = q.price > 0 ? q.price : target.currentPrice;
        const { prices } = buildPriceSnapshot(list, 'futures');
        const st = computePortfolioStats(list, settingsRef.current.futures, prices);
        const res = reversePaperPosition({
          tradeId,
          existingTrades: list,
          livePrice: livePx,
          bestBid: q.bid,
          bestAsk: q.ask,
          settings: settingsRef.current.futures,
          availableBalanceUsd: st.availableBalanceUsd,
        });
        const tagged = res.updatedTrades.map((t) => ({ ...t, lane }));
        if (lane === 'inverse') {
          return { ...prev, inverseFuturesTrades: tagged.slice(0, MAX_LANE_TRADES) };
        }
        return { ...prev, improvedFuturesTrades: tagged.slice(0, MAX_LANE_TRADES) };
      });
    },
    []
  );

  const submitLaneManualOrder = useCallback(
    (lane: 'inverse' | 'improved', request: ManualOrderRequest) => {
      if (lane === 'inverse' && request.marketMode === 'spot') {
        onNotify?.(
          'Inverse Shadow is Futures-Only',
          'Inverse Shadow operates on USD-M Futures where bi-directional Long/Short execution is valid.',
          'warning'
        );
        return;
      }

      setState((prev) => {
        const mode = request.marketMode;
        const list =
          lane === 'inverse'
            ? prev.inverseFuturesTrades
            : mode === 'spot'
              ? prev.improvedSpotTrades
              : prev.improvedFuturesTrades;
        const targetSettings = mode === 'spot' ? settingsRef.current.spot : settingsRef.current.futures;
        const q = latestQuoteRef.current(request.symbol, mode);
        const { prices } = buildPriceSnapshot(list, mode);
        const st = computePortfolioStats(list, targetSettings, prices);
        const res = submitManualPaperOrder({
          request,
          existingTrades: list,
          livePrice: q.price,
          bestBid: q.bid,
          bestAsk: q.ask,
          settings: targetSettings,
          availableBalanceUsd: st.availableBalanceUsd,
        });
        onNotify?.(res.feedback.title, res.feedback.message, res.feedback.kind);
        if (!res.feedback.ok) return prev;
        const tagged = res.updatedTrades.map((t) => ({
          ...t,
          lane,
          earlyBreakevenAtR:
            lane === 'improved' && prev.profile.earlyBreakevenEnabled
              ? prev.profile.earlyBreakevenTriggerR
              : t.earlyBreakevenAtR,
        }));
        if (lane === 'inverse') {
          return { ...prev, inverseFuturesTrades: tagged.slice(0, MAX_LANE_TRADES) };
        }
        if (mode === 'spot') {
          return { ...prev, improvedSpotTrades: tagged.slice(0, MAX_LANE_TRADES) };
        }
        return { ...prev, improvedFuturesTrades: tagged.slice(0, MAX_LANE_TRADES) };
      });
    },
    [buildPriceSnapshot, onNotify]
  );

  // Derived analytics for Comparison Scorecard & Post-Mortem Breakdown
  const diagnosesList = useMemo(
    () =>
      Object.values(state.diagnoses).sort((a, b) => b.closedAt - a.closedAt),
    [state.diagnoses]
  );

  const lossCauseBreakdown = useMemo(
    () => aggregateLossCauses(diagnosesList),
    [diagnosesList]
  );

  const comparisonMetrics = useMemo<LaneComparisonMetrics[]>(() => {
    const activeNormalTrades = marketMode === 'spot' ? normalSpotTrades : normalFuturesTrades;
    const activeImprovedTrades =
      marketMode === 'spot' ? state.improvedSpotTrades : state.improvedFuturesTrades;
    const activeSettings = marketMode === 'spot' ? spotSettings : futuresSettings;

    const normalPrices = buildPriceSnapshot(activeNormalTrades, marketMode).prices;
    const inversePrices = buildPriceSnapshot(state.inverseFuturesTrades, 'futures').prices;
    const improvedPrices = buildPriceSnapshot(activeImprovedTrades, marketMode).prices;

    return [
      computeLaneComparisonMetrics({
        lane: 'normal',
        label: 'Normal Paper Lab',
        subtitle:
          marketMode === 'spot'
            ? 'Baseline Spot 1x Cash Execution'
            : 'Baseline USD-M Futures Execution',
        trades: activeNormalTrades,
        settings: activeSettings,
        prices: normalPrices,
        isAvailableInCurrentMode: true,
      }),
      computeLaneComparisonMetrics({
        lane: 'inverse',
        label: 'Inverse Shadow',
        subtitle:
          marketMode === 'spot'
            ? 'Futures-only lane (bi-directional)'
            : state.inverseGeometry === 'exact_swapped'
              ? 'Exact Swapped SL ↔ TP1 Mirror'
              : 'Symmetric R:R Opposite Mirror',
        trades: state.inverseFuturesTrades,
        settings: futuresSettings,
        prices: inversePrices,
        isAvailableInCurrentMode: marketMode === 'futures',
      }),
      computeLaneComparisonMetrics({
        lane: 'improved',
        label: `Improved Strategy v${state.profile.version}`,
        subtitle:
          marketMode === 'spot'
            ? 'Filtered & Calibrated Spot 1x Lane'
            : 'Self-Evolved Quant Rules Lane',
        trades: activeImprovedTrades,
        settings: activeSettings,
        prices: improvedPrices,
        isAvailableInCurrentMode: true,
      }),
    ];
  }, [
    marketMode,
    normalSpotTrades,
    normalFuturesTrades,
    state.inverseFuturesTrades,
    state.improvedSpotTrades,
    state.improvedFuturesTrades,
    state.inverseGeometry,
    state.profile.version,
    spotSettings,
    futuresSettings,
    buildPriceSnapshot,
  ]);

  const winningLane = useMemo(
    () => selectWinningLane(comparisonMetrics),
    [comparisonMetrics]
  );

  return {
    inverseEnabled: state.inverseEnabled,
    inverseGeometry: state.inverseGeometry,
    autoEvolveEnabled: state.autoEvolveEnabled,
    evolveEveryNTrades: state.evolveEveryNTrades,
    inverseFuturesTrades: state.inverseFuturesTrades,
    improvedSpotTrades: state.improvedSpotTrades,
    improvedFuturesTrades: state.improvedFuturesTrades,
    inverseStats,
    improvedSpotStats,
    improvedFuturesStats,
    profile: state.profile,
    evolutionHistory: state.evolutionHistory,
    diagnoses: state.diagnoses,
    diagnosesList,
    lossCauseBreakdown,
    signalDecisions: state.signalDecisions,
    comparisonMetrics,
    winningLane,
    setInverseEnabled,
    setInverseGeometry,
    setAutoEvolveEnabled,
    setEvolveEveryNTrades,
    learnAndEvolveNow,
    rollbackToVersion,
    toggleRuleLock,
    updateProfileManual,
    unmuteSymbol,
    resetLearningLab,
    resetLaneTrades,
    exportImprovedStrategyJson,
    closeLaneTrade,
    cancelLaneOrder,
    modifyLaneTradeLevels,
    reverseLaneTrade,
    submitLaneManualOrder,
  };
}
