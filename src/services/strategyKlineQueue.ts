import type { CandleBar, KlineInterval, MarketMode } from '../types/market';
import { fetchBinanceKlines } from './binanceKlines';

interface QueuedTask {
  key: string;
  symbol: string;
  interval: KlineInterval;
  marketMode: MarketMode;
  limit: number;
  anchorPrice: number;
  resolve: (candles: CandleBar[]) => void;
  reject: (err: unknown) => void;
}

interface CachedKlineEntry {
  expiresAt: number;
  candles: CandleBar[];
}

/**
 * Rate-limit-safe, deduplicated Kline request queue for Unlimited Strategy Arena.
 * Deduplicates identical `marketMode + symbol + interval` fetches across 20+ running strategies,
 * caches fresh results briefly (8s), and throttles outbound Binance REST calls (`maxConcurrency = 2`, `260ms` spacing)
 * so large strategy portfolios never trigger HTTP 429 bans or UI lag.
 */
class StrategyKlineQueue {
  private inflight = new Map<string, Promise<CandleBar[]>>();
  private cache = new Map<string, CachedKlineEntry>();
  private queue: QueuedTask[] = [];
  private activeWorkers = 0;
  private readonly maxConcurrency = 2;
  private readonly minSpacingMs = 260;
  private readonly cacheTtlMs = 8_000;
  private lastDispatchedAt = 0;

  public requestKlines(params: {
    symbol: string;
    interval: KlineInterval;
    marketMode: MarketMode;
    limit?: number;
    anchorPrice?: number;
  }): Promise<CandleBar[]> {
    const sym = params.symbol.toUpperCase();
    const limit = Math.max(60, Math.min(350, params.limit ?? 260));
    const key = `${params.marketMode}:${sym}:${params.interval}:${limit}`;

    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now && cached.candles.length > 0) {
      return Promise.resolve(cached.candles);
    }

    const existing = this.inflight.get(key);
    if (existing) {
      return existing;
    }

    const promise = new Promise<CandleBar[]>((resolve, reject) => {
      this.queue.push({
        key,
        symbol: sym,
        interval: params.interval,
        marketMode: params.marketMode,
        limit,
        anchorPrice: params.anchorPrice ?? 0,
        resolve,
        reject,
      });
      this.pump();
    }).finally(() => {
      this.inflight.delete(key);
    });

    this.inflight.set(key, promise);
    return promise;
  }

  private pump(): void {
    while (this.activeWorkers < this.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.activeWorkers++;
      void this.executeTask(task);
    }
  }

  private async executeTask(task: QueuedTask): Promise<void> {
    try {
      const now = Date.now();
      const waitMs = Math.max(0, this.lastDispatchedAt + this.minSpacingMs - now);
      this.lastDispatchedAt = now + waitMs;
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }

      const { candles, isFallback } = await fetchBinanceKlines(
        task.symbol,
        task.interval,
        task.marketMode,
        task.limit,
        task.anchorPrice
      );
      if (isFallback) {
        // Never feed synthetic fallback candles into live Strategy Arena evaluation
        task.resolve([]);
        return;
      }
      if (candles.length > 0) {
        this.cache.set(task.key, {
          expiresAt: Date.now() + this.cacheTtlMs,
          candles,
        });
      }
      task.resolve(candles);
    } catch (err) {
      task.reject(err);
    } finally {
      this.activeWorkers--;
      this.pump();
    }
  }
}

export const strategyKlineQueue = new StrategyKlineQueue();
