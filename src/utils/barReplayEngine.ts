import type {
  CandleBar,
  ManualOrderRequest,
  MarketMode,
  MoneyManagementPlan,
  OrderExecutionFeedback,
  PaperPortfolioSettings,
  PaperPortfolioStats,
  PaperTrade,
} from '../types/market';
import type { ProChartInterval } from '../services/binanceKlines';
import {
  cancelPendingPaperTrade,
  computePortfolioStats,
  evaluatePaperTradeTick,
  isActiveTradeStatus,
  isTerminalTradeStatus,
  manualClosePaperTrade,
  modifyPaperTradeLevels,
  reversePaperPosition,
  submitManualPaperOrder,
  type PaperTradeLevelPatch,
} from './paperTradingEngine';
import type { ReplaySessionSummary, ReplaySpeed } from '../components/prochart/proChartTypes';

export const REPLAY_SPEED_MS: Record<ReplaySpeed, number> = {
  0.5: 1500,
  1: 900,
  2: 500,
  5: 260,
  10: 150,
};

export const REPLAY_SPEED_OPTIONS: ReplaySpeed[] = [0.5, 1, 2, 5, 10];

/**
 * Evaluates a single Replay Sandbox trade against a newly revealed bar `[open, high, low, close]`.
 *
 * CRITICAL CONSERVATIVE RULE:
 * If BOTH Stop Loss (or Liquidation) AND Take Profit fall inside the same bar's `[low, high]`
 * range, we ALWAYS trigger Stop Loss FIRST (worst-case realistic backtest discipline) rather
 * than optimistically crediting TP.
 */
export function evaluateReplayBarOnTrade(
  trade: PaperTrade,
  bar: CandleBar,
  settings: PaperPortfolioSettings
): PaperTrade {
  if (isTerminalTradeStatus(trade.status)) return trade;

  const barTs = bar.time * 1000;
  let cur = trade;

  // 1. Evaluate untriggered conditional orders first
  if (cur.status === 'UNTRIGGERED') {
    const target =
      cur.orderType === 'TRAILING_STOP' ? cur.activationPrice : cur.triggerPrice;
    const crossed =
      target &&
      ((cur.triggerDirection === 'BELOW' && bar.low <= target) ||
        (cur.triggerDirection !== 'BELOW' && bar.high >= target));
    if (crossed && target) {
      cur = evaluatePaperTradeTick(cur, target, barTs, settings);
      if (isTerminalTradeStatus(cur.status)) return cur;
    }
  }

  // 2. Evaluate pending limit fills
  let justFilledLimit = false;
  if (cur.status === 'PENDING_LIMIT') {
    if (barTs >= cur.expiresAt) {
      return evaluatePaperTradeTick(cur, bar.close, cur.expiresAt, settings);
    }
    const touchedEntry =
      cur.direction === 'LONG'
        ? bar.low <= cur.entryPrice
        : bar.high >= cur.entryPrice;
    if (touchedEntry) {
      cur = evaluatePaperTradeTick(cur, cur.entryPrice, barTs, settings);
      justFilledLimit = true;
    }
    if (!isActiveTradeStatus(cur.status)) {
      return cur;
    }
  }

  // 3. Evaluate active positions with strict conservative worst-case SL-first intrabar ordering
  if (isActiveTradeStatus(cur.status)) {
    const isLong = cur.direction === 'LONG';
    const adversePx = isLong ? bar.low : bar.high;
    // On the exact candle a limit order filled, only check favorable TP against bar.close
    // so an earlier wick before the fill cannot optimistically trigger TP.
    const favorablePx = justFilledLimit ? bar.close : isLong ? bar.high : bar.low;

    const effectiveSl = isLong
      ? Math.max(cur.currentStopLoss, cur.liquidationPrice)
      : cur.liquidationPrice > 0
        ? Math.min(cur.currentStopLoss, cur.liquidationPrice)
        : cur.currentStopLoss;

    const hitSlOrLiq =
      effectiveSl > 0 && (isLong ? adversePx <= effectiveSl : adversePx >= effectiveSl);

    // Check next unhit TP level (supports tpTargets 1..5 or legacy tp1..tp3)
    let nextTpPrice = cur.tp1;
    if (cur.tpTargets && cur.tpTargets.length > 0) {
      const nextUnhit = cur.tpTargets.find((step) => !step.hit);
      if (nextUnhit) nextTpPrice = nextUnhit.price;
    } else if (cur.status === 'TP1_HIT') {
      nextTpPrice = cur.tp2;
    } else if (cur.status === 'TP2_HIT') {
      nextTpPrice = cur.tp3;
    }

    const hitTp =
      nextTpPrice > 0 && (isLong ? favorablePx >= nextTpPrice : favorablePx <= nextTpPrice);

    if (hitSlOrLiq && hitTp) {
      // STRICT CONSERVATIVE ORDER: SL triggers FIRST when both fall inside the same bar
      cur = evaluatePaperTradeTick(cur, adversePx, barTs, settings);
      return cur;
    }

    if (hitSlOrLiq) {
      cur = evaluatePaperTradeTick(cur, adversePx, barTs, settings);
      return cur;
    }

    if (hitTp) {
      // Evaluate favorable excursion (handles partial TP1-TP3 collection & automated SL-to-BE/TP shifts)
      cur = evaluatePaperTradeTick(cur, favorablePx, barTs, settings);
      // After favorable move & potential SL-to-BE shift, update floating PnL at bar close
      if (isActiveTradeStatus(cur.status)) {
        cur = evaluatePaperTradeTick(cur, bar.close, barTs + 1, settings);
      }
      return cur;
    }

    // Neither SL nor TP hit — mark-to-market at bar close
    cur = evaluatePaperTradeTick(cur, bar.close, barTs, settings);
  }

  return cur;
}

/**
 * Steps the entire Replay Sandbox trade array forward by one historical candle.
 */
export function stepReplaySandboxBar(
  trades: PaperTrade[],
  symbol: string,
  bar: CandleBar,
  settings: PaperPortfolioSettings
): PaperTrade[] {
  if (trades.length === 0) return trades;
  let changed = false;
  const next = trades.map((trade) => {
    if (trade.symbol !== symbol || isTerminalTradeStatus(trade.status)) return trade;
    const updated = evaluateReplayBarOnTrade(trade, bar, settings);
    if (updated !== trade) changed = true;
    return updated;
  });
  return changed ? next : trades;
}

/**
 * Builds an isolated Replay Sandbox Portfolio Settings snapshot from user Paper Lab settings
 * with a configurable starting balance (default $100 or current Paper Lab balance).
 */
export function buildReplaySandboxSettings(
  baseSettings: PaperPortfolioSettings,
  marketMode: MarketMode,
  startingBalanceUsd: number
): PaperPortfolioSettings {
  const safeBalance = Math.max(10, Number.isFinite(startingBalanceUsd) ? startingBalanceUsd : 100);
  if (marketMode === 'spot') {
    return {
      ...baseSettings,
      startingBalance: safeBalance,
      leverage: 1,
      marginMode: 'ISOLATED',
      positionMode: 'ONE_WAY',
      circuitBreakerEnabled: false,
      circuitBreakerTripped: false,
      circuitBreakerReason: null,
    };
  }
  return {
    ...baseSettings,
    startingBalance: safeBalance,
    circuitBreakerEnabled: false,
    circuitBreakerTripped: false,
    circuitBreakerReason: null,
  };
}

/**
 * Submits a sandbox order inside Bar Replay at the current sliced replay bar's close price,
 * never touching the user's real Paper Lab wallet.
 */
export function submitReplaySandboxOrder(params: {
  request: ManualOrderRequest;
  existingTrades: PaperTrade[];
  bar: CandleBar;
  settings: PaperPortfolioSettings;
  activePlan: MoneyManagementPlan;
}): { feedback: OrderExecutionFeedback; updatedTrades: PaperTrade[] } {
  const { request, existingTrades, bar, settings, activePlan } = params;
  const now = bar.time * 1000;
  const stats = computePortfolioStats(existingTrades, settings, {
    [request.symbol]: bar.close,
  });

  // Synthetic tight spread around replay bar close for realistic bid/ask fills
  const spreadHalf = bar.close * 0.00005;
  void activePlan;
  return submitManualPaperOrder({
    request,
    existingTrades,
    livePrice: bar.close,
    bestBid: bar.close - spreadHalf,
    bestAsk: bar.close + spreadHalf,
    settings,
    availableBalanceUsd: stats.availableBalanceUsd,
    now,
  });
}

export function modifyReplaySandboxTrade(
  trades: PaperTrade[],
  tradeId: string,
  patch: PaperTradeLevelPatch,
  now: number
): { ok: boolean; error?: string; updatedTrades: PaperTrade[] } {
  const target = trades.find((t) => t.id === tradeId);
  if (!target) return { ok: false, error: 'Replay order not found.', updatedTrades: trades };
  const res = modifyPaperTradeLevels(target, patch, now);
  if (!res.ok) return { ok: false, error: res.error, updatedTrades: trades };
  return {
    ok: true,
    updatedTrades: trades.map((t) => (t.id === tradeId ? res.trade : t)),
  };
}

export function closeReplaySandboxTrade(
  trades: PaperTrade[],
  tradeId: string,
  bar: CandleBar,
  settings: PaperPortfolioSettings
): PaperTrade[] {
  return trades.map((t) =>
    t.id === tradeId
      ? manualClosePaperTrade(t, bar.close, bar.time * 1000, settings, 'REPLAY MANUAL CLOSE')
      : t
  );
}

export function cancelReplaySandboxOrder(
  trades: PaperTrade[],
  tradeId: string,
  now: number
): PaperTrade[] {
  return trades.map((t) => (t.id === tradeId ? cancelPendingPaperTrade(t, now) : t));
}

export function reverseReplaySandboxTrade(params: {
  tradeId: string;
  trades: PaperTrade[];
  bar: CandleBar;
  settings: PaperPortfolioSettings;
}): { feedback: OrderExecutionFeedback; updatedTrades: PaperTrade[] } {
  const { tradeId, trades, bar, settings } = params;
  const target = trades.find((t) => t.id === tradeId);
  const symbol = target?.symbol ?? '';
  const stats = computePortfolioStats(trades, settings, symbol ? { [symbol]: bar.close } : {});
  const spreadHalf = bar.close * 0.00005;

  return reversePaperPosition({
    tradeId,
    existingTrades: trades,
    livePrice: bar.close,
    bestBid: bar.close - spreadHalf,
    bestAsk: bar.close + spreadHalf,
    settings,
    availableBalanceUsd: stats.availableBalanceUsd,
    now: bar.time * 1000,
  });
}

/**
 * Computes a clean Replay Session Performance Summary for the exit modal.
 */
export function computeReplaySessionSummary(params: {
  symbol: string;
  marketMode: MarketMode;
  interval: ProChartInterval;
  trades: PaperTrade[];
  settings: PaperPortfolioSettings;
  currentPrice: number;
  barsPlayed: number;
  startBarTime: number;
  endBarTime: number;
}): ReplaySessionSummary {
  const {
    symbol,
    marketMode,
    interval,
    trades,
    settings,
    currentPrice,
    barsPlayed,
    startBarTime,
    endBarTime,
  } = params;
  const stats: PaperPortfolioStats = computePortfolioStats(trades, settings, {
    [symbol]: currentPrice,
  });
  const netPnlUsd = stats.equityUsd - stats.startingBalance;
  const netPnlPct =
    stats.startingBalance > 0 ? (netPnlUsd / stats.startingBalance) * 100 : 0;

  return {
    symbol,
    marketMode,
    interval,
    startingBalanceUsd: stats.startingBalance,
    endingEquityUsd: stats.equityUsd,
    netPnlUsd,
    netPnlPct,
    realizedPnlUsd: stats.realizedPnlUsd,
    unrealizedPnlUsd: stats.unrealizedPnlUsd,
    totalFeesUsd: stats.totalFeesUsd,
    totalTrades: trades.length,
    closedTrades: stats.closedCount,
    activeTrades: stats.activeCount,
    wins: stats.wins,
    losses: stats.losses,
    breakevens: stats.breakevens,
    winRatePct: stats.winRatePct,
    profitFactor: stats.profitFactor,
    barsPlayed,
    startBarTime,
    endBarTime,
  };
}
