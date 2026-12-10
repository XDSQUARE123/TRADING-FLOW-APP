import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  BarChart3,
  Camera,
  ChevronDown,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Rewind,
  Search,
  TrendingUp,
} from 'lucide-react';
import type { MarketMode, MarketPair } from '../../types/market';
import { formatPrice, formatSignedPct, stripUsdt } from '../../utils/format';
import { CoinIcon } from '../CoinIcon';
import type {
  ProChartInterval,
  ProChartStyle,
  ReplayMode,
  SplitLayoutMode,
  SplitSyncConfig,
} from './proChartTypes';

export const PRO_TIMEFRAMES: Array<{
  id: ProChartInterval;
  label: string;
  pinned?: boolean;
}> = [
  { id: '1m', label: '1m', pinned: true },
  { id: '3m', label: '3m' },
  { id: '5m', label: '5m', pinned: true },
  { id: '15m', label: '15m', pinned: true },
  { id: '30m', label: '30m' },
  { id: '1h', label: '1h', pinned: true },
  { id: '2h', label: '2h' },
  { id: '4h', label: '4h', pinned: true },
  { id: '12h', label: '12h' },
  { id: '1d', label: '1D', pinned: true },
  { id: '1w', label: '1W' },
];

export const PRO_CHART_STYLES: Array<{
  id: ProChartStyle;
  label: string;
  shortLabel: string;
}> = [
  { id: 'candles', label: 'Candles', shortLabel: 'Candles' },
  { id: 'hollow', label: 'Hollow Candles', shortLabel: 'Hollow' },
  { id: 'heikin_ashi', label: 'Heikin Ashi', shortLabel: 'Heikin Ashi' },
  { id: 'line', label: 'Line', shortLabel: 'Line' },
  { id: 'area', label: 'Area', shortLabel: 'Area' },
];

const SPLIT_LAYOUT_OPTIONS: Array<{
  id: SplitLayoutMode;
  label: string;
  desc: string;
}> = [
  { id: '1x1', label: '1×1', desc: 'Single Full Chart' },
  { id: '2x1', label: '2×1', desc: '2 Columns Side-by-Side' },
  { id: '1x2', label: '1×2', desc: '2 Rows Stacked' },
  { id: '2x2', label: '2×2', desc: '4-Pane Quad Grid' },
];

function LayoutIconSvg({ mode }: { mode: SplitLayoutMode }) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {mode === '1x1' && (
        <rect x="2" y="2" width="12" height="12" rx="1.8" stroke="currentColor" strokeWidth="1.5" />
      )}
      {mode === '2x1' && (
        <>
          <rect x="2" y="2" width="5" height="12" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="2" width="5" height="12" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
        </>
      )}
      {mode === '1x2' && (
        <>
          <rect x="2" y="2" width="12" height="5" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
          <rect x="2" y="9" width="12" height="5" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
        </>
      )}
      {mode === '2x2' && (
        <>
          <rect x="2" y="2" width="5" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.3" />
          <rect x="9" y="2" width="5" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.3" />
          <rect x="2" y="9" width="5" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.3" />
          <rect x="9" y="9" width="5" height="5" rx="1.1" stroke="currentColor" strokeWidth="1.3" />
        </>
      )}
    </svg>
  );
}

interface ProChartTopBarProps {
  symbol: string;
  marketMode: MarketMode;
  livePrice: number;
  change24hPct: number;
  pairs: MarketPair[];
  interval: ProChartInterval;
  chartStyle: ProChartStyle;
  activeIndicatorsCount: number;
  vpvrEnabled: boolean;
  replayMode: ReplayMode;
  autoScale: boolean;
  logScale: boolean;
  isFullscreen: boolean;
  compact?: boolean;
  paneLabel?: string;
  isFocusedPane?: boolean;
  splitLayout?: SplitLayoutMode;
  splitSync?: SplitSyncConfig;
  onSelectSymbol: (symbol: string) => void;
  onSelectInterval: (interval: ProChartInterval) => void;
  onSelectChartStyle: (style: ProChartStyle) => void;
  onOpenIndicators: () => void;
  onToggleVpvr: () => void;
  onToggleReplay: () => void;
  onToggleAutoScale: () => void;
  onToggleLogScale: () => void;
  onScreenshot: () => void;
  onToggleFullscreen: () => void;
  onChangeSplitLayout?: (layout: SplitLayoutMode) => void;
  onChangeSplitSync?: (patch: Partial<SplitSyncConfig>) => void;
}

export function ProChartTopBar({
  symbol,
  marketMode,
  livePrice,
  change24hPct,
  pairs,
  interval,
  chartStyle,
  activeIndicatorsCount,
  vpvrEnabled,
  replayMode,
  autoScale,
  logScale,
  isFullscreen,
  compact = false,
  paneLabel,
  isFocusedPane = true,
  splitLayout,
  splitSync,
  onSelectSymbol,
  onSelectInterval,
  onSelectChartStyle,
  onOpenIndicators,
  onToggleVpvr,
  onToggleReplay,
  onToggleAutoScale,
  onToggleLogScale,
  onScreenshot,
  onToggleFullscreen,
  onChangeSplitLayout,
  onChangeSplitSync,
}: ProChartTopBarProps) {
  const [symbolMenuOpen, setSymbolMenuOpen] = useState(false);
  const [symbolQuery, setSymbolQuery] = useState('');
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setSymbolMenuOpen(false);
        setTfMenuOpen(false);
        setStyleMenuOpen(false);
        setLayoutMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const filteredPairs = useMemo(() => {
    const q = symbolQuery.trim().toUpperCase();
    const list = pairs.length > 0 ? pairs : [];
    const matched = q
      ? list.filter((p) => p.symbol.includes(q) || p.baseAsset.includes(q))
      : list;
    return matched.slice(0, 60);
  }, [pairs, symbolQuery]);

  const activeStyleObj =
    PRO_CHART_STYLES.find((s) => s.id === chartStyle) ?? PRO_CHART_STYLES[0];
  const activeTfObj =
    PRO_TIMEFRAMES.find((t) => t.id === interval) ?? PRO_TIMEFRAMES[3];

  const isPinnedActive = Boolean(activeTfObj.pinned);
  const pinnedTfs = compact
    ? PRO_TIMEFRAMES.filter((t) => t.id === '5m' || t.id === '15m' || t.id === '1h' || t.id === '4h')
    : PRO_TIMEFRAMES.filter((t) => t.pinned);

  return (
    <div
      ref={rootRef}
      data-testid="prochart-topbar"
      className="relative z-30 flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200 dark:border-white/[0.08] bg-slate-50/95 dark:bg-[#131722] px-2 py-1.5 select-none"
    >
      {/* Left Cluster: Symbol Selector + Timeframes + Style + Indicators + VPVR + Replay */}
      <div className="flex flex-wrap items-center gap-1 min-w-0">
        {paneLabel && (
          <span
            className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase ${
              isFocusedPane
                ? 'bg-[#4B7BFF] text-white'
                : 'bg-slate-200 dark:bg-white/[0.08] text-slate-600 dark:text-[#9CA3B5]'
            }`}
          >
            {paneLabel}
          </span>
        )}

        {/* Symbol Picker */}
        <div className="relative">
          <button
            type="button"
            data-testid="prochart-symbol-selector"
            onClick={() => {
              setSymbolMenuOpen((v) => !v);
              setTfMenuOpen(false);
              setStyleMenuOpen(false);
              setLayoutMenuOpen(false);
            }}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-white/[0.08] bg-white dark:bg-[#1A1F2E] px-2 text-xs font-bold text-slate-900 dark:text-white hover:border-[#4B7BFF]/50 transition-colors"
          >
            <CoinIcon symbol={symbol} size={16} />
            <span className="tracking-tight">{stripUsdt(symbol)}/USDT</span>
            {!compact && (
              <span
                className={`rounded px-1 py-0.5 font-mono text-[9px] font-bold uppercase ${
                  marketMode === 'spot'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                }`}
              >
                {marketMode === 'spot' ? 'SPOT' : 'PERP'}
              </span>
            )}
            <span className="hidden sm:inline font-mono text-[11px] font-semibold tabular-nums text-slate-800 dark:text-slate-100">
              ${livePrice > 0 ? formatPrice(livePrice) : '--'}
            </span>
            {!compact && (
              <span
                className={`hidden md:inline font-mono text-[10.5px] font-semibold tabular-nums ${
                  change24hPct >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatSignedPct(change24hPct, 2)}
              </span>
            )}
            <ChevronDown className="h-3 w-3 text-slate-400" />
          </button>

          {symbolMenuOpen && (
            <div
              data-testid="prochart-symbol-dropdown"
              className="absolute left-0 top-full mt-1.5 w-[280px] sm:w-[310px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#161A25] shadow-2xl overflow-hidden z-50"
            >
              <div className="border-b border-slate-200 dark:border-white/[0.08] p-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    autoFocus
                    value={symbolQuery}
                    onChange={(e) => setSymbolQuery(e.target.value)}
                    placeholder="Search USDT pairs (BTC, ETH, SOL)..."
                    className="h-8 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0F121A] pl-8 pr-3 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:border-[#4B7BFF] focus:outline-none"
                  />
                </div>
              </div>
              <div className="max-h-[260px] overflow-y-auto divide-y divide-slate-100 dark:divide-white/[0.04]">
                {filteredPairs.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-[#848899]">
                    No matching pairs found
                  </div>
                ) : (
                  filteredPairs.map((pair) => {
                    const active = pair.symbol === symbol;
                    return (
                      <button
                        key={pair.symbol}
                        type="button"
                        onClick={() => {
                          onSelectSymbol(pair.symbol);
                          setSymbolMenuOpen(false);
                          setSymbolQuery('');
                        }}
                        className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors ${
                          active
                            ? 'bg-[#4B7BFF]/15 text-blue-700 dark:text-white'
                            : 'hover:bg-slate-100 dark:hover:bg-white/[0.05] text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <CoinIcon symbol={pair.symbol} size={18} />
                          <span className="font-bold truncate">{pair.baseAsset}/USDT</span>
                        </div>
                        <div className="flex items-center gap-2.5 font-mono tabular-nums text-[11px]">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            ${formatPrice(pair.price)}
                          </span>
                          <span
                            className={`w-[54px] text-right font-semibold ${
                              pair.change24hPct >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {formatSignedPct(pair.change24hPct, 2)}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <span className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-white/[0.08]" />

        {/* Timeframe Quick Strip + Full 11-Timeframe Dropdown */}
        <div className="relative flex items-center gap-0.5" role="tablist" aria-label="Pro chart timeframe">
          {pinnedTfs.map((tf) => {
            const active = interval === tf.id;
            return (
              <button
                key={tf.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`prochart-tf-${tf.id}`}
                onClick={() => onSelectInterval(tf.id)}
                className={`h-7 rounded-md px-1.5 font-mono text-[11px] font-semibold transition-colors ${
                  active
                    ? 'bg-[#4B7BFF] text-white'
                    : 'text-slate-600 dark:text-[#9CA3B5] hover:bg-slate-200/70 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tf.label}
              </button>
            );
          })}

          {!pinnedTfs.some((t) => t.id === interval) && !isPinnedActive && (
            <button
              type="button"
              role="tab"
              aria-selected={true}
              className="h-7 rounded-md bg-[#4B7BFF] px-1.5 font-mono text-[11px] font-semibold text-white"
            >
              {activeTfObj.label}
            </button>
          )}
          {compact && !pinnedTfs.some((t) => t.id === interval) && isPinnedActive && (
            <button
              type="button"
              role="tab"
              aria-selected={true}
              className="h-7 rounded-md bg-[#4B7BFF] px-1.5 font-mono text-[11px] font-semibold text-white"
            >
              {activeTfObj.label}
            </button>
          )}

          <button
            type="button"
            aria-label="All timeframes"
            data-testid="prochart-tf-more"
            onClick={() => {
              setTfMenuOpen((v) => !v);
              setSymbolMenuOpen(false);
              setStyleMenuOpen(false);
              setLayoutMenuOpen(false);
            }}
            className="inline-flex h-7 w-6 items-center justify-center rounded-md text-slate-500 dark:text-[#9CA3B5] hover:bg-slate-200/70 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>

          {tfMenuOpen && (
            <div
              data-testid="prochart-tf-dropdown"
              className="absolute left-0 top-full mt-1.5 w-[200px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#161A25] p-1.5 shadow-2xl z-50"
            >
              <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-[#6E7488]">
                All Timeframes
              </div>
              <div className="grid grid-cols-3 gap-1 mt-1">
                {PRO_TIMEFRAMES.map((tf) => {
                  const active = interval === tf.id;
                  return (
                    <button
                      key={tf.id}
                      type="button"
                      onClick={() => {
                        onSelectInterval(tf.id);
                        setTfMenuOpen(false);
                      }}
                      className={`h-8 rounded-lg font-mono text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#4B7BFF] text-white'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.07]'
                      }`}
                    >
                      {tf.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <span className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-white/[0.08]" />

        {/* Chart Style Switcher */}
        <div className="relative">
          <button
            type="button"
            data-testid="prochart-style-selector"
            onClick={() => {
              setStyleMenuOpen((v) => !v);
              setSymbolMenuOpen(false);
              setTfMenuOpen(false);
              setLayoutMenuOpen(false);
            }}
            className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs font-semibold text-slate-700 dark:text-[#C8CDDC] hover:bg-slate-200/70 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors"
            title={`Chart Style: ${activeStyleObj.label}`}
          >
            {chartStyle === 'line' || chartStyle === 'area' ? (
              <TrendingUp className="h-3.5 w-3.5 text-[#4B7BFF]" />
            ) : (
              <BarChart2 className="h-3.5 w-3.5 text-[#4B7BFF]" />
            )}
            {!compact && <span className="hidden xl:inline">{activeStyleObj.shortLabel}</span>}
            <ChevronDown className="h-3 w-3 opacity-70" />
          </button>

          {styleMenuOpen && (
            <div
              data-testid="prochart-style-dropdown"
              className="absolute left-0 top-full mt-1.5 w-[176px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#161A25] p-1 shadow-2xl z-50"
            >
              {PRO_CHART_STYLES.map((st) => {
                const active = chartStyle === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      onSelectChartStyle(st.id);
                      setStyleMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#4B7BFF]/15 text-blue-700 dark:text-white'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <span>{st.label}</span>
                    {active && <span className="h-1.5 w-1.5 rounded-full bg-[#4B7BFF]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Indicators Modal Trigger */}
        <button
          type="button"
          data-testid="prochart-indicators-btn"
          onClick={onOpenIndicators}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#1A1F2E] px-2 text-xs font-semibold text-slate-700 dark:text-slate-100 hover:border-[#4B7BFF]/50 transition-colors"
        >
          <Activity className="h-3.5 w-3.5 text-[#4B7BFF]" />
          {!compact && <span>Indicators</span>}
          <span className="rounded bg-[#4B7BFF]/15 px-1 py-0.5 font-mono text-[10px] font-bold text-blue-700 dark:text-[#9AB5FF] tabular-nums">
            {activeIndicatorsCount}
          </span>
        </button>

        {/* Quick VPVR Volume Profile Toggle */}
        <button
          type="button"
          data-testid="prochart-vpvr-toggle"
          aria-pressed={vpvrEnabled}
          onClick={onToggleVpvr}
          title="Toggle Visible Range Volume Profile (VPVR · POC / VAH / VAL)"
          className={`inline-flex h-7 items-center gap-1 rounded-md border font-mono text-[11px] font-bold transition-colors ${
            compact ? 'px-1.5' : 'px-2'
          } ${
            vpvrEnabled
              ? 'border-amber-500/45 bg-amber-500/15 text-amber-800 dark:text-amber-300'
              : 'border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#1A1F2E] text-slate-600 dark:text-[#9CA3B5] hover:border-amber-500/40 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <BarChart3 className="h-3.5 w-3.5" />
          <span>VPVR</span>
        </button>

        {/* Bar Replay Mode Button */}
        <button
          type="button"
          data-testid="prochart-replay-btn"
          aria-pressed={replayMode !== 'idle'}
          onClick={onToggleReplay}
          title={
            replayMode === 'idle'
              ? 'Bar Replay Mode (Historical Playback + Isolated Sandbox Trader)'
              : 'Exit Bar Replay Mode'
          }
          className={`inline-flex h-7 items-center gap-1 rounded-md border text-xs font-semibold transition-colors ${
            compact ? 'px-1.5' : 'px-2'
          } ${
            replayMode !== 'idle'
              ? 'border-[#4B7BFF] bg-[#4B7BFF] text-white shadow-xs'
              : 'border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#1A1F2E] text-slate-700 dark:text-slate-100 hover:border-[#4B7BFF]/50'
          }`}
        >
          <Rewind className="h-3.5 w-3.5" />
          {!compact && <span>{replayMode === 'selecting' ? 'Pick Bar' : 'Replay'}</span>}
        </button>
      </div>

      {/* Right Cluster: Auto (A) / Log (L) + Split Layout Dropdown + Screenshot + Fullscreen */}
      {!compact && (
      <div className="flex items-center gap-1">
        <button
          type="button"
          data-testid="prochart-auto-scale"
          aria-pressed={autoScale}
          aria-label="Auto Scale"
          onClick={onToggleAutoScale}
          title="Auto Fits Data to Screen (A)"
          className={`inline-flex h-7 w-7 items-center justify-center rounded-md font-mono text-[11px] font-bold transition-colors ${
            autoScale
              ? 'bg-[#4B7BFF]/15 text-blue-700 dark:text-[#9BB6FF] border border-blue-500/35'
              : 'text-slate-500 dark:text-[#848899] hover:bg-slate-200/70 dark:hover:bg-white/[0.06]'
          }`}
        >
          A
        </button>
        <button
          type="button"
          data-testid="prochart-log-scale"
          aria-pressed={logScale}
          aria-label="Logarithmic Scale"
          onClick={onToggleLogScale}
          title="Logarithmic Price Scale (L)"
          className={`inline-flex h-7 w-7 items-center justify-center rounded-md font-mono text-[11px] font-bold transition-colors ${
            logScale
              ? 'bg-[#4B7BFF]/15 text-blue-700 dark:text-[#9BB6FF] border border-blue-500/35'
              : 'text-slate-500 dark:text-[#848899] hover:bg-slate-200/70 dark:hover:bg-white/[0.06]'
          }`}
        >
          L
        </button>

        {/* Multi-Chart Layout Grid Dropdown (shown when wired by MultiChartContainer) */}
        {splitLayout && splitSync && onChangeSplitLayout && onChangeSplitSync && (
          <div className="relative">
            <button
              type="button"
              data-testid="prochart-layout-btn"
              aria-label="Chart Split Layout"
              title="Multi-Chart Split Screen Layouts & Sync"
              onClick={() => {
                setLayoutMenuOpen((v) => !v);
                setSymbolMenuOpen(false);
                setTfMenuOpen(false);
                setStyleMenuOpen(false);
              }}
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-1.5 text-[11px] font-bold transition-colors ${
                splitLayout !== '1x1'
                  ? 'border-[#4B7BFF]/45 bg-[#4B7BFF]/15 text-blue-700 dark:text-[#9BB6FF]'
                  : 'border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#1A1F2E] text-slate-600 dark:text-[#9CA3B5] hover:border-[#4B7BFF]/45 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span className="hidden sm:inline font-mono">{splitLayout.replace('x', '×')}</span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>

            {layoutMenuOpen && (
              <div
                data-testid="prochart-layout-dropdown"
                className="absolute right-0 top-full mt-1.5 w-[240px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#161A25] p-2.5 shadow-2xl z-50 space-y-2.5"
              >
                <div>
                  <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-[#6E7488]">
                    Select Chart Layout
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    {SPLIT_LAYOUT_OPTIONS.map((opt) => {
                      const active = splitLayout === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`prochart-layout-${opt.id}`}
                          onClick={() => {
                            onChangeSplitLayout(opt.id);
                            setLayoutMenuOpen(false);
                          }}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                            active
                              ? 'border-[#4B7BFF] bg-[#4B7BFF]/15 text-blue-700 dark:text-white'
                              : 'border-slate-200 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                          }`}
                        >
                          <LayoutIconSvg mode={opt.id} />
                          <div>
                            <div className="font-mono text-xs font-bold leading-none">
                              {opt.label}
                            </div>
                            <div className="mt-0.5 text-[9.5px] text-slate-500 dark:text-[#848899] leading-tight">
                              {opt.id === '1x1'
                                ? 'Single'
                                : opt.id === '2x1'
                                  ? '2 Cols'
                                  : opt.id === '1x2'
                                    ? '2 Rows'
                                    : 'Quad'}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-slate-200 dark:border-white/[0.08] pt-2 space-y-1.5">
                  <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-[#6E7488]">
                    Sync Across Panes
                  </div>

                  <label className="flex items-center justify-between rounded-lg px-1.5 py-1 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer">
                    <span>Sync Crosshair</span>
                    <input
                      type="checkbox"
                      data-testid="prochart-sync-crosshair"
                      checked={splitSync.syncCrosshair}
                      onChange={(e) => onChangeSplitSync({ syncCrosshair: e.target.checked })}
                      className="rounded border-slate-300 text-[#4B7BFF]"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-lg px-1.5 py-1 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer">
                    <span>Sync Symbol</span>
                    <input
                      type="checkbox"
                      data-testid="prochart-sync-symbol"
                      checked={splitSync.syncSymbol}
                      onChange={(e) => onChangeSplitSync({ syncSymbol: e.target.checked })}
                      className="rounded border-slate-300 text-[#4B7BFF]"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-lg px-1.5 py-1 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer">
                    <span>Sync Interval</span>
                    <input
                      type="checkbox"
                      data-testid="prochart-sync-interval"
                      checked={splitSync.syncInterval}
                      onChange={(e) => onChangeSplitSync({ syncInterval: e.target.checked })}
                      className="rounded border-slate-300 text-[#4B7BFF]"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        )}

        <span className="h-4 w-px bg-slate-200 dark:bg-white/[0.08] mx-0.5" />

        <button
          type="button"
          data-testid="prochart-screenshot-btn"
          onClick={onScreenshot}
          title="Export Chart Screenshot (PNG)"
          aria-label="Export Chart Screenshot PNG"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 dark:text-[#9CA3B5] hover:bg-slate-200/70 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <Camera className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          data-testid="prochart-fullscreen-btn"
          onClick={onToggleFullscreen}
          title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Superchart'}
          aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Superchart'}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 dark:text-[#9CA3B5] hover:bg-slate-200/70 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
      )}
    </div>
  );
}
