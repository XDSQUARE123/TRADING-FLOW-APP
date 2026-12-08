import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCoinIconCandidates, normalizeCoinTicker } from '../components/CoinIcon';
import {
  applyMoneyPlanToSettings,
  autoBalanceTpTargets,
  buildAutomationFlowPreview,
  computeEffectiveRiskPct,
  createCustomMoneyPlan,
  evaluateDrawdownHealth,
  validateTpTargetsTotal,
} from './moneyManagement';
import {
  computePortfolioStats,
  createPaperTradeFromSignal,
  DEFAULT_PAPER_SETTINGS,
  evaluatePaperTradeTick,
} from './paperTradingEngine';
import type { FullTradeSignal, MoneyPlanTpTarget } from '../types/market';

function makeTestSignal(overrides: Partial<FullTradeSignal> = {}): FullTradeSignal {
  const now = 1_720_000_000_000;
  return {
    id: 'SOLUSDT-futures-INTRADAY-LONG-1',
    symbol: 'SOLUSDT',
    baseAsset: 'SOL',
    marketMode: 'futures',
    direction: 'LONG',
    style: 'INTRADAY',
    timeframeLabel: '15m',
    confidencePct: 86,
    referencePrice: 100,
    entryPrice: 100,
    stopLoss: 98, // 2% risk ($2 per unit)
    tp1: 102,
    tp2: 104,
    tp3: 108,
    riskPct: 2,
    tp1Pct: 2,
    tp2Pct: 4,
    tp3Pct: 8,
    riskRewardRatio: 2.5,
    reasoning: ['Bullish trend', 'Volume breakout'],
    createdAt: now,
    expiresAt: now + 60 * 60_000,
    recommendedLeverage: 5,
    recommendedMarginMode: 'ISOLATED',
    suggestedOrderType: 'LIMIT',
    suggestedOrderLabel: 'LIMIT',
    trailingStopSuggestion: {
      triggerAfter: 'TP1',
      callbackRatePct: 0.5,
      label: 'Trail 0.50%',
    },
    tp1RoePct: 10,
    tp2RoePct: 20,
    tp3RoePct: 40,
    estimatedLiqPrice: 80.5,
    ...overrides,
  };
}

test('CoinIcon normalizeCoinTicker handles Spot, Futures .P, 1000-prefixed memes, and quote suffixes', () => {
  assert.equal(normalizeCoinTicker('BTCUSDT'), 'BTC');
  assert.equal(normalizeCoinTicker('ETHUSDC'), 'ETH');
  assert.equal(normalizeCoinTicker('1000PEPEUSDT'), 'PEPE');
  assert.equal(normalizeCoinTicker('1000SHIBUSDT'), 'SHIB');
  assert.equal(normalizeCoinTicker('1MBABYDOGEUSDT'), 'BABYDOGE');
  assert.equal(normalizeCoinTicker('BINANCE:1000BONKUSDT.P'), 'BONK');
  assert.equal(normalizeCoinTicker('SOLFDUSD'), 'SOL');
  assert.equal(normalizeCoinTicker('BTCDOMUSDT'), 'BTC');

  const urls = buildCoinIconCandidates('PEPE');
  assert.equal(urls.length, 4);
  assert.ok(urls[0].includes('pepe'));
});

test('5-Stage Take Profit (TP1..TP5) & Automated SL Chain executes partial profits and SL progression accurately', () => {
  const fiveTargets: MoneyPlanTpTarget[] = [
    { level: 1, triggerMode: 'RR_MULTIPLE', triggerValue: 1.0, closePct: 20, slAction: 'MOVE_TO_BREAKEVEN' },
    { level: 2, triggerMode: 'RR_MULTIPLE', triggerValue: 2.0, closePct: 20, slAction: 'MOVE_TO_ENTRY_BUFFER', slBufferPct: 0.5 },
    { level: 3, triggerMode: 'RR_MULTIPLE', triggerValue: 3.0, closePct: 20, slAction: 'MOVE_TO_PREV_TP' },
    { level: 4, triggerMode: 'RR_MULTIPLE', triggerValue: 4.0, closePct: 20, slAction: 'ACTIVATE_TRAILING_STOP', trailingCallbackPct: 1.0 },
    { level: 5, triggerMode: 'RR_MULTIPLE', triggerValue: 6.0, closePct: 20, slAction: 'KEEP_CURRENT_SL' },
  ];

  assert.equal(validateTpTargetsTotal(fiveTargets).valid, true);
  assert.equal(buildAutomationFlowPreview(fiveTargets).length, 5);

  const customPlan = createCustomMoneyPlan({
    name: '5-Stage Sniper Plan',
    riskSizingMode: 'FIXED_USD',
    fixedRiskUsd: 200, // At $2 SL distance (100 -> 98), qty = 100 units ($10,000 notional)
    maxLeverageCap: 10,
    tpTargets: fiveTargets,
  });

  const settings = applyMoneyPlanToSettings(
    { ...DEFAULT_PAPER_SETTINGS, leverage: 5, makerFeeRatePct: 0, takerFeeRatePct: 0, feeRatePct: 0 },
    customPlan
  );

  const sig = makeTestSignal();
  let trade = createPaperTradeFromSignal(sig, settings, 10_000);
  assert.equal(trade.tpTargets?.length, 5);
  assert.ok(Math.abs(trade.initialQty - 100) < 0.001);

  // Fill entry at $100
  trade = evaluatePaperTradeTick(trade, 100, sig.createdAt + 1_000, settings);
  assert.equal(trade.status, 'ACTIVE');

  // TP1 (+1R = $102): closes 20% (20 units), moves SL to Breakeven ($100)
  trade = evaluatePaperTradeTick(trade, 102, sig.createdAt + 2_000, settings);
  assert.equal(trade.status, 'TP1_HIT');
  assert.equal(trade.remainingPct, 80);
  assert.equal(trade.currentStopLoss, 100);
  assert.equal(trade.autoBreakevenTriggered, true);

  // TP2 (+2R = $104): closes 20%, moves SL to Entry + 0.5% ($100.50)
  trade = evaluatePaperTradeTick(trade, 104, sig.createdAt + 3_000, settings);
  assert.equal(trade.status, 'TP2_HIT');
  assert.equal(trade.remainingPct, 60);
  assert.ok(Math.abs(trade.currentStopLoss - 100.5) < 0.001);

  // TP3 (+3R = $106): closes 20%, moves SL to Previous TP (TP2 = $104)
  trade = evaluatePaperTradeTick(trade, 106, sig.createdAt + 4_000, settings);
  assert.equal(trade.status, 'TP3_HIT');
  assert.equal(trade.remainingPct, 40);
  assert.ok(Math.abs(trade.currentStopLoss - 104) < 0.001);

  // TP4 (+4R = $108): closes 20%, activates 1.0% trailing stop
  trade = evaluatePaperTradeTick(trade, 108, sig.createdAt + 5_000, settings);
  assert.equal(trade.status, 'TP4_HIT');
  assert.equal(trade.remainingPct, 20);
  assert.equal(trade.trailingActivated, true);
  // 1% below 108 is 106.92 (> 104)
  assert.ok(trade.currentStopLoss > 106.9);

  // TP5 (+6R = $112): closes final 20% -> CLOSED_WIN ("FULL TP5")
  trade = evaluatePaperTradeTick(trade, 112, sig.createdAt + 6_000, settings);
  assert.equal(trade.status, 'CLOSED_WIN');
  assert.equal(trade.exitReason, 'FULL TP5');
  assert.equal(trade.remainingPct, 0);
  // Gross profit: 20*(2 + 4 + 6 + 8 + 12) = 20 * 32 = $640
  assert.ok(Math.abs(trade.realizedPnlUsd - 640) < 0.01);
});

test('autoBalanceTpTargets, Streak Automation scaling, and Daily Profit Target Auto-Pause work accurately', () => {
  const unbalanced: MoneyPlanTpTarget[] = [
    { level: 1, triggerMode: 'FIXED_PCT', triggerValue: 1.5, closePct: 30, slAction: 'MOVE_TO_BREAKEVEN' },
    { level: 2, triggerMode: 'FIXED_PCT', triggerValue: 3.0, closePct: 30, slAction: 'MOVE_TO_PREV_TP' },
    { level: 3, triggerMode: 'FIXED_PCT', triggerValue: 5.0, closePct: 10, slAction: 'KEEP_CURRENT_SL' },
  ];
  assert.equal(validateTpTargetsTotal(unbalanced).valid, false);
  const balanced = autoBalanceTpTargets(unbalanced);
  assert.equal(validateTpTargetsTotal(balanced).valid, true);
  assert.equal(balanced.reduce((s, t) => s + t.closePct, 0), 100);

  // Streak Automation: loss cut & win boost
  const plan = createCustomMoneyPlan({
    riskPerTradePct: 2.0,
    dailyProfitTargetPct: 4.0,
    dailyProfitAutoPauseEnabled: true,
    streakRules: {
      reduceAfterLossesEnabled: true,
      lossStreakTrigger: 2,
      lossRiskCutPct: 50,
      boostAfterWinsEnabled: true,
      winStreakTrigger: 3,
      winRiskBoostPct: 25,
      maxRiskCapPct: 2.4,
    },
  });

  const afterLossStreak = computeEffectiveRiskPct(plan, 0, 2);
  assert.equal(afterLossStreak.effectiveRiskPct, 1.0);

  const afterWinStreak = computeEffectiveRiskPct(plan, 3, 0);
  assert.equal(afterWinStreak.effectiveRiskPct, 2.4); // 2.0 * 1.25 = 2.5 -> capped at 2.4%

  // Daily Profit Target Auto-Pause check (+5% realized today >= 4% target)
  const now = Date.now();
  const settings = applyMoneyPlanToSettings({ ...DEFAULT_PAPER_SETTINGS, startingBalance: 10_000 }, plan);
  const sig = makeTestSignal({ createdAt: now - 10_000, expiresAt: now + 60_000 });
  let winTrade = createPaperTradeFromSignal(sig, settings, 10_000);
  winTrade = {
    ...winTrade,
    status: 'CLOSED_WIN',
    closedAt: now - 1_000,
    realizedPnlUsd: 520, // +5.2% today
    remainingQty: 0,
    remainingPct: 0,
  };
  const stats = computePortfolioStats([winTrade], settings);
  const health = evaluateDrawdownHealth({ trades: [winTrade], stats, plan, now });
  assert.equal(health.dailyProfitTargetReached, true);
});
