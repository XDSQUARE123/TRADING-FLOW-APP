import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CandleBar,
  ManualOrderRequest,
  MarketMode,
  MoneyManagementPlan,
  PaperPortfolioSettings,
  PaperPortfolioStats,
  PaperTrade,
  SpotHolding,
} from '../types/market';
import type { ProChartInterval } from '../services/binanceKlines';
import {
  computePortfolioStats,
  computeSpotHoldings,
  type PaperTradeLevelPatch,
} from '../utils/paperTradingEngine';
import {
  buildReplaySandboxSettings,
  cancelReplaySandboxOrder,
  closeReplaySandboxTrade,
  computeReplaySessionSummary,
  modifyReplaySandboxTrade,
  REPLAY_SPEED_MS,
  reverseReplaySandboxTrade,
  stepReplaySandboxBar,
  submitReplaySandboxOrder,
} from '../utils/barReplayEngine';
import type {
  ReplayMode,
  ReplaySessionSummary,
  ReplaySpeed,
} from '../components/prochart/proChartTypes';

interface UseBarReplayParams {
  fullCandles: CandleBar[];
  symbol: string;
  marketMode: MarketMode;
  interval: ProChartInterval;
  baseSettings: PaperPortfolioSettings;
  activePlan: MoneyManagementPlan;
  liveEquityUsd: number;
  isFocusedPane: boolean;
  onNotify: (title: string, message: string, kind?: 'success' | 'warning' | 'rejected') => void;
}

export interface UseBarReplayResult {
  mode: ReplayMode;
  isPlaying: boolean;
  speed: ReplaySpeed;
  replayIndex: number;
  startIndex: number;
  totalBars: number;
  remainingBars: number;
  currentBar: CandleBar | null;
  visibleCandles: CandleBar[];
  sandboxStartingBalance: number;
  sandboxSettings: PaperPortfolioSettings;
  sandboxTrades: PaperTrade[];
  sandboxStats: PaperPortfolioStats;
  sandboxSpotHoldings: SpotHolding[];
  summaryModalData: ReplaySessionSummary | null;
  enterSelectMode: () => void;
  cancelSelectMode: () => void;
  commitCutIndex: (index: number) => void;
  togglePlay: () => void;
  stepForward: () => void;
  setSpeed: (speed: ReplaySpeed) => void;
  setSandboxStartingBalance: (balance: number) => void;
  resetSandbox: () => void;
  exitReplay: (showSummary?: boolean) => void;
  closeSummaryModal: () => void;
  restartFromSummary: () => void;
  submitSandboxOrder: (request: ManualOrderRequest) => void;
  modifySandboxLevels: (tradeId: string, patch: PaperTradeLevelPatch) => void;
  closeSandboxTrade: (tradeId: string) => void;
  reverseSandboxTrade: (tradeId: string) => void;
  cancelSandboxOrder: (tradeId: string) => void;
}

export function useBarReplay({
  fullCandles,
  symbol,
  marketMode,
  interval,
  baseSettings,
  activePlan,
  liveEquityUsd,
  isFocusedPane,
  onNotify,
}: UseBarReplayParams): UseBarReplayResult {
  const [mode, setMode] = useState<ReplayMode>('idle');
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);
  const [startIndex, setStartIndex] = useState<number>(0);
  const [replayIndex, setReplayIndex] = useState<number>(0);

  // Isolated Replay Sandbox Wallet (default $100 or configurable to current wallet balance)
  const [sandboxStartingBalance, setSandboxStartingBalanceState] = useState<number>(100);
  const [sandboxTrades, setSandboxTrades] = useState<PaperTrade[]>([]);
  const [summaryModalData, setSummaryModalData] = useState<ReplaySessionSummary | null>(null);

  const fullCandlesRef = useRef<CandleBar[]>(fullCandles);
  fullCandlesRef.current = fullCandles;

  const sandboxSettings = useMemo(
    () => buildReplaySandboxSettings(baseSettings, marketMode, sandboxStartingBalance),
    [baseSettings, marketMode, sandboxStartingBalance]
  );

  // Reset Replay cleanly whenever symbol, marketMode, or timeframe switches
  useEffect(() => {
    setMode('idle');
    setIsPlaying(false);
    setSandboxTrades([]);
    setStartIndex(0);
    setReplayIndex(0);
  }, [symbol, marketMode, interval]);

  // Strict zero-lookahead slice when Replay is active
  const visibleCandles = useMemo(() => {
    if (mode !== 'active' || fullCandles.length === 0) return fullCandles;
    const safeIdx = Math.max(0, Math.min(fullCandles.length - 1, replayIndex));
    return fullCandles.slice(0, safeIdx + 1);
  }, [fullCandles, mode, replayIndex]);

  const currentBar = useMemo(() => {
    if (visibleCandles.length === 0) return null;
    return visibleCandles[visibleCandles.length - 1];
  }, [visibleCandles]);

  const remainingBars =
    mode === 'active' ? Math.max(0, fullCandles.length - 1 - replayIndex) : 0;

  const currentPrice = currentBar?.close ?? 0;

  const sandboxStats = useMemo(
    () =>
      computePortfolioStats(
        sandboxTrades,
        sandboxSettings,
        currentPrice > 0 ? { [symbol]: currentPrice } : {}
      ),
    [sandboxTrades, sandboxSettings, symbol, currentPrice]
  );

  const sandboxSpotHoldings = useMemo(
    () =>
      marketMode === 'spot'
        ? computeSpotHoldings(
            sandboxTrades,
            currentPrice > 0 ? { [symbol]: currentPrice } : {}
          )
        : [],
    [marketMode, sandboxTrades, symbol, currentPrice]
  );

  const enterSelectMode = useCallback(() => {
    if (fullCandlesRef.current.length < 15) {
      onNotify('Replay Unavailable', 'Wait for historical candles to finish loading.', 'warning');
      return;
    }
    setIsPlaying(false);
    setSummaryModalData(null);
    setMode('selecting');
  }, [onNotify]);

  const cancelSelectMode = useCallback(() => {
    setMode((prev) => (prev === 'selecting' ? (replayIndex > 0 && sandboxTrades.length > 0 ? 'active' : 'idle') : prev));
  }, [replayIndex, sandboxTrades.length]);

  const commitCutIndex = useCallback(
    (rawIndex: number) => {
      const list = fullCandlesRef.current;
      if (list.length < 10) return;
      // Keep at least 10 historical bars for indicators and at least 1 future bar to replay
      const clamped = Math.max(10, Math.min(list.length - 2, rawIndex));
      setStartIndex(clamped);
      setReplayIndex(clamped);
      setIsPlaying(false);
      setSandboxTrades([]);
      setSummaryModalData(null);
      setMode('active');
    },
    []
  );

  const stepForward = useCallback(() => {
    const list = fullCandlesRef.current;
    if (mode !== 'active' || list.length === 0) return;

    setReplayIndex((prevIdx) => {
      if (prevIdx >= list.length - 1) {
        setIsPlaying(false);
        return prevIdx;
      }
      const nextIdx = prevIdx + 1;
      const nextBar = list[nextIdx];
      if (nextBar) {
        setSandboxTrades((prevTrades) =>
          stepReplaySandboxBar(prevTrades, symbol, nextBar, sandboxSettings)
        );
      }
      if (nextIdx >= list.length - 1) {
        setIsPlaying(false);
      }
      return nextIdx;
    });
  }, [mode, sandboxSettings, symbol]);

  const togglePlay = useCallback(() => {
    if (mode !== 'active') return;
    if (replayIndex >= fullCandlesRef.current.length - 1) {
      setIsPlaying(false);
      return;
    }
    setIsPlaying((p) => !p);
  }, [mode, replayIndex]);

  // Playback timer
  useEffect(() => {
    if (mode !== 'active' || !isPlaying) return;
    const ms = REPLAY_SPEED_MS[speed] ?? 900;
    const timer = window.setInterval(() => {
      stepForward();
    }, ms);
    return () => window.clearInterval(timer);
  }, [mode, isPlaying, speed, stepForward]);

  // Keyboard shortcuts: Space (Play/Pause) and Shift + ArrowRight (Step Forward 1 Bar)
  useEffect(() => {
    if (!isFocusedPane || mode === 'idle') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (mode === 'selecting' && e.key === 'Escape') {
        e.preventDefault();
        setMode('idle');
        return;
      }
      if (mode === 'active') {
        if (e.code === 'Space') {
          e.preventDefault();
          togglePlay();
        } else if (e.shiftKey && e.key === 'ArrowRight') {
          e.preventDefault();
          setIsPlaying(false);
          stepForward();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFocusedPane, mode, stepForward, togglePlay]);

  const setSandboxStartingBalance = useCallback(
    (balance: number) => {
      const safe = Math.max(10, Math.round(balance));
      setSandboxStartingBalanceState(safe);
      setSandboxTrades([]);
      onNotify(
        'Replay Sandbox Balance Updated',
        `Isolated Replay balance set to $${safe.toLocaleString()}. Real Paper Lab wallet untouched.`,
        'success'
      );
    },
    [onNotify]
  );

  const resetSandbox = useCallback(() => {
    setIsPlaying(false);
    setReplayIndex(startIndex);
    setSandboxTrades([]);
  }, [startIndex]);

  const exitReplay = useCallback(
    (showSummary = true) => {
      setIsPlaying(false);
      const list = fullCandlesRef.current;
      const startBar = list[startIndex];
      const endBar = list[replayIndex] ?? list[list.length - 1];
      if (showSummary && mode === 'active' && endBar) {
        const summary = computeReplaySessionSummary({
          symbol,
          marketMode,
          interval,
          trades: sandboxTrades,
          settings: sandboxSettings,
          currentPrice: endBar.close,
          barsPlayed: Math.max(0, replayIndex - startIndex),
          startBarTime: startBar?.time ?? endBar.time,
          endBarTime: endBar.time,
        });
        setSummaryModalData(summary);
      }
      setMode('idle');
      setSandboxTrades([]);
    },
    [interval, marketMode, mode, replayIndex, sandboxSettings, sandboxTrades, startIndex, symbol]
  );

  const closeSummaryModal = useCallback(() => {
    setSummaryModalData(null);
  }, []);

  const restartFromSummary = useCallback(() => {
    setSummaryModalData(null);
    setMode('selecting');
  }, []);

  const submitSandboxOrder = useCallback(
    (request: ManualOrderRequest) => {
      const bar = fullCandlesRef.current[replayIndex];
      if (!bar) return;
      const { feedback, updatedTrades } = submitReplaySandboxOrder({
        request,
        existingTrades: sandboxTrades,
        bar,
        settings: sandboxSettings,
        activePlan,
      });
      if (feedback.ok) {
        setSandboxTrades(updatedTrades);
      }
      onNotify(
        `[Replay] ${feedback.title}`,
        feedback.message,
        feedback.kind
      );
    },
    [activePlan, onNotify, replayIndex, sandboxSettings, sandboxTrades]
  );

  const modifySandboxLevels = useCallback(
    (tradeId: string, patch: PaperTradeLevelPatch) => {
      const bar = fullCandlesRef.current[replayIndex];
      const now = bar ? bar.time * 1000 : Date.now();
      const res = modifyReplaySandboxTrade(sandboxTrades, tradeId, patch, now);
      if (res.ok) {
        setSandboxTrades(res.updatedTrades);
        onNotify('[Replay] Order Updated', 'Modified sandbox SL / TP / Entry level.', 'success');
      } else {
        onNotify('[Replay] Modify Rejected', res.error ?? 'Invalid price level.', 'rejected');
      }
    },
    [onNotify, replayIndex, sandboxTrades]
  );

  const closeSandboxTrade = useCallback(
    (tradeId: string) => {
      const bar = fullCandlesRef.current[replayIndex];
      if (!bar) return;
      setSandboxTrades((prev) => closeReplaySandboxTrade(prev, tradeId, bar, sandboxSettings));
      onNotify('[Replay] Position Closed', `Closed at replay bar close $${bar.close.toFixed(2)}.`, 'success');
    },
    [onNotify, replayIndex, sandboxSettings]
  );

  const reverseSandboxTrade = useCallback(
    (tradeId: string) => {
      const bar = fullCandlesRef.current[replayIndex];
      if (!bar) return;
      const { feedback, updatedTrades } = reverseReplaySandboxTrade({
        tradeId,
        trades: sandboxTrades,
        bar,
        settings: sandboxSettings,
      });
      if (feedback.ok) {
        setSandboxTrades(updatedTrades);
      }
      onNotify(`[Replay] ${feedback.title}`, feedback.message, feedback.kind);
    },
    [onNotify, replayIndex, sandboxSettings, sandboxTrades]
  );

  const cancelSandboxOrder = useCallback(
    (tradeId: string) => {
      const bar = fullCandlesRef.current[replayIndex];
      const now = bar ? bar.time * 1000 : Date.now();
      setSandboxTrades((prev) => cancelReplaySandboxOrder(prev, tradeId, now));
      onNotify('[Replay] Limit Canceled', 'Pending replay limit order removed.', 'warning');
    },
    [onNotify, replayIndex]
  );

  // Keep reference to liveEquityUsd available if user picks "Mirror Wallet"
  void liveEquityUsd;

  return {
    mode,
    isPlaying,
    speed,
    replayIndex,
    startIndex,
    totalBars: fullCandles.length,
    remainingBars,
    currentBar,
    visibleCandles,
    sandboxStartingBalance,
    sandboxSettings,
    sandboxTrades,
    sandboxStats,
    sandboxSpotHoldings,
    summaryModalData,
    enterSelectMode,
    cancelSelectMode,
    commitCutIndex,
    togglePlay,
    stepForward,
    setSpeed,
    setSandboxStartingBalance,
    resetSandbox,
    exitReplay,
    closeSummaryModal,
    restartFromSummary,
    submitSandboxOrder,
    modifySandboxLevels,
    closeSandboxTrade,
    reverseSandboxTrade,
    cancelSandboxOrder,
  };
}
