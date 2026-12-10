import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Cpu,
  Edit3,
  FileJson,
  FolderOpen,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  Power,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  FullTradeSignal,
  MarketMode,
  MoneyManagementPlan,
  MoneyPlanId,
} from '../types/market';
import type { StrategyConfig, StrategyWindowInstance } from '../types/strategy';
import { StrategyWindowCard } from './StrategyWindowCard';
import { StrategyBuilderModal } from './StrategyBuilderModal';
import { StrategyImportExportModal } from './StrategyImportExportModal';
import { CoinIcon } from './CoinIcon';

type CategoryFilter = 'all' | 'futures' | 'spot';

interface StrategyArenaPageProps {
  marketMode: MarketMode;
  strategies: StrategyConfig[];
  windows: StrategyWindowInstance[];
  allMoneyPlans?: MoneyManagementPlan[];
  globalActivePlan?: MoneyManagementPlan | null;
  onAttachMoneyPlan?: (strategyId: string, planId: MoneyPlanId | null) => void;
  onSaveStrategy: (config: StrategyConfig) => StrategyConfig;
  onDeleteStrategy: (id: string) => void;
  onSpawnWindow: (strategy: StrategyConfig) => boolean;
  onRemoveWindow: (windowId: string) => void;
  onUnloadStrategy?: (strategyId: string) => void;
  onToggleWindowStatus: (windowId: string) => void;
  onResetWindowLedger: (windowId: string) => void;
  onCloseWindowTrade: (windowId: string, tradeId: string) => void;
  onScanWindowNow: (windowId: string) => void;
  onRunWindowBacktest?: (windowId: string) => void;
  onViewSignalOnChart: (signal: FullTradeSignal) => void;
  onExecuteSignalLive?: (signal: FullTradeSignal) => void;
  onAiOptimizeStrategy?: (strategyId: string) => void;
  isAuthenticated?: boolean;
  onSyncStrategiesCloud?: () => Promise<void>;
}

export function StrategyArenaPage({
  marketMode,
  strategies,
  windows,
  allMoneyPlans = [],
  globalActivePlan = null,
  onAttachMoneyPlan,
  onSaveStrategy,
  onDeleteStrategy,
  onSpawnWindow,
  onRemoveWindow,
  onUnloadStrategy,
  onToggleWindowStatus,
  onResetWindowLedger,
  onCloseWindowTrade,
  onScanWindowNow,
  onRunWindowBacktest,
  onViewSignalOnChart,
  onExecuteSignalLive,
  onAiOptimizeStrategy,
  isAuthenticated = false,
  onSyncStrategiesCloud,
}: StrategyArenaPageProps) {
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingStrategy, setEditingStrategy] = useState<StrategyConfig | null>(null);
  const [jsonModalOpen, setJsonModalOpen] = useState(false);
  const [exportTarget, setExportTarget] = useState<StrategyConfig | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Collapsible Strategy Library Dropdown State
  const [libraryOpen, setLibraryOpen] = useState<boolean>(() => windows.length === 0);
  const [librarySearch, setLibrarySearch] = useState<string>('');
  const [libraryCategory, setLibraryCategory] = useState<CategoryFilter>('all');

  // Active Arena Category Filter & Expand/Collapse All State
  const [arenaCategory, setArenaCategory] = useState<CategoryFilter>('all');
  const [expandedWindowIds, setExpandedWindowIds] = useState<Record<string, boolean>>({});

  // Map strategyId -> active Arena window instance for unmistakable status badges
  const windowByStrategyId = useMemo(() => {
    const map = new Map<string, StrategyWindowInstance>();
    for (const win of windows) {
      map.set(win.strategy.id, win);
    }
    return map;
  }, [windows]);

  // Library Category Counts
  const libCounts = useMemo(() => {
    let futures = 0;
    let spot = 0;
    for (const s of strategies) {
      if (s.marketMode === 'spot') spot++;
      else futures++;
    }
    return { all: strategies.length, futures, spot };
  }, [strategies]);

  // Filtered Library Items
  const filteredLibraryStrategies = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    return strategies.filter((s) => {
      if (libraryCategory !== 'all' && s.marketMode !== libraryCategory) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.timeframe.toLowerCase().includes(q) ||
        s.symbols.some((sym) => sym.toLowerCase().includes(q))
      );
    });
  }, [strategies, libraryCategory, librarySearch]);

  // Arena Category Counts
  const arenaCounts = useMemo(() => {
    let futures = 0;
    let spot = 0;
    for (const w of windows) {
      if (w.strategy.marketMode === 'spot') spot++;
      else futures++;
    }
    return { all: windows.length, futures, spot };
  }, [windows]);

  const filteredArenaWindows = useMemo(() => {
    if (arenaCategory === 'all') return windows;
    return windows.filter((w) => w.strategy.marketMode === arenaCategory);
  }, [windows, arenaCategory]);

  const runningCount = windows.filter((w) => w.status === 'RUNNING').length;
  const pausedLoadedCount = windows.filter((w) => w.status === 'PAUSED').length;

  const combinedEquity = windows.reduce((sum, w) => sum + w.stats.equityUsd, 0);
  const combinedNetPnl = windows.reduce(
    (sum, w) => sum + w.stats.realizedPnlUsd + w.stats.unrealizedPnlUsd,
    0
  );
  const totalEmitted = windows.reduce((sum, w) => sum + w.emittedSignals.length, 0);

  const allExpanded =
    filteredArenaWindows.length > 0 &&
    filteredArenaWindows.every((w) => Boolean(expandedWindowIds[w.windowId]));

  const handleToggleExpandAll = () => {
    if (allExpanded) {
      setExpandedWindowIds({});
    } else {
      const next: Record<string, boolean> = { ...expandedWindowIds };
      for (const w of filteredArenaWindows) {
        next[w.windowId] = true;
      }
      setExpandedWindowIds(next);
    }
  };

  const handleCloudSync = async () => {
    if (!onSyncStrategiesCloud) return;
    setSyncing(true);
    try {
      await onSyncStrategiesCloud();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <section
      aria-label="Unlimited Multi-Strategy Arena"
      data-testid="strategy-arena-page"
      className="space-y-5"
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Cpu className="h-5 w-5 text-[#C65BF7]" />
            <h2 className="text-[19px] sm:text-[22px] font-bold tracking-tight text-slate-900 dark:text-white">
              Strategy Arena
            </h2>
            <span className="rounded-lg border border-purple-500/35 bg-purple-500/12 px-2.5 py-0.5 font-mono text-[10.5px] font-bold text-purple-700 dark:text-[#EABFFF]">
              {runningCount} RUNNING · UNLIMITED SLOTS
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-[#848899]">
            Load and execute unlimited Spot (1x) &amp; USD-M Futures strategies concurrently with per-strategy Money Plans and deduplicated kline queues
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated && onSyncStrategiesCloud && (
            <button
              type="button"
              onClick={handleCloudSync}
              disabled={syncing}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
            >
              <CloudUpload className="h-4 w-4" />
              <span>{syncing ? 'Syncing D1...' : 'Sync to Cloud'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setExportTarget(null);
              setJsonModalOpen(true);
            }}
            data-testid="arena-import-json-btn"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.09]"
          >
            <FileJson className="h-4 w-4 text-[#4B7BFF]" />
            <span>Import Strategy (.json)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingStrategy(null);
              setBuilderOpen(true);
            }}
            data-testid="arena-create-strategy-btn"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#3B6BEF]"
          >
            <Plus className="h-4 w-4" />
            <span>Create Strategy</span>
          </button>
        </div>
      </div>

      {/* EMPTY STATE WHEN NO USER STRATEGIES EXIST */}
      {strategies.length === 0 && windows.length === 0 ? (
        <div
          data-testid="strategy-empty-state"
          className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.08] p-8 sm:p-12 text-center space-y-4"
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-blue-500/30 bg-blue-500/10 text-[#4B7BFF]">
            <Sparkles className="h-7 w-7" />
          </div>
          <div className="max-w-lg mx-auto space-y-1.5">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Your Strategy Library is Clean &amp; Ready
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-[#848899] leading-relaxed">
              No hardcoded demo strategies cluttering your Arena. Import a portable{' '}
              <code className="font-mono text-blue-600 dark:text-[#9EB8FF]">StrategyConfig v1.0</code>{' '}
              JSON file or build your own Spot (1x) or USD-M Futures rule engine with automated multi-TP Money Management.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setExportTarget(null);
                setJsonModalOpen(true);
              }}
              data-testid="empty-state-import-btn"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-white/[0.06] px-5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.1]"
            >
              <Upload className="h-4 w-4 text-[#4B7BFF]" />
              <span>Import Strategy (.json)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingStrategy(null);
                setBuilderOpen(true);
              }}
              data-testid="empty-state-create-btn"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#4B7BFF] px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-md hover:bg-[#3B6BEF]"
            >
              <Plus className="h-4 w-4" />
              <span>Create Strategy</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Aggregate Arena KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-[11px] font-semibold text-slate-500 dark:text-[#848899]">
                Arena Load State
              </div>
              <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
                {runningCount}{' '}
                <span className="text-xs font-normal text-emerald-600 dark:text-emerald-400">
                  running
                </span>
                {pausedLoadedCount > 0 && (
                  <span className="text-xs font-normal text-amber-600 dark:text-amber-300">
                    {' '}
                    · {pausedLoadedCount} paused
                  </span>
                )}
              </div>
            </div>
            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-[11px] font-semibold text-slate-500 dark:text-[#848899]">
                Arena Total Equity
              </div>
              <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
                ${combinedEquity.toLocaleString('en-US', { maximumFractionDigits: 2 })}
              </div>
            </div>
            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-[11px] font-semibold text-slate-500 dark:text-[#848899]">
                Combined Arena PnL
              </div>
              <div
                className={`mt-1 text-lg font-bold ${
                  combinedNetPnl >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {combinedNetPnl >= 0 ? '+' : '-'}${Math.abs(combinedNetPnl).toFixed(2)}
              </div>
            </div>
            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-[11px] font-semibold text-slate-500 dark:text-[#848899]">
                Signals Triggered
              </div>
              <div className="mt-1 text-lg font-bold text-blue-700 dark:text-[#9EB8FF]">
                {totalEmitted}
              </div>
            </div>
          </div>

          {/* COLLAPSIBLE STRATEGY LIBRARY DROPDOWN / EXPANDABLE PANEL */}
          <div
            data-testid="strategy-library-dropdown"
            className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.07] overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setLibraryOpen((v) => !v)}
              aria-expanded={libraryOpen}
              data-testid="strategy-library-toggle"
              className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition-colors"
            >
              <div className="flex flex-wrap items-center gap-2.5">
                <FolderOpen className="h-4 w-4 text-[#4B7BFF]" />
                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                  Strategy Library ({strategies.length})
                </span>
                <span className="rounded-md border border-purple-500/30 bg-purple-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-purple-700 dark:text-[#E5B3FF]">
                  Futures ({libCounts.futures})
                </span>
                <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  Spot ({libCounts.spot})
                </span>
              </div>

              <div className="flex items-center gap-3 text-xs font-semibold text-slate-600 dark:text-[#9CA2B4]">
                <span className="hidden sm:inline font-mono text-[11px]">
                  {runningCount} Running · {pausedLoadedCount} Paused ·{' '}
                  {Math.max(0, strategies.length - windows.length)} Idle
                </span>
                {libraryOpen ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </div>
            </button>

            {libraryOpen && (
              <div className="border-t border-slate-200 dark:border-white/[0.06] p-4 space-y-3.5 bg-slate-50/50 dark:bg-[#0E1017]/60">
                {/* Search + All / Futures / Spot Segmented Tabs */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div
                    role="tablist"
                    aria-label="Library Market Category"
                    className="inline-flex rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] p-1"
                  >
                    {(
                      [
                        { id: 'all', label: `All (${libCounts.all})` },
                        { id: 'futures', label: `Futures (${libCounts.futures})` },
                        { id: 'spot', label: `Spot (${libCounts.spot})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={libraryCategory === tab.id}
                        onClick={() => setLibraryCategory(tab.id)}
                        className={`min-h-[32px] rounded-lg px-3 text-xs font-bold transition-colors ${
                          libraryCategory === tab.id
                            ? 'bg-[#4B7BFF] text-white'
                            : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative flex-1 max-w-xs">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={librarySearch}
                      onChange={(e) => setLibrarySearch(e.target.value)}
                      placeholder="Filter strategies..."
                      className="h-9 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] pl-8 pr-3 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:border-[#4B7BFF] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Strategy Library Rows with Unmistakable Load Status */}
                {filteredLibraryStrategies.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] p-4 text-center text-xs text-slate-500 dark:text-[#848899]">
                    No strategies match the current filter.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredLibraryStrategies.map((strat) => {
                      const activeWin = windowByStrategyId.get(strat.id);
                      const loadState: 'RUNNING' | 'PAUSED' | 'NOT_LOADED' = activeWin
                        ? activeWin.status === 'RUNNING'
                          ? 'RUNNING'
                          : 'PAUSED'
                        : 'NOT_LOADED';
                      const isSpotStrat = strat.marketMode === 'spot';
                      const primaryCoin = strat.symbols[0] || 'BTCUSDT';

                      return (
                        <div
                          key={strat.id}
                          data-testid={`library-strategy-item-${strat.id}`}
                          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 transition-all ${
                            loadState === 'RUNNING'
                              ? 'border-emerald-500/45 bg-emerald-500/[0.06] dark:bg-emerald-500/[0.08]'
                              : loadState === 'PAUSED'
                                ? 'border-amber-500/40 bg-amber-500/[0.05] dark:bg-amber-500/[0.07]'
                                : 'border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#13161F]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <CoinIcon symbol={primaryCoin} size={24} />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                                  {strat.name}
                                </span>

                                <span
                                  className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                                    isSpotStrat
                                      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                      : 'border-purple-500/35 bg-purple-500/12 text-purple-700 dark:text-[#E5B3FF]'
                                  }`}
                                >
                                  {isSpotStrat ? 'SPOT' : 'FUTURES'}
                                </span>

                                <span className="rounded-md border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:text-[#C8CDDC]">
                                  {strat.timeframe}
                                </span>

                                {/* Unmistakable Load State Badge */}
                                {loadState === 'RUNNING' && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                    RUNNING
                                  </span>
                                )}
                                {loadState === 'PAUSED' && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-amber-700 dark:text-amber-300">
                                    LOADED • PAUSED
                                  </span>
                                )}
                                {loadState === 'NOT_LOADED' && (
                                  <span className="inline-flex items-center rounded-md border border-slate-300 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] font-bold text-slate-500 dark:text-[#848899]">
                                    NOT LOADED
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-[#848899] truncate">
                                {strat.description}
                              </p>
                            </div>
                          </div>

                          {/* State-Specific Action Buttons */}
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {loadState === 'RUNNING' && activeWin && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onToggleWindowStatus(activeWin.windowId)}
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/12 px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-200 hover:bg-amber-500/20"
                                >
                                  <Pause className="h-3 w-3" />
                                  <span>Pause</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUnloadStrategy
                                      ? onUnloadStrategy(strat.id)
                                      : onRemoveWindow(activeWin.windowId)
                                  }
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-bold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20"
                                >
                                  <Power className="h-3 w-3" />
                                  <span>Unload</span>
                                </button>
                              </>
                            )}

                            {loadState === 'PAUSED' && activeWin && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onToggleWindowStatus(activeWin.windowId)}
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-200 hover:bg-emerald-500/25"
                                >
                                  <Play className="h-3 w-3" />
                                  <span>Start</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUnloadStrategy
                                      ? onUnloadStrategy(strat.id)
                                      : onRemoveWindow(activeWin.windowId)
                                  }
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-bold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20"
                                >
                                  <Power className="h-3 w-3" />
                                  <span>Unload</span>
                                </button>
                              </>
                            )}

                            {loadState === 'NOT_LOADED' && (
                              <button
                                type="button"
                                onClick={() => onSpawnWindow(strat)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#4B7BFF] px-3 py-1 text-[11px] font-bold text-white hover:bg-[#3B6BEF] shadow-sm"
                              >
                                <Play className="h-3 w-3" />
                                <span>Load to Arena</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                setEditingStrategy(strat);
                                setBuilderOpen(true);
                              }}
                              aria-label={`Edit ${strat.name}`}
                              title="Edit Strategy"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setExportTarget(strat);
                                setJsonModalOpen(true);
                              }}
                              aria-label={`Export ${strat.name} JSON`}
                              title="Export .json"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
                            >
                              <FileJson className="h-3.5 w-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onDeleteStrategy(strat.id)}
                              aria-label={`Delete ${strat.name}`}
                              title="Delete Strategy"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-500 hover:border-rose-500/35 hover:bg-rose-500/12 hover:text-rose-600 dark:hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ACTIVE ARENA HEADER + CATEGORY FILTER TABS + EXPAND/COLLAPSE ALL */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Active Arena ({windows.length})
                </h3>
                <div
                  role="tablist"
                  aria-label="Active Arena Category Filter"
                  className="inline-flex rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] p-1"
                >
                  {(
                    [
                      { id: 'all', label: `All (${arenaCounts.all})` },
                      { id: 'futures', label: `Futures (${arenaCounts.futures})` },
                      { id: 'spot', label: `Spot (${arenaCounts.spot})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={arenaCategory === tab.id}
                      onClick={() => setArenaCategory(tab.id)}
                      className={`min-h-[30px] rounded-lg px-2.5 text-xs font-bold transition-colors ${
                        arenaCategory === tab.id
                          ? 'bg-[#4B7BFF] text-white'
                          : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredArenaWindows.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleExpandAll}
                  data-testid="arena-expand-collapse-all-btn"
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-3 py-1 text-xs font-semibold text-slate-700 dark:text-[#CBD0DF] hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                >
                  {allExpanded ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      <span>Collapse All</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" />
                      <span>Expand All</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {filteredArenaWindows.length === 0 ? (
              <div className="glass-surface rounded-2xl border border-dashed border-slate-300 dark:border-white/[0.1] p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  No Strategies Currently Loaded in {arenaCategory === 'all' ? 'Arena' : `${arenaCategory.toUpperCase()} Arena`}
                </p>
                <p className="text-xs text-slate-500 dark:text-[#848899]">
                  Open the Strategy Library above and click &ldquo;Load to Arena&rdquo;, or create a new strategy.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5" data-testid="arena-active-list">
                {filteredArenaWindows.map((win) => (
                  <StrategyWindowCard
                    key={win.windowId}
                    instance={win}
                    expanded={Boolean(expandedWindowIds[win.windowId])}
                    onToggleExpand={() =>
                      setExpandedWindowIds((prev) => ({
                        ...prev,
                        [win.windowId]: !prev[win.windowId],
                      }))
                    }
                    allMoneyPlans={allMoneyPlans}
                    globalActivePlan={globalActivePlan}
                    onAttachMoneyPlan={onAttachMoneyPlan}
                    onToggleStatus={onToggleWindowStatus}
                    onScanNow={onScanWindowNow}
                    onRunBacktest={onRunWindowBacktest}
                    onResetLedger={onResetWindowLedger}
                    onCloseTrade={onCloseWindowTrade}
                    onRemoveWindow={onRemoveWindow}
                    onEditStrategy={(s) => {
                      setEditingStrategy(s);
                      setBuilderOpen(true);
                    }}
                    onExportStrategy={(s) => {
                      setExportTarget(s);
                      setJsonModalOpen(true);
                    }}
                    onViewSignalOnChart={onViewSignalOnChart}
                    onExecuteSignalLive={onExecuteSignalLive}
                    onAiOptimize={onAiOptimizeStrategy}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}

      <StrategyBuilderModal
        isOpen={builderOpen}
        initialStrategy={editingStrategy}
        defaultMarketMode={marketMode}
        allMoneyPlans={allMoneyPlans}
        globalActivePlan={globalActivePlan}
        onClose={() => setBuilderOpen(false)}
        onSave={(saved, spawnAfter) => {
          const clean = onSaveStrategy(saved);
          if (spawnAfter) {
            onSpawnWindow(clean);
          }
        }}
      />

      <StrategyImportExportModal
        isOpen={jsonModalOpen}
        initialMode={exportTarget ? 'export' : 'import'}
        exportTarget={exportTarget}
        allStrategies={strategies}
        onClose={() => {
          setJsonModalOpen(false);
          setExportTarget(null);
        }}
        onImportStrategies={(importedList, spawnAfter) => {
          for (const item of importedList) {
            const clean = onSaveStrategy(item);
            if (spawnAfter) {
              onSpawnWindow(clean);
            }
          }
        }}
      />
    </section>
  );
}
