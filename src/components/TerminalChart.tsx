import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type {
  CandleBar,
  FullTradeSignal,
  IndicatorOverlayFlags,
  KlineInterval,
  MarketMode,
  WhaleWall,
} from '../types/market';
import { fetchBinanceKlines, getKlineWsUrls } from '../services/binanceKlines';
import {
  computeBollingerSeries,
  computeEMASeries,
  computeMACDSeries,
  computeRSISeries,
  computeVWAPSeries,
  detectSupportResistance,
} from '../utils/technicalIndicators';
import { formatCompactUsd, formatPrice } from '../utils/format';
import { useTheme } from '../hooks/useTheme';

interface TerminalChartProps {
  symbol: string;
  marketMode: MarketMode;
  livePrice: number;
  whaleWalls: WhaleWall[];
  heightPx?: number;
  activeTradeSignal?: FullTradeSignal | null;
  onClearTradeSignal?: () => void;
}

const INTERVALS: Array<{ id: KlineInterval; label: string }> = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1h' },
  { id: '4h', label: '4h' },
  { id: '1d', label: '1D' },
];

const DEFAULT_OVERLAYS: IndicatorOverlayFlags = {
  ema9: true,
  ema21: true,
  ema50: false,
  ema200: false,
  bb: false,
  vwap: true,
  volume: true,
  rsi: true,
  macd: false,
  levels: true,
};

function toTs(sec: number): UTCTimestamp {
  return sec as UTCTimestamp;
}

function getChartThemeOptions(isDark: boolean) {
  return {
    layout: {
      background: { type: ColorType.Solid, color: isDark ? '#0E1016' : '#FFFFFF' },
      textColor: isDark ? '#8B90A2' : '#475569',
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: 11,
    },
    grid: {
      vertLines: { color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.06)' },
      horzLines: { color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(15, 23, 42, 0.06)' },
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: 'rgba(75, 123, 255, 0.5)', labelBackgroundColor: '#4B7BFF' },
      horzLine: { color: 'rgba(75, 123, 255, 0.5)', labelBackgroundColor: '#4B7BFF' },
    },
    rightPriceScale: {
      borderColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.1)',
    },
    timeScale: {
      borderColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.1)',
      timeVisible: true,
      secondsVisible: false,
    },
  };
}

export function TerminalChart({
  symbol,
  marketMode,
  livePrice,
  whaleWalls,
  heightPx = 540,
  activeTradeSignal = null,
  onClearTradeSignal,
}: TerminalChartProps) {
  const { isDark } = useTheme();
  const isDarkRef = useRef<boolean>(isDark);
  isDarkRef.current = isDark;

  const [interval, setIntervalState] = useState<KlineInterval>('15m');
  const [overlays, setOverlays] = useState<IndicatorOverlayFlags>(DEFAULT_OVERLAYS);
  const [candles, setCandles] = useState<CandleBar[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isFallback, setIsFallback] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const candlesRef = useRef<CandleBar[]>([]);
  const priceLinesRef = useRef<IPriceLine[]>([]);

  const matchingSignal =
    activeTradeSignal &&
    activeTradeSignal.symbol === symbol &&
    activeTradeSignal.marketMode === marketMode &&
    !activeTradeSignal.isBearishWarning
      ? activeTradeSignal
      : null;

  useEffect(() => {
    if (!matchingSignal) return;
    if (matchingSignal.style === 'SCALP') setIntervalState('5m');
    else if (matchingSignal.style === 'BREAKOUT') setIntervalState('15m');
    else if (matchingSignal.style === 'INTRADAY') setIntervalState('1h');
    else if (matchingSignal.style === 'SWING') setIntervalState('4h');
  }, [matchingSignal?.id, matchingSignal?.style]);

  // Dynamic Light/Dark theme synchronization via applyOptions without destroying loaded candles
  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.applyOptions(getChartThemeOptions(isDark));
  }, [isDark]);

  // 1. Fetch historical klines + subscribe to live @kline_{interval} WebSocket
  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    let ws: WebSocket | null = null;
    let flushTimer: ReturnType<typeof setInterval> | null = null;
    let dirty = false;

    setLoading(true);
    setCandles([]);
    candlesRef.current = [];

    const start = async () => {
      try {
        const { candles: loaded, isFallback: fb } = await fetchBinanceKlines(
          symbol,
          interval,
          marketMode,
          240,
          livePrice,
          controller.signal
        );
        if (disposed) return;
        candlesRef.current = loaded;
        setCandles(loaded);
        setIsFallback(fb);
        setLoading(false);

        const wsUrls = getKlineWsUrls(symbol, interval, marketMode);
        const connectWs = (idx: number) => {
          if (disposed || idx >= wsUrls.length) return;
          try {
            ws = new WebSocket(wsUrls[idx]);
            ws.onmessage = (event) => {
              if (disposed) return;
              try {
                const payload = JSON.parse(event.data as string) as {
                  k?: {
                    t: number;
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
                };
                if (!Number.isFinite(bar.close) || bar.close <= 0) return;

                const list = candlesRef.current;
                const last = list[list.length - 1];
                if (last && last.time === bar.time) {
                  list[list.length - 1] = bar;
                } else if (!last || bar.time > last.time) {
                  list.push(bar);
                  if (list.length > 280) list.shift();
                }

                candleSeriesRef.current?.update({
                  time: toTs(bar.time),
                  open: bar.open,
                  high: bar.high,
                  low: bar.low,
                  close: bar.close,
                });
                if (volumeSeriesRef.current) {
                  volumeSeriesRef.current.update({
                    time: toTs(bar.time),
                    value: bar.volume,
                    color:
                      bar.close >= bar.open
                        ? 'rgba(34, 197, 94, 0.34)'
                        : 'rgba(244, 63, 94, 0.34)',
                  });
                }
                dirty = true;
              } catch {
                // ignore malformed frame
              }
            };
            ws.onerror = () => {
              ws?.close();
            };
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
          if (!disposed && dirty) {
            dirty = false;
            setCandles([...candlesRef.current]);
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

  const latestBar = candles.at(-1);
  const keyLevels = useMemo(() => {
    if (!overlays.levels || candles.length === 0) return [];
    const price = latestBar?.close ?? livePrice;
    return detectSupportResistance(candles, price, whaleWalls);
  }, [overlays.levels, candles, latestBar?.close, livePrice, whaleWalls]);

  // 2. Render & synchronize lightweight-charts v5 multi-pane chart
  useEffect(() => {
    const el = containerRef.current;
    if (!el || candles.length === 0) return;

    const chart = createChart(el, {
      width: el.clientWidth || 640,
      height: heightPx,
      ...getChartThemeOptions(isDarkRef.current),
    });

    chartRef.current = chart;

    const precision =
      (latestBar?.close ?? 1) < 0.01 ? 6 : (latestBar?.close ?? 1) < 1 ? 4 : 2;

    const candleSeries = chart.addSeries(
      CandlestickSeries,
      {
        upColor: '#16A34A',
        downColor: '#F43F5E',
        borderUpColor: '#16A34A',
        borderDownColor: '#F43F5E',
        wickUpColor: '#16A34A',
        wickDownColor: '#F43F5E',
        priceFormat: {
          type: 'price',
          precision,
          minMove: Math.pow(10, -precision),
        },
      },
      0
    );

    candleSeries.setData(
      candles.map((c) => ({
        time: toTs(c.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );
    candleSeriesRef.current = candleSeries;

    if (overlays.volume) {
      const volSeries = chart.addSeries(
        HistogramSeries,
        {
          priceFormat: { type: 'volume' },
          priceScaleId: 'vol',
        },
        0
      );
      chart.priceScale('vol').applyOptions({
        scaleMargins: { top: 0.82, bottom: 0 },
      });
      volSeries.setData(
        candles.map((c) => ({
          time: toTs(c.time),
          value: c.volume,
          color:
            c.close >= c.open ? 'rgba(34, 197, 94, 0.34)' : 'rgba(244, 63, 94, 0.34)',
        }))
      );
      volumeSeriesRef.current = volSeries;
    } else {
      volumeSeriesRef.current = null;
    }

    const addEma = (period: number, color: string) => {
      const data = computeEMASeries(candles, period);
      if (data.length === 0) return;
      const line = chart.addSeries(
        LineSeries,
        { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
        0
      );
      line.setData(data.map((pt) => ({ time: toTs(pt.time), value: pt.value })));
    };

    if (overlays.ema9) addEma(9, '#FF8E5B');
    if (overlays.ema21) addEma(21, '#4B7BFF');
    if (overlays.ema50) addEma(50, '#D65BF5');
    if (overlays.ema200) addEma(200, '#64748B');

    if (overlays.vwap) {
      const vwapData = computeVWAPSeries(candles);
      const vwapLine = chart.addSeries(
        LineSeries,
        {
          color: '#F59E0B',
          lineWidth: 2,
          lineStyle: LineStyle.Dotted,
          priceLineVisible: false,
          lastValueVisible: false,
        },
        0
      );
      vwapLine.setData(vwapData.map((pt) => ({ time: toTs(pt.time), value: pt.value })));
    }

    if (overlays.bb) {
      const bbData = computeBollingerSeries(candles, 20, 2);
      if (bbData.length > 0) {
        const upperLine = chart.addSeries(
          LineSeries,
          { color: 'rgba(139, 92, 246, 0.75)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
          0
        );
        const midLine = chart.addSeries(
          LineSeries,
          { color: 'rgba(139, 92, 246, 0.4)', lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false },
          0
        );
        const lowerLine = chart.addSeries(
          LineSeries,
          { color: 'rgba(139, 92, 246, 0.75)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
          0
        );
        upperLine.setData(bbData.map((b) => ({ time: toTs(b.time), value: b.upper })));
        midLine.setData(bbData.map((b) => ({ time: toTs(b.time), value: b.middle })));
        lowerLine.setData(bbData.map((b) => ({ time: toTs(b.time), value: b.lower })));
      }
    }

    priceLinesRef.current = [];
    if (overlays.levels && keyLevels.length > 0 && !matchingSignal) {
      for (const lvl of keyLevels.slice(0, 6)) {
        const isBull = lvl.type === 'support' || lvl.type === 'whale_bid';
        const isWhale = lvl.type === 'whale_bid' || lvl.type === 'whale_ask';
        const pl = candleSeries.createPriceLine({
          price: lvl.price,
          color: isWhale
            ? isBull
              ? '#10B981'
              : '#F43F5E'
            : isBull
              ? 'rgba(16, 185, 129, 0.65)'
              : 'rgba(244, 63, 94, 0.65)',
          lineWidth: isWhale ? 2 : 1,
          lineStyle: isWhale ? LineStyle.Solid : LineStyle.Dashed,
          axisLabelVisible: true,
          title: isWhale
            ? lvl.type === 'whale_bid'
              ? 'WHALE BID'
              : 'WHALE ASK'
            : lvl.type === 'support'
              ? 'SUP'
              : 'RES',
        });
        priceLinesRef.current.push(pl);
      }
    }

    if (matchingSignal) {
      const setupLines = [
        {
          price: matchingSignal.entryPrice,
          color: '#4B7BFF',
          lineWidth: 2 as const,
          lineStyle: LineStyle.Solid,
          title: `ENTRY (${matchingSignal.direction})`,
        },
        {
          price: matchingSignal.stopLoss,
          color: '#F43F5E',
          lineWidth: 2 as const,
          lineStyle: LineStyle.Dashed,
          title: `SL (-${matchingSignal.riskPct.toFixed(2)}%)`,
        },
        {
          price: matchingSignal.tp1,
          color: '#10B981',
          lineWidth: 1 as const,
          lineStyle: LineStyle.Dashed,
          title: `TP1 40% (+${matchingSignal.tp1Pct.toFixed(1)}%)`,
        },
        {
          price: matchingSignal.tp2,
          color: '#16A34A',
          lineWidth: 1 as const,
          lineStyle: LineStyle.Dashed,
          title: `TP2 35% (+${matchingSignal.tp2Pct.toFixed(1)}%)`,
        },
        {
          price: matchingSignal.tp3,
          color: '#059669',
          lineWidth: 2 as const,
          lineStyle: LineStyle.Solid,
          title: `TP3 25% (+${matchingSignal.tp3Pct.toFixed(1)}%)`,
        },
      ];

      for (const sl of setupLines) {
        const pl = candleSeries.createPriceLine({
          price: sl.price,
          color: sl.color,
          lineWidth: sl.lineWidth,
          lineStyle: sl.lineStyle,
          axisLabelVisible: true,
          title: sl.title,
        });
        priceLinesRef.current.push(pl);
      }
    }

    let nextPaneIdx = 1;

    if (overlays.rsi) {
      const rsiData = computeRSISeries(candles, 14);
      if (rsiData.length > 0) {
        const rsiSeries = chart.addSeries(
          LineSeries,
          { color: '#C65BF7', lineWidth: 2, priceLineVisible: false },
          nextPaneIdx
        );
        rsiSeries.setData(rsiData.map((pt) => ({ time: toTs(pt.time), value: pt.value })));
        rsiSeries.createPriceLine({
          price: 70,
          color: 'rgba(244, 63, 94, 0.45)',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'OB 70',
        });
        rsiSeries.createPriceLine({
          price: 30,
          color: 'rgba(34, 197, 94, 0.45)',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'OS 30',
        });
        nextPaneIdx++;
      }
    }

    if (overlays.macd) {
      const macdData = computeMACDSeries(candles, 12, 26, 9);
      if (macdData.length > 0) {
        const histSeries = chart.addSeries(
          HistogramSeries,
          { priceLineVisible: false, lastValueVisible: false },
          nextPaneIdx
        );
        histSeries.setData(
          macdData.map((pt) => ({
            time: toTs(pt.time),
            value: pt.histogram,
            color:
              pt.histogram >= 0 ? 'rgba(34, 197, 94, 0.55)' : 'rgba(244, 63, 94, 0.55)',
          }))
        );
        const macdLine = chart.addSeries(
          LineSeries,
          { color: '#4B7BFF', lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
          nextPaneIdx
        );
        macdLine.setData(macdData.map((pt) => ({ time: toTs(pt.time), value: pt.macd })));
        const sigLine = chart.addSeries(
          LineSeries,
          { color: '#FF8E5B', lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
          nextPaneIdx
        );
        sigLine.setData(macdData.map((pt) => ({ time: toTs(pt.time), value: pt.signal })));
      }
    }

    chart.timeScale().fitContent();

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextWidth = Math.floor(entry.contentRect.width);
        if (nextWidth > 0) {
          chart.applyOptions({ width: nextWidth, height: heightPx });
        }
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      priceLinesRef.current = [];
      chart.remove();
      chartRef.current = null;
    };
  }, [candles, overlays, keyLevels, heightPx, latestBar?.close, matchingSignal]);

  const toggleOverlay = (key: keyof IndicatorOverlayFlags) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const overlayControls: Array<{
    key: keyof IndicatorOverlayFlags;
    label: string;
    dotColor: string;
  }> = [
    { key: 'ema9', label: 'EMA 9', dotColor: 'bg-[#FF8E5B]' },
    { key: 'ema21', label: 'EMA 21', dotColor: 'bg-[#4B7BFF]' },
    { key: 'ema50', label: 'EMA 50', dotColor: 'bg-[#D65BF5]' },
    { key: 'ema200', label: 'EMA 200', dotColor: 'bg-slate-500' },
    { key: 'bb', label: 'BB (20,2)', dotColor: 'bg-violet-500' },
    { key: 'vwap', label: 'VWAP', dotColor: 'bg-amber-500' },
    { key: 'volume', label: 'Vol', dotColor: 'bg-emerald-500' },
    { key: 'rsi', label: 'RSI (14)', dotColor: 'bg-[#C65BF7]' },
    { key: 'macd', label: 'MACD', dotColor: 'bg-[#4B7BFF]' },
    { key: 'levels', label: 'S/R & Whales', dotColor: 'bg-emerald-400' },
  ];

  return (
    <div className="space-y-3" data-testid="terminal-chart-container">
      {/* Toolbar: Timeframe Switcher + OHLC Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#12141C] px-3 py-2">
        <div
          role="tablist"
          aria-label="Chart timeframe"
          className="flex items-center gap-1 overflow-x-auto"
        >
          {INTERVALS.map((tf) => {
            const active = interval === tf.id;
            return (
              <button
                key={tf.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setIntervalState(tf.id)}
                className={`min-h-[34px] rounded-lg px-2.5 py-1 font-mono text-xs font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#4B7BFF] text-white shadow-sm'
                    : 'text-slate-600 dark:text-[#848899] hover:bg-slate-200/70 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tf.label}
              </button>
            );
          })}
        </div>

        {latestBar && (
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-slate-600 dark:text-[#9CA2B4]">
            <span>
              O{' '}
              <strong className="text-slate-900 dark:text-white font-semibold">
                {formatPrice(latestBar.open)}
              </strong>
            </span>
            <span>
              H{' '}
              <strong className="text-emerald-600 dark:text-emerald-400 font-semibold">
                {formatPrice(latestBar.high)}
              </strong>
            </span>
            <span>
              L{' '}
              <strong className="text-rose-600 dark:text-rose-400 font-semibold">
                {formatPrice(latestBar.low)}
              </strong>
            </span>
            <span>
              C{' '}
              <strong className="text-slate-900 dark:text-white font-semibold">
                {formatPrice(latestBar.close)}
              </strong>
            </span>
            <span className="hidden sm:inline">
              Vol{' '}
              <strong className="text-slate-800 dark:text-[#C8CDDC] font-semibold">
                {formatCompactUsd(latestBar.volume * latestBar.close)}
              </strong>
            </span>
            {isFallback && (
              <span className="text-amber-700 dark:text-amber-300 font-sans font-semibold">
                Simulated Klines
              </span>
            )}
          </div>
        )}
      </div>

      {/* Indicator Overlay Toggle Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {overlayControls.map((ctrl) => {
          const active = overlays[ctrl.key];
          return (
            <button
              key={ctrl.key}
              type="button"
              aria-pressed={active}
              onClick={() => toggleOverlay(ctrl.key)}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'border-blue-500/35 dark:border-white/[0.15] bg-blue-500/10 dark:bg-white/[0.08] text-blue-800 dark:text-white'
                  : 'border-slate-200 dark:border-white/[0.05] bg-white dark:bg-[#13151D] text-slate-600 dark:text-[#7D8294] hover:text-slate-900 dark:hover:text-[#CBD0DF]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${active ? ctrl.dotColor : 'bg-slate-400 dark:bg-[#4E5263]'}`}
              />
              <span>{ctrl.label}</span>
            </button>
          );
        })}
      </div>

      {/* Plotted Trade Signal Overlay Strip */}
      {matchingSignal && (
        <div
          data-testid="chart-signal-overlay-banner"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-blue-500/35 bg-blue-500/[0.08] dark:bg-[#4B7BFF]/[0.1] px-3.5 py-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <span
              className={`rounded-md px-2 py-0.5 text-[10.5px] font-bold ${
                matchingSignal.direction === 'LONG'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
              }`}
            >
              {matchingSignal.direction} · {matchingSignal.style}
            </span>
            <span className="text-blue-700 dark:text-[#9EB8FF]">
              Entry{' '}
              <strong className="text-slate-900 dark:text-white">
                ${formatPrice(matchingSignal.entryPrice)}
              </strong>
            </span>
            <span className="text-rose-700 dark:text-rose-300">
              SL{' '}
              <strong className="text-slate-900 dark:text-white">
                ${formatPrice(matchingSignal.stopLoss)}
              </strong>
            </span>
            <span className="text-emerald-700 dark:text-emerald-300">
              TP1{' '}
              <strong className="text-slate-900 dark:text-white">
                ${formatPrice(matchingSignal.tp1)}
              </strong>
            </span>
            <span className="text-emerald-700 dark:text-emerald-300 hidden sm:inline">
              TP2{' '}
              <strong className="text-slate-900 dark:text-white">
                ${formatPrice(matchingSignal.tp2)}
              </strong>
            </span>
            <span className="text-emerald-700 dark:text-emerald-300 hidden md:inline">
              TP3{' '}
              <strong className="text-slate-900 dark:text-white">
                ${formatPrice(matchingSignal.tp3)}
              </strong>
            </span>
          </div>

          {onClearTradeSignal && (
            <button
              type="button"
              onClick={onClearTradeSignal}
              className="rounded-lg border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.14] transition-colors"
            >
              Clear Overlay
            </button>
          )}
        </div>
      )}

      {/* Multi-pane lightweight-charts Canvas */}
      <div className="relative overflow-hidden rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#0E1016]">
        {loading && candles.length === 0 ? (
          <div
            style={{ height: `${heightPx}px` }}
            className="flex items-center justify-center text-xs text-slate-500 dark:text-[#848899] animate-pulse"
          >
            Loading {symbol} {interval} {marketMode === 'spot' ? 'Spot' : 'USD-M Futures'} candles from Binance...
          </div>
        ) : (
          <div ref={containerRef} style={{ height: `${heightPx}px` }} className="w-full" />
        )}
      </div>
    </div>
  );
}
