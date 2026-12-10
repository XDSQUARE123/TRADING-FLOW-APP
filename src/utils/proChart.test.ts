import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandleBar } from '../types/market';
import { intervalToSeconds, type ProChartInterval } from '../services/binanceKlines';
import {
  DEFAULT_FUTURES_SETTINGS,
  DEFAULT_SPOT_SETTINGS,
  modifyPaperTradeLevels,
  reversePaperPosition,
  submitManualPaperOrder,
} from './paperTradingEngine';
import { MONEY_MANAGEMENT_PLANS } from './moneyManagement';
import {
  computeHeikinAshi,
  computeLiveRMultiple,
  computeMeasureMetrics,
  computeProjectedPnlUsd,
  computeRrBoxMetrics,
  computeSMASeries,
  computeSupertrendSeries,
  evaluatePriceAlerts,
  formatCandleCountdown,
  snapPriceToCandleOhlc,
} from '../components/prochart/proChartMath';
import type { PriceAlertItem } from '../components/prochart/proChartTypes';

function makeCandles(closes: number[], startTime = 1_700_000_000, stepSec = 900): CandleBar[] {
  return closes.map((close, idx) => {
    const open = idx === 0 ? close * 0.995 : closes[idx - 1];
    const high = Math.max(open, close) * 1.006;
    const low = Math.min(open, close) * 0.994;
    return {
      time: startTime + idx * stepSec,
      open,
      high,
      low,
      close,
      volume: 1000 + idx * 50,
    };
  });
}

test('All 11 Pro Superchart timeframes map to exact second durations', () => {
  const expected: Record<ProChartInterval, number> = {
    '1m': 60,
    '3m': 180,
    '5m': 300,
    '15m': 900,
    '30m': 1800,
    '1h': 3600,
    '2h': 7200,
    '4h': 14400,
    '12h': 43200,
    '1d': 86400,
    '1w': 604800,
  };
  for (const [tf, sec] of Object.entries(expected)) {
    assert.equal(intervalToSeconds(tf as ProChartInterval), sec);
  }
});

test('Heikin Ashi calculation matches exact HA OHLC definition', () => {
  const raw: CandleBar[] = [
    { time: 1000, open: 100, high: 110, low: 95, close: 105, volume: 100 },
    { time: 1900, open: 105, high: 120, low: 102, close: 115, volume: 120 },
  ];
  const ha = computeHeikinAshi(raw);
  assert.equal(ha.length, 2);

  // Bar 0: HA_Close = (100+110+95+105)/4 = 102.5, HA_Open = (100+105)/2 = 102.5
  assert.equal(ha[0].close, 102.5);
  assert.equal(ha[0].open, 102.5);
  assert.equal(ha[0].high, 110);
  assert.equal(ha[0].low, 95);

  // Bar 1: HA_Open = (102.5 + 102.5)/2 = 102.5, HA_Close = (105+120+102+115)/4 = 110.5
  assert.equal(ha[1].open, 102.5);
  assert.equal(ha[1].close, 110.5);
  assert.equal(ha[1].high, 120);
  assert.equal(ha[1].low, 102);
});

test('SMA and Supertrend series compute accurately and flip direction on trend reversal', () => {
  const uptrendThenDump = [
    100, 101, 102, 103, 104, 105, 106, 108, 110, 112, 114, 116, 118, 120, 122,
    124, 125, 126, 120, 112, 104, 98, 92, 88, 84,
  ];
  const candles = makeCandles(uptrendThenDump);

  const sma5 = computeSMASeries(candles, 5);
  assert.equal(sma5.length, candles.length - 4);
  assert.equal(sma5[0].value, (100 + 101 + 102 + 103 + 104) / 5);

  const st = computeSupertrendSeries(candles, 10, 2);
  assert.ok(st.length > 5);
  assert.equal(st[2].direction, 'UP');
  assert.equal(st[st.length - 1].direction, 'DOWN');
});

test('Magnet Mode snaps cursor price to nearest candle OHLC level', () => {
  const bar: CandleBar = {
    time: 1000,
    open: 100,
    high: 112,
    low: 94,
    close: 108,
    volume: 500,
  };
  assert.equal(snapPriceToCandleOhlc(111.2, bar), 112);
  assert.equal(snapPriceToCandleOhlc(95.1, bar), 94);
  assert.equal(snapPriceToCandleOhlc(107.4, bar), 108);
  assert.equal(snapPriceToCandleOhlc(100.3, bar), 100);
});

test('Position R:R Box computes exact % move, R:R ratio, and Money Plan sizing', () => {
  const futMetrics = computeRrBoxMetrics({
    side: 'LONG',
    entryPrice: 100,
    stopLoss: 98,
    takeProfit: 106,
    equityUsd: 10_000,
    availableBalanceUsd: 10_000,
    settings: { ...DEFAULT_FUTURES_SETTINGS, leverage: 5 },
    activePlan: MONEY_MANAGEMENT_PLANS.PLAN_B, // 1.5% risk = $150 risk
    marketMode: 'futures',
  });

  assert.ok(Math.abs(futMetrics.riskPct - 2) < 1e-6);
  assert.ok(Math.abs(futMetrics.rewardPct - 6) < 1e-6);
  assert.ok(Math.abs(futMetrics.rrRatio - 3) < 1e-6);
  assert.ok(Math.abs(futMetrics.dollarRiskUsd - 150) < 1);
  assert.equal(futMetrics.leverage, 5);

  const spotMetrics = computeRrBoxMetrics({
    side: 'LONG',
    entryPrice: 100,
    stopLoss: 98,
    takeProfit: 104,
    equityUsd: 10_000,
    availableBalanceUsd: 10_000,
    settings: DEFAULT_SPOT_SETTINGS,
    activePlan: MONEY_MANAGEMENT_PLANS.PLAN_B,
    marketMode: 'spot',
  });
  assert.equal(spotMetrics.leverage, 1);
  assert.ok(Math.abs(spotMetrics.rrRatio - 2) < 1e-6);
});

test('Measure tool and candle countdown timer format accurately', () => {
  const m = computeMeasureMetrics(
    { time: 1_700_000_000, price: 100 },
    { time: 1_700_000_000 + 900 * 12, price: 105 },
    900
  );
  assert.equal(m.priceDelta, 5);
  assert.equal(m.priceDeltaPct, 5);
  assert.equal(m.barCount, 12);
  assert.equal(m.elapsedLabel, '3h');

  assert.equal(formatCandleCountdown(100_000 + 125_000, 100_000), '02:05');
  assert.equal(formatCandleCountdown(100_000 + 3_665_000, 100_000), '01:01:05');
  assert.equal(formatCandleCountdown(100_000 + 90_000_000, 100_000), '1d 01h');
});

test('Price alerts trigger once when live price crosses target level', () => {
  const alerts: PriceAlertItem[] = [
    {
      id: 'al-1',
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      price: 70_000,
      condition: 'CROSS_ABOVE',
      triggered: false,
      createdAt: 1000,
    },
    {
      id: 'al-2',
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      price: 68_000,
      condition: 'CROSS_BELOW',
      triggered: false,
      createdAt: 1000,
    },
  ];

  const r1 = evaluatePriceAlerts(alerts, 69_900, 70_050, 2000);
  assert.equal(r1.triggered.length, 1);
  assert.equal(r1.triggered[0].id, 'al-1');
  assert.equal(r1.nextAlerts[0].triggered, true);
  assert.equal(r1.nextAlerts[1].triggered, false);

  // Subsequent tick should NOT re-fire already triggered alert
  const r2 = evaluatePriceAlerts(r1.nextAlerts, 70_050, 70_200, 3000);
  assert.equal(r2.triggered.length, 0);
});

test('modifyPaperTradeLevels updates dragged SL/TP/Limit Entry and rejects invalid inverted TPs', () => {
  const res = submitManualPaperOrder({
    request: {
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'LIMIT',
      marginMode: 'ISOLATED',
      leverage: 5,
      marginUsd: 500,
      limitPrice: 60_000,
      stopLoss: 59_000,
      tp1: 61_500,
      tp2: 63_000,
      tp3: 65_000,
      reduceOnly: false,
      timeInForce: 'GTC',
    },
    existingTrades: [],
    livePrice: 61_000,
    settings: DEFAULT_FUTURES_SETTINGS,
    availableBalanceUsd: 10_000,
    now: 10_000,
  });

  assert.equal(res.feedback.ok, true);
  const pending = res.updatedTrades[0];
  assert.equal(pending.status, 'PENDING_LIMIT');

  // Drag pending limit entry down to 59,800 and TP1 to 62,000
  const modOk = modifyPaperTradeLevels(pending, {
    entryPrice: 59_800,
    stopLoss: 58_800,
    tp1: 62_000,
  });
  assert.equal(modOk.ok, true);
  assert.equal(modOk.trade.entryPrice, 59_800);
  assert.equal(modOk.trade.currentStopLoss, 58_800);
  assert.equal(modOk.trade.tp1, 62_000);

  // Reject inverted LONG TP1 below entry
  const modBad = modifyPaperTradeLevels(modOk.trade, { tp1: 58_000 });
  assert.equal(modBad.ok, false);
});

test('reversePaperPosition reverses Futures positions and strictly blocks Spot reversals', () => {
  // 1. Futures LONG -> Reverse -> closes LONG and opens Futures SHORT
  const openFut = submitManualPaperOrder({
    request: {
      symbol: 'ETHUSDT',
      marketMode: 'futures',
      direction: 'LONG',
      orderType: 'MARKET',
      marginMode: 'ISOLATED',
      leverage: 5,
      marginUsd: 400,
      reduceOnly: false,
      timeInForce: 'GTC',
    },
    existingTrades: [],
    livePrice: 3000,
    settings: DEFAULT_FUTURES_SETTINGS,
    availableBalanceUsd: 10_000,
    now: 20_000,
  });
  assert.equal(openFut.feedback.ok, true);
  const futLong = openFut.updatedTrades[0];

  // Verify projected PnL & R-multiple helpers on active trade
  assert.ok(computeProjectedPnlUsd(futLong, 3100) > 0);
  assert.ok(computeLiveRMultiple(futLong, 3100) > 0);

  const reversed = reversePaperPosition({
    tradeId: futLong.id,
    existingTrades: openFut.updatedTrades,
    livePrice: 3050,
    settings: DEFAULT_FUTURES_SETTINGS,
    availableBalanceUsd: 9600,
    now: 25_000,
  });
  assert.equal(reversed.feedback.ok, true);
  assert.equal(reversed.updatedTrades.length, 2);
  assert.equal(reversed.updatedTrades[0].direction, 'SHORT');
  assert.equal(reversed.updatedTrades[0].status, 'ACTIVE');
  assert.equal(reversed.updatedTrades[1].status, 'CLOSED_MANUAL');
  assert.equal(reversed.updatedTrades[1].exitReason, 'REVERSED POSITION');

  // 2. Spot LONG -> Reverse -> strictly rejected!
  const openSpot = submitManualPaperOrder({
    request: {
      symbol: 'SOLUSDT',
      marketMode: 'spot',
      direction: 'LONG',
      orderType: 'MARKET',
      marginMode: 'ISOLATED',
      leverage: 1,
      marginUsd: 300,
      reduceOnly: false,
      timeInForce: 'GTC',
    },
    existingTrades: [],
    livePrice: 150,
    settings: DEFAULT_SPOT_SETTINGS,
    availableBalanceUsd: 10_000,
    now: 30_000,
  });
  assert.equal(openSpot.feedback.ok, true);
  const spotLong = openSpot.updatedTrades[0];

  const spotRev = reversePaperPosition({
    tradeId: spotLong.id,
    existingTrades: openSpot.updatedTrades,
    livePrice: 152,
    settings: DEFAULT_SPOT_SETTINGS,
    availableBalanceUsd: 9700,
    now: 35_000,
  });
  assert.equal(spotRev.feedback.ok, false);
  assert.match(spotRev.feedback.title, /Spot Reverse Unsupported/i);
});
