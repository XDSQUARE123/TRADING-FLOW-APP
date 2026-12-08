import test from 'node:test';
import assert from 'node:assert/strict';
import type { PaperPortfolioSettings } from '../types/market';
import {
  calculateLiquidationPrice,
  calculateMaxSafeLeverage,
  calculateSmartPositionSizing,
  computeEffectiveRiskPct,
  computeSafeRecommendedLeverage,
  evaluateDrawdownHealth,
  MONEY_MANAGEMENT_PLANS,
  simulateCompoundingProjection,
} from './moneyManagement';
import {
  buildScaledOrderRungs,
  computePortfolioStats,
  DEFAULT_PAPER_SETTINGS,
  evaluatePaperTradeTick,
  evaluatePortfolioTick,
  submitManualPaperOrder,
} from './paperTradingEngine';

const FUTURES_SETTINGS: PaperPortfolioSettings = {
  ...DEFAULT_PAPER_SETTINGS,
  startingBalance: 10_000,
  leverage: 10,
  marginMode: 'ISOLATED',
  positionMode: 'ONE_WAY',
  makerFeeRatePct: 0.02,
  takerFeeRatePct: 0.05,
};

test('Binance MMR Liquidation Engine triggers LIQUIDATED before SL when leverage is unsafe', () => {
  // 50x Isolated LONG at $100 -> initial margin 2% - MMR 0.4% = 1.6% distance -> Liq ~$98.40
  const { liqPrice, mmr } = calculateLiquidationPrice({
    direction: 'LONG',
    entryPrice: 100,
    leverage: 50,
    marginMode: 'ISOLATED',
    notionalUsd: 10_000,
    marketMode: 'futures',
  });
  assert.equal(mmr, 0.004);
  assert.ok(liqPrice > 98.3 && liqPrice < 98.5, `Expected liq ~$98.40, got ${liqPrice}`);

  // Submit 50x Market LONG with SL set unsafely deep at $96 (past liq price $98.40)
  const res = submitManualPaperOrder({
    request: {
      symbol: 'SOLUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'MARKET',
      marginMode: 'ISOLATED',
      leverage: 50,
      marginUsd: 200,
      reduceOnly: false,
      timeInForce: 'GTC',
      stopLoss: 96,
      tp1: 103,
      tp2: 106,
      tp3: 110,
    },
    existingTrades: [],
    livePrice: 100,
    settings: FUTURES_SETTINGS,
    availableBalanceUsd: 10_000,
    now: 1_710_000_000_000,
  });

  assert.equal(res.feedback.ok, true);
  let trade = res.updatedTrades[0];
  assert.equal(trade.status, 'ACTIVE');
  assert.ok(trade.liquidationPrice > 98.3);

  // Price drops to $98.20 (above SL $96, but breaches Liq $98.40) -> LIQUIDATED
  trade = evaluatePaperTradeTick(trade, 98.2, 1_710_000_010_000, FUTURES_SETTINGS);
  assert.equal(trade.status, 'LIQUIDATED');
  assert.ok(trade.exitReason?.includes('LIQUIDATED'));
  assert.ok(trade.realizedPnlUsd < -200);
});

test('Safe Recommended Leverage guarantees Liquidation stays beyond 1.6x SL buffer and 1x in Spot', () => {
  const spotRec = computeSafeRecommendedLeverage({
    style: 'SCALP',
    riskPct: 0.5,
    marketMode: 'spot',
  });
  assert.equal(spotRec.leverage, 1);

  for (const [style, riskPct] of [
    ['SCALP', 0.5],
    ['BREAKOUT', 1.1],
    ['INTRADAY', 2.0],
    ['SWING', 4.5],
  ] as const) {
    const rec = computeSafeRecommendedLeverage({ style, riskPct, marketMode: 'futures' });
    const entry = 100;
    const sl = entry * (1 - riskPct / 100);
    const { liqPrice } = calculateLiquidationPrice({
      direction: 'LONG',
      entryPrice: entry,
      leverage: rec.leverage,
      marginMode: rec.marginMode,
      notionalUsd: 10_000,
      marketMode: 'futures',
    });
    const liqDistPct = ((entry - liqPrice) / entry) * 100;
    assert.ok(liqPrice < sl, `${style}: Liq ${liqPrice} must be below SL ${sl}`);
    assert.ok(
      liqDistPct >= riskPct * 1.5,
      `${style}: Liq dist ${liqDistPct.toFixed(2)}% must be >= 1.5x SL ${riskPct}%`
    );
  }
});

test('Post-Only rejects immediate Taker execution and allows Maker resting limit', () => {
  // Buy Post-Only at 100.5 when Ask is 100.1 -> MUST REJECT
  const rejected = submitManualPaperOrder({
    request: {
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'POST_ONLY',
      marginMode: 'ISOLATED',
      leverage: 10,
      marginUsd: 500,
      limitPrice: 100.5,
      reduceOnly: false,
      timeInForce: 'GTC',
    },
    existingTrades: [],
    livePrice: 100,
    bestBid: 99.9,
    bestAsk: 100.1,
    settings: FUTURES_SETTINGS,
    availableBalanceUsd: 10_000,
  });
  assert.equal(rejected.feedback.ok, false);
  assert.equal(rejected.feedback.kind, 'rejected');
  assert.match(rejected.feedback.message, /Post-Only.*Taker/i);

  // Buy Post-Only at 99.5 (below Ask 100.1) -> ACCEPTED as PENDING_LIMIT
  const accepted = submitManualPaperOrder({
    request: {
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'POST_ONLY',
      marginMode: 'ISOLATED',
      leverage: 10,
      marginUsd: 500,
      limitPrice: 99.5,
      reduceOnly: false,
      timeInForce: 'GTC',
    },
    existingTrades: [],
    livePrice: 100,
    bestBid: 99.9,
    bestAsk: 100.1,
    settings: FUTURES_SETTINGS,
    availableBalanceUsd: 10_000,
  });
  assert.equal(accepted.feedback.ok, true);
  assert.equal(accepted.updatedTrades[0].status, 'PENDING_LIMIT');
});

test('Conditional Stop-Limit stays UNTRIGGERED until trigger crossed, then queues and fills', () => {
  const res = submitManualPaperOrder({
    request: {
      symbol: 'ETHUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'CONDITIONAL_LIMIT',
      marginMode: 'ISOLATED',
      leverage: 5,
      marginUsd: 500,
      triggerPrice: 105,
      triggerSource: 'LAST',
      limitPrice: 104.5,
      reduceOnly: false,
      timeInForce: 'GTC',
      stopLoss: 100,
      tp1: 110,
    },
    existingTrades: [],
    livePrice: 100,
    settings: FUTURES_SETTINGS,
    availableBalanceUsd: 10_000,
    now: 1_710_000_000_000,
  });

  let trade = res.updatedTrades[0];
  assert.equal(trade.status, 'UNTRIGGERED');

  // Price at 104 -> still UNTRIGGERED
  trade = evaluatePaperTradeTick(trade, 104, 1_710_000_005_000, FUTURES_SETTINGS);
  assert.equal(trade.status, 'UNTRIGGERED');

  // Price crosses 105.2 -> transitions to PENDING_LIMIT
  trade = evaluatePaperTradeTick(trade, 105.2, 1_710_000_010_000, FUTURES_SETTINGS);
  assert.equal(trade.status, 'PENDING_LIMIT');

  // Price retests limit 104.4 -> fills as ACTIVE
  trade = evaluatePaperTradeTick(trade, 104.4, 1_710_000_015_000, FUTURES_SETTINGS);
  assert.equal(trade.status, 'ACTIVE');
});

test('Trailing Stop tracks peak price tick-by-tick and fires market exit on callback reversal', () => {
  const res = submitManualPaperOrder({
    request: {
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'TRAILING_STOP',
      marginMode: 'ISOLATED',
      leverage: 5,
      marginUsd: 1000,
      callbackRatePct: 2.0,
      reduceOnly: false,
      timeInForce: 'GTC',
      stopLoss: 90,
      tp1: 130,
    },
    existingTrades: [],
    livePrice: 100,
    settings: FUTURES_SETTINGS,
    availableBalanceUsd: 10_000,
    now: 1_710_000_000_000,
  });

  let trade = res.updatedTrades[0];
  assert.equal(trade.status, 'ACTIVE');
  assert.equal(trade.trailingActivated, true);

  // Rally to 110 -> peak updates to 110, dynamic trigger updates to 110 * 0.98 = 107.8
  trade = evaluatePaperTradeTick(trade, 110, 1_710_000_010_000, FUTURES_SETTINGS);
  assert.equal(trade.trailingExtremePrice, 110);
  assert.ok(Math.abs((trade.trailingStopTriggerPrice ?? 0) - 107.8) < 0.01);

  // Pullback to 108.5 -> still active
  trade = evaluatePaperTradeTick(trade, 108.5, 1_710_000_020_000, FUTURES_SETTINGS);
  assert.equal(trade.status, 'ACTIVE');

  // Pullback to 107.5 (<= 107.8 trigger) -> Trailing Stop closes in profit!
  trade = evaluatePaperTradeTick(trade, 107.5, 1_710_000_030_000, FUTURES_SETTINGS);
  assert.equal(trade.status, 'CLOSED_WIN');
  assert.match(trade.exitReason ?? '', /TRAILING STOP/i);
  assert.ok(trade.realizedPnlUsd > 300);
});

test('Scaled Order splits capital across rungs (Ascending) and averages entry as rungs fill', () => {
  const rungs = buildScaledOrderRungs({
    lowerPrice: 90,
    upperPrice: 99,
    orderCount: 4,
    distribution: 'ASCENDING',
    totalNotionalUsd: 1000,
    direction: 'LONG',
  });
  assert.equal(rungs.length, 4);
  assert.ok(rungs[3].weightPct > rungs[0].weightPct); // deeper rung gets heavier weight

  const res = submitManualPaperOrder({
    request: {
      symbol: 'SOLUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'SCALED',
      marginMode: 'ISOLATED',
      leverage: 5,
      marginUsd: 200,
      scaledLowerPrice: 90,
      scaledUpperPrice: 99,
      scaledOrderCount: 4,
      scaledDistribution: 'ASCENDING',
      reduceOnly: false,
      timeInForce: 'GTC',
      stopLoss: 85,
      tp1: 105,
    },
    existingTrades: [],
    livePrice: 102,
    settings: FUTURES_SETTINGS,
    availableBalanceUsd: 10_000,
  });

  let trade = res.updatedTrades[0];
  assert.equal(trade.status, 'PENDING_LIMIT');

  // Price drops to 96 -> fills rungs at 99 and 96!
  trade = evaluatePaperTradeTick(trade, 96, Date.now() + 5000, FUTURES_SETTINGS);
  assert.equal(trade.status, 'ACTIVE');
  const filledCount = trade.scaledRungs?.filter((r) => r.filled).length ?? 0;
  assert.equal(filledCount, 2);
  assert.ok(trade.avgEntryPrice < 99 && trade.avgEntryPrice > 96);
});

test('One-Way Mode rejects opposite direction while Hedge Mode allows simultaneous Long + Short, and Cross margin recalculates Liq dynamically', () => {
  const first = submitManualPaperOrder({
    request: {
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'MARKET',
      marginMode: 'CROSS',
      leverage: 10,
      marginUsd: 500,
      reduceOnly: false,
      timeInForce: 'GTC',
      stopLoss: 80,
    },
    existingTrades: [],
    livePrice: 100,
    settings: { ...FUTURES_SETTINGS, positionMode: 'ONE_WAY', marginMode: 'CROSS' },
    availableBalanceUsd: 10_000,
  });

  // One-Way Mode blocks simultaneous SHORT
  const blockedShort = submitManualPaperOrder({
    request: {
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      direction: 'SHORT',
      orderType: 'MARKET',
      marginMode: 'CROSS',
      leverage: 10,
      marginUsd: 500,
      reduceOnly: false,
      timeInForce: 'GTC',
      stopLoss: 120,
    },
    existingTrades: first.updatedTrades,
    livePrice: 100,
    settings: { ...FUTURES_SETTINGS, positionMode: 'ONE_WAY', marginMode: 'CROSS' },
    availableBalanceUsd: 9500,
  });
  assert.equal(blockedShort.feedback.ok, false);

  // Hedge Mode permits simultaneous SHORT on same symbol
  const hedgedShort = submitManualPaperOrder({
    request: {
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      direction: 'SHORT',
      orderType: 'MARKET',
      marginMode: 'CROSS',
      leverage: 10,
      marginUsd: 500,
      reduceOnly: false,
      timeInForce: 'GTC',
      stopLoss: 120,
    },
    existingTrades: first.updatedTrades,
    livePrice: 100,
    settings: { ...FUTURES_SETTINGS, positionMode: 'HEDGE', marginMode: 'CROSS' },
    availableBalanceUsd: 9500,
  });
  assert.equal(hedgedShort.feedback.ok, true);
  assert.equal(hedgedShort.updatedTrades.length, 2);

  // Cross portfolio tick dynamically computes shared Cross liquidation & margin ratio
  const { updatedTrades } = evaluatePortfolioTick(
    hedgedShort.updatedTrades,
    { BTCUSDT: 102 },
    Date.now() + 1000,
    { ...FUTURES_SETTINGS, positionMode: 'HEDGE', marginMode: 'CROSS' }
  );
  const stats = computePortfolioStats(updatedTrades, FUTURES_SETTINGS, { BTCUSDT: 102 });
  assert.equal(stats.activeCount, 2);
  assert.ok(stats.crossMaintenanceMarginUsd > 0);
  assert.ok(stats.crossMarginRatioPct < 20);
});

test('Money Management Plans: Anti-Martingale streak scaling, Prop-Firm Drawdown Health, Sizing Calculator & Compounding Simulator', () => {
  // Plan D Anti-Martingale scaling
  const planD = MONEY_MANAGEMENT_PLANS.PLAN_D;
  assert.equal(computeEffectiveRiskPct(planD, 0, 0).effectiveRiskPct, 1.0);
  assert.equal(computeEffectiveRiskPct(planD, 2, 0).effectiveRiskPct, 1.5);
  assert.equal(computeEffectiveRiskPct(planD, 3, 0).effectiveRiskPct, 2.0);
  assert.equal(computeEffectiveRiskPct(planD, 0, 2).effectiveRiskPct, 0.5);

  // Smart Position Sizing & Liquidation safety detection
  const safeCalc = calculateSmartPositionSizing({
    accountEquityUsd: 10_000,
    riskPct: 1.5,
    direction: 'LONG',
    entryPrice: 100,
    stopLoss: 98, // 2% SL
    tp1: 103,
    tp2: 105,
    tp3: 108,
    leverage: 10,
    marginMode: 'ISOLATED',
    marketMode: 'futures',
  });
  assert.equal(safeCalc.dollarRiskUsd, 150);
  assert.equal(safeCalc.isLeverageSafe, true);
  assert.equal(safeCalc.maxSafeLeverage, calculateMaxSafeLeverage(2, 1.75, 0.004));

  const unsafeCalc = calculateSmartPositionSizing({
    accountEquityUsd: 10_000,
    riskPct: 1.5,
    direction: 'LONG',
    entryPrice: 100,
    stopLoss: 98,
    tp1: 103,
    tp2: 105,
    tp3: 108,
    leverage: 75, // liquidates before 2% SL!
    marginMode: 'ISOLATED',
    marketMode: 'futures',
  });
  assert.equal(unsafeCalc.isLeverageSafe, false);

  // Prop-Firm Plan C Drawdown Circuit Breaker breach detection
  const planC = MONEY_MANAGEMENT_PLANS.PLAN_C;
  const mockLossStats = computePortfolioStats([], { ...FUTURES_SETTINGS, startingBalance: 10_000 });
  const health = evaluateDrawdownHealth({
    trades: [],
    stats: { ...mockLossStats, equityUsd: 9500, unrealizedPnlUsd: -500 },
    plan: planC,
  });
  assert.equal(health.dailyLimitBreached, true); // 5% daily loss >= 4% Prop-Firm limit

  // Compounding Equity Projection & Risk of Ruin
  const sim = simulateCompoundingProjection({
    startingCapitalUsd: 10_000,
    winRatePct: 55,
    avgRewardToRisk: 2.0,
    riskPerTradePct: 1.5,
    numTrades: 60,
    compounding: true,
  });
  assert.equal(sim.points.length, 61);
  assert.ok(sim.finalExpectedEquity > 10_000);
  assert.ok(sim.expectancyPerTradeR > 0.5);
  assert.ok(sim.riskOfRuinPct < 5);
});
