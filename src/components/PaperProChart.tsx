import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Logical,
  type SeriesType,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Bell, Eye, EyeOff, Scissors, SlidersHorizontal, X } from 'lucide-react';
import type {
  CandleBar,
  ManualOrderRequest,
  MarketMode,
  MarketPair,
  MoneyManagementPlan,
  OrderBookSnapshot,
  PaperPortfolioSettings,
  PaperTrade,
  SpotHolding,
} from '../types/market';
import type { PaperTradeLevelPatch } from '../utils/paperTradingEngine';
import {
  fetchBinanceKlines,
  getCandleCloseTimeMs,
  getKlineWsUrls,
  intervalToSeconds,
  type ProChartInterval,
} from '../services/binanceKlines';
import {
  computeADXSeries,
  computeATRSeries,
  computeBollingerSeries,
  computeEMASeries,
  computeMACDSeries,
  computeRSISeries,
  computeStochRSISeries,
  computeVWAPSeries,
} from '../utils/technicalIndicators';
import { formatCompactUsd, formatPrice, stripUsdt } from '../utils/format';
import { playSignalChime } from '../utils/sound';
import { useTheme } from '../hooks/useTheme';
import { useBarReplay } from '../hooks/useBarReplay';
import {
  computeHeikinAshi,
  computeRrBoxMetrics,
  computeSMASeries,
  computeSupertrendSeries,
  createDefaultIndicators,
  evaluatePriceAlerts,
  formatCandleCountdown,
  formatIndicatorLabel,
  snapPriceToCandleOhlc,
  type IndicatorCatalogEntry,
} from './prochart/proChartMath';
import type {
  ChartContextMenuState,
  ChartDrawing,
  CrosshairSyncPayload,
  DrawingToolId,
  IndicatorInstance,
  PositionRrDrawing,
  PriceAlertItem,
  ProChartStyle,
  ReplayMode,
  SplitLayoutMode,
  SplitSyncConfig,
  VpvrConfig,
  VpvrResult,
} from './prochart/proChartTypes';
import {
  computeVisibleRangeVpvr,
  DEFAULT_VPVR_CONFIG,
  sliceVisibleCandles,
} from './prochart/vpvrCalculator';
import { ProChartTopBar } from './prochart/ProChartTopBar';
import { ProChartLeftToolbar } from './prochart/ProChartLeftToolbar';
import { ProChartIndicatorsModal } from './prochart/ProChartIndicatorsModal';
import { ProChartDrawingOverlay, type ChartCoordBridge } from './prochart/ProChartDrawingOverlay';
import { VpvrOverlay } from './prochart/VpvrOverlay';
import { BarReplayBar, ReplaySandboxBanner } from './prochart/BarReplayBar';
import { ReplaySummaryModal } from './prochart/ReplaySummaryModal';

const DRAWINGS_KEY_PREFIX = 'depthflow_prochart_drawings_v1';
const ALERTS_KEY_PREFIX = 'depthflow_prochart_alerts_v1';
const INDICATORS_STORAGE_KEY = 'depthflow_prochart_indicators_v1';
const VPVR_STORAGE_KEY = 'depthflow_prochart_vpvr_v1';

export interface PaperProChartProps {
  symbol: string;
  marketMode: MarketMode;
  pairs: MarketPair[];
  orderBook: OrderBookSnapshot | null;
  trades: PaperTrade[];
  spotHoldings: SpotHolding[];
  settings: PaperPortfolioSettings;
  activePlan: MoneyManagementPlan;
  equityUsd: number;
  availableBalanceUsd: number;
  getLiveMarketQuote: (
    symbol: string,
    mode: MarketMode
  ) => { price: number; bid: number; ask: number };
  onSelectSymbol: (symbol: string) => void;
  onSubmitOrder: (request: ManualOrderRequest) => void;
  onModifyTradeLevels: (tradeId: string, patch: PaperTradeLevelPatch) => void;
  onCloseTrade: (tradeId: string) => void;
  onReverseTrade: (tradeId: string) => void;
  onCancelOrder: (tradeId: string) => void;
  onNotifyAlert: (title: string, message: string, kind?: 'success' | 'warning' | 'rejected') => void;
  // Phase 2 Multi-Chart Split Screen & Sync optional props
  paneId?: string;
  paneLabel?: string;
  compactMode?: boolean;
  hideLeftToolbar?: boolean;
  splitHeightOverride?: number;
  isFocusedPane?: boolean;
  intervalOverride?: ProChartInterval;
  onIntervalChange?: (interval: ProChartInterval) => void;
  chartStyleOverride?: ProChartStyle;
  onChartStyleChange?: (style: ProChartStyle) => void;
  splitLayout?: SplitLayoutMode;
  splitSync?: SplitSyncConfig;
  onChangeSplitLayout?: (layout: SplitLayoutMode) => void;
  onChangeSplitSync?: (patch: Partial<SplitSyncConfig>) => void;
  externalActiveTool?: DrawingToolId;
  onExternalActiveToolChange?: (tool: DrawingToolId) => void;
  externalMagnet?: boolean;
  externalLocked?: boolean;
  externalHidden?: boolean;
  clearDrawingsSignal?: number;
  externalCrosshair?: CrosshairSyncPayload | null;
  onEmitCrosshair?: (payload: CrosshairSyncPayload) => void;
}

function toTs(sec: number): UTCTimestamp {
  return sec as UTCTimestamp;
}

function loadJsonFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getProChartThemeOptions(isDark: boolean, logScale: boolean, autoScale: boolean) {
  return {
    layout: {
      background: { type: ColorType.Solid, color: isDark ? '#0D1017' : '#FFFFFF' },
      textColor: isDark ? '#9CA3B5' : '#475569',
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: 11,
      panes: {
        separatorColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.12)',
        separatorHoverColor: 'rgba(75, 123, 255, 0.55)',
        enableResize: true,
      },
    },
    grid: {
      vertLines: { color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.055)' },
      horzLines: { color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.055)' },
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: 'rgba(75, 123, 255, 0.55)', labelBackgroundColor: '#4B7BFF' },
      horzLine: { color: 'rgba(75, 123, 255, 0.55)', labelBackgroundColor: '#4B7BFF' },
    },
    rightPriceScale: {
      borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.1)',
      mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      autoScale,
      minimumWidth: 74,
    },
    timeScale: {
      borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.1)',
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 16,
    },
  };
}

function formatCutTimestamp(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const mon = d.toLocaleString('en-US', { month: 'short' });
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${mon} ${day} ${hh}:${mm}`;
}

export function PaperProChart({
  symbol,
  marketMode,
  pairs,
  orderBook,
  trades,
  spotHoldings,
  settings,
  activePlan,
  equityUsd,
  availableBalanceUsd,
  getLiveMarketQuote,
  onSelectSymbol,
  onSubmitOrder,
  onModifyTradeLevels,
  onCloseTrade,
  onReverseTrade,
  onCancelOrder,
  onNotifyAlert,
  paneId = 'pane-1',
  paneLabel,
  compactMode = false,
  hideLeftToolbar = false,
  splitHeightOverride,
  isFocusedPane = true,
  intervalOverride,
  onIntervalChange,
  chartStyleOverride,
  onChartStyleChange,
  splitLayout,
  splitSync,
  onChangeSplitLayout,
  onChangeSplitSync,
  externalActiveTool,
  onExternalActiveToolChange,
  externalMagnet,
  externalLocked,
  externalHidden,
  clearDrawingsSignal,
  externalCrosshair,
  onEmitCrosshair,
}: PaperProChartProps) {
  const { isDark } = useTheme();
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  const [internalInterval, setInternalInterval] = useState<ProChartInterval>('15m');
  const [internalChartStyle, setInternalChartStyle] = useState<ProChartStyle>('candles');
  const interval = intervalOverride ?? internalInterval;
  const chartStyle = chartStyleOverride ?? internalChartStyle;

  const handleSelectInterval = useCallback(
    (next: ProChartInterval) => {
      setInternalInterval(next);
      onIntervalChange?.(next);
    },
    [onIntervalChange]
  );

  const handleSelectChartStyle = useCallback(
    (next: ProChartStyle) => {
      setInternalChartStyle(next);
      onChartStyleChange?.(next);
    },
    [onChartStyleChange]
  );

  const [indicators, setIndicators] = useState<IndicatorInstance[]>(() => {
    const saved = loadJsonFromStorage<IndicatorInstance[]>(INDICATORS_STORAGE_KEY, []);
    return Array.isArray(saved) && saved.length > 0 ? saved : createDefaultIndicators();
  });
  const [vpvrConfig, setVpvrConfig] = useState<VpvrConfig>(() => ({
    ...DEFAULT_VPVR_CONFIG,
    ...loadJsonFromStorage<Partial<VpvrConfig>>(VPVR_STORAGE_KEY, {}),
  }));
  const vpvrConfigRef = useRef<VpvrConfig>(vpvrConfig);
  vpvrConfigRef.current = vpvrConfig;
  const [vpvrResult, setVpvrResult] = useState<VpvrResult | null>(null);
  const [indicatorsModalOpen, setIndicatorsModalOpen] = useState(false);

  const [autoScale, setAutoScale] = useState(true);
  const [logScale, setLogScale] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Left toolbar state (supports external shared toolbar in split-screen mode)
  const [internalActiveTool, setInternalActiveTool] = useState<DrawingToolId>('cursor');
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [internalMagnet, setInternalMagnet] = useState(false);
  const [internalLocked, setInternalLocked] = useState(false);
  const [internalHidden, setInternalHidden] = useState(false);

  const activeTool = externalActiveTool ?? internalActiveTool;
  const setActiveTool = useCallback(
    (next: DrawingToolId) => {
      setInternalActiveTool(next);
      onExternalActiveToolChange?.(next);
    },
    [onExternalActiveToolChange]
  );
  const magnetEnabled = externalMagnet ?? internalMagnet;
  const drawingsLocked = externalLocked ?? internalLocked;
  const drawingsHidden = externalHidden ?? internalHidden;

  // Drawings & Alerts persisted per marketMode + symbol
  const drawingsStorageKey = `${DRAWINGS_KEY_PREFIX}:${marketMode}:${symbol}`;
  const alertsStorageKey = `${ALERTS_KEY_PREFIX}:${marketMode}:${symbol}`;
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() =>
    loadJsonFromStorage<ChartDrawing[]>(drawingsStorageKey, [])
  );
  const [alerts, setAlerts] = useState<PriceAlertItem[]>(() =>
    loadJsonFromStorage<PriceAlertItem[]>(alertsStorageKey, [])
  );
  const [contextMenu, setContextMenu] = useState<ChartContextMenuState | null>(null);

  // Clear drawings when shared split-screen toolbar triggers clear
  const prevClearSignalRef = useRef(clearDrawingsSignal ?? 0);
  useEffect(() => {
    if (clearDrawingsSignal && clearDrawingsSignal !== prevClearSignalRef.current) {
      prevClearSignalRef.current = clearDrawingsSignal;
      setDrawings([]);
      setSelectedDrawingId(null);
    }
  }, [clearDrawingsSignal]);

  // Quick Buy/Sell Floating Box amount (USDT margin / cost)
  const [quickMarginUsd, setQuickMarginUsd] = useState<string>(() =>
    String(Math.max(50, Math.round(settings.fixedMarginUsd || 250)))
  );

  // Raw fetched candles + Bar Replay state
  const [rawCandles, setRawCandles] = useState<CandleBar[]>([]);
  const [loading, setLoading] = useState(true);
  const [isFallback, setIsFallback] = useState(false);
  const [hoveredCandle, setHoveredCandle] = useState<CandleBar | null>(null);
  const [countdownText, setCountdownText] = useState<string>('--:--');
  const [renderTick, setRenderTick] = useState(0);
  const [containerSize, setContainerSize] = useState({ width: 800, height: 520 });
  const [replayHover, setReplayHover] = useState<{
    x: number;
    index: number;
    bar: CandleBar;
  } | null>(null);

  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const rawCandlesRef = useRef<CandleBar[]>([]);
  const prevTickPriceRef = useRef<number>(0);
  const isApplyingExternalCrosshairRef = useRef(false);
  const onEmitCrosshairRef = useRef(onEmitCrosshair);
  onEmitCrosshairRef.current = onEmitCrosshair;
  const vpvrRafRef = useRef<number | null>(null);
  const preservedReplayRangeRef = useRef<{
    key: string;
    from: number;
    to: number;
    len: number;
  } | null>(null);

  // Interactive Bar Replay + Isolated Sandbox Paper Trader
  const replay = useBarReplay({
    fullCandles: rawCandles,
    symbol,
    marketMode,
    interval,
    baseSettings: settings,
    activePlan,
    liveEquityUsd: equityUsd,
    isFocusedPane,
    onNotify: onNotifyAlert,
  });

  const isReplayActive = replay.mode === 'active';
  const isReplaySelecting = replay.mode === 'selecting';
  const replayModeRef = useRef<ReplayMode>(replay.mode);
  replayModeRef.current = replay.mode;

  // Strict zero-lookahead candles passed to chart series, indicators, and VPVR
  const effectiveCandles = isReplayActive ? replay.visibleCandles : rawCandles;
  const effectiveCandlesRef = useRef<CandleBar[]>(effectiveCandles);
  effectiveCandlesRef.current = effectiveCandles;

  // Auto-size quick order margin comfortably when entering Replay Sandbox with $100 default balance
  const prevReplayActiveRef = useRef(false);
  useEffect(() => {
    if (isReplayActive && !prevReplayActiveRef.current) {
      const currentVal = Number(quickMarginUsd) || 250;
      if (currentVal > replay.sandboxStartingBalance * 0.8) {
        setQuickMarginUsd(String(Math.max(10, Math.floor(replay.sandboxStartingBalance * 0.25))));
      }
    } else if (!isReplayActive && prevReplayActiveRef.current) {
      setQuickMarginUsd(String(Math.max(50, Math.round(settings.fixedMarginUsd || 250))));
    }
    prevReplayActiveRef.current = isReplayActive;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReplayActive, replay.sandboxStartingBalance]);

  // Reload drawings & alerts whenever marketMode or symbol changes
  useEffect(() => {
    setDrawings(loadJsonFromStorage<ChartDrawing[]>(drawingsStorageKey, []));
    setAlerts(loadJsonFromStorage<PriceAlertItem[]>(alertsStorageKey, []));
    setSelectedDrawingId(null);
    setContextMenu(null);
    if (marketMode === 'spot' && activeTool === 'short_rr') {
      setActiveTool('cursor');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawingsStorageKey, alertsStorageKey, marketMode]);

  useEffect(() => {
    try {
      localStorage.setItem(drawingsStorageKey, JSON.stringify(drawings));
    } catch {
      // ignore storage quota errors
    }
  }, [drawings, drawingsStorageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(alertsStorageKey, JSON.stringify(alerts));
    } catch {
      // ignore
    }
  }, [alerts, alertsStorageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(INDICATORS_STORAGE_KEY, JSON.stringify(indicators));
    } catch {
      // ignore
    }
  }, [indicators]);

  useEffect(() => {
    try {
      localStorage.setItem(VPVR_STORAGE_KEY, JSON.stringify(vpvrConfig));
    } catch {
      // ignore
    }
  }, [vpvrConfig]);

  // Live quote resolution (strictly isolated by marketMode, or Replay Sandbox bar price when active)
  const quote = getLiveMarketQuote(symbol, marketMode);
  const matchingPair = useMemo(
    () => pairs.find((p) => p.symbol === symbol),
    [pairs, symbol]
  );
  const latestCandle = effectiveCandles.at(-1) ?? null;
  const rawLivePrice =
    quote.price > 0
      ? quote.price
      : orderBook?.symbol === symbol && orderBook.midPrice > 0
        ? orderBook.midPrice
        : latestCandle?.close ?? matchingPair?.price ?? 0;

  const livePrice = isReplayActive ? (replay.currentBar?.close ?? 0) : rawLivePrice;

  const bestBid = isReplayActive
    ? livePrice > 0
      ? livePrice * 0.99995
      : 0
    : quote.bid > 0
      ? quote.bid
      : orderBook?.symbol === symbol && orderBook.bestBid > 0
        ? orderBook.bestBid
        : livePrice > 0
          ? livePrice * 0.99995
          : 0;

  const bestAsk = isReplayActive
    ? livePrice > 0
      ? livePrice * 1.00005
      : 0
    : quote.ask > 0
      ? quote.ask
      : orderBook?.symbol === symbol && orderBook.bestAsk > 0
        ? orderBook.bestAsk
        : livePrice > 0
          ? livePrice * 1.00005
          : 0;

  const spreadUsd = bestAsk > 0 && bestBid > 0 ? Math.max(0, bestAsk - bestBid) : 0;
  const change24hPct = matchingPair?.change24hPct ?? 0;

  // Route ALL trading state & actions to Isolated Replay Sandbox when Replay is active
  const activeTrades = isReplayActive ? replay.sandboxTrades : trades;
  const activeSpotHoldings = isReplayActive ? replay.sandboxSpotHoldings : spotHoldings;
  const activeSettings = isReplayActive ? replay.sandboxSettings : settings;
  const activeEquityUsd = isReplayActive ? replay.sandboxStats.equityUsd : equityUsd;
  const activeAvailableUsd = isReplayActive
    ? replay.sandboxStats.availableBalanceUsd
    : availableBalanceUsd;

  const activeOnSubmitOrder = isReplayActive ? replay.submitSandboxOrder : onSubmitOrder;
  const activeOnModifyLevels = isReplayActive ? replay.modifySandboxLevels : onModifyTradeLevels;
  const activeOnCloseTrade = isReplayActive ? replay.closeSandboxTrade : onCloseTrade;
  const activeOnReverseTrade = isReplayActive ? replay.reverseSandboxTrade : onReverseTrade;
  const activeOnCancelOrder = isReplayActive ? replay.cancelSandboxOrder : onCancelOrder;

  const currentSpotHolding = useMemo(
    () => activeSpotHoldings.find((h) => h.symbol === symbol && h.qty > 0) ?? null,
    [activeSpotHoldings, symbol]
  );

  // Keyboard shortcuts (Esc, Alt+T, Alt+H, Alt+F, Delete) — scoped to focused pane
  useEffect(() => {
    if (!isFocusedPane) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
        } else if (activeTool !== 'cursor') {
          setActiveTool('cursor');
        } else if (isFullscreen) {
          setIsFullscreen(false);
        } else {
          setSelectedDrawingId(null);
        }
        return;
      }
      if (e.altKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault();
        setActiveTool('trendline');
      } else if (e.altKey && (e.key === 'h' || e.key === 'H')) {
        e.preventDefault();
        setActiveTool('hline');
      } else if (e.altKey && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        setActiveTool('fib');
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingId && !drawingsLocked) {
        setDrawings((prev) => prev.filter((d) => d.id !== selectedDrawingId));
        setSelectedDrawingId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, contextMenu, drawingsLocked, isFocusedPane, isFullscreen, selectedDrawingId, setActiveTool]);

  // 1. Fetch historical klines + subscribe to live @kline_{interval} WebSocket
  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    let ws: WebSocket | null = null;
    let flushTimer: ReturnType<typeof setInterval> | null = null;
    let dirty = false;

    setLoading(true);
    setRawCandles([]);
    rawCandlesRef.current = [];
    preservedReplayRangeRef.current = null;

    const start = async () => {
      try {
        const { candles: loaded, isFallback: fb } = await fetchBinanceKlines(
          symbol,
          interval,
          marketMode,
          280,
          rawLivePrice,
          controller.signal
        );
        if (disposed) return;
        rawCandlesRef.current = loaded;
        setRawCandles(loaded);
        setIsFallback(fb);
        setLoading(false);

        const wsUrls = getKlineWsUrls(symbol, interval, marketMode);
        const connectWs = (idx: number) => {
          if (disposed || idx >= wsUrls.length) return;
          try {
            ws = new WebSocket(wsUrls[idx]);
            ws.onmessage = (event) => {
              if (disposed || replayModeRef.current !== 'idle') return;
              try {
                const payload = JSON.parse(event.data as string) as {
                  k?: {
                    t: number;
                    T: number;
                    o: string;
                    h: string;
                    l: string;
                    c: string;
                    v: string;
                  };
                };
                const k = payload.k;
                if (!k) return;
                const bar: CandleBar = {
                  time: Math.floor(k.t / 1000),
                  open: Number(k.o),
                  high: Number(k.h),
                  low: Number(k.l),
                  close: Number(k.c),
                  volume: Number(k.v),
                  closeTimeMs: Number(k.T) || undefined,
                };
                if (!Number.isFinite(bar.close) || bar.close <= 0) return;

                const list = rawCandlesRef.current;
                const last = list[list.length - 1];
                if (last && last.time === bar.time) {
                  list[list.length - 1] = bar;
                } else if (!last || bar.time > last.time) {
                  list.push(bar);
                  if (list.length > 320) list.shift();
                }

                // Live series fast-path for standard candles / line / area
                if (
                  mainSeriesRef.current &&
                  chartStyle !== 'heikin_ashi' &&
                  replayModeRef.current === 'idle'
                ) {
                  if (chartStyle === 'line' || chartStyle === 'area') {
                    mainSeriesRef.current.update({
                      time: toTs(bar.time),
                      value: bar.close,
                    } as never);
                  } else {
                    mainSeriesRef.current.update({
                      time: toTs(bar.time),
                      open: bar.open,
                      high: bar.high,
                      low: bar.low,
                      close: bar.close,
                    } as never);
                  }
                }
                dirty = true;
              } catch {
                // ignore malformed frame
              }
            };
            ws.onerror = () => ws?.close();
            ws.onclose = () => {
              if (!disposed && idx + 1 < wsUrls.length) {
                connectWs(idx + 1);
              }
            };
          } catch {
            // fallback already loaded
          }
        };

        connectWs(0);

        flushTimer = setInterval(() => {
          if (!disposed && dirty && replayModeRef.current === 'idle') {
            dirty = false;
            setRawCandles([...rawCandlesRef.current]);
          }
        }, 1200);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError' && !disposed) {
          setLoading(false);
        }
      }
    };

    void start();

    return () => {
      disposed = true;
      controller.abort();
      if (flushTimer) clearInterval(flushTimer);
      if (ws) {
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, interval, marketMode]);

  // 2. Live Candle Countdown Timer (1s tick)
  useEffect(() => {
    if (isReplayActive) {
      setCountdownText('REPLAY');
      return;
    }
    const updateCountdown = () => {
      const last = effectiveCandlesRef.current.at(-1);
      if (!last) {
        setCountdownText('--:--');
        return;
      }
      const closeMs = getCandleCloseTimeMs(last, interval);
      setCountdownText(formatCandleCountdown(closeMs, Date.now()));
    };
    updateCountdown();
    const t = setInterval(updateCountdown, 1000);
    return () => clearInterval(t);
  }, [interval, effectiveCandles.length, isReplayActive]);

  // 3. On-Chart Price Alert Trigger Detection (paused while in Replay Sandbox)
  useEffect(() => {
    if (isReplayActive) return;
    if (!Number.isFinite(rawLivePrice) || rawLivePrice <= 0) return;
    const prev = prevTickPriceRef.current;
    prevTickPriceRef.current = rawLivePrice;
    if (prev <= 0 || alerts.length === 0) return;

    const { triggered, nextAlerts } = evaluatePriceAlerts(alerts, prev, rawLivePrice, Date.now());
    if (triggered.length > 0) {
      setAlerts(nextAlerts);
      playSignalChime('neutral');
      for (const al of triggered) {
        onNotifyAlert(
          `Price Alert Hit · ${stripUsdt(symbol)}/USDT`,
          `Live price crossed $${formatPrice(al.price)} (now $${formatPrice(rawLivePrice)}).`,
          'warning'
        );
      }
    }
  }, [alerts, isReplayActive, onNotifyAlert, rawLivePrice, symbol]);

  // 3b. Keep latest candle price tag synced with live ticker price when WebSocket klines trail
  useEffect(() => {
    if (replay.mode !== 'idle') return;
    if (!Number.isFinite(rawLivePrice) || rawLivePrice <= 0) return;
    if (!mainSeriesRef.current || chartStyle === 'heikin_ashi') return;
    const list = rawCandlesRef.current;
    const last = list[list.length - 1];
    if (!last) return;
    if (Math.abs(last.close - rawLivePrice) / Math.max(1e-9, rawLivePrice) < 1e-6) return;

    const updated: CandleBar = {
      ...last,
      high: Math.max(last.high, rawLivePrice),
      low: Math.min(last.low, rawLivePrice),
      close: rawLivePrice,
    };
    list[list.length - 1] = updated;
    if (chartStyle === 'line' || chartStyle === 'area') {
      mainSeriesRef.current.update({
        time: toTs(updated.time),
        value: updated.close,
      } as never);
    } else {
      mainSeriesRef.current.update({
        time: toTs(updated.time),
        open: updated.open,
        high: updated.high,
        low: updated.low,
        close: updated.close,
      } as never);
    }
  }, [rawLivePrice, chartStyle, replay.mode]);

  // Dynamic Light/Dark theme & scale synchronization without rebuilding chart
  useEffect(() => {
    if (!chartApiRef.current) return;
    chartApiRef.current.applyOptions(getProChartThemeOptions(isDark, logScale, autoScale));
  }, [isDark, logScale, autoScale]);

  const visiblePaneIndicators = useMemo(
    () => indicators.filter((i) => i.visible && i.category === 'pane'),
    [indicators]
  );

  // Compute dynamic chart height based on fullscreen, split-pane override, and sub-panes
  const targetChartHeight = useMemo(() => {
    if (isFullscreen) {
      return Math.max(460, (typeof window !== 'undefined' ? window.innerHeight : 800) - 96);
    }
    if (splitHeightOverride && splitHeightOverride > 180) {
      return splitHeightOverride;
    }
    return 470 + Math.min(3, visiblePaneIndicators.length) * 95;
  }, [isFullscreen, splitHeightOverride, visiblePaneIndicators.length]);

  // Visible Range Volume Profile (VPVR) throttled recompute via requestAnimationFrame
  const scheduleVpvrRecompute = useCallback(() => {
    if (vpvrRafRef.current !== null) {
      cancelAnimationFrame(vpvrRafRef.current);
    }
    vpvrRafRef.current = requestAnimationFrame(() => {
      vpvrRafRef.current = null;
      const cfg = vpvrConfigRef.current;
      const list = effectiveCandlesRef.current;
      if (!cfg.enabled || list.length === 0) {
        setVpvrResult(null);
        return;
      }
      const range = chartApiRef.current?.timeScale().getVisibleLogicalRange() ?? null;
      const visible = sliceVisibleCandles(list, range);
      setVpvrResult(computeVisibleRangeVpvr(visible, cfg));
    });
  }, []);

  useEffect(() => {
    scheduleVpvrRecompute();
  }, [vpvrConfig, effectiveCandles, scheduleVpvrRecompute]);

  // 4. Build & Sync lightweight-charts v5 Multi-Pane Superchart (Zero-lookahead via effectiveCandles)
  useEffect(() => {
    const el = chartHostRef.current;
    if (!el || effectiveCandles.length === 0) return;

    const candles = effectiveCandles;
    const replayContextKey = `${marketMode}:${symbol}:${interval}`;
    const initialW = el.clientWidth || 780;
    const chart = createChart(el, {
      width: initialW,
      height: targetChartHeight,
      ...getProChartThemeOptions(isDarkRef.current, logScale, autoScale),
    });

    chartApiRef.current = chart;
    setContainerSize({ width: initialW, height: targetChartHeight });

    const lastClose = candles[candles.length - 1]?.close ?? 1;
    const precision = lastClose < 0.01 ? 6 : lastClose < 1 ? 4 : 2;
    const priceFormat = {
      type: 'price' as const,
      precision,
      minMove: Math.pow(10, -precision),
    };

    const plotCandles = chartStyle === 'heikin_ashi' ? computeHeikinAshi(candles) : candles;

    let mainSeries: ISeriesApi<SeriesType>;
    if (chartStyle === 'line') {
      const s = chart.addSeries(
        LineSeries,
        {
          color: '#4B7BFF',
          lineWidth: 2,
          priceFormat,
        },
        0
      );
      s.setData(plotCandles.map((c) => ({ time: toTs(c.time), value: c.close })));
      mainSeries = s;
    } else if (chartStyle === 'area') {
      const s = chart.addSeries(
        AreaSeries,
        {
          lineColor: '#4B7BFF',
          topColor: 'rgba(75, 123, 255, 0.34)',
          bottomColor: 'rgba(75, 123, 255, 0.02)',
          lineWidth: 2,
          priceFormat,
        },
        0
      );
      s.setData(plotCandles.map((c) => ({ time: toTs(c.time), value: c.close })));
      mainSeries = s;
    } else if (chartStyle === 'hollow') {
      const s = chart.addSeries(
        CandlestickSeries,
        {
          upColor: 'rgba(0, 0, 0, 0)',
          downColor: '#F43F5E',
          borderUpColor: '#16A34A',
          borderDownColor: '#F43F5E',
          wickUpColor: '#16A34A',
          wickDownColor: '#F43F5E',
          priceFormat,
        },
        0
      );
      s.setData(
        plotCandles.map((c) => ({
          time: toTs(c.time),
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
      mainSeries = s;
    } else {
      const s = chart.addSeries(
        CandlestickSeries,
        {
          upColor: '#16A34A',
          downColor: '#F43F5E',
          borderUpColor: '#16A34A',
          borderDownColor: '#F43F5E',
          wickUpColor: '#16A34A',
          wickDownColor: '#F43F5E',
          priceFormat,
        },
        0
      );
      s.setData(
        plotCandles.map((c) => ({
          time: toTs(c.time),
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
      mainSeries = s;
    }

    mainSeriesRef.current = mainSeries;

    // Price Overlays on Pane 0
    for (const ind of indicators) {
      if (!ind.visible || ind.category !== 'overlay') continue;

      if (ind.kind === 'EMA') {
        const data = computeEMASeries(candles, ind.period);
        if (data.length > 0) {
          const line = chart.addSeries(
            LineSeries,
            { color: ind.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
            0
          );
          line.setData(data.map((pt) => ({ time: toTs(pt.time), value: pt.value })));
        }
      } else if (ind.kind === 'SMA') {
        const data = computeSMASeries(candles, ind.period);
        if (data.length > 0) {
          const line = chart.addSeries(
            LineSeries,
            { color: ind.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
            0
          );
          line.setData(data.map((pt) => ({ time: toTs(pt.time), value: pt.value })));
        }
      } else if (ind.kind === 'VWAP') {
        const data = computeVWAPSeries(candles);
        if (data.length > 0) {
          const line = chart.addSeries(
            LineSeries,
            {
              color: ind.color,
              lineWidth: 2,
              lineStyle: LineStyle.Dotted,
              priceLineVisible: false,
              lastValueVisible: false,
            },
            0
          );
          line.setData(data.map((pt) => ({ time: toTs(pt.time), value: pt.value })));
        }
      } else if (ind.kind === 'BB') {
        const data = computeBollingerSeries(candles, ind.period, ind.multiplier ?? 2);
        if (data.length > 0) {
          const upper = chart.addSeries(
            LineSeries,
            { color: ind.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
            0
          );
          const mid = chart.addSeries(
            LineSeries,
            {
              color: ind.color2 ?? ind.color,
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              priceLineVisible: false,
              lastValueVisible: false,
            },
            0
          );
          const lower = chart.addSeries(
            LineSeries,
            { color: ind.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
            0
          );
          upper.setData(data.map((d) => ({ time: toTs(d.time), value: d.upper })));
          mid.setData(data.map((d) => ({ time: toTs(d.time), value: d.middle })));
          lower.setData(data.map((d) => ({ time: toTs(d.time), value: d.lower })));
        }
      } else if (ind.kind === 'SUPERTREND') {
        const stData = computeSupertrendSeries(candles, ind.period, ind.multiplier ?? 3);
        if (stData.length > 0) {
          const upColor = ind.color || '#10B981';
          const downColor = ind.color2 || '#F43F5E';
          const line = chart.addSeries(
            LineSeries,
            { lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
            0
          );
          line.setData(
            stData.map((pt) => ({
              time: toTs(pt.time),
              value: pt.value,
              color: pt.direction === 'UP' ? upColor : downColor,
            }))
          );
        }
      }
    }

    // Resizable Sub-Panes (Pane 1..N)
    let paneIdx = 1;
    for (const ind of indicators) {
      if (!ind.visible || ind.category !== 'pane') continue;

      if (ind.kind === 'VOLUME') {
        const vol = chart.addSeries(
          HistogramSeries,
          { priceFormat: { type: 'volume' }, priceLineVisible: false },
          paneIdx
        );
        vol.setData(
          candles.map((c) => ({
            time: toTs(c.time),
            value: c.volume,
            color:
              c.close >= c.open
                ? 'rgba(22, 163, 74, 0.55)'
                : 'rgba(244, 63, 94, 0.55)',
          }))
        );
        paneIdx++;
      } else if (ind.kind === 'RSI') {
        const rsiData = computeRSISeries(candles, ind.period);
        if (rsiData.length > 0) {
          const s = chart.addSeries(
            LineSeries,
            { color: ind.color, lineWidth: 2, priceLineVisible: false },
            paneIdx
          );
          s.setData(rsiData.map((pt) => ({ time: toTs(pt.time), value: pt.value })));
          s.createPriceLine({
            price: 70,
            color: 'rgba(244, 63, 94, 0.45)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: '70',
          });
          s.createPriceLine({
            price: 30,
            color: 'rgba(22, 163, 74, 0.45)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: '30',
          });
          paneIdx++;
        }
      } else if (ind.kind === 'STOCH_RSI') {
        const stochData = computeStochRSISeries(
          candles,
          ind.period,
          ind.period2 ?? 14,
          ind.period3 ?? 3,
          ind.period4 ?? 3
        );
        if (stochData.length > 0) {
          const kLine = chart.addSeries(
            LineSeries,
            { color: ind.color, lineWidth: 2, priceLineVisible: false },
            paneIdx
          );
          const dLine = chart.addSeries(
            LineSeries,
            { color: ind.color2 ?? '#F97316', lineWidth: 1, priceLineVisible: false },
            paneIdx
          );
          kLine.setData(stochData.map((pt) => ({ time: toTs(pt.time), value: pt.k })));
          dLine.setData(stochData.map((pt) => ({ time: toTs(pt.time), value: pt.d })));
          kLine.createPriceLine({
            price: 80,
            color: 'rgba(244, 63, 94, 0.4)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: '80',
          });
          kLine.createPriceLine({
            price: 20,
            color: 'rgba(22, 163, 74, 0.4)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: '20',
          });
          paneIdx++;
        }
      } else if (ind.kind === 'MACD') {
        const macdData = computeMACDSeries(
          candles,
          ind.period,
          ind.period2 ?? 26,
          ind.period3 ?? 9
        );
        if (macdData.length > 0) {
          const hist = chart.addSeries(
            HistogramSeries,
            { priceLineVisible: false, lastValueVisible: false },
            paneIdx
          );
          hist.setData(
            macdData.map((pt) => ({
              time: toTs(pt.time),
              value: pt.histogram,
              color:
                pt.histogram >= 0
                  ? 'rgba(22, 163, 74, 0.55)'
                  : 'rgba(244, 63, 94, 0.55)',
            }))
          );
          const macdLine = chart.addSeries(
            LineSeries,
            { color: ind.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
            paneIdx
          );
          const sigLine = chart.addSeries(
            LineSeries,
            { color: ind.color2 ?? '#FF8E5B', lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
            paneIdx
          );
          macdLine.setData(macdData.map((pt) => ({ time: toTs(pt.time), value: pt.macd })));
          sigLine.setData(macdData.map((pt) => ({ time: toTs(pt.time), value: pt.signal })));
          paneIdx++;
        }
      } else if (ind.kind === 'ATR') {
        const atrData = computeATRSeries(candles, ind.period);
        if (atrData.length > 0) {
          const s = chart.addSeries(
            LineSeries,
            { color: ind.color, lineWidth: 2, priceLineVisible: false },
            paneIdx
          );
          s.setData(atrData.map((pt) => ({ time: toTs(pt.time), value: pt.value })));
          paneIdx++;
        }
      } else if (ind.kind === 'ADX') {
        const adxData = computeADXSeries(candles, ind.period);
        if (adxData.length > 0) {
          const adxLine = chart.addSeries(
            LineSeries,
            { color: ind.color, lineWidth: 2, priceLineVisible: false },
            paneIdx
          );
          const plusLine = chart.addSeries(
            LineSeries,
            { color: ind.color2 ?? '#16A34A', lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
            paneIdx
          );
          const minusLine = chart.addSeries(
            LineSeries,
            { color: ind.color3 ?? '#F43F5E', lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
            paneIdx
          );
          adxLine.setData(adxData.map((pt) => ({ time: toTs(pt.time), value: pt.adx })));
          plusLine.setData(adxData.map((pt) => ({ time: toTs(pt.time), value: pt.plusDi })));
          minusLine.setData(adxData.map((pt) => ({ time: toTs(pt.time), value: pt.minusDi })));
          adxLine.createPriceLine({
            price: 20,
            color: 'rgba(148, 163, 184, 0.45)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: '20',
          });
          paneIdx++;
        }
      }
    }

    // Set sensible initial heights for sub-panes while keeping Pane 0 dominant
    const panes = chart.panes();
    if (panes.length > 1) {
      const subH = 105;
      for (let i = 1; i < panes.length; i++) {
        try {
          panes[i].setHeight(subH);
        } catch {
          // ignore if unavailable
        }
      }
    }

    // Preserve zoom & shift smoothly by +1 bar when stepping forward inside Bar Replay
    const preserved = preservedReplayRangeRef.current;
    if (
      isReplayActive &&
      preserved &&
      preserved.key === replayContextKey &&
      candles.length - preserved.len === 1
    ) {
      try {
        chart.timeScale().setVisibleLogicalRange({
          from: preserved.from + 1,
          to: preserved.to + 1,
        });
      } catch {
        chart.timeScale().fitContent();
      }
    } else {
      chart.timeScale().fitContent();
    }

    // Sync overlay coordinates & VPVR on zoom / pan / crosshair hover
    const bumpOverlay = () => {
      setRenderTick((t) => t + 1);
      scheduleVpvrRecompute();
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(bumpOverlay);
    chart.subscribeCrosshairMove((param) => {
      if (param.time && typeof param.time === 'number') {
        const found = effectiveCandlesRef.current.find((c) => c.time === param.time) ?? null;
        setHoveredCandle(found);
        if (!isApplyingExternalCrosshairRef.current && onEmitCrosshairRef.current) {
          const price = param.point ? mainSeries.coordinateToPrice(param.point.y) : null;
          onEmitCrosshairRef.current({
            sourcePaneId: paneId,
            time: param.time,
            price: price !== null ? Number(price) : found?.close ?? null,
          });
        }
      } else {
        setHoveredCandle(null);
        if (!isApplyingExternalCrosshairRef.current && onEmitCrosshairRef.current) {
          onEmitCrosshairRef.current({
            sourcePaneId: paneId,
            time: null,
            price: null,
          });
        }
      }
    });

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextW = Math.floor(entry.contentRect.width);
        if (nextW > 0) {
          chart.applyOptions({ width: nextW, height: targetChartHeight });
          setContainerSize({ width: nextW, height: targetChartHeight });
          bumpOverlay();
        }
      }
    });
    observer.observe(el);

    // Initial tick after layout paints so coordinate bridge & VPVR map cleanly
    const raf = requestAnimationFrame(bumpOverlay);

    return () => {
      cancelAnimationFrame(raf);
      if (vpvrRafRef.current !== null) {
        cancelAnimationFrame(vpvrRafRef.current);
        vpvrRafRef.current = null;
      }
      if (replayModeRef.current === 'active') {
        const range = chart.timeScale().getVisibleLogicalRange();
        if (range) {
          preservedReplayRangeRef.current = {
            key: replayContextKey,
            from: Number(range.from),
            to: Number(range.to),
            len: candles.length,
          };
        }
      } else {
        preservedReplayRangeRef.current = null;
      }
      observer.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(bumpOverlay);
      mainSeriesRef.current = null;
      chart.remove();
      chartApiRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveCandles, chartStyle, indicators, targetChartHeight, isReplayActive]);

  // 4b. Apply Synchronized Crosshair from sibling Multi-Chart split panes
  useEffect(() => {
    if (!externalCrosshair || externalCrosshair.sourcePaneId === paneId) return;
    const chart = chartApiRef.current;
    const series = mainSeriesRef.current;
    if (!chart || !series) return;

    isApplyingExternalCrosshairRef.current = true;
    try {
      if (externalCrosshair.time === null) {
        chart.clearCrosshairPosition();
      } else {
        const list = effectiveCandlesRef.current;
        if (list.length > 0) {
          // Find nearest bar at or before synced timestamp (works cleanly across 5m/15m/1h/4h)
          let targetBar = list[0];
          for (let i = list.length - 1; i >= 0; i--) {
            if (list[i].time <= externalCrosshair.time) {
              targetBar = list[i];
              break;
            }
          }
          const syncedPrice =
            externalCrosshair.price !== null && Number.isFinite(externalCrosshair.price)
              ? externalCrosshair.price
              : targetBar.close;
          chart.setCrosshairPosition(syncedPrice, toTs(targetBar.time), series);
        }
      }
    } catch {
      // ignore if chart is mid-disposal
    } finally {
      isApplyingExternalCrosshairRef.current = false;
    }
  }, [externalCrosshair, paneId]);

  const intervalSec = intervalToSeconds(interval);

  // Coordinate bridge syncing SVG/HTML overlay with lightweight-charts v5 Pane 0
  const coordBridge = useMemo<ChartCoordBridge>(() => {
    return {
      priceToY: (price: number) => {
        const s = mainSeriesRef.current;
        if (!s || !Number.isFinite(price)) return null;
        const y = s.priceToCoordinate(price);
        return y === null ? null : Number(y);
      },
      yToPrice: (y: number) => {
        const s = mainSeriesRef.current;
        if (!s || !Number.isFinite(y)) return null;
        const p = s.coordinateToPrice(y);
        return p === null ? null : Number(p);
      },
      timeToX: (time: number) => {
        const chart = chartApiRef.current;
        if (!chart || !Number.isFinite(time)) return null;
        const ts = chart.timeScale();
        const direct = ts.timeToCoordinate(toTs(time));
        if (direct !== null) return Number(direct);

        // Extrapolate cleanly for future bars or off-grid timestamps (crucial for R:R boxes!)
        const list = effectiveCandlesRef.current;
        if (list.length === 0) return null;
        const lastIdx = list.length - 1;
        const lastTime = list[lastIdx].time;
        const barDelta = (time - lastTime) / Math.max(1, intervalSec);
        const logical = (lastIdx + barDelta) as Logical;
        const extrap = ts.logicalToCoordinate(logical);
        return extrap === null ? null : Number(extrap);
      },
      xToTime: (x: number) => {
        const chart = chartApiRef.current;
        const list = effectiveCandlesRef.current;
        if (!chart || list.length === 0 || !Number.isFinite(x)) return null;
        const logical = chart.timeScale().coordinateToLogical(x);
        if (logical === null) return null;
        const idx = Math.round(Number(logical));
        if (idx >= 0 && idx < list.length) {
          return list[idx].time;
        }
        const lastIdx = list.length - 1;
        return Math.round(list[lastIdx].time + (Number(logical) - lastIdx) * intervalSec);
      },
      snapPrice: (x: number, rawPrice: number) => {
        if (!magnetEnabled) return rawPrice;
        const chart = chartApiRef.current;
        const list = effectiveCandlesRef.current;
        if (!chart || list.length === 0) return rawPrice;
        const logical = chart.timeScale().coordinateToLogical(x);
        if (logical === null) return rawPrice;
        const idx = Math.max(0, Math.min(list.length - 1, Math.round(Number(logical))));
        return snapPriceToCandleOhlc(rawPrice, list[idx]);
      },
    };
  }, [intervalSec, magnetEnabled]);

  // Estimate Pane 0 height accurately even with active sub-panes
  const mainPaneHeight = useMemo(() => {
    const panes = chartApiRef.current?.panes();
    if (panes && panes.length > 0) {
      try {
        const h = panes[0].getHeight();
        if (h > 80) return h;
      } catch {
        // fallback below
      }
    }
    const subCount = visiblePaneIndicators.length;
    return Math.max(220, containerSize.height - subCount * 105 - 28);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerSize.height, visiblePaneIndicators.length, renderTick]);

  // Instant Market Order from Top-Left Floating Buy / Sell Box
  const handleQuickMarketOrder = (direction: 'LONG' | 'SHORT') => {
    if (marketMode === 'spot' && direction === 'SHORT' && !currentSpotHolding) {
      onNotifyAlert(
        'No Spot Position Held',
        `You hold 0 ${stripUsdt(symbol)} in your ${isReplayActive ? 'Replay Sandbox' : 'Spot Paper Wallet'}. Buy first before selling.`,
        'rejected'
      );
      return;
    }

    const parsedMargin = Math.max(
      10,
      Number(quickMarginUsd) || activeSettings.fixedMarginUsd || 50
    );
    const lev = marketMode === 'spot' ? 1 : activeSettings.leverage;

    activeOnSubmitOrder({
      symbol,
      marketMode,
      direction,
      orderType: 'MARKET',
      marginMode: marketMode === 'spot' ? 'ISOLATED' : activeSettings.marginMode,
      leverage: lev,
      marginUsd: parsedMargin,
      reduceOnly: false,
      timeInForce: 'GTC',
    });
  };

  // Context Menu Limit Order
  const handlePlaceContextLimitOrder = (direction: 'LONG' | 'SHORT', price: number) => {
    const parsedMargin = Math.max(
      10,
      Number(quickMarginUsd) || activeSettings.fixedMarginUsd || 50
    );
    const lev = marketMode === 'spot' ? 1 : activeSettings.leverage;
    const dirSign = direction === 'LONG' ? 1 : -1;
    const slDist = Math.min(0.03, Math.max(0.008, 0.35 / Math.max(1, lev)));

    activeOnSubmitOrder({
      symbol,
      marketMode,
      direction,
      orderType: 'LIMIT',
      marginMode: marketMode === 'spot' ? 'ISOLATED' : activeSettings.marginMode,
      leverage: lev,
      marginUsd: parsedMargin,
      limitPrice: price,
      stopLoss: Math.max(1e-8, price * (1 - dirSign * slDist)),
      tp1: Math.max(1e-8, price * (1 + dirSign * slDist * 1.6)),
      tp2: Math.max(1e-8, price * (1 + dirSign * slDist * 2.6)),
      tp3: Math.max(1e-8, price * (1 + dirSign * slDist * 3.8)),
      reduceOnly: false,
      timeInForce: 'GTC',
    });
  };

  // Execute Setup directly from Long/Short Position R:R Box
  const handleExecuteRrSetup = (box: PositionRrDrawing) => {
    if (marketMode === 'spot' && box.side === 'SHORT') {
      onNotifyAlert(
        'Spot Short Disabled',
        'Short setups can only be executed in USD-M Futures mode.',
        'rejected'
      );
      return;
    }

    const metrics = computeRrBoxMetrics({
      side: box.side,
      entryPrice: box.entryPrice,
      stopLoss: box.stopLoss,
      takeProfit: box.takeProfit,
      equityUsd: activeEquityUsd,
      availableBalanceUsd: activeAvailableUsd,
      settings: activeSettings,
      activePlan,
      marketMode,
    });

    const refPrice = livePrice > 0 ? livePrice : box.entryPrice;
    const entryDiffPct = Math.abs(box.entryPrice - refPrice) / Math.max(1e-9, refPrice);
    const useMarket = entryDiffPct <= 0.002;

    const tpSpan = box.takeProfit - box.entryPrice;
    activeOnSubmitOrder({
      symbol,
      marketMode,
      direction: box.side,
      orderType: useMarket ? 'MARKET' : 'LIMIT',
      marginMode: marketMode === 'spot' ? 'ISOLATED' : activeSettings.marginMode,
      leverage: metrics.leverage,
      marginUsd: Math.max(10, metrics.marginUsd),
      limitPrice: useMarket ? undefined : box.entryPrice,
      stopLoss: box.stopLoss,
      tp1: box.entryPrice + tpSpan * 0.45,
      tp2: box.entryPrice + tpSpan * 0.75,
      tp3: box.takeProfit,
      reduceOnly: false,
      timeInForce: 'GTC',
    });
  };

  const handleAddPriceAlert = (price: number) => {
    const condition: PriceAlertItem['condition'] =
      livePrice > 0 ? (price >= livePrice ? 'CROSS_ABOVE' : 'CROSS_BELOW') : 'CROSS';
    const nextAlert: PriceAlertItem = {
      id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      symbol,
      marketMode,
      price,
      condition,
      triggered: false,
      createdAt: Date.now(),
    };
    setAlerts((prev) => [nextAlert, ...prev]);
    onNotifyAlert(
      'Price Alert Created',
      `${stripUsdt(symbol)}/USDT alert armed @ $${formatPrice(price)}`,
      'success'
    );
  };

  const handleScreenshot = useCallback(() => {
    const chart = chartApiRef.current;
    if (!chart) return;
    try {
      const canvas = chart.takeScreenshot();
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `depthflow-${symbol.toLowerCase()}-${interval}-${new Date()
        .toISOString()
        .slice(0, 10)}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onNotifyAlert('Screenshot Exported', `Saved ${symbol} (${interval}) chart PNG.`, 'success');
    } catch {
      onNotifyAlert('Screenshot Failed', 'Unable to capture chart canvas.', 'rejected');
    }
  }, [interval, onNotifyAlert, symbol]);

  const handleAddIndicator = (entry: IndicatorCatalogEntry) => {
    const id = `ind-${entry.kind.toLowerCase()}-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 5)}`;
    // Pick a distinct default period when adding another EMA/SMA
    let period = entry.defaults.period;
    let color = entry.defaults.color;
    if (entry.kind === 'EMA') {
      const existingPeriods = new Set(
        indicators.filter((i) => i.kind === 'EMA').map((i) => i.period)
      );
      const presets = [9, 21, 50, 200, 100];
      const colors = ['#FF8E5B', '#4B7BFF', '#D65BF5', '#64748B', '#06B6D4'];
      const nextIdx = presets.findIndex((p) => !existingPeriods.has(p));
      if (nextIdx >= 0) {
        period = presets[nextIdx];
        color = colors[nextIdx];
      }
    }
    setIndicators((prev) => [
      ...prev,
      {
        ...entry.defaults,
        id,
        period,
        color,
      },
    ]);
  };

  const handleToggleReplay = () => {
    if (replay.mode === 'idle') {
      replay.enterSelectMode();
    } else if (replay.mode === 'selecting') {
      replay.cancelSelectMode();
      setReplayHover(null);
    } else {
      replay.exitReplay(true);
    }
  };

  const displayBar = hoveredCandle ?? latestCandle;
  const liveY = livePrice > 0 ? coordBridge.priceToY(livePrice) : null;
  const priceScaleWidth = 76;
  const plotWidth = Math.max(0, containerSize.width - priceScaleWidth);

  return (
    <div
      data-testid={compactMode ? `paper-pro-chart-${paneId}` : 'paper-pro-chart'}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-white dark:bg-[#0D1017]'
          : compactMode
            ? 'relative flex flex-col overflow-hidden bg-white dark:bg-[#0D1017]'
            : 'relative flex flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D1017] shadow-sm'
      }
    >
      {/* Top TradingView Pro Superchart Toolbar */}
      <ProChartTopBar
        symbol={symbol}
        marketMode={marketMode}
        livePrice={livePrice}
        change24hPct={change24hPct}
        pairs={pairs}
        interval={interval}
        chartStyle={chartStyle}
        activeIndicatorsCount={
          indicators.filter((i) => i.visible).length + (vpvrConfig.enabled ? 1 : 0)
        }
        vpvrEnabled={vpvrConfig.enabled}
        replayMode={replay.mode}
        autoScale={autoScale}
        logScale={logScale}
        isFullscreen={isFullscreen}
        compact={compactMode}
        paneLabel={paneLabel}
        isFocusedPane={isFocusedPane}
        splitLayout={splitLayout}
        splitSync={splitSync}
        onSelectSymbol={onSelectSymbol}
        onSelectInterval={handleSelectInterval}
        onSelectChartStyle={handleSelectChartStyle}
        onOpenIndicators={() => setIndicatorsModalOpen(true)}
        onToggleVpvr={() => setVpvrConfig((prev) => ({ ...prev, enabled: !prev.enabled }))}
        onToggleReplay={handleToggleReplay}
        onToggleAutoScale={() => setAutoScale((v) => !v)}
        onToggleLogScale={() => setLogScale((v) => !v)}
        onScreenshot={handleScreenshot}
        onToggleFullscreen={() => setIsFullscreen((v) => !v)}
        onChangeSplitLayout={onChangeSplitLayout}
        onChangeSplitSync={onChangeSplitSync}
      />

      {/* Isolated Bar Replay Sandbox Banner */}
      {isReplayActive && (
        <ReplaySandboxBanner
          marketMode={marketMode}
          sandboxStats={replay.sandboxStats}
          sandboxStartingBalance={replay.sandboxStartingBalance}
          liveEquityUsd={equityUsd}
          totalSandboxTrades={replay.sandboxTrades.length}
          onChangeStartingBalance={replay.setSandboxStartingBalance}
          onResetSandbox={replay.resetSandbox}
        />
      )}

      {/* Main Workspace: Left Drawing Toolbar + Chart Canvas + Interactive Overlay */}
      <div className="relative flex min-w-0 flex-1">
        {!hideLeftToolbar && (
          <ProChartLeftToolbar
            activeTool={activeTool}
            marketMode={marketMode}
            magnetEnabled={magnetEnabled}
            drawingsLocked={drawingsLocked}
            drawingsHidden={drawingsHidden}
            drawingsCount={drawings.length}
            onSelectTool={setActiveTool}
            onToggleMagnet={() => setInternalMagnet((v) => !v)}
            onToggleLock={() => setInternalLocked((v) => !v)}
            onToggleHide={() => setInternalHidden((v) => !v)}
            onClearAll={() => {
              setDrawings([]);
              setSelectedDrawingId(null);
            }}
          />
        )}

        {/* Center Plot Region */}
        <div
          data-testid="prochart-plot-region"
          onMouseDown={() => {
            if (contextMenu) setContextMenu(null);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            const el = chartHostRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            const plotW = Math.max(80, rect.width - priceScaleWidth);
            const localX = Math.max(0, Math.min(plotW, e.clientX - rect.left));
            const localY = Math.max(0, Math.min(mainPaneHeight, e.clientY - rect.top));
            const price = coordBridge.yToPrice(localY);
            const time = coordBridge.xToTime(localX) ?? Math.floor(Date.now() / 1000);
            if (price === null || !Number.isFinite(price) || price <= 0) return;
            setContextMenu({
              x: Math.min(localX, Math.max(8, plotW - 236)),
              y: Math.min(localY, Math.max(8, mainPaneHeight - 178)),
              price,
              time,
            });
          }}
          className="relative min-w-0 flex-1 bg-white dark:bg-[#0D1017]"
        >
          {/* Top-Left HUD: Floating TradingView Buy/Sell Box + Live OHLCV + Indicator Legend */}
          <div className="pointer-events-none absolute left-2.5 top-2 z-20 flex flex-col items-start gap-1.5 max-w-[calc(100%-95px)]">
            {/* Compact Floating Buy / Sell Box (shown on single chart or focused split pane) */}
            {(!compactMode || isFocusedPane) && (
              <div
                data-testid="prochart-quick-trade-box"
                className="pointer-events-auto inline-flex w-fit flex-nowrap items-center gap-1 rounded-lg border border-slate-200/90 dark:border-white/[0.1] bg-white/95 dark:bg-[#131722]/95 p-1 shadow-lg backdrop-blur-md"
              >
                {/* SELL (Bid) / SELL HELD */}
                <button
                  type="button"
                  data-testid="prochart-quick-sell-btn"
                  disabled={marketMode === 'spot' && !currentSpotHolding}
                  onClick={() => handleQuickMarketOrder('SHORT')}
                  title={
                    marketMode === 'spot'
                      ? currentSpotHolding
                        ? `Market Sell held ${stripUsdt(symbol)} Spot position`
                        : `Hold ${stripUsdt(symbol)} in ${isReplayActive ? 'Replay Sandbox' : 'Spot Wallet'} to sell (no leveraged shorting)`
                      : `Instant Market SHORT (${activeSettings.leverage}x ${activeSettings.marginMode})`
                  }
                  className={`flex flex-col items-start rounded-md px-2 py-0.5 sm:px-2.5 sm:py-1 text-left transition-colors min-w-[70px] sm:min-w-[82px] ${
                    marketMode === 'spot' && !currentSpotHolding
                      ? 'bg-slate-200 dark:bg-white/[0.06] text-slate-400 dark:text-slate-500 cursor-not-allowed'
                      : 'bg-rose-600 hover:bg-rose-700 text-white'
                  }`}
                >
                  <span className="text-[8.5px] sm:text-[9px] font-extrabold uppercase tracking-wider opacity-90">
                    {marketMode === 'spot' ? 'SELL HELD' : 'SELL (BID)'}
                  </span>
                  <span className="font-mono text-[10.5px] sm:text-[11px] font-bold tabular-nums leading-tight">
                    {bestBid > 0 ? formatPrice(bestBid) : '--'}
                  </span>
                </button>

                {/* Spread + Quick Size Input */}
                <div className="flex flex-col items-center px-0.5 sm:px-1">
                  <span className="hidden sm:inline font-mono text-[9px] text-slate-500 dark:text-[#848899] tabular-nums">
                    Spr {spreadUsd > 0 ? formatPrice(spreadUsd) : '0.00'}
                  </span>
                  <div className="sm:mt-0.5 flex items-center rounded border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0D1017] px-1">
                    <span className="font-mono text-[10px] text-slate-400">$</span>
                    <input
                      type="number"
                      min={10}
                      step={25}
                      aria-label="Quick order margin in USDT"
                      data-testid="prochart-quick-margin-input"
                      value={quickMarginUsd}
                      onChange={(e) => setQuickMarginUsd(e.target.value)}
                      className="h-5 w-[44px] sm:w-[52px] bg-transparent text-center font-mono text-[10.5px] sm:text-[11px] font-bold text-slate-900 dark:text-white focus:outline-none tabular-nums"
                    />
                  </div>
                </div>

                {/* BUY (Ask) / BUY */}
                <button
                  type="button"
                  data-testid="prochart-quick-buy-btn"
                  onClick={() => handleQuickMarketOrder('LONG')}
                  title={
                    marketMode === 'spot'
                      ? `Instant Spot Market BUY (1x Cash · $${quickMarginUsd} USDT)`
                      : `Instant Market LONG (${activeSettings.leverage}x ${activeSettings.marginMode} · $${quickMarginUsd} margin)`
                  }
                  className="flex flex-col items-end rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] px-2 py-0.5 sm:px-2.5 sm:py-1 text-right text-white transition-colors min-w-[70px] sm:min-w-[82px]"
                >
                  <span className="text-[8.5px] sm:text-[9px] font-extrabold uppercase tracking-wider opacity-90">
                    {marketMode === 'spot' ? 'BUY SPOT' : 'BUY (ASK)'}
                  </span>
                  <span className="font-mono text-[10.5px] sm:text-[11px] font-bold tabular-nums leading-tight">
                    {bestAsk > 0 ? formatPrice(bestAsk) : '--'}
                  </span>
                </button>

                {/* Active Plan Quick Badge */}
                {!compactMode && (
                  <span className="hidden xl:inline-flex items-center rounded bg-slate-100 dark:bg-white/[0.06] px-1.5 py-1 font-mono text-[9.5px] font-bold text-slate-600 dark:text-[#9CA3B5] tabular-nums">
                    {isReplayActive ? 'SANDBOX · ' : ''}
                    {marketMode === 'spot' ? '1x' : `${activeSettings.leverage}x`} · {activePlan.code}
                  </span>
                )}
              </div>
            )}

            {/* Live OHLCV Bar */}
            {displayBar && (
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 rounded bg-white/80 dark:bg-[#0D1017]/80 px-1.5 py-0.5 font-mono text-[10px] sm:text-[10.5px] tabular-nums text-slate-600 dark:text-[#9CA3B5] backdrop-blur-xs">
                <span>
                  O <strong className="text-slate-900 dark:text-white">{formatPrice(displayBar.open)}</strong>
                </span>
                <span>
                  H <strong className="text-emerald-600 dark:text-emerald-400">{formatPrice(displayBar.high)}</strong>
                </span>
                <span>
                  L <strong className="text-rose-600 dark:text-rose-400">{formatPrice(displayBar.low)}</strong>
                </span>
                <span>
                  C <strong className="text-slate-900 dark:text-white">{formatPrice(displayBar.close)}</strong>
                </span>
                {!compactMode && (
                  <span className="hidden sm:inline">
                    V <strong className="text-slate-800 dark:text-slate-200">{formatCompactUsd(displayBar.volume * displayBar.close)}</strong>
                  </span>
                )}
                {isFallback && (
                  <span className="font-sans text-[10px] font-bold text-amber-600 dark:text-amber-300">
                    Fallback Feed
                  </span>
                )}
              </div>
            )}

            {/* Live Top-Left Indicator Legend (Hidden in compact split panes and <640px mobile to keep candles unobstructed) */}
            <div
              className={
                compactMode
                  ? 'hidden'
                  : 'pointer-events-auto hidden sm:flex flex-wrap items-center gap-1'
              }
              data-testid="prochart-indicator-legend"
            >
              {vpvrConfig.enabled && (
                <div
                  data-testid="prochart-vpvr-legend-chip"
                  className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-50/90 dark:bg-[#191612]/90 px-1.5 py-0.5 font-mono text-[10px] text-amber-800 dark:text-amber-300 backdrop-blur-xs"
                >
                  <span className="h-2 w-2 rounded-full shrink-0 bg-amber-500" />
                  <span className="font-semibold">
                    VPVR ({vpvrConfig.bins})
                    {vpvrResult ? ` · POC $${formatPrice(vpvrResult.pocPrice)}` : ''}
                  </span>
                  <button
                    type="button"
                    aria-label="Configure VPVR"
                    onClick={() => setIndicatorsModalOpen(true)}
                    className="rounded p-0.5 text-amber-700/80 dark:text-amber-300/80 hover:text-amber-950 dark:hover:text-white"
                  >
                    <SlidersHorizontal className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Disable VPVR"
                    onClick={() => setVpvrConfig((prev) => ({ ...prev, enabled: false }))}
                    className="rounded p-0.5 text-amber-700/80 dark:text-amber-300/80 hover:text-rose-500"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              )}

              {indicators.map((ind) => (
                <div
                  key={ind.id}
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] backdrop-blur-xs transition-opacity ${
                    ind.visible
                      ? 'border-slate-200/80 dark:border-white/[0.08] bg-white/85 dark:bg-[#131722]/85 text-slate-800 dark:text-slate-200'
                      : 'border-slate-200/50 dark:border-white/[0.04] bg-white/50 dark:bg-[#131722]/50 text-slate-400 opacity-60'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: ind.color }}
                  />
                  <span className="font-semibold">{formatIndicatorLabel(ind)}</span>
                  <button
                    type="button"
                    aria-label={ind.visible ? `Hide ${formatIndicatorLabel(ind)}` : `Show ${formatIndicatorLabel(ind)}`}
                    onClick={() =>
                      setIndicators((prev) =>
                        prev.map((item) =>
                          item.id === ind.id ? { ...item, visible: !item.visible } : item
                        )
                      )
                    }
                    className="rounded p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    {ind.visible ? <Eye className="h-2.5 w-2.5" /> : <EyeOff className="h-2.5 w-2.5" />}
                  </button>
                  <button
                    type="button"
                    aria-label={`Configure ${formatIndicatorLabel(ind)}`}
                    onClick={() => setIndicatorsModalOpen(true)}
                    className="rounded p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                  >
                    <SlidersHorizontal className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${formatIndicatorLabel(ind)}`}
                    onClick={() =>
                      setIndicators((prev) => prev.filter((item) => item.id !== ind.id))
                    }
                    className="rounded p-0.5 text-slate-500 hover:text-rose-500"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Active Drawing Tool Hint Banner */}
          {activeTool !== 'cursor' && !isReplaySelecting && (
            <div className="pointer-events-none absolute bottom-14 left-1/2 z-30 -translate-x-1/2 rounded-lg border border-blue-500/40 bg-slate-900/90 px-3 py-1 text-[11px] font-semibold text-white shadow-lg">
              {activeTool === 'long_rr' || activeTool === 'short_rr'
                ? `Click chart to drop ${activeTool === 'long_rr' ? 'Long' : 'Short'} Position R:R setup (Esc to cancel)`
                : activeTool === 'hline' || activeTool === 'hray'
                  ? 'Click chart to place line (Esc to cancel)'
                  : 'Click start point then end point on chart (Esc to cancel)'}
            </div>
          )}

          {/* Live Candle Countdown Timer Badge anchored on Right Price Axis */}
          {livePrice > 0 && (
            <div
              data-testid="prochart-countdown-badge"
              style={{
                top:
                  liveY !== null && liveY >= 12 && liveY <= mainPaneHeight - 28
                    ? liveY + 12
                    : 8,
              }}
              className={`pointer-events-none absolute right-1 z-20 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums shadow ${
                isReplayActive
                  ? 'bg-[#4B7BFF] border-blue-400 text-white'
                  : 'bg-slate-900/90 dark:bg-[#1E2433] border-slate-700/60 text-slate-100'
              }`}
              title={
                isReplayActive
                  ? 'Historical Bar Replay active'
                  : 'Time remaining until current candle closes'
              }
            >
              {countdownText}
            </div>
          )}

          {/* Active Alerts Counter Chip (Bottom-Left) */}
          {!isReplayActive && alerts.filter((a) => !a.triggered).length > 0 && (
            <div className="pointer-events-none absolute bottom-9 left-2.5 z-20 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-700 dark:text-amber-300 tabular-nums">
              <Bell className="h-3 w-3" />
              <span>{alerts.filter((a) => !a.triggered).length} alert(s) armed</span>
            </div>
          )}

          {/* lightweight-charts v5 Mount Point */}
          {loading && effectiveCandles.length === 0 ? (
            <div
              style={{ height: `${targetChartHeight}px` }}
              className="flex items-center justify-center text-xs font-medium text-slate-500 dark:text-[#848899] animate-pulse"
            >
              Loading {stripUsdt(symbol)}/USDT {interval} ({marketMode === 'spot' ? 'Spot' : 'USD-M Futures'}) Superchart...
            </div>
          ) : (
            <div
              ref={chartHostRef}
              style={{ height: `${targetChartHeight}px` }}
              className="w-full"
            />
          )}

          {/* Visible Range Volume Profile (VPVR) SVG Overlay */}
          {effectiveCandles.length > 0 && (
            <VpvrOverlay
              vpvr={vpvrResult}
              config={vpvrConfig}
              coordBridge={coordBridge}
              plotWidth={plotWidth}
              plotHeight={mainPaneHeight}
              isDark={isDark}
              renderTick={renderTick}
            />
          )}

          {/* Synchronized SVG + Interactive HTML Overlay */}
          {effectiveCandles.length > 0 && (
            <ProChartDrawingOverlay
              width={containerSize.width}
              height={containerSize.height}
              plotHeight={mainPaneHeight}
              priceScaleWidth={priceScaleWidth}
              isDark={isDark}
              symbol={symbol}
              marketMode={marketMode}
              intervalSec={intervalSec}
              livePrice={livePrice}
              hasSpotHolding={Boolean(currentSpotHolding)}
              trades={activeTrades}
              drawings={drawings}
              alerts={alerts}
              activeTool={activeTool}
              selectedDrawingId={selectedDrawingId}
              drawingsLocked={drawingsLocked}
              drawingsHidden={drawingsHidden}
              equityUsd={activeEquityUsd}
              availableBalanceUsd={activeAvailableUsd}
              settings={activeSettings}
              activePlan={activePlan}
              coordBridge={coordBridge}
              renderTick={renderTick}
              contextMenu={contextMenu}
              onCloseContextMenu={() => setContextMenu(null)}
              onOpenContextMenu={setContextMenu}
              onSelectDrawing={setSelectedDrawingId}
              onAddDrawing={(d) => setDrawings((prev) => [...prev, d])}
              onUpdateDrawing={(id, updater) =>
                setDrawings((prev) => prev.map((d) => (d.id === id ? updater(d) : d)))
              }
              onDeleteDrawing={(id) => {
                setDrawings((prev) => prev.filter((d) => d.id !== id));
                if (selectedDrawingId === id) setSelectedDrawingId(null);
              }}
              onFinishTool={() => setActiveTool('cursor')}
              onModifyTradeLevels={activeOnModifyLevels}
              onCloseTrade={activeOnCloseTrade}
              onReverseTrade={activeOnReverseTrade}
              onCancelOrder={activeOnCancelOrder}
              onExecuteRrSetup={handleExecuteRrSetup}
              onPlaceContextLimitOrder={handlePlaceContextLimitOrder}
              onAddPriceAlert={handleAddPriceAlert}
              onUpdatePriceAlert={(id, price) =>
                setAlerts((prev) =>
                  prev.map((a) => (a.id === id ? { ...a, price, triggered: false } : a))
                )
              }
              onDeletePriceAlert={(id) =>
                setAlerts((prev) => prev.filter((a) => a.id !== id))
              }
              onResetChartView={() => {
                setAutoScale(true);
                chartApiRef.current?.timeScale().fitContent();
              }}
            />
          )}

          {/* Bar Replay "Select Start Bar" Interactive Scissor Cut-Line Overlay */}
          {isReplaySelecting && rawCandles.length >= 12 && (
            <div
              data-testid="prochart-replay-selector-overlay"
              style={{ width: `${plotWidth}px`, height: `${mainPaneHeight}px` }}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const localX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
                const chart = chartApiRef.current;
                if (!chart) return;
                const logical = chart.timeScale().coordinateToLogical(localX);
                if (logical === null) return;
                const clampedIdx = Math.max(
                  10,
                  Math.min(rawCandles.length - 2, Math.round(Number(logical)))
                );
                const bar = rawCandles[clampedIdx];
                if (!bar) return;
                const snappedX = coordBridge.timeToX(bar.time) ?? localX;
                setReplayHover({ x: snappedX, index: clampedIdx, bar });
              }}
              onMouseLeave={() => setReplayHover(null)}
              onClick={() => {
                const targetIdx =
                  replayHover?.index ?? Math.max(10, Math.floor(rawCandles.length * 0.65));
                replay.commitCutIndex(targetIdx);
                setReplayHover(null);
              }}
              className="absolute left-0 top-0 z-40 cursor-crosshair select-none"
            >
              {/* Instruction Banner */}
              <div className="pointer-events-auto absolute left-1/2 top-3 z-50 -translate-x-1/2 flex items-center gap-2 rounded-xl border border-[#4B7BFF]/50 bg-slate-900/95 px-3 py-1.5 text-xs font-semibold text-white shadow-xl">
                <Scissors className="h-3.5 w-3.5 text-[#4B7BFF]" />
                <span>Select Replay Start Bar — Click any candle to slice history</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    replay.cancelSelectMode();
                    setReplayHover(null);
                  }}
                  className="ml-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold hover:bg-white/20"
                >
                  Cancel
                </button>
              </div>

              {/* Future-hidden shaded region & vertical blue dashed scissor cut-line */}
              {replayHover && (
                <>
                  <div
                    style={{
                      left: `${Math.max(0, replayHover.x)}px`,
                      width: `${Math.max(0, plotWidth - replayHover.x)}px`,
                    }}
                    className="pointer-events-none absolute top-0 bottom-0 bg-blue-500/12 dark:bg-blue-400/12"
                  />
                  <div
                    data-testid="prochart-replay-cutline"
                    style={{ left: `${Math.max(0, Math.min(plotWidth - 2, replayHover.x))}px` }}
                    className="pointer-events-none absolute top-0 bottom-0 border-l-2 border-dashed border-[#4B7BFF]"
                  >
                    <div className="absolute -left-3.5 top-14 flex h-7 w-7 items-center justify-center rounded-full bg-[#4B7BFF] text-white shadow-lg ring-2 ring-white dark:ring-[#0D1017]">
                      <Scissors className="h-3.5 w-3.5" />
                    </div>
                    <div className="absolute left-2 bottom-2 whitespace-nowrap rounded-md bg-[#4B7BFF] px-2 py-0.5 font-mono text-[10px] font-bold text-white shadow">
                      Cut @ {formatCutTimestamp(replayHover.bar.time)} (
                      {rawCandles.length - 1 - replayHover.index} future bars)
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Floating Bottom-Center TradingView Bar Replay Control Bar */}
          {isReplayActive && (
            <BarReplayBar
              isPlaying={replay.isPlaying}
              speed={replay.speed}
              currentBarTime={replay.currentBar?.time ?? null}
              remainingBars={replay.remainingBars}
              barsPlayed={Math.max(0, replay.replayIndex - replay.startIndex)}
              onJumpToBar={replay.enterSelectMode}
              onTogglePlay={replay.togglePlay}
              onStepForward={replay.stepForward}
              onSelectSpeed={replay.setSpeed}
              onExitReplay={() => replay.exitReplay(true)}
            />
          )}
        </div>
      </div>

      {/* Unlimited Indicators + VPVR Modal */}
      <ProChartIndicatorsModal
        open={indicatorsModalOpen}
        indicators={indicators}
        vpvrConfig={vpvrConfig}
        onClose={() => setIndicatorsModalOpen(false)}
        onAddIndicator={handleAddIndicator}
        onUpdateIndicator={(id, patch) =>
          setIndicators((prev) =>
            prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
          )
        }
        onRemoveIndicator={(id) =>
          setIndicators((prev) => prev.filter((item) => item.id !== id))
        }
        onUpdateVpvrConfig={(patch) =>
          setVpvrConfig((prev) => ({ ...prev, ...patch }))
        }
      />

      {/* Replay Session Performance Summary Modal */}
      <ReplaySummaryModal
        summary={replay.summaryModalData}
        onClose={replay.closeSummaryModal}
        onResetAndReplay={replay.restartFromSummary}
      />
    </div>
  );
}
