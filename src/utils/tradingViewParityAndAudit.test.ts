import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandleBar, WhaleWall } from '../types/market';
import {
  computeATRSeries,
  computeBollingerSeries,
  computeEMAValues,
  computeRSISeries,
  detectSupportResistance,
  filterPersistedWhaleWalls,
} from './technicalIndicators';
import {
  computeMinRequiredCandles,
  createBlankStrategyConfig,
  evaluateStrategyOnSymbolWithDiagnostics,
  sanitizeStrategyConfig,
} from './strategyEngine';
import {
  DEFAULT_FUTURES_SETTINGS,
  DEFAULT_SPOT_SETTINGS,
  evaluatePaperTradeTick,
  submitManualPaperOrder,
} from './paperTradingEngine';
import { validateBinanceMinNotional } from './moneyManagement';

function closesToCandles(closes: number[], baseTs = 1_710_000_000, stepSec = 900): CandleBar[] {
  return closes.map((close, idx) => ({
    time: baseTs + idx * stepSec,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 1000 + idx * 10,
    closeTimeMs: (baseTs + (idx + 1) * stepSec) * 1000 - 1,
  }));
}

test('TradingView Math Parity: Wilder RSI(14) RMA, Wilder ATR(14) RMA, EMA SMA-seed, and BB Population StdDev', () => {
  // 1. Classic J. Welles Wilder 14-period RSI reference dataset (New Concepts in Technical Trading Systems)
  const wilderCloses = [
    44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08,
    45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64,
  ];
  const rsiSeries = computeRSISeries(closesToCandles(wilderCloses), 14);
  // Exact closed-form Wilder seed RSI at index 14: gainSum = 3.34, lossSum = 1.40 -> 100 * 3.34 / (3.34 + 1.40) = 70.46413502109705
  const exactSeedRsi = (100 * 3.34) / (3.34 + 1.40);
  assert.ok(
    Math.abs(rsiSeries[0].value - exactSeedRsi) < 1e-9,
    `Expected exact Wilder seed RSI ${exactSeedRsi}, got ${rsiSeries[0].value}`
  );
  // Bar 16 (46.00, loss 0.28): exact Wilder RMA avgGain = (3.34/14)*13/14 = 43.42/196, avgLoss = ((1.40/14)*13 + 0.28)/14 = 22.12/196
  // -> Wilder RMA RSI = 100 * 43.42 / (43.42 + 22.12) = 66.24961855355508 (vs naive 14-bar SMA RSI = 70.02096!)
  const exactBar16RmaRsi = (100 * 43.42) / (43.42 + 22.12);
  const naiveBar16SmaRsi = (100 * 3.34) / (3.34 + 1.43);
  assert.ok(
    Math.abs(rsiSeries[1].value - exactBar16RmaRsi) < 1e-9,
    `Expected exact Wilder RMA RSI ${exactBar16RmaRsi}, got ${rsiSeries[1].value}`
  );
  assert.ok(Math.abs(rsiSeries[1].value - naiveBar16SmaRsi) > 3.5);

  // 2. Wilder ATR(14) RMA exact parity with PineScript ta.atr(14) = ta.rma(ta.tr(true), 14)
  const atrBars: CandleBar[] = [];
  for (let i = 0; i < 16; i++) {
    // Bars 0..13 have exact TR = 2.0; Bar 14 has TR = 9.0 (108 - 99); Bar 15 has TR = 2.0
    const high = i === 14 ? 108 : 101;
    const low = 99;
    atrBars.push({
      time: 1_710_000_000 + i * 900,
      open: 100,
      high,
      low,
      close: 100,
      volume: 500,
    });
  }
  const atrSeries = computeATRSeries(atrBars, 14);
  assert.equal(atrSeries.length, 3); // indices 13, 14, 15
  assert.ok(Math.abs(atrSeries[0].value - 2.0) < 1e-9);
  // Bar 14 RMA: (2.0 * 13 + 9.0) / 14 = 35 / 14 = 2.5 (exact!)
  assert.ok(Math.abs(atrSeries[1].value - 2.5) < 1e-9, `Expected ATR RMA 2.5, got ${atrSeries[1].value}`);
  // Bar 15 RMA: (2.5 * 13 + 2.0) / 14 = 34.5 / 14
  assert.ok(Math.abs(atrSeries[2].value - 34.5 / 14) < 1e-9);

  // 3. EMA(5) seeded with exact first-5 SMA and smoothed with k = 2 / (5 + 1) = 1/3
  const emaVals = computeEMAValues([10, 11, 12, 13, 14, 18], 5);
  assert.deepEqual(emaVals.slice(0, 4), [null, null, null, null]);
  assert.equal(emaVals[4], 12); // SMA(10..14) = 12
  assert.ok(Math.abs((emaVals[5] ?? 0) - (18 * (1 / 3) + 12 * (2 / 3))) < 1e-9); // 6 + 8 = 14

  // 4. Bollinger Bands (20, 2) Population Standard Deviation (divide by N = 20, NOT N - 1 = 19)
  const seq1To20 = Array.from({ length: 20 }, (_, i) => i + 1);
  const bb = computeBollingerSeries(closesToCandles(seq1To20), 20, 2);
  assert.equal(bb.length, 1);
  const expectedMean = 10.5;
  const expectedPopStd = Math.sqrt((20 * 20 - 1) / 12); // sqrt(33.25) = 5.766281297335398
  assert.ok(Math.abs(bb[0].middle - expectedMean) < 1e-9);
  assert.ok(
    Math.abs(bb[0].upper - (expectedMean + 2 * expectedPopStd)) < 1e-9,
    `Expected Population StdDev upper band ${expectedMean + 2 * expectedPopStd}, got ${bb[0].upper}`
  );
  assert.ok(Math.abs(bb[0].lower - (expectedMean - 2 * expectedPopStd)) < 1e-9);
});

test('Strategy Arena New-Candle-Only Gate blocks instant pre-activation fires, guards unwarmed EMA200/NaN, prices LIMIT off Bid/Ask, and attaches triggerSnapshot', () => {
  const baseTsSec = 1_710_000_000;
  // Build 60 closed 15m candles + 1 unclosed forming candle
  const bars: CandleBar[] = [];
  for (let i = 0; i < 61; i++) {
    const openSec = baseTsSec + i * 900;
    const closePx = 100 + i * 0.5;
    bars.push({
      time: openSec,
      open: closePx - 0.3,
      high: closePx + 0.6,
      low: closePx - 0.5,
      close: closePx,
      volume: 1000 + i * 15,
      closeTimeMs: (openSec + 900) * 1000 - 1,
    });
  }
  const bar59CloseMs = bars[59].closeTimeMs!;
  const bar60CloseMs = bars[60].closeTimeMs!;

  const strat = sanitizeStrategyConfig({
    ...createBlankStrategyConfig('futures'),
    id: 'gate-test',
    name: 'Candle Gate Audit',
    timeframe: '15m',
    execution: {
      ...createBlankStrategyConfig('futures').execution,
      orderType: 'LIMIT',
      entryPullbackPct: 0.1,
    },
    longEntry: {
      logic: 'AND',
      conditions: [
        { id: 'c1', metric: 'RSI_14', comparator: '>', value: 50, enabled: true },
      ],
    },
  });

  // Activated 10 seconds AFTER bar 59 closed, while bar 60 is STILL FORMING (unclosed)
  const activatedAt = bar59CloseMs + 10_000;
  const midCandleNow = bar59CloseMs + 120_000; // 2 mins into bar 60 (< bar60CloseMs)
  const cooldownMap: Record<string, number> = {};

  const midCandleRes = evaluateStrategyOnSymbolWithDiagnostics({
    strategy: strat,
    symbol: 'BTCUSDT',
    candles: bars,
    liveQuote: { price: 130, bid: 129.95, ask: 130.05 },
    cooldownMap,
    now: midCandleNow,
    activatedAt,
    enforceClosedCandleGate: true,
  });

  assert.equal(midCandleRes.signal, null);
  assert.equal(midCandleRes.status, 'WAITING_NEXT_CLOSE');
  assert.equal(midCandleRes.reason, 'Waiting for next 15m candle close...');

  // Now bar 60 closes (afterCloseNow > bar60CloseMs >= activatedAt) -> FIRES ONCE with fresh Bid-anchored LIMIT & triggerSnapshot!
  const afterCloseNow = bar60CloseMs + 1_000;
  const firedRes = evaluateStrategyOnSymbolWithDiagnostics({
    strategy: strat,
    symbol: 'BTCUSDT',
    candles: bars,
    liveQuote: { price: 130, bid: 129.90, ask: 130.10 },
    cooldownMap,
    now: afterCloseNow,
    activatedAt,
    enforceClosedCandleGate: true,
  });

  assert.equal(firedRes.status, 'TRIGGERED');
  assert.ok(firedRes.signal);
  // Fresh Limit Entry Validation: LONG limit entry must be strictly below live Best Bid (129.90)
  assert.ok(
    firedRes.signal.entryPrice < 129.90,
    `Expected LONG limit entry < live bid 129.90, got ${firedRes.signal.entryPrice}`
  );
  // Proof-of-Logic Trade Audit Snapshot attached
  assert.ok(firedRes.signal.triggerSnapshot);
  assert.equal(firedRes.signal.triggerSnapshot?.candleCloseTime, bar60CloseMs);
  assert.ok(firedRes.signal.triggerSnapshot?.rules[0]?.summary.includes('[PASS]'));

  // Re-polling 18 seconds later on the SAME closed bar must NOT fire again
  const sameBarRes = evaluateStrategyOnSymbolWithDiagnostics({
    strategy: strat,
    symbol: 'BTCUSDT',
    candles: bars,
    liveQuote: { price: 130, bid: 129.90, ask: 130.10 },
    cooldownMap: {},
    now: afterCloseNow + 18_000,
    activatedAt,
    lastEvaluatedCandleCloseMs: firedRes.latestClosedCandleCloseMs!,
    enforceClosedCandleGate: true,
  });
  assert.equal(sameBarRes.status, 'ALREADY_EVALUATED_BAR');
  assert.equal(sameBarRes.signal, null);

  // Strict Warm-Up & NaN Guard: EMA 200 strategy on 61 bars MUST return SKIPPED_WARMUP (never coerce EMA200 to EMA50 / 0)
  const ema200Strat = sanitizeStrategyConfig({
    ...strat,
    longEntry: {
      logic: 'AND',
      conditions: [
        { id: 'e200', metric: 'EMA_50_VS_200_PCT', comparator: '>=', value: -5, enabled: true },
      ],
    },
  });
  assert.ok(computeMinRequiredCandles(ema200Strat) >= 200);
  const warmupSkip = evaluateStrategyOnSymbolWithDiagnostics({
    strategy: ema200Strat,
    symbol: 'BTCUSDT',
    candles: bars,
    cooldownMap: {},
    now: afterCloseNow,
    activatedAt: 0,
    enforceClosedCandleGate: true,
  });
  assert.equal(warmupSkip.status, 'SKIPPED_WARMUP');
  assert.equal(warmupSkip.signal, null);
  assert.ok(warmupSkip.reason?.includes('SKIPPED (Insufficient warm-up data'));
});

test('10s Whale Spoofing Filter, Best Bid/Ask Spread + 0.02% Slippage + Maker/Taker Fees, and $100 Account MIN_NOTIONAL Guard', () => {
  // 1. Spoofing Filter: <10s wall rejected, >=10s wall retained
  const walls: WhaleWall[] = [
    {
      id: 'spoof-bid',
      side: 'bid',
      price: 99,
      qty: 5000,
      notionalUsd: 500_000,
      multipleOfAvg: 7,
      firstSeenAt: 1000,
      ageSec: 4, // ephemeral spoofed wall (< 10s)
    },
    {
      id: 'real-ask',
      side: 'ask',
      price: 102,
      qty: 6000,
      notionalUsd: 612_000,
      multipleOfAvg: 8,
      firstSeenAt: 1000,
      ageSec: 14, // persisted >= 10s
    },
  ];
  const persisted = filterPersistedWhaleWalls(walls, 10);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].id, 'real-ask');

  const levels = detectSupportResistance(closesToCandles(Array.from({ length: 30 }, () => 100)), 100, walls);
  assert.equal(levels.some((l) => l.type === 'whale_bid'), false);
  assert.equal(levels.some((l) => l.type === 'whale_ask'), true);

  // 2. Best Ask/Bid Spread + 0.02% Slippage + Realistic Fees (0.02%/0.05% Futures, 0.10% Spot)
  assert.equal(DEFAULT_FUTURES_SETTINGS.makerFeeRatePct, 0.02);
  assert.equal(DEFAULT_FUTURES_SETTINGS.takerFeeRatePct, 0.05);
  assert.equal(DEFAULT_SPOT_SETTINGS.spotFeeRatePct, 0.10);

  const mktOrder = submitManualPaperOrder({
    request: {
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'MARKET',
      marginMode: 'ISOLATED',
      leverage: 5,
      marginUsd: 200, // $1,000 notional
      reduceOnly: false,
      timeInForce: 'GTC',
      stopLoss: 98,
      tp1: 103,
      tp2: 105,
      tp3: 108,
    },
    existingTrades: [],
    livePrice: 100,
    bestBid: 99.95,
    bestAsk: 100.05,
    settings: DEFAULT_FUTURES_SETTINGS,
    availableBalanceUsd: 10_000,
    now: 1_710_000_000_000,
  });
  assert.equal(mktOrder.feedback.ok, true);
  let trade = mktOrder.updatedTrades[0];
  // Filled at Best Ask (100.05) * (1 + 0.0002 slippage) = 100.07001
  assert.ok(Math.abs(trade.avgEntryPrice - 100.05 * 1.0002) < 1e-6);
  // Futures Taker fee 0.05% on $1,000 = $0.50
  assert.ok(Math.abs(trade.feesPaidUsd - 0.5) < 1e-6);

  // Stop-Loss hit when Best Bid drops to 98.00 -> exits at 98.00 * (1 - 0.0002) = 97.9804 + 0.05% Taker fee
  trade = evaluatePaperTradeTick(
    trade,
    98.02,
    1_710_000_010_000,
    DEFAULT_FUTURES_SETTINGS,
    0,
    { bid: 98.0, ask: 98.04 }
  );
  assert.equal(trade.status, 'CLOSED_LOSS');
  assert.ok(Math.abs((trade.exitPrice ?? 0) - 98.0 * 0.9998) < 1e-6);

  // 3. MIN_NOTIONAL Guard for $100 small-capital accounts
  const subMinPrimary = validateBinanceMinNotional({
    marketMode: 'spot',
    totalNotionalUsd: 8,
    tpSplits: [40, 35, 25],
  });
  assert.equal(subMinPrimary.primaryOrderValid, false);
  assert.ok(subMinPrimary.blockingError?.includes('$10.00 USDT'));

  const subMinPartialTp = validateBinanceMinNotional({
    marketMode: 'futures',
    totalNotionalUsd: 15, // Primary >= $5, but 25% TP3 = $3.75 < $5.00!
    tpSplits: [40, 35, 25],
  });
  assert.equal(subMinPartialTp.primaryOrderValid, true);
  assert.equal(subMinPartialTp.hasSubMinPartialTpLeg, true);
  assert.equal(subMinPartialTp.recommendedSafeTotalUsd, 20);
  assert.ok(subMinPartialTp.warningMessage?.includes('TP3'));
});
