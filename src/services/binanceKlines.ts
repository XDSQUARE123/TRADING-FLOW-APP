import type { CandleBar, KlineInterval, MarketMode } from '../types/market';

interface CachedKlines {
  candles: CandleBar[];
  fetchedAt: number;
  isFallback: boolean;
}

const KLINE_CACHE_TTL_MS = 45_000;
const klineCache = new Map<string, CachedKlines>();
let rateLimitCooldownUntilMs = 0;

function getRestUrls(
  symbol: string,
  interval: KlineInterval,
  marketMode: MarketMode,
  limit: number,
  startTimeMs?: number
): string[] {
  const sym = symbol.toUpperCase();
  const startParam =
    startTimeMs && Number.isFinite(startTimeMs) && startTimeMs > 0
      ? `&startTime=${Math.floor(startTimeMs)}`
      : '';
  if (marketMode === 'futures') {
    return [
      `https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${interval}&limit=${limit}${startParam}`,
    ];
  }
  return [
    `https://api.binance.com/api/v3/klines?symbol=${sym}&interval=${interval}&limit=${limit}${startParam}`,
    `https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${interval}&limit=${limit}${startParam}`,
  ];
}

export function getKlineWsUrls(symbol: string, interval: KlineInterval, marketMode: MarketMode): string[] {
  const sym = symbol.toLowerCase();
  if (marketMode === 'futures') {
    return [`wss://fstream.binance.com/ws/${sym}@kline_${interval}`];
  }
  return [
    `wss://stream.binance.com:9443/ws/${sym}@kline_${interval}`,
    `wss://data-stream.binance.vision/ws/${sym}@kline_${interval}`,
  ];
}

export function intervalToSeconds(interval: KlineInterval): number {
  switch (interval) {
    case '1m':
      return 60;
    case '5m':
      return 300;
    case '15m':
      return 900;
    case '1h':
      return 3600;
    case '4h':
      return 14400;
    case '1d':
      return 86400;
  }
}

export function intervalToMs(interval: KlineInterval): number {
  return intervalToSeconds(interval) * 1000;
}

/**
 * Returns the exact close timestamp (ms) of a candle.
 * Uses Binance kline field [6] (`closeTimeMs`) when available, otherwise `openTime + intervalMs - 1`.
 */
export function getCandleCloseTimeMs(bar: CandleBar, interval: KlineInterval): number {
  if (bar.closeTimeMs && Number.isFinite(bar.closeTimeMs) && bar.closeTimeMs > 0) {
    return bar.closeTimeMs;
  }
  return bar.time * 1000 + intervalToMs(interval) - 1;
}

/**
 * Filters a kline array to strictly CLOSED historical candles (`closeTimeMs <= nowMs`),
 * stripping the live in-progress forming bar returned at the tail of `/klines`.
 */
export function getClosedCandles(
  candles: CandleBar[],
  interval: KlineInterval,
  nowMs = Date.now()
): CandleBar[] {
  return candles.filter((bar) => getCandleCloseTimeMs(bar, interval) <= nowMs);
}

/**
 * Deterministic synthetic fallback candles ONLY if all Binance Klines endpoints are unreachable.
 */
export function generateFallbackCandles(
  symbol: string,
  interval: KlineInterval,
  anchorPrice: number,
  limit = 160
): CandleBar[] {
  const stepSec = intervalToSeconds(interval);
  const nowSec = Math.floor(Date.now() / 1000);
  const alignedEnd = nowSec - (nowSec % stepSec);
  const basePrice = anchorPrice > 0 ? anchorPrice : 100;

  let seed = 0;
  for (let i = 0; i < symbol.length; i++) {
    seed = (seed * 31 + symbol.charCodeAt(i)) % 10000;
  }

  const rawCloses: number[] = [];
  let p = basePrice * 0.96;
  for (let i = 0; i < limit; i++) {
    const wave =
      Math.sin((i + seed) * 0.19) * 0.0045 +
      Math.cos((i * 2 + seed) * 0.08) * 0.003;
    p = Math.max(basePrice * 0.5, p * (1 + wave + 0.00025));
    rawCloses.push(p);
  }

  // Scale series cleanly so the latest close aligns with anchorPrice
  const scale = basePrice / (rawCloses[rawCloses.length - 1] || basePrice);
  const bars: CandleBar[] = [];

  for (let i = 0; i < limit; i++) {
    const time = alignedEnd - (limit - 1 - i) * stepSec;
    const close = rawCloses[i] * scale;
    const open = i === 0 ? close * 0.998 : bars[i - 1].close;
    const wick = Math.abs(close - open) * 0.65 + close * 0.0018;
    const high = Math.max(open, close) + wick * (0.4 + ((i + seed) % 5) * 0.15);
    const low = Math.max(0.0000001, Math.min(open, close) - wick * (0.4 + ((i * 3 + seed) % 5) * 0.15));
    const volume = (150_000 + ((i * 7919 + seed * 17) % 420_000)) / Math.max(0.0001, close);

    bars.push({
      time,
      open,
      high,
      low,
      close,
      volume,
      closeTimeMs: (time + stepSec) * 1000 - 1,
    });
  }

  return bars;
}

/**
 * Fetches live Binance Klines REST data with a 45-second TTL cache per (marketMode, symbol, interval).
 */
export async function fetchBinanceKlines(
  symbol: string,
  interval: KlineInterval,
  marketMode: MarketMode,
  limit = 220,
  anchorPrice = 0,
  signal?: AbortSignal,
  startTimeMs?: number
): Promise<{ candles: CandleBar[]; isFallback: boolean }> {
  const startKey = startTimeMs ? `:${Math.floor(startTimeMs / 60_000)}` : '';
  const key = `${marketMode}:${symbol.toUpperCase()}:${interval}:${limit}${startKey}`;
  const cached = klineCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < KLINE_CACHE_TTL_MS) {
    return { candles: cached.candles, isFallback: cached.isFallback };
  }

  if (Date.now() < rateLimitCooldownUntilMs) {
    const fallbackCandles = generateFallbackCandles(symbol, interval, anchorPrice, Math.min(limit, 180));
    return { candles: fallbackCandles, isFallback: true };
  }

  const urls = getRestUrls(symbol, interval, marketMode, limit, startTimeMs);
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal });
      if (res.status === 429 || res.status === 418) {
        rateLimitCooldownUntilMs = Date.now() + 30_000;
        break;
      }
      if (!res.ok) continue;
      const rows = (await res.json()) as Array<Array<string | number>>;
      if (!Array.isArray(rows) || rows.length === 0) continue;

      const candles: CandleBar[] = rows
        .map((r) => {
          const openSec = Math.floor(Number(r[0]) / 1000);
          const rawCloseMs = Number(r[6]);
          return {
            time: openSec,
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5]),
            closeTimeMs:
              Number.isFinite(rawCloseMs) && rawCloseMs > 0
                ? rawCloseMs
                : (openSec + intervalToSeconds(interval)) * 1000 - 1,
          };
        })
        .filter((c) => Number.isFinite(c.time) && c.close > 0);

      if (candles.length > 0) {
        klineCache.set(key, { candles, fetchedAt: Date.now(), isFallback: false });
        return { candles, isFallback: false };
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err;
      }
      // Try next mirror URL
    }
  }

  // Fallback only if live Binance Klines endpoints failed
  const fallbackCandles = generateFallbackCandles(symbol, interval, anchorPrice, Math.min(limit, 180));
  klineCache.set(key, { candles: fallbackCandles, fetchedAt: Date.now(), isFallback: true });
  return { candles: fallbackCandles, isFallback: true };
}
