import type {
  AggTradeItem,
  AggressorFlowState,
  MarketOverviewStats,
  MarketPair,
  OpportunitySignal,
  OrderBookLevel,
  OrderBookSnapshot,
  PricePoint,
  ScannerFilters,
  SignalType,
  WhaleWall,
} from '../types/market';
import { formatCompactUsd, formatSignedPct, stripUsdt } from './format';

export const DEFAULT_FILTERS: ScannerFilters = {
  minVolumeUsd: 5_000_000,
  minSpikePct: 1.0,
  imbalanceThresholdPct: 65,
  whaleMultiplier: 5,
  cooldownSec: 45,
  signalFilter: 'all',
};

const ROLLING_WINDOW_MS = 60_000;
export const ROLLING_BUFFER_RETENTION_MS = 75_000;
export const ROLLING_1M_TARGET_MS = 60_000;
export const ROLLING_MIN_ANCHOR_AGE_MS = 5_000;

/**
 * Computes 24h percentage change directly from live close and 24h open price whenever open24h > 0,
 * falling back to exchange-provided percent string (`P` / `priceChangePercent`) or previous value.
 */
export function compute24hChangePct(
  closePrice: number,
  open24hPrice?: number | string | null,
  rawPercentField?: number | string | null,
  fallbackPct = 0
): number {
  const openNum = Number(open24hPrice);
  if (Number.isFinite(closePrice) && closePrice > 0 && Number.isFinite(openNum) && openNum > 0) {
    return ((closePrice - openNum) / openNum) * 100;
  }
  if (rawPercentField !== undefined && rawPercentField !== null && String(rawPercentField).trim() !== '') {
    const parsed = Number(rawPercentField);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Number.isFinite(fallbackPct) ? fallbackPct : 0;
}

export interface RollingHistoryOptions {
  retentionMs?: number;
  targetWindowMs?: number;
  minAnchorAgeMs?: number;
}

/**
 * Maintains a lightweight per-symbol rolling price & volume buffer and computes
 * the 1-minute % change against the ~60s-ago tick (or earliest buffered tick once
 * minAnchorAgeMs has elapsed so values update immediately instead of sticking at 0.00%).
 */
export function updateRollingHistory(
  history: PricePoint[],
  now: number,
  price: number,
  quoteVolume: number,
  options?: RollingHistoryOptions
): { history: PricePoint[]; change1mPct: number; volumeSurgeRatio: number } {
  const retentionMs = options?.retentionMs ?? ROLLING_WINDOW_MS;
  const targetWindowMs = options?.targetWindowMs ?? ROLLING_1M_TARGET_MS;
  const minAnchorAgeMs = options?.minAnchorAgeMs ?? 0;

  const cutoff = now - retentionMs;
  const pruned = history.filter((pt) => pt.ts >= cutoff);
  pruned.push({ ts: now, price, quoteVolume });

  const oldest = pruned[0];
  let anchor: PricePoint | undefined = oldest;

  if (pruned.length >= 2 && oldest) {
    const oldestAgeMs = now - oldest.ts;
    if (oldestAgeMs >= targetWindowMs) {
      // Pick the buffered point closest to (now - 60s)
      const targetTs = now - targetWindowMs;
      let best = oldest;
      let bestDist = Math.abs(oldest.ts - targetTs);
      for (let i = 1; i < pruned.length - 1; i++) {
        const pt = pruned[i];
        const dist = Math.abs(pt.ts - targetTs);
        if (dist <= bestDist) {
          best = pt;
          bestDist = dist;
        }
      }
      anchor = best;
    } else if (oldestAgeMs >= minAnchorAgeMs) {
      // At least 5s of ticks exist -> use earliest buffered tick for immediate live 1m %
      anchor = oldest;
    } else {
      anchor = undefined;
    }
  } else {
    anchor = undefined;
  }

  let change1mPct = 0;
  if (anchor && anchor.price > 0) {
    change1mPct = ((price - anchor.price) / anchor.price) * 100;
  }

  // Estimate short-term volume burst vs average 1-minute baseline of 24h volume
  // Wait until at least 10 seconds of rolling ticks exist so first-second frames do not spike falsely
  let volumeSurgeRatio = 1;
  const volAnchor = anchor ?? oldest;
  if (pruned.length >= 2 && quoteVolume > 0 && volAnchor) {
    const elapsedSec = (now - volAnchor.ts) / 1000;
    const deltaVol = Math.max(0, quoteVolume - volAnchor.quoteVolume);
    const expectedVolPerSec = quoteVolume / 86_400;
    if (elapsedSec >= 10 && expectedVolPerSec > 0 && deltaVol > 0) {
      volumeSurgeRatio = deltaVol / (expectedVolPerSec * elapsedSec);
    }
  }

  return {
    history: pruned,
    change1mPct: Number.isFinite(change1mPct) ? change1mPct : 0,
    volumeSurgeRatio: Number.isFinite(volumeSurgeRatio) ? volumeSurgeRatio : 1,
  };
}

/**
 * Computes bid pressure percentage (0–100) from best bid/ask notional or total depth notional.
 */
export function computeBidPressure(bidNotional: number, askNotional: number): number {
  const total = bidNotional + askNotional;
  if (total <= 0) return 50;
  return Math.max(0, Math.min(100, (bidNotional / total) * 100));
}

export interface WallTrackerMap {
  [wallKey: string]: number; // firstSeenAt timestamp
}

export function makeWallKey(side: 'bid' | 'ask', price: number): string {
  return `${side}:${price.toPrecision(7)}`;
}

/**
 * Parses raw Binance order book bid/ask tuples `[priceStr, qtyStr]`,
 * computes depth bars, spread, mid-price, bid/ask pressure, and detects Whale Walls
 * (`notionalUsd >= whaleMultiplier * avgLevelUsd`) with wall persistence duration tracking.
 */
export function analyzeOrderBook(
  symbol: string,
  rawBids: Array<[string, string]>,
  rawAsks: Array<[string, string]>,
  whaleMultiplier: number,
  wallTracker: WallTrackerMap,
  now: number,
  maxLevels = 20
): OrderBookSnapshot {
  const parsedBids = rawBids
    .slice(0, maxLevels)
    .map(([p, q]) => {
      const price = Number(p);
      const qty = Number(q);
      return { price, qty, notionalUsd: price * qty };
    })
    .filter((l) => l.price > 0 && l.qty > 0)
    .sort((a, b) => b.price - a.price);

  const parsedAsks = rawAsks
    .slice(0, maxLevels)
    .map(([p, q]) => {
      const price = Number(p);
      const qty = Number(q);
      return { price, qty, notionalUsd: price * qty };
    })
    .filter((l) => l.price > 0 && l.qty > 0)
    .sort((a, b) => a.price - b.price);

  const totalBidUsd = parsedBids.reduce((acc, l) => acc + l.notionalUsd, 0);
  const totalAskUsd = parsedAsks.reduce((acc, l) => acc + l.notionalUsd, 0);
  const totalLevels = parsedBids.length + parsedAsks.length;
  const avgLevelUsd = totalLevels > 0 ? (totalBidUsd + totalAskUsd) / totalLevels : 0;
  const whaleThreshold = avgLevelUsd > 0 ? avgLevelUsd * Math.max(2, whaleMultiplier) : Infinity;

  const activeWallKeys = new Set<string>();
  const whaleWalls: WhaleWall[] = [];

  const maxBidCumulative = totalBidUsd || 1;
  const maxAskCumulative = totalAskUsd || 1;
  const maxSingleNotional = Math.max(
    1,
    ...parsedBids.map((l) => l.notionalUsd),
    ...parsedAsks.map((l) => l.notionalUsd)
  );

  let bidCum = 0;
  const bids: OrderBookLevel[] = parsedBids.map((l) => {
    bidCum += l.notionalUsd;
    const isWhale = l.notionalUsd >= whaleThreshold && l.notionalUsd >= 25_000;
    const multiple = avgLevelUsd > 0 ? l.notionalUsd / avgLevelUsd : 0;
    let wallAgeSec = 0;

    if (isWhale) {
      const key = makeWallKey('bid', l.price);
      activeWallKeys.add(key);
      if (wallTracker[key] === undefined) {
        wallTracker[key] = now;
      }
      wallAgeSec = Math.max(0, (now - wallTracker[key]) / 1000);
      whaleWalls.push({
        id: key,
        side: 'bid',
        price: l.price,
        qty: l.qty,
        notionalUsd: l.notionalUsd,
        multipleOfAvg: multiple,
        firstSeenAt: wallTracker[key],
        ageSec: wallAgeSec,
      });
    }

    return {
      price: l.price,
      qty: l.qty,
      notionalUsd: l.notionalUsd,
      cumulativeUsd: bidCum,
      depthPct: Math.min(100, Math.max(4, (l.notionalUsd / maxSingleNotional) * 100)),
      isWhale,
      whaleMultiple: multiple,
      wallAgeSec,
    };
  });

  let askCum = 0;
  const asks: OrderBookLevel[] = parsedAsks.map((l) => {
    askCum += l.notionalUsd;
    const isWhale = l.notionalUsd >= whaleThreshold && l.notionalUsd >= 25_000;
    const multiple = avgLevelUsd > 0 ? l.notionalUsd / avgLevelUsd : 0;
    let wallAgeSec = 0;

    if (isWhale) {
      const key = makeWallKey('ask', l.price);
      activeWallKeys.add(key);
      if (wallTracker[key] === undefined) {
        wallTracker[key] = now;
      }
      wallAgeSec = Math.max(0, (now - wallTracker[key]) / 1000);
      whaleWalls.push({
        id: key,
        side: 'ask',
        price: l.price,
        qty: l.qty,
        notionalUsd: l.notionalUsd,
        multipleOfAvg: multiple,
        firstSeenAt: wallTracker[key],
        ageSec: wallAgeSec,
      });
    }

    return {
      price: l.price,
      qty: l.qty,
      notionalUsd: l.notionalUsd,
      cumulativeUsd: askCum,
      depthPct: Math.min(100, Math.max(4, (l.notionalUsd / maxSingleNotional) * 100)),
      isWhale,
      whaleMultiple: multiple,
      wallAgeSec,
    };
  });

  // Remove walls that disappeared from the visible book (helps spot spoofing)
  for (const existingKey of Object.keys(wallTracker)) {
    if (!activeWallKeys.has(existingKey)) {
      delete wallTracker[existingKey];
    }
  }

  whaleWalls.sort((a, b) => b.notionalUsd - a.notionalUsd);

  const bestBid = bids[0]?.price ?? 0;
  const bestAsk = asks[0]?.price ?? 0;
  const midPrice = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : bestBid || bestAsk;
  const spreadUsd = bestBid > 0 && bestAsk > 0 ? Math.max(0, bestAsk - bestBid) : 0;
  const spreadBps = midPrice > 0 ? (spreadUsd / midPrice) * 10_000 : 0;
  const bidPressurePct = computeBidPressure(maxBidCumulative === 1 ? totalBidUsd : totalBidUsd, maxAskCumulative === 1 ? totalAskUsd : totalAskUsd);

  return {
    symbol,
    bids,
    asks,
    bestBid,
    bestAsk,
    midPrice,
    spreadUsd,
    spreadBps,
    totalBidUsd,
    totalAskUsd,
    bidPressurePct,
    askPressurePct: 100 - bidPressurePct,
    avgLevelUsd,
    whaleWalls,
    updatedAt: now,
  };
}

/**
 * Updates real-time Aggressive Buyer vs Seller flow (CVD) from incoming `@aggTrade` prints.
 */
export function createEmptyFlow(symbol: string): AggressorFlowState {
  return {
    symbol,
    trades: [],
    buyVolumeUsd: 0,
    sellVolumeUsd: 0,
    cvdUsd: 0,
    buyRatioPct: 50,
    tradeCount: 0,
    cvdSeries: [0],
  };
}

export function appendAggTrades(
  prev: AggressorFlowState,
  incoming: AggTradeItem[],
  maxTrades = 40
): AggressorFlowState {
  if (incoming.length === 0) return prev;

  let buyVolumeUsd = prev.buyVolumeUsd;
  let sellVolumeUsd = prev.sellVolumeUsd;
  let cvdUsd = prev.cvdUsd;
  const cvdSeries = prev.cvdSeries.slice(-29);

  for (const trade of incoming) {
    if (trade.isBuy) {
      buyVolumeUsd += trade.notionalUsd;
      cvdUsd += trade.notionalUsd;
    } else {
      sellVolumeUsd += trade.notionalUsd;
      cvdUsd -= trade.notionalUsd;
    }
  }
  cvdSeries.push(cvdUsd);

  const mergedTrades = [...[...incoming].reverse(), ...prev.trades].slice(0, maxTrades);
  const totalVol = buyVolumeUsd + sellVolumeUsd;
  const buyRatioPct = totalVol > 0 ? (buyVolumeUsd / totalVol) * 100 : 50;

  return {
    symbol: prev.symbol,
    trades: mergedTrades,
    buyVolumeUsd,
    sellVolumeUsd,
    cvdUsd,
    buyRatioPct,
    tradeCount: prev.tradeCount + incoming.length,
    cvdSeries,
  };
}

export interface SignalCooldownMap {
  [key: string]: number; // `${symbol}:${type}` -> lastEmittedAt
}

export function getSignalMeta(type: SignalType): {
  label: string;
  direction: 'bullish' | 'bearish' | 'neutral';
} {
  switch (type) {
    case 'PUMP_SPIKE':
      return { label: 'PUMP SPIKE', direction: 'bullish' };
    case 'DUMP_ALERT':
      return { label: 'DUMP ALERT', direction: 'bearish' };
    case 'VOLUME_SURGE':
      return { label: 'VOLUME SURGE', direction: 'neutral' };
    case 'BULLISH_IMBALANCE':
      return { label: 'BULLISH IMBALANCE', direction: 'bullish' };
    case 'BEARISH_IMBALANCE':
      return { label: 'BEARISH IMBALANCE', direction: 'bearish' };
    case 'WHALE_BID_WALL':
      return { label: 'WHALE BID WALL', direction: 'bullish' };
    case 'WHALE_ASK_WALL':
      return { label: 'WHALE ASK WALL', direction: 'bearish' };
  }
}

/**
 * Evaluates all tracked USDT pairs against the user's scanner thresholds and cooldown map
 * to emit high-probability real-time Opportunity Signals.
 */
export function evaluateOpportunitySignals(
  pairs: MarketPair[],
  filters: ScannerFilters,
  cooldowns: SignalCooldownMap,
  now: number,
  activeBook?: OrderBookSnapshot | null
): OpportunitySignal[] {
  const newSignals: OpportunitySignal[] = [];
  const cooldownMs = Math.max(5, filters.cooldownSec) * 1000;
  const bearImbalanceLimit = 100 - filters.imbalanceThresholdPct;

  const tryEmit = (
    pair: MarketPair,
    type: SignalType,
    metricText: string,
    conviction: 'high' | 'medium'
  ) => {
    const key = `${pair.symbol}:${type}`;
    const lastTs = cooldowns[key] ?? 0;
    if (now - lastTs < cooldownMs) return;

    cooldowns[key] = now;
    const meta = getSignalMeta(type);
    newSignals.push({
      id: `${pair.symbol}-${type}-${now}`,
      symbol: pair.symbol,
      baseAsset: pair.baseAsset || stripUsdt(pair.symbol),
      type,
      label: meta.label,
      direction: meta.direction,
      price: pair.price,
      change1mPct: pair.change1mPct,
      change24hPct: pair.change24hPct,
      quoteVolume24h: pair.quoteVolume24h,
      bidPressurePct: pair.bidPressurePct,
      metricText,
      conviction,
      timestamp: now,
    });
  };

  for (const pair of pairs) {
    if (pair.quoteVolume24h < filters.minVolumeUsd) continue;

    // 1. Momentum Spike (1m rolling window)
    if (pair.change1mPct >= filters.minSpikePct) {
      tryEmit(
        pair,
        'PUMP_SPIKE',
        `${formatSignedPct(pair.change1mPct)} in 60s`,
        pair.change1mPct >= filters.minSpikePct * 1.75 ? 'high' : 'medium'
      );
    } else if (pair.change1mPct <= -filters.minSpikePct) {
      tryEmit(
        pair,
        'DUMP_ALERT',
        `${formatSignedPct(pair.change1mPct)} in 60s`,
        Math.abs(pair.change1mPct) >= filters.minSpikePct * 1.75 ? 'high' : 'medium'
      );
    }

    // 2. Volume Surge
    if (pair.volumeSurgeRatio >= 3.2 && Math.abs(pair.change1mPct) >= filters.minSpikePct * 0.45) {
      tryEmit(
        pair,
        'VOLUME_SURGE',
        `${pair.volumeSurgeRatio.toFixed(1)}x baseline vol`,
        pair.volumeSurgeRatio >= 5 ? 'high' : 'medium'
      );
    }

    // 3. Order Book Imbalance
    if (pair.bidPressurePct >= filters.imbalanceThresholdPct) {
      tryEmit(
        pair,
        'BULLISH_IMBALANCE',
        `${pair.bidPressurePct.toFixed(0)}% Bid Depth`,
        pair.bidPressurePct >= 75 ? 'high' : 'medium'
      );
    } else if (pair.bidPressurePct <= bearImbalanceLimit) {
      tryEmit(
        pair,
        'BEARISH_IMBALANCE',
        `${(100 - pair.bidPressurePct).toFixed(0)}% Ask Depth`,
        pair.bidPressurePct <= 25 ? 'high' : 'medium'
      );
    }
  }

  // 4. Deep Order Book Whale Walls for the actively inspected coin
  if (activeBook && activeBook.whaleWalls.length > 0) {
    const inspectedPair = pairs.find((p) => p.symbol === activeBook.symbol);
    if (inspectedPair) {
      const topWall = activeBook.whaleWalls[0];
      const wallType: SignalType = topWall.side === 'bid' ? 'WHALE_BID_WALL' : 'WHALE_ASK_WALL';
      tryEmit(
        {
          ...inspectedPair,
          bidPressurePct: activeBook.bidPressurePct,
        },
        wallType,
        `${formatCompactUsd(topWall.notionalUsd)} (${topWall.multipleOfAvg.toFixed(1)}x avg)`,
        topWall.multipleOfAvg >= filters.whaleMultiplier * 1.4 ? 'high' : 'medium'
      );
    }
  }

  return newSignals;
}

/**
 * Filters and sorts USDT market pairs according to search query, minimum volume, and active view.
 */
export function filterMarketPairs(
  pairs: MarketPair[],
  query: string,
  minVolumeUsd: number,
  watchlist: string[],
  onlyWatchlist: boolean,
  sortBy: 'score' | 'volume' | 'change1m' | 'change24h' | 'imbalance' = 'score'
): MarketPair[] {
  const q = query.trim().toUpperCase();
  const watchSet = new Set(watchlist);

  const filtered = pairs.filter((pair) => {
    if (onlyWatchlist && !watchSet.has(pair.symbol)) return false;
    if (!onlyWatchlist && !q && pair.quoteVolume24h < minVolumeUsd) return false;
    if (q && !pair.symbol.includes(q) && !pair.baseAsset.includes(q)) return false;
    return true;
  });

  return filtered.sort((a, b) => {
    switch (sortBy) {
      case 'volume':
        return b.quoteVolume24h - a.quoteVolume24h;
      case 'change1m':
        return Math.abs(b.change1mPct) - Math.abs(a.change1mPct);
      case 'change24h':
        return Math.abs(b.change24hPct) - Math.abs(a.change24hPct);
      case 'imbalance':
        return Math.abs(b.bidPressurePct - 50) - Math.abs(a.bidPressurePct - 50);
      case 'score':
      default: {
        const scoreA =
          Math.abs(a.change1mPct) * 28 +
          Math.abs(a.bidPressurePct - 50) * 1.1 +
          Math.log10(Math.max(1, a.quoteVolume24h));
        const scoreB =
          Math.abs(b.change1mPct) * 28 +
          Math.abs(b.bidPressurePct - 50) * 1.1 +
          Math.log10(Math.max(1, b.quoteVolume24h));
        return scoreB - scoreA;
      }
    }
  });
}

/**
 * Computes top-level KPI summary metrics for the 3 gradient hero cards.
 */
export function computeOverviewStats(
  pairs: MarketPair[],
  signals: OpportunitySignal[],
  activeWhaleCount: number
): MarketOverviewStats {
  let bullishSignalsCount = 0;
  let bearishSignalsCount = 0;
  let imbalanceSignalsCount = 0;
  let whaleSignalsCount = 0;
  let totalVolume24hUsd = 0;
  let topGainer: MarketPair | null = null;

  for (const s of signals) {
    if (s.direction === 'bullish') bullishSignalsCount++;
    else if (s.direction === 'bearish') bearishSignalsCount++;
    if (s.type === 'BULLISH_IMBALANCE' || s.type === 'BEARISH_IMBALANCE') {
      imbalanceSignalsCount++;
    } else if (s.type === 'WHALE_BID_WALL' || s.type === 'WHALE_ASK_WALL') {
      whaleSignalsCount++;
    }
  }

  const whaleAndImbalanceCount = imbalanceSignalsCount + Math.max(activeWhaleCount, whaleSignalsCount);

  for (const p of pairs) {
    totalVolume24hUsd += p.quoteVolume24h;
    if (!topGainer || p.change24hPct > topGainer.change24hPct) {
      topGainer = p;
    }
  }

  return {
    activeSignalsCount: signals.length,
    bullishSignalsCount,
    bearishSignalsCount,
    whaleAndImbalanceCount,
    pairsScannedCount: pairs.length,
    totalVolume24hUsd,
    topGainer,
    topSignal: signals[0] ?? null,
  };
}
