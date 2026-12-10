import type {
  CandleBar,
  EquityPoint,
  FullTradeSignal,
  ManualOrderRequest,
  MarketMode,
  MoneyPlanTpTarget,
  OrderExecutionFeedback,
  PaperPortfolioSettings,
  PaperPortfolioStats,
  PaperTrade,
  PaperTradeStatus,
  ResolvedTradeTpStep,
  ScaledDistribution,
  ScaledOrderRung,
  SpotHolding,
  StylePerformanceStat,
  TradeDirection,
  TradeStyle,
} from '../types/market';
import {
  calculateLiquidationPrice,
  getBinanceMaintenanceMarginRate,
} from './moneyManagement';
import { stripUsdt } from './format';
import {
  extractEntryContextFromSignal,
  updateTradeExcursion,
} from '../services/tradePostMortemEngine';

export const DEFAULT_PAPER_SETTINGS: PaperPortfolioSettings = {
  startingBalance: 10_000,
  sizingMode: 'risk_pct',
  fixedMarginUsd: 500,
  riskPerTradePct: 1.5,
  leverage: 5,
  marginMode: 'ISOLATED',
  positionMode: 'ONE_WAY',
  feeRatePct: 0.04,
  makerFeeRatePct: 0.02,
  takerFeeRatePct: 0.05,
  spotFeeRatePct: 0.10,
  slippageRatePct: 0.02,
  autoBreakevenOnTp1: true,
  autoTradeEnabled: true,
  tpSplits: [40, 35, 25],
  maxConcurrentTrades: 4,
  dailyLossLimitPct: 5.0,
  overallDrawdownLimitPct: 12.0,
  circuitBreakerEnabled: true,
  circuitBreakerTripped: false,
  circuitBreakerReason: null,
};

export const DEFAULT_SPOT_SETTINGS: PaperPortfolioSettings = {
  ...DEFAULT_PAPER_SETTINGS,
  leverage: 1,
  marginMode: 'ISOLATED',
  positionMode: 'ONE_WAY',
  feeRatePct: 0.10,
  makerFeeRatePct: 0.10,
  takerFeeRatePct: 0.10,
  spotFeeRatePct: 0.10,
};

export const DEFAULT_FUTURES_SETTINGS: PaperPortfolioSettings = {
  ...DEFAULT_PAPER_SETTINGS,
};

export const TERMINAL_STATUSES: ReadonlySet<PaperTradeStatus> = new Set([
  'CLOSED_WIN',
  'CLOSED_BE',
  'CLOSED_LOSS',
  'CLOSED_MANUAL',
  'LIQUIDATED',
  'EXPIRED',
  'CANCELED',
]);

export function isTerminalTradeStatus(status: PaperTradeStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

export function isActiveTradeStatus(status: PaperTradeStatus): boolean {
  return (
    status === 'ACTIVE' ||
    status === 'TP1_HIT' ||
    status === 'TP2_HIT' ||
    status === 'TP3_HIT' ||
    status === 'TP4_HIT'
  );
}

export function resolveTradeTpStepsFromConfig(params: {
  entryPrice: number;
  stopLoss: number;
  direction: TradeDirection;
  tpTargetsConfig?: MoneyPlanTpTarget[];
}): ResolvedTradeTpStep[] | undefined {
  const { entryPrice, stopLoss, direction, tpTargetsConfig } = params;
  if (!tpTargetsConfig || tpTargetsConfig.length === 0 || entryPrice <= 0) {
    return undefined;
  }
  const dirSign = direction === 'LONG' ? 1 : -1;
  const riskDist = Math.max(entryPrice * 0.001, Math.abs(entryPrice - stopLoss));

  return tpTargetsConfig.slice(0, 5).map((cfg, idx) => {
    const level = (idx + 1) as 1 | 2 | 3 | 4 | 5;
    const rawPrice =
      cfg.triggerMode === 'RR_MULTIPLE'
        ? entryPrice + dirSign * riskDist * Math.max(0.1, cfg.triggerValue)
        : entryPrice * (1 + dirSign * (Math.max(0.05, cfg.triggerValue) / 100));
    return {
      level,
      price: Math.max(1e-8, rawPrice),
      closePct: Math.max(1, Math.min(100, cfg.closePct)),
      slAction: cfg.slAction,
      slBufferPct: cfg.slBufferPct,
      trailingCallbackPct: cfg.trailingCallbackPct,
      hit: false,
    };
  });
}

export function isWaitingOrderStatus(status: PaperTradeStatus): boolean {
  return status === 'PENDING_LIMIT' || status === 'UNTRIGGERED';
}

/**
 * Safely migrates any previously saved localStorage PaperTrade objects so
 * historical paper trades remain 100% intact across upgrades.
 */
export function normalizePaperTrade(raw: Partial<PaperTrade>): PaperTrade {
  const entry = raw.entryPrice ?? 1;
  const leverage = raw.leverage ?? 1;
  const notional = raw.notionalUsd ?? (raw.marginUsd ?? 500) * leverage;
  const marginMode = raw.marginMode ?? 'ISOLATED';
  const direction = raw.direction ?? 'LONG';
  const marketMode = raw.marketMode ?? 'spot';
  const { liqPrice, mmr } = calculateLiquidationPrice({
    direction,
    entryPrice: raw.avgEntryPrice ?? entry,
    leverage,
    marginMode,
    notionalUsd: notional,
    marketMode,
  });

  return {
    id: raw.id ?? `pt-migrated-${Date.now()}`,
    signalId: raw.signalId ?? 'migrated',
    symbol: raw.symbol ?? 'BTCUSDT',
    baseAsset: raw.baseAsset ?? stripUsdt(raw.symbol ?? 'BTCUSDT'),
    marketMode,
    direction,
    style: raw.style ?? 'INTRADAY',
    timeframeLabel: raw.timeframeLabel ?? '15m',
    confidencePct: raw.confidencePct ?? 75,
    entryPrice: entry,
    avgEntryPrice: raw.avgEntryPrice ?? entry,
    initialStopLoss: raw.initialStopLoss ?? entry * (direction === 'LONG' ? 0.99 : 1.01),
    currentStopLoss: raw.currentStopLoss ?? raw.initialStopLoss ?? entry * (direction === 'LONG' ? 0.99 : 1.01),
    tp1: raw.tp1 ?? entry * (direction === 'LONG' ? 1.015 : 0.985),
    tp2: raw.tp2 ?? entry * (direction === 'LONG' ? 1.025 : 0.975),
    tp3: raw.tp3 ?? entry * (direction === 'LONG' ? 1.04 : 0.96),
    tp4: raw.tp4,
    tp5: raw.tp5,
    tpTargets: raw.tpTargets,
    riskPct: raw.riskPct ?? 1,
    riskRewardRatio: raw.riskRewardRatio ?? 2,
    reasoning: raw.reasoning ?? ['Migrated paper trade', 'Binance parity engine'],
    status: raw.status ?? 'PENDING_LIMIT',
    orderType: raw.orderType ?? 'LIMIT',
    marginMode,
    positionMode: raw.positionMode ?? 'ONE_WAY',
    timeInForce: raw.timeInForce ?? 'GTC',
    reduceOnly: raw.reduceOnly ?? false,
    isManual: raw.isManual ?? false,
    liquidationPrice: raw.liquidationPrice ?? liqPrice,
    maintenanceMarginRate: raw.maintenanceMarginRate ?? mmr,
    marginRatioPct: raw.marginRatioPct ?? 0,
    triggerPrice: raw.triggerPrice,
    triggerSource: raw.triggerSource,
    triggerDirection: raw.triggerDirection,
    triggeredAt: raw.triggeredAt ?? null,
    callbackRatePct: raw.callbackRatePct,
    activationPrice: raw.activationPrice,
    trailingActivated: raw.trailingActivated ?? false,
    trailingExtremePrice: raw.trailingExtremePrice,
    trailingStopTriggerPrice: raw.trailingStopTriggerPrice,
    scaledRungs: raw.scaledRungs,
    scaledDistribution: raw.scaledDistribution,
    tpSplits: raw.tpSplits ?? [40, 35, 25],
    marginUsd: raw.marginUsd ?? 500,
    leverage,
    notionalUsd: notional,
    initialQty: raw.initialQty ?? (entry > 0 ? notional / entry : 0),
    filledQty: raw.filledQty ?? (raw.filledAt ? raw.initialQty ?? 0 : 0),
    remainingQty: raw.remainingQty ?? raw.initialQty ?? 0,
    remainingPct: raw.remainingPct ?? 100,
    initialRiskUsd: raw.initialRiskUsd ?? 50,
    tp1Hit: raw.tp1Hit ?? false,
    tp2Hit: raw.tp2Hit ?? false,
    tp3Hit: raw.tp3Hit ?? false,
    tp4Hit: raw.tp4Hit ?? false,
    tp5Hit: raw.tp5Hit ?? false,
    autoBreakevenTriggered: raw.autoBreakevenTriggered ?? false,
    realizedPnlUsd: raw.realizedPnlUsd ?? 0,
    unrealizedPnlUsd: raw.unrealizedPnlUsd ?? 0,
    unrealizedPnlPct: raw.unrealizedPnlPct ?? 0,
    feesPaidUsd: raw.feesPaidUsd ?? 0,
    currentPrice: raw.currentPrice ?? entry,
    exitPrice: raw.exitPrice ?? null,
    exitReason: raw.exitReason ?? null,
    createdAt: raw.createdAt ?? Date.now(),
    expiresAt: raw.expiresAt ?? Date.now() + 3600_000,
    filledAt: raw.filledAt ?? null,
    closedAt: raw.closedAt ?? null,
    lastCheckedAt: raw.lastCheckedAt ?? Date.now(),
    triggerSnapshot: raw.triggerSnapshot,
  };
}

/**
 * Generates staggered Scaled Order rungs (2–10 rungs) with Flat, Ascending, or Descending weights.
 */
export function buildScaledOrderRungs(params: {
  lowerPrice: number;
  upperPrice: number;
  orderCount: number;
  distribution: ScaledDistribution;
  totalNotionalUsd: number;
  direction: TradeDirection;
}): ScaledOrderRung[] {
  const count = Math.max(2, Math.min(10, Math.round(params.orderCount)));
  const low = Math.min(params.lowerPrice, params.upperPrice);
  const high = Math.max(params.lowerPrice, params.upperPrice);
  const step = count > 1 ? (high - low) / (count - 1) : 0;

  // Build prices from closest-to-market outward for intuitive display
  const rawPrices: number[] = [];
  for (let i = 0; i < count; i++) {
    rawPrices.push(low + i * step);
  }
  const orderedPrices = params.direction === 'LONG' ? [...rawPrices].reverse() : rawPrices;

  const rawWeights: number[] = [];
  for (let i = 0; i < count; i++) {
    if (params.distribution === 'FLAT') {
      rawWeights.push(1);
    } else if (params.distribution === 'ASCENDING') {
      // Larger size deeper into the ladder (better prices get heavier allocation)
      rawWeights.push(i + 1);
    } else {
      // DESCENDING: heavier allocation at the first/closest rungs
      rawWeights.push(count - i);
    }
  }
  const weightSum = rawWeights.reduce((a, b) => a + b, 0);

  return orderedPrices.map((price, idx) => {
    const weightPct = (rawWeights[idx] / weightSum) * 100;
    const notionalUsd = params.totalNotionalUsd * (weightPct / 100);
    const qty = price > 0 ? notionalUsd / price : 0;
    return {
      index: idx + 1,
      price,
      weightPct,
      notionalUsd,
      qty,
      filled: false,
    };
  });
}

/**
 * Checks whether a signal can be auto-enrolled without duplicating an open trade
 * for the same (symbol + style) and respecting One-Way Mode & max concurrent limits.
 */
export function canEnrollSignal(
  trades: PaperTrade[],
  signal: FullTradeSignal,
  settings?: PaperPortfolioSettings
): boolean {
  // Never enroll non-tradable Spot Bearish Warnings, Spot SHORT entries, or blocked WAIT cards
  if (signal.isBearishWarning) return false;
  if (signal.isWaitCard || signal.aPlusStatus === 'BLOCKED') return false;
  if (signal.marketMode === 'spot' && signal.direction === 'SHORT') return false;

  if (settings?.circuitBreakerEnabled && settings.circuitBreakerTripped) {
    return false;
  }

  const sameMarketTrades = trades.filter((t) => t.marketMode === signal.marketMode);
  const openCount = sameMarketTrades.filter((t) => !isTerminalTradeStatus(t.status)).length;
  const maxOpen = settings?.maxConcurrentTrades ?? 24;
  if (openCount >= maxOpen) return false;

  const dup = sameMarketTrades.some(
    (t) =>
      t.signalId === signal.id ||
      (!isTerminalTradeStatus(t.status) &&
        t.symbol === signal.symbol &&
        t.style === signal.style)
  );
  if (dup) return false;

  // In One-Way mode (Futures), avoid opening conflicting direction on the same symbol
  if (signal.marketMode === 'futures' && settings?.positionMode === 'ONE_WAY') {
    const oppositeActive = sameMarketTrades.some(
      (t) =>
        !isTerminalTradeStatus(t.status) &&
        t.symbol === signal.symbol &&
        t.direction !== signal.direction
    );
    if (oppositeActive) return false;
  }

  return true;
}

function calcLegPnl(
  direction: TradeDirection,
  entryPrice: number,
  exitPrice: number,
  qty: number
): number {
  return direction === 'LONG'
    ? (exitPrice - entryPrice) * qty
    : (entryPrice - exitPrice) * qty;
}

function feeForNotional(notionalUsd: number, feeRatePct: number): number {
  return Math.max(0, notionalUsd * (Math.max(0, feeRatePct) / 100));
}

function getMakerFeePct(settings: PaperPortfolioSettings, marketMode: MarketMode = 'futures'): number {
  if (marketMode === 'spot') {
    return settings.spotFeeRatePct ?? 0.10;
  }
  return settings.makerFeeRatePct ?? settings.feeRatePct ?? 0.02;
}

function getTakerFeePct(settings: PaperPortfolioSettings, marketMode: MarketMode = 'futures'): number {
  if (marketMode === 'spot') {
    return settings.spotFeeRatePct ?? 0.10;
  }
  return settings.takerFeeRatePct ?? settings.feeRatePct ?? 0.05;
}

function updateFloatingPnl(
  trade: PaperTrade,
  livePrice: number,
  crossExtraBufferUsd = 0
): PaperTrade {
  if (!isActiveTradeStatus(trade.status) || trade.remainingQty <= 0) {
    return {
      ...trade,
      currentPrice: livePrice,
      unrealizedPnlUsd: 0,
      unrealizedPnlPct: 0,
      marginRatioPct: 0,
    };
  }

  const basisEntry = trade.avgEntryPrice > 0 ? trade.avgEntryPrice : trade.entryPrice;
  const unrealizedPnlUsd = calcLegPnl(trade.direction, basisEntry, livePrice, trade.remainingQty);
  const activeNotional = trade.remainingQty * basisEntry;
  const remainingMargin = Math.max(1e-6, activeNotional / Math.max(1, trade.leverage));
  const unrealizedPnlPct = (unrealizedPnlUsd / remainingMargin) * 100;

  const { liqPrice, mmr } = calculateLiquidationPrice({
    direction: trade.direction,
    entryPrice: basisEntry,
    leverage: trade.leverage,
    marginMode: trade.marginMode,
    notionalUsd: activeNotional,
    crossExtraBufferUsd,
    marketMode: trade.marketMode,
  });

  const maintMarginUsd = activeNotional * mmr;
  const effectiveMarginBalance =
    remainingMargin +
    (trade.marginMode === 'CROSS' ? Math.max(0, crossExtraBufferUsd) : 0) +
    unrealizedPnlUsd;

  const marginRatioPct =
    trade.marketMode === 'spot' || trade.leverage <= 1
      ? 0
      : effectiveMarginBalance <= 0
        ? 100
        : Math.min(100, (maintMarginUsd / effectiveMarginBalance) * 100);

  return {
    ...trade,
    currentPrice: livePrice,
    unrealizedPnlUsd,
    unrealizedPnlPct,
    liquidationPrice: liqPrice,
    maintenanceMarginRate: mmr,
    marginRatioPct,
  };
}

/**
 * Creates a new auto-enrolled PaperTrade from a validated FullTradeSignal,
 * honoring recommended safe leverage capped by the user's active Money Management Plan.
 */
export function createPaperTradeFromSignal(
  signal: FullTradeSignal,
  settings: PaperPortfolioSettings,
  currentEquityUsd: number
): PaperTrade {
  const safeEquity = Math.max(100, currentEquityUsd);
  const requestedLev =
    signal.marketMode === 'spot'
      ? 1
      : Math.max(1, Math.min(125, Math.min(settings.leverage, signal.recommendedLeverage || settings.leverage)));

  const riskFrac = Math.max(
    0.0005,
    Math.abs(signal.entryPrice - signal.stopLoss) / signal.entryPrice
  );

  let marginUsd: number;
  let notionalUsd: number;

  if (settings.sizingMode === 'fixed_risk_usd' && settings.fixedRiskUsd && settings.fixedRiskUsd > 0) {
    const riskUsd = Math.min(safeEquity * 0.25, Math.max(5, settings.fixedRiskUsd));
    notionalUsd = Math.min(safeEquity * requestedLev * 0.25, riskUsd / riskFrac);
    marginUsd = notionalUsd / requestedLev;
  } else if (settings.sizingMode === 'risk_pct') {
    const riskUsd = safeEquity * (Math.max(0.25, Math.min(10, settings.riskPerTradePct)) / 100);
    notionalUsd = Math.min(safeEquity * requestedLev, riskUsd / riskFrac);
    marginUsd = notionalUsd / requestedLev;
  } else {
    marginUsd = Math.min(safeEquity * 0.12, Math.max(25, settings.fixedMarginUsd));
    notionalUsd = marginUsd * requestedLev;
  }

  const initialQty = notionalUsd / signal.entryPrice;
  const initialRiskUsd = initialQty * Math.abs(signal.entryPrice - signal.stopLoss);
  const marginMode = signal.marketMode === 'spot' ? 'ISOLATED' : settings.marginMode;

  const resolvedTpSteps = resolveTradeTpStepsFromConfig({
    entryPrice: signal.entryPrice,
    stopLoss: signal.stopLoss,
    direction: signal.direction,
    tpTargetsConfig: settings.tpTargetsConfig,
  });

  const tp1Val = resolvedTpSteps?.[0]?.price ?? signal.tp1;
  const tp2Val = resolvedTpSteps?.[1]?.price ?? (resolvedTpSteps ? tp1Val : signal.tp2);
  const tp3Val = resolvedTpSteps?.[2]?.price ?? (resolvedTpSteps ? tp2Val : signal.tp3);
  const tp4Val = resolvedTpSteps?.[3]?.price;
  const tp5Val = resolvedTpSteps?.[4]?.price;

  const { liqPrice, mmr } = calculateLiquidationPrice({
    direction: signal.direction,
    entryPrice: signal.entryPrice,
    leverage: requestedLev,
    marginMode,
    notionalUsd,
    marketMode: signal.marketMode,
  });

  return {
    id: `pt-${signal.id}-${signal.createdAt}`,
    signalId: signal.id,
    symbol: signal.symbol,
    baseAsset: signal.baseAsset,
    marketMode: signal.marketMode,
    direction: signal.direction,
    style: signal.style,
    timeframeLabel: signal.timeframeLabel,
    confidencePct: signal.confidencePct,
    entryPrice: signal.entryPrice,
    avgEntryPrice: signal.entryPrice,
    initialStopLoss: signal.stopLoss,
    currentStopLoss: signal.stopLoss,
    tp1: tp1Val,
    tp2: tp2Val,
    tp3: tp3Val,
    tp4: tp4Val,
    tp5: tp5Val,
    tpTargets: resolvedTpSteps,
    riskPct: signal.riskPct,
    riskRewardRatio: signal.riskRewardRatio,
    reasoning: signal.reasoning,
    status: 'PENDING_LIMIT',
    orderType: 'LIMIT',
    marginMode,
    positionMode: settings.positionMode,
    timeInForce: 'GTC',
    reduceOnly: false,
    isManual: false,
    liquidationPrice: liqPrice,
    maintenanceMarginRate: mmr,
    marginRatioPct: 0,
    callbackRatePct: signal.trailingStopSuggestion?.callbackRatePct,
    tpSplits: settings.tpSplits ?? [40, 35, 25],
    marginUsd,
    leverage: requestedLev,
    notionalUsd,
    initialQty,
    filledQty: 0,
    remainingQty: initialQty,
    remainingPct: 100,
    initialRiskUsd: Math.max(1, initialRiskUsd),
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    autoBreakevenTriggered: false,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    feesPaidUsd: 0,
    currentPrice: signal.referencePrice,
    exitPrice: null,
    exitReason: null,
    createdAt: signal.createdAt,
    expiresAt: signal.expiresAt,
    filledAt: null,
    closedAt: null,
    lastCheckedAt: signal.createdAt,
    triggerSnapshot: signal.triggerSnapshot,
    lane: 'normal',
    mfePrice: signal.entryPrice,
    maePrice: signal.entryPrice,
    mfePct: 0,
    mfeR: 0,
    maePct: 0,
    maeR: 0,
    entryContext: extractEntryContextFromSignal(signal),
  };
}

/**
 * Executes a Manual Binance-Style Paper Order (Market, Limit, Post-Only, Conditional,
 * Trailing Stop, or Scaled Laddered Multi-Limit) with full validation, Reduce-Only,
 * Time-in-Force (GTC/IOC/FOK), and One-Way vs Hedge Mode parity.
 */
export function submitManualPaperOrder(params: {
  request: ManualOrderRequest;
  existingTrades: PaperTrade[];
  livePrice: number;
  bestBid?: number;
  bestAsk?: number;
  settings: PaperPortfolioSettings;
  availableBalanceUsd: number;
  now?: number;
}): {
  feedback: OrderExecutionFeedback;
  updatedTrades: PaperTrade[];
} {
  const {
    request,
    existingTrades,
    livePrice,
    bestBid,
    bestAsk,
    settings,
    availableBalanceUsd,
    now = Date.now(),
  } = params;

  const reject = (title: string, message: string): {
    feedback: OrderExecutionFeedback;
    updatedTrades: PaperTrade[];
  } => ({
    feedback: {
      id: `fb-${now}-${Math.random().toString(36).slice(2, 7)}`,
      ok: false,
      kind: 'rejected',
      title,
      message,
      timestamp: now,
    },
    updatedTrades: existingTrades,
  });

  if (!Number.isFinite(livePrice) || livePrice <= 0) {
    return reject('Market Price Unavailable', 'Waiting for live Binance price tick before executing order.');
  }

  const isSpot = request.marketMode === 'spot';
  const baseAsset = stripUsdt(request.symbol);
  const effLeverage = isSpot ? 1 : Math.max(1, Math.min(125, Math.round(request.leverage)));
  const marginMode = isSpot ? 'ISOLATED' : request.marginMode;
  const marginUsd = Math.max(0, request.marginUsd);

  // STRICT SPOT EXECUTION RULES:
  // 1. NO SHORT SELLING — Spot SELL can ONLY close/trail coins actually held in the Spot Paper Wallet!
  // 2. Spot Stop-Market is not supported (use Spot Stop-Limit).
  if (isSpot && request.orderType === 'CONDITIONAL_MARKET') {
    return reject(
      'Spot Stop-Market Unsupported',
      'Binance Spot uses Stop-Limit orders. Switch to Stop-Limit to place a conditional Spot order.'
    );
  }

  if (isSpot && request.direction === 'SHORT') {
    const heldIndices: number[] = [];
    existingTrades.forEach((t, idx) => {
      if (
        t.marketMode === 'spot' &&
        isActiveTradeStatus(t.status) &&
        t.symbol === request.symbol &&
        t.direction === 'LONG' &&
        t.remainingQty > 0
      ) {
        heldIndices.push(idx);
      }
    });

    if (heldIndices.length === 0) {
      return reject(
        'Spot Short Selling Disabled',
        `You hold 0 ${baseAsset} in your Spot Paper Wallet. Buy ${baseAsset} first to sell or attach a Spot Trailing Stop.`
      );
    }

    const targetIdx = heldIndices[0];
    const target = existingTrades[targetIdx];

    // Spot Trailing Stop on held asset -> attach live trailing stop onto the held Spot position
    if (request.orderType === 'TRAILING_STOP') {
      const cb = request.callbackRatePct ?? 1.0;
      if (cb < 0.1 || cb > 10) {
        return reject('Invalid Callback Rate', 'Trailing Stop callback rate must be between 0.1% and 10%.');
      }
      const peak = Math.max(target.currentPrice, livePrice);
      const updatedHolding: PaperTrade = {
        ...target,
        callbackRatePct: cb,
        activationPrice: request.activationPrice,
        trailingActivated: !request.activationPrice || livePrice >= request.activationPrice,
        trailingExtremePrice: peak,
        trailingStopTriggerPrice: peak * (1 - cb / 100),
      };
      const nextTrades = existingTrades.map((t, i) => (i === targetIdx ? updatedHolding : t));
      return {
        feedback: {
          id: `fb-${now}`,
          ok: true,
          kind: 'success',
          title: 'Spot Trailing Stop Attached',
          message: `Trailing ${cb.toFixed(1)}% sell stop attached to held ${baseAsset} Spot position (Stop $${(
            peak *
            (1 - cb / 100)
          ).toPrecision(6)}).`,
          timestamp: now,
          trade: updatedHolding,
        },
        updatedTrades: nextTrades,
      };
    }

    // Spot Limit / Stop-Limit Sell on held asset: close immediately if marketable, otherwise update TP1/SL exit target
    if (
      request.orderType === 'LIMIT' ||
      request.orderType === 'POST_ONLY' ||
      request.orderType === 'CONDITIONAL_LIMIT'
    ) {
      const targetSellPx = request.limitPrice && request.limitPrice > 0 ? request.limitPrice : livePrice;
      const bidPxCheck = bestBid && bestBid > 0 ? bestBid : livePrice;
      if (request.orderType === 'POST_ONLY' && targetSellPx <= bidPxCheck) {
        return reject(
          'Post-Only Canceled',
          'Post-Only Spot Sell would execute immediately as Taker — Canceled'
        );
      }

      // If marketable Limit Sell (limit <= livePrice), sell immediately at market
      if (request.orderType === 'LIMIT' && targetSellPx <= livePrice) {
        const closed = manualClosePaperTrade(target, livePrice, now, settings, 'SPOT SELL');
        const nextTrades = existingTrades.map((t, i) => (i === targetIdx ? closed : t));
        return {
          feedback: {
            id: `fb-${now}`,
            ok: true,
            kind: 'success',
            title: 'Spot Holding Sold',
            message: `Sold held ${baseAsset} Spot position at $${livePrice.toPrecision(6)} (0.10% Spot fee).`,
            timestamp: now,
            trade: closed,
          },
          updatedTrades: nextTrades,
        };
      }

      // Otherwise set exit target on the held Spot position
      const isStopBelow = targetSellPx < livePrice;
      const updatedHolding: PaperTrade = isStopBelow
        ? {
            ...target,
            currentStopLoss: targetSellPx,
            initialStopLoss: targetSellPx,
          }
        : {
            ...target,
            tp1: targetSellPx,
            tp2: Math.max(target.tp2, targetSellPx * 1.015),
            tp3: Math.max(target.tp3, targetSellPx * 1.03),
          };
      const nextTrades = existingTrades.map((t, i) => (i === targetIdx ? updatedHolding : t));
      return {
        feedback: {
          id: `fb-${now}`,
          ok: true,
          kind: 'success',
          title: isStopBelow ? 'Spot Stop-Sell Armed' : 'Spot Take-Profit Updated',
          message: `${isStopBelow ? 'Stop-Loss sell' : 'Limit sell target'} set at $${targetSellPx.toPrecision(
            6
          )} on held ${baseAsset} Spot position.`,
          timestamp: now,
          trade: updatedHolding,
        },
        updatedTrades: nextTrades,
      };
    }

    // Default Spot Market Sell: close held Spot holding at live Spot price
    const closed = manualClosePaperTrade(target, livePrice, now, settings, 'SPOT MARKET SELL');
    const nextTrades = existingTrades.map((t, i) => (i === targetIdx ? closed : t));
    return {
      feedback: {
        id: `fb-${now}`,
        ok: true,
        kind: 'success',
        title: 'Spot Holding Sold',
        message: `Sold ${target.remainingQty.toFixed(target.remainingQty >= 1 ? 3 : 5)} ${baseAsset} at $${livePrice.toPrecision(
          6
        )} (0.10% Spot fee).`,
        timestamp: now,
        trade: closed,
      },
      updatedTrades: nextTrades,
    };
  }

  if (isSpot && request.direction === 'LONG' && request.orderType === 'TRAILING_STOP') {
    return reject(
      'Spot Trailing Stop = Sell Only',
      `Use Trailing Stop on the Sell side to protect an existing ${baseAsset} Spot holding.`
    );
  }

  if (marginUsd < 10) {
    return reject(
      isSpot ? 'Spot Order Amount Too Small' : 'Order Margin Too Small',
      'Minimum simulated order amount is $10 USDT.'
    );
  }

  // Handle Futures Reduce-Only execution against opposite active position
  if (!isSpot && request.reduceOnly) {
    const oppositeIdx = existingTrades.findIndex(
      (t) =>
        t.marketMode === 'futures' &&
        isActiveTradeStatus(t.status) &&
        t.symbol === request.symbol &&
        t.direction !== request.direction
    );
    if (oppositeIdx === -1) {
      return reject(
        'Reduce-Only Rejected',
        `No active opposite ${request.symbol} position found to reduce.`
      );
    }
    const target = existingTrades[oppositeIdx];
    const closed = manualClosePaperTrade(target, livePrice, now, settings, 'REDUCE-ONLY CLOSE');
    const nextTrades = existingTrades.map((t, i) => (i === oppositeIdx ? closed : t));
    return {
      feedback: {
        id: `fb-${now}`,
        ok: true,
        kind: 'success',
        title: 'Reduce-Only Executed',
        message: `Closed ${target.baseAsset}/USDT ${target.direction} at $${livePrice.toPrecision(6)}.`,
        timestamp: now,
        trade: closed,
      },
      updatedTrades: nextTrades,
    };
  }

  const askPx = bestAsk && bestAsk > 0 ? bestAsk : livePrice;
  const bidPx = bestBid && bestBid > 0 ? bestBid : livePrice;

  // STRICT POST-ONLY CHECK (Binance Maker-Only Rule — checked before balance lock)
  if (request.orderType === 'POST_ONLY') {
    const lim = request.limitPrice ?? livePrice;
    const wouldTake =
      request.direction === 'LONG' ? lim >= askPx : lim <= bidPx;
    if (wouldTake) {
      return reject(
        'Post-Only Canceled',
        'Post-Only order would execute immediately as Taker — Canceled'
      );
    }
  }

  // Check available margin / Spot USDT balance
  if (marginUsd > availableBalanceUsd + 0.01) {
    return reject(
      isSpot ? 'Insufficient Spot USDT Balance' : 'Insufficient Virtual Margin',
      `Required $${marginUsd.toFixed(2)} exceeds available ${
        isSpot ? 'Spot USDT' : 'Futures margin'
      } ($${availableBalanceUsd.toFixed(2)}).`
    );
  }

  // Enforce One-Way vs Hedge Mode in Futures ONLY
  if (!isSpot && settings.positionMode === 'ONE_WAY') {
    const conflicting = existingTrades.find(
      (t) =>
        t.marketMode === 'futures' &&
        isActiveTradeStatus(t.status) &&
        t.symbol === request.symbol &&
        t.direction !== request.direction
    );
    if (conflicting) {
      return reject(
        'One-Way Mode Conflict',
        `Active ${conflicting.direction} position exists on ${stripUsdt(
          request.symbol
        )}. Switch to Hedge Mode or enable Reduce-Only.`
      );
    }
  }

  const notionalUsd = marginUsd * effLeverage;

  // Determine entry price, SL, TP1-TP3
  const dirSign = request.direction === 'LONG' ? 1 : -1;
  let entryPrice = livePrice;

  if (request.orderType === 'MARKET') {
    // Realistic Best Ask (LONG) / Best Bid (SHORT) spread + 0.02% market slippage
    const slipFrac = Math.max(0, (settings.slippageRatePct ?? 0.02) / 100);
    const quoteAnchor =
      request.direction === 'LONG'
        ? bestAsk && bestAsk > 0
          ? bestAsk
          : livePrice
        : bestBid && bestBid > 0
          ? bestBid
          : livePrice;
    entryPrice = quoteAnchor * (1 + dirSign * slipFrac);
  } else if (
    request.orderType === 'LIMIT' ||
    request.orderType === 'POST_ONLY' ||
    request.orderType === 'CONDITIONAL_LIMIT'
  ) {
    entryPrice = request.limitPrice && request.limitPrice > 0 ? request.limitPrice : livePrice;
  } else if (request.orderType === 'CONDITIONAL_MARKET') {
    entryPrice = request.triggerPrice && request.triggerPrice > 0 ? request.triggerPrice : livePrice;
  } else if (request.orderType === 'TRAILING_STOP') {
    entryPrice =
      request.activationPrice && request.activationPrice > 0
        ? request.activationPrice
        : livePrice;
  } else if (request.orderType === 'SCALED') {
    const lo = request.scaledLowerPrice ?? livePrice * 0.98;
    const hi = request.scaledUpperPrice ?? livePrice * 0.998;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0 || hi <= 0 || Math.abs(hi - lo) <= 1e-12) {
      return reject('Invalid Scaled Range', 'Lower Price and Upper Price must be distinct positive numbers.');
    }
    entryPrice = (lo + hi) / 2;
  }

  // Validate Conditional trigger price
  if (
    (request.orderType === 'CONDITIONAL_LIMIT' || request.orderType === 'CONDITIONAL_MARKET') &&
    (!request.triggerPrice || request.triggerPrice <= 0)
  ) {
    return reject('Missing Trigger Price', 'Conditional orders require a valid Trigger Price.');
  }

  // Validate Trailing Stop callback rate
  const callbackRate = request.callbackRatePct ?? 1.0;
  if (request.orderType === 'TRAILING_STOP' && (callbackRate < 0.1 || callbackRate > 10)) {
    return reject('Invalid Callback Rate', 'Trailing Stop callback rate must be between 0.1% and 10%.');
  }

  // Default SL / TP levels if user left them blank (ensure strict direction ordering)
  const defaultRiskFrac = Math.min(0.03, Math.max(0.005, 0.35 / effLeverage));
  const stopLoss =
    request.stopLoss && request.stopLoss > 0
      ? request.stopLoss
      : entryPrice * (1 - dirSign * defaultRiskFrac);
  const riskDist = Math.max(entryPrice * 0.001, Math.abs(entryPrice - stopLoss));
  const tp1 =
    request.tp1 && request.tp1 > 0 ? request.tp1 : entryPrice + dirSign * riskDist * 1.4;
  const tp2 =
    request.tp2 && request.tp2 > 0 ? request.tp2 : entryPrice + dirSign * riskDist * 2.4;
  const tp3 =
    request.tp3 && request.tp3 > 0 ? request.tp3 : entryPrice + dirSign * riskDist * 3.6;

  // Handle IOC / FOK on non-marketable Limit order
  if (
    request.orderType === 'LIMIT' &&
    (request.timeInForce === 'IOC' || request.timeInForce === 'FOK')
  ) {
    const immediatelyMarketable =
      request.direction === 'LONG' ? entryPrice >= askPx : entryPrice <= bidPx;
    if (!immediatelyMarketable) {
      return reject(
        `${request.timeInForce} Order Canceled`,
        `${request.timeInForce} Limit order could not fill immediately at current market price.`
      );
    }
  }

  const initialQty = notionalUsd / entryPrice;
  const riskPct = (Math.abs(entryPrice - stopLoss) / entryPrice) * 100;
  const tp1Pct = (Math.abs(tp1 - entryPrice) / entryPrice) * 100;
  const tp2Pct = (Math.abs(tp2 - entryPrice) / entryPrice) * 100;
  const tp3Pct = (Math.abs(tp3 - entryPrice) / entryPrice) * 100;
  const splits = settings.tpSplits ?? [40, 35, 25];
  const weightedReward =
    (splits[0] / 100) * tp1Pct + (splits[1] / 100) * tp2Pct + (splits[2] / 100) * tp3Pct;
  const riskRewardRatio = riskPct > 0 ? weightedReward / riskPct : 2.0;

  const { liqPrice, mmr } = calculateLiquidationPrice({
    direction: request.direction,
    entryPrice,
    leverage: effLeverage,
    marginMode,
    notionalUsd,
    crossExtraBufferUsd: marginMode === 'CROSS' ? Math.max(0, availableBalanceUsd - marginUsd) : 0,
    marketMode: request.marketMode,
  });

  // Build Scaled Rungs if SCALED order
  let scaledRungs: ScaledOrderRung[] | undefined;
  if (request.orderType === 'SCALED') {
    scaledRungs = buildScaledOrderRungs({
      lowerPrice: request.scaledLowerPrice!,
      upperPrice: request.scaledUpperPrice!,
      orderCount: request.scaledOrderCount ?? 4,
      distribution: request.scaledDistribution ?? 'ASCENDING',
      totalNotionalUsd: notionalUsd,
      direction: request.direction,
    });
  }

  // Initial status by order type
  let status: PaperTradeStatus = 'PENDING_LIMIT';
  let filledAt: number | null = null;
  let filledQty = 0;
  let feesPaidUsd = 0;
  let realizedPnlUsd = 0;
  let trailingActivated = false;
  let trailingExtremePrice: number | undefined;
  let trailingStopTriggerPrice: number | undefined;
  let triggerDirection: 'ABOVE' | 'BELOW' | undefined;

  if (request.orderType === 'MARKET') {
    status = 'ACTIVE';
    filledAt = now;
    filledQty = initialQty;
    const fee = feeForNotional(notionalUsd, getTakerFeePct(settings, request.marketMode));
    feesPaidUsd = fee;
    realizedPnlUsd = -fee;
  } else if (
    request.orderType === 'CONDITIONAL_LIMIT' ||
    request.orderType === 'CONDITIONAL_MARKET'
  ) {
    status = 'UNTRIGGERED';
    triggerDirection = (request.triggerPrice ?? livePrice) >= livePrice ? 'ABOVE' : 'BELOW';
  } else if (request.orderType === 'TRAILING_STOP') {
    // Trailing Stop Order enters immediately at market if no activationPrice, or waits in UNTRIGGERED until activationPrice
    const hasActivation = Boolean(request.activationPrice && request.activationPrice > 0);
    if (!hasActivation) {
      status = 'ACTIVE';
      filledAt = now;
      filledQty = initialQty;
      const fee = feeForNotional(notionalUsd, getTakerFeePct(settings, request.marketMode));
      feesPaidUsd = fee;
      realizedPnlUsd = -fee;
      trailingActivated = true;
      trailingExtremePrice = livePrice;
      trailingStopTriggerPrice =
        request.direction === 'LONG'
          ? livePrice * (1 - callbackRate / 100)
          : livePrice * (1 + callbackRate / 100);
    } else {
      status = 'UNTRIGGERED';
      triggerDirection = (request.activationPrice ?? livePrice) >= livePrice ? 'ABOVE' : 'BELOW';
    }
  }

  const manualTpSteps =
    !request.tp1 && settings.tpTargetsConfig
      ? resolveTradeTpStepsFromConfig({
          entryPrice,
          stopLoss,
          direction: request.direction,
          tpTargetsConfig: settings.tpTargetsConfig,
        })
      : undefined;

  const finalTp1 = manualTpSteps?.[0]?.price ?? tp1;
  const finalTp2 = manualTpSteps?.[1]?.price ?? (manualTpSteps ? finalTp1 : tp2);
  const finalTp3 = manualTpSteps?.[2]?.price ?? (manualTpSteps ? finalTp2 : tp3);

  let trade: PaperTrade = {
    id: `pt-manual-${request.symbol}-${now}-${Math.random().toString(36).slice(2, 6)}`,
    signalId: request.signalId ?? `manual-${now}`,
    symbol: request.symbol,
    baseAsset: stripUsdt(request.symbol),
    marketMode: request.marketMode,
    direction: request.direction,
    style: request.style ?? 'INTRADAY',
    timeframeLabel: 'MANUAL',
    confidencePct: 100,
    entryPrice,
    avgEntryPrice: entryPrice,
    initialStopLoss: stopLoss,
    currentStopLoss: stopLoss,
    tp1: finalTp1,
    tp2: finalTp2,
    tp3: finalTp3,
    tp4: manualTpSteps?.[3]?.price,
    tp5: manualTpSteps?.[4]?.price,
    tpTargets: manualTpSteps,
    riskPct,
    riskRewardRatio,
    reasoning: [
      isSpot
        ? `Manual Spot ${request.orderType.replace(/_/g, ' ')} (1x Spot · ${request.timeInForce})`
        : `Manual ${request.orderType.replace(/_/g, ' ')} (${marginMode} ${effLeverage}x · ${request.timeInForce})`,
      isSpot
        ? `Spot Cost $${marginUsd.toFixed(0)} · 0.10% Spot Fee · No Liquidation`
        : `Margin $${marginUsd.toFixed(0)} · Notional $${notionalUsd.toFixed(0)} · Liq $${liqPrice > 0 ? liqPrice.toPrecision(6) : 'None'}`,
    ],
    status,
    orderType: request.orderType,
    marginMode,
    positionMode: isSpot ? 'ONE_WAY' : settings.positionMode,
    timeInForce: request.timeInForce,
    reduceOnly: isSpot ? false : request.reduceOnly,
    isManual: true,
    liquidationPrice: isSpot ? 0 : liqPrice,
    maintenanceMarginRate: isSpot ? 0 : mmr,
    marginRatioPct: 0,
    triggerPrice: request.triggerPrice,
    triggerSource: request.triggerSource ?? 'LAST',
    triggerDirection,
    triggeredAt: null,
    callbackRatePct: request.orderType === 'TRAILING_STOP' ? callbackRate : undefined,
    activationPrice: request.activationPrice,
    trailingActivated,
    trailingExtremePrice,
    trailingStopTriggerPrice,
    scaledRungs,
    scaledDistribution: request.scaledDistribution,
    tpSplits: splits,
    marginUsd,
    leverage: effLeverage,
    notionalUsd,
    initialQty,
    filledQty,
    remainingQty: status === 'ACTIVE' ? initialQty : request.orderType === 'SCALED' ? 0 : initialQty,
    remainingPct: status === 'ACTIVE' ? 100 : request.orderType === 'SCALED' ? 0 : 100,
    initialRiskUsd: Math.max(1, initialQty * Math.abs(entryPrice - stopLoss)),
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    autoBreakevenTriggered: false,
    realizedPnlUsd,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    feesPaidUsd,
    currentPrice: livePrice,
    exitPrice: null,
    exitReason: null,
    createdAt: now,
    expiresAt: now + 24 * 60 * 60_000,
    filledAt,
    closedAt: null,
    lastCheckedAt: now,
  };

  // Immediately evaluate marketable Limit or Scaled rungs that already cross livePrice
  if (request.orderType === 'LIMIT' || request.orderType === 'SCALED') {
    trade = evaluatePaperTradeTick(trade, livePrice, now, settings);
  } else if (trade.status === 'ACTIVE') {
    trade = updateFloatingPnl(
      trade,
      livePrice,
      !isSpot && marginMode === 'CROSS' ? Math.max(0, availableBalanceUsd - marginUsd) : 0
    );
  }

  return {
    feedback: {
      id: `fb-${now}`,
      ok: true,
      kind: 'success',
      title: isSpot
        ? `Spot ${request.orderType.replace(/_/g, ' ')} Submitted`
        : `${request.orderType.replace(/_/g, ' ')} Submitted`,
      message: isSpot
        ? `BUY ${trade.baseAsset}/USDT (Spot 1x · 0.10% Fee) — Status: ${trade.status.replace(/_/g, ' ')}`
        : `${request.direction} ${trade.baseAsset}/USDT (${marginMode} ${effLeverage}x) — Status: ${trade.status.replace(/_/g, ' ')}`,
      timestamp: now,
      trade,
    },
    updatedTrades: [trade, ...existingTrades],
  };
}

/**
 * Evaluates a single live WebSocket price tick against a paper trade's exact Binance lifecycle:
 * - UNTRIGGERED (Conditional / Trailing Activation) -> triggers when price crosses trigger/activation price
 * - SCALED -> fills individual ladder rungs as price crosses each rung and updates weighted avgEntryPrice
 * - PENDING_LIMIT / POST_ONLY -> fills strictly on price touch/cross with maker fee (0.02%)
 * - ACTIVE / TP1_HIT / TP2_HIT -> evaluates Liquidation (MMR), Trailing Stop peak/trough + callback,
 *   Stop Loss, and partial TP1/TP2/TP3 splits + Auto-BE.
 */
export function evaluatePaperTradeTick(
  trade: PaperTrade,
  livePrice: number,
  now: number,
  settings: PaperPortfolioSettings,
  crossExtraBufferUsd = 0,
  quote?: { bid?: number; ask?: number }
): PaperTrade {
  if (isTerminalTradeStatus(trade.status) || !Number.isFinite(livePrice) || livePrice <= 0) {
    return trade;
  }

  let next: PaperTrade = {
    ...trade,
    currentPrice: livePrice,
    lastCheckedAt: now,
  };

  // Simulated Mark Price slightly dampens instant ticks (0.02% smoothing) when triggerSource === 'MARK'
  const evalTriggerPrice =
    next.triggerSource === 'MARK'
      ? (trade.currentPrice * 0.35 + livePrice * 0.65)
      : livePrice;

  // 0. UNTRIGGERED Phase (Conditional Stop-Limit / Stop-Market or Trailing Stop waiting for activation)
  if (next.status === 'UNTRIGGERED') {
    if (now >= next.expiresAt) {
      return {
        ...next,
        status: 'EXPIRED',
        exitReason: 'ORDER EXPIRED',
        closedAt: now,
      };
    }

    const targetTrigger =
      next.orderType === 'TRAILING_STOP'
        ? next.activationPrice ?? livePrice
        : next.triggerPrice ?? livePrice;

    const triggered =
      next.triggerDirection === 'BELOW'
        ? evalTriggerPrice <= targetTrigger
        : evalTriggerPrice >= targetTrigger;

    if (!triggered) {
      return next;
    }

    if (next.orderType === 'CONDITIONAL_LIMIT') {
      next = {
        ...next,
        status: 'PENDING_LIMIT',
        triggeredAt: now,
      };
    } else if (next.orderType === 'CONDITIONAL_MARKET') {
      const slipFrac = Math.max(0, (settings.slippageRatePct ?? 0.02) / 100);
      const quoteAnchor =
        next.direction === 'LONG'
          ? quote?.ask && quote.ask > 0
            ? quote.ask
            : livePrice
          : quote?.bid && quote.bid > 0
            ? quote.bid
            : livePrice;
      const fillPx = quoteAnchor * (1 + (next.direction === 'LONG' ? 1 : -1) * slipFrac);
      const qty = next.notionalUsd / fillPx;
      const fee = feeForNotional(next.notionalUsd, getTakerFeePct(settings, next.marketMode));
      next = {
        ...next,
        status: 'ACTIVE',
        triggeredAt: now,
        filledAt: now,
        entryPrice: fillPx,
        avgEntryPrice: fillPx,
        initialQty: qty,
        filledQty: qty,
        remainingQty: qty,
        remainingPct: 100,
        feesPaidUsd: next.feesPaidUsd + fee,
        realizedPnlUsd: next.realizedPnlUsd - fee,
      };
    } else if (next.orderType === 'TRAILING_STOP') {
      const cb = next.callbackRatePct ?? 1.0;
      const fee = feeForNotional(next.notionalUsd, getTakerFeePct(settings, next.marketMode));
      const qty = next.notionalUsd / livePrice;
      next = {
        ...next,
        status: 'ACTIVE',
        triggeredAt: now,
        filledAt: now,
        entryPrice: livePrice,
        avgEntryPrice: livePrice,
        initialQty: qty,
        filledQty: qty,
        remainingQty: qty,
        remainingPct: 100,
        feesPaidUsd: next.feesPaidUsd + fee,
        realizedPnlUsd: next.realizedPnlUsd - fee,
        trailingActivated: true,
        trailingExtremePrice: livePrice,
        trailingStopTriggerPrice:
          next.direction === 'LONG'
            ? livePrice * (1 - cb / 100)
            : livePrice * (1 + cb / 100),
      };
    }
  }

  // 1. SCALED Laddered Multi-Limit Rung Evaluation (runs while PENDING_LIMIT or partially ACTIVE)
  if (next.orderType === 'SCALED' && next.scaledRungs && next.scaledRungs.length > 0) {
    const isLong = next.direction === 'LONG';
    let anyNewFill = false;
    let addedFee = 0;

    const updatedRungs = next.scaledRungs.map((rung) => {
      if (rung.filled) return rung;
      const hit = isLong ? livePrice <= rung.price : livePrice >= rung.price;
      if (!hit) return rung;
      anyNewFill = true;
      addedFee += feeForNotional(rung.notionalUsd, getMakerFeePct(settings, next.marketMode));
      return { ...rung, filled: true, filledAt: now };
    });

    if (anyNewFill) {
      const filledRungs = updatedRungs.filter((r) => r.filled);
      const totalFilledQty = filledRungs.reduce((s, r) => s + r.qty, 0);
      const totalFilledNotional = filledRungs.reduce((s, r) => s + r.notionalUsd, 0);
      const weightedAvgEntry = totalFilledQty > 0 ? totalFilledNotional / totalFilledQty : next.entryPrice;
      const previouslyClosedQty = Math.max(0, next.filledQty - next.remainingQty);
      const newRemainingQty = Math.max(0, totalFilledQty - previouslyClosedQty);
      const filledPctOfTotal = Math.min(100, Math.round((newRemainingQty / Math.max(1e-9, next.initialQty)) * 100));

      next = {
        ...next,
        status: next.status === 'PENDING_LIMIT' ? 'ACTIVE' : next.status,
        filledAt: next.filledAt ?? now,
        scaledRungs: updatedRungs,
        avgEntryPrice: weightedAvgEntry,
        filledQty: totalFilledQty,
        remainingQty: newRemainingQty,
        remainingPct: filledPctOfTotal,
        feesPaidUsd: next.feesPaidUsd + addedFee,
        realizedPnlUsd: next.realizedPnlUsd - addedFee,
      };
    } else if (next.status === 'PENDING_LIMIT' && now >= next.expiresAt) {
      return {
        ...next,
        status: 'EXPIRED',
        exitReason: 'SCALED EXPIRED',
        closedAt: now,
      };
    }
  }

  // 2. Standard PENDING_LIMIT / POST_ONLY Fill Evaluation
  if (next.status === 'PENDING_LIMIT' && next.orderType !== 'SCALED') {
    if (now >= next.expiresAt) {
      return {
        ...next,
        status: 'EXPIRED',
        exitReason: 'LIMIT EXPIRED',
        closedAt: now,
        unrealizedPnlUsd: 0,
        unrealizedPnlPct: 0,
      };
    }

    const limitCheckPrice =
      next.direction === 'LONG'
        ? quote?.ask && quote.ask > 0
          ? quote.ask
          : livePrice
        : quote?.bid && quote.bid > 0
          ? quote.bid
          : livePrice;
    const filled =
      next.direction === 'LONG'
        ? limitCheckPrice <= next.entryPrice
        : limitCheckPrice >= next.entryPrice;

    if (!filled) {
      return next;
    }

    const entryFee = feeForNotional(next.notionalUsd, getMakerFeePct(settings, next.marketMode));
    next = {
      ...next,
      status: 'ACTIVE',
      filledAt: now,
      avgEntryPrice: next.entryPrice,
      filledQty: next.initialQty,
      remainingQty: next.initialQty,
      remainingPct: 100,
      feesPaidUsd: next.feesPaidUsd + entryFee,
      realizedPnlUsd: next.realizedPnlUsd - entryFee,
    };
  }

  // 3. Active Position Phase — Liquidation -> Trailing Stop -> Stop Loss -> TP1/TP2/TP3
  if (isActiveTradeStatus(next.status) && next.remainingQty > 0) {
    const isLong = next.direction === 'LONG';
    const basisEntry = next.avgEntryPrice > 0 ? next.avgEntryPrice : next.entryPrice;

    // Refresh Liquidation Price & Margin Ratio (critical for Cross mode!)
    next = updateFloatingPnl(next, livePrice, crossExtraBufferUsd);

    // Track live MFE / MAE excursion in % and R-multiples
    const excursion = updateTradeExcursion(next, livePrice);
    next = {
      ...next,
      ...excursion,
    };

    // Early Breakeven Protection (e.g. Improved Strategy shifts SL to entry + fee/slippage buffer at +0.7R)
    if (
      next.earlyBreakevenAtR &&
      next.earlyBreakevenAtR > 0 &&
      !next.earlyBreakevenTriggered &&
      (excursion.mfeR ?? 0) >= next.earlyBreakevenAtR
    ) {
      const beBufferPrice = basisEntry * (1 + (isLong ? 1 : -1) * 0.0012);
      const tightenedSl = isLong
        ? Math.max(next.currentStopLoss, beBufferPrice)
        : next.currentStopLoss > 0
          ? Math.min(next.currentStopLoss, beBufferPrice)
          : beBufferPrice;
      next = {
        ...next,
        currentStopLoss: tightenedSl,
        earlyBreakevenTriggered: true,
        autoBreakevenTriggered: true,
      };
    }

    // 3A. Liquidation Engine Check (runs BEFORE Stop Loss — if leverage is unsafe, Liquidation fires first!)
    const hitLiq =
      next.liquidationPrice > 0 &&
      next.leverage > 1 &&
      next.marketMode !== 'spot' &&
      (isLong ? livePrice <= next.liquidationPrice : livePrice >= next.liquidationPrice);

    if (hitLiq) {
      const liqClearanceFee = feeForNotional(next.remainingQty * next.liquidationPrice, 0.5);
      const isolatedLoss =
        next.marginMode === 'ISOLATED'
          ? -Math.max(next.marginUsd * (next.remainingPct / 100), Math.abs(calcLegPnl(next.direction, basisEntry, next.liquidationPrice, next.remainingQty)))
          : calcLegPnl(next.direction, basisEntry, next.liquidationPrice, next.remainingQty);

      return {
        ...next,
        status: 'LIQUIDATED',
        remainingQty: 0,
        remainingPct: 0,
        feesPaidUsd: next.feesPaidUsd + liqClearanceFee,
        realizedPnlUsd: next.realizedPnlUsd + isolatedLoss - liqClearanceFee,
        unrealizedPnlUsd: 0,
        unrealizedPnlPct: -100,
        marginRatioPct: 100,
        exitPrice: next.liquidationPrice,
        exitReason: `LIQUIDATED (${next.marginMode})`,
        closedAt: now,
      };
    }

    // 3B. Trailing Stop Live Peak/Trough Tracking & Callback Trigger
    if (next.trailingActivated && next.callbackRatePct && next.callbackRatePct > 0) {
      const cbFrac = next.callbackRatePct / 100;
      const prevExtreme = next.trailingExtremePrice ?? livePrice;
      const newExtreme = isLong ? Math.max(prevExtreme, livePrice) : Math.min(prevExtreme, livePrice);
      const dynTrigger = isLong ? newExtreme * (1 - cbFrac) : newExtreme * (1 + cbFrac);

      const syncedTrailSl = isLong
        ? Math.max(next.currentStopLoss, dynTrigger)
        : next.currentStopLoss > 0
          ? Math.min(next.currentStopLoss, dynTrigger)
          : dynTrigger;

      next = {
        ...next,
        trailingExtremePrice: newExtreme,
        trailingStopTriggerPrice: dynTrigger,
        currentStopLoss: syncedTrailSl,
      };

      const trailCheckPx = isLong
        ? quote?.bid && quote.bid > 0
          ? quote.bid
          : livePrice
        : quote?.ask && quote.ask > 0
          ? quote.ask
          : livePrice;
      const trailTriggered = isLong ? trailCheckPx <= dynTrigger : trailCheckPx >= dynTrigger;
      if (trailTriggered) {
        const slipFrac = Math.max(0, (settings.slippageRatePct ?? 0.02) / 100);
        const rawTrailFill = isLong ? Math.min(livePrice, trailCheckPx) : Math.max(livePrice, trailCheckPx);
        const fillExitPx = rawTrailFill * (1 + (isLong ? -1 : 1) * slipFrac);
        const closeQty = next.remainingQty;
        const grossPnl = calcLegPnl(next.direction, basisEntry, fillExitPx, closeQty);
        const exitFee = feeForNotional(closeQty * fillExitPx, getTakerFeePct(settings, next.marketMode));
        const netRealized = next.realizedPnlUsd + grossPnl - exitFee;
        return {
          ...next,
          status: netRealized > 0.05 ? 'CLOSED_WIN' : netRealized < -0.05 ? 'CLOSED_LOSS' : 'CLOSED_BE',
          remainingQty: 0,
          remainingPct: 0,
          feesPaidUsd: next.feesPaidUsd + exitFee,
          realizedPnlUsd: netRealized,
          unrealizedPnlUsd: 0,
          unrealizedPnlPct: 0,
          marginRatioPct: 0,
          exitPrice: fillExitPx,
          exitReason: `TRAILING STOP (${(next.callbackRatePct ?? 1).toFixed(1)}%)`,
          closedAt: now,
        };
      }
    }

    // 3C. Stop Loss Check (Best Bid for LONG exit, Best Ask for SHORT exit + 0.02% market-stop slippage)
    const slCheckPx = isLong
      ? quote?.bid && quote.bid > 0
        ? quote.bid
        : livePrice
      : quote?.ask && quote.ask > 0
        ? quote.ask
        : livePrice;
    const slHit =
      next.currentStopLoss > 0 &&
      (isLong ? slCheckPx <= next.currentStopLoss : slCheckPx >= next.currentStopLoss);

    if (slHit) {
      const slipFrac = Math.max(0, (settings.slippageRatePct ?? 0.02) / 100);
      const closeQty = next.remainingQty;
      const baseStopPx = quote
        ? isLong
          ? Math.min(next.currentStopLoss, slCheckPx)
          : Math.max(next.currentStopLoss, slCheckPx)
        : next.currentStopLoss;
      const exitPrice = baseStopPx * (1 + (isLong ? -1 : 1) * slipFrac);
      const grossPnl = calcLegPnl(next.direction, basisEntry, exitPrice, closeQty);
      const exitFee = feeForNotional(closeQty * exitPrice, getTakerFeePct(settings, next.marketMode));
      const netRealized = next.realizedPnlUsd + grossPnl - exitFee;

      let status: PaperTradeStatus = 'CLOSED_LOSS';
      let exitReason = 'SL HIT';
      const lockedBufferProfit =
        Math.abs(exitPrice - basisEntry) / Math.max(1e-9, basisEntry) >= 0.0004 && netRealized > 0.05;
      if (next.tp2Hit || next.tp3Hit || next.tp4Hit) {
        status = 'CLOSED_WIN';
        exitReason = next.autoBreakevenTriggered ? 'LOCKED TP + SL' : 'PARTIAL TP + SL';
      } else if (next.tp1Hit) {
        if (lockedBufferProfit) {
          status = 'CLOSED_WIN';
          exitReason = 'TP1 + BUFFER SL';
        } else {
          status = next.autoBreakevenTriggered || netRealized >= 0 ? 'CLOSED_BE' : 'CLOSED_LOSS';
          exitReason = next.autoBreakevenTriggered ? 'TP1 + BE' : 'TP1 + SL';
        }
      } else if (next.earlyBreakevenTriggered) {
        status = netRealized > 0.05 ? 'CLOSED_WIN' : 'CLOSED_BE';
        exitReason = 'EARLY BE PROTECTED';
      }

      return {
        ...next,
        status,
        remainingQty: 0,
        remainingPct: 0,
        feesPaidUsd: next.feesPaidUsd + exitFee,
        realizedPnlUsd: netRealized,
        unrealizedPnlUsd: 0,
        unrealizedPnlPct: 0,
        marginRatioPct: 0,
        exitPrice,
        exitReason,
        closedAt: now,
      };
    }

    // 3D. Partial Take Profits — supports 1–5 Dynamic TP Chain + Automated SL Actions OR classic 3-split TPs
    const baseQty = Math.max(next.filledQty, next.remainingQty);

    if (next.tpTargets && next.tpTargets.length > 0) {
      const steps = [...next.tpTargets];
      let anyStepChanged = false;
      const dirSign = isLong ? 1 : -1;

      for (let idx = 0; idx < steps.length; idx++) {
        const step = steps[idx];
        if (step.hit || next.remainingQty <= 0) continue;
        const crossed = step.price > 0 && (isLong ? livePrice >= step.price : livePrice <= step.price);
        if (!crossed) continue;

        anyStepChanged = true;
        const isFinalStep = idx === steps.length - 1;
        const closeQty = isFinalStep
          ? next.remainingQty
          : Math.min(next.remainingQty, baseQty * (step.closePct / 100));
        const grossPnl = calcLegPnl(next.direction, basisEntry, step.price, closeQty);
        const exitFee = feeForNotional(
          closeQty * step.price,
          getMakerFeePct(settings, next.marketMode)
        );
        const remQty = Math.max(0, next.remainingQty - closeQty);
        const remPct = Math.max(0, Math.round((remQty / Math.max(1e-9, baseQty)) * 100));

        steps[idx] = { ...step, hit: true, hitAt: now };

        // Apply Automated Stop-Loss Action for this TP level
        let nextSl = next.currentStopLoss;
        let nextAutoBe = next.autoBreakevenTriggered;
        let nextTrailActive = Boolean(next.trailingActivated);
        let nextCallback = next.callbackRatePct;
        let nextTrailExtreme = next.trailingExtremePrice;
        let nextTrailTrigger = next.trailingStopTriggerPrice;

        const tightenSl = (candidateSl: number) => {
          if (candidateSl <= 0) return;
          nextSl = isLong
            ? Math.max(nextSl, candidateSl)
            : nextSl > 0
              ? Math.min(nextSl, candidateSl)
              : candidateSl;
        };

        switch (step.slAction) {
          case 'MOVE_TO_BREAKEVEN':
            tightenSl(basisEntry);
            nextAutoBe = true;
            break;
          case 'MOVE_TO_ENTRY_BUFFER': {
            const buf = Math.max(0, step.slBufferPct ?? 0.15) / 100;
            tightenSl(basisEntry * (1 + dirSign * buf));
            nextAutoBe = true;
            break;
          }
          case 'MOVE_TO_PREV_TP': {
            const prevPx = idx > 0 ? steps[idx - 1].price : basisEntry;
            tightenSl(prevPx);
            nextAutoBe = true;
            break;
          }
          case 'ACTIVATE_TRAILING_STOP': {
            const cb = Math.max(0.1, step.trailingCallbackPct ?? 0.5);
            nextTrailActive = true;
            nextCallback = cb;
            const extreme = isLong
              ? Math.max(nextTrailExtreme ?? livePrice, step.price, livePrice)
              : Math.min(nextTrailExtreme ?? livePrice, step.price, livePrice);
            nextTrailExtreme = extreme;
            nextTrailTrigger = isLong ? extreme * (1 - cb / 100) : extreme * (1 + cb / 100);
            tightenSl(nextTrailTrigger);
            nextAutoBe = true;
            break;
          }
          case 'KEEP_CURRENT_SL':
          default:
            break;
        }

        const hitLevelStatus: PaperTradeStatus =
          step.level === 1
            ? 'TP1_HIT'
            : step.level === 2
              ? 'TP2_HIT'
              : step.level === 3
                ? 'TP3_HIT'
                : 'TP4_HIT';

        next = {
          ...next,
          tpTargets: steps,
          tp1Hit: steps[0]?.hit ?? next.tp1Hit,
          tp2Hit: steps[1]?.hit ?? next.tp2Hit,
          tp3Hit: steps[2]?.hit ?? next.tp3Hit,
          tp4Hit: steps[3]?.hit ?? next.tp4Hit,
          tp5Hit: steps[4]?.hit ?? next.tp5Hit,
          remainingQty: remQty,
          remainingPct: remPct,
          feesPaidUsd: next.feesPaidUsd + exitFee,
          realizedPnlUsd: next.realizedPnlUsd + grossPnl - exitFee,
          currentStopLoss: nextSl,
          autoBreakevenTriggered: nextAutoBe,
          trailingActivated: nextTrailActive,
          callbackRatePct: nextCallback,
          trailingExtremePrice: nextTrailExtreme,
          trailingStopTriggerPrice: nextTrailTrigger,
          status: remQty <= 1e-9 || isFinalStep ? 'CLOSED_WIN' : hitLevelStatus,
        };

        if (remQty <= 1e-9 || isFinalStep) {
          return {
            ...next,
            status: 'CLOSED_WIN',
            remainingQty: 0,
            remainingPct: 0,
            unrealizedPnlUsd: 0,
            unrealizedPnlPct: 0,
            marginRatioPct: 0,
            exitPrice: step.price,
            exitReason: `FULL TP${step.level}`,
            closedAt: now,
          };
        }
      }

      if (anyStepChanged) {
        return updateFloatingPnl(next, livePrice, crossExtraBufferUsd);
      }
      return updateFloatingPnl(next, livePrice, crossExtraBufferUsd);
    }

    const [s1, s2] = next.tpSplits ?? [40, 35, 25];

    const hitTp1 = !next.tp1Hit && next.tp1 > 0 && (isLong ? livePrice >= next.tp1 : livePrice <= next.tp1);
    if (hitTp1) {
      const closeQty = Math.min(next.remainingQty, baseQty * (s1 / 100));
      const grossPnl = calcLegPnl(next.direction, basisEntry, next.tp1, closeQty);
      const exitFee = feeForNotional(closeQty * next.tp1, getMakerFeePct(settings, next.marketMode));
      const remQty = Math.max(0, next.remainingQty - closeQty);
      next = {
        ...next,
        status: 'TP1_HIT',
        tp1Hit: true,
        remainingQty: remQty,
        remainingPct: Math.max(0, 100 - s1),
        feesPaidUsd: next.feesPaidUsd + exitFee,
        realizedPnlUsd: next.realizedPnlUsd + grossPnl - exitFee,
        currentStopLoss: settings.autoBreakevenOnTp1 ? basisEntry : next.currentStopLoss,
        autoBreakevenTriggered: settings.autoBreakevenOnTp1 ? true : next.autoBreakevenTriggered,
      };
    }

    const hitTp2 = !next.tp2Hit && next.tp2 > 0 && (isLong ? livePrice >= next.tp2 : livePrice <= next.tp2);
    if (hitTp2 && next.remainingQty > 0) {
      const closeQty = Math.min(next.remainingQty, baseQty * (s2 / 100));
      const grossPnl = calcLegPnl(next.direction, basisEntry, next.tp2, closeQty);
      const exitFee = feeForNotional(closeQty * next.tp2, getMakerFeePct(settings, next.marketMode));
      const remQty = Math.max(0, next.remainingQty - closeQty);
      next = {
        ...next,
        status: 'TP2_HIT',
        tp2Hit: true,
        remainingQty: remQty,
        remainingPct: Math.max(0, 100 - s1 - s2),
        feesPaidUsd: next.feesPaidUsd + exitFee,
        realizedPnlUsd: next.realizedPnlUsd + grossPnl - exitFee,
      };
    }

    const hitTp3 = !next.tp3Hit && next.tp3 > 0 && (isLong ? livePrice >= next.tp3 : livePrice <= next.tp3);
    if (hitTp3 && next.remainingQty > 0) {
      const closeQty = next.remainingQty;
      const grossPnl = calcLegPnl(next.direction, basisEntry, next.tp3, closeQty);
      const exitFee = feeForNotional(closeQty * next.tp3, getMakerFeePct(settings, next.marketMode));
      return {
        ...next,
        status: 'CLOSED_WIN',
        tp3Hit: true,
        remainingQty: 0,
        remainingPct: 0,
        feesPaidUsd: next.feesPaidUsd + exitFee,
        realizedPnlUsd: next.realizedPnlUsd + grossPnl - exitFee,
        unrealizedPnlUsd: 0,
        unrealizedPnlPct: 0,
        marginRatioPct: 0,
        exitPrice: next.tp3,
        exitReason: 'FULL TP3',
        closedAt: now,
      };
    }

    return updateFloatingPnl(next, livePrice, crossExtraBufferUsd);
  }

  return next;
}

/**
 * Portfolio-level tick evaluator that dynamically computes shared Cross Margin Buffer
 * across all open Cross positions before evaluating each trade on a throttled tick.
 */
export function evaluatePortfolioTick(
  trades: PaperTrade[],
  livePricesMap: Record<string, number>,
  now: number,
  settings: PaperPortfolioSettings,
  expectedMarketMode?: MarketMode,
  quotesBySymbol?: Record<string, { bid: number; ask: number }>
): { updatedTrades: PaperTrade[]; changed: boolean } {
  // Pre-compute shared Cross Margin wallet pool (Futures Cross only)
  let realizedSum = 0;
  let isolatedLocked = 0;
  let crossMaintTotal = 0;
  let crossUnrealizedTotal = 0;

  for (const t of trades) {
    if (expectedMarketMode && t.marketMode !== expectedMarketMode) continue;
    realizedSum += t.realizedPnlUsd;
    if (isTerminalTradeStatus(t.status)) continue;
    const px = livePricesMap[t.symbol] ?? t.currentPrice;
    if (t.marginMode === 'ISOLATED' || t.marketMode === 'spot') {
      isolatedLocked += t.marginUsd * (t.remainingPct / 100);
    } else if (isActiveTradeStatus(t.status) && px > 0) {
      const basis = t.avgEntryPrice > 0 ? t.avgEntryPrice : t.entryPrice;
      const activeNotional = t.remainingQty * basis;
      crossMaintTotal += activeNotional * getBinanceMaintenanceMarginRate(activeNotional);
      crossUnrealizedTotal += calcLegPnl(t.direction, basis, px, t.remainingQty);
    }
  }

  const walletBalance = settings.startingBalance + realizedSum;
  const crossSharedPoolUsd = Math.max(0, walletBalance - isolatedLocked + crossUnrealizedTotal - crossMaintTotal);

  let changed = false;
  const updatedTrades = trades.map((trade) => {
    if (isTerminalTradeStatus(trade.status)) return trade;
    if (expectedMarketMode && trade.marketMode !== expectedMarketMode) return trade;
    const livePx = livePricesMap[trade.symbol] ?? trade.currentPrice;
    if (!livePx || livePx <= 0) return trade;

    // Extra buffer available to this Cross position beyond its own initial margin (Futures only)
    // Exclude this trade's own unrealized PnL & maintenance margin so its liq price doesn't double-count itself.
    const ownInitialMargin = trade.marginUsd * (trade.remainingPct / 100);
    const basis = trade.avgEntryPrice > 0 ? trade.avgEntryPrice : trade.entryPrice;
    const ownUnrealized =
      trade.marketMode === 'futures' && trade.marginMode === 'CROSS' && isActiveTradeStatus(trade.status)
        ? calcLegPnl(trade.direction, basis, livePx, trade.remainingQty)
        : 0;
    const ownActiveNotional =
      trade.marketMode === 'futures' && trade.marginMode === 'CROSS' && isActiveTradeStatus(trade.status)
        ? trade.remainingQty * basis
        : 0;
    const ownMaint = ownActiveNotional * getBinanceMaintenanceMarginRate(ownActiveNotional);
    const poolForThisTrade = Math.max(
      0,
      walletBalance -
        isolatedLocked +
        (crossUnrealizedTotal - ownUnrealized) -
        (crossMaintTotal - ownMaint)
    );
    const crossExtraBuffer =
      trade.marketMode === 'futures' && trade.marginMode === 'CROSS'
        ? Math.max(0, poolForThisTrade - ownInitialMargin)
        : 0;

    const next = evaluatePaperTradeTick(
      trade,
      livePx,
      now,
      settings,
      crossExtraBuffer,
      quotesBySymbol?.[trade.symbol]
    );
    if (
      next.status !== trade.status ||
      next.tp1Hit !== trade.tp1Hit ||
      next.tp2Hit !== trade.tp2Hit ||
      next.tp3Hit !== trade.tp3Hit ||
      next.filledQty !== trade.filledQty ||
      next.trailingExtremePrice !== trade.trailingExtremePrice ||
      Math.abs(next.unrealizedPnlUsd - trade.unrealizedPnlUsd) >= 0.01 ||
      Math.abs(next.liquidationPrice - trade.liquidationPrice) / Math.max(1e-9, trade.liquidationPrice || 1) >= 0.0005 ||
      Math.abs(next.currentPrice - trade.currentPrice) / Math.max(1e-9, trade.currentPrice) >= 0.0001
    ) {
      changed = true;
      return next;
    }
    return trade;
  });

  return { updatedTrades, changed };
}

/**
 * Reconciles a persisted paper trade against historical Binance klines
 * recorded while the browser tab was closed or backgrounded.
 */
export function reconcileTradeWithCandles(
  trade: PaperTrade,
  candles: CandleBar[],
  settings: PaperPortfolioSettings
): PaperTrade {
  if (isTerminalTradeStatus(trade.status) || candles.length === 0) return trade;

  let cur = trade;
  const relevant = candles.filter((c) => c.time * 1000 >= cur.lastCheckedAt - 60_000);

  for (const bar of relevant) {
    if (isTerminalTradeStatus(cur.status)) break;
    const barTs = bar.time * 1000;

    if (cur.status === 'UNTRIGGERED') {
      const target = cur.orderType === 'TRAILING_STOP' ? cur.activationPrice : cur.triggerPrice;
      if (target && ((cur.triggerDirection === 'BELOW' && bar.low <= target) || (cur.triggerDirection !== 'BELOW' && bar.high >= target))) {
        cur = evaluatePaperTradeTick(cur, target, barTs, settings);
      }
    }

    if (cur.status === 'PENDING_LIMIT') {
      if (barTs >= cur.expiresAt) {
        cur = evaluatePaperTradeTick(cur, bar.close, cur.expiresAt, settings);
        break;
      }
      const touchedEntry =
        cur.direction === 'LONG' ? bar.low <= cur.entryPrice : bar.high >= cur.entryPrice;
      if (touchedEntry) {
        cur = evaluatePaperTradeTick(cur, cur.direction === 'LONG' ? bar.low : bar.high, barTs, settings);
      }
      if (!isActiveTradeStatus(cur.status)) continue;
    }

    if (isActiveTradeStatus(cur.status)) {
      const isLong = cur.direction === 'LONG';
      const adversePx = isLong ? bar.low : bar.high;
      const favorablePx = isLong ? bar.high : bar.low;
      const hitSlOrLiq = isLong
        ? adversePx <= Math.max(cur.currentStopLoss, cur.liquidationPrice)
        : adversePx >= (cur.liquidationPrice > 0 ? Math.min(cur.currentStopLoss, cur.liquidationPrice) : cur.currentStopLoss);
      const hitTp = isLong ? favorablePx >= cur.tp1 : favorablePx <= cur.tp1;

      if (hitSlOrLiq && !hitTp) {
        cur = evaluatePaperTradeTick(cur, adversePx, barTs, settings);
      } else if (hitTp && !hitSlOrLiq) {
        cur = evaluatePaperTradeTick(cur, favorablePx, barTs, settings);
      } else if (hitSlOrLiq && hitTp) {
        // Conservative worst-case intrabar assumption: evaluate SL/Liq before TP
        cur = evaluatePaperTradeTick(cur, adversePx, barTs, settings);
      } else {
        cur = updateFloatingPnl({ ...cur, lastCheckedAt: barTs }, bar.close);
      }
    }
  }

  return cur;
}

/**
 * Manually closes an active trade at market price, deducting taker exit fees.
 */
export function manualClosePaperTrade(
  trade: PaperTrade,
  exitPrice: number,
  now: number,
  settings: PaperPortfolioSettings,
  exitReason = 'MANUAL CLOSE'
): PaperTrade {
  if (!isActiveTradeStatus(trade.status) || exitPrice <= 0) return trade;

  const basisEntry = trade.avgEntryPrice > 0 ? trade.avgEntryPrice : trade.entryPrice;
  const grossPnl = calcLegPnl(trade.direction, basisEntry, exitPrice, trade.remainingQty);
  const exitFee = feeForNotional(
    trade.remainingQty * exitPrice,
    getTakerFeePct(settings, trade.marketMode)
  );
  const netRealized = trade.realizedPnlUsd + grossPnl - exitFee;

  return {
    ...trade,
    status: 'CLOSED_MANUAL',
    remainingQty: 0,
    remainingPct: 0,
    feesPaidUsd: trade.feesPaidUsd + exitFee,
    realizedPnlUsd: netRealized,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    marginRatioPct: 0,
    currentPrice: exitPrice,
    exitPrice,
    exitReason,
    closedAt: now,
    lastCheckedAt: now,
  };
}

/**
 * Aggregates currently held Spot Paper Wallet coins across all active Spot LONG positions.
 */
export function computeSpotHoldings(
  spotTrades: PaperTrade[],
  liveSpotPrices?: Record<string, number>
): SpotHolding[] {
  const bySymbol = new Map<
    string,
    { qty: number; costBasisUsd: number; openLotCount: number; fallbackPrice: number }
  >();

  for (const t of spotTrades) {
    if (
      t.marketMode !== 'spot' ||
      t.direction !== 'LONG' ||
      !isActiveTradeStatus(t.status) ||
      t.remainingQty <= 0
    ) {
      continue;
    }
    const basis = t.avgEntryPrice > 0 ? t.avgEntryPrice : t.entryPrice;
    const prev = bySymbol.get(t.symbol) ?? {
      qty: 0,
      costBasisUsd: 0,
      openLotCount: 0,
      fallbackPrice: t.currentPrice || basis,
    };
    prev.qty += t.remainingQty;
    prev.costBasisUsd += t.remainingQty * basis;
    prev.openLotCount += 1;
    if (t.currentPrice > 0) prev.fallbackPrice = t.currentPrice;
    bySymbol.set(t.symbol, prev);
  }

  const holdings: SpotHolding[] = [];
  for (const [symbol, agg] of bySymbol.entries()) {
    const avgBuyPrice = agg.qty > 0 ? agg.costBasisUsd / agg.qty : 0;
    const currentPrice = liveSpotPrices?.[symbol] ?? agg.fallbackPrice ?? avgBuyPrice;
    const marketValueUsd = agg.qty * currentPrice;
    const unrealizedPnlUsd = marketValueUsd - agg.costBasisUsd;
    const unrealizedPnlPct =
      agg.costBasisUsd > 0 ? (unrealizedPnlUsd / agg.costBasisUsd) * 100 : 0;

    holdings.push({
      symbol,
      baseAsset: stripUsdt(symbol),
      qty: agg.qty,
      avgBuyPrice,
      currentPrice,
      costBasisUsd: agg.costBasisUsd,
      marketValueUsd,
      unrealizedPnlUsd,
      unrealizedPnlPct,
      openLotCount: agg.openLotCount,
    });
  }

  return holdings.sort((a, b) => b.marketValueUsd - a.marketValueUsd);
}

/**
 * Cancels an unfilled PENDING_LIMIT or UNTRIGGERED order with zero PnL impact.
 */
export function cancelPendingPaperTrade(trade: PaperTrade, now: number): PaperTrade {
  if (!isWaitingOrderStatus(trade.status)) return trade;
  return {
    ...trade,
    status: 'CANCELED',
    exitReason: 'CANCELED',
    closedAt: now,
    lastCheckedAt: now,
  };
}

export interface PaperTradeLevelPatch {
  entryPrice?: number;
  stopLoss?: number;
  tp1?: number;
  tp2?: number;
  tp3?: number;
}

/**
 * Validates and applies interactive on-chart drag modifications to an active position's
 * SL / TP1 / TP2 / TP3 levels or a waiting limit order's Entry / SL / TP levels.
 */
export function modifyPaperTradeLevels(
  trade: PaperTrade,
  patch: PaperTradeLevelPatch,
  now = Date.now()
): { ok: boolean; trade: PaperTrade; error?: string } {
  if (isTerminalTradeStatus(trade.status)) {
    return { ok: false, trade, error: 'Cannot modify a closed or canceled trade.' };
  }

  const isWaiting = isWaitingOrderStatus(trade.status);
  const isLong = trade.direction === 'LONG';

  let nextEntry = trade.entryPrice;
  let nextAvgEntry = trade.avgEntryPrice > 0 ? trade.avgEntryPrice : trade.entryPrice;
  let nextInitialQty = trade.initialQty;
  let nextRemainingQty = trade.remainingQty;

  if (patch.entryPrice !== undefined) {
    if (!isWaiting) {
      return { ok: false, trade, error: 'Entry price can only be moved on pending limit orders.' };
    }
    if (!Number.isFinite(patch.entryPrice) || patch.entryPrice <= 0) {
      return { ok: false, trade, error: 'Limit entry price must be positive.' };
    }
    nextEntry = patch.entryPrice;
    nextAvgEntry = patch.entryPrice;
    nextInitialQty = trade.notionalUsd / nextEntry;
    nextRemainingQty = nextInitialQty;
  }

  const refEntry = isWaiting ? nextEntry : nextAvgEntry;
  const nextSl =
    patch.stopLoss !== undefined && Number.isFinite(patch.stopLoss) && patch.stopLoss > 0
      ? patch.stopLoss
      : trade.currentStopLoss;
  const nextTp1 =
    patch.tp1 !== undefined && Number.isFinite(patch.tp1) && patch.tp1 > 0 ? patch.tp1 : trade.tp1;
  const nextTp2 =
    patch.tp2 !== undefined && Number.isFinite(patch.tp2) && patch.tp2 > 0 ? patch.tp2 : trade.tp2;
  const nextTp3 =
    patch.tp3 !== undefined && Number.isFinite(patch.tp3) && patch.tp3 > 0 ? patch.tp3 : trade.tp3;

  // Validate directional invariants against active/pending price when modifying SL or TPs
  if (patch.stopLoss !== undefined) {
    const validSl = isLong ? nextSl < refEntry * 1.5 : nextSl > refEntry * 0.5;
    if (!validSl || nextSl <= 0) {
      return { ok: false, trade, error: 'Stop Loss price is invalid.' };
    }
    // For active trades, trailing/locking SL in profit is valid; just ensure positive & not absurd
    if (isWaiting) {
      const waitingSlOk = isLong ? nextSl < refEntry : nextSl > refEntry;
      if (!waitingSlOk) {
        return {
          ok: false,
          trade,
          error: isLong
            ? 'Pending LONG Stop Loss must stay below entry price.'
            : 'Pending SHORT Stop Loss must stay above entry price.',
        };
      }
    }
  }

  if (patch.tp1 !== undefined) {
    const tpOk = isLong ? nextTp1 > refEntry : nextTp1 < refEntry;
    if (!tpOk) {
      return {
        ok: false,
        trade,
        error: isLong
          ? 'LONG TP1 must remain above entry price.'
          : 'SHORT TP1 must remain below entry price.',
      };
    }
  }

  if (patch.tp2 !== undefined) {
    const tpOk = isLong ? nextTp2 > refEntry : nextTp2 < refEntry;
    if (!tpOk) {
      return {
        ok: false,
        trade,
        error: isLong
          ? 'LONG TP2 must remain above entry price.'
          : 'SHORT TP2 must remain below entry price.',
      };
    }
  }

  if (patch.tp3 !== undefined) {
    const tpOk = isLong ? nextTp3 > refEntry : nextTp3 < refEntry;
    if (!tpOk) {
      return {
        ok: false,
        trade,
        error: isLong
          ? 'LONG TP3 must remain above entry price.'
          : 'SHORT TP3 must remain below entry price.',
      };
    }
  }

  // Sync custom Money Plan tpTargets array if present so engine ticks respect dragged TPs
  const nextTpTargets = trade.tpTargets
    ? trade.tpTargets.map((step) => {
        if (step.level === 1 && patch.tp1 !== undefined) return { ...step, price: nextTp1 };
        if (step.level === 2 && patch.tp2 !== undefined) return { ...step, price: nextTp2 };
        if (step.level === 3 && patch.tp3 !== undefined) return { ...step, price: nextTp3 };
        return step;
      })
    : undefined;

  const riskPct = refEntry > 0 ? (Math.abs(refEntry - nextSl) / refEntry) * 100 : trade.riskPct;
  const tp1Pct = refEntry > 0 ? (Math.abs(nextTp1 - refEntry) / refEntry) * 100 : 0;
  const tp2Pct = refEntry > 0 ? (Math.abs(nextTp2 - refEntry) / refEntry) * 100 : 0;
  const tp3Pct = refEntry > 0 ? (Math.abs(nextTp3 - refEntry) / refEntry) * 100 : 0;
  const splits = trade.tpSplits ?? [40, 35, 25];
  const weightedReward =
    (splits[0] / 100) * tp1Pct + (splits[1] / 100) * tp2Pct + (splits[2] / 100) * tp3Pct;
  const riskRewardRatio = riskPct > 0 ? weightedReward / riskPct : trade.riskRewardRatio;

  const updated: PaperTrade = {
    ...trade,
    entryPrice: nextEntry,
    avgEntryPrice: nextAvgEntry,
    initialQty: nextInitialQty,
    remainingQty: nextRemainingQty,
    initialStopLoss: isWaiting ? nextSl : trade.initialStopLoss,
    currentStopLoss: nextSl,
    tp1: nextTp1,
    tp2: nextTp2,
    tp3: nextTp3,
    tpTargets: nextTpTargets,
    riskPct,
    riskRewardRatio,
    initialRiskUsd: isWaiting
      ? Math.max(1, nextInitialQty * Math.abs(nextEntry - nextSl))
      : trade.initialRiskUsd,
    lastCheckedAt: now,
  };

  return { ok: true, trade: updated };
}

/**
 * Strictly Futures-only: closes an active position at live price and immediately opens an
 * equal-margin opposite-direction MARKET position with mirrored SL/TP distances.
 */
export function reversePaperPosition(params: {
  tradeId: string;
  existingTrades: PaperTrade[];
  livePrice: number;
  bestBid?: number;
  bestAsk?: number;
  settings: PaperPortfolioSettings;
  availableBalanceUsd: number;
  now?: number;
}): {
  feedback: OrderExecutionFeedback;
  updatedTrades: PaperTrade[];
} {
  const {
    tradeId,
    existingTrades,
    livePrice,
    bestBid,
    bestAsk,
    settings,
    availableBalanceUsd,
    now = Date.now(),
  } = params;

  const targetIdx = existingTrades.findIndex((t) => t.id === tradeId);
  if (targetIdx === -1) {
    return {
      feedback: {
        id: `fb-rev-${now}`,
        ok: false,
        kind: 'rejected',
        title: 'Position Not Found',
        message: 'Active position could not be found to reverse.',
        timestamp: now,
      },
      updatedTrades: existingTrades,
    };
  }

  const target = existingTrades[targetIdx];
  if (target.marketMode !== 'futures') {
    return {
      feedback: {
        id: `fb-rev-${now}`,
        ok: false,
        kind: 'rejected',
        title: 'Spot Reverse Unsupported',
        message: 'Position reversal is only available in USD-M Futures mode (Spot shorting is disabled).',
        timestamp: now,
      },
      updatedTrades: existingTrades,
    };
  }

  if (!isActiveTradeStatus(target.status)) {
    return {
      feedback: {
        id: `fb-rev-${now}`,
        ok: false,
        kind: 'rejected',
        title: 'Position Not Active',
        message: 'Only filled active Futures positions can be reversed.',
        timestamp: now,
      },
      updatedTrades: existingTrades,
    };
  }

  const px = livePrice > 0 ? livePrice : target.currentPrice;
  const closed = manualClosePaperTrade(target, px, now, settings, 'REVERSED POSITION');
  const tradesAfterClose = existingTrades.map((t, i) => (i === targetIdx ? closed : t));

  const nextDir: TradeDirection = target.direction === 'LONG' ? 'SHORT' : 'LONG';
  const dirSign = nextDir === 'LONG' ? 1 : -1;
  const basis = target.avgEntryPrice > 0 ? target.avgEntryPrice : target.entryPrice;
  const slDistPct = Math.max(0.005, Math.min(0.08, Math.abs(basis - target.initialStopLoss) / Math.max(1e-9, basis)));
  const tp1DistPct = Math.max(slDistPct * 1.4, Math.abs(target.tp1 - basis) / Math.max(1e-9, basis));
  const tp2DistPct = Math.max(tp1DistPct * 1.5, Math.abs(target.tp2 - basis) / Math.max(1e-9, basis));
  const tp3DistPct = Math.max(tp2DistPct * 1.4, Math.abs(target.tp3 - basis) / Math.max(1e-9, basis));

  const releasedMargin = target.marginUsd * (target.remainingPct / 100);
  const effectiveAvailable = Math.max(0, availableBalanceUsd + releasedMargin + (closed.realizedPnlUsd - target.realizedPnlUsd));
  const nextMargin = Math.min(effectiveAvailable * 0.98, Math.max(10, target.marginUsd));

  const submitRes = submitManualPaperOrder({
    request: {
      symbol: target.symbol,
      marketMode: 'futures',
      direction: nextDir,
      style: target.style,
      orderType: 'MARKET',
      marginMode: target.marginMode,
      leverage: target.leverage,
      marginUsd: nextMargin,
      reduceOnly: false,
      timeInForce: 'GTC',
      stopLoss: px * (1 - dirSign * slDistPct),
      tp1: px * (1 + dirSign * tp1DistPct),
      tp2: px * (1 + dirSign * tp2DistPct),
      tp3: px * (1 + dirSign * tp3DistPct),
    },
    existingTrades: tradesAfterClose,
    livePrice: px,
    bestBid,
    bestAsk,
    settings,
    availableBalanceUsd: effectiveAvailable,
    now: now + 1,
  });

  if (!submitRes.feedback.ok) {
    return {
      feedback: {
        id: `fb-rev-${now}`,
        ok: true,
        kind: 'warning',
        title: 'Closed (Reverse Margin Low)',
        message: `Closed ${target.direction} ${target.baseAsset}, but opposite entry was skipped: ${submitRes.feedback.message}`,
        timestamp: now,
        trade: closed,
      },
      updatedTrades: tradesAfterClose,
    };
  }

  return {
    feedback: {
      id: `fb-rev-${now}`,
      ok: true,
      kind: 'success',
      title: `Reversed to ${nextDir}`,
      message: `Closed ${target.direction} and opened ${nextDir} ${target.baseAsset}/USDT (${target.leverage}x ${target.marginMode}) @ $${px.toPrecision(6)}.`,
      timestamp: now,
      trade: submitRes.feedback.trade,
    },
    updatedTrades: submitRes.updatedTrades,
  };
}

/**
 * Computes complete portfolio performance analytics, Cross Margin Ratio, win/loss streaks,
 * equity curve, and trade-style breakdown. Excludes EXPIRED and CANCELED from Win Rate.
 */
export function computePortfolioStats(
  trades: PaperTrade[],
  settings: PaperPortfolioSettings,
  livePricesMap?: Record<string, number>
): PaperPortfolioStats {
  let realizedPnlUsd = 0;
  let unrealizedPnlUsd = 0;
  let totalFeesUsd = 0;
  let usedIsolatedMarginUsd = 0;
  let usedCrossMarginUsd = 0;
  let crossMaintenanceMarginUsd = 0;
  let crossUnrealizedUsd = 0;

  let activeCount = 0;
  let pendingCount = 0;
  let untriggeredCount = 0;
  let expiredCount = 0;
  let liquidatedCount = 0;

  let wins = 0;
  let breakevens = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let totalAchievedRR = 0;

  const closedPerformanceTrades: PaperTrade[] = [];

  for (const t of trades) {
    realizedPnlUsd += t.realizedPnlUsd;
    totalFeesUsd += t.feesPaidUsd;

    if (t.status === 'PENDING_LIMIT') {
      pendingCount++;
      if (t.marginMode === 'ISOLATED') usedIsolatedMarginUsd += t.marginUsd;
      else usedCrossMarginUsd += t.marginUsd;
    } else if (t.status === 'UNTRIGGERED') {
      untriggeredCount++;
    } else if (isActiveTradeStatus(t.status)) {
      activeCount++;
      const livePx = livePricesMap?.[t.symbol] ?? t.currentPrice;
      const basisEntry = t.avgEntryPrice > 0 ? t.avgEntryPrice : t.entryPrice;
      const floating =
        livePx > 0 ? calcLegPnl(t.direction, basisEntry, livePx, t.remainingQty) : t.unrealizedPnlUsd;
      unrealizedPnlUsd += floating;

      const remMargin = t.marginUsd * (t.remainingPct / 100);
      if (t.marginMode === 'ISOLATED') {
        usedIsolatedMarginUsd += remMargin;
      } else {
        usedCrossMarginUsd += remMargin;
        crossUnrealizedUsd += floating;
        const activeNotional = t.remainingQty * basisEntry;
        crossMaintenanceMarginUsd += activeNotional * getBinanceMaintenanceMarginRate(activeNotional);
      }
    } else if (t.status === 'EXPIRED' || t.status === 'CANCELED') {
      expiredCount++;
    } else {
      closedPerformanceTrades.push(t);
      if (t.status === 'LIQUIDATED') {
        liquidatedCount++;
        losses++;
      } else if (
        t.status === 'CLOSED_WIN' ||
        (t.status === 'CLOSED_MANUAL' && t.realizedPnlUsd > 0.05)
      ) {
        wins++;
      } else if (
        t.status === 'CLOSED_BE' ||
        (t.status === 'CLOSED_MANUAL' && Math.abs(t.realizedPnlUsd) <= 0.05)
      ) {
        breakevens++;
      } else {
        losses++;
      }

      if (t.realizedPnlUsd > 0) grossProfit += t.realizedPnlUsd;
      else if (t.realizedPnlUsd < 0) grossLoss += Math.abs(t.realizedPnlUsd);

      totalAchievedRR += t.realizedPnlUsd / Math.max(1, t.initialRiskUsd);
    }
  }

  const closedCount = closedPerformanceTrades.length;
  const decidedCount = wins + losses;
  const winRatePct = decidedCount > 0 ? (wins / decidedCount) * 100 : 0;
  const profitFactor =
    grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 9.99 : 0;
  const avgAchievedRR = closedCount > 0 ? totalAchievedRR / closedCount : 0;

  const equityUsd = settings.startingBalance + realizedPnlUsd + unrealizedPnlUsd;
  const availableBalanceUsd = Math.max(
    0,
    settings.startingBalance + realizedPnlUsd - usedIsolatedMarginUsd - usedCrossMarginUsd
  );
  const crossMarginBalance = Math.max(
    0,
    settings.startingBalance + realizedPnlUsd - usedIsolatedMarginUsd + crossUnrealizedUsd
  );
  const crossMarginRatioPct =
    crossMaintenanceMarginUsd <= 0
      ? 0
      : crossMarginBalance <= 0
        ? 100
        : Math.min(100, (crossMaintenanceMarginUsd / crossMarginBalance) * 100);

  const realizedPnlPct =
    settings.startingBalance > 0 ? (realizedPnlUsd / settings.startingBalance) * 100 : 0;

  // Build chronological Equity Curve & current Win/Loss Streak (for Plan D Anti-Martingale)
  const sortedClosed = [...closedPerformanceTrades].sort(
    (a, b) => (a.closedAt ?? a.createdAt) - (b.closedAt ?? b.createdAt)
  );

  let currentWinStreak = 0;
  let currentLossStreak = 0;
  for (let i = sortedClosed.length - 1; i >= 0; i--) {
    const ct = sortedClosed[i];
    const isWin =
      ct.status === 'CLOSED_WIN' || (ct.status === 'CLOSED_MANUAL' && ct.realizedPnlUsd > 0.05);
    const isLoss =
      ct.status === 'CLOSED_LOSS' ||
      ct.status === 'LIQUIDATED' ||
      (ct.status === 'CLOSED_MANUAL' && ct.realizedPnlUsd < -0.05);

    if (isWin) {
      if (currentLossStreak > 0) break;
      currentWinStreak++;
    } else if (isLoss) {
      if (currentWinStreak > 0) break;
      currentLossStreak++;
    } else {
      break;
    }
  }

  const startTs =
    sortedClosed[0]?.filledAt ?? trades[trades.length - 1]?.createdAt ?? Date.now();
  const equityCurve: EquityPoint[] = [
    { time: startTs - 60_000, equity: settings.startingBalance, label: 'Start' },
  ];

  let runningEquity = settings.startingBalance;
  for (const ct of sortedClosed) {
    runningEquity += ct.realizedPnlUsd;
    equityCurve.push({
      time: ct.closedAt ?? ct.createdAt,
      equity: runningEquity,
      label: `${ct.baseAsset} ${ct.exitReason ?? ct.status}`,
    });
  }
  equityCurve.push({
    time: Date.now(),
    equity: equityUsd,
    label: 'Live Equity',
  });

  const styles: TradeStyle[] = ['SCALP', 'INTRADAY', 'BREAKOUT', 'SWING'];
  const byStyle: StylePerformanceStat[] = styles.map((style) => {
    const group = closedPerformanceTrades.filter((t) => t.style === style);
    let sWins = 0;
    let sBe = 0;
    let sLosses = 0;
    let sPnl = 0;
    let sRR = 0;

    for (const t of group) {
      sPnl += t.realizedPnlUsd;
      sRR += t.realizedPnlUsd / Math.max(1, t.initialRiskUsd);
      if (t.status === 'CLOSED_WIN' || (t.status === 'CLOSED_MANUAL' && t.realizedPnlUsd > 0.05)) {
        sWins++;
      } else if (
        t.status === 'CLOSED_BE' ||
        (t.status === 'CLOSED_MANUAL' && Math.abs(t.realizedPnlUsd) <= 0.05)
      ) {
        sBe++;
      } else {
        sLosses++;
      }
    }

    const sDecided = sWins + sLosses;
    return {
      style,
      totalTrades: group.length,
      wins: sWins,
      breakevens: sBe,
      losses: sLosses,
      winRatePct: sDecided > 0 ? (sWins / sDecided) * 100 : 0,
      netPnlUsd: sPnl,
      avgRR: group.length > 0 ? sRR / group.length : 0,
    };
  });

  return {
    startingBalance: settings.startingBalance,
    equityUsd,
    availableBalanceUsd,
    usedIsolatedMarginUsd,
    usedCrossMarginUsd,
    crossMaintenanceMarginUsd,
    crossMarginRatioPct,
    realizedPnlUsd,
    realizedPnlPct,
    unrealizedPnlUsd,
    totalFeesUsd,
    activeCount,
    pendingCount,
    untriggeredCount,
    closedCount,
    liquidatedCount,
    expiredCount,
    wins,
    breakevens,
    losses,
    winRatePct,
    profitFactor,
    avgAchievedRR,
    currentWinStreak,
    currentLossStreak,
    equityCurve,
    byStyle,
  };
}

function csvEscape(val: string | number | null | undefined): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates an RFC-4180 CSV trade journal for export including Binance Order Type, Margin Mode, and Liq Price.
 */
export function exportTradesToCsv(trades: PaperTrade[]): string {
  const headers = [
    'Trade ID',
    'Symbol',
    'Market',
    'Order Type',
    'Margin Mode',
    'Direction',
    'Style',
    'Status',
    'Avg Entry Price',
    'Initial SL',
    'Liq Price',
    'TP1',
    'TP2',
    'TP3',
    'Exit Price',
    'Exit Reason',
    'Leverage',
    'Margin USD',
    'Fees USD',
    'Realized PnL USD',
    'Return On Margin %',
    'Created At',
    'Filled At',
    'Closed At',
  ];

  const rows = trades.map((t) => {
    const retPct = t.marginUsd > 0 ? (t.realizedPnlUsd / t.marginUsd) * 100 : 0;
    return [
      t.id,
      t.symbol,
      t.marketMode.toUpperCase(),
      t.orderType,
      t.marginMode,
      t.direction,
      t.style,
      t.status,
      t.avgEntryPrice || t.entryPrice,
      t.initialStopLoss,
      t.liquidationPrice > 0 ? t.liquidationPrice : 'None',
      t.tp1,
      t.tp2,
      t.tp3,
      t.exitPrice ?? '',
      t.exitReason ?? '',
      `${t.leverage}x`,
      t.marginUsd.toFixed(2),
      t.feesPaidUsd.toFixed(4),
      t.realizedPnlUsd.toFixed(2),
      retPct.toFixed(2),
      new Date(t.createdAt).toISOString(),
      t.filledAt ? new Date(t.filledAt).toISOString() : '',
      t.closedAt ? new Date(t.closedAt).toISOString() : '',
    ]
      .map(csvEscape)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}
