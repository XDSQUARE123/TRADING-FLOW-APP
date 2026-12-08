import { useEffect, useState } from 'react';
import { CandlestickChart, LineChart, Maximize2, Minimize2, Sparkles } from 'lucide-react';
import type { FullTradeSignal, MarketMode, MarketPair, OrderBookSnapshot } from '../types/market';
import { TradingViewWidget, mapTradingViewSymbol } from './TradingViewWidget';
import { TerminalChart } from './TerminalChart';
import { formatPrice, formatSignedPct, stripUsdt } from '../utils/format';
import { CoinIcon } from './CoinIcon';

type ChartEngineMode = 'tradingview' | 'terminal';

interface ChartWorkspaceProps {
  symbol: string;
  marketMode: MarketMode;
  pair: MarketPair | undefined;
  orderBook: OrderBookSnapshot | null;
  activeTradeSignal?: FullTradeSignal | null;
  onClearTradeSignal?: () => void;
  onJumpToSignals?: () => void;
}

export function ChartWorkspace({
  symbol,
  marketMode,
  pair,
  orderBook,
  activeTradeSignal = null,
  onClearTradeSignal,
  onJumpToSignals,
}: ChartWorkspaceProps) {
  const matchingActiveSignal =
    activeTradeSignal &&
    activeTradeSignal.symbol === symbol &&
    activeTradeSignal.marketMode === marketMode &&
    !activeTradeSignal.isBearishWarning
      ? activeTradeSignal
      : null;

  const [engineMode, setEngineMode] = useState<ChartEngineMode>(() =>
    matchingActiveSignal ? 'terminal' : 'tradingview'
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  useEffect(() => {
    if (matchingActiveSignal) {
      setEngineMode('terminal');
    }
  }, [matchingActiveSignal?.id]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  const baseAsset = stripUsdt(symbol);
  const livePrice = orderBook?.midPrice || pair?.price || 0;
  const change24h = pair?.change24hPct ?? 0;
  const isUp = change24h >= 0;
  const tvMapped = mapTradingViewSymbol(symbol, marketMode);

  const headerBar = (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-white/[0.06] pb-4">
      <div className="flex items-center gap-3 min-w-0">
        <CoinIcon symbol={symbol} size={36} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[18px] sm:text-[20px] font-bold tracking-tight text-slate-900 dark:text-white">
              {baseAsset}
              <span className="font-normal text-slate-500 dark:text-[#7D8294]">/USDT</span>
            </h2>
            <span
              data-testid="chart-market-badge"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 font-mono text-[10.5px] font-bold tracking-wide uppercase ${
                marketMode === 'spot'
                  ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-purple-500/45 bg-purple-500/15 text-purple-700 dark:text-[#E5B3FF]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  marketMode === 'spot' ? 'bg-emerald-500' : 'bg-[#C65BF7]'
                }`}
              />
              {marketMode === 'spot' ? 'SPOT CHART' : 'FUTURES PERP CHART'}
            </span>
            <span className="font-mono text-[15px] font-bold text-slate-900 dark:text-white tabular-nums">
              ${formatPrice(livePrice)}
            </span>
            <span
              className={`font-mono text-xs font-semibold tabular-nums ${
                isUp
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatSignedPct(change24h)}
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#7D8294] hidden sm:inline">
              · {tvMapped}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-[#7D8294]">
            {marketMode === 'spot'
              ? 'Strictly isolated Binance Spot feed (api.binance.com · stream.binance.com)'
              : 'Strictly isolated Binance USD-M Perpetual Futures feed (fapi.binance.com · fstream.binance.com)'}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div
          role="tablist"
          aria-label="Chart Engine Mode"
          className="relative grid grid-cols-2 items-center rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#14161D] p-1"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-lg bg-gradient-to-b from-[#5584FF] to-[#3E67E6] shadow-sm transition-transform duration-200 ease-out ${
              engineMode === 'terminal' ? 'translate-x-full' : 'translate-x-0'
            }`}
          />
          <button
            type="button"
            role="tab"
            aria-selected={engineMode === 'tradingview'}
            onClick={() => setEngineMode('tradingview')}
            className={`relative z-10 inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
              engineMode === 'tradingview'
                ? 'text-white'
                : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-[#D5D8E2]'
            }`}
          >
            <LineChart className="h-3.5 w-3.5" />
            <span>TradingView Pro</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={engineMode === 'terminal'}
            onClick={() => setEngineMode('terminal')}
            className={`relative z-10 inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
              engineMode === 'terminal'
                ? 'text-white'
                : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-[#D5D8E2]'
            }`}
          >
            <CandlestickChart className="h-3.5 w-3.5" />
            <span>Fast Terminal</span>
          </button>
        </div>

        {onJumpToSignals && !isFullscreen && (
          <button
            type="button"
            onClick={onJumpToSignals}
            className="hidden sm:inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#C65BF7]" />
            <span>TA Signals</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setIsFullscreen((v) => !v)}
          aria-label={isFullscreen ? 'Exit Fullscreen Chart' : 'Expand Chart Fullscreen'}
          className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.1] hover:text-slate-900 dark:hover:text-white transition-colors"
          title={isFullscreen ? 'Exit Focus Mode (Esc)' : 'Fullscreen Focus Mode'}
        >
          {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          <span className="hidden sm:inline">{isFullscreen ? 'Exit Focus' : 'Focus'}</span>
        </button>
      </div>
    </div>
  );

  const chartBody =
    engineMode === 'tradingview' ? (
      <TradingViewWidget
        symbol={symbol}
        marketMode={marketMode}
        heightClass={isFullscreen ? 'h-[calc(100dvh-140px)]' : 'h-[460px] sm:h-[540px]'}
      />
    ) : (
      <TerminalChart
        symbol={symbol}
        marketMode={marketMode}
        livePrice={livePrice}
        whaleWalls={orderBook?.symbol === symbol ? orderBook.whaleWalls : []}
        heightPx={isFullscreen ? Math.max(520, window.innerHeight - 230) : 500}
        activeTradeSignal={activeTradeSignal}
        onClearTradeSignal={onClearTradeSignal}
      />
    );

  if (isFullscreen) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${symbol} Fullscreen Chart Workspace`}
        className="fixed inset-0 z-50 flex flex-col bg-[#F5F7FB] dark:bg-[#0B0C0E] p-4 sm:p-6 overflow-y-auto animate-fade-in"
      >
        <div className="mx-auto flex w-full max-w-[1680px] flex-1 flex-col gap-4">
          {headerBar}
          <div className="flex-1 min-h-0">{chartBody}</div>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Interactive Pro Chart Workspace"
      className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 sm:p-5 space-y-4"
    >
      {headerBar}
      {chartBody}
    </section>
  );
}
