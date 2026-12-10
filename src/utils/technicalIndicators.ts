import type {
  AnalyticalZones,
  CandleBar,
  IndicatorReading,
  KeyLevelZone,
  MarketRegimeInfo,
  MarketRegimeType,
  SignalVerdict,
  TechnicalAnalysisReport,
  TimeframeTrend,
  TrendBias,
  WhaleWall,
} from '../types/market';
import { formatPrice, formatSignedPct } from './format';

export interface SeriesPoint {
  time: number;
  value: number;
}

export interface BollingerPoint {
  time: number;
  upper: number;
  middle: number;
  lower: number;
  bandwidthPct: number;
}

export interface MacdPoint {
  time: number;
  macd: number;
  signal: number;
  histogram: number;
}

export interface AdxPoint {
  time: number;
  adx: number;
  plusDi: number;
  minusDi: number;
}

export interface StochRsiPoint {
  time: number;
  k: number;
  d: number;
}

/**
 * Exponential Moving Average (EMA) over closing prices.
 * Returns aligned array where entries before `period - 1` are null.
 */
export function computeEMAValues(values: number[], period: number): Array<number | null> {
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return result;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    if (!Number.isFinite(values[i])) return result;
    sum += values[i];
  }
  let prevEma = sum / period;
  result[period - 1] = prevEma;

  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    if (!Number.isFinite(values[i])) {
      result[i] = null;
      continue;
    }
    prevEma = values[i] * k + prevEma * (1 - k);
    result[i] = prevEma;
  }
  return result;
}

export function computeEMASeries(candles: CandleBar[], period: number): SeriesPoint[] {
  const closes = candles.map((c) => c.close);
  const emaVals = computeEMAValues(closes, period);
  const out: SeriesPoint[] = [];
  for (let i = 0; i < candles.length; i++) {
    const v = emaVals[i];
    if (v !== null && Number.isFinite(v)) {
      out.push({ time: candles[i].time, value: v });
    }
  }
  return out;
}

/**
 * Wilder's Relative Strength Index (RSI 14) using exact Wilder's Smoothing (RMA),
 * matching TradingView PineScript `ta.rsi(close, 14)`.
 */
export function computeRSISeries(candles: CandleBar[], period = 14): SeriesPoint[] {
  if (candles.length <= period || period <= 0) return [];
  const out: SeriesPoint[] = [];

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (!Number.isFinite(diff)) return [];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  const calcRsi = (g: number, l: number) => {
    if (l === 0) return g === 0 ? 50 : 100;
    if (g === 0) return 0;
    const rs = g / l;
    return 100 - 100 / (1 + rs);
  };

  out.push({ time: candles[period].time, value: calcRsi(avgGain, avgLoss) });

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (!Number.isFinite(diff)) continue;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out.push({ time: candles[i].time, value: calcRsi(avgGain, avgLoss) });
  }

  return out;
}

/**
 * Wilder's Average True Range (ATR) series using exact Wilder's RMA of True Range,
 * matching TradingView PineScript `ta.atr(period)` (`ta.rma(ta.tr(true), period)`).
 */
export function computeATRSeries(candles: CandleBar[], period = 14): SeriesPoint[] {
  if (candles.length < period || period <= 0) return [];
  const trs: number[] = new Array(candles.length);

  trs[0] = Math.max(0, candles[0].high - candles[0].low);
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    trs[i] = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
  }

  let sum = 0;
  for (let i = 0; i < period; i++) {
    if (!Number.isFinite(trs[i])) return [];
    sum += trs[i];
  }

  let atr = sum / period;
  const out: SeriesPoint[] = [{ time: candles[period - 1].time, value: atr }];

  for (let i = period; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out.push({ time: candles[i].time, value: atr });
  }

  return out;
}

export function computeATRNullable(candles: CandleBar[], period = 14): number | null {
  const series = computeATRSeries(candles, period);
  return series.length > 0 ? series[series.length - 1].value : null;
}

/**
 * MACD (12, 26, 9) calculation.
 */
export function computeMACDSeries(
  candles: CandleBar[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): MacdPoint[] {
  if (candles.length < slowPeriod + signalPeriod - 1) return [];
  const closes = candles.map((c) => c.close);
  const fast = computeEMAValues(closes, fastPeriod);
  const slow = computeEMAValues(closes, slowPeriod);

  const macdLine: number[] = [];
  const macdIndices: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    if (fast[i] !== null && slow[i] !== null) {
      macdLine.push(fast[i]! - slow[i]!);
      macdIndices.push(i);
    }
  }

  const signalLine = computeEMAValues(macdLine, signalPeriod);
  const out: MacdPoint[] = [];

  for (let j = 0; j < macdLine.length; j++) {
    const sig = signalLine[j];
    if (sig !== null) {
      const idx = macdIndices[j];
      out.push({
        time: candles[idx].time,
        macd: macdLine[j],
        signal: sig,
        histogram: macdLine[j] - sig,
      });
    }
  }

  return out;
}

/**
 * Bollinger Bands (20, 2) with bandwidth % for squeeze detection.
 */
export function computeBollingerSeries(
  candles: CandleBar[],
  period = 20,
  stdDevMult = 2
): BollingerPoint[] {
  if (candles.length < period) return [];
  const out: BollingerPoint[] = [];

  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sum += candles[j].close;
    }
    const mean = sum / period;

    let sqDiffSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = candles[j].close - mean;
      sqDiffSum += d * d;
    }
    const stdDev = Math.sqrt(sqDiffSum / period);
    const upper = mean + stdDevMult * stdDev;
    const lower = mean - stdDevMult * stdDev;
    const bandwidthPct = mean > 0 ? ((upper - lower) / mean) * 100 : 0;

    out.push({
      time: candles[i].time,
      upper,
      middle: mean,
      lower,
      bandwidthPct,
    });
  }

  return out;
}

/**
 * Session VWAP using typical price (H+L+C)/3, resetting at UTC 00:00 daily session boundary
 * to match TradingView Session VWAP.
 */
export function computeVWAPSeries(candles: CandleBar[]): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  let cumPV = 0;
  let cumVol = 0;
  let currentDayKey: number | null = null;

  for (const c of candles) {
    const timeSec = c.time > 1e11 ? Math.floor(c.time / 1000) : c.time;
    const dayKey = Math.floor(timeSec / 86_400);
    if (currentDayKey !== null && dayKey !== currentDayKey) {
      cumPV = 0;
      cumVol = 0;
    }
    currentDayKey = dayKey;

    const typical = (c.high + c.low + c.close) / 3;
    cumPV += typical * c.volume;
    cumVol += c.volume;
    const vwap = cumVol > 0 ? cumPV / cumVol : typical;
    out.push({ time: c.time, value: vwap });
  }

  return out;
}

export interface SupertrendPoint {
  time: number;
  value: number;
  direction: 1 | -1; // 1 = bullish (green, support below price), -1 = bearish (red, resistance above price)
}

/**
 * TradingView-parity Supertrend indicator using Wilder's ATR.
 */
export function computeSupertrendSeries(
  candles: CandleBar[],
  period = 10,
  multiplier = 3
): SupertrendPoint[] {
  const atrSeries = computeATRSeries(candles, period);
  if (atrSeries.length === 0) return [];

  const atrByTime = new Map<number, number>();
  for (const p of atrSeries) atrByTime.set(p.time, p.value);

  const out: SupertrendPoint[] = [];
  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevDirection: 1 | -1 = 1;
  let prevClose = 0;
  let initialized = false;

  for (const c of candles) {
    const atr = atrByTime.get(c.time);
    if (atr === undefined) {
      prevClose = c.close;
      continue;
    }

    const hl2 = (c.high + c.low) / 2;
    const basicUpper = hl2 + multiplier * atr;
    const basicLower = hl2 - multiplier * atr;

    if (!initialized) {
      prevFinalUpper = basicUpper;
      prevFinalLower = basicLower;
      prevDirection = c.close >= hl2 ? 1 : -1;
      initialized = true;
      prevClose = c.close;
      out.push({
        time: c.time,
        value: prevDirection === 1 ? prevFinalLower : prevFinalUpper,
        direction: prevDirection,
      });
      continue;
    }

    const finalUpper =
      basicUpper < prevFinalUpper || prevClose > prevFinalUpper ? basicUpper : prevFinalUpper;
    const finalLower =
      basicLower > prevFinalLower || prevClose < prevFinalLower ? basicLower : prevFinalLower;

    let direction: 1 | -1 = prevDirection;
    if (prevDirection === -1 && c.close > finalUpper) {
      direction = 1;
    } else if (prevDirection === 1 && c.close < finalLower) {
      direction = -1;
    }

    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevDirection = direction;
    prevClose = c.close;

    out.push({
      time: c.time,
      value: direction === 1 ? finalLower : finalUpper,
      direction,
    });
  }

  return out;
}

/**
 * Current candle volume divided by trailing 20-period SMA volume.
 */
export function computeVolumeSpikeRatioNullable(
  candles: CandleBar[],
  period = 20
): number | null {
  if (candles.length < period + 1) return null;
  const currentVol = candles[candles.length - 1].volume;
  if (!Number.isFinite(currentVol)) return null;
  let sum = 0;
  for (let i = candles.length - period - 1; i < candles.length - 1; i++) {
    sum += candles[i].volume;
  }
  const avg = sum / period;
  if (!Number.isFinite(avg) || avg <= 0) return null;
  return currentVol / avg;
}

export function computeVolumeSpikeRatio(candles: CandleBar[], period = 20): number {
  return computeVolumeSpikeRatioNullable(candles, period) ?? 1;
}

/**
 * Wilder-smoothed Average Directional Index (ADX 14) with +DI and -DI,
 * matching TradingView PineScript `ta.dmi(14, 14)`.
 */
export function computeADXSeries(candles: CandleBar[], period = 14): AdxPoint[] {
  if (candles.length < period * 2 || period <= 0) return [];

  const trList: number[] = [];
  const plusDmList: number[] = [];
  const minusDmList: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;

    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );

    if (!Number.isFinite(tr) || !Number.isFinite(plusDm) || !Number.isFinite(minusDm)) {
      return [];
    }
    trList.push(tr);
    plusDmList.push(plusDm);
    minusDmList.push(minusDm);
  }

  if (trList.length < period * 2 - 1) return [];

  let smoothTr = 0;
  let smoothPlusDm = 0;
  let smoothMinusDm = 0;
  for (let i = 0; i < period; i++) {
    smoothTr += trList[i];
    smoothPlusDm += plusDmList[i];
    smoothMinusDm += minusDmList[i];
  }

  const dxValues: Array<{ time: number; dx: number; plusDi: number; minusDi: number }> = [];

  const pushDx = (candleIdx: number, trVal: number, pDm: number, mDm: number) => {
    const plusDi = trVal > 0 ? (100 * pDm) / trVal : 0;
    const minusDi = trVal > 0 ? (100 * mDm) / trVal : 0;
    const diSum = plusDi + minusDi;
    const dx = diSum > 0 ? (100 * Math.abs(plusDi - minusDi)) / diSum : 0;
    dxValues.push({ time: candles[candleIdx].time, dx, plusDi, minusDi });
  };

  // trList[period - 1] corresponds to candles[period]
  pushDx(period, smoothTr, smoothPlusDm, smoothMinusDm);

  for (let i = period; i < trList.length; i++) {
    smoothTr = smoothTr - smoothTr / period + trList[i];
    smoothPlusDm = smoothPlusDm - smoothPlusDm / period + plusDmList[i];
    smoothMinusDm = smoothMinusDm - smoothMinusDm / period + minusDmList[i];
    pushDx(i + 1, smoothTr, smoothPlusDm, smoothMinusDm);
  }

  if (dxValues.length < period) return [];

  let dxSum = 0;
  for (let i = 0; i < period; i++) {
    dxSum += dxValues[i].dx;
  }
  let adx = dxSum / period;

  const out: AdxPoint[] = [
    {
      time: dxValues[period - 1].time,
      adx,
      plusDi: dxValues[period - 1].plusDi,
      minusDi: dxValues[period - 1].minusDi,
    },
  ];

  for (let i = period; i < dxValues.length; i++) {
    adx = (adx * (period - 1) + dxValues[i].dx) / period;
    out.push({
      time: dxValues[i].time,
      adx,
      plusDi: dxValues[i].plusDi,
      minusDi: dxValues[i].minusDi,
    });
  }

  return out;
}

/**
 * Classifies current symbol regime from Wilder ADX(14) (+DI/-DI) and Bollinger Bandwidth (20,2):
 * TRENDING_UP, TRENDING_DOWN, RANGING_CHOP (ADX < 20), or VOLATILITY_SQUEEZE.
 */
export function classifyMarketRegime(candles: CandleBar[]): MarketRegimeInfo {
  const adxSeries = computeADXSeries(candles, 14);
  const bbSeries = computeBollingerSeries(candles, 20, 2);
  const latestAdx = adxSeries.at(-1);
  const latestBb = bbSeries.at(-1);

  const adx14 = latestAdx?.adx ?? 18;
  const plusDi = latestAdx?.plusDi ?? 20;
  const minusDi = latestAdx?.minusDi ?? 20;
  const bbBandwidthPct = latestBb?.bandwidthPct ?? 3.0;
  const avgBandwidthPct =
    bbSeries.length > 0
      ? bbSeries.slice(-20).reduce((acc, b) => acc + b.bandwidthPct, 0) /
        Math.min(20, bbSeries.length)
      : bbBandwidthPct;

  const isSqueeze =
    latestBb !== undefined &&
    bbBandwidthPct > 0 &&
    bbBandwidthPct < avgBandwidthPct * 0.78 &&
    bbBandwidthPct < 2.8 &&
    adx14 < 25;

  let regime: MarketRegimeType;
  let label: string;
  let detail: string;

  if (isSqueeze) {
    regime = 'VOLATILITY_SQUEEZE';
    label = 'Volatility Squeeze';
    detail = `BB width compressed to ${bbBandwidthPct.toFixed(2)}% (avg ${avgBandwidthPct.toFixed(2)}%) · ADX ${adx14.toFixed(1)}`;
  } else if (adx14 < 20) {
    regime = 'RANGING_CHOP';
    label = 'Ranging / Chop';
    detail = `ADX ${adx14.toFixed(1)} (<20) indicates weak directional trend — breakout & trend trades blocked`;
  } else if (plusDi >= minusDi) {
    regime = 'TRENDING_UP';
    label = adx14 >= 30 ? 'Strong Uptrend' : 'Trending Up';
    detail = `ADX ${adx14.toFixed(1)} (+DI ${plusDi.toFixed(1)} > -DI ${minusDi.toFixed(1)})`;
  } else {
    regime = 'TRENDING_DOWN';
    label = adx14 >= 30 ? 'Strong Downtrend' : 'Trending Down';
    detail = `ADX ${adx14.toFixed(1)} (-DI ${minusDi.toFixed(1)} > +DI ${plusDi.toFixed(1)})`;
  }

  return {
    regime,
    adx14,
    plusDi,
    minusDi,
    bbBandwidthPct,
    avgBandwidthPct,
    label,
    detail,
  };
}

/**
 * TradingView-accurate Stochastic RSI:
 * Wilder RSI(rsiPeriod) -> rolling stochPeriod min/max [0..100] -> SMA(kPeriod) for %K -> SMA(dPeriod) for %D.
 * Defaults match TradingView (3, 3, 14, 14).
 */
export function computeStochRSISeries(
  candles: CandleBar[],
  rsiPeriod = 14,
  stochPeriod = 14,
  kPeriod = 3,
  dPeriod = 3
): StochRsiPoint[] {
  if (rsiPeriod <= 0 || stochPeriod <= 0 || kPeriod <= 0 || dPeriod <= 0) return [];
  const rsiSeries = computeRSISeries(candles, rsiPeriod);
  if (rsiSeries.length < stochPeriod + kPeriod + dPeriod - 2) return [];

  const rawStoch: Array<{ time: number; value: number }> = [];
  for (let i = stochPeriod - 1; i < rsiSeries.length; i++) {
    let minRsi = Infinity;
    let maxRsi = -Infinity;
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      const v = rsiSeries[j].value;
      if (v < minRsi) minRsi = v;
      if (v > maxRsi) maxRsi = v;
    }
    const curRsi = rsiSeries[i].value;
    const span = maxRsi - minRsi;
    const stoch =
      span > 1e-9
        ? ((curRsi - minRsi) / span) * 100
        : curRsi >= 70
          ? 100
          : curRsi <= 30
            ? 0
            : 50;
    rawStoch.push({
      time: rsiSeries[i].time,
      value: Math.max(0, Math.min(100, stoch)),
    });
  }

  if (rawStoch.length < kPeriod) return [];

  const kSeries: Array<{ time: number; k: number }> = [];
  for (let i = kPeriod - 1; i < rawStoch.length; i++) {
    let sum = 0;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      sum += rawStoch[j].value;
    }
    kSeries.push({ time: rawStoch[i].time, k: sum / kPeriod });
  }

  if (kSeries.length < dPeriod) return [];

  const out: StochRsiPoint[] = [];
  for (let i = dPeriod - 1; i < kSeries.length; i++) {
    let sum = 0;
    for (let j = i - dPeriod + 1; j <= i; j++) {
      sum += kSeries[j].k;
    }
    out.push({
      time: kSeries[i].time,
      k: kSeries[i].k,
      d: sum / dPeriod,
    });
  }

  return out;
}

/**
 * Filters out ephemeral / spoofed order book walls, keeping only walls that have
 * persisted in the live order book for at least `minAgeSec` seconds (default 10s).
 */
export function filterPersistedWhaleWalls(
  whaleWalls: WhaleWall[],
  minAgeSec = 10
): WhaleWall[] {
  return whaleWalls.filter((w) => Number.isFinite(w.ageSec) && w.ageSec >= minAgeSec);
}

/**
 * Detects closest Support & Resistance pivot swing highs/lows from recent candles,
 * optionally blending active Whale Walls from the order book.
 */
export function detectSupportResistance(
  candles: CandleBar[],
  currentPrice: number,
  whaleWalls: WhaleWall[] = []
): KeyLevelZone[] {
  if (candles.length < 10 || currentPrice <= 0) return [];

  const pivotHighs: number[] = [];
  const pivotLows: number[] = [];
  const lookback = 3;

  for (let i = lookback; i < candles.length - lookback; i++) {
    const high = candles[i].high;
    const low = candles[i].low;
    let isPivotHigh = true;
    let isPivotLow = true;

    for (let k = 1; k <= lookback; k++) {
      if (candles[i - k].high >= high || candles[i + k].high > high) {
        isPivotHigh = false;
      }
      if (candles[i - k].low <= low || candles[i + k].low < low) {
        isPivotLow = false;
      }
    }

    if (isPivotHigh && high > currentPrice * 1.001) pivotHighs.push(high);
    if (isPivotLow && low < currentPrice * 0.999) pivotLows.push(low);
  }

  // Fallback to recent rolling high/low if price is at fresh extreme
  const recentSlice = candles.slice(-40);
  const recentHigh = Math.max(...recentSlice.map((c) => c.high));
  const recentLow = Math.min(...recentSlice.map((c) => c.low));
  if (pivotHighs.length === 0 && recentHigh > currentPrice) pivotHighs.push(recentHigh);
  if (pivotLows.length === 0 && recentLow < currentPrice) pivotLows.push(recentLow);

  const clusterLevels = (levels: number[], ascending: boolean): number[] => {
    const sorted = [...levels].sort((a, b) => (ascending ? a - b : b - a));
    const merged: number[] = [];
    for (const lvl of sorted) {
      if (merged.every((m) => Math.abs(m - lvl) / currentPrice > 0.005)) {
        merged.push(lvl);
      }
      if (merged.length >= 2) break;
    }
    return merged;
  };

  const resistances = clusterLevels(pivotHighs, true);
  const supports = clusterLevels(pivotLows, false);

  const zones: KeyLevelZone[] = [];

  resistances.forEach((price, idx) => {
    zones.push({
      type: 'resistance',
      label: idx === 0 ? 'R1 Immediate Resistance' : 'R2 Major Resistance',
      price,
      distancePct: ((price - currentPrice) / currentPrice) * 100,
    });
  });

  supports.forEach((price, idx) => {
    zones.push({
      type: 'support',
      label: idx === 0 ? 'S1 Immediate Support' : 'S2 Major Support',
      price,
      distancePct: ((price - currentPrice) / currentPrice) * 100,
    });
  });

  // Include top persisted Whale Wall (>= 10s age anti-spoofing filter) on bid/ask if present
  const persistedWalls = filterPersistedWhaleWalls(whaleWalls, 10);
  const topBidWall = persistedWalls.find((w) => w.side === 'bid');
  const topAskWall = persistedWalls.find((w) => w.side === 'ask');

  if (topAskWall) {
    zones.push({
      type: 'whale_ask',
      label: `Whale Ask Wall (${topAskWall.multipleOfAvg.toFixed(1)}x)`,
      price: topAskWall.price,
      distancePct: ((topAskWall.price - currentPrice) / currentPrice) * 100,
    });
  }

  if (topBidWall) {
    zones.push({
      type: 'whale_bid',
      label: `Whale Bid Wall (${topBidWall.multipleOfAvg.toFixed(1)}x)`,
      price: topBidWall.price,
      distancePct: ((topBidWall.price - currentPrice) / currentPrice) * 100,
    });
  }

  return zones.sort((a, b) => b.price - a.price);
}

/**
 * Evaluates a single timeframe's bias from EMA alignment, RSI, and MACD histogram.
 */
export function evaluateTimeframeTrend(
  interval: '15m' | '1h' | '4h',
  candles: CandleBar[]
): TimeframeTrend {
  if (candles.length < 35) {
    return { interval, bias: 'neutral', rsi: 50, macdHist: 0, emaAlignment: 'Insufficient data' };
  }

  const closes = candles.map((c) => c.close);
  const price = closes[closes.length - 1];
  const ema9 = computeEMAValues(closes, 9).at(-1) ?? price;
  const ema21 = computeEMAValues(closes, 21).at(-1) ?? price;
  const ema50 = computeEMAValues(closes, 50).at(-1) ?? ema21;

  const rsiSeries = computeRSISeries(candles, 14);
  const rsi = rsiSeries.at(-1)?.value ?? 50;

  const macdSeries = computeMACDSeries(candles, 12, 26, 9);
  const macdHist = macdSeries.at(-1)?.histogram ?? 0;

  let score = 0;
  if (price > ema9 && ema9 > ema21) score += 2;
  else if (price < ema9 && ema9 < ema21) score -= 2;

  if (ema21 > ema50) score += 1;
  else if (ema21 < ema50) score -= 1;

  if (macdHist > 0) score += 1;
  else if (macdHist < 0) score -= 1;

  if (rsi > 55 && rsi < 75) score += 1;
  else if (rsi < 45 && rsi > 25) score -= 1;

  const bias: TrendBias = score >= 2 ? 'bullish' : score <= -2 ? 'bearish' : 'neutral';
  const emaAlignment =
    ema9 > ema21 && ema21 > ema50
      ? 'Bullish Stack'
      : ema9 < ema21 && ema21 < ema50
        ? 'Bearish Stack'
        : 'Mixed EMAs';

  return { interval, bias, rsi, macdHist, emaAlignment };
}

export function scoreToVerdict(score: number): SignalVerdict {
  if (score >= 45) return 'STRONG BUY';
  if (score >= 16) return 'BUY';
  if (score <= -45) return 'STRONG SELL';
  if (score <= -16) return 'SELL';
  return 'NEUTRAL';
}

/**
 * Generates a full multi-timeframe quantitative Technical Analysis report
 * using 15m, 1h, and 4h candles + live order book bid pressure & whale walls.
 */
export function buildTechnicalAnalysisReport(params: {
  symbol: string;
  candles15m: CandleBar[];
  candles1h: CandleBar[];
  candles4h: CandleBar[];
  bidPressurePct?: number;
  whaleWalls?: WhaleWall[];
  isFallbackData?: boolean;
  now?: number;
}): TechnicalAnalysisReport {
  const {
    symbol,
    candles15m,
    candles1h,
    candles4h,
    bidPressurePct,
    whaleWalls = [],
    isFallbackData = false,
    now = Date.now(),
  } = params;

  const primaryCandles = candles1h.length >= 35 ? candles1h : candles15m;
  const price = primaryCandles.at(-1)?.close ?? 0;
  const closes = primaryCandles.map((c) => c.close);

  const ema9Raw = computeEMAValues(closes, 9).at(-1) ?? null;
  const ema21Raw = computeEMAValues(closes, 21).at(-1) ?? null;
  const ema50Raw = computeEMAValues(closes, 50).at(-1) ?? null;
  const ema200Raw = computeEMAValues(closes, 200).at(-1) ?? null;
  const atr14Raw = computeATRNullable(primaryCandles, 14);
  const vwapRaw = computeVWAPSeries(primaryCandles).at(-1)?.value ?? null;

  const ema9 = ema9Raw ?? price;
  const ema21 = ema21Raw ?? price;
  const ema50 = ema50Raw ?? ema21;
  const ema200 = ema200Raw ?? ema50;

  const rsiSeries = computeRSISeries(primaryCandles, 14);
  const rsiRaw = rsiSeries.at(-1)?.value ?? null;
  const rsi = rsiRaw ?? 50;

  const macdSeries = computeMACDSeries(primaryCandles, 12, 26, 9);
  const latestMacd = macdSeries.at(-1);
  const prevMacd = macdSeries.at(-2);

  const bbSeries = computeBollingerSeries(primaryCandles, 20, 2);
  const latestBB = bbSeries.at(-1);
  const avgBandwidth =
    bbSeries.length > 0
      ? bbSeries.slice(-20).reduce((acc, b) => acc + b.bandwidthPct, 0) /
        Math.min(20, bbSeries.length)
      : 3;

  const volSpikeRatio = computeVolumeSpikeRatio(primaryCandles, 20);

  const tf15m = evaluateTimeframeTrend('15m', candles15m);
  const tf1h = evaluateTimeframeTrend('1h', candles1h);
  const tf4h = evaluateTimeframeTrend('4h', candles4h);
  const timeframes: TimeframeTrend[] = [tf15m, tf1h, tf4h];

  // Weighted composite scoring (-100 to +100)
  let score = 0;

  // 1. RSI (14) — weight ±18
  let rsiBias: TrendBias = 'neutral';
  let rsiDetail = 'Neutral momentum';
  if (rsi <= 30) {
    score += 18;
    rsiBias = 'bullish';
    rsiDetail = 'Oversold rebound zone';
  } else if (rsi >= 70) {
    score -= 16;
    rsiBias = 'bearish';
    rsiDetail = 'Overbought exhaustion risk';
  } else if (rsi >= 54) {
    score += 10;
    rsiBias = 'bullish';
    rsiDetail = 'Healthy upward momentum';
  } else if (rsi <= 46) {
    score -= 10;
    rsiBias = 'bearish';
    rsiDetail = 'Weak downward momentum';
  }

  // 2. MACD (12, 26, 9) — weight ±22
  let macdBias: TrendBias = 'neutral';
  let macdDetail = 'Flat signal convergence';
  if (latestMacd) {
    const bullishCross =
      prevMacd && prevMacd.macd <= prevMacd.signal && latestMacd.macd > latestMacd.signal;
    const bearishCross =
      prevMacd && prevMacd.macd >= prevMacd.signal && latestMacd.macd < latestMacd.signal;

    if (bullishCross) {
      score += 22;
      macdBias = 'bullish';
      macdDetail = 'Fresh bullish crossover';
    } else if (bearishCross) {
      score -= 22;
      macdBias = 'bearish';
      macdDetail = 'Fresh bearish crossover';
    } else if (latestMacd.histogram > 0) {
      score += 14;
      macdBias = 'bullish';
      macdDetail =
        prevMacd && latestMacd.histogram > prevMacd.histogram
          ? 'Expanding bullish momentum'
          : 'Positive histogram';
    } else if (latestMacd.histogram < 0) {
      score -= 14;
      macdBias = 'bearish';
      macdDetail =
        prevMacd && latestMacd.histogram < prevMacd.histogram
          ? 'Accelerating bearish momentum'
          : 'Negative histogram';
    }
  }

  // 3. EMA Trend Stack (9 / 21 / 50 / 200) — weight ±25
  let emaBias: TrendBias = 'neutral';
  let emaDetail = 'Consolidating around EMAs';
  const distEma50Pct = ema50 > 0 ? ((price - ema50) / ema50) * 100 : 0;
  if (price > ema9 && ema9 > ema21 && ema21 > ema50) {
    score += ema50 >= ema200 ? 25 : 18;
    emaBias = 'bullish';
    emaDetail = ema50 >= ema200 ? 'Golden alignment (9>21>50>200)' : 'Short-term bullish stack';
  } else if (price < ema9 && ema9 < ema21 && ema21 < ema50) {
    score -= ema50 <= ema200 ? 25 : 18;
    emaBias = 'bearish';
    emaDetail = ema50 <= ema200 ? 'Death alignment (9<21<50<200)' : 'Short-term bearish stack';
  } else if (price > ema21) {
    score += 8;
    emaBias = 'bullish';
    emaDetail = `Above EMA21 (${formatSignedPct(distEma50Pct, 1)} vs EMA50)`;
  } else if (price < ema21) {
    score -= 8;
    emaBias = 'bearish';
    emaDetail = `Below EMA21 (${formatSignedPct(distEma50Pct, 1)} vs EMA50)`;
  }

  // 4. Bollinger Bands (20, 2) — weight ±12
  let bbBias: TrendBias = 'neutral';
  let bbDetail = 'Mid-band equilibrium';
  let bbValueText = 'Normal';
  const isBbSqueeze = Boolean(
    latestBB && latestBB.bandwidthPct < avgBandwidth * 0.78 && latestBB.bandwidthPct < 3.5
  );
  if (latestBB) {
    bbValueText = `${latestBB.bandwidthPct.toFixed(1)}% BW`;
    if (isBbSqueeze) {
      bbDetail = 'Volatility squeeze — breakout pending';
    } else if (price >= latestBB.upper * 0.997) {
      bbBias = 'bullish';
      score += 8;
      bbDetail = 'Upper band breakout pressure';
    } else if (price <= latestBB.lower * 1.003) {
      bbBias = 'bullish';
      score += 6;
      bbDetail = 'Lower band mean-reversion touch';
    } else if (price > latestBB.middle) {
      bbBias = 'bullish';
      score += 5;
      bbDetail = 'Trading in upper channel';
    } else {
      bbBias = 'bearish';
      score -= 5;
      bbDetail = 'Trading in lower channel';
    }
  }

  // 5. Volume Spike Ratio — weight ±10 (amplifies directional candle)
  const lastCandle = primaryCandles.at(-1);
  const candleUp = lastCandle ? lastCandle.close >= lastCandle.open : true;
  let volBias: TrendBias = 'neutral';
  let volDetail = 'Normal participation';
  if (volSpikeRatio >= 1.8) {
    volBias = candleUp ? 'bullish' : 'bearish';
    score += candleUp ? 10 : -10;
    volDetail = candleUp ? 'High-volume buyer expansion' : 'High-volume distribution';
  } else if (volSpikeRatio <= 0.65) {
    volDetail = 'Low volume consolidation';
  }

  // 6. Multi-Timeframe alignment bonus — weight ±12
  const bullTfs = timeframes.filter((t) => t.bias === 'bullish').length;
  const bearTfs = timeframes.filter((t) => t.bias === 'bearish').length;
  if (bullTfs === 3) score += 12;
  else if (bearTfs === 3) score -= 12;
  else if (bullTfs === 2) score += 5;
  else if (bearTfs === 2) score -= 5;

  // 7. Live Order Book Imbalance integration — weight ±13
  const effectiveBidPressure = bidPressurePct ?? 50;
  let bookBias: TrendBias = 'neutral';
  let bookDetail = 'Balanced top-20 depth';
  if (effectiveBidPressure >= 62) {
    bookBias = 'bullish';
    score += Math.min(13, Math.round((effectiveBidPressure - 50) * 0.45));
    bookDetail = 'Strong bid-side resting liquidity';
  } else if (effectiveBidPressure <= 38) {
    bookBias = 'bearish';
    score -= Math.min(13, Math.round((50 - effectiveBidPressure) * 0.45));
    bookDetail = 'Heavy overhead ask liquidity';
  }

  const clampedScore = Math.max(-100, Math.min(100, Math.round(score)));
  const verdict = scoreToVerdict(clampedScore);
  // Confidence scales cleanly between 42% (neutral/conflicting) and 96% (full confluence)
  const agreementBonus = bullTfs === 3 || bearTfs === 3 ? 12 : 0;
  const confidencePct = Math.max(
    42,
    Math.min(96, Math.round(44 + Math.abs(clampedScore) * 0.44 + agreementBonus))
  );

  const keyLevels = detectSupportResistance(primaryCandles, price, whaleWalls);
  const nearestResistance =
    keyLevels.find((l) => l.type === 'resistance')?.price ?? price * 1.022;
  const nearestSupport =
    keyLevels.find((l) => l.type === 'support')?.price ?? price * 0.978;

  const overallBias: TrendBias =
    clampedScore >= 16 ? 'bullish' : clampedScore <= -16 ? 'bearish' : 'neutral';

  const rangeSpan = Math.max(price * 0.008, nearestResistance - nearestSupport);
  const zones: AnalyticalZones =
    overallBias === 'bearish'
      ? {
          bias: 'bearish',
          breakoutZoneLow: nearestSupport * 0.997,
          breakoutZoneHigh: nearestSupport * 1.002,
          invalidationPrice: nearestResistance * 1.004,
          target1Price: Math.max(price * 0.5, nearestSupport - rangeSpan * 0.65),
          target2Price: Math.max(price * 0.3, nearestSupport - rangeSpan * 1.25),
        }
      : {
          bias: overallBias,
          breakoutZoneLow: Math.min(price, nearestResistance * 0.996),
          breakoutZoneHigh: nearestResistance * 1.003,
          invalidationPrice: nearestSupport * 0.995,
          target1Price: nearestResistance + rangeSpan * 0.65,
          target2Price: nearestResistance + rangeSpan * 1.25,
        };

  // Plain-English automated Market Structure Summary (strictly consistent with Bollinger card)
  const volatilityClause = isBbSqueeze
    ? 'Bollinger bandwidth is compressing into a tight volatility squeeze.'
    : latestBB && price >= latestBB.upper * 0.997
      ? `Price is pressing the upper Bollinger band (${latestBB.bandwidthPct.toFixed(1)}% bandwidth).`
      : latestBB && price <= latestBB.lower * 1.003
        ? `Price is testing the lower Bollinger band (${latestBB.bandwidthPct.toFixed(1)}% bandwidth).`
        : volSpikeRatio >= 1.8
          ? `Volume is expanding at ${volSpikeRatio.toFixed(1)}x the 20-bar average.`
          : 'Volatility remains balanced within recent intraday range.';

  const alignmentClause =
    bullTfs === 3
      ? 'All three timeframes (15m, 1h, 4h) align bullish.'
      : bearTfs === 3
        ? 'All three timeframes (15m, 1h, 4h) align bearish.'
        : `Timeframe alignment is mixed (${bullTfs} bullish, ${bearTfs} bearish across 15m/1h/4h).`;

  const marketStructureSummary = `${symbol.replace('USDT', '/USDT')} trades near $${formatPrice(
    price
  )} with a ${verdict.toLowerCase()} composite bias (${confidencePct}% confluence). ${alignmentClause} ${volatilityClause}`;

  const indicators: IndicatorReading[] = [
    {
      id: 'rsi',
      name: 'RSI (14)',
      valueText: rsi.toFixed(1),
      detail: rsiDetail,
      bias: rsiBias,
    },
    {
      id: 'macd',
      name: 'MACD (12,26,9)',
      valueText: latestMacd
        ? `${latestMacd.histogram >= 0 ? '+' : ''}${latestMacd.histogram.toPrecision(3)}`
        : '--',
      detail: macdDetail,
      bias: macdBias,
    },
    {
      id: 'ema',
      name: 'EMA Stack',
      valueText: `${formatSignedPct(distEma50Pct, 2)}`,
      detail: emaDetail,
      bias: emaBias,
    },
    {
      id: 'bb',
      name: 'Bollinger (20,2)',
      valueText: bbValueText,
      detail: bbDetail,
      bias: bbBias,
    },
    {
      id: 'vol',
      name: 'Volume Spike',
      valueText: `${volSpikeRatio.toFixed(2)}x`,
      detail: volDetail,
      bias: volBias,
    },
    {
      id: 'book',
      name: 'Order Book Flow',
      valueText: `${effectiveBidPressure.toFixed(0)}% Bid`,
      detail: bookDetail,
      bias: bookBias,
    },
  ];

  return {
    symbol,
    price,
    verdict,
    confidencePct,
    compositeScore: clampedScore,
    timeframes,
    marketStructureSummary,
    keyLevels,
    zones,
    indicators,
    numericSummary: {
      rsi14: rsiRaw,
      atr14: atr14Raw,
      ema9: ema9Raw,
      ema21: ema21Raw,
      ema50: ema50Raw,
      ema200: ema200Raw,
      bbUpper: latestBB?.upper ?? null,
      bbMiddle: latestBB?.middle ?? null,
      bbLower: latestBB?.lower ?? null,
      vwap: vwapRaw,
    },
    updatedAt: now,
    isFallbackData,
  };
}
