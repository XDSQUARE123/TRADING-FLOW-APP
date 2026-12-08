import { memo, useEffect, useId, useRef, useState } from 'react';
import type { MarketMode } from '../types/market';
import { useTheme } from '../hooks/useTheme';

interface TradingViewWidgetProps {
  symbol: string;
  marketMode: MarketMode;
  heightClass?: string;
}

declare global {
  interface Window {
    TradingView?: {
      widget: new (config: Record<string, unknown>) => unknown;
    };
  }
}

let tvScriptPromise: Promise<void> | null = null;

function loadTradingViewScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.TradingView?.widget) return Promise.resolve();
  if (tvScriptPromise) return tvScriptPromise;

  tvScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://s3.tradingview.com/tv.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load tv.js')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/tv.js';
    script.type = 'text/javascript';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      tvScriptPromise = null;
      reject(new Error('TradingView script failed to load'));
    };
    document.head.appendChild(script);
  });

  return tvScriptPromise;
}

export function mapTradingViewSymbol(symbol: string, marketMode: MarketMode): string {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return marketMode === 'futures' ? `BINANCE:${clean}.P` : `BINANCE:${clean}`;
}

export const TradingViewWidget = memo(function TradingViewWidget({
  symbol,
  marketMode,
  heightClass = 'h-[500px] sm:h-[560px]',
}: TradingViewWidgetProps) {
  const { isDark } = useTheme();
  const rawId = useId();
  const containerId = `tv-chart-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loadError, setLoadError] = useState(false);

  const tvSymbol = mapTradingViewSymbol(symbol, marketMode);

  useEffect(() => {
    let cancelled = false;
    setLoadError(false);

    const mountWidget = async () => {
      try {
        await loadTradingViewScript();
        if (cancelled || !containerRef.current || !window.TradingView?.widget) return;

        containerRef.current.innerHTML = '';

        const canvasBg = isDark ? '#0E1016' : '#FFFFFF';
        const toolbarBg = isDark ? '#101218' : '#F8FAFC';
        const gridColor = isDark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(15, 23, 42, 0.06)';
        const scaleText = isDark ? '#8B90A2' : '#475569';

        new window.TradingView.widget({
          autosize: true,
          symbol: tvSymbol,
          interval: '15',
          timezone: 'Etc/UTC',
          theme: isDark ? 'dark' : 'light',
          style: '1',
          locale: 'en',
          toolbar_bg: toolbarBg,
          backgroundColor: canvasBg,
          gridColor,
          enable_publishing: false,
          allow_symbol_change: true,
          hide_side_toolbar: false,
          hide_top_toolbar: false,
          withdateranges: true,
          details: false,
          hotlist: false,
          calendar: false,
          studies: ['Volume@tv-basicstudies'],
          container_id: containerId,
          overrides: {
            'paneProperties.background': canvasBg,
            'paneProperties.backgroundType': 'solid',
            'paneProperties.vertGridProperties.color': gridColor,
            'paneProperties.horzGridProperties.color': gridColor,
            'scalesProperties.textColor': scaleText,
            'mainSeriesProperties.candleStyle.upColor': isDark ? '#22C55E' : '#16A34A',
            'mainSeriesProperties.candleStyle.downColor': isDark ? '#F43F5E' : '#E11D48',
            'mainSeriesProperties.candleStyle.wickUpColor': isDark ? '#22C55E' : '#16A34A',
            'mainSeriesProperties.candleStyle.wickDownColor': isDark ? '#F43F5E' : '#E11D48',
            'mainSeriesProperties.candleStyle.borderUpColor': isDark ? '#22C55E' : '#16A34A',
            'mainSeriesProperties.candleStyle.borderDownColor': isDark ? '#F43F5E' : '#E11D48',
          },
        });
      } catch {
        if (!cancelled) {
          setLoadError(true);
        }
      }
    };

    void mountWidget();

    return () => {
      cancelled = true;
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, [tvSymbol, containerId, isDark]);

  if (loadError) {
    return (
      <div
        className={`flex ${heightClass} w-full flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#0E1016] p-6 text-center`}
      >
        <p className="text-sm font-semibold text-slate-900 dark:text-white">
          TradingView embed script could not be loaded in this network.
        </p>
        <p className="mt-1.5 text-xs text-slate-600 dark:text-[#848899] max-w-md">
          Switch to <strong className="text-blue-600 dark:text-[#86A8FF]">Fast Terminal</strong> mode above for live
          Binance candlestick charting with client-side EMA, Bollinger Bands, VWAP, RSI, and MACD.
        </p>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full ${heightClass} overflow-hidden rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#0E1016]`}
      data-testid="tradingview-chart-container"
    >
      <div id={containerId} ref={containerRef} className="h-full w-full" />
    </div>
  );
});
