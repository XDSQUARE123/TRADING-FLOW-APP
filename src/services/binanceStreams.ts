import { useEffect, useRef, useState } from 'react';
import type {
  AggTradeItem,
  AggressorFlowState,
  ConnectionStatus,
  MarketMode,
  MarketPair,
  OpportunitySignal,
  OrderBookSnapshot,
  PricePoint,
  ScannerFilters,
} from '../types/market';
import {
  ROLLING_1M_TARGET_MS,
  ROLLING_BUFFER_RETENTION_MS,
  ROLLING_MIN_ANCHOR_AGE_MS,
  analyzeOrderBook,
  appendAggTrades,
  compute24hChangePct,
  computeBidPressure,
  createEmptyFlow,
  evaluateOpportunitySignals,
  updateRollingHistory,
  type SignalCooldownMap,
  type WallTrackerMap,
} from '../utils/scannerEngine';
import { stripUsdt } from '../utils/format';

interface BinanceRawTicker {
  s: string; // symbol
  c: string; // last price
  o?: string; // 24h open price (present in both !ticker@arr and !miniTicker@arr)
  P?: string; // 24h price change % (may be absent in !miniTicker@arr)
  q: string; // 24h quote volume (USDT)
  h: string; // 24h high
  l: string; // 24h low
  b?: string; // best bid price (spot)
  B?: string; // best bid qty (spot)
  a?: string; // best ask price (spot)
  A?: string; // best ask qty (spot)
  n?: number; // trade count
}

interface BinanceDepthPayload {
  bids?: Array<[string, string]>;
  asks?: Array<[string, string]>;
  b?: Array<[string, string]>;
  a?: Array<[string, string]>;
}

interface BinanceAggTradePayload {
  a: number; // aggTrade id
  p: string; // price
  q: string; // quantity
  T: number; // trade time
  m: boolean; // is buyer maker? (false => aggressive market buy)
}

interface EndpointConfig {
  tickerWs: string;
  depthWs: (symLower: string) => string;
  aggTradeWs: (symLower: string) => string;
  depthRest: (symUpper: string) => string;
  ticker24hrRest: string;
  bookTickerRest: string;
}

const SPOT_ENDPOINTS: EndpointConfig[] = [
  {
    tickerWs: 'wss://stream.binance.com:9443/ws/!ticker@arr',
    depthWs: (s) => `wss://stream.binance.com:9443/ws/${s}@depth20@100ms`,
    aggTradeWs: (s) => `wss://stream.binance.com:9443/ws/${s}@aggTrade`,
    depthRest: (s) => `https://api.binance.com/api/v3/depth?symbol=${s}&limit=20`,
    ticker24hrRest: 'https://api.binance.com/api/v3/ticker/24hr',
    bookTickerRest: 'https://api.binance.com/api/v3/ticker/bookTicker',
  },
  {
    tickerWs: 'wss://data-stream.binance.vision/ws/!ticker@arr',
    depthWs: (s) => `wss://data-stream.binance.vision/ws/${s}@depth20@100ms`,
    aggTradeWs: (s) => `wss://data-stream.binance.vision/ws/${s}@aggTrade`,
    depthRest: (s) => `https://data-api.binance.vision/api/v3/depth?symbol=${s}&limit=20`,
    ticker24hrRest: 'https://data-api.binance.vision/api/v3/ticker/24hr',
    bookTickerRest: 'https://data-api.binance.vision/api/v3/ticker/bookTicker',
  },
];

const FUTURES_ENDPOINTS: EndpointConfig[] = [
  {
    tickerWs: 'wss://fstream.binance.com/ws/!ticker@arr',
    depthWs: (s) => `wss://fstream.binance.com/ws/${s}@depth20@100ms`,
    aggTradeWs: (s) => `wss://fstream.binance.com/ws/${s}@aggTrade`,
    depthRest: (s) => `https://fapi.binance.com/fapi/v1/depth?symbol=${s}&limit=20`,
    ticker24hrRest: 'https://fapi.binance.com/fapi/v1/ticker/24hr',
    bookTickerRest: 'https://fapi.binance.com/fapi/v1/ticker/bookTicker',
  },
];

export const SPOT_TICKER_WS_URLS: readonly string[] = SPOT_ENDPOINTS.map((e) => e.tickerWs);
export const FUTURES_TICKER_WS_URLS: readonly string[] = FUTURES_ENDPOINTS.map((e) => e.tickerWs);
export const SPOT_TICKER_REST_URLS: readonly string[] = SPOT_ENDPOINTS.map((e) => e.ticker24hrRest);
export const FUTURES_TICKER_REST_URLS: readonly string[] = FUTURES_ENDPOINTS.map(
  (e) => e.ticker24hrRest
);

function closeSocketCleanly(ws: WebSocket | null) {
  if (!ws) return;
  ws.onopen = null;
  ws.onmessage = null;
  ws.onerror = null;
  ws.onclose = null;
  if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
    try {
      ws.close();
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Fallback market generator ONLY activated if all live Binance WebSocket & REST
 * endpoints are blocked or unreachable (e.g. geo-block / offline network).
 */
const FALLBACK_SEEDS: Array<{ symbol: string; price: number; vol: number; chg: number }> = [
  { symbol: 'BTCUSDT', price: 96420.5, vol: 3_420_000_000, chg: 2.84 },
  { symbol: 'ETHUSDT', price: 3685.4, vol: 1_940_000_000, chg: 4.12 },
  { symbol: 'SOLUSDT', price: 238.75, vol: 1_280_000_000, chg: 7.45 },
  { symbol: 'BNBUSDT', price: 718.3, vol: 540_000_000, chg: 1.92 },
  { symbol: 'XRPUSDT', price: 2.418, vol: 1_650_000_000, chg: 9.65 },
  { symbol: 'DOGEUSDT', price: 0.4285, vol: 1_120_000_000, chg: 5.38 },
  { symbol: 'SUIUSDT', price: 4.162, vol: 685_000_000, chg: 11.42 },
  { symbol: 'PEPEUSDT', price: 0.00002385, vol: 790_000_000, chg: 8.76 },
  { symbol: 'AVAXUSDT', price: 51.82, vol: 412_000_000, chg: -2.41 },
  { symbol: 'LINKUSDT', price: 24.94, vol: 398_000_000, chg: 6.18 },
  { symbol: 'ADAUSDT', price: 1.184, vol: 520_000_000, chg: -1.85 },
  { symbol: 'NEARUSDT', price: 7.42, vol: 275_000_000, chg: 4.91 },
  { symbol: 'RENDERUSDT', price: 9.64, vol: 215_000_000, chg: 10.22 },
  { symbol: 'APTUSDT', price: 14.12, vol: 196_000_000, chg: -3.65 },
  { symbol: 'ARBUSDT', price: 1.142, vol: 248_000_000, chg: 3.12 },
  { symbol: 'OPUSDT', price: 2.615, vol: 184_000_000, chg: -2.95 },
  { symbol: 'INJUSDT', price: 33.48, vol: 174_000_000, chg: 5.74 },
  { symbol: 'WIFUSDT', price: 3.412, vol: 465_000_000, chg: -4.82 },
  { symbol: 'FETUSDT', price: 2.045, vol: 229_000_000, chg: 6.89 },
  { symbol: 'TONUSDT', price: 6.72, vol: 192_000_000, chg: 1.44 },
  { symbol: 'AAVEUSDT', price: 268.4, vol: 218_000_000, chg: 4.32 },
  { symbol: 'TAOUSDT', price: 642.5, vol: 164_000_000, chg: 8.15 },
  { symbol: 'TRXUSDT', price: 0.3125, vol: 315_000_000, chg: 2.1 },
  { symbol: 'LTCUSDT', price: 132.8, vol: 264_000_000, chg: -1.12 },
];

export interface BinanceScannerResult {
  pairs: MarketPair[];
  signals: OpportunitySignal[];
  orderBook: OrderBookSnapshot | null;
  aggressorFlow: AggressorFlowState;
  connectionStatus: ConnectionStatus;
  activeEndpointLabel: string;
  lastHeartbeatAt: number;
  clearSignals: () => void;
  forceReconnect: () => void;
}

export function useBinanceScanner(
  marketMode: MarketMode,
  selectedSymbol: string,
  filters: ScannerFilters,
  onHighConvictionSignal?: (signal: OpportunitySignal) => void
): BinanceScannerResult {
  const [pairs, setPairs] = useState<MarketPair[]>([]);
  const [signals, setSignals] = useState<OpportunitySignal[]>([]);
  const [orderBook, setOrderBook] = useState<OrderBookSnapshot | null>(null);
  const [aggressorFlow, setAggressorFlow] = useState<AggressorFlowState>(() =>
    createEmptyFlow(selectedSymbol)
  );
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [activeEndpointLabel, setActiveEndpointLabel] = useState<string>('Binance Spot');
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<number>(() => Date.now());
  const [reconnectNonce, setReconnectNonce] = useState<number>(0);

  // Refs for 60 FPS high-frequency buffering without triggering React re-renders per tick
  const pairsMapRef = useRef<Map<string, MarketPair>>(new Map());
  const historyMapRef = useRef<Map<string, PricePoint[]>>(new Map());
  const open24hMapRef = useRef<Map<string, number>>(new Map());
  const bookTickerRef = useRef<Map<string, { b: number; B: number; a: number; A: number }>>(new Map());
  const signalsRef = useRef<OpportunitySignal[]>([]);
  const cooldownsRef = useRef<SignalCooldownMap>({});
  const wallTrackerRef = useRef<WallTrackerMap>({});
  const latestBookRef = useRef<OrderBookSnapshot | null>(null);
  const pendingTradesRef = useRef<AggTradeItem[]>([]);
  const flowStateRef = useRef<AggressorFlowState>(createEmptyFlow(selectedSymbol));
  const filtersRef = useRef<ScannerFilters>(filters);
  const alertCallbackRef = useRef(onHighConvictionSignal);
  const isFallbackRef = useRef<boolean>(false);
  const activeEndpointIdxRef = useRef<number>(0);
  const lastWsTickRef = useRef<number>(0);
  const lastRealWsTickRef = useRef<number>(0);
  const selectedSymbolRef = useRef<string>(selectedSymbol);

  filtersRef.current = filters;
  alertCallbackRef.current = onHighConvictionSignal;
  selectedSymbolRef.current = selectedSymbol;

  // 1. All-market ticker stream (!ticker@arr) for Spot or USD-M Futures
  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let wsWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackInterval: ReturnType<typeof setInterval> | null = null;
    let restRefreshInterval: ReturnType<typeof setInterval> | null = null;
    let reconnectAttempts = 0;

    const endpoints = marketMode === 'spot' ? SPOT_ENDPOINTS : FUTURES_ENDPOINTS;
    activeEndpointIdxRef.current = 0;
    isFallbackRef.current = false;
    lastWsTickRef.current = 0;
    lastRealWsTickRef.current = 0;

    // Reset market buffers when toggling Spot / USD-M Futures
    pairsMapRef.current.clear();
    historyMapRef.current.clear();
    open24hMapRef.current.clear();
    bookTickerRef.current.clear();
    signalsRef.current = [];
    cooldownsRef.current = {};
    setPairs([]);
    setSignals([]);
    setConnectionStatus('connecting');
    setActiveEndpointLabel(marketMode === 'spot' ? 'Binance Spot' : 'Binance USD-M Futures');

    const startFallbackEngine = () => {
      if (disposed || isFallbackRef.current) return;
      isFallbackRef.current = true;
      setConnectionStatus('fallback');
      setActiveEndpointLabel(
        marketMode === 'spot' ? 'Spot Mirror (Simulated Fallback)' : 'Futures Mirror (Simulated Fallback)'
      );

      const now0 = Date.now();
      for (const seed of FALLBACK_SEEDS) {
        const multiplier = marketMode === 'futures' ? 1.0006 : 1;
        const price = seed.price * multiplier;
        const bidP = 42 + ((seed.symbol.charCodeAt(0) * 13) % 38);
        const pair: MarketPair = {
          symbol: seed.symbol,
          baseAsset: stripUsdt(seed.symbol),
          price,
          prevPrice: price,
          change24hPct: seed.chg,
          change1mPct: (Math.random() - 0.44) * 1.4,
          quoteVolume24h: seed.vol,
          volumeSurgeRatio: 1 + Math.random() * 2.2,
          high24h: price * 1.06,
          low24h: price * 0.94,
          bestBid: price * 0.9998,
          bestBidQty: (150_000 * (bidP / 100)) / price,
          bestAsk: price * 1.0002,
          bestAskQty: (150_000 * ((100 - bidP) / 100)) / price,
          bidPressurePct: bidP,
          trades24h: Math.floor(seed.vol / 1400),
          updatedAt: now0,
        };
        pairsMapRef.current.set(seed.symbol, pair);
        historyMapRef.current.set(seed.symbol, [
          { ts: now0 - 25_000, price: price * (1 - pair.change1mPct / 100), quoteVolume: seed.vol * 0.998 },
          { ts: now0, price, quoteVolume: seed.vol },
        ]);
      }

      let tickStep = 0;
      fallbackInterval = setInterval(() => {
        if (disposed || !isFallbackRef.current) return;
        const now = Date.now();
        tickStep++;
        // Pick 1 pair every few ticks to generate an organic spike so the radar stays lively
        const spikeIndex = tickStep % 5 === 0 ? (tickStep * 7) % FALLBACK_SEEDS.length : -1;

        let idx = 0;
        for (const [symbol, existing] of pairsMapRef.current.entries()) {
          const isSpike = idx === spikeIndex;
          const drift = isSpike
            ? (Math.random() > 0.35 ? 1 : -1) * (0.011 + Math.random() * 0.012)
            : (Math.random() - 0.495) * 0.0028;
          const nextPrice = Math.max(0.000001, existing.price * (1 + drift));
          const addedVol = (existing.quoteVolume24h / 86_400) * (isSpike ? 6.5 : 1.15);
          const nextVol = existing.quoteVolume24h + addedVol;

          const hist = historyMapRef.current.get(symbol) ?? [];
          const { history, change1mPct, volumeSurgeRatio } = updateRollingHistory(
            hist,
            now,
            nextPrice,
            nextVol,
            {
              retentionMs: ROLLING_BUFFER_RETENTION_MS,
              targetWindowMs: ROLLING_1M_TARGET_MS,
              minAnchorAgeMs: ROLLING_MIN_ANCHOR_AGE_MS,
            }
          );
          historyMapRef.current.set(symbol, history);

          const pressureShift = isSpike ? (drift > 0 ? 18 : -18) : (Math.random() - 0.5) * 8;
          const nextPressure = Math.max(12, Math.min(88, existing.bidPressurePct + pressureShift));

          pairsMapRef.current.set(symbol, {
            ...existing,
            prevPrice: existing.price,
            price: nextPrice,
            change24hPct: existing.change24hPct + drift * 100,
            change1mPct,
            quoteVolume24h: nextVol,
            volumeSurgeRatio: isSpike ? Math.max(volumeSurgeRatio, 4.1) : volumeSurgeRatio,
            bestBid: nextPrice * 0.99985,
            bestAsk: nextPrice * 1.00015,
            bidPressurePct: nextPressure,
            updatedAt: now,
          });
          idx++;
        }
        lastWsTickRef.current = now;
      }, 650);
    };

    const bootstrapRestTickers = async (
      candidateEndpoints: EndpointConfig[],
      isSilentWsRefresh = false
    ) => {
      for (const endpoint of candidateEndpoints) {
        if (disposed) return;
        try {
          const [tickerRes, bookRes] = await Promise.allSettled([
            fetch(endpoint.ticker24hrRest),
            fetch(endpoint.bookTickerRest),
          ]);

          if (bookRes.status === 'fulfilled' && bookRes.value.ok && !disposed) {
            const rows = (await bookRes.value.json()) as Array<{
              symbol: string;
              bidPrice: string;
              bidQty: string;
              askPrice: string;
              askQty: string;
            }>;
            if (Array.isArray(rows)) {
              for (const r of rows) {
                if (!r.symbol?.endsWith('USDT')) continue;
                bookTickerRef.current.set(r.symbol, {
                  b: Number(r.bidPrice) || 0,
                  B: Number(r.bidQty) || 0,
                  a: Number(r.askPrice) || 0,
                  A: Number(r.askQty) || 0,
                });
              }
            }
          }

          if (tickerRes.status === 'fulfilled' && tickerRes.value.ok && !disposed) {
            const rows = (await tickerRes.value.json()) as Array<{
              symbol: string;
              lastPrice: string;
              openPrice?: string;
              priceChangePercent?: string;
              quoteVolume: string;
              highPrice: string;
              lowPrice: string;
              bidPrice?: string;
              bidQty?: string;
              askPrice?: string;
              askQty?: string;
              count?: number;
            }>;
            if (!Array.isArray(rows)) continue;

            const now = Date.now();
            // If real WS resumed while this REST fetch was in flight, do not overwrite fresh WS ticks
            if (isSilentWsRefresh && now - lastRealWsTickRef.current < 4000) {
              return;
            }

            let loaded = 0;
            for (const r of rows) {
              if (!r.symbol?.endsWith('USDT')) continue;
              const price = Number(r.lastPrice);
              const quoteVol = Number(r.quoteVolume);
              if (!Number.isFinite(price) || price <= 0) continue;

              const open24h = Number(r.openPrice);
              if (Number.isFinite(open24h) && open24h > 0) {
                open24hMapRef.current.set(r.symbol, open24h);
              }

              const existing = pairsMapRef.current.get(r.symbol);
              const change24hPct = compute24hChangePct(
                price,
                open24h,
                r.priceChangePercent,
                existing?.change24hPct ?? 0
              );

              const bt = bookTickerRef.current.get(r.symbol);
              const bestBid = Number(r.bidPrice) || bt?.b || existing?.bestBid || price;
              const bestBidQty = Number(r.bidQty) || bt?.B || existing?.bestBidQty || 0;
              const bestAsk = Number(r.askPrice) || bt?.a || existing?.bestAsk || price;
              const bestAskQty = Number(r.askQty) || bt?.A || existing?.bestAskQty || 0;
              const bidPressurePct =
                bestBidQty > 0 || bestAskQty > 0
                  ? computeBidPressure(bestBid * bestBidQty, bestAsk * bestAskQty)
                  : existing?.bidPressurePct ?? 50;

              const existingHist = historyMapRef.current.get(r.symbol) ?? [];
              let nextChange1mPct = existing?.change1mPct ?? 0;
              let nextVolSurge = existing?.volumeSurgeRatio ?? 1;

              if (isSilentWsRefresh || existingHist.length === 0) {
                const rolled = updateRollingHistory(existingHist, now, price, quoteVol, {
                  retentionMs: ROLLING_BUFFER_RETENTION_MS,
                  targetWindowMs: ROLLING_1M_TARGET_MS,
                  minAnchorAgeMs: ROLLING_MIN_ANCHOR_AGE_MS,
                });
                historyMapRef.current.set(r.symbol, rolled.history);
                nextChange1mPct = rolled.change1mPct;
                nextVolSurge = rolled.volumeSurgeRatio;
              }

              if (
                !isSilentWsRefresh &&
                existing &&
                lastRealWsTickRef.current > 0 &&
                existing.updatedAt > now - 15_000
              ) {
                pairsMapRef.current.set(r.symbol, {
                  ...existing,
                  change24hPct:
                    Math.abs(existing.change24hPct) > 0.0001 ? existing.change24hPct : change24hPct,
                  high24h: existing.high24h || Number(r.highPrice) || price,
                  low24h: existing.low24h || Number(r.lowPrice) || price,
                  bestBid,
                  bestBidQty,
                  bestAsk,
                  bestAskQty,
                  bidPressurePct,
                });
              } else {
                pairsMapRef.current.set(r.symbol, {
                  symbol: r.symbol,
                  baseAsset: stripUsdt(r.symbol),
                  price,
                  prevPrice: existing?.price ?? price,
                  change24hPct,
                  change1mPct: nextChange1mPct,
                  quoteVolume24h: quoteVol,
                  volumeSurgeRatio: nextVolSurge,
                  high24h: Number(r.highPrice) || price,
                  low24h: Number(r.lowPrice) || price,
                  bestBid,
                  bestBidQty,
                  bestAsk,
                  bestAskQty,
                  bidPressurePct,
                  trades24h: Number(r.count) || 0,
                  updatedAt: now,
                });
              }
              loaded++;
            }
            if (loaded > 0) {
              lastWsTickRef.current = now;
              return;
            }
          }
        } catch {
          // Try next REST mirror endpoint
        }
      }
    };

    const connect = () => {
      if (disposed) return;
      const startIdx = activeEndpointIdxRef.current % endpoints.length;
      const ep = endpoints[startIdx];
      const orderedRestEndpoints = [
        ...endpoints.slice(startIdx),
        ...endpoints.slice(0, startIdx),
      ];
      if (pairsMapRef.current.size === 0) {
        void bootstrapRestTickers(orderedRestEndpoints, false);
      }

      let receivedMessageOnThisSocket = false;
      if (wsWatchdogTimer) clearTimeout(wsWatchdogTimer);
      if (endpoints.length > 1) {
        wsWatchdogTimer = setTimeout(() => {
          if (!disposed && !receivedMessageOnThisSocket) {
            activeEndpointIdxRef.current = (activeEndpointIdxRef.current + 1) % endpoints.length;
            closeSocketCleanly(ws);
            connect();
          }
        }, 3500);
      }

      if (fallbackTimer) clearTimeout(fallbackTimer);
      fallbackTimer = setTimeout(() => {
        if (!disposed && lastWsTickRef.current === 0 && pairsMapRef.current.size === 0) {
          // Try next endpoint if available before entering fallback
          if (activeEndpointIdxRef.current + 1 < endpoints.length) {
            activeEndpointIdxRef.current += 1;
            closeSocketCleanly(ws);
            connect();
          } else {
            startFallbackEngine();
          }
        }
      }, 6500);

      try {
        ws = new WebSocket(ep.tickerWs);
      } catch {
        startFallbackEngine();
        return;
      }

      ws.onopen = () => {
        if (disposed) return;
        reconnectAttempts = 0;
        isFallbackRef.current = false;
        if (fallbackInterval) {
          clearInterval(fallbackInterval);
          fallbackInterval = null;
        }
        setConnectionStatus('live');
        setActiveEndpointLabel(
          marketMode === 'spot' ? 'Binance Spot' : 'Binance USD-M Futures'
        );
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        let payload: BinanceRawTicker[];
        try {
          const parsed = JSON.parse(event.data as string);
          payload = Array.isArray(parsed) ? parsed : [];
        } catch {
          return;
        }
        if (payload.length === 0) return;

        const now = Date.now();
        receivedMessageOnThisSocket = true;
        if (wsWatchdogTimer) {
          clearTimeout(wsWatchdogTimer);
          wsWatchdogTimer = null;
        }
        lastWsTickRef.current = now;
        lastRealWsTickRef.current = now;
        if (isFallbackRef.current) {
          isFallbackRef.current = false;
          if (fallbackInterval) {
            clearInterval(fallbackInterval);
            fallbackInterval = null;
          }
          setConnectionStatus('live');
        }

        for (const t of payload) {
          if (!t.s || !t.s.endsWith('USDT')) continue;
          const price = Number(t.c);
          const quoteVol = Number(t.q);
          if (!Number.isFinite(price) || price <= 0) continue;

          const existing = pairsMapRef.current.get(t.s);
          const hist = historyMapRef.current.get(t.s) ?? [];
          const { history, change1mPct, volumeSurgeRatio } = updateRollingHistory(
            hist,
            now,
            price,
            quoteVol,
            {
              retentionMs: ROLLING_BUFFER_RETENTION_MS,
              targetWindowMs: ROLLING_1M_TARGET_MS,
              minAnchorAgeMs: ROLLING_MIN_ANCHOR_AGE_MS,
            }
          );
          historyMapRef.current.set(t.s, history);

          const rawOpen24h = Number(t.o);
          if (Number.isFinite(rawOpen24h) && rawOpen24h > 0) {
            open24hMapRef.current.set(t.s, rawOpen24h);
          }
          const open24h =
            Number.isFinite(rawOpen24h) && rawOpen24h > 0
              ? rawOpen24h
              : open24hMapRef.current.get(t.s);
          const change24hPct = compute24hChangePct(
            price,
            open24h,
            t.P,
            existing?.change24hPct ?? 0
          );

          const bt = bookTickerRef.current.get(t.s);
          const bestBid = Number(t.b) || bt?.b || existing?.bestBid || price;
          const bestBidQty = Number(t.B) || bt?.B || existing?.bestBidQty || 0;
          const bestAsk = Number(t.a) || bt?.a || existing?.bestAsk || price;
          const bestAskQty = Number(t.A) || bt?.A || existing?.bestAskQty || 0;

          let bidPressurePct = existing?.bidPressurePct ?? 50;
          if (bestBidQty > 0 || bestAskQty > 0) {
            bidPressurePct = computeBidPressure(bestBid * bestBidQty, bestAsk * bestAskQty);
          } else if (selectedSymbolRef.current === t.s && latestBookRef.current) {
            bidPressurePct = latestBookRef.current.bidPressurePct;
          }

          pairsMapRef.current.set(t.s, {
            symbol: t.s,
            baseAsset: stripUsdt(t.s),
            price,
            prevPrice: existing?.price ?? price,
            change24hPct,
            change1mPct,
            quoteVolume24h: quoteVol,
            volumeSurgeRatio,
            high24h: Number(t.h) || existing?.high24h || price,
            low24h: Number(t.l) || existing?.low24h || price,
            bestBid,
            bestBidQty,
            bestAsk,
            bestAskQty,
            bidPressurePct,
            trades24h: Number(t.n) || existing?.trades24h || 0,
            updatedAt: now,
          });
        }
      };

      ws.onerror = () => {
        if (disposed) return;
        closeSocketCleanly(ws);
      };

      ws.onclose = () => {
        if (disposed) return;
        if (wsWatchdogTimer) {
          clearTimeout(wsWatchdogTimer);
          wsWatchdogTimer = null;
        }
        reconnectAttempts++;
        // Always rotate mirror when this WS socket closed without delivering any ticks (even if REST already populated pairs)
        if (!receivedMessageOnThisSocket && endpoints.length > 1) {
          activeEndpointIdxRef.current = (activeEndpointIdxRef.current + 1) % endpoints.length;
        }
        if (reconnectAttempts >= 2 && pairsMapRef.current.size === 0) {
          startFallbackEngine();
        } else if (!isFallbackRef.current) {
          setConnectionStatus('reconnecting');
        }

        const backoff = !receivedMessageOnThisSocket && reconnectAttempts <= endpoints.length
          ? 450
          : Math.min(15_000, 1200 * Math.pow(1.6, Math.min(reconnectAttempts, 6)));
        reconnectTimer = setTimeout(() => {
          connect();
        }, backoff);
      };
    };

    connect();

    // Silent-WS REST safety net: if WS is blocked/silent > 5.5s, poll /ticker/24hr so 1m % and 24h % stay live
    restRefreshInterval = setInterval(() => {
      if (disposed || isFallbackRef.current) return;
      if (Date.now() - lastRealWsTickRef.current > 5500) {
        const startIdx = activeEndpointIdxRef.current % endpoints.length;
        const ordered = [...endpoints.slice(startIdx), ...endpoints.slice(0, startIdx)];
        void bootstrapRestTickers(ordered, true);
      }
    }, 5500);

    // Throttled 300ms UI flush loop (keeps React at smooth 60 FPS under heavy tick volume)
    const uiFlushInterval = setInterval(() => {
      if (disposed) return;
      const snapshotPairs = Array.from(pairsMapRef.current.values());
      if (snapshotPairs.length === 0) return;

      const now = Date.now();
      const freshSignals = evaluateOpportunitySignals(
        snapshotPairs,
        filtersRef.current,
        cooldownsRef.current,
        now,
        latestBookRef.current
      );

      if (freshSignals.length > 0) {
        signalsRef.current = [...freshSignals, ...signalsRef.current].slice(0, 80);
        setSignals(signalsRef.current);

        const highConviction = freshSignals.find((s) => s.conviction === 'high');
        if (highConviction && alertCallbackRef.current) {
          alertCallbackRef.current(highConviction);
        }
      }

      setPairs(snapshotPairs);
      if (lastWsTickRef.current > 0) {
        setLastHeartbeatAt(lastWsTickRef.current);
      }
    }, 300);

    return () => {
      disposed = true;
      closeSocketCleanly(ws);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (wsWatchdogTimer) clearTimeout(wsWatchdogTimer);
      if (fallbackInterval) clearInterval(fallbackInterval);
      if (restRefreshInterval) clearInterval(restRefreshInterval);
      clearInterval(uiFlushInterval);
    };
  }, [marketMode, reconnectNonce]);

  // 2. Selected Symbol Deep Order Book (@depth20@100ms + REST snapshot) & Aggressor Tape (@aggTrade)
  useEffect(() => {
    let disposed = false;
    let depthWs: WebSocket | null = null;
    let aggWs: WebSocket | null = null;
    let fallbackBookInterval: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const symUpper = selectedSymbol.toUpperCase();
    const symLower = selectedSymbol.toLowerCase();
    const endpoints = marketMode === 'spot' ? SPOT_ENDPOINTS : FUTURES_ENDPOINTS;

    // Reset per-symbol state cleanly
    wallTrackerRef.current = {};
    latestBookRef.current = null;
    pendingTradesRef.current = [];
    flowStateRef.current = createEmptyFlow(symUpper);
    setOrderBook(null);
    setAggressorFlow(flowStateRef.current);

    let gotRealDepth = false;
    let gotRealTrades = false;

    const fetchInitialDepth = async () => {
      for (const ep of endpoints) {
        try {
          const res = await fetch(ep.depthRest(symUpper));
          if (!res.ok || disposed) continue;
          const data = (await res.json()) as BinanceDepthPayload;
          const rawBids = data.bids ?? data.b ?? [];
          const rawAsks = data.asks ?? data.a ?? [];
          if (rawBids.length > 0 && rawAsks.length > 0) {
            gotRealDepth = true;
            const snap = analyzeOrderBook(
              symUpper,
              rawBids,
              rawAsks,
              filtersRef.current.whaleMultiplier,
              wallTrackerRef.current,
              Date.now(),
              20
            );
            latestBookRef.current = snap;
            setOrderBook(snap);
            return;
          }
        } catch {
          // Try next endpoint
        }
      }
    };

    void fetchInitialDepth();

    const connectSymbolStreams = (epIdx: number) => {
      if (disposed) return;
      const ep = endpoints[epIdx % endpoints.length];

      try {
        depthWs = new WebSocket(ep.depthWs(symLower));
        depthWs.onmessage = (event) => {
          if (disposed) return;
          try {
            const data = JSON.parse(event.data as string) as BinanceDepthPayload;
            const rawBids = data.bids ?? data.b ?? [];
            const rawAsks = data.asks ?? data.a ?? [];
            if (rawBids.length === 0 || rawAsks.length === 0) return;

            gotRealDepth = true;
            const snap = analyzeOrderBook(
              symUpper,
              rawBids,
              rawAsks,
              filtersRef.current.whaleMultiplier,
              wallTrackerRef.current,
              Date.now(),
              20
            );
            latestBookRef.current = snap;

            // Sync live deep bidPressure back into the ticker map for accurate radar pressure
            const pair = pairsMapRef.current.get(symUpper);
            if (pair) {
              pairsMapRef.current.set(symUpper, {
                ...pair,
                bidPressurePct: snap.bidPressurePct,
              });
            }
          } catch {
            // ignore malformed frame
          }
        };

        depthWs.onerror = () => {
          closeSocketCleanly(depthWs);
        };

        depthWs.onclose = () => {
          if (disposed || isFallbackRef.current) return;
          reconnectTimer = setTimeout(() => {
            if (!disposed && !isFallbackRef.current) {
              connectSymbolStreams((epIdx + 1) % endpoints.length);
            }
          }, 2500);
        };
      } catch {
        // Fallback handles synthetic depth if offline
      }

      try {
        aggWs = new WebSocket(ep.aggTradeWs(symLower));
        aggWs.onmessage = (event) => {
          if (disposed) return;
          try {
            const t = JSON.parse(event.data as string) as BinanceAggTradePayload;
            const price = Number(t.p);
            const qty = Number(t.q);
            if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0) return;
            gotRealTrades = true;
            pendingTradesRef.current.push({
              id: `${t.a}-${t.T}`,
              price,
              qty,
              notionalUsd: price * qty,
              isBuy: !t.m,
              timestamp: t.T || Date.now(),
            });
          } catch {
            // ignore malformed frame
          }
        };
        aggWs.onerror = () => {
          closeSocketCleanly(aggWs);
        };
      } catch {
        // ignore
      }
    };

    connectSymbolStreams(activeEndpointIdxRef.current);

    // Fallback depth + aggressor generator if Binance WS is blocked in current network
    const fallbackWatch = setTimeout(() => {
      if (disposed || (gotRealDepth && gotRealTrades)) return;

      let whaleBidIdx = 3;
      let whaleAskIdx = 5;
      let step = 0;

      fallbackBookInterval = setInterval(() => {
        if (disposed || gotRealDepth) return;
        const pair = pairsMapRef.current.get(symUpper);
        const refPrice = pair?.price ?? 96400;
        const tick = refPrice >= 1000 ? 0.5 : refPrice >= 10 ? 0.02 : refPrice * 0.0004;
        const now = Date.now();
        step++;

        // Occasionally shift a whale wall to simulate resting vs spoofing behavior
        if (step % 28 === 0) {
          whaleAskIdx = whaleAskIdx === 5 ? 8 : 5;
        }

        const rawBids: Array<[string, string]> = [];
        const rawAsks: Array<[string, string]> = [];

        for (let i = 0; i < 16; i++) {
          const bidPrice = refPrice - tick * (i + 0.5);
          const askPrice = refPrice + tick * (i + 0.5);
          const baseNotional = 18_000 + ((i * 7919 + step * 31) % 24_000);
          const bidNotional = i === whaleBidIdx ? baseNotional * 7.8 : baseNotional * (1 + Math.random() * 0.45);
          const askNotional = i === whaleAskIdx ? baseNotional * 6.4 : baseNotional * (0.85 + Math.random() * 0.45);
          rawBids.push([bidPrice.toFixed(8), (bidNotional / bidPrice).toFixed(6)]);
          rawAsks.push([askPrice.toFixed(8), (askNotional / askPrice).toFixed(6)]);
        }

        latestBookRef.current = analyzeOrderBook(
          symUpper,
          rawBids,
          rawAsks,
          filtersRef.current.whaleMultiplier,
          wallTrackerRef.current,
          now,
          16
        );

        if (!gotRealTrades) {
          const tradeCount = 2 + (step % 3);
          for (let k = 0; k < tradeCount; k++) {
            const isBuy = Math.random() > 0.43;
            const tradePrice = isBuy ? refPrice + tick * 0.4 : refPrice - tick * 0.4;
            const notional = (Math.random() > 0.88 ? 85_000 : 8_000) * (0.5 + Math.random());
            pendingTradesRef.current.push({
              id: `fb-${now}-${k}`,
              price: tradePrice,
              qty: notional / tradePrice,
              notionalUsd: notional,
              isBuy,
              timestamp: now,
            });
          }
        }
      }, 450);
    }, 3200);

    // Throttled 250ms inspector flush (order book + aggressor CVD tape)
    const inspectorFlush = setInterval(() => {
      if (disposed) return;
      if (latestBookRef.current) {
        setOrderBook({ ...latestBookRef.current });
      }
      if (pendingTradesRef.current.length > 0) {
        const batch = pendingTradesRef.current;
        pendingTradesRef.current = [];
        flowStateRef.current = appendAggTrades(flowStateRef.current, batch, 36);
        setAggressorFlow(flowStateRef.current);
      }
    }, 250);

    return () => {
      disposed = true;
      closeSocketCleanly(depthWs);
      closeSocketCleanly(aggWs);
      clearTimeout(fallbackWatch);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (fallbackBookInterval) clearInterval(fallbackBookInterval);
      clearInterval(inspectorFlush);
    };
  }, [marketMode, selectedSymbol, reconnectNonce]);

  const clearSignals = () => {
    signalsRef.current = [];
    cooldownsRef.current = {};
    setSignals([]);
  };

  const forceReconnect = () => {
    setReconnectNonce((n) => n + 1);
  };

  return {
    pairs,
    signals,
    orderBook,
    aggressorFlow,
    connectionStatus,
    activeEndpointLabel,
    lastHeartbeatAt,
    clearSignals,
    forceReconnect,
  };
}
