import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DrawdownHealth,
  FullTradeSignal,
  ManualOrderRequest,
  MarketMode,
  MarketPair,
  MoneyManagementPlan,
  MoneyPlanId,
  OrderBookSnapshot,
  OrderExecutionFeedback,
  PaperPortfolioSettings,
  PaperPortfolioStats,
  PaperTrade,
  PresetMoneyPlanId,
  SpotHolding,
} from '../types/market';
import { fetchBinanceKlines } from '../services/binanceKlines';
import { evaluatePreTradeVeto } from '../services/aiQuantAgent';
import {
  FUTURES_TICKER_REST_URLS,
  FUTURES_TICKER_WS_URLS,
  SPOT_TICKER_REST_URLS,
  SPOT_TICKER_WS_URLS,
} from '../services/binanceStreams';
import {
  cancelPendingPaperTrade,
  canEnrollSignal,
  computePortfolioStats,
  computeSpotHoldings,
  createPaperTradeFromSignal,
  DEFAULT_FUTURES_SETTINGS,
  DEFAULT_SPOT_SETTINGS,
  evaluatePortfolioTick,
  exportTradesToCsv,
  isActiveTradeStatus,
  isTerminalTradeStatus,
  isWaitingOrderStatus,
  manualClosePaperTrade,
  modifyPaperTradeLevels,
  normalizePaperTrade,
  reconcileTradeWithCandles,
  reversePaperPosition,
  submitManualPaperOrder,
  type PaperTradeLevelPatch,
} from '../utils/paperTradingEngine';
import {
  applyMoneyPlanToSettings,
  computeEffectiveRiskPct,
  createCustomMoneyPlan,
  evaluateDrawdownHealth,
  MONEY_MANAGEMENT_PLANS,
} from '../utils/moneyManagement';

const PAPER_STORAGE_KEY = 'depthflow_paper_lab_v1';
const PLAN_STORAGE_KEY = 'depthflow_money_plan_v1';
const MAX_STORED_TRADES_PER_WALLET = 200;

interface StoredDualPaperStateV3 {
  version: 3;
  spotSettings: PaperPortfolioSettings;
  futuresSettings: PaperPortfolioSettings;
  spotTrades: PaperTrade[];
  futuresTrades: PaperTrade[];
}

interface LegacyStoredPaperState {
  version?: number;
  settings?: Partial<PaperPortfolioSettings>;
  trades?: Partial<PaperTrade>[];
}

interface StoredPlanState {
  activePlanId: MoneyPlanId;
  customPlan: MoneyManagementPlan;
  customPlans?: MoneyManagementPlan[];
}

function sanitizeSpotSettings(raw?: Partial<PaperPortfolioSettings>): PaperPortfolioSettings {
  return {
    ...DEFAULT_SPOT_SETTINGS,
    ...(raw ?? {}),
    leverage: 1,
    marginMode: 'ISOLATED',
    positionMode: 'ONE_WAY',
    spotFeeRatePct: raw?.spotFeeRatePct ?? 0.10,
    makerFeeRatePct: raw?.spotFeeRatePct ?? 0.10,
    takerFeeRatePct: raw?.spotFeeRatePct ?? 0.10,
    feeRatePct: raw?.spotFeeRatePct ?? 0.10,
  };
}

function sanitizeFuturesSettings(raw?: Partial<PaperPortfolioSettings>): PaperPortfolioSettings {
  return {
    ...DEFAULT_FUTURES_SETTINGS,
    ...(raw ?? {}),
    spotFeeRatePct: raw?.spotFeeRatePct ?? 0.10,
  };
}

function loadDualPaperState(): {
  spotSettings: PaperPortfolioSettings;
  futuresSettings: PaperPortfolioSettings;
  spotTrades: PaperTrade[];
  futuresTrades: PaperTrade[];
} {
  try {
    const raw = localStorage.getItem(PAPER_STORAGE_KEY);
    if (!raw) {
      return {
        spotSettings: DEFAULT_SPOT_SETTINGS,
        futuresSettings: DEFAULT_FUTURES_SETTINGS,
        spotTrades: [],
        futuresTrades: [],
      };
    }

    const parsed = JSON.parse(raw) as Partial<StoredDualPaperStateV3> & LegacyStoredPaperState;

    if (parsed.version === 3) {
      const spotTrades = Array.isArray(parsed.spotTrades)
        ? parsed.spotTrades
            .map((t) => normalizePaperTrade({ ...t, marketMode: 'spot', leverage: 1, marginMode: 'ISOLATED', liquidationPrice: 0 }))
            .filter((t) => t.direction === 'LONG')
        : [];
      const futuresTrades = Array.isArray(parsed.futuresTrades)
        ? parsed.futuresTrades.map((t) => normalizePaperTrade({ ...t, marketMode: 'futures' }))
        : [];
      return {
        spotSettings: sanitizeSpotSettings(parsed.spotSettings),
        futuresSettings: sanitizeFuturesSettings(parsed.futuresSettings),
        spotTrades,
        futuresTrades,
      };
    }

    // Seamless migration from v1/v2 single-wallet format -> partition cleanly into Spot vs Futures
    const legacyTrades = Array.isArray(parsed.trades)
      ? parsed.trades.map((t) => normalizePaperTrade(t))
      : [];
    const spotTrades = legacyTrades
      .filter((t) => t.marketMode === 'spot' && t.direction === 'LONG')
      .map((t) => ({
        ...t,
        leverage: 1,
        marginMode: 'ISOLATED' as const,
        liquidationPrice: 0,
      }));
    const futuresTrades = legacyTrades.filter((t) => t.marketMode === 'futures');

    return {
      spotSettings: sanitizeSpotSettings(parsed.settings),
      futuresSettings: sanitizeFuturesSettings(parsed.settings),
      spotTrades,
      futuresTrades,
    };
  } catch {
    return {
      spotSettings: DEFAULT_SPOT_SETTINGS,
      futuresSettings: DEFAULT_FUTURES_SETTINGS,
      spotTrades: [],
      futuresTrades: [],
    };
  }
}

function saveDualPaperState(state: {
  spotSettings: PaperPortfolioSettings;
  futuresSettings: PaperPortfolioSettings;
  spotTrades: PaperTrade[];
  futuresTrades: PaperTrade[];
}): void {
  try {
    const payload: StoredDualPaperStateV3 = {
      version: 3,
      spotSettings: state.spotSettings,
      futuresSettings: state.futuresSettings,
      spotTrades: state.spotTrades.slice(0, MAX_STORED_TRADES_PER_WALLET),
      futuresTrades: state.futuresTrades.slice(0, MAX_STORED_TRADES_PER_WALLET),
    };
    localStorage.setItem(PAPER_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore localStorage quota errors
  }
}

function parsePlanStateObject(parsed: Partial<StoredPlanState>): {
  activePlanId: MoneyPlanId;
  customPlan: MoneyManagementPlan;
  customPlans: MoneyManagementPlan[];
} {
  const customPlan: MoneyManagementPlan = createCustomMoneyPlan({
    ...MONEY_MANAGEMENT_PLANS.PLAN_E,
    ...(parsed.customPlan ?? {}),
    id: 'PLAN_E',
    code: parsed.customPlan?.code || 'Plan E',
    name: parsed.customPlan?.name || 'Custom Automation Plan',
  });
  const customPlans = Array.isArray(parsed.customPlans)
    ? parsed.customPlans
        .filter((p): p is MoneyManagementPlan => Boolean(p && typeof p.id === 'string' && p.id !== 'PLAN_E'))
        .map((p) => createCustomMoneyPlan(p))
    : [];

  const validPreset =
    parsed.activePlanId && parsed.activePlanId in MONEY_MANAGEMENT_PLANS;
  const validCustom =
    parsed.activePlanId && customPlans.some((p) => p.id === parsed.activePlanId);
  const activePlanId: MoneyPlanId =
    validPreset || validCustom ? (parsed.activePlanId as MoneyPlanId) : 'PLAN_B';

  return { activePlanId, customPlan, customPlans };
}

function loadPlanState(): {
  activePlanId: MoneyPlanId;
  customPlan: MoneyManagementPlan;
  customPlans: MoneyManagementPlan[];
} {
  try {
    const raw = localStorage.getItem(PLAN_STORAGE_KEY);
    if (!raw) {
      return {
        activePlanId: 'PLAN_B',
        customPlan: createCustomMoneyPlan({ ...MONEY_MANAGEMENT_PLANS.PLAN_E, id: 'PLAN_E' }),
        customPlans: [],
      };
    }
    return parsePlanStateObject(JSON.parse(raw) as Partial<StoredPlanState>);
  } catch {
    return {
      activePlanId: 'PLAN_B',
      customPlan: createCustomMoneyPlan({ ...MONEY_MANAGEMENT_PLANS.PLAN_E, id: 'PLAN_E' }),
      customPlans: [],
    };
  }
}

function savePlanState(
  activePlanId: MoneyPlanId,
  customPlan: MoneyManagementPlan,
  customPlans: MoneyManagementPlan[]
): string {
  const json = JSON.stringify({ activePlanId, customPlan, customPlans });
  try {
    localStorage.setItem(PLAN_STORAGE_KEY, json);
  } catch {
    // ignore storage quota errors
  }
  return json;
}

interface BackgroundTickerRaw {
  s?: string;
  c?: string;
  b?: string;
  a?: string;
}

export interface UsePaperTradingEngineResult {
  /** Dual-wallet strictly partitioned state */
  spotTrades: PaperTrade[];
  futuresTrades: PaperTrade[];
  spotSettings: PaperPortfolioSettings;
  futuresSettings: PaperPortfolioSettings;
  spotStats: PaperPortfolioStats;
  futuresStats: PaperPortfolioStats;
  spotHoldings: SpotHolding[];
  spotDrawdownHealth: DrawdownHealth;
  futuresDrawdownHealth: DrawdownHealth;
  /** Active-market convenience views (synced to current marketMode) */
  trades: PaperTrade[];
  settings: PaperPortfolioSettings;
  stats: PaperPortfolioStats;
  drawdownHealth: DrawdownHealth;
  /** Live isolated price lookup per market (no cross-contamination) */
  getLiveMarketQuote: (
    symbol: string,
    mode: MarketMode
  ) => { price: number; bid: number; ask: number };
  activePlan: MoneyManagementPlan;
  activePlanId: MoneyPlanId;
  customPlan: MoneyManagementPlan;
  customPlans: MoneyManagementPlan[];
  allPlans: MoneyManagementPlan[];
  feedbackToasts: OrderExecutionFeedback[];
  tradeBySignalId: Map<string, PaperTrade>;
  tradeBySymbolStyle: Map<string, PaperTrade>;
  reconciling: boolean;
  updateSettings: (patch: Partial<PaperPortfolioSettings>, targetMode?: MarketMode) => void;
  selectMoneyPlan: (planId: MoneyPlanId) => void;
  updateCustomPlan: (patch: Partial<MoneyManagementPlan>) => void;
  saveUserMoneyPlan: (plan: MoneyManagementPlan, activateNow?: boolean) => MoneyManagementPlan;
  duplicateMoneyPlan: (source: MoneyPlanId | MoneyManagementPlan) => MoneyManagementPlan | null;
  deleteUserMoneyPlan: (planId: MoneyPlanId) => void;
  resetCircuitBreaker: (targetMode?: MarketMode) => void;
  toggleAutoTrade: (targetMode?: MarketMode) => void;
  submitManualOrder: (request: ManualOrderRequest) => OrderExecutionFeedback;
  dismissFeedbackToast: (id: string) => void;
  manualCloseTrade: (tradeId: string) => void;
  cancelPendingOrder: (tradeId: string) => void;
  modifyTradeLevels: (
    tradeId: string,
    patch: PaperTradeLevelPatch
  ) => { ok: boolean; error?: string };
  reversePosition: (tradeId: string) => OrderExecutionFeedback;
  notifyChartAlert: (
    title: string,
    message: string,
    kind?: 'success' | 'warning' | 'rejected'
  ) => void;
  resetPortfolio: (targetMode?: MarketMode) => void;
  exportCsv: (targetMode?: MarketMode | 'combined') => void;
  attachTradeAutopsy: (tradeId: string, aiAutopsy: NonNullable<PaperTrade['aiAutopsy']>) => void;
}

export function usePaperTradingEngine(params: {
  marketMode: MarketMode;
  signals: FullTradeSignal[];
  pairs: MarketPair[];
  selectedSymbol: string;
  orderBook: OrderBookSnapshot | null;
  cloudMoneyPlanJson?: string | null;
  onSyncMoneyPlanJson?: (json: string) => void;
  aiAgentConfig?: { enabled: boolean; preTradeVeto: boolean } | null;
  newsHeadlines?: string[];
  onTradeClosed?: (trade: PaperTrade) => void;
}): UsePaperTradingEngineResult {
  const {
    marketMode,
    signals,
    pairs,
    selectedSymbol,
    orderBook,
    cloudMoneyPlanJson,
    onSyncMoneyPlanJson,
    aiAgentConfig = null,
    newsHeadlines = [],
    onTradeClosed,
  } = params;

  const initialPaper = useMemo(() => loadDualPaperState(), []);
  const initialPlan = useMemo(() => loadPlanState(), []);

  const [spotSettings, setSpotSettings] = useState<PaperPortfolioSettings>(
    initialPaper.spotSettings
  );
  const [futuresSettings, setFuturesSettings] = useState<PaperPortfolioSettings>(
    initialPaper.futuresSettings
  );
  const [spotTrades, setSpotTrades] = useState<PaperTrade[]>(initialPaper.spotTrades);
  const [futuresTrades, setFuturesTrades] = useState<PaperTrade[]>(initialPaper.futuresTrades);

  const onTradeClosedRef = useRef(onTradeClosed);
  onTradeClosedRef.current = onTradeClosed;
  const seenClosedTradeIdsRef = useRef<Set<string>>(
    new Set(
      [...initialPaper.spotTrades, ...initialPaper.futuresTrades]
        .filter((t) => t.closedAt !== null && t.status !== 'EXPIRED' && t.status !== 'CANCELED')
        .map((t) => t.id)
    )
  );

  useEffect(() => {
    const cb = onTradeClosedRef.current;
    if (!cb) return;
    for (const t of [...spotTrades, ...futuresTrades]) {
      if (
        t.closedAt !== null &&
        t.status !== 'EXPIRED' &&
        t.status !== 'CANCELED' &&
        !seenClosedTradeIdsRef.current.has(t.id)
      ) {
        seenClosedTradeIdsRef.current.add(t.id);
        cb(t);
      }
    }
  }, [spotTrades, futuresTrades]);

  const [activePlanId, setActivePlanId] = useState<MoneyPlanId>(initialPlan.activePlanId);
  const [customPlan, setCustomPlan] = useState<MoneyManagementPlan>(initialPlan.customPlan);
  const [customPlans, setCustomPlans] = useState<MoneyManagementPlan[]>(initialPlan.customPlans);
  const [feedbackToasts, setFeedbackToasts] = useState<OrderExecutionFeedback[]>([]);
  const [reconciling, setReconciling] = useState<boolean>(false);

  const allPlans = useMemo<MoneyManagementPlan[]>(() => {
    const presets: PresetMoneyPlanId[] = ['PLAN_A', 'PLAN_B', 'PLAN_C', 'PLAN_D', 'PLAN_E'];
    const baseList = presets.map((id) =>
      id === 'PLAN_E' ? customPlan : MONEY_MANAGEMENT_PLANS[id]
    );
    return [...baseList, ...customPlans];
  }, [customPlan, customPlans]);

  const activePlan = useMemo(
    () => allPlans.find((p) => p.id === activePlanId) ?? MONEY_MANAGEMENT_PLANS.PLAN_B,
    [allPlans, activePlanId]
  );

  const lastSyncedPlanJsonRef = useRef<string>(cloudMoneyPlanJson || '');
  const didMountSyncRef = useRef<boolean>(false);

  // Hydrate D1 cloud money plans once if present and non-empty
  useEffect(() => {
    if (!cloudMoneyPlanJson || cloudMoneyPlanJson === '{}') return;
    lastSyncedPlanJsonRef.current = cloudMoneyPlanJson;
    try {
      const parsed = JSON.parse(cloudMoneyPlanJson) as Partial<StoredPlanState>;
      if (parsed.activePlanId || parsed.customPlans || parsed.customPlan) {
        const hydrated = parsePlanStateObject(parsed);
        setActivePlanId(hydrated.activePlanId);
        setCustomPlan(hydrated.customPlan);
        setCustomPlans(hydrated.customPlans);
      }
    } catch {
      // ignore malformed cloud plan json
    }
  }, [cloudMoneyPlanJson]);

  // Refs for 60 FPS safe access inside intervals & callbacks
  const spotTradesRef = useRef<PaperTrade[]>(spotTrades);
  const futuresTradesRef = useRef<PaperTrade[]>(futuresTrades);
  const spotSettingsRef = useRef<PaperPortfolioSettings>(spotSettings);
  const futuresSettingsRef = useRef<PaperPortfolioSettings>(futuresSettings);
  const marketModeRef = useRef<MarketMode>(marketMode);

  // STRICTLY ISOLATED dual-market live price & quote maps
  const spotPricesRef = useRef<Record<string, number>>({});
  const spotQuotesRef = useRef<Record<string, { bid: number; ask: number }>>({});
  const futuresPricesRef = useRef<Record<string, number>>({});
  const futuresQuotesRef = useRef<Record<string, { bid: number; ask: number }>>({});
  const lastSaveAtRef = useRef<number>(0);

  spotTradesRef.current = spotTrades;
  futuresTradesRef.current = futuresTrades;
  spotSettingsRef.current = spotSettings;
  futuresSettingsRef.current = futuresSettings;
  marketModeRef.current = marketMode;

  const pushToast = useCallback((fb: OrderExecutionFeedback) => {
    setFeedbackToasts((prev) => [fb, ...prev].slice(0, 4));
  }, []);

  const dismissFeedbackToast = useCallback((id: string) => {
    setFeedbackToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Auto-dismiss toasts after 5.5s
  useEffect(() => {
    if (feedbackToasts.length === 0) return;
    const t = setTimeout(() => {
      const cutoff = Date.now() - 5500;
      setFeedbackToasts((prev) => prev.filter((item) => item.timestamp > cutoff));
    }, 5600);
    return () => clearTimeout(t);
  }, [feedbackToasts]);

  // 1. Sync active scanner pairs & orderBook STRICTLY into the matching market's price map
  useEffect(() => {
    const pMap = marketMode === 'spot' ? spotPricesRef.current : futuresPricesRef.current;
    const qMap = marketMode === 'spot' ? spotQuotesRef.current : futuresQuotesRef.current;

    for (const p of pairs) {
      if (p.price > 0) pMap[p.symbol] = p.price;
      if (p.bestBid > 0 && p.bestAsk > 0) {
        qMap[p.symbol] = { bid: p.bestBid, ask: p.bestAsk };
      }
    }
    if (orderBook && orderBook.symbol === selectedSymbol && orderBook.midPrice > 0) {
      pMap[selectedSymbol] = orderBook.midPrice;
      if (orderBook.bestBid > 0 && orderBook.bestAsk > 0) {
        qMap[selectedSymbol] = { bid: orderBook.bestBid, ask: orderBook.bestAsk };
      }
    }
  }, [marketMode, pairs, orderBook, selectedSymbol]);

  // 2. Lightweight background !ticker@arr WebSocket for the OPPOSITE market
  // Guarantees Spot trades ALWAYS track live Spot prices and Futures trades ALWAYS track live Futures prices!
  useEffect(() => {
    const bgMode: MarketMode = marketMode === 'spot' ? 'futures' : 'spot';
    const wsUrls = bgMode === 'spot' ? SPOT_TICKER_WS_URLS : FUTURES_TICKER_WS_URLS;
    const restUrls = bgMode === 'spot' ? SPOT_TICKER_REST_URLS : FUTURES_TICKER_REST_URLS;
    const targetPrices = bgMode === 'spot' ? spotPricesRef.current : futuresPricesRef.current;
    const targetQuotes = bgMode === 'spot' ? spotQuotesRef.current : futuresQuotesRef.current;

    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let epIdx = 0;

    // Quick REST bootstrap so the inactive market has accurate prices immediately
    const bootstrapRest = async () => {
      for (const url of restUrls) {
        try {
          const res = await fetch(url);
          if (!res.ok || disposed) continue;
          const rows = (await res.json()) as Array<{
            symbol?: string;
            lastPrice?: string;
            bidPrice?: string;
            askPrice?: string;
          }>;
          if (!Array.isArray(rows)) continue;
          for (const r of rows) {
            if (!r.symbol?.endsWith('USDT')) continue;
            const px = Number(r.lastPrice);
            if (Number.isFinite(px) && px > 0) {
              targetPrices[r.symbol] = px;
              const bid = Number(r.bidPrice) || px * 0.9998;
              const ask = Number(r.askPrice) || px * 1.0002;
              targetQuotes[r.symbol] = { bid, ask };
            }
          }
          return;
        } catch {
          // try fallback mirror
        }
      }
    };

    void bootstrapRest();

    const connectBg = () => {
      if (disposed || wsUrls.length === 0) return;
      const url = wsUrls[epIdx % wsUrls.length];
      try {
        ws = new WebSocket(url);
        ws.onmessage = (event) => {
          if (disposed) return;
          try {
            const parsed = JSON.parse(event.data as string) as BackgroundTickerRaw[];
            if (!Array.isArray(parsed)) return;
            for (const item of parsed) {
              if (!item.s || !item.s.endsWith('USDT')) continue;
              const px = Number(item.c);
              if (!Number.isFinite(px) || px <= 0) continue;
              targetPrices[item.s] = px;
              const b = Number(item.b);
              const a = Number(item.a);
              if (Number.isFinite(b) && b > 0 && Number.isFinite(a) && a > 0) {
                targetQuotes[item.s] = { bid: b, ask: a };
              }
            }
          } catch {
            // ignore malformed frame
          }
        };
        ws.onerror = () => {
          try {
            ws?.close();
          } catch {
            // ignore
          }
        };
        ws.onclose = () => {
          if (disposed) return;
          epIdx = (epIdx + 1) % wsUrls.length;
          reconnectTimer = setTimeout(connectBg, 4000);
        };
      } catch {
        // ignore if WS unavailable
      }
    };

    connectBg();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) {
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [marketMode]);

  // Persist dual wallets (throttled + flush on unload)
  const persistNow = useCallback(
    (overrides?: {
      spotSettings?: PaperPortfolioSettings;
      futuresSettings?: PaperPortfolioSettings;
      spotTrades?: PaperTrade[];
      futuresTrades?: PaperTrade[];
    }) => {
      lastSaveAtRef.current = Date.now();
      saveDualPaperState({
        spotSettings: overrides?.spotSettings ?? spotSettingsRef.current,
        futuresSettings: overrides?.futuresSettings ?? futuresSettingsRef.current,
        spotTrades: overrides?.spotTrades ?? spotTradesRef.current,
        futuresTrades: overrides?.futuresTrades ?? futuresTradesRef.current,
      });
    },
    []
  );

  useEffect(() => {
    const now = Date.now();
    if (now - lastSaveAtRef.current >= 1200) {
      persistNow({ spotSettings, futuresSettings, spotTrades, futuresTrades });
      return;
    }
    const timer = setTimeout(() => {
      persistNow();
    }, 1200);
    return () => clearTimeout(timer);
  }, [spotSettings, futuresSettings, spotTrades, futuresTrades, persistNow]);

  useEffect(() => {
    const serialized = savePlanState(activePlanId, customPlan, customPlans);
    if (!didMountSyncRef.current) {
      didMountSyncRef.current = true;
      lastSyncedPlanJsonRef.current = serialized;
      return;
    }
    if (serialized === lastSyncedPlanJsonRef.current || serialized === cloudMoneyPlanJson) {
      return;
    }
    lastSyncedPlanJsonRef.current = serialized;
    onSyncMoneyPlanJson?.(serialized);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlanId, customPlan, customPlans]);

  useEffect(() => {
    const flush = () => persistNow();
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [persistNow]);

  // Independent stats, Spot holdings, and drawdown health per market
  const spotStats = useMemo(
    () => computePortfolioStats(spotTrades, spotSettings, spotPricesRef.current),
    [spotTrades, spotSettings]
  );

  const futuresStats = useMemo(
    () => computePortfolioStats(futuresTrades, futuresSettings, futuresPricesRef.current),
    [futuresTrades, futuresSettings]
  );

  const spotHoldings = useMemo(
    () => computeSpotHoldings(spotTrades, spotPricesRef.current),
    [spotTrades]
  );

  const spotDrawdownHealth = useMemo(
    () => evaluateDrawdownHealth({ trades: spotTrades, stats: spotStats, plan: activePlan }),
    [spotTrades, spotStats, activePlan]
  );

  const futuresDrawdownHealth = useMemo(
    () => evaluateDrawdownHealth({ trades: futuresTrades, stats: futuresStats, plan: activePlan }),
    [futuresTrades, futuresStats, activePlan]
  );

  // Sync Streak Automation / Anti-Martingale dynamic risk % (independently per wallet)
  useEffect(() => {
    const hasStreakAutomation =
      activePlan.antiMartingaleEnabled ||
      activePlan.streakRules?.reduceAfterLossesEnabled ||
      activePlan.streakRules?.boostAfterWinsEnabled;
    if (!hasStreakAutomation) return;
    const spotEff = computeEffectiveRiskPct(
      activePlan,
      spotStats.currentWinStreak,
      spotStats.currentLossStreak
    ).effectiveRiskPct;
    if (Math.abs(spotSettings.riskPerTradePct - spotEff) > 0.01) {
      setSpotSettings((prev) => ({ ...prev, riskPerTradePct: spotEff }));
    }
    const futEff = computeEffectiveRiskPct(
      activePlan,
      futuresStats.currentWinStreak,
      futuresStats.currentLossStreak
    ).effectiveRiskPct;
    if (Math.abs(futuresSettings.riskPerTradePct - futEff) > 0.01) {
      setFuturesSettings((prev) => ({ ...prev, riskPerTradePct: futEff }));
    }
  }, [
    activePlan,
    spotStats.currentWinStreak,
    spotStats.currentLossStreak,
    futuresStats.currentWinStreak,
    futuresStats.currentLossStreak,
    spotSettings.riskPerTradePct,
    futuresSettings.riskPerTradePct,
  ]);

  // Independent Circuit Breakers + Daily Profit Target Auto-Pause per wallet
  useEffect(() => {
    if (spotSettings.circuitBreakerTripped) return;
    const lossBreach =
      spotSettings.circuitBreakerEnabled &&
      (spotDrawdownHealth.dailyLimitBreached || spotDrawdownHealth.overallLimitBreached);
    const profitPause = Boolean(spotDrawdownHealth.dailyProfitTargetReached);
    if (lossBreach || profitPause) {
      const reason = profitPause
        ? `Spot Daily Profit Target (+${(spotDrawdownHealth.dailyProfitPct ?? 0).toFixed(2)}%) reached — Auto-Paused to lock gains.`
        : spotDrawdownHealth.overallLimitBreached
          ? `Spot Overall Drawdown (${spotDrawdownHealth.overallDrawdownPct.toFixed(2)}%) hit ${activePlan.name} limit.`
          : `Spot Daily Loss (${spotDrawdownHealth.dailyDrawdownPct.toFixed(2)}%) hit ${activePlan.name} circuit breaker.`;
      setSpotSettings((prev) => ({
        ...prev,
        autoTradeEnabled: false,
        circuitBreakerTripped: true,
        circuitBreakerReason: reason,
      }));
      pushToast({
        id: `cb-spot-${Date.now()}`,
        ok: profitPause,
        kind: profitPause ? 'success' : 'warning',
        title: profitPause ? 'Spot Daily Profit Target Locked!' : 'Spot Circuit Breaker Activated',
        message: reason,
        timestamp: Date.now(),
      });
    }
  }, [
    spotSettings.circuitBreakerEnabled,
    spotSettings.circuitBreakerTripped,
    spotDrawdownHealth.dailyLimitBreached,
    spotDrawdownHealth.overallLimitBreached,
    spotDrawdownHealth.dailyProfitTargetReached,
    spotDrawdownHealth.dailyProfitPct,
    spotDrawdownHealth.dailyDrawdownPct,
    spotDrawdownHealth.overallDrawdownPct,
    activePlan.name,
    pushToast,
  ]);

  useEffect(() => {
    if (futuresSettings.circuitBreakerTripped) return;
    const lossBreach =
      futuresSettings.circuitBreakerEnabled &&
      (futuresDrawdownHealth.dailyLimitBreached || futuresDrawdownHealth.overallLimitBreached);
    const profitPause = Boolean(futuresDrawdownHealth.dailyProfitTargetReached);
    if (lossBreach || profitPause) {
      const reason = profitPause
        ? `Futures Daily Profit Target (+${(futuresDrawdownHealth.dailyProfitPct ?? 0).toFixed(2)}%) reached — Auto-Paused to lock gains.`
        : futuresDrawdownHealth.overallLimitBreached
          ? `Futures Overall Drawdown (${futuresDrawdownHealth.overallDrawdownPct.toFixed(2)}%) hit ${activePlan.name} limit.`
          : `Futures Daily Loss (${futuresDrawdownHealth.dailyDrawdownPct.toFixed(2)}%) hit ${activePlan.name} circuit breaker.`;
      setFuturesSettings((prev) => ({
        ...prev,
        autoTradeEnabled: false,
        circuitBreakerTripped: true,
        circuitBreakerReason: reason,
      }));
      pushToast({
        id: `cb-fut-${Date.now()}`,
        ok: profitPause,
        kind: profitPause ? 'success' : 'warning',
        title: profitPause
          ? 'Futures Daily Profit Target Locked!'
          : 'Futures Circuit Breaker Activated',
        message: reason,
        timestamp: Date.now(),
      });
    }
  }, [
    futuresSettings.circuitBreakerEnabled,
    futuresSettings.circuitBreakerTripped,
    futuresDrawdownHealth.dailyLimitBreached,
    futuresDrawdownHealth.overallLimitBreached,
    futuresDrawdownHealth.dailyProfitTargetReached,
    futuresDrawdownHealth.dailyProfitPct,
    futuresDrawdownHealth.dailyDrawdownPct,
    futuresDrawdownHealth.overallDrawdownPct,
    activePlan.name,
    pushToast,
  ]);

  // 3. Auto-enroll valid new generated signals strictly into their matching market wallet
  useEffect(() => {
    if (signals.length === 0) return;

    const spotSigs = signals.filter(
      (s) =>
        s.marketMode === 'spot' &&
        !s.isBearishWarning &&
        !s.isWaitCard &&
        s.aPlusStatus !== 'BLOCKED' &&
        s.direction === 'LONG'
    );
    const futSigs = signals.filter(
      (s) =>
        s.marketMode === 'futures' &&
        !s.isBearishWarning &&
        !s.isWaitCard &&
        s.aPlusStatus !== 'BLOCKED'
    );

    const runAutoEnroll = async (
      sigs: FullTradeSignal[],
      settingsRef: React.MutableRefObject<PaperPortfolioSettings>,
      pricesRef: React.MutableRefObject<Record<string, number>>,
      setTradesFn: React.Dispatch<React.SetStateAction<PaperTrade[]>>,
      persistKey: 'spotTrades' | 'futuresTrades'
    ) => {
      if (
        sigs.length === 0 ||
        !settingsRef.current.autoTradeEnabled ||
        settingsRef.current.circuitBreakerTripped
      ) {
        return;
      }

      const useVeto = Boolean(aiAgentConfig?.enabled && aiAgentConfig?.preTradeVeto);
      const vetoMap = new Map<string, { decision: string; sizeMultiplier: 1 | 0.5 }>();
      if (useVeto) {
        await Promise.all(
          sigs.map(async (sig) => {
            const res = await evaluatePreTradeVeto({
              symbol: sig.symbol,
              marketMode: sig.marketMode,
              side: sig.direction,
              strategyName: sig.style,
              entry: sig.entryPrice,
              sl: sig.stopLoss,
              tp1: sig.tp1,
              rrRatio: sig.riskRewardRatio,
              adx14: sig.regime?.adx14,
              regime: sig.regime?.regime,
              btcBias: sig.btcAlignment?.btcBias,
              orderBookImbalance: sig.triggerSnapshot?.indicators.bidPressurePct,
              headlines: newsHeadlines,
              candleCloseTime: sig.triggerSnapshot?.candleCloseTime ?? Date.now(),
            });
            vetoMap.set(sig.id, { decision: res.decision, sizeMultiplier: res.sizeMultiplier });
          })
        );
      }

      setTradesFn((prev) => {
        const curStats = computePortfolioStats(prev, settingsRef.current, pricesRef.current);
        const additions: PaperTrade[] = [];
        let working = prev;
        for (const sig of sigs) {
          if (!canEnrollSignal(working, sig, settingsRef.current)) continue;
          const veto = vetoMap.get(sig.id);
          if (veto?.decision === 'VETO') continue;
          const effectiveSettings =
            veto?.sizeMultiplier === 0.5
              ? {
                  ...settingsRef.current,
                  riskPerTradePct: settingsRef.current.riskPerTradePct * 0.5,
                  fixedMarginUsd: settingsRef.current.fixedMarginUsd * 0.5,
                  fixedRiskUsd: (settingsRef.current.fixedRiskUsd ?? 25) * 0.5,
                }
              : settingsRef.current;
          const created = createPaperTradeFromSignal(sig, effectiveSettings, curStats.equityUsd);
          additions.push(created);
          working = [created, ...working];
        }
        if (additions.length === 0) return prev;
        const next = [...additions, ...prev].slice(0, MAX_STORED_TRADES_PER_WALLET);
        persistNow({ [persistKey]: next });
        return next;
      });
    };

    void runAutoEnroll(spotSigs, spotSettingsRef, spotPricesRef, setSpotTrades, 'spotTrades');
    void runAutoEnroll(
      futSigs,
      futuresSettingsRef,
      futuresPricesRef,
      setFuturesTrades,
      'futuresTrades'
    );
  }, [
    signals,
    spotSettings.autoTradeEnabled,
    spotSettings.circuitBreakerTripped,
    futuresSettings.autoTradeEnabled,
    futuresSettings.circuitBreakerTripped,
    aiAgentConfig?.enabled,
    aiAgentConfig?.preTradeVeto,
    newsHeadlines,
    persistNow,
  ]);

  // 4. Throttled 400ms DUAL-MARKET portfolio tick evaluator (zero cross-contamination!)
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();

      // Evaluate Spot trades strictly against Spot prices & live Best Bid/Ask spread
      const curSpot = spotTradesRef.current;
      if (curSpot.length > 0 && curSpot.some((t) => !isTerminalTradeStatus(t.status))) {
        const { updatedTrades, changed } = evaluatePortfolioTick(
          curSpot,
          spotPricesRef.current,
          now,
          spotSettingsRef.current,
          'spot',
          spotQuotesRef.current
        );
        if (changed) setSpotTrades(updatedTrades);
      }

      // Evaluate Futures trades strictly against Futures prices & live Best Bid/Ask spread
      const curFut = futuresTradesRef.current;
      if (curFut.length > 0 && curFut.some((t) => !isTerminalTradeStatus(t.status))) {
        const { updatedTrades, changed } = evaluatePortfolioTick(
          curFut,
          futuresPricesRef.current,
          now,
          futuresSettingsRef.current,
          'futures',
          futuresQuotesRef.current
        );
        if (changed) setFuturesTrades(updatedTrades);
      }
    }, 400);

    return () => clearInterval(timer);
  }, []);

  // 5. Offline / Tab-closed reconciliation via market-isolated Binance 1m Klines
  const runOfflineReconciliation = useCallback(async () => {
    const openSpot = spotTradesRef.current.filter(
      (t) => !isTerminalTradeStatus(t.status) && Date.now() - t.lastCheckedAt > 75_000
    );
    const openFut = futuresTradesRef.current.filter(
      (t) => !isTerminalTradeStatus(t.status) && Date.now() - t.lastCheckedAt > 75_000
    );
    const allOpen = [...openSpot, ...openFut];
    if (allOpen.length === 0) return;

    setReconciling(true);
    try {
      const uniqueTargets = new Map<
        string,
        { symbol: string; marketMode: MarketMode; since: number; anchor: number }
      >();
      for (const t of allOpen) {
        const key = `${t.marketMode}:${t.symbol}`;
        const existing = uniqueTargets.get(key);
        if (!existing || t.lastCheckedAt < existing.since) {
          uniqueTargets.set(key, {
            symbol: t.symbol,
            marketMode: t.marketMode,
            since: t.lastCheckedAt,
            anchor: t.currentPrice,
          });
        }
      }

      const candleMap = new Map<string, Awaited<ReturnType<typeof fetchBinanceKlines>>['candles']>();
      await Promise.all(
        Array.from(uniqueTargets.entries()).map(async ([key, info]) => {
          try {
            const res = await fetchBinanceKlines(
              info.symbol,
              '1m',
              info.marketMode,
              240,
              info.anchor,
              undefined,
              info.since
            );
            if (!res.isFallback && res.candles.length > 0) {
              candleMap.set(key, res.candles);
            }
          } catch {
            // Skip unreachable symbol
          }
        })
      );

      if (candleMap.size > 0) {
        if (openSpot.length > 0) {
          setSpotTrades((prev) =>
            prev.map((t) => {
              if (isTerminalTradeStatus(t.status)) return t;
              const candles = candleMap.get(`spot:${t.symbol}`);
              return candles ? reconcileTradeWithCandles(t, candles, spotSettingsRef.current) : t;
            })
          );
        }
        if (openFut.length > 0) {
          setFuturesTrades((prev) =>
            prev.map((t) => {
              if (isTerminalTradeStatus(t.status)) return t;
              const candles = candleMap.get(`futures:${t.symbol}`);
              return candles
                ? reconcileTradeWithCandles(t, candles, futuresSettingsRef.current)
                : t;
            })
          );
        }
      }
    } finally {
      setReconciling(false);
    }
  }, []);

  useEffect(() => {
    void runOfflineReconciliation();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void runOfflineReconciliation();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [runOfflineReconciliation]);

  const getLiveMarketQuote = useCallback((symbol: string, mode: MarketMode) => {
    const pMap = mode === 'spot' ? spotPricesRef.current : futuresPricesRef.current;
    const qMap = mode === 'spot' ? spotQuotesRef.current : futuresQuotesRef.current;
    const price = pMap[symbol] ?? 0;
    const q = qMap[symbol];
    return {
      price,
      bid: q?.bid ?? (price > 0 ? price * 0.9998 : 0),
      ask: q?.ask ?? (price > 0 ? price * 1.0002 : 0),
    };
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<PaperPortfolioSettings>, targetMode?: MarketMode) => {
      const mode = targetMode ?? marketModeRef.current;
      if (mode === 'spot') {
        setSpotSettings((prev) => {
          const next = sanitizeSpotSettings({ ...prev, ...patch });
          persistNow({ spotSettings: next });
          return next;
        });
      } else {
        setFuturesSettings((prev) => {
          const next = sanitizeFuturesSettings({ ...prev, ...patch });
          persistNow({ futuresSettings: next });
          return next;
        });
      }
    },
    [persistNow]
  );

  const applyTargetPlanToWallets = useCallback(
    (targetPlan: MoneyManagementPlan, showToast = false) => {
      setSpotSettings((prev) => {
        const applied = applyMoneyPlanToSettings(
          prev,
          targetPlan,
          spotStats.currentWinStreak,
          spotStats.currentLossStreak
        );
        const next = sanitizeSpotSettings(applied);
        persistNow({ spotSettings: next });
        return next;
      });

      setFuturesSettings((prev) => {
        const applied = applyMoneyPlanToSettings(
          prev,
          targetPlan,
          futuresStats.currentWinStreak,
          futuresStats.currentLossStreak
        );
        const next = sanitizeFuturesSettings(applied);
        persistNow({ futuresSettings: next });
        return next;
      });

      if (showToast) {
        pushToast({
          id: `plan-${Date.now()}`,
          ok: true,
          kind: 'success',
          title: `${targetPlan.code} Activated`,
          message: `${targetPlan.name} (${
            targetPlan.riskSizingMode === 'FIXED_USD'
              ? `$${targetPlan.fixedRiskUsd ?? 100} fixed risk`
              : `${targetPlan.riskPerTradePct}% risk`
          }, ${targetPlan.tpTargets?.length ?? 3} TP steps) synced to Spot & Futures Wallets.`,
          timestamp: Date.now(),
        });
      }
    },
    [
      spotStats.currentWinStreak,
      spotStats.currentLossStreak,
      futuresStats.currentWinStreak,
      futuresStats.currentLossStreak,
      persistNow,
      pushToast,
    ]
  );

  const selectMoneyPlan = useCallback(
    (planId: MoneyPlanId) => {
      setActivePlanId(planId);
      const targetPlan =
        allPlans.find((p) => p.id === planId) ?? MONEY_MANAGEMENT_PLANS.PLAN_B;
      applyTargetPlanToWallets(targetPlan, true);
    },
    [allPlans, applyTargetPlanToWallets]
  );

  const updateCustomPlan = useCallback(
    (patch: Partial<MoneyManagementPlan>) => {
      setCustomPlan((prev) => {
        const nextPlan = createCustomMoneyPlan({ ...prev, ...patch, id: 'PLAN_E', code: 'Plan E' });
        if (activePlanId === 'PLAN_E') {
          applyTargetPlanToWallets(nextPlan, false);
        }
        return nextPlan;
      });
    },
    [activePlanId, applyTargetPlanToWallets]
  );

  const saveUserMoneyPlan = useCallback(
    (plan: MoneyManagementPlan, activateNow = true): MoneyManagementPlan => {
      if (plan.id === 'PLAN_E') {
        const nextPlanE = createCustomMoneyPlan({ ...plan, id: 'PLAN_E', code: 'Plan E' });
        setCustomPlan(nextPlanE);
        if (activateNow || activePlanId === 'PLAN_E') {
          setActivePlanId('PLAN_E');
          applyTargetPlanToWallets(nextPlanE, activateNow);
        }
        return nextPlanE;
      }

      const normalized = createCustomMoneyPlan({
        ...plan,
        isCustom: true,
        code: plan.code && plan.code !== 'Plan E' ? plan.code : 'Custom',
      });
      setCustomPlans((prev) => {
        const exists = prev.some((p) => p.id === normalized.id);
        return exists
          ? prev.map((p) => (p.id === normalized.id ? normalized : p))
          : [normalized, ...prev];
      });
      if (activateNow || activePlanId === normalized.id) {
        setActivePlanId(normalized.id);
        applyTargetPlanToWallets(normalized, activateNow);
      }
      return normalized;
    },
    [activePlanId, applyTargetPlanToWallets]
  );

  const duplicateMoneyPlan = useCallback(
    (source: MoneyPlanId | MoneyManagementPlan): MoneyManagementPlan | null => {
      const sourcePlan =
        typeof source === 'string'
          ? allPlans.find((p) => p.id === source) ?? null
          : source;
      if (!sourcePlan) return null;

      const copy = createCustomMoneyPlan({
        ...sourcePlan,
        id: `plan-custom-${Date.now().toString(36)}`,
        code: 'Custom',
        badge: 'USER PLAN',
        name: `${sourcePlan.name} (Copy)`,
        isCustom: true,
      });
      setCustomPlans((prev) => [copy, ...prev]);
      setActivePlanId(copy.id);
      applyTargetPlanToWallets(copy, true);
      return copy;
    },
    [allPlans, applyTargetPlanToWallets]
  );

  const deleteUserMoneyPlan = useCallback(
    (planId: MoneyPlanId) => {
      setCustomPlans((prev) => prev.filter((p) => p.id !== planId));
      if (activePlanId === planId) {
        setActivePlanId('PLAN_B');
        applyTargetPlanToWallets(MONEY_MANAGEMENT_PLANS.PLAN_B, false);
      }
    },
    [activePlanId, applyTargetPlanToWallets]
  );

  const resetCircuitBreaker = useCallback(
    (targetMode?: MarketMode) => {
      const mode = targetMode ?? marketModeRef.current;
      updateSettings(
        {
          circuitBreakerTripped: false,
          circuitBreakerReason: null,
          autoTradeEnabled: true,
        },
        mode
      );
    },
    [updateSettings]
  );

  const toggleAutoTrade = useCallback(
    (targetMode?: MarketMode) => {
      const mode = targetMode ?? marketModeRef.current;
      const cur = mode === 'spot' ? spotSettingsRef.current : futuresSettingsRef.current;
      updateSettings(
        {
          autoTradeEnabled: !cur.autoTradeEnabled,
          circuitBreakerTripped: !cur.autoTradeEnabled ? false : cur.circuitBreakerTripped,
          circuitBreakerReason: !cur.autoTradeEnabled ? null : cur.circuitBreakerReason,
        },
        mode
      );
    },
    [updateSettings]
  );

  const submitManualOrder = useCallback(
    (request: ManualOrderRequest): OrderExecutionFeedback => {
      const isSpot = request.marketMode === 'spot';
      const pMap = isSpot ? spotPricesRef.current : futuresPricesRef.current;
      const qMap = isSpot ? spotQuotesRef.current : futuresQuotesRef.current;
      const targetTrades = isSpot ? spotTradesRef.current : futuresTradesRef.current;
      const targetSettings = isSpot ? spotSettingsRef.current : futuresSettingsRef.current;

      const livePx = pMap[request.symbol] ?? 0;
      const quote = qMap[request.symbol];
      const curStats = computePortfolioStats(targetTrades, targetSettings, pMap);

      const { feedback, updatedTrades } = submitManualPaperOrder({
        request,
        existingTrades: targetTrades,
        livePrice: livePx,
        bestBid: quote?.bid,
        bestAsk: quote?.ask,
        settings: targetSettings,
        availableBalanceUsd: curStats.availableBalanceUsd,
        now: Date.now(),
      });

      if (feedback.ok) {
        const sliced = updatedTrades.slice(0, MAX_STORED_TRADES_PER_WALLET);
        if (isSpot) {
          setSpotTrades(sliced);
          persistNow({ spotTrades: sliced });
        } else {
          setFuturesTrades(sliced);
          persistNow({ futuresTrades: sliced });
        }
      }
      pushToast(feedback);
      return feedback;
    },
    [persistNow, pushToast]
  );

  const manualCloseTrade = useCallback(
    (tradeId: string) => {
      const now = Date.now();
      if (spotTradesRef.current.some((t) => t.id === tradeId)) {
        setSpotTrades((prev) => {
          const next = prev.map((t) => {
            if (t.id !== tradeId || !isActiveTradeStatus(t.status)) return t;
            const px = spotPricesRef.current[t.symbol] ?? t.currentPrice;
            return manualClosePaperTrade(t, px, now, spotSettingsRef.current, 'SPOT SELL CLOSE');
          });
          persistNow({ spotTrades: next });
          return next;
        });
        return;
      }

      setFuturesTrades((prev) => {
        const next = prev.map((t) => {
          if (t.id !== tradeId || !isActiveTradeStatus(t.status)) return t;
          const px = futuresPricesRef.current[t.symbol] ?? t.currentPrice;
          return manualClosePaperTrade(t, px, now, futuresSettingsRef.current);
        });
        persistNow({ futuresTrades: next });
        return next;
      });
    },
    [persistNow]
  );

  const cancelPendingOrder = useCallback(
    (tradeId: string) => {
      const now = Date.now();
      if (spotTradesRef.current.some((t) => t.id === tradeId)) {
        setSpotTrades((prev) => {
          const next = prev.map((t) =>
            t.id === tradeId && isWaitingOrderStatus(t.status)
              ? cancelPendingPaperTrade(t, now)
              : t
          );
          persistNow({ spotTrades: next });
          return next;
        });
        return;
      }

      setFuturesTrades((prev) => {
        const next = prev.map((t) =>
          t.id === tradeId && isWaitingOrderStatus(t.status)
            ? cancelPendingPaperTrade(t, now)
            : t
        );
        persistNow({ futuresTrades: next });
        return next;
      });
    },
    [persistNow]
  );

  const modifyTradeLevels = useCallback(
    (
      tradeId: string,
      patch: PaperTradeLevelPatch
    ): { ok: boolean; error?: string } => {
      const now = Date.now();
      const inSpot = spotTradesRef.current.some((t) => t.id === tradeId);
      const sourceList = inSpot ? spotTradesRef.current : futuresTradesRef.current;
      const target = sourceList.find((t) => t.id === tradeId);
      if (!target) {
        return { ok: false, error: 'Order not found.' };
      }

      const res = modifyPaperTradeLevels(target, patch, now);
      if (!res.ok) {
        pushToast({
          id: `fb-mod-err-${now}`,
          ok: false,
          kind: 'rejected',
          title: 'Order Modify Rejected',
          message: res.error || 'Invalid price level.',
          timestamp: now,
        });
        return { ok: false, error: res.error };
      }

      if (inSpot) {
        setSpotTrades((prev) => {
          const next = prev.map((t) => (t.id === tradeId ? res.trade : t));
          persistNow({ spotTrades: next });
          return next;
        });
      } else {
        setFuturesTrades((prev) => {
          const next = prev.map((t) => (t.id === tradeId ? res.trade : t));
          persistNow({ futuresTrades: next });
          return next;
        });
      }

      const changedParts: string[] = [];
      if (patch.entryPrice !== undefined) changedParts.push(`Entry $${patch.entryPrice.toPrecision(6)}`);
      if (patch.stopLoss !== undefined) changedParts.push(`SL $${patch.stopLoss.toPrecision(6)}`);
      if (patch.tp1 !== undefined) changedParts.push(`TP1 $${patch.tp1.toPrecision(6)}`);
      if (patch.tp2 !== undefined) changedParts.push(`TP2 $${patch.tp2.toPrecision(6)}`);
      if (patch.tp3 !== undefined) changedParts.push(`TP3 $${patch.tp3.toPrecision(6)}`);

      pushToast({
        id: `fb-mod-ok-${now}`,
        ok: true,
        kind: 'success',
        title: `${target.baseAsset}/USDT Updated`,
        message: changedParts.join(' · ') || 'Order levels updated on chart.',
        timestamp: now,
        trade: res.trade,
      });

      return { ok: true };
    },
    [persistNow, pushToast]
  );

  const reversePosition = useCallback(
    (tradeId: string): OrderExecutionFeedback => {
      const now = Date.now();
      const target = futuresTradesRef.current.find((t) => t.id === tradeId);
      if (!target) {
        const fb: OrderExecutionFeedback = {
          id: `fb-rev-err-${now}`,
          ok: false,
          kind: 'rejected',
          title: 'Reverse Unavailable',
          message: 'Only active USD-M Futures positions can be reversed.',
          timestamp: now,
        };
        pushToast(fb);
        return fb;
      }

      const pMap = futuresPricesRef.current;
      const qMap = futuresQuotesRef.current;
      const curStats = computePortfolioStats(
        futuresTradesRef.current,
        futuresSettingsRef.current,
        pMap
      );
      const livePx = pMap[target.symbol] ?? target.currentPrice;
      const quote = qMap[target.symbol];

      const { feedback, updatedTrades } = reversePaperPosition({
        tradeId,
        existingTrades: futuresTradesRef.current,
        livePrice: livePx,
        bestBid: quote?.bid,
        bestAsk: quote?.ask,
        settings: futuresSettingsRef.current,
        availableBalanceUsd: curStats.availableBalanceUsd,
        now,
      });

      if (feedback.ok) {
        const sliced = updatedTrades.slice(0, MAX_STORED_TRADES_PER_WALLET);
        setFuturesTrades(sliced);
        persistNow({ futuresTrades: sliced });
      }
      pushToast(feedback);
      return feedback;
    },
    [persistNow, pushToast]
  );

  const notifyChartAlert = useCallback(
    (title: string, message: string, kind: 'success' | 'warning' | 'rejected' = 'warning') => {
      pushToast({
        id: `fb-alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ok: kind !== 'rejected',
        kind,
        title,
        message,
        timestamp: Date.now(),
      });
    },
    [pushToast]
  );

  const resetPortfolio = useCallback(
    (targetMode?: MarketMode) => {
      const mode = targetMode ?? marketModeRef.current;
      if (mode === 'spot') {
        setSpotTrades([]);
        setSpotSettings((prev) => {
          const next = sanitizeSpotSettings({
            ...prev,
            circuitBreakerTripped: false,
            circuitBreakerReason: null,
          });
          persistNow({ spotTrades: [], spotSettings: next });
          return next;
        });
      } else {
        setFuturesTrades([]);
        setFuturesSettings((prev) => {
          const next = sanitizeFuturesSettings({
            ...prev,
            circuitBreakerTripped: false,
            circuitBreakerReason: null,
          });
          persistNow({ futuresTrades: [], futuresSettings: next });
          return next;
        });
      }
    },
    [persistNow]
  );

  const exportCsv = useCallback((targetMode?: MarketMode | 'combined') => {
    const mode = targetMode ?? marketModeRef.current;
    const rows =
      mode === 'spot'
        ? spotTradesRef.current
        : mode === 'futures'
          ? futuresTradesRef.current
          : [...futuresTradesRef.current, ...spotTradesRef.current].sort(
              (a, b) => b.createdAt - a.createdAt
            );
    const csv = exportTradesToCsv(rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `depthflow-${mode}-paper-journal-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const allTradesCombined = useMemo(
    () => [...spotTrades, ...futuresTrades],
    [spotTrades, futuresTrades]
  );

  const tradeBySignalId = useMemo(() => {
    const map = new Map<string, PaperTrade>();
    for (const t of allTradesCombined) {
      if (!map.has(t.signalId)) map.set(t.signalId, t);
    }
    return map;
  }, [allTradesCombined]);

  const tradeBySymbolStyle = useMemo(() => {
    const map = new Map<string, PaperTrade>();
    for (const t of allTradesCombined) {
      const key = `${t.marketMode}:${t.symbol}:${t.style}`;
      const existing = map.get(key);
      if (
        !existing ||
        (!isTerminalTradeStatus(t.status) && isTerminalTradeStatus(existing.status))
      ) {
        map.set(key, t);
      }
    }
    return map;
  }, [allTradesCombined]);

  const attachTradeAutopsy = useCallback(
    (tradeId: string, aiAutopsy: NonNullable<PaperTrade['aiAutopsy']>) => {
      setSpotTrades((prev) => {
        if (!prev.some((t) => t.id === tradeId)) return prev;
        const next = prev.map((t) => (t.id === tradeId ? { ...t, aiAutopsy } : t));
        persistNow({ spotTrades: next });
        return next;
      });
      setFuturesTrades((prev) => {
        if (!prev.some((t) => t.id === tradeId)) return prev;
        const next = prev.map((t) => (t.id === tradeId ? { ...t, aiAutopsy } : t));
        persistNow({ futuresTrades: next });
        return next;
      });
    },
    [persistNow]
  );

  return {
    spotTrades,
    futuresTrades,
    spotSettings,
    futuresSettings,
    spotStats,
    futuresStats,
    spotHoldings,
    spotDrawdownHealth,
    futuresDrawdownHealth,
    trades: marketMode === 'spot' ? spotTrades : futuresTrades,
    settings: marketMode === 'spot' ? spotSettings : futuresSettings,
    stats: marketMode === 'spot' ? spotStats : futuresStats,
    drawdownHealth: marketMode === 'spot' ? spotDrawdownHealth : futuresDrawdownHealth,
    getLiveMarketQuote,
    activePlan,
    activePlanId,
    customPlan,
    customPlans,
    allPlans,
    feedbackToasts,
    tradeBySignalId,
    tradeBySymbolStyle,
    reconciling,
    updateSettings,
    selectMoneyPlan,
    updateCustomPlan,
    saveUserMoneyPlan,
    duplicateMoneyPlan,
    deleteUserMoneyPlan,
    resetCircuitBreaker,
    toggleAutoTrade,
    submitManualOrder,
    dismissFeedbackToast,
    manualCloseTrade,
    cancelPendingOrder,
    modifyTradeLevels,
    reversePosition,
    notifyChartAlert,
    resetPortfolio,
    exportCsv,
    attachTradeAutopsy,
  };
}
