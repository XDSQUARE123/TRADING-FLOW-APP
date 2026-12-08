import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AggressorFlowState,
  FullTradeSignal,
  MarketMode,
  MarketPair,
  OrderBookSnapshot,
} from '../types/market';
import { fetchBinanceKlines } from '../services/binanceKlines';
import {
  generateCoinTradeSignals,
  generateMarketWideSignals,
} from '../utils/tradeSignalEngine';

interface UseFullTradeSignalsResult {
  coinSignals: FullTradeSignal[];
  marketSignals: FullTradeSignal[];
  allSignals: FullTradeSignal[];
  loading: boolean;
  lastUpdatedAt: number | null;
  refresh: () => void;
}

/**
 * Generates Full Trade Signals (SCALP, INTRADAY, BREAKOUT, SWING) for the currently
 * selected coin using live multi-timeframe Binance Klines + Order Book + CVD,
 * alongside an auto-scanning "All Market Signals" stream across active USDT pairs.
 */
export function useFullTradeSignals(params: {
  selectedSymbol: string;
  marketMode: MarketMode;
  pairs: MarketPair[];
  orderBook: OrderBookSnapshot | null;
  aggressorFlow: AggressorFlowState | null;
  livePrice: number;
}): UseFullTradeSignalsResult {
  const { selectedSymbol, marketMode, pairs, orderBook, aggressorFlow, livePrice } = params;

  const [coinSignals, setCoinSignals] = useState<FullTradeSignal[]>([]);
  const [marketSignals, setMarketSignals] = useState<FullTradeSignal[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [tickVersion, setTickVersion] = useState<number>(0);

  const orderBookRef = useRef<OrderBookSnapshot | null>(orderBook);
  const flowRef = useRef<AggressorFlowState | null>(aggressorFlow);
  const livePriceRef = useRef<number>(livePrice);
  const pairsRef = useRef<MarketPair[]>(pairs);

  orderBookRef.current = orderBook;
  flowRef.current = aggressorFlow;
  livePriceRef.current = livePrice;
  pairsRef.current = pairs;

  const refresh = useCallback(() => {
    setTickVersion((v) => v + 1);
  }, []);

  // 1. Coin-specific multi-style klines + depth + CVD evaluation
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      try {
        const anchor = livePriceRef.current;
        const [k5m, k15m, k1h, k4h] = await Promise.all([
          fetchBinanceKlines(selectedSymbol, '5m', marketMode, 250, anchor, controller.signal),
          fetchBinanceKlines(selectedSymbol, '15m', marketMode, 250, anchor, controller.signal),
          fetchBinanceKlines(selectedSymbol, '1h', marketMode, 250, anchor, controller.signal),
          fetchBinanceKlines(selectedSymbol, '4h', marketMode, 250, anchor, controller.signal),
        ]);
        if (cancelled) return;

        const book =
          orderBookRef.current?.symbol === selectedSymbol ? orderBookRef.current : null;
        const flow =
          flowRef.current?.symbol === selectedSymbol ? flowRef.current : null;

        const generated = generateCoinTradeSignals({
          symbol: selectedSymbol,
          marketMode,
          candles5m: k5m.candles,
          candles15m: k15m.candles,
          candles1h: k1h.candles,
          candles4h: k4h.candles,
          orderBook: book,
          aggressorFlow: flow,
          livePrice: livePriceRef.current,
          now: Date.now(),
        });

        setCoinSignals(generated);
        setLastUpdatedAt(Date.now());
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError' && !cancelled) {
          setCoinSignals([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();

    // Periodic live signal refresh every 45 seconds
    const timer = setInterval(() => {
      if (!cancelled) void run();
    }, 45_000);

    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(timer);
    };
  }, [selectedSymbol, marketMode, tickVersion]);

  // 2. Market-wide auto-scanner across top liquid USDT pairs (throttled every 12s)
  useEffect(() => {
    const evaluateMarket = () => {
      const currentPairs = pairsRef.current;
      if (currentPairs.length === 0) return;
      const scanned = generateMarketWideSignals(
        currentPairs,
        marketMode,
        selectedSymbol,
        Date.now()
      );
      setMarketSignals(scanned);
    };

    // Run as soon as pairs arrive, then every 12s
    evaluateMarket();
    const timer = setInterval(evaluateMarket, 12_000);
    return () => clearInterval(timer);
  }, [marketMode, selectedSymbol, pairs.length > 0, tickVersion]);

  const allSignals = useMemo(() => {
    const map = new Map<string, FullTradeSignal>();
    for (const s of coinSignals) map.set(s.id, s);
    for (const s of marketSignals) {
      if (!map.has(s.id)) map.set(s.id, s);
    }
    return Array.from(map.values()).sort((a, b) => b.confidencePct - a.confidencePct);
  }, [coinSignals, marketSignals]);

  return {
    coinSignals,
    marketSignals,
    allSignals,
    loading,
    lastUpdatedAt,
    refresh,
  };
}
