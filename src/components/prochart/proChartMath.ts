import type {
  CandleBar,
  MarketMode,
  MoneyManagementPlan,
  PaperPortfolioSettings,
  PaperTrade,
} from '../../types/market';
import { computeATRSeries, type SeriesPoint } from '../../utils/technicalIndicators';
import type {
  DrawingAnchor,
  IndicatorInstance,
  IndicatorKind,
  MeasureMetrics,
  PriceAlertItem,
  RrBoxMetrics,
} from './proChartTypes';

export interface SupertrendPoint {
  time: number;
  value: number;
  direction: 'UP' | 'DOWN';
}

export interface IndicatorCatalogEntry {
  kind: IndicatorKind;
  name: string;
  shortName: string;
  category: 'overlay' | 'pane';
  description: string;
  defaults: Omit<IndicatorInstance, 'id'>;
}

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

export const INDICATOR_CATALOG: IndicatorCatalogEntry[] = [
  {
    kind: 'EMA',
    name: 'Exponential Moving Average (EMA)',
    shortName: 'EMA',
    category: 'overlay',
    description: 'Weighted moving average reacting quickly to recent price action. Add multiple periods (9, 21, 50, 200).',
    defaults: {
      kind: 'EMA',
      category: 'overlay',
      visible: true,
      period: 21,
      color: '#4B7BFF',
    },
  },
  {
    kind: 'SMA',
    name: 'Simple Moving Average (SMA)',
    shortName: 'SMA',
    category: 'overlay',
    description: 'Unweighted arithmetic average over the selected candle lookback.',
    defaults: {
      kind: 'SMA',
      category: 'overlay',
      visible: true,
      period: 50,
      color: '#F59E0B',
    },
  },
  {
    kind: 'BB',
    name: 'Bollinger Bands',
    shortName: 'BB',
    category: 'overlay',
    description: '20-period SMA with ±2σ volatility envelope bands.',
    defaults: {
      kind: 'BB',
      category: 'overlay',
      visible: true,
      period: 20,
      multiplier: 2,
      color: '#8B5CF6',
      color2: '#A78BFA',
    },
  },
  {
    kind: 'VWAP',
    name: 'VWAP (Volume Weighted Avg Price)',
    shortName: 'VWAP',
    category: 'overlay',
    description: 'Institutional cumulative volume-weighted benchmark price.',
    defaults: {
      kind: 'VWAP',
      category: 'overlay',
      visible: true,
      period: 1,
      color: '#F59E0B',
    },
  },
  {
    kind: 'SUPERTREND',
    name: 'Supertrend (ATR Trend Flip)',
    shortName: 'Supertrend',
    category: 'overlay',
    description: 'Dynamic Wilder ATR trailing trend band flipping green in uptrends and crimson in downtrends.',
    defaults: {
      kind: 'SUPERTREND',
      category: 'overlay',
      visible: true,
      period: 10,
      multiplier: 3,
      color: '#10B981',
      color2: '#F43F5E',
    },
  },
  {
    kind: 'VOLUME',
    name: 'Volume Histogram',
    shortName: 'Vol',
    category: 'pane',
    description: 'Color-coded candle volume bars in a dedicated resizable sub-pane.',
    defaults: {
      kind: 'VOLUME',
      category: 'pane',
      visible: true,
      period: 20,
      color: '#16A34A',
      color2: '#F43F5E',
    },
  },
  {
    kind: 'RSI',
    name: 'Relative Strength Index (RSI)',
    shortName: 'RSI',
    category: 'pane',
    description: 'Wilder-smoothed momentum oscillator (0–100) with 70/30 overbought/oversold bands.',
    defaults: {
      kind: 'RSI',
      category: 'pane',
      visible: true,
      period: 14,
      color: '#C65BF7',
    },
  },
  {
    kind: 'STOCH_RSI',
    name: 'Stochastic RSI (3,3,14,14)',
    shortName: 'Stoch RSI',
    category: 'pane',
    description: 'TradingView-accurate %K and %D Stochastic oscillator applied to Wilder RSI.',
    defaults: {
      kind: 'STOCH_RSI',
      category: 'pane',
      visible: true,
      period: 14,
      period2: 14,
      period3: 3,
      period4: 3,
      color: '#3B82F6',
      color2: '#F97316',
    },
  },
  {
    kind: 'MACD',
    name: 'MACD (12, 26, 9)',
    shortName: 'MACD',
    category: 'pane',
    description: 'Moving Average Convergence Divergence line, signal line, and momentum histogram.',
    defaults: {
      kind: 'MACD',
      category: 'pane',
      visible: true,
      period: 12,
      period2: 26,
      period3: 9,
      color: '#4B7BFF',
      color2: '#FF8E5B',
      color3: '#16A34A',
    },
  },
  {
    kind: 'ATR',
    name: 'Average True Range (ATR)',
    shortName: 'ATR',
    category: 'pane',
    description: 'Wilder RMA volatility range measure for stop-loss calibration.',
    defaults: {
      kind: 'ATR',
      category: 'pane',
      visible: true,
      period: 14,
      color: '#06B6D4',
    },
  },
  {
    kind: 'ADX',
    name: 'Directional Movement / ADX (14)',
    shortName: 'ADX',
    category: 'pane',
    description: 'Wilder ADX trend strength with +DI (green) and -DI (crimson) directional lines.',
    defaults: {
      kind: 'ADX',
      category: 'pane',
      visible: true,
      period: 14,
      color: '#F59E0B',
      color2: '#16A34A',
      color3: '#F43F5E',
    },
  },
];

export function createDefaultIndicators(): IndicatorInstance[] {
  return [
    {
      id: 'ind-ema-9',
      kind: 'EMA',
      category: 'overlay',
      visible: true,
      period: 9,
      color: '#FF8E5B',
    },
    {
      id: 'ind-ema-21',
      kind: 'EMA',
      category: 'overlay',
      visible: true,
      period: 21,
      color: '#4B7BFF',
    },
    {
      id: 'ind-vwap',
      kind: 'VWAP',
      category: 'overlay',
      visible: true,
      period: 1,
      color: '#F59E0B',
    },
    {
      id: 'ind-vol',
      kind: 'VOLUME',
      category: 'pane',
      visible: true,
      period: 20,
      color: '#16A34A',
      color2: '#F43F5E',
    },
  ];
}

export function formatIndicatorLabel(ind: IndicatorInstance): string {
  switch (ind.kind) {
    case 'EMA':
      return `EMA (${ind.period})`;
    case 'SMA':
      return `SMA (${ind.period})`;
    case 'BB':
      return `BB (${ind.period}, ${ind.multiplier ?? 2})`;
    case 'VWAP':
      return 'VWAP';
    case 'SUPERTREND':
      return `Supertrend (${ind.period}, ${ind.multiplier ?? 3})`;
    case 'VOLUME':
      return 'Volume';
    case 'RSI':
      return `RSI (${ind.period})`;
    case 'STOCH_RSI':
      return `Stoch RSI (${ind.period3 ?? 3},${ind.period4 ?? 3},${ind.period},${ind.period2 ?? 14})`;
    case 'MACD':
      return `MACD (${ind.period},${ind.period2 ?? 26},${ind.period3 ?? 9})`;
    case 'ATR':
      return `ATR (${ind.period})`;
    case 'ADX':
      return `ADX (${ind.period})`;
    case 'VPVR':
      return 'VPVR';
  }
}

/**
 * Exact Heikin Ashi OHLC transformation:
 * - HA Close = (O + H + L + C) / 4
 * - HA Open[0] = (O[0] + C[0]) / 2; HA Open[i] = (HA Open[i-1] + HA Close[i-1]) / 2
 * - HA High = max(H, HA Open, HA Close)
 * - HA Low  = min(L, HA Open, HA Close)
 */
export function computeHeikinAshi(candles: CandleBar[]): CandleBar[] {
  if (candles.length === 0) return [];
  const out: CandleBar[] = [];
  let prevOpen = (candles[0].open + candles[0].close) / 2;
  let prevClose = (candles[0].open + candles[0].high + candles[0].low + candles[0].close) / 4;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? prevOpen : (prevOpen + prevClose) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);

    out.push({
      ...c,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
    });
    prevOpen = haOpen;
    prevClose = haClose;
  }
  return out;
}

/**
 * Simple Moving Average (SMA) over closing prices.
 */
export function computeSMASeries(candles: CandleBar[], period = 20): SeriesPoint[] {
  if (period <= 0 || candles.length < period) return [];
  const out: SeriesPoint[] = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) {
      sum -= candles[i - period].close;
    }
    if (i >= period - 1) {
      out.push({ time: candles[i].time, value: sum / period });
    }
  }
  return out;
}

/**
 * Wilder ATR-based Supertrend indicator matching TradingView's `ta.supertrend(factor, atrPeriod)`.
 */
export function computeSupertrendSeries(
  candles: CandleBar[],
  period = 10,
  multiplier = 3
): SupertrendPoint[] {
  if (candles.length < period + 2 || period <= 0) return [];
  const atrSeries = computeATRSeries(candles, period);
  if (atrSeries.length === 0) return [];

  const atrByTime = new Map<number, number>();
  for (const pt of atrSeries) {
    atrByTime.set(pt.time, pt.value);
  }

  const out: SupertrendPoint[] = [];
  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevDir: 'UP' | 'DOWN' = 'UP';
  let initialized = false;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const atr = atrByTime.get(c.time);
    if (atr === undefined || !Number.isFinite(atr)) continue;

    const hl2 = (c.high + c.low) / 2;
    const basicUpper = hl2 + multiplier * atr;
    const basicLower = hl2 - multiplier * atr;

    if (!initialized) {
      prevFinalUpper = basicUpper;
      prevFinalLower = basicLower;
      prevDir = c.close >= hl2 ? 'UP' : 'DOWN';
      initialized = true;
      out.push({
        time: c.time,
        value: prevDir === 'UP' ? prevFinalLower : prevFinalUpper,
        direction: prevDir,
      });
      continue;
    }

    const prevClose = candles[i - 1].close;
    const finalUpper =
      basicUpper < prevFinalUpper || prevClose > prevFinalUpper ? basicUpper : prevFinalUpper;
    const finalLower =
      basicLower > prevFinalLower || prevClose < prevFinalLower ? basicLower : prevFinalLower;

    let dir: 'UP' | 'DOWN' = prevDir;
    if (prevDir === 'UP' && c.close < finalLower) {
      dir = 'DOWN';
    } else if (prevDir === 'DOWN' && c.close > finalUpper) {
      dir = 'UP';
    }

    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevDir = dir;

    out.push({
      time: c.time,
      value: dir === 'UP' ? finalLower : finalUpper,
      direction: dir,
    });
  }

  return out;
}

/**
 * Magnet Mode helper: snaps raw cursor price to the closest OHLC value on the nearest candle.
 */
export function snapPriceToCandleOhlc(price: number, candle: CandleBar | null | undefined): number {
  if (!candle || !Number.isFinite(price)) return price;
  const candidates = [candle.open, candle.high, candle.low, candle.close];
  let best = candidates[0];
  let bestDist = Math.abs(price - best);
  for (let i = 1; i < candidates.length; i++) {
    const d = Math.abs(price - candidates[i]);
    if (d < bestDist) {
      bestDist = d;
      best = candidates[i];
    }
  }
  return best;
}

/**
 * Computes exact Long/Short Position R:R Box metrics and auto-calculates position size
 * directly from the active Paper Lab Money Management Plan.
 */
export function computeRrBoxMetrics(params: {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  equityUsd: number;
  availableBalanceUsd: number;
  settings: PaperPortfolioSettings;
  activePlan: MoneyManagementPlan;
  marketMode: MarketMode;
}): RrBoxMetrics {
  const {
    side,
    entryPrice,
    stopLoss,
    takeProfit,
    equityUsd,
    availableBalanceUsd,
    settings,
    activePlan,
    marketMode,
  } = params;

  const safeEntry = Math.max(1e-8, entryPrice);
  const riskDist = Math.max(1e-8, side === 'LONG' ? safeEntry - stopLoss : stopLoss - safeEntry);
  const rewardDist = Math.max(1e-8, side === 'LONG' ? takeProfit - safeEntry : safeEntry - takeProfit);

  const riskPct = (riskDist / safeEntry) * 100;
  const rewardPct = (rewardDist / safeEntry) * 100;
  const rrRatio = rewardDist / riskDist;

  const safeEquity = Math.max(100, equityUsd);
  const leverage =
    marketMode === 'spot'
      ? 1
      : Math.max(1, Math.min(activePlan.maxLeverageCap || 20, settings.leverage || 5));

  const targetRiskUsd =
    activePlan.riskSizingMode === 'FIXED_USD' && activePlan.fixedRiskUsd && activePlan.fixedRiskUsd > 0
      ? Math.min(safeEquity * 0.25, Math.max(5, activePlan.fixedRiskUsd))
      : safeEquity * (Math.max(0.25, Math.min(10, activePlan.riskPerTradePct || settings.riskPerTradePct || 1.5)) / 100);

  const riskFrac = Math.max(0.001, riskDist / safeEntry);
  const rawNotional = targetRiskUsd / riskFrac;
  const maxAllowedNotional = Math.max(10, availableBalanceUsd * 0.95) * leverage;
  const positionNotionalUsd = Math.max(10, Math.min(rawNotional, maxAllowedNotional));
  const marginUsd = positionNotionalUsd / leverage;
  const coinQty = positionNotionalUsd / safeEntry;

  const projectedLossUsd = coinQty * riskDist;
  const projectedProfitUsd = coinQty * rewardDist;

  return {
    riskPct,
    rewardPct,
    rrRatio,
    dollarRiskUsd: projectedLossUsd,
    positionNotionalUsd,
    marginUsd,
    coinQty,
    projectedProfitUsd,
    projectedLossUsd,
    leverage,
  };
}

/**
 * Computes Price & Date Range Measure Tool statistics ($ change, % change, bar count, elapsed time).
 */
export function computeMeasureMetrics(
  p1: DrawingAnchor,
  p2: DrawingAnchor,
  intervalSec: number
): MeasureMetrics {
  const priceDelta = p2.price - p1.price;
  const priceDeltaPct = p1.price > 0 ? (priceDelta / p1.price) * 100 : 0;
  const elapsedSec = Math.abs(p2.time - p1.time);
  const barCount = Math.max(0, Math.round(elapsedSec / Math.max(1, intervalSec)));

  let elapsedLabel = '0m';
  if (elapsedSec >= 86400) {
    const days = Math.floor(elapsedSec / 86400);
    const hrs = Math.floor((elapsedSec % 86400) / 3600);
    elapsedLabel = hrs > 0 ? `${days}d ${hrs}h` : `${days}d`;
  } else if (elapsedSec >= 3600) {
    const hrs = Math.floor(elapsedSec / 3600);
    const mins = Math.floor((elapsedSec % 3600) / 60);
    elapsedLabel = mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  } else {
    const mins = Math.max(1, Math.round(elapsedSec / 60));
    elapsedLabel = `${mins}m`;
  }

  return {
    priceDelta,
    priceDeltaPct,
    barCount,
    elapsedSec,
    elapsedLabel,
  };
}

/**
 * Computes exact projected USD profit/loss if a trade's remaining quantity exits at `targetPrice`.
 */
export function computeProjectedPnlUsd(trade: PaperTrade, targetPrice: number): number {
  const basis = trade.avgEntryPrice > 0 ? trade.avgEntryPrice : trade.entryPrice;
  const qty = trade.remainingQty > 0 ? trade.remainingQty : trade.initialQty;
  if (basis <= 0 || qty <= 0 || !Number.isFinite(targetPrice)) return 0;
  return trade.direction === 'LONG'
    ? (targetPrice - basis) * qty
    : (basis - targetPrice) * qty;
}

/**
 * Computes live floating R-multiple for an active trade at `livePrice`.
 */
export function computeLiveRMultiple(trade: PaperTrade, livePrice: number): number {
  const risk = Math.max(1e-6, trade.initialRiskUsd);
  const floating = computeProjectedPnlUsd(trade, livePrice);
  return floating / risk;
}

/**
 * Formats remaining time until current candle closes (e.g. "04:19" or "01:12:08" or "2d 04h").
 */
export function formatCandleCountdown(closeTimeMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((closeTimeMs - nowMs) / 1000));
  if (diffSec >= 86400) {
    const d = Math.floor(diffSec / 86400);
    const h = Math.floor((diffSec % 86400) / 3600);
    return `${d}d ${String(h).padStart(2, '0')}h`;
  }
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Evaluates active on-chart price alerts against previous and latest tick prices.
 */
export function evaluatePriceAlerts(
  alerts: PriceAlertItem[],
  prevPrice: number,
  livePrice: number,
  nowMs = Date.now()
): { triggered: PriceAlertItem[]; nextAlerts: PriceAlertItem[] } {
  if (!Number.isFinite(livePrice) || livePrice <= 0 || !Number.isFinite(prevPrice) || prevPrice <= 0) {
    return { triggered: [], nextAlerts: alerts };
  }

  const triggered: PriceAlertItem[] = [];
  const nextAlerts = alerts.map((al) => {
    if (al.triggered) return al;
    const crossedUp = prevPrice < al.price && livePrice >= al.price;
    const crossedDown = prevPrice > al.price && livePrice <= al.price;
    const hit =
      al.condition === 'CROSS_ABOVE'
        ? crossedUp || livePrice >= al.price && prevPrice <= al.price
        : al.condition === 'CROSS_BELOW'
          ? crossedDown || livePrice <= al.price && prevPrice >= al.price
          : crossedUp || crossedDown;

    if (hit) {
      const fired: PriceAlertItem = { ...al, triggered: true, triggeredAt: nowMs };
      triggered.push(fired);
      return fired;
    }
    return al;
  });

  return { triggered, nextAlerts };
}
