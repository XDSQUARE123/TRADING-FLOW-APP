import { useCallback, useEffect, useState } from 'react';
import { Radar } from 'lucide-react';
import type {
  FullTradeSignal,
  LiveBinanceOrderType,
  LiveExecutionLogEntry,
  ManualOrderRequest,
} from './types/market';
import type { StrategyConfig } from './types/strategy';
import {
  apiGetAiConfig,
  apiFetchCloudStrategies,
  apiGetSession,
  apiLogout,
  apiSyncCloudStrategies,
  apiUpdateSettings,
  type AiAgentConfigStatus,
  type SessionSnapshot,
  type UserPreferences,
} from './services/apiClient';
import { usePwaInstall } from './hooks/usePwaInstall';
import { LandingPage } from './components/LandingPage';
import { AuthView } from './components/AuthView';
import { TerminalWorkspace } from './components/TerminalWorkspace';
import { UserSettingsModal } from './components/UserSettingsModal';
import { PwaInstallModal } from './components/PwaInstallModal';
import {
  LiveBinanceExecutionModal,
  type PreTradeSeed,
} from './components/LiveBinanceExecutionModal';

type RoutePath = '/' | '/login' | '/register' | '/app';

function normalizePathname(pathname: string): RoutePath {
  if (pathname === '/login') return '/login';
  if (pathname === '/register') return '/register';
  if (pathname === '/app' || pathname.startsWith('/app/')) return '/app';
  return '/';
}

const EXEC_LOGS_STORAGE_KEY = 'depthflow_live_exec_logs_v1';

function loadExecLogs(): LiveExecutionLogEntry[] {
  try {
    const raw = localStorage.getItem(EXEC_LOGS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as LiveExecutionLogEntry[]) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [route, setRoute] = useState<RoutePath>(() =>
    normalizePathname(window.location.pathname)
  );
  const [sessionLoading, setSessionLoading] = useState<boolean>(true);
  const [session, setSession] = useState<SessionSnapshot>({
    authenticated: false,
    user: null,
    settings: { defaultMarket: 'spot', alertSound: false, activeMoneyPlanJson: '{}' },
    binanceKey: { connected: false, maskedApiKey: null, isTestnet: true, updatedAt: null },
    usingLocalFallback: false,
  });
  const [cloudStrategies, setCloudStrategies] = useState<StrategyConfig[] | null>(null);
  const [latestStrategies, setLatestStrategies] = useState<StrategyConfig[]>([]);

  const [settingsModalOpen, setSettingsModalOpen] = useState<boolean>(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'profile' | 'binance' | 'ai' | 'preferences' | 'install'
  >('profile');
  const [aiConfig, setAiConfig] = useState<AiAgentConfigStatus>({
    hasKey: false,
    maskedKey: null,
    model: 'gemini-3.8-flash',
    enabled: false,
    preTradeVeto: false,
    autoOptimizeInterval: 10,
    hourlyCallLimit: 0,
    autoDiagnoseLosses: true,
    callsUsedLastHour: 0,
  });

  const refreshAiConfig = useCallback(async () => {
    const res = await apiGetAiConfig();
    setAiConfig(res.config);
  }, []);

  const [execModalOpen, setExecModalOpen] = useState<boolean>(false);
  const [execSeed, setExecSeed] = useState<PreTradeSeed | null>(null);
  const [executionLogs, setExecutionLogs] = useState<LiveExecutionLogEntry[]>(() =>
    loadExecLogs()
  );

  const pwa = usePwaInstall();

  const navigate = useCallback((next: RoutePath) => {
    if (window.location.pathname !== next) {
      window.history.pushState({}, '', next);
    }
    setRoute(next);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizePathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const refreshSession = useCallback(async () => {
    const snap = await apiGetSession();
    setSession(snap);
    if (snap.authenticated) {
      const strats = await apiFetchCloudStrategies();
      if (strats.length > 0) {
        setCloudStrategies(strats);
      }
      void refreshAiConfig();
    }
  }, [refreshAiConfig]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await refreshSession();
      } finally {
        if (active) setSessionLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshSession]);

  // Protect /app route when unauthenticated, and auto-route /login or /register to /app when authenticated
  useEffect(() => {
    if (sessionLoading) return;
    if (route === '/app' && !session.authenticated) {
      navigate('/login');
    } else if ((route === '/login' || route === '/register') && session.authenticated) {
      navigate('/app');
    }
  }, [route, sessionLoading, session.authenticated, navigate]);

  const handleUpdatePreferences = useCallback(async (patch: Partial<UserPreferences>) => {
    setSession((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
    await apiUpdateSettings(patch);
  }, []);

  const handleSyncStrategiesCloud = useCallback(async (strategiesToSync?: StrategyConfig[]) => {
    const list = strategiesToSync ?? latestStrategies;
    if (strategiesToSync) setLatestStrategies(strategiesToSync);
    await apiSyncCloudStrategies(list);
  }, [latestStrategies]);

  const handleSignOut = useCallback(async () => {
    await apiLogout();
    setSettingsModalOpen(false);
    setSession({
      authenticated: false,
      user: null,
      settings: { defaultMarket: 'spot', alertSound: false, activeMoneyPlanJson: '{}' },
      binanceKey: { connected: false, maskedApiKey: null, isTestnet: true, updatedAt: null },
      usingLocalFallback: session.usingLocalFallback,
    });
    navigate('/');
  }, [navigate, session.usingLocalFallback]);

  const mapOrderTypeToLive = (rawType: string): LiveBinanceOrderType => {
    if (rawType === 'MARKET') return 'MARKET';
    if (rawType === 'POST_ONLY') return 'POST_ONLY';
    if (rawType === 'CONDITIONAL_LIMIT' || rawType === 'STOP_LIMIT') return 'STOP_LIMIT';
    return 'LIMIT';
  };

  const handleOpenLiveExecFromSignal = useCallback(
    ({ signal, suggestedUsd }: { signal: FullTradeSignal; suggestedUsd: number }) => {
      setExecSeed({
        marketMode: signal.marketMode,
        symbol: signal.symbol,
        direction: signal.marketMode === 'spot' ? 'LONG' : signal.direction,
        orderType: mapOrderTypeToLive(signal.suggestedOrderType),
        usdtSize: suggestedUsd,
        entryPrice: signal.entryPrice,
        stopPrice: signal.entryPrice,
        leverage: signal.marketMode === 'spot' ? 1 : signal.recommendedLeverage,
        marginMode: signal.marketMode === 'spot' ? 'ISOLATED' : signal.recommendedMarginMode,
        stopLossPrice: signal.stopLoss,
        takeProfitPrice: signal.tp2 || signal.tp1,
      });
      setExecModalOpen(true);
    },
    []
  );

  const handleOpenLiveExecFromTicket = useCallback((req: ManualOrderRequest) => {
    const notionalUsd =
      req.marketMode === 'spot' ? req.marginUsd : req.marginUsd * Math.max(1, req.leverage);
    setExecSeed({
      marketMode: req.marketMode,
      symbol: req.symbol,
      direction: req.marketMode === 'spot' ? 'LONG' : req.direction,
      orderType: mapOrderTypeToLive(req.orderType),
      usdtSize: Math.max(15, notionalUsd),
      entryPrice: req.limitPrice ?? req.triggerPrice ?? 0,
      stopPrice: req.triggerPrice,
      leverage: req.marketMode === 'spot' ? 1 : req.leverage,
      marginMode: req.marketMode === 'spot' ? 'ISOLATED' : req.marginMode,
      stopLossPrice: req.stopLoss,
      takeProfitPrice: req.tp1,
    });
    setExecModalOpen(true);
  }, []);

  const handleRecordExecution = useCallback((entry: LiveExecutionLogEntry) => {
    setExecutionLogs((prev) => {
      const next = [entry, ...prev].slice(0, 40);
      try {
        localStorage.setItem(EXEC_LOGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  if (sessionLoading) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 bg-[#F5F7FB] dark:bg-[#0B0C0E] text-slate-900 dark:text-[#F5F6FA]">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#4B7BFF] to-[#3358D4] shadow-[0_8px_24px_rgba(75,123,255,0.4)] animate-pulse">
          <Radar className="h-6 w-6 text-white" />
        </span>
        <span className="font-mono text-xs text-slate-500 dark:text-[#848899]">
          Initializing DepthFlow Vault...
        </span>
      </div>
    );
  }

  return (
    <>
      {route === '/' && (
        <LandingPage
          user={session.user}
          canInstallApp={pwa.canShowInstallAction}
          onOpenTerminal={() => navigate(session.authenticated ? '/app' : '/login')}
          onNavigateAuth={(mode) => navigate(mode === 'register' ? '/register' : '/login')}
          onInstallApp={() => void pwa.triggerInstall()}
        />
      )}

      {(route === '/login' || route === '/register') && (
        <AuthView
          initialMode={route === '/register' ? 'register' : 'login'}
          onNavigateMode={(mode) => navigate(mode === 'register' ? '/register' : '/login')}
          onBackToLanding={() => navigate('/')}
          onSuccess={async () => {
            await refreshSession();
            navigate('/app');
          }}
        />
      )}

      {route === '/app' && session.authenticated && (
        <TerminalWorkspace
          initialMarketMode={session.settings.defaultMarket}
          initialSoundEnabled={session.settings.alertSound}
          userName={session.user?.name}
          userEmail={session.user?.email}
          isAuthenticated={session.authenticated}
          hasBinanceKeys={session.binanceKey.connected}
          isBinanceTestnet={session.binanceKey.isTestnet}
          canInstallApp={pwa.canShowInstallAction}
          onInstallApp={() => void pwa.triggerInstall()}
          onOpenSettings={() => {
            setSettingsInitialTab('profile');
            setSettingsModalOpen(true);
          }}
          aiConfig={aiConfig}
          onRefreshAiConfig={refreshAiConfig}
          onOpenAiSettings={() => {
            setSettingsInitialTab('ai');
            setSettingsModalOpen(true);
          }}
          onOpenAuth={() => navigate('/login')}
          onNavigateLanding={() => navigate('/')}
          onPersistPreferences={(prefs) => void handleUpdatePreferences(prefs)}
          cloudMoneyPlanJson={session.settings.activeMoneyPlanJson}
          onSyncStrategiesToCloud={(strats) => handleSyncStrategiesCloud(strats)}
          cloudStrategies={cloudStrategies}
          onOpenLiveExecutionFromSignal={handleOpenLiveExecFromSignal}
          onOpenLiveExecutionFromOrder={handleOpenLiveExecFromTicket}
        />
      )}

      {session.authenticated && session.user && (
        <UserSettingsModal
          isOpen={settingsModalOpen}
          initialTab={settingsInitialTab}
          user={session.user}
          preferences={session.settings}
          binanceKey={session.binanceKey}
          aiConfig={aiConfig}
          usingLocalFallback={session.usingLocalFallback}
          isStandalonePwa={pwa.isStandalone}
          onClose={() => setSettingsModalOpen(false)}
          onRefreshSession={refreshSession}
          onRefreshAiConfig={refreshAiConfig}
          onUpdatePreferences={handleUpdatePreferences}
          onSyncStrategiesCloud={() => handleSyncStrategiesCloud()}
          onOpenInstallGuide={() => pwa.setGuideModalOpen(true)}
          onSignOut={handleSignOut}
        />
      )}

      <LiveBinanceExecutionModal
        isOpen={execModalOpen}
        seed={execSeed}
        isAuthenticated={session.authenticated}
        binanceKey={session.binanceKey}
        executionLogs={executionLogs}
        onRecordExecution={handleRecordExecution}
        onOpenConnectApiSettings={() => {
          setSettingsInitialTab('binance');
          setSettingsModalOpen(true);
        }}
        onOpenAuth={() => navigate('/login')}
        onClose={() => setExecModalOpen(false)}
      />

      <PwaInstallModal
        isOpen={pwa.guideModalOpen}
        isIos={pwa.isIos}
        isStandalone={pwa.isStandalone}
        hasNativePrompt={pwa.hasNativePrompt}
        onTriggerNativePrompt={pwa.triggerInstall}
        onClose={() => pwa.setGuideModalOpen(false)}
      />
    </>
  );
}
