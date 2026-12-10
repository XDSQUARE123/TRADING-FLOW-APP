import { useCallback, useEffect, useMemo, useState } from 'react';
import { LayoutGrid, Maximize2, Minimize2, Monitor } from 'lucide-react';
import type {
  ManualOrderRequest,
  MarketMode,
  MarketPair,
  MoneyManagementPlan,
  OrderBookSnapshot,
  PaperPortfolioSettings,
  PaperTrade,
  SpotHolding,
} from '../../types/market';
import type { PaperTradeLevelPatch } from '../../utils/paperTradingEngine';
import { stripUsdt } from '../../utils/format';
import { PaperProChart } from '../PaperProChart';
import { ProChartLeftToolbar } from './ProChartLeftToolbar';
import type {
  CrosshairSyncPayload,
  DrawingToolId,
  ProChartInterval,
  ProChartStyle,
  SplitLayoutMode,
  SplitPaneConfig,
  SplitSyncConfig,
} from './proChartTypes';

const SPLIT_STORAGE_KEY = 'depthflow_prochart_split_v1';

interface PersistedSplitState {
  layout: SplitLayoutMode;
  sync: SplitSyncConfig;
  panes: SplitPaneConfig[];
}

const DEFAULT_SYNC: SplitSyncConfig = {
  syncCrosshair: true,
  syncSymbol: true,
  syncInterval: false,
};

const DEFAULT_INTERVALS: ProChartInterval[] = ['15m', '1h', '4h', '5m'];

function createDefaultPanes(symbol: string): SplitPaneConfig[] {
  return DEFAULT_INTERVALS.map((tf, idx) => ({
    id: `pane-${idx + 1}`,
    symbol,
    interval: tf,
    chartStyle: 'candles',
  }));
}

function loadSplitState(defaultSymbol: string): PersistedSplitState {
  try {
    const raw = localStorage.getItem(SPLIT_STORAGE_KEY);
    if (!raw) {
      return {
        layout: '1x1',
        sync: DEFAULT_SYNC,
        panes: createDefaultPanes(defaultSymbol),
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedSplitState>;
    const validLayout: SplitLayoutMode =
      parsed.layout === '2x1' || parsed.layout === '1x2' || parsed.layout === '2x2'
        ? parsed.layout
        : '1x1';
    const sync: SplitSyncConfig = {
      syncCrosshair: parsed.sync?.syncCrosshair ?? true,
      syncSymbol: parsed.sync?.syncSymbol ?? true,
      syncInterval: parsed.sync?.syncInterval ?? false,
    };
    const fallbackPanes = createDefaultPanes(defaultSymbol);
    const panes: SplitPaneConfig[] = fallbackPanes.map((fb, idx) => {
      const saved = Array.isArray(parsed.panes) ? parsed.panes[idx] : undefined;
      return {
        id: fb.id,
        symbol: saved?.symbol || defaultSymbol,
        interval: saved?.interval || fb.interval,
        chartStyle: saved?.chartStyle || 'candles',
      };
    });
    return { layout: validLayout, sync, panes };
  } catch {
    return {
      layout: '1x1',
      sync: DEFAULT_SYNC,
      panes: createDefaultPanes(defaultSymbol),
    };
  }
}

export function getVisiblePaneCount(layout: SplitLayoutMode): number {
  if (layout === '2x2') return 4;
  if (layout === '2x1' || layout === '1x2') return 2;
  return 1;
}

export interface MultiChartContainerProps {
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
}

export function MultiChartContainer({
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
}: MultiChartContainerProps) {
  const [splitState, setSplitState] = useState<PersistedSplitState>(() => loadSplitState(symbol));
  const [focusedPaneId, setFocusedPaneId] = useState<string>('pane-1');
  const [sharedCrosshair, setSharedCrosshair] = useState<CrosshairSyncPayload | null>(null);
  const [isFullscreenSplit, setIsFullscreenSplit] = useState(false);

  // Shared Left Drawing Toolbar state when in multi-chart split screen
  const [sharedTool, setSharedTool] = useState<DrawingToolId>('cursor');
  const [sharedMagnet, setSharedMagnet] = useState(false);
  const [sharedLocked, setSharedLocked] = useState(false);
  const [sharedHidden, setSharedHidden] = useState(false);
  const [clearDrawingsSignal, setClearDrawingsSignal] = useState(0);

  // Mobile viewport detection (< 768px) to prevent crushed split panes
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    const onResize = () => {
      setIsMobileViewport(window.innerWidth < 768);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Persist split layout, sync toggles, and pane timeframes to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify(splitState));
    } catch {
      // ignore storage quota errors
    }
  }, [splitState]);

  // Sync external symbol changes (e.g. clicking Opportunity Radar / Watchlist) into focused pane (or all panes if syncSymbol)
  useEffect(() => {
    setSplitState((prev) => {
      let changed = false;
      const nextPanes = prev.panes.map((pane) => {
        if (prev.sync.syncSymbol || pane.id === focusedPaneId) {
          if (pane.symbol !== symbol) {
            changed = true;
            return { ...pane, symbol };
          }
        }
        return pane;
      });
      return changed ? { ...prev, panes: nextPanes } : prev;
    });
  }, [symbol, focusedPaneId]);

  // Clear short R:R tool if switching to Spot mode
  useEffect(() => {
    if (marketMode === 'spot' && sharedTool === 'short_rr') {
      setSharedTool('cursor');
    }
  }, [marketMode, sharedTool]);

  const visibleCount = getVisiblePaneCount(splitState.layout);
  const visiblePanes = useMemo(
    () => splitState.panes.slice(0, visibleCount),
    [splitState.panes, visibleCount]
  );

  // Ensure focusedPaneId always points to a currently visible pane
  useEffect(() => {
    if (!visiblePanes.some((p) => p.id === focusedPaneId)) {
      setFocusedPaneId(visiblePanes[0]?.id ?? 'pane-1');
    }
  }, [visiblePanes, focusedPaneId]);

  const handleChangeLayout = useCallback((layout: SplitLayoutMode) => {
    setSplitState((prev) => {
      // When expanding to split screen with syncSymbol ON, align new panes to focused pane's symbol
      const focused = prev.panes.find((p) => p.id === focusedPaneId) ?? prev.panes[0];
      const nextPanes = prev.sync.syncSymbol
        ? prev.panes.map((p) => ({ ...p, symbol: focused?.symbol || p.symbol }))
        : prev.panes;
      return { ...prev, layout, panes: nextPanes };
    });
    setSharedCrosshair(null);
  }, [focusedPaneId]);

  const handleChangeSync = useCallback((patch: Partial<SplitSyncConfig>) => {
    setSplitState((prev) => {
      const nextSync = { ...prev.sync, ...patch };
      const focused = prev.panes.find((p) => p.id === focusedPaneId) ?? prev.panes[0];
      let nextPanes = prev.panes;
      if (patch.syncSymbol && focused) {
        nextPanes = nextPanes.map((p) => ({ ...p, symbol: focused.symbol }));
      }
      if (patch.syncInterval && focused) {
        nextPanes = nextPanes.map((p) => ({ ...p, interval: focused.interval }));
      }
      return { ...prev, sync: nextSync, panes: nextPanes };
    });
  }, [focusedPaneId]);

  const handlePaneSymbolChange = useCallback(
    (paneId: string, nextSymbol: string) => {
      setFocusedPaneId(paneId);
      setSplitState((prev) => ({
        ...prev,
        panes: prev.panes.map((p) => {
          if (prev.sync.syncSymbol || p.id === paneId) {
            return { ...p, symbol: nextSymbol };
          }
          return p;
        }),
      }));
      onSelectSymbol(nextSymbol);
    },
    [onSelectSymbol]
  );

  const handlePaneIntervalChange = useCallback(
    (paneId: string, nextInterval: ProChartInterval) => {
      setFocusedPaneId(paneId);
      setSplitState((prev) => ({
        ...prev,
        panes: prev.panes.map((p) => {
          if (prev.sync.syncInterval || p.id === paneId) {
            return { ...p, interval: nextInterval };
          }
          return p;
        }),
      }));
    },
    []
  );

  const handlePaneStyleChange = useCallback((paneId: string, nextStyle: ProChartStyle) => {
    setSplitState((prev) => ({
      ...prev,
      panes: prev.panes.map((p) => (p.id === paneId ? { ...p, chartStyle: nextStyle } : p)),
    }));
  }, []);

  const handleFocusPane = useCallback(
    (paneId: string) => {
      setFocusedPaneId(paneId);
      const target = splitState.panes.find((p) => p.id === paneId);
      if (target && target.symbol !== symbol) {
        onSelectSymbol(target.symbol);
      }
    },
    [onSelectSymbol, splitState.panes, symbol]
  );

  const handleEmitCrosshair = useCallback(
    (payload: CrosshairSyncPayload) => {
      if (!splitState.sync.syncCrosshair) return;
      setSharedCrosshair(payload);
    },
    [splitState.sync.syncCrosshair]
  );

  // 1x1 SINGLE FULL CHART: Zero extra wrapper chrome — exact Phase 1 footprint + Phase 2 toolbar controls
  if (splitState.layout === '1x1') {
    const primary = splitState.panes[0];
    return (
      <div data-testid="prochart-multichart-container" data-layout="1x1">
        <PaperProChart
          paneId={primary.id}
          symbol={primary.symbol}
          marketMode={marketMode}
          pairs={pairs}
          orderBook={orderBook}
          trades={trades}
          spotHoldings={spotHoldings}
          settings={settings}
          activePlan={activePlan}
          equityUsd={equityUsd}
          availableBalanceUsd={availableBalanceUsd}
          getLiveMarketQuote={getLiveMarketQuote}
          intervalOverride={primary.interval}
          chartStyleOverride={primary.chartStyle}
          splitLayout={splitState.layout}
          splitSync={splitState.sync}
          isFocusedPane={true}
          onSelectSymbol={(sym) => handlePaneSymbolChange(primary.id, sym)}
          onIntervalChange={(tf) => handlePaneIntervalChange(primary.id, tf)}
          onChartStyleChange={(st) => handlePaneStyleChange(primary.id, st)}
          onChangeSplitLayout={handleChangeLayout}
          onChangeSplitSync={handleChangeSync}
          onSubmitOrder={onSubmitOrder}
          onModifyTradeLevels={onModifyTradeLevels}
          onCloseTrade={onCloseTrade}
          onReverseTrade={onReverseTrade}
          onCancelOrder={onCancelOrder}
          onNotifyAlert={onNotifyAlert}
        />
      </div>
    );
  }

  // MOBILE SAFE FALLBACK (< 768px): Render single active pane with quick pane switcher + desktop notice
  if (isMobileViewport) {
    const activePane = visiblePanes.find((p) => p.id === focusedPaneId) ?? visiblePanes[0];
    return (
      <div
        data-testid="prochart-multichart-container"
        data-layout="mobile-safe"
        className="space-y-2"
      >
        <div
          data-testid="prochart-mobile-split-notice"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/25 bg-blue-50/80 dark:bg-[#101829] px-3 py-2 text-[11px] text-slate-700 dark:text-[#B8C4DF]"
        >
          <div className="flex items-center gap-1.5">
            <Monitor className="h-3.5 w-3.5 shrink-0 text-[#4B7BFF]" />
            <span>
              Split ({splitState.layout.replace('x', '×')}) switches to focused pane on mobile.
            </span>
          </div>
          <div className="flex items-center gap-1">
            {visiblePanes.map((pane, idx) => (
              <button
                key={pane.id}
                type="button"
                onClick={() => handleFocusPane(pane.id)}
                className={`h-6 rounded-md px-2 font-mono text-[10.5px] font-bold ${
                  pane.id === activePane.id
                    ? 'bg-[#4B7BFF] text-white'
                    : 'bg-white dark:bg-white/[0.08] text-slate-700 dark:text-slate-200'
                }`}
              >
                P{idx + 1} · {pane.interval}
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleChangeLayout('1x1')}
              className="h-6 rounded-md border border-slate-300 dark:border-white/[0.15] px-2 text-[10.5px] font-semibold"
            >
              1×1
            </button>
          </div>
        </div>

        <PaperProChart
          paneId={activePane.id}
          symbol={activePane.symbol}
          marketMode={marketMode}
          pairs={pairs}
          orderBook={orderBook}
          trades={trades}
          spotHoldings={spotHoldings}
          settings={settings}
          activePlan={activePlan}
          equityUsd={equityUsd}
          availableBalanceUsd={availableBalanceUsd}
          getLiveMarketQuote={getLiveMarketQuote}
          intervalOverride={activePane.interval}
          chartStyleOverride={activePane.chartStyle}
          splitLayout={splitState.layout}
          splitSync={splitState.sync}
          isFocusedPane={true}
          onSelectSymbol={(sym) => handlePaneSymbolChange(activePane.id, sym)}
          onIntervalChange={(tf) => handlePaneIntervalChange(activePane.id, tf)}
          onChartStyleChange={(st) => handlePaneStyleChange(activePane.id, st)}
          onChangeSplitLayout={handleChangeLayout}
          onChangeSplitSync={handleChangeSync}
          onSubmitOrder={onSubmitOrder}
          onModifyTradeLevels={onModifyTradeLevels}
          onCloseTrade={onCloseTrade}
          onReverseTrade={onReverseTrade}
          onCancelOrder={onCancelOrder}
          onNotifyAlert={onNotifyAlert}
        />
      </div>
    );
  }

  // DESKTOP MULTI-CHART SPLIT SCREEN (2x1, 1x2, 2x2)
  const gridClass =
    splitState.layout === '2x1'
      ? 'grid-cols-2'
      : splitState.layout === '1x2'
        ? 'grid-cols-1'
        : 'grid-cols-2';

  const paneHeight =
    splitState.layout === '2x1'
      ? isFullscreenSplit
        ? Math.max(460, (typeof window !== 'undefined' ? window.innerHeight : 900) - 108)
        : 455
      : isFullscreenSplit
        ? Math.max(280, Math.floor(((typeof window !== 'undefined' ? window.innerHeight : 900) - 120) / 2))
        : 325;

  const focusedPane = visiblePanes.find((p) => p.id === focusedPaneId) ?? visiblePanes[0];

  return (
    <div
      data-testid="prochart-multichart-container"
      data-layout={splitState.layout}
      className={
        isFullscreenSplit
          ? 'fixed inset-0 z-50 flex flex-col bg-white dark:bg-[#0B0D14]'
          : 'flex flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D1017] shadow-sm'
      }
    >
      {/* Unified Multi-Chart Split Screen Header Bar */}
      <div
        data-testid="prochart-split-header"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-white/[0.08] bg-slate-100/80 dark:bg-[#111520] px-3 py-1.5 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
            <LayoutGrid className="h-3.5 w-3.5 text-[#4B7BFF]" />
            <span>Multi-Chart Workspace</span>
          </span>

          <span className="text-slate-300 dark:text-white/15">|</span>

          <span className="font-mono text-[11px] text-slate-600 dark:text-[#9CA3B5]">
            Focused:{' '}
            <strong className="text-blue-700 dark:text-[#9AB5FF]">
              Pane {visiblePanes.findIndex((p) => p.id === focusedPane.id) + 1} ·{' '}
              {stripUsdt(focusedPane.symbol)}/USDT ({focusedPane.interval})
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quick Layout Buttons */}
          <div className="flex items-center rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161B28] p-0.5">
            {(['1x1', '2x1', '1x2', '2x2'] as SplitLayoutMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`prochart-split-quick-${mode}`}
                onClick={() => handleChangeLayout(mode)}
                className={`h-6 rounded-md px-2 font-mono text-[10.5px] font-bold transition-colors ${
                  splitState.layout === mode
                    ? 'bg-[#4B7BFF] text-white'
                    : 'text-slate-600 dark:text-[#9CA3B5] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {mode.replace('x', '×')}
              </button>
            ))}
          </div>

          {/* Sync Quick Toggles */}
          <div className="hidden lg:flex items-center gap-2 text-[11px] text-slate-600 dark:text-[#9CA3B5]">
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={splitState.sync.syncCrosshair}
                onChange={(e) => handleChangeSync({ syncCrosshair: e.target.checked })}
                className="rounded border-slate-300 text-[#4B7BFF]"
              />
              <span>Crosshair</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={splitState.sync.syncSymbol}
                onChange={(e) => handleChangeSync({ syncSymbol: e.target.checked })}
                className="rounded border-slate-300 text-[#4B7BFF]"
              />
              <span>Symbol</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input
                type="checkbox"
                checked={splitState.sync.syncInterval}
                onChange={(e) => handleChangeSync({ syncInterval: e.target.checked })}
                className="rounded border-slate-300 text-[#4B7BFF]"
              />
              <span>Interval</span>
            </label>
          </div>

          <button
            type="button"
            onClick={() => setIsFullscreenSplit((v) => !v)}
            title={isFullscreenSplit ? 'Exit Multi-Chart Fullscreen' : 'Fullscreen Multi-Chart'}
            aria-label={isFullscreenSplit ? 'Exit Multi-Chart Fullscreen' : 'Fullscreen Multi-Chart'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161B28] text-slate-600 dark:text-[#9CA3B5] hover:text-slate-900 dark:hover:text-white"
          >
            {isFullscreenSplit ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Shared Left Drawing Toolbar + Split Chart Grid */}
      <div className="flex min-w-0 flex-1">
        <ProChartLeftToolbar
          activeTool={sharedTool}
          marketMode={marketMode}
          magnetEnabled={sharedMagnet}
          drawingsLocked={sharedLocked}
          drawingsHidden={sharedHidden}
          drawingsCount={0}
          onSelectTool={setSharedTool}
          onToggleMagnet={() => setSharedMagnet((v) => !v)}
          onToggleLock={() => setSharedLocked((v) => !v)}
          onToggleHide={() => setSharedHidden((v) => !v)}
          onClearAll={() => setClearDrawingsSignal((c) => c + 1)}
        />

        <div className={`grid flex-1 min-w-0 gap-1 bg-slate-200/80 dark:bg-white/[0.08] p-1 ${gridClass}`}>
          {visiblePanes.map((pane, idx) => {
            const isFocused = pane.id === focusedPaneId;
            return (
              <div
                key={pane.id}
                data-testid={`prochart-split-pane-${idx + 1}`}
                data-focused={isFocused ? 'true' : 'false'}
                onMouseDown={() => handleFocusPane(pane.id)}
                className={`min-w-0 overflow-hidden rounded-xl transition-shadow ${
                  isFocused
                    ? 'ring-2 ring-[#4B7BFF] shadow-md'
                    : 'ring-1 ring-slate-200/80 dark:ring-white/[0.08]'
                }`}
              >
                <PaperProChart
                  paneId={pane.id}
                  paneLabel={`P${idx + 1}`}
                  symbol={pane.symbol}
                  marketMode={marketMode}
                  pairs={pairs}
                  orderBook={orderBook}
                  trades={trades}
                  spotHoldings={spotHoldings}
                  settings={settings}
                  activePlan={activePlan}
                  equityUsd={equityUsd}
                  availableBalanceUsd={availableBalanceUsd}
                  getLiveMarketQuote={getLiveMarketQuote}
                  intervalOverride={pane.interval}
                  chartStyleOverride={pane.chartStyle}
                  compactMode={true}
                  hideLeftToolbar={true}
                  splitHeightOverride={paneHeight}
                  isFocusedPane={isFocused}
                  externalActiveTool={isFocused ? sharedTool : 'cursor'}
                  onExternalActiveToolChange={isFocused ? setSharedTool : undefined}
                  externalMagnet={sharedMagnet}
                  externalLocked={sharedLocked}
                  externalHidden={sharedHidden}
                  clearDrawingsSignal={isFocused ? clearDrawingsSignal : 0}
                  externalCrosshair={splitState.sync.syncCrosshair ? sharedCrosshair : null}
                  onEmitCrosshair={handleEmitCrosshair}
                  onSelectSymbol={(sym) => handlePaneSymbolChange(pane.id, sym)}
                  onIntervalChange={(tf) => handlePaneIntervalChange(pane.id, tf)}
                  onChartStyleChange={(st) => handlePaneStyleChange(pane.id, st)}
                  onSubmitOrder={onSubmitOrder}
                  onModifyTradeLevels={onModifyTradeLevels}
                  onCloseTrade={onCloseTrade}
                  onReverseTrade={onReverseTrade}
                  onCancelOrder={onCancelOrder}
                  onNotifyAlert={onNotifyAlert}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
