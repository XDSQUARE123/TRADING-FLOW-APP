import { useEffect, useState } from 'react';
import type {
  MarketMode,
  OrderBookSnapshot,
  TechnicalAnalysisReport,
} from '../types/market';
import { fetchBinanceKlines } from '../services/binanceKlines';
import { buildTechnicalAnalysisReport } from '../utils/technicalIndicators';

interface UseTechnicalAnalysisResult {
  report: TechnicalAnalysisReport | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

export function useTechnicalAnalysis(
  symbol: string,
  marketMode: MarketMode,
  livePrice: number,
  orderBook: OrderBookSnapshot | null
): UseTechnicalAnalysisResult {
  const [candlesState, setCandlesState] = useState<{
    symbol: string;
    marketMode: MarketMode;
    c15m: Awaited<ReturnType<typeof fetchBinanceKlines>>['candles'];
    c1h: Awaited<ReturnType<typeof fetchBinanceKlines>>['candles'];
    c4h: Awaited<ReturnType<typeof fetchBinanceKlines>>['candles'];
    isFallback: boolean;
    fetchedAt: number;
  } | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError(null);

    const loadMultiTimeframe = async () => {
      try {
        const [r15m, r1h, r4h] = await Promise.all([
          fetchBinanceKlines(symbol, '15m', marketMode, 250, livePrice, controller.signal),
          fetchBinanceKlines(symbol, '1h', marketMode, 250, livePrice, controller.signal),
          fetchBinanceKlines(symbol, '4h', marketMode, 250, livePrice, controller.signal),
        ]);
        if (!active) return;

        setCandlesState({
          symbol,
          marketMode,
          c15m: r15m.candles,
          c1h: r1h.candles,
          c4h: r4h.candles,
          isFallback: r15m.isFallback || r1h.isFallback || r4h.isFallback,
          fetchedAt: Date.now(),
        });
        setLoading(false);
      } catch (err) {
        if (!active || (err as Error)?.name === 'AbortError') return;
        setError('Unable to fetch multi-timeframe candles.');
        setLoading(false);
      }
    };

    void loadMultiTimeframe();

    // Auto-refresh candles every 45 seconds cleanly
    const timer = setInterval(() => {
      void loadMultiTimeframe();
    }, 45_000);

    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
    };
    // Intentionally exclude livePrice from deps so ticking prices don't refetch REST klines
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, marketMode, refreshNonce]);

  const [report, setReport] = useState<TechnicalAnalysisReport | null>(null);

  useEffect(() => {
    if (!candlesState || candlesState.symbol !== symbol || candlesState.marketMode !== marketMode) {
      setReport(null);
      return;
    }

    const nextReport = buildTechnicalAnalysisReport({
      symbol,
      candles15m: candlesState.c15m,
      candles1h: candlesState.c1h,
      candles4h: candlesState.c4h,
      bidPressurePct: orderBook?.symbol === symbol ? orderBook.bidPressurePct : undefined,
      whaleWalls: orderBook?.symbol === symbol ? orderBook.whaleWalls : [],
      isFallbackData: candlesState.isFallback,
      now: candlesState.fetchedAt,
    });
    setReport(nextReport);
  }, [candlesState, symbol, marketMode, orderBook]);

  return {
    report,
    loading,
    error,
    refresh: () => setRefreshNonce((n) => n + 1),
  };
}
