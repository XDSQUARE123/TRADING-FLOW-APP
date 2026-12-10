import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CandlestickChart,
  CheckCircle2,
  Cpu,
  FlaskConical,
  Gauge,
  Newspaper,
  Radar,
  Search,
  Settings,
  Wallet,
  X,
} from 'lucide-react';
import type {
  FullTradeSignal,
  ManualOrderRequest,
  MarketMode,
  MoneyPlanId,
  NavSection,
  ScannerFilters,
} from '../types/market';
import type { StrategyConfig } from '../types/strategy';
import { useBinanceScanner } from '../services/binanceStreams';
import { DEFAULT_FILTERS, computeOverviewStats } from '../utils/scannerEngine';
import { playSignalChime } from '../utils/sound';
import { stripUsdt } from '../utils/format';
import { useTechnicalAnalysis } from '../hooks/useTechnicalAnalysis';
import { useFullTradeSignals } from '../hooks/useFullTradeSignals';
import { useCryptoNews } from '../hooks/useCryptoNews';
import { usePaperTradingEngine } from '../hooks/usePaperTradingEngine';
import { useAdaptivePaperLab } from '../hooks/useAdaptivePaperLab';
import { useStrategyRunner } from '../hooks/useStrategyRunner';
import { ThemeToggleButton } from '../hooks/useTheme';
import { CoinIcon } from './CoinIcon';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { MobileNav } from './MobileNav';
import { SummaryCards } from './SummaryCards';
import { OpportunityFeed } from './OpportunityFeed';
import { OrderBookInspector } from './OrderBookInspector';
import { ChartWorkspace } from './ChartWorkspace';
import { SignalsWorkspace } from './SignalsWorkspace';
import { PaperTradingPage } from './PaperTradingPage';
import { MoneyPlansPage } from './MoneyPlansPage';
import { StrategyArenaPage } from './StrategyArenaPage';
import { Bot } from 'lucide-react';
import { AiQuantAgentDrawer, type AiDrawerTab } from './AiQuantAgentDrawer';
import {
  apiGetAiBrainState,
  apiSaveAiBrainState,
  type AiAgentConfigStatus,
} from '../services/apiClient';
import { diagnoseClosedTradeLoss } from '../services/aiQuantAgent';
import {
  getUtcSessionBucket,
  learnFromClosedTrade,
  loadLocalBrainState,
  resetLocalBrainState,
  saveLocalBrainState,
  scoreTradeSetup,
  summarizeBrainStrengths,
  type OnlineBrainState,
} from '../services/onlineQuantAlgo';
import { NewsFeed } from './NewsFeed';
import { FiltersPanel } from './FiltersPanel';

const WATCHLIST_STORAGE_KEY = 'depthflow_watchlist_v1';
const DEFAULT_WATCHLIST = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];

function loadWatchlist(): string[] {
  try {
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return DEFAULT_WATCHLIST;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) && parsed.length > 0
      ? parsed.map((s) => String(s).toUpperCase())
      : DEFAULT_WATCHLIST;
  } catch {
    return DEFAULT_WATCHLIST;
  }
}

export interface TerminalWorkspaceProps {
  initialMarketMode?: MarketMode;
  initialSoundEnabled?: boolean;
  cloudMoneyPlanJson?: string | null;
  userName?: string | null;
  userEmail?: string | null;
  isAuthenticated?: boolean;
  hasBinanceKeys?: boolean;
  isBinanceTestnet?: boolean | null;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
  onOpenSettings?: () => void;
  onOpenAuth?: () => void;
  onNavigateLanding?: () => void;
  onPersistPreferences?: (prefs: {
    defaultMarket?: MarketMode;
    alertSound?: boolean;
    activeMoneyPlanJson?: string;
  }) => void;
  onSyncStrategiesToCloud?: (strategies: StrategyConfig[]) => Promise<void>;
  cloudStrategies?: StrategyConfig[] | null;
  onOpenLiveExecutionFromSignal?: (params: {
    signal: FullTradeSignal;
    suggestedUsd: number;
  }) => void;
  onOpenLiveExecutionFromOrder?: (request: ManualOrderRequest) => void;
  aiConfig?: AiAgentConfigStatus;
  onRefreshAiConfig?: () => Promise<void>;
  onOpenAiSettings?: () => void;
}

export function TerminalWorkspace({
  initialMarketMode = 'spot',
  initialSoundEnabled = false,
  cloudMoneyPlanJson,
  userName,
  userEmail,
  isAuthenticated = false,
  hasBinanceKeys = false,
  isBinanceTestnet = true,
  canInstallApp = false,
  onInstallApp,
  onOpenSettings,
  onOpenAuth,
  onNavigateLanding,
  onPersistPreferences,
  onSyncStrategiesToCloud,
  cloudStrategies,
  onOpenLiveExecutionFromSignal,
  onOpenLiveExecutionFromOrder,
  aiConfig = {
    hasKey: false,
    maskedKey: null,
    model: 'gemini-3.8-flash',
    enabled: false,
    preTradeVeto: false,
    autoOptimizeInterval: 10,
    hourlyCallLimit: 0,
    autoDiagnoseLosses: true,
    callsUsedLastHour: 0,
  },
  onRefreshAiConfig = async () => {},
  onOpenAiSettings = () => {},
}: TerminalWorkspaceProps) {
  const [activeSection, setActiveSection] = useState<NavSection>('radar');
  const [marketMode, setMarketMode] = useState<MarketMode>(initialMarketMode);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTCUSDT');
  const [watchlist, setWatchlist] = useState<string[]>(() => loadWatchlist());
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filters, setFilters] = useState<ScannerFilters>(DEFAULT_FILTERS);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(initialSoundEnabled);
  const [plottedSignal, setPlottedSignal] = useState<FullTradeSignal | null>(null);
  const [ticketSeedSignal, setTicketSeedSignal] = useState<FullTradeSignal | null>(null);
  const [mobileSearchOpen, setMobileSearchOpen] = useState<boolean>(false);
  const [mobileBookOpen, setMobileBookOpen] = useState<boolean>(false);

  useEffect(() => {
    setMarketMode(initialMarketMode);
  }, [initialMarketMode]);

  useEffect(() => {
    setSoundEnabled(initialSoundEnabled);
  }, [initialSoundEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(watchlist));
    } catch {
      // ignore
    }
  }, [watchlist]);

  const handleHighConvictionAlert = useCallback(
    (sig: { direction: 'bullish' | 'bearish' | 'neutral' }) => {
      if (soundEnabled) {
        playSignalChime(sig.direction);
      }
    },
    [soundEnabled]
  );

  const scanner = useBinanceScanner(
    marketMode,
    selectedSymbol,
    filters,
    handleHighConvictionAlert
  );

  const selectedPair = useMemo(
    () => scanner.pairs.find((p) => p.symbol === selectedSymbol),
    [scanner.pairs, selectedSymbol]
  );

  const liveSelectedPrice =
    (scanner.orderBook?.symbol === selectedSymbol && scanner.orderBook.midPrice > 0
      ? scanner.orderBook.midPrice
      : selectedPair?.price) ?? 0;

  const ta = useTechnicalAnalysis(
    selectedSymbol,
    marketMode,
    liveSelectedPrice,
    scanner.orderBook
  );

  const tradeSignals = useFullTradeSignals({
    selectedSymbol,
    marketMode,
    pairs: scanner.pairs,
    orderBook: scanner.orderBook,
    aggressorFlow: scanner.aggressorFlow,
    livePrice: liveSelectedPrice,
  });

  const news = useCryptoNews();

  const handleSyncMoneyPlanJson = useCallback(
    (json: string) => {
      onPersistPreferences?.({ activeMoneyPlanJson: json });
    },
    [onPersistPreferences]
  );

  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiDrawerTab, setAiDrawerTab] = useState<AiDrawerTab>('copilot');
  const [aiDrawerStrategyId, setAiDrawerStrategyId] = useState<string | null>(null);
  const [brainState, setBrainState] = useState<OnlineBrainState>(() => loadLocalBrainState());
  const brainStateRef = useRef<OnlineBrainState>(brainState);
  brainStateRef.current = brainState;

  useEffect(() => {
    if (!isAuthenticated) return;
    void apiGetAiBrainState().then((res) => {
      if (res.ok && res.state && typeof res.state === 'object' && 'buckets' in res.state) {
        const remote = res.state as unknown as OnlineBrainState;
        if ((remote.totalTradesLearned ?? 0) > brainStateRef.current.totalTradesLearned) {
          setBrainState(remote);
          saveLocalBrainState(remote);
        }
      }
    });
  }, [isAuthenticated]);

  const paperRef = useRef<{ attachTradeAutopsy?: (id: string, autopsy: NonNullable<import('../types/market').PaperTrade['aiAutopsy']>) => void }>({});

  const handleTradeClosed = useCallback(
    (closedTrade: import('../types/market').PaperTrade) => {
      const { nextState } = learnFromClosedTrade(closedTrade, brainStateRef.current, {
        regime: closedTrade.entryContext?.regime,
        btcAlignment: closedTrade.entryContext?.btcBias,
      });
      setBrainState(nextState);
      saveLocalBrainState(nextState);
      if (isAuthenticated) {
        void apiSaveAiBrainState({
          state: nextState as unknown as Record<string, unknown>,
          totalTradesLearned: nextState.totalTradesLearned,
          version: nextState.version,
        });
      }

      if (
        closedTrade.realizedPnlUsd < 0 &&
        !closedTrade.aiAutopsy &&
        aiConfig.enabled &&
        aiConfig.autoDiagnoseLosses
      ) {
        const edge = scoreTradeSetup(
          {
            symbol: closedTrade.symbol,
            style: closedTrade.style,
            regime: closedTrade.entryContext?.regime,
            btcAlignment: closedTrade.entryContext?.btcBias,
            timestampMs: closedTrade.filledAt ?? closedTrade.createdAt,
          },
          nextState
        );
        void diagnoseClosedTradeLoss({
          tradeId: closedTrade.id,
          symbol: closedTrade.symbol,
          marketMode: closedTrade.marketMode,
          direction: closedTrade.direction,
          style: closedTrade.style,
          entryPrice: closedTrade.avgEntryPrice,
          exitPrice: closedTrade.exitPrice ?? closedTrade.currentPrice,
          stopLoss: closedTrade.initialStopLoss,
          tp1: closedTrade.tp1,
          netPnlUsd: closedTrade.realizedPnlUsd,
          mfeR: closedTrade.mfeR,
          maeR: closedTrade.maeR,
          exitReason: closedTrade.exitReason ?? undefined,
          deterministicTags: closedTrade.postMortem?.causes,
          entryIndicators: closedTrade.triggerSnapshot?.indicators,
          brainBuckets: edge.bucketBreakdown.map((b) => ({
            label: b.label,
            score: b.score,
            rawCount: b.rawCount,
          })),
          sessionUtc: getUtcSessionBucket(closedTrade.filledAt ?? closedTrade.createdAt),
        }).then((autopsy) => {
          if (autopsy.ok && autopsy.rootCauseTitle && autopsy.actionableLesson) {
            paperRef.current.attachTradeAutopsy?.(closedTrade.id, {
              rootCauseTitle: autopsy.rootCauseTitle,
              plainExplanation: autopsy.plainExplanation || '',
              actionableLesson: autopsy.actionableLesson,
              category: autopsy.category || 'GENERAL',
              confidence: autopsy.confidence ?? 0.65,
            });
            void onRefreshAiConfig();
          }
        });
      }
    },
    [isAuthenticated, aiConfig.enabled, aiConfig.autoDiagnoseLosses, onRefreshAiConfig]
  );

  const openAiDrawer = useCallback((tab: AiDrawerTab = 'copilot', strategyId: string | null = null) => {
    setAiDrawerTab(tab);
    setAiDrawerStrategyId(strategyId);
    setAiDrawerOpen(true);
  }, []);

  const newsHeadlines = useMemo(
    () => news.articles.slice(0, 5).map((a) => a.title),
    [news.articles]
  );

  const paper = usePaperTradingEngine({
    marketMode,
    signals: tradeSignals.allSignals,
    pairs: scanner.pairs,
    selectedSymbol,
    orderBook: scanner.orderBook,
    cloudMoneyPlanJson,
    onSyncMoneyPlanJson: handleSyncMoneyPlanJson,
    aiAgentConfig: aiConfig,
    newsHeadlines,
    onTradeClosed: handleTradeClosed,
  });
  paperRef.current.attachTradeAutopsy = paper.attachTradeAutopsy;

  const adaptivePaper = useAdaptivePaperLab({
    marketMode,
    pairs: scanner.pairs,
    signals: tradeSignals.allSignals,
    normalSpotTrades: paper.spotTrades,
    normalFuturesTrades: paper.futuresTrades,
    spotSettings: paper.spotSettings,
    futuresSettings: paper.futuresSettings,
    getLiveMarketQuote: paper.getLiveMarketQuote,
    onNotify: paper.notifyChartAlert,
  });

  const arena = useStrategyRunner({
    activeMarketMode: marketMode,
    pairs: scanner.pairs,
    watchlist,
    selectedSymbol,
    orderBook: scanner.orderBook,
    aggressorFlow: scanner.aggressorFlow,
    allMoneyPlans: paper.allPlans,
    globalActivePlan: paper.activePlan,
    aiAgentConfig: aiConfig,
    newsHeadlines,
    onTradeClosed: handleTradeClosed,
    getLiveMarketQuote: paper.getLiveMarketQuote,
  });

  // Merge cloud strategies on load if provided
  useEffect(() => {
    if (cloudStrategies && cloudStrategies.length > 0) {
      arena.importStrategies(cloudStrategies);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudStrategies]);

  const overviewStats = useMemo(
    () =>
      computeOverviewStats(
        scanner.pairs,
        scanner.signals,
        scanner.orderBook?.whaleWalls.length ?? 0
      ),
    [scanner.pairs, scanner.signals, scanner.orderBook?.whaleWalls.length]
  );

  const whalesSignalCount = useMemo(
    () =>
      scanner.signals.filter(
        (s) => s.type === 'WHALE_BID_WALL' || s.type === 'WHALE_ASK_WALL'
      ).length + (scanner.orderBook?.whaleWalls.length ?? 0),
    [scanner.signals, scanner.orderBook?.whaleWalls.length]
  );

  const imbalanceSignalCount = useMemo(
    () =>
      scanner.signals.filter(
        (s) => s.type === 'BULLISH_IMBALANCE' || s.type === 'BEARISH_IMBALANCE'
      ).length,
    [scanner.signals]
  );

  const totalOpenPaperCount =
    paper.spotStats.activeCount +
    paper.spotStats.pendingCount +
    paper.spotStats.untriggeredCount +
    paper.futuresStats.activeCount +
    paper.futuresStats.pendingCount +
    paper.futuresStats.untriggeredCount;

  const isSelectedPinned = watchlist.includes(selectedSymbol);

  const toggleWatchlist = useCallback((symbol: string) => {
    const sym = symbol.toUpperCase();
    setWatchlist((prev) =>
      prev.includes(sym) ? prev.filter((item) => item !== sym) : [sym, ...prev]
    );
  }, []);

  const handleMarketModeChange = useCallback(
    (nextMode: MarketMode) => {
      setMarketMode(nextMode);
      onPersistPreferences?.({ defaultMarket: nextMode });
    },
    [onPersistPreferences]
  );

  const handleToggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (next) playSignalChime('bullish');
      onPersistPreferences?.({ alertSound: next });
      return next;
    });
  }, [onPersistPreferences]);

  const handleSelectPlan = useCallback(
    (planId: MoneyPlanId) => {
      paper.selectMoneyPlan(planId);
    },
    [paper]
  );

  const handleViewSignalOnChart = useCallback((sig: FullTradeSignal) => {
    setSelectedSymbol(sig.symbol);
    setMarketMode(sig.marketMode);
    setPlottedSignal(sig);
    setActiveSection('chart');
  }, []);

  const handleLoadSignalInTicket = useCallback((sig: FullTradeSignal) => {
    setSelectedSymbol(sig.symbol);
    setMarketMode(sig.marketMode);
    setTicketSeedSignal(sig);
    setActiveSection('paper');
  }, []);

  const handleExecuteSignalLive = useCallback(
    (sig: FullTradeSignal) => {
      if (!onOpenLiveExecutionFromSignal) return;
      const riskUsd =
        paper.activePlan.riskSizingMode === 'FIXED_USD'
          ? Math.max(5, paper.activePlan.fixedRiskUsd ?? 100)
          : paper.stats.equityUsd * (paper.activePlan.riskPerTradePct / 100);
      const slFrac = Math.max(0.003, sig.riskPct / 100);
      const suggestedUsd = Math.max(20, Math.min(2500, riskUsd / slFrac));
      onOpenLiveExecutionFromSignal({ signal: sig, suggestedUsd });
    },
    [onOpenLiveExecutionFromSignal, paper.stats.equityUsd, paper.activePlan]
  );

  const baseSelected = stripUsdt(selectedSymbol);

  const quickNavPills: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'radar', label: 'Radar', icon: Radar },
    { id: 'chart', label: `${baseSelected} Chart`, icon: CandlestickChart },
    { id: 'signals', label: 'Signals', icon: Gauge },
    { id: 'paper', label: 'Paper Lab', icon: FlaskConical },
    { id: 'money', label: 'Money Plans', icon: Wallet },
    { id: 'arena', label: 'Strategy Arena', icon: Cpu },
    { id: 'news', label: 'News', icon: Newspaper },
  ];

  const isFeedSection =
    activeSection === 'radar' ||
    activeSection === 'momentum' ||
    activeSection === 'whales' ||
    activeSection === 'imbalance' ||
    activeSection === 'watchlist';

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[#F5F7FB] dark:bg-[#0B0C0E] text-slate-900 dark:text-[#F5F6FA]">
      {/* Left Desktop Sidebar */}
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        signalsCount={scanner.signals.length}
        whalesCount={whalesSignalCount}
        imbalanceCount={imbalanceSignalCount}
        watchlistCount={watchlist.length}
        openPaperCount={totalOpenPaperCount}
        activePlanCode={paper.activePlan.code}
        newsCount={news.articles.length}
        arenaRunningCount={arena.runningCount}
        taVerdict={ta.report?.verdict ?? null}
        connectionStatus={scanner.connectionStatus}
        activeEndpointLabel={scanner.activeEndpointLabel}
        marketMode={marketMode}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        onForceReconnect={scanner.forceReconnect}
        userName={userName}
        userEmail={userEmail}
        onOpenSettings={onOpenSettings}
        onOpenAuth={onOpenAuth}
        canInstallApp={canInstallApp}
        onInstallApp={onInstallApp}
        onNavigateLanding={onNavigateLanding}
      />

      {/* Center Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Desktop TopBar */}
        <TopBar
          selectedSymbol={selectedSymbol}
          selectedPrice={liveSelectedPrice}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          marketMode={marketMode}
          onMarketModeChange={handleMarketModeChange}
          connectionStatus={scanner.connectionStatus}
          pairsScanned={scanner.pairs.length}
          soundEnabled={soundEnabled}
          onToggleSound={handleToggleSound}
          userName={userName}
          userEmail={userEmail}
          isTestnet={isBinanceTestnet}
          hasBinanceKeys={hasBinanceKeys}
          onOpenSettings={onOpenSettings}
          onOpenAuth={onOpenAuth}
          canInstallApp={canInstallApp}
          onInstallApp={onInstallApp}
          onOpenOrderBook={() => setMobileBookOpen(true)}
          onOpenAiAgent={() => openAiDrawer('copilot')}
          aiAgentActive={aiConfig.hasKey && aiConfig.enabled}
        />

        {/* Mobile / Tablet Sticky Header */}
        <header className="flex lg:hidden shrink-0 flex-col border-b border-slate-200 dark:border-white/[0.06] bg-white/95 dark:bg-[#0B0C0E]/95 px-2.5 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur-md">
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={onNavigateLanding}
              className="flex items-center gap-1.5 shrink-0 pr-1"
            >
              <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#4B7BFF] to-[#3358D4]">
                <Radar className="h-4 w-4 text-white" />
                <span
                  aria-hidden="true"
                  className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#0B0C0E] ${
                    scanner.connectionStatus === 'live' ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
              </span>
              <span className="hidden sm:inline text-xs sm:text-sm font-extrabold tracking-wider text-slate-900 dark:text-white truncate">
                DEPTHFLOW
              </span>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {/* Compact Spot / Futures Switch */}
              <button
                type="button"
                onClick={() => openAiDrawer('copilot')}
                aria-label="Open Gemini AI Quant Agent"
                className="relative flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#14161E] text-[#4B7BFF]"
              >
                <Bot className="h-4 w-4" />
                {aiConfig.hasKey && aiConfig.enabled && (
                  <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-500" />
                )}
              </button>
              <div
                role="tablist"
                aria-label="Mobile Market Mode"
                className="grid grid-cols-2 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-[#14161E] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={marketMode === 'spot'}
                  onClick={() => handleMarketModeChange('spot')}
                  className={`min-h-[34px] rounded-lg px-2 text-[11px] font-bold transition-colors ${
                    marketMode === 'spot'
                      ? 'bg-[#4B7BFF] text-white'
                      : 'text-slate-600 dark:text-[#848899]'
                  }`}
                >
                  Spot
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={marketMode === 'futures'}
                  onClick={() => handleMarketModeChange('futures')}
                  className={`min-h-[34px] rounded-lg px-2 text-[11px] font-bold transition-colors ${
                    marketMode === 'futures'
                      ? 'bg-[#4B7BFF] text-white'
                      : 'text-slate-600 dark:text-[#848899]'
                  }`}
                >
                  Futures
                </button>
              </div>

              <ThemeToggleButton compact />

              <button
                type="button"
                onClick={() => setMobileSearchOpen((v) => !v)}
                aria-label="Search pairs"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#15171E] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
              >
                <Search className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => setMobileBookOpen(true)}
                aria-label="Open Order Book Inspector"
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#15171E] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white min-[1360px]:hidden"
              >
                <BookOpen className="h-4 w-4" />
              </button>

              {(onOpenSettings || onOpenAuth) && (
                <button
                  type="button"
                  onClick={userEmail ? onOpenSettings : onOpenAuth}
                  aria-label="Account Settings"
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#15171E] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
                >
                  <Settings className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {mobileSearchOpen && (
            <div className="mt-2.5 relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-[#6F7486]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search USDT pairs (BTC, SOL, PEPE)..."
                className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#15171E] pl-9 pr-9 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#6F7486] focus:border-[#4B7BFF] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear mobile search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 dark:text-[#848899]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </header>

        {/* Scrollable Workspace Content */}
        <main className="flex-1 overflow-y-auto px-3.5 py-4 pb-24 sm:px-6 sm:py-5 lg:pb-8">
          <div className="mx-auto max-w-[1280px] space-y-5">
            {/* Quick Workspace Ribbon + Live TA Confluence Pill */}
            <div className="hidden lg:flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-white/95 dark:bg-[#11131A]/90 p-2 shadow-xs">
              <div className="flex flex-wrap items-center gap-1">
                {quickNavPills.map((pill) => {
                  const Icon = pill.icon;
                  const active = activeSection === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setActiveSection(pill.id)}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
                        active
                          ? 'bg-[#4B7BFF] text-white shadow-sm'
                          : 'text-slate-600 dark:text-[#8B90A2] hover:bg-slate-100 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {pill.id === 'chart' ? (
                        <CoinIcon symbol={selectedSymbol} size={16} />
                      ) : (
                        <Icon className="h-3.5 w-3.5" />
                      )}
                      <span>{pill.label}</span>
                    </button>
                  );
                })}
              </div>

              {ta.report && (
                <button
                  type="button"
                  onClick={() => setActiveSection('signals')}
                  className="inline-flex min-h-[34px] items-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#161923] px-3 py-1 text-xs font-mono tabular-nums hover:border-[#4B7BFF]/40"
                >
                  <CoinIcon symbol={selectedSymbol} size={16} />
                  <span className="font-sans text-slate-600 dark:text-[#848899]">
                    {baseSelected} Confluence
                  </span>
                  <span
                    className={`font-bold ${
                      ta.report.verdict.includes('BUY')
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : ta.report.verdict.includes('SELL')
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-blue-700 dark:text-[#9EB8FF]'
                    }`}
                  >
                    {ta.report.verdict} {ta.report.confidencePct}%
                  </span>
                </button>
              )}
            </div>

            {activeSection === 'radar' && (
              <SummaryCards
                stats={overviewStats}
                selectedSymbol={selectedSymbol}
                isSelectedPinned={isSelectedPinned}
                onTogglePinSelected={() => toggleWatchlist(selectedSymbol)}
                onNavigateSection={setActiveSection}
                recentSignals={scanner.signals}
                onSelectSymbol={setSelectedSymbol}
              />
            )}

            {isFeedSection && (
              <OpportunityFeed
                activeSection={activeSection}
                pairs={scanner.pairs}
                signals={scanner.signals}
                selectedSymbol={selectedSymbol}
                watchlist={watchlist}
                searchQuery={searchQuery}
                filters={filters}
                onUpdateFilters={setFilters}
                onSelectSymbol={(sym) => {
                  setSelectedSymbol(sym);
                }}
                onToggleWatchlist={toggleWatchlist}
                onClearSignals={scanner.clearSignals}
                onOpenFilters={() => setActiveSection('filters')}
              />
            )}

            {activeSection === 'chart' && (
              <ChartWorkspace
                symbol={selectedSymbol}
                marketMode={marketMode}
                pair={selectedPair}
                orderBook={scanner.orderBook}
                activeTradeSignal={plottedSignal}
                onClearTradeSignal={() => setPlottedSignal(null)}
                onJumpToSignals={() => setActiveSection('signals')}
              />
            )}

            {activeSection === 'signals' && (
              <SignalsWorkspace
                symbol={selectedSymbol}
                marketMode={marketMode}
                report={ta.report}
                taLoading={ta.loading}
                taError={ta.error}
                onRefreshTa={ta.refresh}
                onOpenChart={() => setActiveSection('chart')}
                coinSignals={tradeSignals.coinSignals}
                allSignals={tradeSignals.allSignals}
                regime={tradeSignals.regime}
                btcBias={tradeSignals.btcBias}
                derivatives={tradeSignals.derivatives}
                strictAPlusOnly={tradeSignals.strictAPlusOnly}
                onToggleStrictAPlus={tradeSignals.setStrictAPlusOnly}
                pairs={scanner.pairs}
                liveSelectedPrice={liveSelectedPrice}
                signalsLoading={tradeSignals.loading}
                signalsUpdatedAt={tradeSignals.lastUpdatedAt}
                tradeBySignalId={paper.tradeBySignalId}
                tradeBySymbolStyle={paper.tradeBySymbolStyle}
                activePlan={paper.activePlan}
                accountEquityUsd={paper.stats.equityUsd}
                onRefreshSignals={tradeSignals.refresh}
                onViewSignalOnChart={handleViewSignalOnChart}
                onLoadSignalIntoTicket={handleLoadSignalInTicket}
                onOpenPaperLab={() => setActiveSection('paper')}
                onExecuteOnBinance={handleExecuteSignalLive}
                brainState={brainState}
              />
            )}

            {activeSection === 'paper' && (
              <PaperTradingPage
                globalMarketMode={marketMode}
                onSwitchGlobalMarketMode={handleMarketModeChange}
                selectedSymbol={selectedSymbol}
                pairs={scanner.pairs}
                orderBook={scanner.orderBook}
                spotTrades={paper.spotTrades}
                futuresTrades={paper.futuresTrades}
                spotSettings={paper.spotSettings}
                futuresSettings={paper.futuresSettings}
                spotStats={paper.spotStats}
                futuresStats={paper.futuresStats}
                spotHoldings={paper.spotHoldings}
                activePlan={paper.activePlan}
                seedSignal={ticketSeedSignal}
                onClearSeedSignal={() => setTicketSeedSignal(null)}
                getLiveMarketQuote={paper.getLiveMarketQuote}
                onSelectSymbol={setSelectedSymbol}
                onViewChartSymbol={(sym, mode) => {
                  setSelectedSymbol(sym);
                  handleMarketModeChange(mode);
                  setActiveSection('chart');
                }}
                onUpdateSettings={paper.updateSettings}
                onToggleAutoTrade={paper.toggleAutoTrade}
                onResetCircuitBreaker={paper.resetCircuitBreaker}
                onSubmitManualOrder={paper.submitManualOrder}
                onManualCloseTrade={paper.manualCloseTrade}
                onCancelPendingOrder={paper.cancelPendingOrder}
                onModifyTradeLevels={paper.modifyTradeLevels}
                onReversePosition={paper.reversePosition}
                onNotifyChartAlert={paper.notifyChartAlert}
                onResetPortfolio={paper.resetPortfolio}
                onExportCsv={paper.exportCsv}
                onOpenMoneyPlans={() => setActiveSection('money')}
                onExecuteLiveRequest={onOpenLiveExecutionFromOrder}
                adaptive={adaptivePaper}
                onOpenAiOptimizer={() => openAiDrawer('optimizer')}
              />
            )}

            {activeSection === 'money' && (
              <MoneyPlansPage
                activePlan={paper.activePlan}
                activePlanId={paper.activePlanId}
                customPlan={paper.customPlan}
                customPlans={paper.customPlans}
                allPlans={paper.allPlans}
                settings={paper.settings}
                stats={paper.stats}
                drawdownHealth={paper.drawdownHealth}
                selectedSymbol={selectedSymbol}
                liveSelectedPrice={liveSelectedPrice}
                marketMode={marketMode}
                pairs={scanner.pairs}
                signals={tradeSignals.allSignals}
                onSelectPlan={handleSelectPlan}
                onUpdateCustomPlan={paper.updateCustomPlan}
                onSaveUserPlan={paper.saveUserMoneyPlan}
                onDuplicatePlan={paper.duplicateMoneyPlan}
                onDeleteUserPlan={paper.deleteUserMoneyPlan}
                onUpdateSettings={(patch) => paper.updateSettings(patch, marketMode)}
                onResetCircuitBreaker={() => paper.resetCircuitBreaker(marketMode)}
                onOpenPaperLab={() => setActiveSection('paper')}
              />
            )}

            {activeSection === 'arena' && (
              <StrategyArenaPage
                marketMode={marketMode}
                strategies={arena.strategies}
                windows={arena.windows}
                allMoneyPlans={paper.allPlans}
                globalActivePlan={paper.activePlan}
                onAttachMoneyPlan={arena.attachMoneyPlanToStrategy}
                onSaveStrategy={arena.saveStrategy}
                onDeleteStrategy={arena.deleteStrategy}
                onSpawnWindow={arena.spawnWindow}
                onRemoveWindow={arena.removeWindow}
                onUnloadStrategy={arena.unloadStrategy}
                onToggleWindowStatus={arena.toggleWindowStatus}
                onResetWindowLedger={arena.resetWindowLedger}
                onCloseWindowTrade={arena.closeWindowTrade}
                onScanWindowNow={arena.scanWindowNow}
                onRunWindowBacktest={arena.runWindowBacktest}
                onViewSignalOnChart={handleViewSignalOnChart}
                onExecuteSignalLive={handleExecuteSignalLive}
                onAiOptimizeStrategy={(id) => openAiDrawer('optimizer', id)}
                isAuthenticated={isAuthenticated}
                onSyncStrategiesCloud={
                  onSyncStrategiesToCloud
                    ? () => onSyncStrategiesToCloud(arena.strategies)
                    : undefined
                }
              />
            )}

            {activeSection === 'news' && (
              <NewsFeed
                selectedSymbol={selectedSymbol}
                articles={news.articles}
                loading={news.loading}
                error={news.error}
                lastUpdatedAt={news.lastUpdatedAt}
                onRefresh={news.refresh}
              />
            )}

            {activeSection === 'filters' && (
              <FiltersPanel
                filters={filters}
                onChange={setFilters}
                soundEnabled={soundEnabled}
                onToggleSound={handleToggleSound}
                onClearSignals={scanner.clearSignals}
              />
            )}
          </div>
        </main>
      </div>

      {/* Right Desktop Order Book Inspector */}
      <aside
        aria-label="Live Order Book and Whale Wall Inspector"
        className="hidden min-[1360px]:flex w-[332px] 2xl:w-[356px] shrink-0 flex-col border-l border-slate-200 dark:border-white/[0.06]"
      >
        <OrderBookInspector
          symbol={selectedSymbol}
          marketMode={marketMode}
          pair={selectedPair}
          orderBook={scanner.orderBook}
          aggressorFlow={scanner.aggressorFlow}
          isPinned={isSelectedPinned}
          whaleMultiplier={filters.whaleMultiplier}
          onTogglePin={() => toggleWatchlist(selectedSymbol)}
        />
      </aside>

      {/* Mobile / Tablet Order Book Drawer */}
      {mobileBookOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Order Book Inspector Drawer"
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/60 dark:bg-black/70 backdrop-blur-sm min-[1360px]:hidden animate-fade-in"
          onClick={() => setMobileBookOpen(false)}
        >
          <div
            className="h-full w-full max-w-[380px] border-l border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#121318]"
            onClick={(e) => e.stopPropagation()}
          >
            <OrderBookInspector
              symbol={selectedSymbol}
              marketMode={marketMode}
              pair={selectedPair}
              orderBook={scanner.orderBook}
              aggressorFlow={scanner.aggressorFlow}
              isPinned={isSelectedPinned}
              whaleMultiplier={filters.whaleMultiplier}
              onTogglePin={() => toggleWatchlist(selectedSymbol)}
              onCloseMobile={() => setMobileBookOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Floating Paper Order Feedback Toasts */}
      {paper.feedbackToasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-20 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-[380px] flex-col gap-2 lg:bottom-5"
        >
          {paper.feedbackToasts.map((fb) => (
            <div
              key={fb.id}
              className={`flex items-start justify-between gap-3 rounded-2xl border p-3.5 shadow-xl backdrop-blur-xl animate-signal-enter ${
                fb.kind === 'success'
                  ? 'border-emerald-500/40 bg-white dark:bg-[#0E1A16]/95 text-emerald-900 dark:text-emerald-100'
                  : fb.kind === 'warning'
                    ? 'border-amber-500/40 bg-white dark:bg-[#1E190E]/95 text-amber-900 dark:text-amber-100'
                    : 'border-rose-500/40 bg-white dark:bg-[#1F1015]/95 text-rose-900 dark:text-rose-100'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {fb.kind === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertTriangle
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      fb.kind === 'warning'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{fb.title}</div>
                  <div className="mt-0.5 text-[11.5px] leading-snug opacity-90">{fb.message}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => paper.dismissFeedbackToast(fb.id)}
                aria-label="Dismiss notification"
                className="rounded-lg p-1 text-slate-500 dark:text-white/60 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <MobileNav
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        onOpenOrderBook={() => setMobileBookOpen(true)}
        signalsCount={scanner.signals.length}
        openPaperCount={totalOpenPaperCount}
        watchlistCount={watchlist.length}
        newsCount={news.articles.length}
        arenaRunningCount={arena.runningCount}
        onOpenSettings={userEmail ? onOpenSettings : onOpenAuth}
        canInstallApp={canInstallApp}
        onInstallApp={onInstallApp}
      />
      <AiQuantAgentDrawer
        isOpen={aiDrawerOpen}
        initialTab={aiDrawerTab}
        initialStrategyId={aiDrawerStrategyId}
        aiConfig={aiConfig}
        marketMode={marketMode}
        selectedSymbol={selectedSymbol}
        strategies={arena.strategies}
        strategyWindows={arena.windows}
        workspaceSnapshot={{
          marketMode,
          selectedSymbol,
          taSummary: ta.report
            ? {
                verdict: ta.report.verdict,
                compositeScore: ta.report.compositeScore,
                rsi14: ta.report.numericSummary?.rsi14 ?? null,
              }
            : null,
          arenaSummary: arena.windows.slice(0, 6).map((w) => ({
            name: w.strategy.name,
            marketMode: w.strategy.marketMode,
            timeframe: w.strategy.timeframe,
            winRatePct: w.stats.winRatePct,
            closedCount: w.stats.closedCount,
          })),
          paperLabScorecard: {
            normalWinRate: paper.stats.winRatePct,
            normalNetPnl: paper.stats.realizedPnlUsd,
            improvedVersion: adaptivePaper.profile.version,
          },
          recentLosses: (marketMode === 'spot' ? paper.spotTrades : paper.futuresTrades)
            .filter((t) => t.status === 'CLOSED_LOSS')
            .slice(0, 5)
            .map((t) => ({
              symbol: t.symbol,
              direction: t.direction,
              pnlUsd: t.realizedPnlUsd,
              exitReason: t.exitReason,
            })),
          brainSummary: (() => {
            const { strongest, weakest } = summarizeBrainStrengths(brainState);
            return {
              totalTradesLearned: brainState.totalTradesLearned,
              strongestBuckets: strongest.map((b) => ({
                label: b.label,
                score: b.score,
                count: b.rawCount,
              })),
              weakestBuckets: weakest.map((b) => ({
                label: b.label,
                score: b.score,
                count: b.rawCount,
              })),
            };
          })(),
        }}
        brainState={brainState}
        onResetBrain={() => {
          const fresh = resetLocalBrainState();
          setBrainState(fresh);
          if (isAuthenticated) {
            void apiSaveAiBrainState({
              state: fresh as unknown as Record<string, unknown>,
              totalTradesLearned: 0,
              version: 1,
            });
          }
        }}
        onClose={() => setAiDrawerOpen(false)}
        onOpenAiSettings={onOpenAiSettings}
        onRefreshAiConfig={onRefreshAiConfig}
        onImportStrategy={(strat) => {
          const saved = arena.saveStrategy(strat);
          arena.spawnWindow(saved);
        }}
        onUpdateStrategy={(strat) => {
          arena.saveStrategy(strat);
        }}
      />
    </div>
  );
}
