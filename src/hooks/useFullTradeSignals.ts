import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AggressorFlowState,
  BtcMacroBias,
  FullTradeSignal,
  FuturesDerivativesSnapshot,
  MarketMode,
  MarketPair,
  MarketRegimeInfo,
  OrderBookSnapshot,
} from '../types/market';
import { fetchBinanceKlines } from '../services/binanceKlines';
import { fetchFuturesDerivativesSnapshot } from '../services/binanceDerivatives';
import { classifyMarketRegime } from '../utils/technicalIndicators';
import {
  evaluateBtcMacroBias,
  generateCoinTradeSignals,
  generateMarketWideSignals,
} from '../utils/tradeSignalEngine';

interface UseFullTradeSignalsResult {
  coinSignals: FullTradeSignal[];
  marketSignals: FullTradeSignal[];
  allSignals: FullTradeSignal[];
  regime: MarketRegimeInfo | null;
  btcBias: BtcMacroBias | null;
  derivatives: FuturesDerivativesSnapshot | null;
  strictAPlusOnly: boolean;
  setStrictAPlusOnly: (val: boolean) => void;
  loading: boolean;
  lastUpdatedAt: number | null;
  refresh: () => void;
}

const BTC_BIAS_CACHE_MS = 60_000;

/**
 * Generates Full Trade Signals (SCALP, INTRADAY, BREAKOUT, SWING) for the currently
 * selected coin using live multi-timeframe Binance Klines + Order Book + CVD,
 * enriched with the Institutional A+ Accuracy Engine (ADX Market Regime, BTC Macro
 * Correlation Guard, and Futures-only Open Interest + Funding Rate intelligence).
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
  const [regime, setRegime] = useState<MarketRegimeInfo | null>(null);
  const [btcBias, setBtcBias] = useState<BtcMacroBias | null>(null);
  const [derivatives, setDerivatives] = useState<FuturesDerivativesSnapshot | null>(null);
  const [strictAPlusOnly, setStrictAPlusOnly] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [tickVersion, setTickVersion] = useState<number>(0);

  const orderBookRef = useRef<OrderBookSnapshot | null>(orderBook);
  const flowRef = useRef<AggressorFlowState | null>(aggressorFlow);
  const livePriceRef = useRef<number>(livePrice);
  const pairsRef = useRef<MarketPair[]>(pairs);
  const btcBiasRef = useRef<BtcMacroBias | null>(btcBias);

  orderBookRef.current = orderBook;
  flowRef.current = aggressorFlow;
  livePriceRef.current = livePrice;
  pairsRef.current = pairs;
  btcBiasRef.current = btcBias;

  const refresh = useCallback(() => {
    setTickVersion((v) => v + 1);
  }, []);

  // 1. Coin-specific multi-style klines + BTC macro guard + Futures-only OI/Funding
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      try {
        const anchor = livePriceRef.current;
        const isBtcSelected = selectedSymbol.toUpperCase() === 'BTCUSDT';

        const [k5m, k15m, k1h, k4h] = await Promise.all([
          fetchBinanceKlines(selectedSymbol, '5m', marketMode, 250, anchor, controller.signal),
          fetchBinanceKlines(selectedSymbol, '15m', marketMode, 250, anchor, controller.signal),
          fetchBinanceKlines(selectedSymbol, '1h', marketMode, 250, anchor, controller.signal),
          fetchBinanceKlines(selectedSymbol, '4h', marketMode, 250, anchor, controller.signal),
        ]);
        if (cancelled) return;

        // Compute or refresh live BTCUSDT 15m/1h macro bias in background (60s cache)
        let activeBtcBias = btcBiasRef.current;
        const now = Date.now();
        if (isBtcSelected) {
          activeBtcBias = evaluateBtcMacroBias(k15m.candles, k1h.candles, now);
          setBtcBias(activeBtcBias);
        } else if (!activeBtcBias || now - activeBtcBias.updatedAt >= BTC_BIAS_CACHE_MS) {
          try {
            const btcAnchor =
              pairsRef.current.find((p) => p.symbol === 'BTCUSDT')?.price ?? 0;
            const [btc15m, btc1h] = await Promise.all([
              fetchBinanceKlines('BTCUSDT', '15m', marketMode, 100, btcAnchor, controller.signal),
              fetchBinanceKlines('BTCUSDT', '1h', marketMode, 100, btcAnchor, controller.signal),
            ]);
            if (!cancelled) {
              activeBtcBias = evaluateBtcMacroBias(btc15m.candles, btc1h.candles, Date.now());
              setBtcBias(activeBtcBias);
            }
          } catch {
            // Retain prior BTC bias on transient fetch error
          }
        }
        if (cancelled) return;

        // Compute selected symbol market regime (1h primary, fallback 15m)
        const primaryRegimeCandles = k1h.candles.length >= 30 ? k1h.candles : k15m.candles;
        const nextRegime =
          primaryRegimeCandles.length >= 20 ? classifyMarketRegime(primaryRegimeCandles) : null;
        setRegime(nextRegime);

        // Fetch Binance Futures OI + Funding strictly in Futures mode (NEVER in Spot)
        let nextDerivatives: FuturesDerivativesSnapshot | null = null;
        if (marketMode === 'futures') {
          const last1h = k1h.candles.at(-1);
          const prev1h = k1h.candles.length >= 2 ? k1h.candles[k1h.candles.length - 2] : null;
          const priceDelta1hPct =
            last1h && prev1h && prev1h.close > 0
              ? ((last1h.close - prev1h.close) / prev1h.close) * 100
              : 0;
          nextDerivatives = await fetchFuturesDerivativesSnapshot({
            symbol: selectedSymbol,
            priceDelta1hPct,
            anchorPrice: livePriceRef.current > 0 ? livePriceRef.current : (last1h?.close ?? 0),
            signal: controller.signal,
            forceRefresh: tickVersion > 0,
          });
          if (cancelled) return;
        }
        setDerivatives(nextDerivatives);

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
          btcBias: activeBtcBias,
          derivatives: nextDerivatives,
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
        Date.now(),
        btcBiasRef.current
      );
      setMarketSignals(scanned);
    };

    // Run as soon as pairs arrive or BTC bias updates, then every 12s
    evaluateMarket();
    const timer = setInterval(evaluateMarket, 12_000);
    return () => clearInterval(timer);
  }, [marketMode, selectedSymbol, pairs.length > 0, btcBias?.updatedAt, tickVersion]);

  const allSignals = useMemo(() => {
    const map = new Map<string, FullTradeSignal>();
    for (const s of coinSignals) map.set(s.id, s);
    for (const s of marketSignals) {
      if (!map.has(s.id)) map.set(s.id, s);
    }
    return Array.from(map.values()).sort((a, b) => {
      const aPass = a.aPlusStatus === 'PASSED' ? 1 : 0;
      const bPass = b.aPlusStatus === 'PASSED' ? 1 : 0;
      if (aPass !== bPass) return bPass - aPass;
      return b.confidencePct - a.confidencePct;
    });
  }, [coinSignals, marketSignals]);

  return {
    coinSignals,
    marketSignals,
    allSignals,
    regime,
    btcBias,
    derivatives,
    strictAPlusOnly,
    setStrictAPlusOnly,
    loading,
    lastUpdatedAt,
    refresh,
  };
}
