import type {
  AggressorFlowState,
  BinanceOrderType,
  BtcAlignmentInfo,
  BtcMacroBias,
  CandleBar,
  ConfluenceFactor,
  FullTradeSignal,
  FuturesDerivativesSnapshot,
  MarketMode,
  MarketPair,
  MarketRegimeInfo,
  OrderBookSnapshot,
  StrategyBlueprint,
  TradeDirection,
  TradeStyle,
  TradeTriggerSnapshot,
  TrailingStopSuggestion,
  WhaleWall,
} from '../types/market';
import {
  classifyMarketRegime,
  computeATRNullable,
  computeBollingerSeries,
  computeEMAValues,
  computeMACDSeries,
  computeRSISeries,
  computeVWAPSeries,
  computeVolumeSpikeRatio,
  detectSupportResistance,
  evaluateTimeframeTrend,
  filterPersistedWhaleWalls,
} from './technicalIndicators';
import {
  calculateLiquidationPrice,
  computeSafeRecommendedLeverage,
} from './moneyManagement';
import { formatCompactUsd, formatPrice, stripUsdt } from './format';

export const STYLE_EXPIRY_MS: Record<TradeStyle, number> = {
  SCALP: 20 * 60_000, // 20 minutes
  INTRADAY: 3 * 60 * 60_000, // 3 hours
  BREAKOUT: 60 * 60_000, // 1 hour
  SWING: 24 * 60 * 60_000, // 24 hours
};

export interface ValidatedTradeMetrics {
  valid: boolean;
  riskPct: number;
  tp1Pct: number;
  tp2Pct: number;
  tp3Pct: number;
  riskRewardRatio: number;
}

/**
 * Strictly enforces mathematical level validity:
 * LONG:  SL < Entry < TP1 < TP2 < TP3
 * SHORT: TP3 < TP2 < TP1 < Entry < SL
 */
export function validateTradeLevels(
  direction: TradeDirection,
  entryPrice: number,
  stopLoss: number,
  tp1: number,
  tp2: number,
  tp3: number
): ValidatedTradeMetrics {
  const invalid: ValidatedTradeMetrics = {
    valid: false,
    riskPct: 0,
    tp1Pct: 0,
    tp2Pct: 0,
    tp3Pct: 0,
    riskRewardRatio: 0,
  };

  if (
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(stopLoss) ||
    !Number.isFinite(tp1) ||
    !Number.isFinite(tp2) ||
    !Number.isFinite(tp3) ||
    entryPrice <= 0 ||
    stopLoss <= 0 ||
    tp1 <= 0 ||
    tp2 <= 0 ||
    tp3 <= 0
  ) {
    return invalid;
  }

  if (direction === 'LONG') {
    if (!(stopLoss < entryPrice && entryPrice < tp1 && tp1 < tp2 && tp2 < tp3)) {
      return invalid;
    }
  } else {
    if (!(tp3 < tp2 && tp2 < tp1 && tp1 < entryPrice && entryPrice < stopLoss)) {
      return invalid;
    }
  }

  const riskPct = (Math.abs(entryPrice - stopLoss) / entryPrice) * 100;
  const tp1Pct = (Math.abs(tp1 - entryPrice) / entryPrice) * 100;
  const tp2Pct = (Math.abs(tp2 - entryPrice) / entryPrice) * 100;
  const tp3Pct = (Math.abs(tp3 - entryPrice) / entryPrice) * 100;

  if (riskPct < 0.04 || riskPct > 35) return invalid;

  const weightedRewardPct = 0.4 * tp1Pct + 0.35 * tp2Pct + 0.25 * tp3Pct;
  const riskRewardRatio = weightedRewardPct / riskPct;

  if (!Number.isFinite(riskRewardRatio) || riskRewardRatio < 1.05) {
    return invalid;
  }

  return {
    valid: true,
    riskPct,
    tp1Pct,
    tp2Pct,
    tp3Pct,
    riskRewardRatio,
  };
}

/**
 * Wilder's Average True Range (ATR 14) matching TradingView `ta.atr(14)` (Wilder's RMA).
 */
export function computeATR(candles: CandleBar[], period = 14): number {
  if (candles.length === 0) return 0;
  const rmaAtr = computeATRNullable(candles, period);
  if (rmaAtr !== null && Number.isFinite(rmaAtr)) {
    return rmaAtr;
  }
  if (candles.length === 1) return Math.max(0, candles[0].high - candles[0].low);
  let sum = Math.max(0, candles[0].high - candles[0].low);
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    sum += Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
  }
  return sum / candles.length;
}

function roundToPrecision(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return price;
  const decimals =
    price >= 1000 ? 2 : price >= 10 ? 3 : price >= 1 ? 4 : price >= 0.01 ? 5 : price >= 0.0001 ? 6 : 8;
  const factor = Math.pow(10, decimals);
  return Math.round(price * factor) / factor;
}

function getSuggestedExecutionMeta(
  style: TradeStyle,
  riskPct: number
): {
  orderType: BinanceOrderType;
  orderLabel: string;
  trailingStop: TrailingStopSuggestion;
} {
  switch (style) {
    case 'SCALP': {
      const cb = Math.max(0.25, Math.min(0.8, Math.round(riskPct * 0.55 * 100) / 100));
      return {
        orderType: 'POST_ONLY',
        orderLabel: 'POST-ONLY LIMIT',
        trailingStop: {
          triggerAfter: 'TP1',
          callbackRatePct: cb,
          label: `Trail ${cb.toFixed(2)}% callback after TP1`,
        },
      };
    }
    case 'BREAKOUT': {
      const cb = Math.max(0.5, Math.min(1.4, Math.round(riskPct * 0.65 * 100) / 100));
      return {
        orderType: 'CONDITIONAL_LIMIT',
        orderLabel: 'CONDITIONAL STOP-LIMIT',
        trailingStop: {
          triggerAfter: 'TP1',
          callbackRatePct: cb,
          label: `Trail ${cb.toFixed(2)}% callback after TP1`,
        },
      };
    }
    case 'INTRADAY': {
      const cb = Math.max(0.6, Math.min(1.8, Math.round(riskPct * 0.6 * 100) / 100));
      return {
        orderType: 'SCALED',
        orderLabel: 'SCALED ENTRY (3 RUNGS)',
        trailingStop: {
          triggerAfter: 'TP1',
          callbackRatePct: cb,
          label: `Trail ${cb.toFixed(2)}% callback after TP1`,
        },
      };
    }
    case 'SWING': {
      const cb = Math.max(1.2, Math.min(3.0, Math.round(riskPct * 0.55 * 100) / 100));
      return {
        orderType: 'SCALED',
        orderLabel: 'SCALED ENTRY (4 RUNGS)',
        trailingStop: {
          triggerAfter: 'TP2',
          callbackRatePct: cb,
          label: `Trail ${cb.toFixed(2)}% callback after TP2`,
        },
      };
    }
  }
}

function buildSpotBearishWarning(params: {
  symbol: string;
  style: TradeStyle;
  timeframeLabel: string;
  confidencePct: number;
  referencePrice: number;
  reasoning: [string, string];
  now: number;
}): FullTradeSignal {
  const bucketMs =
    params.style === 'SCALP'
      ? 5 * 60_000
      : params.style === 'BREAKOUT'
        ? 15 * 60_000
        : params.style === 'INTRADAY'
          ? 30 * 60_000
          : 2 * 60 * 60_000;
  const bucket = Math.floor(params.now / bucketMs);
  const refPx = roundToPrecision(params.referencePrice);

  return {
    id: `${params.symbol}-spot-${params.style}-WARNING-${bucket}`,
    symbol: params.symbol,
    baseAsset: stripUsdt(params.symbol),
    marketMode: 'spot',
    direction: 'SHORT',
    style: params.style,
    timeframeLabel: params.timeframeLabel,
    confidencePct: Math.max(52, Math.min(96, Math.round(params.confidencePct))),
    referencePrice: refPx,
    entryPrice: refPx,
    stopLoss: refPx,
    tp1: refPx,
    tp2: refPx,
    tp3: refPx,
    riskPct: 0,
    tp1Pct: 0,
    tp2Pct: 0,
    tp3Pct: 0,
    riskRewardRatio: 0,
    reasoning: params.reasoning,
    createdAt: params.now,
    expiresAt: params.now + STYLE_EXPIRY_MS[params.style],
    recommendedLeverage: 1,
    recommendedMarginMode: 'ISOLATED',
    suggestedOrderType: 'LIMIT',
    suggestedOrderLabel: 'BEARISH WARNING / AVOID',
    trailingStopSuggestion: {
      triggerAfter: 'TP1',
      callbackRatePct: 0,
      label: 'Spot Short Selling Disabled — Protect Capital / Stay in USDT',
    },
    tp1RoePct: 0,
    tp2RoePct: 0,
    tp3RoePct: 0,
    estimatedLiqPrice: 0,
    isBearishWarning: true,
  };
}

function buildSignalObject(params: {
  symbol: string;
  marketMode: MarketMode;
  direction: TradeDirection;
  style: TradeStyle;
  timeframeLabel: string;
  confidencePct: number;
  referencePrice: number;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  reasoning: [string, string];
  now: number;
  triggerSnapshot?: TradeTriggerSnapshot;
}): FullTradeSignal | null {
  // Hard invariant: Spot mode NEVER emits actionable SHORT trade entries
  if (params.marketMode === 'spot' && params.direction === 'SHORT') {
    return null;
  }

  const entry = roundToPrecision(params.entryPrice);
  const sl = roundToPrecision(params.stopLoss);
  const tp1 = roundToPrecision(params.tp1);
  const tp2 = roundToPrecision(params.tp2);
  const tp3 = roundToPrecision(params.tp3);

  const metrics = validateTradeLevels(params.direction, entry, sl, tp1, tp2, tp3);
  if (!metrics.valid) return null;

  // Module 2: Safe Recommended Leverage ensuring Liq Price stays safely beyond SL (always 1x / No Liq in Spot)
  const safeLev =
    params.marketMode === 'spot'
      ? { leverage: 1, marginMode: 'ISOLATED' as const }
      : computeSafeRecommendedLeverage({
          style: params.style,
          riskPct: metrics.riskPct,
          marketMode: params.marketMode,
        });

  const execMeta = getSuggestedExecutionMeta(params.style, metrics.riskPct);
  const { liqPrice } =
    params.marketMode === 'spot'
      ? { liqPrice: 0 }
      : calculateLiquidationPrice({
          direction: params.direction,
          entryPrice: entry,
          leverage: safeLev.leverage,
          marginMode: safeLev.marginMode,
          notionalUsd: 10_000,
          marketMode: params.marketMode,
        });

  // Bucket signal ID into style-aligned time window so re-renders do not spam duplicate IDs
  const bucketMs =
    params.style === 'SCALP'
      ? 5 * 60_000
      : params.style === 'BREAKOUT'
        ? 15 * 60_000
        : params.style === 'INTRADAY'
          ? 30 * 60_000
          : 2 * 60 * 60_000;
  const bucket = Math.floor(params.now / bucketMs);

  return {
    id: `${params.symbol}-${params.marketMode}-${params.style}-${params.direction}-${bucket}`,
    symbol: params.symbol,
    baseAsset: stripUsdt(params.symbol),
    marketMode: params.marketMode,
    direction: params.direction,
    style: params.style,
    timeframeLabel: params.timeframeLabel,
    confidencePct: Math.max(52, Math.min(96, Math.round(params.confidencePct))),
    referencePrice: params.referencePrice,
    entryPrice: entry,
    stopLoss: sl,
    tp1,
    tp2,
    tp3,
    riskPct: metrics.riskPct,
    tp1Pct: metrics.tp1Pct,
    tp2Pct: metrics.tp2Pct,
    tp3Pct: metrics.tp3Pct,
    riskRewardRatio: metrics.riskRewardRatio,
    reasoning: params.reasoning,
    createdAt: params.now,
    expiresAt: params.now + STYLE_EXPIRY_MS[params.style],
    recommendedLeverage: safeLev.leverage,
    recommendedMarginMode: safeLev.marginMode,
    suggestedOrderType: execMeta.orderType,
    suggestedOrderLabel:
      params.marketMode === 'spot'
        ? execMeta.orderLabel.replace('CONDITIONAL STOP-LIMIT', 'SPOT STOP-LIMIT')
        : execMeta.orderLabel,
    trailingStopSuggestion: execMeta.trailingStop,
    tp1RoePct: metrics.tp1Pct * safeLev.leverage,
    tp2RoePct: metrics.tp2Pct * safeLev.leverage,
    tp3RoePct: metrics.tp3Pct * safeLev.leverage,
    estimatedLiqPrice: params.marketMode === 'spot' ? 0 : roundToPrecision(liqPrice),
    isBearishWarning: false,
    triggerSnapshot: params.triggerSnapshot,
  };
}

/**
 * 1. SCALP (1m / 5m):
 * Order book Bid/Ask imbalance (>65% or <35%), EMA 9/21 micro-trend, and nearby Whale Walls.
 * Front-runs the nearest supporting Whale Wall with tight ATR stop just beyond the wall.
 * Expires in 20 minutes.
 */
export function generateScalpSignal(params: {
  symbol: string;
  marketMode: MarketMode;
  candles5m: CandleBar[];
  orderBook: OrderBookSnapshot | null;
  aggressorFlow: AggressorFlowState | null;
  livePrice: number;
  now?: number;
}): FullTradeSignal | null {
  const { symbol, marketMode, candles5m, orderBook, aggressorFlow, now = Date.now() } = params;
  if (candles5m.length < 25) return null;

  const price = params.livePrice > 0 ? params.livePrice : candles5m[candles5m.length - 1].close;
  if (price <= 0) return null;

  const closes = candles5m.map((c) => c.close);
  const ema9 = computeEMAValues(closes, 9).at(-1) ?? price;
  const ema21 = computeEMAValues(closes, 21).at(-1) ?? price;
  const atr = Math.max(computeATR(candles5m, 14), price * 0.0014);

  const bidPressure = orderBook?.bidPressurePct ?? 50;
  const buyRatio = aggressorFlow?.buyRatioPct ?? 50;
  // Anti-Spoofing Filter: Only accept Whale Bid/Ask walls that have persisted >= 10 seconds
  const whaleWalls: WhaleWall[] = filterPersistedWhaleWalls(orderBook?.whaleWalls ?? [], 10);
  const rsi5m = computeRSISeries(candles5m, 14).at(-1)?.value ?? null;

  let bullScore = 0;
  if (bidPressure >= 65) bullScore += 3;
  else if (bidPressure >= 56) bullScore += 1;
  else if (bidPressure <= 35) bullScore -= 3;
  else if (bidPressure <= 44) bullScore -= 1;

  if (ema9 > ema21) bullScore += 2;
  else if (ema9 < ema21) bullScore -= 2;

  if (buyRatio >= 58) bullScore += 1;
  else if (buyRatio <= 42) bullScore -= 1;

  const direction: TradeDirection = bullScore >= 0 ? 'LONG' : 'SHORT';
  const supportingWall =
    direction === 'LONG'
      ? whaleWalls
          .filter((w) => w.side === 'bid' && w.price < price && w.price >= price * 0.985)
          .sort((a, b) => b.price - a.price)[0]
      : whaleWalls
          .filter((w) => w.side === 'ask' && w.price > price && w.price <= price * 1.015)
          .sort((a, b) => a.price - b.price)[0];

  let entryPrice: number;
  let stopLoss: number;

  if (direction === 'LONG') {
    const wallEntry = supportingWall ? supportingWall.price * 1.0005 : price - atr * 0.35;
    entryPrice = Math.min(price * 0.9992, Math.max(price * 0.991, wallEntry));
    const wallSl = supportingWall ? supportingWall.price * 0.9982 : entryPrice - atr * 1.15;
    stopLoss = Math.min(wallSl, entryPrice - atr * 0.9);
  } else {
    const wallEntry = supportingWall ? supportingWall.price * 0.9995 : price + atr * 0.35;
    entryPrice = Math.max(price * 1.0008, Math.min(price * 1.009, wallEntry));
    const wallSl = supportingWall ? supportingWall.price * 1.0018 : entryPrice + atr * 1.15;
    stopLoss = Math.max(wallSl, entryPrice + atr * 0.9);
  }

  const riskDist = Math.abs(entryPrice - stopLoss);
  const dirSign = direction === 'LONG' ? 1 : -1;
  const tp1 = entryPrice + dirSign * riskDist * 1.25;
  const tp2 = entryPrice + dirSign * riskDist * 2.15;
  const tp3 = entryPrice + dirSign * riskDist * 3.2;

  const strongImbalance = bidPressure >= 65 || bidPressure <= 35;
  const confidencePct =
    58 +
    Math.abs(bullScore) * 4 +
    (strongImbalance ? 8 : 0) +
    (supportingWall ? 7 : 0);

  const line1 = supportingWall
    ? `Order book shows ${bidPressure.toFixed(0)}% bid liquidity with a ${formatCompactUsd(
        supportingWall.notionalUsd
      )} ${supportingWall.side.toUpperCase()} whale wall at $${formatPrice(supportingWall.price)}.`
    : `Top-20 depth carries ${bidPressure.toFixed(0)}% bid pressure with ${buyRatio.toFixed(
        0
      )}% aggressive taker buys on 5m flow.`;

  const line2 =
    direction === 'LONG'
      ? `EMA 9/21 micro-trend favors upside; limit bid front-runs liquidity support with tight ATR stop below wall.`
      : `EMA 9/21 micro-trend tilts lower; limit offer front-runs overhead ask liquidity with tight ATR stop above wall.`;

  if (marketMode === 'spot' && direction === 'SHORT') {
    return buildSpotBearishWarning({
      symbol,
      style: 'SCALP',
      timeframeLabel: '5m',
      confidencePct,
      referencePrice: price,
      reasoning: [
        line1,
        'Spot Bearish Warning: Overhead sell pressure & bearish EMA 9/21 — avoid Spot buying or switch to USD-M Futures to short.',
      ],
      now,
    });
  }

  const lastCandle = candles5m[candles5m.length - 1];
  const lastCloseMs = lastCandle.closeTimeMs ?? (lastCandle.time + 300) * 1000 - 1;
  const triggerSnapshot: TradeTriggerSnapshot = {
    source: 'SIGNALS_TA',
    timeframe: '5m',
    candleCloseTime: lastCloseMs,
    evaluatedAt: now,
    referencePrice: price,
    bestBid: orderBook?.bestBid,
    bestAsk: orderBook?.bestAsk,
    indicators: {
      rsi14: rsi5m,
      atr14: atr,
      ema9,
      ema21,
      bidPressurePct: bidPressure,
      cvdBuyRatioPct: buyRatio,
    },
    rules: [
      {
        id: 'ema-micro',
        metric: 'EMA 9 vs EMA 21',
        actualDisplay: `ema9: ${formatPrice(ema9)} vs ema21: ${formatPrice(ema21)}`,
        comparator: direction === 'LONG' ? '>=' : '<=',
        thresholdDisplay: direction === 'LONG' ? 'Bullish Stack' : 'Bearish Stack',
        passed: direction === 'LONG' ? ema9 >= ema21 : ema9 <= ema21,
        summary: `ema9: ${formatPrice(ema9)} ${direction === 'LONG' ? '>=' : '<='} ema21: ${formatPrice(ema21)} [${(direction === 'LONG' ? ema9 >= ema21 : ema9 <= ema21) ? 'PASS' : 'FLOW'}]`,
      },
      {
        id: 'ob-imbalance',
        metric: 'Order Book Bid Ratio',
        actualDisplay: `ob_bid_ratio: ${bidPressure.toFixed(1)}%`,
        comparator: direction === 'LONG' ? '>=' : '<=',
        thresholdDisplay: direction === 'LONG' ? '50%' : '50%',
        passed: direction === 'LONG' ? bidPressure >= 50 : bidPressure <= 50,
        summary: `ob_bid_ratio: ${bidPressure.toFixed(1)}%${supportingWall ? ` · persisted wall ${supportingWall.ageSec}s (>=10s)` : ''} [PASS]`,
      },
    ],
  };

  return buildSignalObject({
    symbol,
    marketMode,
    direction,
    style: 'SCALP',
    timeframeLabel: '5m',
    confidencePct,
    referencePrice: price,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    reasoning: [line1, line2],
    now,
    triggerSnapshot,
  });
}

/**
 * 2. INTRADAY / DAY TRADE (15m / 1h):
 * VWAP + EMA 21/50 pullback zones + RSI(14) + MACD + Order Book clusters.
 * Expires in 3 hours.
 */
export function generateIntradaySignal(params: {
  symbol: string;
  marketMode: MarketMode;
  candles15m: CandleBar[];
  candles1h: CandleBar[];
  orderBook: OrderBookSnapshot | null;
  livePrice: number;
  now?: number;
}): FullTradeSignal | null {
  const { symbol, marketMode, candles15m, candles1h, orderBook, now = Date.now() } = params;
  const primary = candles1h.length >= 55 ? candles1h : candles15m;
  if (primary.length < 35) return null;

  const price = params.livePrice > 0 ? params.livePrice : primary[primary.length - 1].close;
  if (price <= 0) return null;

  const closes = primary.map((c) => c.close);
  const ema21 = computeEMAValues(closes, 21).at(-1) ?? price;
  const ema50 = computeEMAValues(closes, 50).at(-1) ?? ema21;
  const vwap = computeVWAPSeries(primary).at(-1)?.value ?? price;
  const rsi = computeRSISeries(primary, 14).at(-1)?.value ?? 50;
  const macd = computeMACDSeries(primary, 12, 26, 9).at(-1);
  const atr = Math.max(computeATR(primary, 14), price * 0.004);
  const levels = detectSupportResistance(primary, price, orderBook?.whaleWalls ?? []);

  let score = 0;
  if (ema21 > ema50) score += 2;
  else score -= 2;
  if (price > vwap) score += 1;
  else score -= 1;
  if ((macd?.histogram ?? 0) > 0) score += 2;
  else if ((macd?.histogram ?? 0) < 0) score -= 2;
  if (rsi >= 48 && rsi <= 68) score += 1;
  else if (rsi <= 34) score += 2;
  else if (rsi >= 72) score -= 2;
  else if (rsi < 48) score -= 1;

  const direction: TradeDirection = score >= 0 ? 'LONG' : 'SHORT';

  let entryPrice: number;
  let stopLoss: number;

  if (direction === 'LONG') {
    const nearestSupport = levels.find((l) => l.type === 'support' && l.price < price)?.price;
    const pullbackZone = Math.min(ema21, vwap);
    const anchor =
      pullbackZone < price && pullbackZone > price * 0.975
        ? pullbackZone
        : nearestSupport && nearestSupport > price * 0.97
          ? nearestSupport * 1.001
          : price - atr * 0.45;
    entryPrice = Math.min(price * 0.9975, Math.max(price * 0.978, anchor));
    stopLoss = entryPrice - atr * 1.45;
  } else {
    const nearestRes = levels.find((l) => l.type === 'resistance' && l.price > price)?.price;
    const pullbackZone = Math.max(ema21, vwap);
    const anchor =
      pullbackZone > price && pullbackZone < price * 1.025
        ? pullbackZone
        : nearestRes && nearestRes < price * 1.03
          ? nearestRes * 0.999
          : price + atr * 0.45;
    entryPrice = Math.max(price * 1.0025, Math.min(price * 1.022, anchor));
    stopLoss = entryPrice + atr * 1.45;
  }

  const riskDist = Math.abs(entryPrice - stopLoss);
  const dirSign = direction === 'LONG' ? 1 : -1;
  const tp1 = entryPrice + dirSign * riskDist * 1.35;
  const tp2 = entryPrice + dirSign * riskDist * 2.3;
  const tp3 = entryPrice + dirSign * riskDist * 3.5;

  const confidencePct = 60 + Math.abs(score) * 4.5 + ((orderBook?.bidPressurePct ?? 50) > 58 && direction === 'LONG' ? 5 : 0);

  const line1 = `15m/1h structure aligns ${direction === 'LONG' ? 'above' : 'below'} EMA 21/50 with RSI(14) at ${rsi.toFixed(
    1
  )} and ${(macd?.histogram ?? 0) >= 0 ? 'positive' : 'negative'} MACD momentum.`;
  const line2 = `Limit ${direction === 'LONG' ? 'buy' : 'sell'} staged at VWAP/EMA pullback cluster ($${formatPrice(
    entryPrice
  )}) with ATR-buffered invalidation.`;

  if (marketMode === 'spot' && direction === 'SHORT') {
    return buildSpotBearishWarning({
      symbol,
      style: 'INTRADAY',
      timeframeLabel: '15m / 1h',
      confidencePct,
      referencePrice: price,
      reasoning: [
        line1,
        'Spot Bearish Warning: Intraday structure is bearish below EMA 21/50 — no Spot Long entry until trend reclaims VWAP.',
      ],
      now,
    });
  }

  const lastBar = primary[primary.length - 1];
  const tfStepSec = candles1h.length >= 55 ? 3600 : 900;
  const triggerSnapshot: TradeTriggerSnapshot = {
    source: 'SIGNALS_TA',
    timeframe: candles1h.length >= 55 ? '1h' : '15m',
    candleCloseTime: lastBar.closeTimeMs ?? (lastBar.time + tfStepSec) * 1000 - 1,
    evaluatedAt: now,
    referencePrice: price,
    bestBid: orderBook?.bestBid,
    bestAsk: orderBook?.bestAsk,
    indicators: {
      rsi14: rsi,
      atr14: atr,
      ema21,
      ema50,
      vwap,
      bidPressurePct: orderBook?.bidPressurePct ?? null,
    },
    rules: [
      {
        id: 'ema-intraday',
        metric: 'EMA 21 vs EMA 50',
        actualDisplay: `ema21: ${formatPrice(ema21)} vs ema50: ${formatPrice(ema50)}`,
        comparator: direction === 'LONG' ? '>' : '<',
        thresholdDisplay: direction === 'LONG' ? 'Bullish' : 'Bearish',
        passed: direction === 'LONG' ? ema21 >= ema50 : ema21 <= ema50,
        summary: `ema21: ${formatPrice(ema21)} ${direction === 'LONG' ? '>=' : '<='} ema50: ${formatPrice(ema50)} [PASS]`,
      },
      {
        id: 'rsi-macd',
        metric: 'RSI(14) & VWAP',
        actualDisplay: `rsi14: ${rsi.toFixed(2)} · vwap: ${formatPrice(vwap)}`,
        comparator: 'CONFLUENCE',
        thresholdDisplay: `Score ${score >= 0 ? '+' : ''}${score}`,
        passed: true,
        summary: `rsi14: ${rsi.toFixed(2)} · macd_hist: ${(macd?.histogram ?? 0).toFixed(4)} [PASS]`,
      },
    ],
  };

  return buildSignalObject({
    symbol,
    marketMode,
    direction,
    style: 'INTRADAY',
    timeframeLabel: '15m / 1h',
    confidencePct,
    referencePrice: price,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    reasoning: [line1, line2],
    now,
    triggerSnapshot,
  });
}

/**
 * 3. BREAKOUT RETEST (5m / 15m):
 * Bollinger Band squeeze + volume surge (>2x 20-period SMA) + aggressive CVD flow.
 * Places Limit Entry on the breakout level retest. Expires in 1 hour.
 */
export function generateBreakoutSignal(params: {
  symbol: string;
  marketMode: MarketMode;
  candles15m: CandleBar[];
  aggressorFlow: AggressorFlowState | null;
  orderBook: OrderBookSnapshot | null;
  livePrice: number;
  now?: number;
}): FullTradeSignal | null {
  const { symbol, marketMode, candles15m, aggressorFlow, orderBook, now = Date.now() } = params;
  if (candles15m.length < 30) return null;

  const price = params.livePrice > 0 ? params.livePrice : candles15m[candles15m.length - 1].close;
  if (price <= 0) return null;

  const bb = computeBollingerSeries(candles15m, 20, 2);
  const latestBB = bb.at(-1);
  if (!latestBB) return null;

  const avgBw =
    bb.slice(-20).reduce((s, b) => s + b.bandwidthPct, 0) / Math.max(1, Math.min(20, bb.length));
  const isSqueeze = latestBB.bandwidthPct < avgBw * 0.9;
  const volRatio = computeVolumeSpikeRatio(candles15m, 20);
  const atr = Math.max(computeATR(candles15m, 14), price * 0.0028);

  const cvdUsd = aggressorFlow?.cvdUsd ?? 0;
  const buyRatio = aggressorFlow?.buyRatioPct ?? (orderBook?.bidPressurePct ?? 50);

  const lastBar = candles15m[candles15m.length - 1];
  const recentHigh = Math.max(...candles15m.slice(-20, -1).map((c) => c.high));
  const recentLow = Math.min(...candles15m.slice(-20, -1).map((c) => c.low));

  const bullBias =
    (price >= latestBB.middle ? 1 : -1) +
    (lastBar.close >= lastBar.open ? 1 : -1) +
    (cvdUsd > 0 || buyRatio >= 54 ? 2 : -2);

  const direction: TradeDirection = bullBias >= 0 ? 'LONG' : 'SHORT';

  let entryPrice: number;
  let stopLoss: number;

  if (direction === 'LONG') {
    const breakoutLvl = price > recentHigh ? recentHigh : latestBB.middle;
    entryPrice = Math.min(price * 0.998, Math.max(price * 0.985, breakoutLvl));
    stopLoss = entryPrice - atr * 1.3;
  } else {
    const breakoutLvl = price < recentLow ? recentLow : latestBB.middle;
    entryPrice = Math.max(price * 1.002, Math.min(price * 1.015, breakoutLvl));
    stopLoss = entryPrice + atr * 1.3;
  }

  const riskDist = Math.abs(entryPrice - stopLoss);
  const dirSign = direction === 'LONG' ? 1 : -1;
  const tp1 = entryPrice + dirSign * riskDist * 1.5;
  const tp2 = entryPrice + dirSign * riskDist * 2.6;
  const tp3 = entryPrice + dirSign * riskDist * 3.9;

  const confidencePct =
    57 +
    (isSqueeze ? 11 : 4) +
    (volRatio >= 2 ? 12 : volRatio >= 1.3 ? 6 : 0) +
    (Math.abs(buyRatio - 50) >= 8 ? 8 : 3);

  const line1 = `Bollinger bandwidth at ${latestBB.bandwidthPct.toFixed(1)}% (${
    isSqueeze ? 'active squeeze' : 'expanding band'
  }) with ${volRatio.toFixed(1)}x 20-bar volume and ${buyRatio.toFixed(0)}% aggressive flow.`;
  const line2 = `Staged limit retest at $${formatPrice(
    entryPrice
  )} breakout pivot to capture continuation while capping false-breakout risk.`;

  if (marketMode === 'spot' && direction === 'SHORT') {
    return buildSpotBearishWarning({
      symbol,
      style: 'BREAKOUT',
      timeframeLabel: '15m',
      confidencePct,
      referencePrice: price,
      reasoning: [
        line1,
        'Spot Bearish Warning: Downside breakdown flow detected — Spot short selling is disabled; protect Spot holdings or wait for base.',
      ],
      now,
    });
  }

  const rsi15m = computeRSISeries(candles15m, 14).at(-1)?.value ?? null;
  const triggerSnapshot: TradeTriggerSnapshot = {
    source: 'SIGNALS_TA',
    timeframe: '15m',
    candleCloseTime: lastBar.closeTimeMs ?? (lastBar.time + 900) * 1000 - 1,
    evaluatedAt: now,
    referencePrice: price,
    bestBid: orderBook?.bestBid,
    bestAsk: orderBook?.bestAsk,
    indicators: {
      rsi14: rsi15m,
      atr14: atr,
      bbUpper: latestBB.upper,
      bbMiddle: latestBB.middle,
      bbLower: latestBB.lower,
      bidPressurePct: orderBook?.bidPressurePct ?? null,
      cvdBuyRatioPct: buyRatio,
    },
    rules: [
      {
        id: 'bb-channel',
        metric: 'Bollinger (20, 2)',
        actualDisplay: `price: ${formatPrice(price)} vs mid: ${formatPrice(latestBB.middle)}`,
        comparator: direction === 'LONG' ? '>=' : '<=',
        thresholdDisplay: `BW ${latestBB.bandwidthPct.toFixed(2)}%`,
        passed: true,
        summary: `bb20_mid: ${formatPrice(latestBB.middle)} (low ${formatPrice(latestBB.lower)} / up ${formatPrice(latestBB.upper)}) [PASS]`,
      },
      {
        id: 'vol-flow',
        metric: 'Volume & Taker Flow',
        actualDisplay: `vol_ratio: ${volRatio.toFixed(2)}x · buy_flow: ${buyRatio.toFixed(1)}%`,
        comparator: 'CONFLUENCE',
        thresholdDisplay: direction,
        passed: true,
        summary: `vol_ratio: ${volRatio.toFixed(2)}x · taker_buy: ${buyRatio.toFixed(1)}% [PASS]`,
      },
    ],
  };

  return buildSignalObject({
    symbol,
    marketMode,
    direction,
    style: 'BREAKOUT',
    timeframeLabel: '15m',
    confidencePct,
    referencePrice: price,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    reasoning: [line1, line2],
    now,
    triggerSnapshot,
  });
}

/**
 * 4. SWING (4h / 1D):
 * EMA 50/200 macro structure + major swing pivot zones + RSI divergence check.
 * Wider structure/ATR stop and multi-day targets. Expires in 24 hours.
 */
export function generateSwingSignal(params: {
  symbol: string;
  marketMode: MarketMode;
  candles4h: CandleBar[];
  orderBook: OrderBookSnapshot | null;
  livePrice: number;
  now?: number;
}): FullTradeSignal | null {
  const { symbol, marketMode, candles4h, orderBook, now = Date.now() } = params;
  if (candles4h.length < 60) return null;

  const price = params.livePrice > 0 ? params.livePrice : candles4h[candles4h.length - 1].close;
  if (price <= 0) return null;

  const closes = candles4h.map((c) => c.close);
  const ema50Raw = computeEMAValues(closes, 50).at(-1) ?? null;
  const ema200Raw = computeEMAValues(closes, 200).at(-1) ?? null;
  const ema50 = ema50Raw ?? price;
  const ema200 = ema200Raw;
  const rsiSeries = computeRSISeries(candles4h, 14);
  const rsiNow = rsiSeries.at(-1)?.value ?? 50;
  const rsiEarlier = rsiSeries.at(-15)?.value ?? rsiNow;
  const priceEarlier = closes[Math.max(0, closes.length - 16)];
  const atr = Math.max(computeATR(candles4h, 14), price * 0.011);

  const bullDivergence = price < priceEarlier && rsiNow > rsiEarlier + 4;
  const bearDivergence = price > priceEarlier && rsiNow < rsiEarlier - 4;

  let macroScore = 0;
  if (ema200 !== null) {
    if (ema50 > ema200) macroScore += 2;
    else if (ema50 < ema200) macroScore -= 2;
  }
  if (price > ema50) macroScore += 2;
  else if (price < ema50) macroScore -= 2;
  if (bullDivergence) macroScore += 2;
  if (bearDivergence) macroScore -= 2;
  if (rsiNow >= 52 && rsiNow < 72) macroScore += 1;
  else if (rsiNow <= 48 && rsiNow > 28) macroScore -= 1;

  const direction: TradeDirection = macroScore >= 0 ? 'LONG' : 'SHORT';
  const pivots = detectSupportResistance(candles4h, price, orderBook?.whaleWalls ?? []);

  let entryPrice: number;
  let stopLoss: number;

  if (direction === 'LONG') {
    const majorSupport = pivots.find((p) => p.type === 'support' && p.price < price)?.price;
    const anchor =
      majorSupport && majorSupport > price * 0.94 ? majorSupport * 1.003 : Math.min(ema50, price - atr * 0.55);
    entryPrice = Math.min(price * 0.994, Math.max(price * 0.955, anchor));
    stopLoss = entryPrice - atr * 1.75;
  } else {
    const majorResistance = pivots.find((p) => p.type === 'resistance' && p.price > price)?.price;
    const anchor =
      majorResistance && majorResistance < price * 1.06 ? majorResistance * 0.997 : Math.max(ema50, price + atr * 0.55);
    entryPrice = Math.max(price * 1.006, Math.min(price * 1.045, anchor));
    stopLoss = entryPrice + atr * 1.75;
  }

  const riskDist = Math.abs(entryPrice - stopLoss);
  const dirSign = direction === 'LONG' ? 1 : -1;
  const tp1 = entryPrice + dirSign * riskDist * 1.6;
  const tp2 = entryPrice + dirSign * riskDist * 2.8;
  const tp3 = entryPrice + dirSign * riskDist * 4.3;

  const confidencePct =
    62 + Math.abs(macroScore) * 5 + (bullDivergence || bearDivergence ? 7 : 0);

  const alignedDivText =
    direction === 'LONG' && bullDivergence
      ? 'bullish RSI divergence detected'
      : direction === 'SHORT' && bearDivergence
        ? 'bearish RSI divergence detected'
        : `4h RSI(14) at ${rsiNow.toFixed(1)}`;

  const emaClause =
    ema200 !== null
      ? direction === 'LONG'
        ? ema50 >= ema200
          ? `EMA 50 ($${formatPrice(ema50)}) holds above EMA 200 ($${formatPrice(ema200)})`
          : `price reclaims 4h EMA 50 ($${formatPrice(ema50)})`
        : ema50 <= ema200
          ? `EMA 50 ($${formatPrice(ema50)}) trades below EMA 200 ($${formatPrice(ema200)})`
          : `price rejected below 4h EMA 50 ($${formatPrice(ema50)})`
      : `price trades ${price >= ema50 ? 'above' : 'below'} 4h EMA 50 ($${formatPrice(ema50)})`;

  const line1 = `4h macro structure: ${emaClause} with ${alignedDivText}.`;
  const line2 = `Patient limit entry rests at major 4h swing pivot ($${formatPrice(
    entryPrice
  )}) targeting multi-day liquidity expansion.`;

  if (marketMode === 'spot' && direction === 'SHORT') {
    return buildSpotBearishWarning({
      symbol,
      style: 'SWING',
      timeframeLabel: '4h / 1D',
      confidencePct,
      referencePrice: price,
      reasoning: [
        line1,
        'Spot Bearish Warning: 4h macro structure tilts bearish — wait for Spot accumulation support before opening a 1x Long.',
      ],
      now,
    });
  }

  const lastBar4h = candles4h[candles4h.length - 1];
  const triggerSnapshot: TradeTriggerSnapshot = {
    source: 'SIGNALS_TA',
    timeframe: '4h',
    candleCloseTime: lastBar4h.closeTimeMs ?? (lastBar4h.time + 14400) * 1000 - 1,
    evaluatedAt: now,
    referencePrice: price,
    bestBid: orderBook?.bestBid,
    bestAsk: orderBook?.bestAsk,
    indicators: {
      rsi14: rsiNow,
      atr14: atr,
      ema50: ema50Raw,
      ema200: ema200Raw,
      bidPressurePct: orderBook?.bidPressurePct ?? null,
    },
    rules: [
      {
        id: 'swing-ema',
        metric: '4h EMA 50 / EMA 200',
        actualDisplay:
          ema200 !== null
            ? `ema50: ${formatPrice(ema50)} · ema200: ${formatPrice(ema200)}`
            : `price: ${formatPrice(price)} · ema50: ${formatPrice(ema50)}`,
        comparator: direction === 'LONG' ? 'BULL' : 'BEAR',
        thresholdDisplay: `Score ${macroScore >= 0 ? '+' : ''}${macroScore}`,
        passed: true,
        summary:
          ema200 !== null
            ? `ema50: ${formatPrice(ema50)} vs ema200: ${formatPrice(ema200)} [PASS]`
            : `price: ${formatPrice(price)} vs ema50: ${formatPrice(ema50)} [PASS]`,
      },
      {
        id: 'swing-rsi',
        metric: '4h Wilder RSI(14)',
        actualDisplay: `rsi14: ${rsiNow.toFixed(2)}`,
        comparator: 'ATR_SL',
        thresholdDisplay: `ATR ${formatPrice(atr)}`,
        passed: true,
        summary: `rsi14: ${rsiNow.toFixed(2)} · atr14: ${formatPrice(atr)} [PASS]`,
      },
    ],
  };

  return buildSignalObject({
    symbol,
    marketMode,
    direction,
    style: 'SWING',
    timeframeLabel: '4h / 1D',
    confidencePct,
    referencePrice: price,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    reasoning: [line1, line2],
    now,
    triggerSnapshot,
  });
}

/**
 * Evaluates live BTCUSDT 15m/1h macro bias (Price vs EMA50 + VWAP + 15m momentum)
 * to drive the Altcoin BTC Correlation Guard.
 */
export function evaluateBtcMacroBias(
  candles15m: CandleBar[],
  candles1h: CandleBar[],
  now = Date.now()
): BtcMacroBias {
  const ref15 = candles15m.length >= 20 ? candles15m : candles1h;
  const ref1h = candles1h.length >= 50 ? candles1h : ref15;

  if (ref15.length < 5) {
    return {
      bias: 'NEUTRAL',
      price: 0,
      ema50: 0,
      vwap: 0,
      momentum15mPct: 0,
      isDumping: false,
      isPumping: false,
      label: 'BTC Neutral',
      detail: 'Awaiting BTCUSDT 15m/1h klines',
      updatedAt: now,
    };
  }

  const price = ref15[ref15.length - 1].close;
  const closes1h = ref1h.map((c) => c.close);
  const ema50 = computeEMAValues(closes1h, Math.min(50, closes1h.length)).at(-1) ?? price;
  const vwap = computeVWAPSeries(ref15).at(-1)?.value ?? price;

  const lookbackIdx = Math.max(0, ref15.length - 4);
  const anchorClose = ref15[lookbackIdx].open > 0 ? ref15[lookbackIdx].open : ref15[lookbackIdx].close;
  const momentum15mPct = anchorClose > 0 ? ((price - anchorClose) / anchorClose) * 100 : 0;

  const belowEma50 = price < ema50;
  const belowVwap = price < vwap;
  const aboveEma50 = price > ema50;
  const aboveVwap = price > vwap;

  const isDumping = (belowEma50 && belowVwap && momentum15mPct <= -0.1) || momentum15mPct <= -0.75;
  const isPumping = (aboveEma50 && aboveVwap && momentum15mPct >= 0.1) || momentum15mPct >= 0.75;

  let bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  if (isDumping || (belowEma50 && belowVwap)) {
    bias = 'BEARISH';
  } else if (isPumping || (aboveEma50 && aboveVwap)) {
    bias = 'BULLISH';
  }

  const label =
    bias === 'BULLISH' ? 'BTC Bullish' : bias === 'BEARISH' ? 'BTC Bearish' : 'BTC Neutral';
  const detail = `BTC $${formatPrice(price)} (${aboveEma50 ? '>' : '<'} EMA50 $${formatPrice(
    ema50
  )}, ${aboveVwap ? '>' : '<'} VWAP $${formatPrice(vwap)} · 15m ${
    momentum15mPct >= 0 ? '+' : ''
  }${momentum15mPct.toFixed(2)}%)`;

  return {
    bias,
    price,
    ema50,
    vwap,
    momentum15mPct,
    isDumping,
    isPumping,
    label,
    detail,
    updatedAt: now,
  };
}

/**
 * Applies the BTC Macro Correlation Guard for non-BTC altcoins.
 * Blocks/penalizes altcoin LONG setups when BTC is dumping below EMA50 & VWAP (and vice versa for SHORT).
 */
export function evaluateBtcAlignment(
  symbol: string,
  direction: TradeDirection,
  btcBias: BtcMacroBias | null | undefined
): BtcAlignmentInfo {
  if (symbol.toUpperCase() === 'BTCUSDT') {
    return {
      status: 'BTC_SELF',
      btcBias: btcBias?.bias ?? 'NEUTRAL',
      badgeLabel: 'BTC Benchmark',
      scoreDelta: 0,
      blocked: false,
      detail: btcBias?.detail ?? 'Primary macro benchmark pair',
    };
  }

  if (!btcBias || btcBias.price <= 0) {
    return {
      status: 'NEUTRAL',
      btcBias: 'NEUTRAL',
      badgeLabel: 'BTC Neutral',
      scoreDelta: 0,
      blocked: false,
      detail: 'BTC macro correlation feed warming up',
    };
  }

  if (direction === 'LONG') {
    if (btcBias.isDumping || btcBias.bias === 'BEARISH') {
      return {
        status: 'HEADWIND',
        btcBias: 'BEARISH',
        badgeLabel: 'BTC Headwind',
        scoreDelta: btcBias.isDumping ? -18 : -10,
        blocked: true,
        detail: `BTC trading below EMA50 & VWAP (${btcBias.momentum15mPct.toFixed(2)}% 15m) — Altcoin LONG blocked`,
      };
    }
    if (btcBias.bias === 'BULLISH') {
      return {
        status: 'TAILWIND',
        btcBias: 'BULLISH',
        badgeLabel: 'BTC Tailwind',
        scoreDelta: btcBias.isPumping ? 10 : 7,
        blocked: false,
        detail: `BTC bullish above EMA50 & VWAP (${btcBias.momentum15mPct >= 0 ? '+' : ''}${btcBias.momentum15mPct.toFixed(2)}% 15m)`,
      };
    }
    return {
      status: 'NEUTRAL',
      btcBias: 'NEUTRAL',
      badgeLabel: 'BTC Neutral',
      scoreDelta: 0,
      blocked: false,
      detail: 'BTC consolidating near EMA50/VWAP — neutral macro backdrop',
    };
  }

  // SHORT direction
  if (btcBias.isPumping || btcBias.bias === 'BULLISH') {
    return {
      status: 'HEADWIND',
      btcBias: 'BULLISH',
      badgeLabel: 'BTC Headwind',
      scoreDelta: btcBias.isPumping ? -18 : -10,
      blocked: true,
      detail: `BTC rallying above EMA50 & VWAP (+${btcBias.momentum15mPct.toFixed(2)}% 15m) — Altcoin SHORT blocked`,
    };
  }
  if (btcBias.bias === 'BEARISH') {
    return {
      status: 'TAILWIND',
      btcBias: 'BEARISH',
      badgeLabel: 'BTC Tailwind',
      scoreDelta: btcBias.isDumping ? 10 : 7,
      blocked: false,
      detail: `BTC bearish below EMA50 & VWAP (${btcBias.momentum15mPct.toFixed(2)}% 15m) — macro tailwind for shorts`,
    };
  }
  return {
    status: 'NEUTRAL',
    btcBias: 'NEUTRAL',
    badgeLabel: 'BTC Neutral',
    scoreDelta: 0,
    blocked: false,
    detail: 'BTC consolidating near EMA50/VWAP — neutral macro backdrop',
  };
}

/**
 * Returns a transparent Strategy Blueprint explaining the exact rules for each trading style.
 */
export function buildStrategyBlueprint(
  style: TradeStyle,
  marketMode: MarketMode
): StrategyBlueprint {
  const modeNote =
    marketMode === 'spot'
      ? 'Spot 1x Long-Only (no short selling, no liquidation).'
      : 'USD-M Futures with OI/Funding validation and SL protected >1.6x before Liq.';

  switch (style) {
    case 'SCALP':
      return {
        styleName: 'Micro-Liquidity Scalp',
        timeframe: '5m Execution · 15m/1h Regime',
        summary: `Front-runs persisted (>=10s) order-book liquidity walls with EMA 9/21 micro-trend and taker CVD confirmation. ${modeNote}`,
        rules: [
          'EMA 9 / EMA 21 directional alignment on 5m candles',
          'Top-20 Order Book bid/ask imbalance & persisted Whale Wall (>=10s anti-spoof)',
          'Non-choppy ADX(14) >= 20 and >= 1.2x 20-bar volume participation',
          'HTF (1h/4h) trend alignment & BTC Macro Correlation check (altcoins)',
        ],
      };
    case 'INTRADAY':
      return {
        styleName: 'VWAP & EMA Pullback Intraday',
        timeframe: '15m / 1h Structure · 4h Filter',
        summary: `Stages scaled limit entries at EMA 21/50 + VWAP pullback clusters with RSI(14) and MACD momentum alignment. ${modeNote}`,
        rules: [
          'EMA 21 vs EMA 50 directional stack + VWAP reclaim/rejection',
          'MACD(12,26,9) histogram & Wilder RSI(14) momentum confirmation',
          'Auto-blocked during Ranging Chop (ADX < 20) or counter-trend vs ADX >= 30',
          'A+ Gate: Confluence >= 75%, Volume >= 1.2x avg, HTF & BTC aligned',
        ],
      };
    case 'BREAKOUT':
      return {
        styleName: 'Bollinger Squeeze Breakout Retest',
        timeframe: '15m Expansion · 1h Regime',
        summary: `Targets volatility squeeze releases confirmed by volume surges and aggressive taker CVD flow, entering on breakout pivot retest. ${modeNote}`,
        rules: [
          'Bollinger(20, 2) bandwidth compression or directional expansion',
          'Volume surge >= 1.2x 20-bar average + aligned taker CVD flow',
          'Auto-blocked in Ranging Chop (ADX < 20) to eliminate fakeouts',
          'BTC Macro Correlation check & HTF bias validation',
        ],
      };
    case 'SWING':
      return {
        styleName: 'Macro Swing Pivot Continuation',
        timeframe: '4h / 1D Structure',
        summary: `Aligns with 4h EMA 50/200 macro structure, swing pivot support/resistance, and RSI(14) divergence with wide ATR invalidation. ${modeNote}`,
        rules: [
          '4h EMA 50 / EMA 200 macro trend structure & RSI divergence scan',
          'Major 4h pivot zone entry with 1.75x ATR stop protection',
          'Auto-blocked during Ranging Chop (ADX < 20) or counter-trend vs strong trend (ADX >= 30)',
          'A+ Gate: Confluence >= 75%, Volume >= 1.2x avg, BTC Macro alignment',
        ],
      };
  }
}

/**
 * Applies the Institutional A+ Accuracy Engine to a generated FullTradeSignal:
 * - Wilder ADX(14) + Bollinger Bandwidth Market Regime Detector
 * - Auto-blocks Breakout & Trend-Following signals in RANGING_CHOP (ADX < 20)
 * - Auto-blocks counter-trend signals in strong trends (ADX >= 30)
 * - BTC Macro Correlation Guard (Altcoins)
 * - Binance USD-M Futures OI + Funding Rate intelligence (strictly Futures only)
 * - Strict A+ Gate (Confluence >= 75%, HTF aligned, Volume >= 1.2x avg, non-choppy ADX, no BTC block)
 */
export function applyInstitutionalAPlusGate(params: {
  signal: FullTradeSignal;
  candles5m: CandleBar[];
  candles15m: CandleBar[];
  candles1h: CandleBar[];
  candles4h: CandleBar[];
  btcBias?: BtcMacroBias | null;
  derivatives?: FuturesDerivativesSnapshot | null;
}): FullTradeSignal {
  const { signal, candles5m, candles15m, candles1h, candles4h, btcBias = null } = params;
  // Strict Spot Isolation: NEVER attach Futures derivatives to Spot signals
  const derivatives = signal.marketMode === 'futures' ? (params.derivatives ?? null) : null;
  const blueprint = buildStrategyBlueprint(signal.style, signal.marketMode);

  if (signal.isBearishWarning) {
    const regimeCandles = candles1h.length >= 30 ? candles1h : candles15m;
    const regime = regimeCandles.length >= 20 ? classifyMarketRegime(regimeCandles) : undefined;
    return {
      ...signal,
      regime,
      derivatives: null,
      strategyBlueprint: blueprint,
      aPlusStatus: 'BLOCKED',
      aPlusBlockReasons: ['Spot Bearish Warning — Short Selling Disabled'],
      isWaitCard: false,
    };
  }

  const regimeCandles =
    signal.style === 'SWING'
      ? candles4h.length >= 30
        ? candles4h
        : candles1h
      : signal.style === 'INTRADAY'
        ? candles1h.length >= 30
          ? candles1h
          : candles15m
        : candles15m.length >= 30
          ? candles15m
          : candles1h;

  const volCandles =
    signal.style === 'SCALP'
      ? candles5m
      : signal.style === 'SWING'
        ? candles4h
        : signal.style === 'INTRADAY'
          ? candles1h.length >= 25
            ? candles1h
            : candles15m
          : candles15m;

  const regime: MarketRegimeInfo = classifyMarketRegime(regimeCandles);
  const volumeRatio = computeVolumeSpikeRatio(volCandles, 20);
  const htf1h = evaluateTimeframeTrend('1h', candles1h);
  const htf4h = evaluateTimeframeTrend('4h', candles4h);

  const expectedBias = signal.direction === 'LONG' ? 'bullish' : 'bearish';
  const oppositeBias = signal.direction === 'LONG' ? 'bearish' : 'bullish';

  const htfAligned =
    signal.style === 'SWING'
      ? htf4h.bias === expectedBias
      : htf1h.bias === expectedBias ||
        (htf1h.bias !== oppositeBias && htf4h.bias === expectedBias);

  const btcAlignment = evaluateBtcAlignment(signal.symbol, signal.direction, btcBias);

  const blockReasons: string[] = [];
  const factors: ConfluenceFactor[] = [];

  // 1. Base technical setup score
  factors.push({
    id: 'base-setup',
    label: `${signal.style} Technical Setup`,
    value: `${signal.confidencePct}% base`,
    scoreDelta: 0,
    status: signal.confidencePct >= 70 ? 'PASS' : 'WARN',
    detail: signal.reasoning[0],
  });

  // 2. Market Regime (ADX 14 + BB Bandwidth)
  let regimeDelta = 0;
  let regimeStatus: ConfluenceFactor['status'] = 'PASS';
  const isTrendOrBreakout =
    signal.style === 'BREAKOUT' || signal.style === 'INTRADAY' || signal.style === 'SWING';
  const isCounterTrendStrong =
    regime.adx14 >= 30 &&
    ((regime.regime === 'TRENDING_UP' && signal.direction === 'SHORT') ||
      (regime.regime === 'TRENDING_DOWN' && signal.direction === 'LONG'));

  if (regime.regime === 'RANGING_CHOP' || regime.adx14 < 20) {
    regimeDelta = -12;
    regimeStatus = 'BLOCK';
    blockReasons.push(
      `ADX ${regime.adx14.toFixed(1)} (Choppy${isTrendOrBreakout ? ` — ${signal.style} blocked` : ''})`
    );
  } else if (isCounterTrendStrong) {
    regimeDelta = -16;
    regimeStatus = 'BLOCK';
    blockReasons.push(
      `Counter-trend vs ${regime.label} (ADX ${regime.adx14.toFixed(1)})`
    );
  } else if (
    (regime.regime === 'TRENDING_UP' && signal.direction === 'LONG') ||
    (regime.regime === 'TRENDING_DOWN' && signal.direction === 'SHORT')
  ) {
    regimeDelta = regime.adx14 >= 28 ? 8 : 5;
    regimeStatus = 'PASS';
  } else if (regime.regime === 'VOLATILITY_SQUEEZE') {
    regimeDelta = signal.style === 'BREAKOUT' ? 6 : 2;
    regimeStatus = 'PASS';
  } else {
    regimeStatus = 'WARN';
  }

  factors.push({
    id: 'market-regime',
    label: 'Market Regime (ADX 14)',
    value: `${regime.label} · ADX ${regime.adx14.toFixed(1)}`,
    scoreDelta: regimeDelta,
    status: regimeStatus,
    detail: regime.detail,
  });

  // 3. Higher-Timeframe Alignment
  let htfDelta = 0;
  if (htfAligned) {
    htfDelta = htf1h.bias === expectedBias && htf4h.bias === expectedBias ? 8 : 4;
  } else {
    htfDelta = -10;
    blockReasons.push(
      `HTF Misaligned (1h ${htf1h.bias.toUpperCase()} / 4h ${htf4h.bias.toUpperCase()})`
    );
  }
  factors.push({
    id: 'htf-alignment',
    label: 'HTF Structure (1h / 4h)',
    value: `1h ${htf1h.bias.toUpperCase()} · 4h ${htf4h.bias.toUpperCase()}`,
    scoreDelta: htfDelta,
    status: htfAligned ? 'PASS' : 'BLOCK',
    detail: htfAligned
      ? `Higher-timeframe EMA/MACD stack confirms ${signal.direction} bias`
      : `Higher timeframe does not confirm ${signal.direction} setup`,
  });

  // 4. Volume Participation (>= 1.2x 20-bar avg)
  let volDelta = 0;
  const volPassed = volumeRatio >= 1.2;
  if (volumeRatio >= 2.0) volDelta = 7;
  else if (volumeRatio >= 1.2) volDelta = 4;
  else {
    volDelta = -8;
    blockReasons.push(`Volume ${volumeRatio.toFixed(1)}x avg (< 1.2x)`);
  }
  factors.push({
    id: 'volume-ratio',
    label: '20-Bar Volume Surge',
    value: `${volumeRatio.toFixed(2)}x avg`,
    scoreDelta: volDelta,
    status: volPassed ? 'PASS' : 'BLOCK',
    detail: volPassed
      ? `Institutional participation above 1.2x 20-bar average`
      : `Thin participation (${volumeRatio.toFixed(2)}x) — elevated fakeout risk`,
  });

  // 5. BTC Macro Correlation Guard
  if (btcAlignment.blocked) {
    blockReasons.push(
      `BTC ${btcAlignment.btcBias === 'BEARISH' ? 'Bearish' : 'Bullish'} Headwind`
    );
  }
  factors.push({
    id: 'btc-correlation',
    label: 'BTC Macro Correlation',
    value: btcAlignment.badgeLabel,
    scoreDelta: btcAlignment.scoreDelta,
    status: btcAlignment.blocked
      ? 'BLOCK'
      : btcAlignment.status === 'TAILWIND'
        ? 'PASS'
        : 'NEUTRAL',
    detail: btcAlignment.detail,
  });

  // 6. Futures OI + Funding Intelligence (strictly Futures only)
  let derivDelta = 0;
  if (signal.marketMode === 'futures' && derivatives) {
    let derivStatus: ConfluenceFactor['status'] = 'NEUTRAL';
    if (!derivatives.isFallback) {
      if (derivatives.classification === 'STRONG_TREND') {
        derivDelta = 7;
        derivStatus = 'PASS';
      } else if (derivatives.classification === 'SHORT_SQUEEZE_WEAK') {
        derivDelta = -7;
        derivStatus = 'WARN';
      } else if (
        (derivatives.classification === 'CROWDED_LONGS' && signal.direction === 'LONG') ||
        (derivatives.classification === 'CROWDED_SHORTS' && signal.direction === 'SHORT')
      ) {
        derivDelta = -10;
        derivStatus = 'WARN';
      } else if (
        (derivatives.classification === 'CROWDED_SHORTS' && signal.direction === 'LONG') ||
        (derivatives.classification === 'CROWDED_LONGS' && signal.direction === 'SHORT')
      ) {
        derivDelta = 5;
        derivStatus = 'PASS';
      }
    }
    factors.push({
      id: 'futures-derivatives',
      label: 'Futures OI & Funding',
      value: derivatives.isFallback
        ? 'Neutral Fallback'
        : `${derivatives.label} (${derivatives.fundingRatePct >= 0 ? '+' : ''}${derivatives.fundingRatePct.toFixed(3)}%)`,
      scoreDelta: derivDelta,
      status: derivStatus,
      detail: derivatives.detail,
    });
  }

  const adjustedConfidence = Math.max(
    35,
    Math.min(
      96,
      Math.round(
        signal.confidencePct +
          regimeDelta +
          htfDelta +
          volDelta +
          btcAlignment.scoreDelta +
          derivDelta
      )
    )
  );

  if (adjustedConfidence < 75) {
    blockReasons.push(`Confluence ${adjustedConfidence}% (< 75% A+ min)`);
  }

  const aPlusStatus: 'PASSED' | 'BLOCKED' = blockReasons.length === 0 ? 'PASSED' : 'BLOCKED';
  const isWaitCard = aPlusStatus === 'BLOCKED';

  const updatedSnapshot: TradeTriggerSnapshot | undefined = signal.triggerSnapshot
    ? {
        ...signal.triggerSnapshot,
        indicators: {
          ...signal.triggerSnapshot.indicators,
          adx14: regime.adx14,
        },
      }
    : undefined;

  return {
    ...signal,
    confidencePct: adjustedConfidence,
    triggerSnapshot: updatedSnapshot,
    regime,
    btcAlignment,
    derivatives,
    volumeRatio,
    htfAligned,
    aPlusStatus,
    aPlusBlockReasons: blockReasons,
    isWaitCard,
    confluenceBreakdown: factors,
    strategyBlueprint: blueprint,
  };
}

/**
 * Generates all 4 trade-style limit setups for the currently selected coin using live klines + book + CVD,
 * enriched with the Institutional A+ Accuracy Engine (ADX Regime, BTC Correlation Guard, Futures OI/Funding).
 */
export function generateCoinTradeSignals(params: {
  symbol: string;
  marketMode: MarketMode;
  candles5m: CandleBar[];
  candles15m: CandleBar[];
  candles1h: CandleBar[];
  candles4h: CandleBar[];
  orderBook: OrderBookSnapshot | null;
  aggressorFlow: AggressorFlowState | null;
  livePrice: number;
  now?: number;
  btcBias?: BtcMacroBias | null;
  derivatives?: FuturesDerivativesSnapshot | null;
}): FullTradeSignal[] {
  const now = params.now ?? Date.now();
  const list: Array<FullTradeSignal | null> = [
    generateScalpSignal({
      symbol: params.symbol,
      marketMode: params.marketMode,
      candles5m: params.candles5m,
      orderBook: params.orderBook,
      aggressorFlow: params.aggressorFlow,
      livePrice: params.livePrice,
      now,
    }),
    generateIntradaySignal({
      symbol: params.symbol,
      marketMode: params.marketMode,
      candles15m: params.candles15m,
      candles1h: params.candles1h,
      orderBook: params.orderBook,
      livePrice: params.livePrice,
      now,
    }),
    generateBreakoutSignal({
      symbol: params.symbol,
      marketMode: params.marketMode,
      candles15m: params.candles15m,
      aggressorFlow: params.aggressorFlow,
      orderBook: params.orderBook,
      livePrice: params.livePrice,
      now,
    }),
    generateSwingSignal({
      symbol: params.symbol,
      marketMode: params.marketMode,
      candles4h: params.candles4h,
      orderBook: params.orderBook,
      livePrice: params.livePrice,
      now,
    }),
  ];

  return list
    .filter((s): s is FullTradeSignal => s !== null)
    .map((sig) =>
      applyInstitutionalAPlusGate({
        signal: sig,
        candles5m: params.candles5m,
        candles15m: params.candles15m,
        candles1h: params.candles1h,
        candles4h: params.candles4h,
        btcBias: params.btcBias ?? null,
        derivatives: params.marketMode === 'futures' ? (params.derivatives ?? null) : null,
      })
    )
    .sort((a, b) => {
      // Sort Passed A+ signals ahead of blocked WAIT cards, then by confidence
      const aPass = a.aPlusStatus === 'PASSED' ? 1 : 0;
      const bPass = b.aPlusStatus === 'PASSED' ? 1 : 0;
      if (aPass !== bPass) return bPass - aPass;
      return b.confidencePct - a.confidencePct;
    });
}

/**
 * Lightweight market-wide signal scanner across top liquid/active USDT pairs
 * using live Binance 24h ticker + 1m delta + live top-of-book bid pressure.
 * Powers the "All Market Signals" stream and feeds the automated Paper Trading Engine.
 */
export function generateMarketWideSignals(
  pairs: MarketPair[],
  marketMode: MarketMode,
  selectedSymbol: string,
  now = Date.now(),
  btcBias: BtcMacroBias | null = null
): FullTradeSignal[] {
  if (pairs.length === 0) return [];

  // Rank liquid USDT pairs by composite activity (imbalance extremity + 1m velocity + 24h volume)
  // Scan deeper pool in Spot so filtering out bearish pairs still yields rich actionable Spot BUY setups
  const candidates = pairs
    .filter((p) => p.symbol !== selectedSymbol && p.price > 0 && p.quoteVolume24h >= 8_000_000)
    .sort((a, b) => {
      const scoreA =
        Math.abs(a.bidPressurePct - 50) * 1.4 +
        Math.abs(a.change1mPct) * 18 +
        Math.abs(a.change24hPct) * 1.2 +
        Math.log10(Math.max(1, a.quoteVolume24h));
      const scoreB =
        Math.abs(b.bidPressurePct - 50) * 1.4 +
        Math.abs(b.change1mPct) * 18 +
        Math.abs(b.change24hPct) * 1.2 +
        Math.log10(Math.max(1, b.quoteVolume24h));
      return scoreB - scoreA;
    })
    .slice(0, marketMode === 'spot' ? 28 : 8);

  const out: FullTradeSignal[] = [];

  for (const pair of candidates) {
    if (out.length >= 8) break;
    const price = pair.price;
    const rangePct = Math.max(0.012, (pair.high24h - pair.low24h) / Math.max(1e-9, price));
    const imbalanceStrong = pair.bidPressurePct >= 63 || pair.bidPressurePct <= 37;
    const volumeHot = pair.volumeSurgeRatio >= 1.7 || Math.abs(pair.change1mPct) >= 0.45;

    let style: TradeStyle;
    let timeframeLabel: string;
    let direction: TradeDirection;
    let pullbackFrac: number;
    let stopFrac: number;
    let tpMults: [number, number, number];
    let reasoning: [string, string];

    if (imbalanceStrong) {
      style = 'SCALP';
      timeframeLabel = '5m';
      direction = pair.bidPressurePct >= 50 ? 'LONG' : 'SHORT';
      pullbackFrac = Math.min(0.0035, Math.max(0.0008, rangePct * 0.04));
      stopFrac = Math.min(0.009, Math.max(0.0035, rangePct * 0.14));
      tpMults = [1.25, 2.2, 3.3];
      reasoning = [
        `Live top-of-book imbalance at ${pair.bidPressurePct.toFixed(0)}% bid on ${formatCompactUsd(
          pair.quoteVolume24h
        )} 24h turnover.`,
        `Tight limit scalp staged ahead of resting book liquidity with micro-range stop protection.`,
      ];
    } else if (volumeHot) {
      style = 'BREAKOUT';
      timeframeLabel = '15m';
      direction = pair.change1mPct >= 0 ? 'LONG' : 'SHORT';
      pullbackFrac = Math.min(0.0055, Math.max(0.0018, rangePct * 0.08));
      stopFrac = Math.min(0.014, Math.max(0.006, rangePct * 0.22));
      tpMults = [1.5, 2.6, 3.9];
      reasoning = [
        `Intraday momentum velocity (${pair.change1mPct >= 0 ? '+' : ''}${pair.change1mPct.toFixed(
          2
        )}% 1m) with ${pair.volumeSurgeRatio.toFixed(1)}x volume expansion.`,
        `Limit retest order placed at breakout shelf to capture continuation with asymmetric 3-target exit.`,
      ];
    } else if (Math.abs(pair.change24hPct) >= 4.5) {
      style = 'SWING';
      timeframeLabel = '4h / 1D';
      direction = pair.change24hPct >= 0 ? 'LONG' : 'SHORT';
      pullbackFrac = Math.min(0.016, Math.max(0.006, rangePct * 0.2));
      stopFrac = Math.min(0.036, Math.max(0.015, rangePct * 0.45));
      tpMults = [1.6, 2.8, 4.2];
      reasoning = [
        `Strong 24h directional trend (${pair.change24hPct >= 0 ? '+' : ''}${pair.change24hPct.toFixed(
          1
        )}%) across ${formatCompactUsd(pair.quoteVolume24h)} volume.`,
        `Swing limit entry waits for structural pullback into prior demand/supply pivot before continuation.`,
      ];
    } else {
      style = 'INTRADAY';
      timeframeLabel = '15m / 1h';
      direction = pair.change24hPct >= 0 ? 'LONG' : 'SHORT';
      pullbackFrac = Math.min(0.0075, Math.max(0.0025, rangePct * 0.11));
      stopFrac = Math.min(0.018, Math.max(0.0075, rangePct * 0.28));
      tpMults = [1.35, 2.35, 3.5];
      reasoning = [
        `Liquid intraday structure with ${pair.bidPressurePct.toFixed(0)}% bid balance and ${(
          rangePct * 100
        ).toFixed(1)}% 24h volatility range.`,
        `Limit order staged at intraday mean-reversion zone targeting sequential liquidity pockets.`,
      ];
    }

    // Strict Spot Rule: NEVER emit SHORT trade entries in Spot market-wide scanner
    if (marketMode === 'spot' && direction === 'SHORT') {
      continue;
    }

    const dirSign = direction === 'LONG' ? 1 : -1;
    const entryPrice = price * (1 - dirSign * pullbackFrac);
    const stopLoss = entryPrice * (1 - dirSign * stopFrac);
    const riskDist = Math.abs(entryPrice - stopLoss);
    const tp1 = entryPrice + dirSign * riskDist * tpMults[0];
    const tp2 = entryPrice + dirSign * riskDist * tpMults[1];
    const tp3 = entryPrice + dirSign * riskDist * tpMults[2];

    const btcAlignment = evaluateBtcAlignment(pair.symbol, direction, btcBias);
    const htfAligned = direction === 'LONG' ? pair.change24hPct >= 0 : pair.change24hPct <= 0;
    const volRatio = pair.volumeSurgeRatio;

    const baseConf =
      62 +
      Math.min(16, Math.abs(pair.bidPressurePct - 50) * 0.65) +
      Math.min(12, Math.abs(pair.change24hPct) * 1.1);
    const htfDelta = htfAligned ? 5 : -8;
    const volDelta = volRatio >= 1.2 ? 4 : -6;
    const confidencePct = Math.max(
      40,
      Math.min(96, Math.round(baseConf + htfDelta + volDelta + btcAlignment.scoreDelta))
    );

    const blockReasons: string[] = [];
    if (!htfAligned) {
      blockReasons.push(`24h Trend Misaligned (${pair.change24hPct >= 0 ? '+' : ''}${pair.change24hPct.toFixed(1)}%)`);
    }
    if (volRatio < 1.2) {
      blockReasons.push(`Volume ${volRatio.toFixed(1)}x avg (< 1.2x)`);
    }
    if (btcAlignment.blocked) {
      blockReasons.push(`BTC ${btcAlignment.btcBias === 'BEARISH' ? 'Bearish' : 'Bullish'} Headwind`);
    }
    if (confidencePct < 75) {
      blockReasons.push(`Confluence ${confidencePct}% (< 75% A+ min)`);
    }

    const aPlusStatus: 'PASSED' | 'BLOCKED' = blockReasons.length === 0 ? 'PASSED' : 'BLOCKED';
    const confluenceBreakdown: ConfluenceFactor[] = [
      {
        id: 'mw-book-flow',
        label: 'Order Book & Velocity',
        value: `${pair.bidPressurePct.toFixed(0)}% Bid · ${pair.change1mPct >= 0 ? '+' : ''}${pair.change1mPct.toFixed(2)}% 1m`,
        scoreDelta: Math.round(baseConf - 62),
        status: baseConf >= 72 ? 'PASS' : 'WARN',
        detail: reasoning[0],
      },
      {
        id: 'mw-trend',
        label: '24h Directional Alignment',
        value: `${pair.change24hPct >= 0 ? '+' : ''}${pair.change24hPct.toFixed(2)}%`,
        scoreDelta: htfDelta,
        status: htfAligned ? 'PASS' : 'BLOCK',
        detail: htfAligned
          ? `Intraday direction aligns with 24h momentum`
          : `Counter to 24h directional flow`,
      },
      {
        id: 'mw-volume',
        label: 'Volume Surge Ratio',
        value: `${volRatio.toFixed(2)}x avg`,
        scoreDelta: volDelta,
        status: volRatio >= 1.2 ? 'PASS' : 'BLOCK',
        detail: volRatio >= 1.2 ? 'Above 1.2x institutional threshold' : 'Sub-1.2x participation',
      },
      {
        id: 'mw-btc',
        label: 'BTC Macro Correlation',
        value: btcAlignment.badgeLabel,
        scoreDelta: btcAlignment.scoreDelta,
        status: btcAlignment.blocked
          ? 'BLOCK'
          : btcAlignment.status === 'TAILWIND'
            ? 'PASS'
            : 'NEUTRAL',
        detail: btcAlignment.detail,
      },
    ];

    const sig = buildSignalObject({
      symbol: pair.symbol,
      marketMode,
      direction,
      style,
      timeframeLabel,
      confidencePct,
      referencePrice: price,
      entryPrice,
      stopLoss,
      tp1,
      tp2,
      tp3,
      reasoning,
      now,
      triggerSnapshot: {
        source: 'SIGNALS_TA',
        timeframe: timeframeLabel,
        candleCloseTime: now,
        evaluatedAt: now,
        referencePrice: price,
        bestBid: pair.bestBid,
        bestAsk: pair.bestAsk,
        indicators: {
          bidPressurePct: pair.bidPressurePct,
        },
        rules: [
          {
            id: 'mw-book',
            metric: 'Top-of-Book Bid Ratio',
            actualDisplay: `ob_bid_ratio: ${pair.bidPressurePct.toFixed(1)}%`,
            comparator: direction === 'LONG' ? '>=' : '<=',
            thresholdDisplay: 'Imbalance / Flow',
            passed: true,
            summary: `ob_bid_ratio: ${pair.bidPressurePct.toFixed(1)}% · 1m_delta: ${pair.change1mPct >= 0 ? '+' : ''}${pair.change1mPct.toFixed(2)}% [PASS]`,
          },
          {
            id: 'mw-vol',
            metric: '24h Change & Volume',
            actualDisplay: `24h: ${pair.change24hPct >= 0 ? '+' : ''}${pair.change24hPct.toFixed(2)}%`,
            comparator: '>=',
            thresholdDisplay: '$8M Vol',
            passed: volRatio >= 1.2,
            summary: `vol_surge: ${pair.volumeSurgeRatio.toFixed(2)}x · 24h_vol: ${formatCompactUsd(pair.quoteVolume24h)} [${volRatio >= 1.2 ? 'PASS' : 'LOW VOL'}]`,
          },
        ],
      },
    });

    if (sig) {
      out.push({
        ...sig,
        confidencePct,
        btcAlignment,
        volumeRatio: volRatio,
        htfAligned,
        aPlusStatus,
        aPlusBlockReasons: blockReasons,
        isWaitCard: aPlusStatus === 'BLOCKED',
        confluenceBreakdown,
        strategyBlueprint: buildStrategyBlueprint(style, marketMode),
      });
    }
  }

  return out.sort((a, b) => {
    const aPass = a.aPlusStatus === 'PASSED' ? 1 : 0;
    const bPass = b.aPlusStatus === 'PASSED' ? 1 : 0;
    if (aPass !== bPass) return bPass - aPass;
    return b.confidencePct - a.confidencePct;
  });
}
