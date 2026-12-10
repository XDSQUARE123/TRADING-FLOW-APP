import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AggressorFlowState,
  FullTradeSignal,
  MarketMode,
  MarketPair,
  MoneyManagementPlan,
  MoneyPlanId,
  OrderBookSnapshot,
  PaperTrade,
} from '../types/market';
import type {
  StrategyConfig,
  StrategyLogEntry,
  StrategyWindowInstance,
  SymbolRuleEvalMatrix,
} from '../types/strategy';
import {
  buildStrategyPortfolioSettings,
  computeRecommendedKlineFetchLimit,
  evaluateStrategyOnSymbolWithDiagnostics,
  resolveStrategyUniverse,
  run200CandleBacktestPreview,
  sanitizeStrategyConfig,
} from '../utils/strategyEngine';
import {
  canEnrollSignal,
  computePortfolioStats,
  createPaperTradeFromSignal,
  evaluatePortfolioTick,
  isActiveTradeStatus,
  isTerminalTradeStatus,
  manualClosePaperTrade,
  normalizePaperTrade,
} from '../utils/paperTradingEngine';
import { computeEffectiveRiskPct } from '../utils/moneyManagement';
import { strategyKlineQueue } from '../services/strategyKlineQueue';
import { evaluatePreTradeVeto, type PreTradeVetoResult } from '../services/aiQuantAgent';

const STRATEGIES_STORAGE_KEY = 'depthflow_custom_strategies_v2';
const ARENA_WINDOWS_STORAGE_KEY = 'depthflow_arena_windows_v2';

interface StoredArenaWindow {
  windowId: string;
  strategy: StrategyConfig;
  status: 'RUNNING' | 'PAUSED';
  trades: PaperTrade[];
  emittedSignals: FullTradeSignal[];
  equityHistory?: number[];
  logs?: StrategyLogEntry[];
  scanCount: number;
  activatedAt?: number | null;
  lastEvaluatedCandleCloseMap?: Record<string, number>;
  lastEvaluatedAt: number | null;
  lastSignalAt: number | null;
}

function makeLog(
  level: StrategyLogEntry['level'],
  message: string,
  now = Date.now(),
  triggerSnapshot?: StrategyLogEntry['triggerSnapshot']
): StrategyLogEntry {
  return {
    id: `log-${now}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    level,
    message,
    triggerSnapshot,
  };
}

function isLegacyPresetId(id?: string): boolean {
  return Boolean(id && id.startsWith('preset-'));
}

/**
 * Starts with a clean user-owned Strategy Library (empty array when no user strategies exist).
 * Never injects hardcoded starter/demo strategies.
 */
function loadSavedStrategies(): StrategyConfig[] {
  try {
    const raw = localStorage.getItem(STRATEGIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    return parsed
      .filter((item) => item && typeof item === 'object' && !isLegacyPresetId((item as { id?: string }).id))
      .map((item) => sanitizeStrategyConfig(item as Partial<StrategyConfig>));
  } catch {
    return [];
  }
}

function resolvePlanForStrategy(
  strategy: StrategyConfig,
  allPlans: MoneyManagementPlan[],
  globalActivePlan: MoneyManagementPlan | null
): MoneyManagementPlan | null {
  if (strategy.attachedMoneyPlanId) {
    const found = allPlans.find((p) => p.id === strategy.attachedMoneyPlanId);
    if (found) return found;
  }
  return globalActivePlan;
}

function loadArenaWindows(
  allPlans: MoneyManagementPlan[],
  globalActivePlan: MoneyManagementPlan | null
): StrategyWindowInstance[] {
  try {
    const raw = localStorage.getItem(ARENA_WINDOWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredArenaWindow[];
    if (!Array.isArray(parsed) || parsed.length === 0) return [];

    return parsed
      .filter((w) => w && w.strategy && !isLegacyPresetId(w.strategy.id))
      .map((w) => {
        const strategy = sanitizeStrategyConfig(w.strategy);
        const plan = resolvePlanForStrategy(strategy, allPlans, globalActivePlan);
        const settings = buildStrategyPortfolioSettings(strategy, plan);
        const trades = Array.isArray(w.trades)
          ? w.trades.map((t) =>
              normalizePaperTrade({
                ...t,
                marketMode: strategy.marketMode,
                leverage: strategy.marketMode === 'spot' ? 1 : t.leverage,
              })
            )
          : [];
        const stats = computePortfolioStats(trades, settings);
        return {
          windowId: w.windowId || `win-${strategy.id}`,
          strategy,
          status: w.status === 'PAUSED' ? 'PAUSED' : 'RUNNING',
          settings,
          trades,
          stats,
          emittedSignals: Array.isArray(w.emittedSignals) ? w.emittedSignals.slice(0, 24) : [],
          equityHistory:
            Array.isArray(w.equityHistory) && w.equityHistory.length > 0
              ? w.equityHistory.slice(-40)
              : [settings.startingBalance, stats.equityUsd],
          logs: Array.isArray(w.logs)
            ? w.logs.slice(0, 40)
            : [makeLog('info', `Restored ${strategy.name} (${strategy.marketMode.toUpperCase()}) in Arena.`)],
          liveRuleMatrix: {},
          lastBacktest: null,
          backtestRunning: false,
          scanCount: Number(w.scanCount) || 0,
          // Always re-arm New-Candle-Only gate on page load so restored RUNNING strategies never fire on stale history
          activatedAt: w.status === 'PAUSED' ? null : Date.now(),
          lastEvaluatedCandleCloseMap:
            w.lastEvaluatedCandleCloseMap && typeof w.lastEvaluatedCandleCloseMap === 'object'
              ? w.lastEvaluatedCandleCloseMap
              : {},
          lastEvaluatedAt: w.lastEvaluatedAt ?? null,
          lastSignalAt: w.lastSignalAt ?? null,
          cooldownMap: {},
          error: null,
        };
      });
  } catch {
    return [];
  }
}

export interface UseStrategyRunnerResult {
  strategies: StrategyConfig[];
  windows: StrategyWindowInstance[];
  runningCount: number;
  saveStrategy: (config: StrategyConfig) => StrategyConfig;
  deleteStrategy: (strategyId: string) => void;
  importStrategies: (configs: StrategyConfig[]) => void;
  spawnWindow: (strategy: StrategyConfig) => boolean;
  removeWindow: (windowId: string) => void;
  unloadStrategy: (strategyId: string) => void;
  toggleWindowStatus: (windowId: string) => void;
  attachMoneyPlanToStrategy: (strategyId: string, planId: MoneyPlanId | null) => void;
  resetWindowLedger: (windowId: string) => void;
  closeWindowTrade: (windowId: string, tradeId: string) => void;
  scanWindowNow: (windowId: string) => Promise<void>;
  runWindowBacktest: (windowId: string) => Promise<void>;
}

export function useStrategyRunner(params: {
  activeMarketMode: MarketMode;
  pairs: MarketPair[];
  watchlist: string[];
  selectedSymbol: string;
  orderBook: OrderBookSnapshot | null;
  aggressorFlow: AggressorFlowState | null;
  allMoneyPlans?: MoneyManagementPlan[];
  globalActivePlan?: MoneyManagementPlan | null;
  aiAgentConfig?: { enabled: boolean; preTradeVeto: boolean } | null;
  newsHeadlines?: string[];
  onTradeClosed?: (trade: PaperTrade) => void;
  getLiveMarketQuote: (
    symbol: string,
    mode: MarketMode
  ) => { price: number; bid: number; ask: number };
}): UseStrategyRunnerResult {
  const {
    activeMarketMode,
    pairs,
    watchlist,
    selectedSymbol,
    orderBook,
    aggressorFlow,
    allMoneyPlans = [],
    globalActivePlan = null,
    aiAgentConfig = null,
    newsHeadlines = [],
    onTradeClosed,
    getLiveMarketQuote,
  } = params;

  const [strategies, setStrategies] = useState<StrategyConfig[]>(() => loadSavedStrategies());
  const [windows, setWindows] = useState<StrategyWindowInstance[]>(() =>
    loadArenaWindows(allMoneyPlans, globalActivePlan)
  );

  const windowsRef = useRef<StrategyWindowInstance[]>(windows);
  const onTradeClosedRef = useRef(onTradeClosed);
  onTradeClosedRef.current = onTradeClosed;
  const seenArenaClosedIdsRef = useRef<Set<string>>(
    new Set(
      windows
        .flatMap((w) => w.trades)
        .filter((t) => t.closedAt !== null && t.status !== 'EXPIRED' && t.status !== 'CANCELED')
        .map((t) => t.id)
    )
  );

  useEffect(() => {
    const cb = onTradeClosedRef.current;
    if (!cb) return;
    for (const w of windows) {
      for (const t of w.trades) {
        if (
          t.closedAt !== null &&
          t.status !== 'EXPIRED' &&
          t.status !== 'CANCELED' &&
          !seenArenaClosedIdsRef.current.has(t.id)
        ) {
          seenArenaClosedIdsRef.current.add(t.id);
          cb(t);
        }
      }
    }
  }, [windows]);
  const pairsRef = useRef<MarketPair[]>(pairs);
  const activeModeRef = useRef<MarketMode>(activeMarketMode);
  const watchlistRef = useRef<string[]>(watchlist);
  const selectedSymbolRef = useRef<string>(selectedSymbol);
  const orderBookRef = useRef<OrderBookSnapshot | null>(orderBook);
  const aggressorFlowRef = useRef<AggressorFlowState | null>(aggressorFlow);
  const allPlansRef = useRef<MoneyManagementPlan[]>(allMoneyPlans);
  const globalPlanRef = useRef<MoneyManagementPlan | null>(globalActivePlan);
  const quoteFnRef = useRef(getLiveMarketQuote);
  const evalLockRef = useRef<Set<string>>(new Set());

  windowsRef.current = windows;
  pairsRef.current = pairs;
  activeModeRef.current = activeMarketMode;
  watchlistRef.current = watchlist;
  selectedSymbolRef.current = selectedSymbol;
  orderBookRef.current = orderBook;
  aggressorFlowRef.current = aggressorFlow;
  allPlansRef.current = allMoneyPlans;
  globalPlanRef.current = globalActivePlan;
  quoteFnRef.current = getLiveMarketQuote;

  // Sync window settings whenever globalActivePlan or allMoneyPlans update
  useEffect(() => {
    setWindows((prev) =>
      prev.map((win) => {
        const plan = resolvePlanForStrategy(win.strategy, allMoneyPlans, globalActivePlan);
        const baseSettings = buildStrategyPortfolioSettings(win.strategy, plan);
        const effectiveRisk = plan
          ? computeEffectiveRiskPct(
              plan,
              win.stats.currentWinStreak,
              win.stats.currentLossStreak
            ).effectiveRiskPct
          : baseSettings.riskPerTradePct;
        const nextSettings = {
          ...baseSettings,
          riskPerTradePct: effectiveRisk,
        };
        return {
          ...win,
          settings: nextSettings,
          stats: computePortfolioStats(win.trades, nextSettings),
        };
      })
    );
  }, [allMoneyPlans, globalActivePlan]);

  // Persist strategies
  useEffect(() => {
    try {
      localStorage.setItem(STRATEGIES_STORAGE_KEY, JSON.stringify(strategies));
    } catch {
      // ignore quota errors
    }
  }, [strategies]);

  // Persist unlimited arena windows (throttled)
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const serialized: StoredArenaWindow[] = windowsRef.current.map((w) => ({
          windowId: w.windowId,
          strategy: w.strategy,
          status: w.status,
          trades: w.trades.slice(0, 60),
          emittedSignals: w.emittedSignals.slice(0, 15),
          equityHistory: w.equityHistory.slice(-40),
          logs: w.logs.slice(0, 30),
          scanCount: w.scanCount,
          activatedAt: w.activatedAt,
          lastEvaluatedCandleCloseMap: w.lastEvaluatedCandleCloseMap,
          lastEvaluatedAt: w.lastEvaluatedAt,
          lastSignalAt: w.lastSignalAt,
        }));
        localStorage.setItem(ARENA_WINDOWS_STORAGE_KEY, JSON.stringify(serialized));
      } catch {
        // ignore
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [windows]);

  // 1. Live market-isolated 500ms tick evaluation for all active paper trades across unlimited Arena windows
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setWindows((prev) => {
        let anyWindowChanged = false;
        const next = prev.map((win) => {
          if (win.trades.length === 0 || !win.trades.some((t) => !isTerminalTradeStatus(t.status))) {
            return win;
          }
          const mode = win.strategy.marketMode;
          const priceMap: Record<string, number> = {};
          const quotesMap: Record<string, { bid: number; ask: number }> = {};
          for (const t of win.trades) {
            if (isTerminalTradeStatus(t.status)) continue;
            const q = quoteFnRef.current(t.symbol, mode);
            if (q.price > 0) {
              priceMap[t.symbol] = q.price;
              quotesMap[t.symbol] = { bid: q.bid, ask: q.ask };
            }
          }

          const prevStatusById = new Map(win.trades.map((t) => [t.id, t.status]));
          const { updatedTrades, changed } = evaluatePortfolioTick(
            win.trades,
            priceMap,
            now,
            win.settings,
            mode,
            quotesMap
          );
          if (!changed) return win;
          anyWindowChanged = true;

          // Record automated TP / SL milestones into Live Logic Console
          const milestoneLogs: StrategyLogEntry[] = [];
          for (const ut of updatedTrades) {
            const oldSt = prevStatusById.get(ut.id);
            if (oldSt && oldSt !== ut.status) {
              milestoneLogs.push(
                makeLog(
                  'trade',
                  `${ut.baseAsset}/USDT ${ut.direction} transitioned ${oldSt} → ${ut.status} (${ut.exitReason ?? 'SL: $' + ut.currentStopLoss.toFixed(4)})`,
                  now
                )
              );
            }
          }

          const nextStats = computePortfolioStats(updatedTrades, win.settings, priceMap);
          const lastEq = win.equityHistory[win.equityHistory.length - 1] ?? win.settings.startingBalance;
          const nextHistory =
            Math.abs(nextStats.equityUsd - lastEq) >= 0.05
              ? [...win.equityHistory.slice(-39), Number(nextStats.equityUsd.toFixed(2))]
              : win.equityHistory;

          return {
            ...win,
            trades: updatedTrades,
            stats: nextStats,
            equityHistory: nextHistory,
            logs: milestoneLogs.length > 0 ? [...milestoneLogs, ...win.logs].slice(0, 40) : win.logs,
          };
        });
        return anyWindowChanged ? next : prev;
      });
    }, 500);
    return () => clearInterval(timer);
  }, []);

  // 2. Evaluate a single Arena window via the deduplicated, rate-limit-safe Kline queue
  const evaluateSingleWindow = useCallback(async (windowId: string) => {
    if (evalLockRef.current.has(windowId)) return;
    const target = windowsRef.current.find((w) => w.windowId === windowId);
    if (!target) return;

    evalLockRef.current.add(windowId);
    try {
      const strat = target.strategy;
      const modeMatchesScanner = activeModeRef.current === strat.marketMode;
      const candidatePairs = modeMatchesScanner ? pairsRef.current : [];
      const symbols = resolveStrategyUniverse(
        strat,
        candidatePairs,
        watchlistRef.current,
        selectedSymbolRef.current
      );

      const discoveredSignals: FullTradeSignal[] = [];
      const cooldownClone = { ...target.cooldownMap };
      const evaluatedBarMapClone = { ...target.lastEvaluatedCandleCloseMap };
      const ruleMatrixClone: Record<string, SymbolRuleEvalMatrix> = {
        ...(target.liveRuleMatrix ?? {}),
      };
      const klineLimit = computeRecommendedKlineFetchLimit(strat);
      let waitingCloseCount = 0;
      let warmupSkippedReasons: string[] = [];
      let evaluatedFreshBarCount = 0;

      for (const symbol of symbols) {
        const quote = quoteFnRef.current(symbol, strat.marketMode);
        const pairMatch = modeMatchesScanner
          ? pairsRef.current.find((p) => p.symbol === symbol)
          : undefined;
        const anchorPx = quote.price || pairMatch?.price || 0;

        const candles = await strategyKlineQueue.requestKlines({
          symbol,
          interval: strat.timeframe,
          marketMode: strat.marketMode,
          limit: klineLimit,
          anchorPrice: anchorPx,
        });

        const evalNow = Date.now();
        const diag = evaluateStrategyOnSymbolWithDiagnostics({
          strategy: strat,
          symbol,
          candles,
          pair: pairMatch,
          orderBook:
            modeMatchesScanner && orderBookRef.current?.symbol === symbol
              ? orderBookRef.current
              : null,
          aggressorFlow:
            modeMatchesScanner && aggressorFlowRef.current?.symbol === symbol
              ? aggressorFlowRef.current
              : null,
          liveQuote: quote.price > 0 ? quote : null,
          cooldownMap: cooldownClone,
          now: evalNow,
          activatedAt: target.activatedAt,
          lastEvaluatedCandleCloseMs: evaluatedBarMapClone[symbol],
          enforceClosedCandleGate: true,
        });

        if (diag.ruleMatrix) {
          ruleMatrixClone[symbol] = diag.ruleMatrix;
        }

        if (diag.status === 'WAITING_NEXT_CLOSE' || diag.status === 'ALREADY_EVALUATED_BAR') {
          waitingCloseCount++;
        } else if (diag.status === 'SKIPPED_WARMUP') {
          warmupSkippedReasons.push(`${symbol}: ${diag.reason ?? 'SKIPPED (Insufficient warm-up data)'}`);
        } else {
          evaluatedFreshBarCount++;
          if (diag.latestClosedCandleCloseMs) {
            evaluatedBarMapClone[symbol] = diag.latestClosedCandleCloseMs;
          }
          if (diag.signal) {
            discoveredSignals.push(diag.signal);
          }
        }
      }

      const now = Date.now();
      const vetoMap = new Map<string, PreTradeVetoResult>();
      if (
        discoveredSignals.length > 0 &&
        strat.risk.autoPaperTrade &&
        aiAgentConfig?.enabled &&
        aiAgentConfig?.preTradeVeto
      ) {
        await Promise.all(
          discoveredSignals.map(async (sig) => {
            const veto = await evaluatePreTradeVeto({
              symbol: sig.symbol,
              marketMode: strat.marketMode,
              side: sig.direction,
              strategyName: strat.name,
              entry: sig.entryPrice,
              sl: sig.stopLoss,
              tp1: sig.tp1,
              rrRatio: sig.riskRewardRatio,
              rsi14: sig.triggerSnapshot?.indicators.rsi14,
              stochRsiK: sig.triggerSnapshot?.indicators.stochRsiK,
              stochRsiD: sig.triggerSnapshot?.indicators.stochRsiD,
              orderBookImbalance: sig.triggerSnapshot?.indicators.bidPressurePct,
              headlines: newsHeadlines,
              candleCloseTime: sig.triggerSnapshot?.candleCloseTime,
            });
            vetoMap.set(sig.id, veto);
          })
        );
      }

      setWindows((prev) =>
        prev.map((w) => {
          if (w.windowId !== windowId) return w;
          const plan = resolvePlanForStrategy(w.strategy, allPlansRef.current, globalPlanRef.current);
          const baseSettings = buildStrategyPortfolioSettings(w.strategy, plan);
          const preStats = computePortfolioStats(w.trades, baseSettings);
          const effectiveRisk = plan
            ? computeEffectiveRiskPct(
                plan,
                preStats.currentWinStreak,
                preStats.currentLossStreak
              ).effectiveRiskPct
            : baseSettings.riskPerTradePct;
          const activeSettings = { ...baseSettings, riskPerTradePct: effectiveRisk };

          let workingTrades = w.trades;
          const newLogs: StrategyLogEntry[] = [];

          if (warmupSkippedReasons.length > 0) {
            newLogs.push(
              makeLog(
                'warn',
                warmupSkippedReasons[0],
                now
              )
            );
          }

          if (discoveredSignals.length > 0) {
            for (const sig of discoveredSignals) {
              newLogs.push(
                makeLog(
                  'signal',
                  `Signal triggered on closed ${sig.timeframeLabel} candle: ${sig.baseAsset}/USDT ${sig.direction} @ $${sig.entryPrice}`,
                  now,
                  sig.triggerSnapshot
                )
              );

              if (w.strategy.risk.autoPaperTrade) {
                if (!canEnrollSignal(workingTrades, sig, activeSettings)) continue;

                let effectiveSettings = activeSettings;
                const veto = vetoMap.get(sig.id);
                if (veto) {
                  if (veto.decision === 'VETO') {
                    newLogs.push(
                      makeLog(
                        'warn',
                        `AI VETO blocked ${sig.baseAsset}/USDT ${sig.direction} (${veto.confidence}%): ${veto.rationale}`,
                        now,
                        sig.triggerSnapshot
                      )
                    );
                    continue;
                  }
                  if (veto.decision === 'REDUCE_SIZE') {
                    effectiveSettings = {
                      ...activeSettings,
                      riskPerTradePct: activeSettings.riskPerTradePct * 0.5,
                      fixedMarginUsd: activeSettings.fixedMarginUsd * 0.5,
                      fixedRiskUsd: (activeSettings.fixedRiskUsd ?? 25) * 0.5,
                    };
                    newLogs.push(
                      makeLog(
                        'info',
                        `AI REDUCE_SIZE (0.5x) on ${sig.baseAsset}/USDT ${sig.direction}: ${veto.rationale}`,
                        now,
                        sig.triggerSnapshot
                      )
                    );
                  }
                }

                const curStats = computePortfolioStats(workingTrades, effectiveSettings);
                const created = createPaperTradeFromSignal(
                  sig,
                  effectiveSettings,
                  curStats.equityUsd
                );
                const takerFeePct =
                  w.strategy.marketMode === 'spot'
                    ? activeSettings.spotFeeRatePct
                    : activeSettings.takerFeeRatePct;
                const marketEntryFee = (created.notionalUsd * takerFeePct) / 100;
                const normalizedCreated: PaperTrade =
                  w.strategy.execution.orderType === 'MARKET'
                    ? {
                        ...created,
                        orderType: 'MARKET',
                        status: 'ACTIVE',
                        filledAt: now,
                        filledQty: created.initialQty,
                        remainingQty: created.initialQty,
                        remainingPct: 100,
                        feesPaidUsd: marketEntryFee,
                        realizedPnlUsd: -marketEntryFee,
                      }
                    : created;
                workingTrades = [normalizedCreated, ...workingTrades].slice(0, 80);
                newLogs.push(
                  makeLog(
                    'trade',
                    `Opened ${normalizedCreated.direction} ${normalizedCreated.baseAsset} (${normalizedCreated.orderType === 'MARKET' ? 'ACTIVE' : 'PENDING LIMIT'} · ${normalizedCreated.tpTargets?.length ?? 3} TP levels armed)`,
                    now,
                    sig.triggerSnapshot
                  )
                );
              }
            }
          } else if (evaluatedFreshBarCount > 0) {
            newLogs.push(
              makeLog(
                'info',
                `Evaluated fresh ${strat.timeframe} candle close across ${evaluatedFreshBarCount} ${strat.marketMode.toUpperCase()} pair(s) — no entry match.`,
                now
              )
            );
          } else if (waitingCloseCount > 0 && warmupSkippedReasons.length === 0) {
            const waitMsg = `Waiting for next ${strat.timeframe} candle close...`;
            if (w.logs[0]?.message !== waitMsg) {
              newLogs.push(makeLog('info', waitMsg, now));
            }
          }

          const nextSignals =
            discoveredSignals.length > 0
              ? [...discoveredSignals, ...w.emittedSignals].slice(0, 24)
              : w.emittedSignals;

          const nextStats = computePortfolioStats(workingTrades, activeSettings);
          const nextEqHistory = [
            ...w.equityHistory.slice(-39),
            Number(nextStats.equityUsd.toFixed(2)),
          ];

          return {
            ...w,
            settings: activeSettings,
            trades: workingTrades,
            stats: nextStats,
            emittedSignals: nextSignals,
            equityHistory: nextEqHistory,
            logs: newLogs.length > 0 ? [...newLogs, ...w.logs].slice(0, 40) : w.logs,
            liveRuleMatrix: { ...(w.liveRuleMatrix ?? {}), ...ruleMatrixClone },
            scanCount: w.scanCount + 1,
            lastEvaluatedCandleCloseMap: evaluatedBarMapClone,
            lastEvaluatedAt: now,
            lastSignalAt: discoveredSignals.length > 0 ? now : w.lastSignalAt,
            cooldownMap: cooldownClone,
            error: null,
          };
        })
      );
    } catch (err) {
      const msg = (err as Error)?.message || 'Strategy scan error';
      setWindows((prev) =>
        prev.map((w) =>
          w.windowId === windowId
            ? {
                ...w,
                error: msg,
                logs: [makeLog('warn', `Scan error: ${msg}`), ...w.logs].slice(0, 40),
              }
            : w
        )
      );
    } finally {
      evalLockRef.current.delete(windowId);
    }
  }, []);

  // Periodic Arena runner loop (every 18 seconds for RUNNING windows)
  useEffect(() => {
    const runPass = () => {
      for (const win of windowsRef.current) {
        if (win.status === 'RUNNING') {
          void evaluateSingleWindow(win.windowId);
        }
      }
    };

    const initialTimer = setTimeout(runPass, 1400);
    const interval = setInterval(runPass, 18_000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [evaluateSingleWindow]);

  const saveStrategy = useCallback((config: StrategyConfig): StrategyConfig => {
    const clean = sanitizeStrategyConfig({ ...config, updatedAt: Date.now() });
    setStrategies((prev) => {
      const exists = prev.some((s) => s.id === clean.id);
      return exists ? prev.map((s) => (s.id === clean.id ? clean : s)) : [clean, ...prev];
    });
    setWindows((prev) =>
      prev.map((w) => {
        if (w.strategy.id !== clean.id) return w;
        const plan = resolvePlanForStrategy(clean, allPlansRef.current, globalPlanRef.current);
        const nextSettings = buildStrategyPortfolioSettings(clean, plan);
        return {
          ...w,
          strategy: clean,
          settings: nextSettings,
          stats: computePortfolioStats(w.trades, nextSettings),
          logs: [makeLog('info', `Updated strategy rules & risk parameters.`), ...w.logs].slice(0, 40),
        };
      })
    );
    return clean;
  }, []);

  const deleteStrategy = useCallback((strategyId: string) => {
    setStrategies((prev) => prev.filter((s) => s.id !== strategyId));
    setWindows((prev) => prev.filter((w) => w.strategy.id !== strategyId));
  }, []);

  const importStrategies = useCallback((configs: StrategyConfig[]) => {
    const sanitized = configs
      .filter((c) => c && !isLegacyPresetId(c.id))
      .map((c) => sanitizeStrategyConfig(c));
    if (sanitized.length === 0) return;
    setStrategies((prev) => {
      const map = new Map(prev.map((s) => [s.id, s]));
      for (const item of sanitized) {
        map.set(item.id, item);
      }
      return Array.from(map.values());
    });
  }, []);

  /**
   * Loads a strategy into the Active Arena with NO cap on concurrent strategies.
   * If the strategy is already loaded (e.g. PAUSED), ensures it is set to RUNNING.
   */
  const spawnWindow = useCallback(
    (strategy: StrategyConfig): boolean => {
      const clean = sanitizeStrategyConfig(strategy);
      const activatedNow = Date.now();
      const existing = windowsRef.current.find((w) => w.strategy.id === clean.id);
      if (existing) {
        setWindows((prev) =>
          prev.map((w) =>
            w.windowId === existing.windowId
              ? {
                  ...w,
                  status: 'RUNNING',
                  activatedAt: activatedNow,
                  logs: [
                    makeLog('info', `Waiting for next ${clean.timeframe} candle close...`, activatedNow),
                    makeLog('info', 'Strategy resumed from Library.', activatedNow),
                    ...w.logs,
                  ].slice(0, 40),
                }
              : w
          )
        );
        setTimeout(() => void evaluateSingleWindow(existing.windowId), 150);
        return true;
      }

      const plan = resolvePlanForStrategy(clean, allPlansRef.current, globalPlanRef.current);
      const settings = buildStrategyPortfolioSettings(clean, plan);
      const windowId = `win-${clean.id}-${Date.now().toString(36)}`;
      const instance: StrategyWindowInstance = {
        windowId,
        strategy: clean,
        status: 'RUNNING',
        settings,
        trades: [],
        stats: computePortfolioStats([], settings),
        emittedSignals: [],
        equityHistory: [settings.startingBalance],
        logs: [
          makeLog('info', `Waiting for next ${clean.timeframe} candle close...`, activatedNow),
          makeLog(
            'info',
            `Loaded ${clean.name} (${clean.marketMode.toUpperCase()} · ${clean.timeframe}) into Active Arena.`,
            activatedNow
          ),
        ],
        liveRuleMatrix: {},
        lastBacktest: null,
        backtestRunning: false,
        scanCount: 0,
        activatedAt: activatedNow,
        lastEvaluatedCandleCloseMap: {},
        lastEvaluatedAt: null,
        lastSignalAt: null,
        cooldownMap: {},
        error: null,
      };
      setWindows((prev) => [instance, ...prev]);
      setTimeout(() => void evaluateSingleWindow(windowId), 200);
      return true;
    },
    [evaluateSingleWindow]
  );

  const removeWindow = useCallback((windowId: string) => {
    setWindows((prev) => prev.filter((w) => w.windowId !== windowId));
  }, []);

  const unloadStrategy = useCallback((strategyId: string) => {
    setWindows((prev) => prev.filter((w) => w.strategy.id !== strategyId));
  }, []);

  const toggleWindowStatus = useCallback((windowId: string) => {
    const toggledAt = Date.now();
    setWindows((prev) =>
      prev.map((w) => {
        if (w.windowId !== windowId) return w;
        const nextStatus = w.status === 'RUNNING' ? 'PAUSED' : 'RUNNING';
        const resumeLogs =
          nextStatus === 'RUNNING'
            ? [
                makeLog('info', `Waiting for next ${w.strategy.timeframe} candle close...`, toggledAt),
                makeLog('info', 'Execution resumed — armed for next closed candle.', toggledAt),
              ]
            : [makeLog('info', 'Execution paused.', toggledAt)];
        return {
          ...w,
          status: nextStatus,
          activatedAt: nextStatus === 'RUNNING' ? toggledAt : null,
          logs: [...resumeLogs, ...w.logs].slice(0, 40),
        };
      })
    );
  }, []);

  const attachMoneyPlanToStrategy = useCallback(
    (strategyId: string, planId: MoneyPlanId | null) => {
      setStrategies((prev) =>
        prev.map((s) =>
          s.id === strategyId ? { ...s, attachedMoneyPlanId: planId, updatedAt: Date.now() } : s
        )
      );
      setWindows((prev) =>
        prev.map((w) => {
          if (w.strategy.id !== strategyId) return w;
          const updatedStrat: StrategyConfig = {
            ...w.strategy,
            attachedMoneyPlanId: planId,
            updatedAt: Date.now(),
          };
          const plan = resolvePlanForStrategy(
            updatedStrat,
            allPlansRef.current,
            globalPlanRef.current
          );
          const nextSettings = buildStrategyPortfolioSettings(updatedStrat, plan);
          return {
            ...w,
            strategy: updatedStrat,
            settings: nextSettings,
            stats: computePortfolioStats(w.trades, nextSettings),
            logs: [
              makeLog(
                'info',
                planId
                  ? `Attached Money Plan override: ${plan?.name ?? planId}.`
                  : `Switched to Global Active Money Plan (${globalPlanRef.current?.name ?? 'Default'}).`
              ),
              ...w.logs,
            ].slice(0, 40),
          };
        })
      );
    },
    []
  );

  const resetWindowLedger = useCallback((windowId: string) => {
    setWindows((prev) =>
      prev.map((w) =>
        w.windowId === windowId
          ? {
              ...w,
              trades: [],
              emittedSignals: [],
              stats: computePortfolioStats([], w.settings),
              equityHistory: [w.settings.startingBalance],
              logs: [makeLog('info', 'Sub-wallet ledger & equity curve reset.'), ...w.logs].slice(
                0,
                40
              ),
              liveRuleMatrix: {},
              cooldownMap: {},
              scanCount: 0,
            }
          : w
      )
    );
  }, []);

  const closeWindowTrade = useCallback((windowId: string, tradeId: string) => {
    const now = Date.now();
    setWindows((prev) =>
      prev.map((w) => {
        if (w.windowId !== windowId) return w;
        const nextTrades = w.trades.map((t) => {
          if (t.id !== tradeId || !isActiveTradeStatus(t.status)) return t;
          const q = quoteFnRef.current(t.symbol, w.strategy.marketMode);
          const exitPx = q.price > 0 ? q.price : t.currentPrice;
          return manualClosePaperTrade(t, exitPx, now, w.settings, 'ARENA MANUAL CLOSE');
        });
        const nextStats = computePortfolioStats(nextTrades, w.settings);
        return {
          ...w,
          trades: nextTrades,
          stats: nextStats,
          equityHistory: [...w.equityHistory.slice(-39), Number(nextStats.equityUsd.toFixed(2))],
          logs: [makeLog('trade', 'Manually closed active sub-wallet position.', now), ...w.logs].slice(
            0,
            40
          ),
        };
      })
    );
  }, []);

  const runWindowBacktest = useCallback(async (windowId: string) => {
    const target = windowsRef.current.find((w) => w.windowId === windowId);
    if (!target || target.backtestRunning) return;

    setWindows((prev) =>
      prev.map((w) => (w.windowId === windowId ? { ...w, backtestRunning: true } : w))
    );

    try {
      const strat = target.strategy;
      const modeMatchesScanner = activeModeRef.current === strat.marketMode;
      const candidatePairs = modeMatchesScanner ? pairsRef.current : [];
      const universe = resolveStrategyUniverse(
        strat,
        candidatePairs,
        watchlistRef.current,
        selectedSymbolRef.current
      );
      const testSymbol = universe[0] || strat.symbols[0] || 'BTCUSDT';
      const quote = quoteFnRef.current(testSymbol, strat.marketMode);

      const btLimit = Math.max(260, computeRecommendedKlineFetchLimit(strat));
      const candles = await strategyKlineQueue.requestKlines({
        symbol: testSymbol,
        interval: strat.timeframe,
        marketMode: strat.marketMode,
        limit: btLimit,
        anchorPrice: quote.price || 0,
      });

      const plan = resolvePlanForStrategy(strat, allPlansRef.current, globalPlanRef.current);
      const result = run200CandleBacktestPreview({
        strategy: strat,
        symbol: testSymbol,
        candles: candles.slice(-205),
        attachedPlan: plan,
      });

      setWindows((prev) =>
        prev.map((w) =>
          w.windowId === windowId
            ? {
                ...w,
                backtestRunning: false,
                lastBacktest: result,
                logs: [
                  makeLog(
                    'info',
                    `200-candle backtest on ${testSymbol} (${strat.timeframe}): ${result.tradesCount} trades, ${result.winRatePct.toFixed(0)}% WR, ${result.netReturnPct >= 0 ? '+' : ''}${result.netReturnPct.toFixed(2)}% net.`
                  ),
                  ...w.logs,
                ].slice(0, 40),
              }
            : w
        )
      );
    } catch (err) {
      const msg = (err as Error)?.message || 'Backtest failed';
      setWindows((prev) =>
        prev.map((w) =>
          w.windowId === windowId
            ? {
                ...w,
                backtestRunning: false,
                logs: [makeLog('warn', `Backtest error: ${msg}`), ...w.logs].slice(0, 40),
              }
            : w
        )
      );
    }
  }, []);

  const runningCount = useMemo(
    () => windows.filter((w) => w.status === 'RUNNING').length,
    [windows]
  );

  return {
    strategies,
    windows,
    runningCount,
    saveStrategy,
    deleteStrategy,
    importStrategies,
    spawnWindow,
    removeWindow,
    unloadStrategy,
    toggleWindowStatus,
    attachMoneyPlanToStrategy,
    resetWindowLedger,
    closeWindowTrade,
    scanWindowNow: evaluateSingleWindow,
    runWindowBacktest,
  };
}
