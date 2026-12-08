import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandleBar, FullTradeSignal, OrderBookSnapshot, PaperPortfolioSettings } from '../types/market';
import {
  computeATR,
  generateCoinTradeSignals,
  validateTradeLevels,
} from './tradeSignalEngine';
import {
  cancelPendingPaperTrade,
  canEnrollSignal,
  computePortfolioStats,
  createPaperTradeFromSignal,
  DEFAULT_PAPER_SETTINGS,
  evaluatePaperTradeTick,
  exportTradesToCsv,
  manualClosePaperTrade,
  reconcileTradeWithCandles,
} from './paperTradingEngine';

function makeCandles(count: number, startPrice: number, driftPerBar: number): CandleBar[] {
  const bars: CandleBar[] = [];
  let p = startPrice;
  const baseTime = 1_710_000_000;
  for (let i = 0; i < count; i++) {
    const open = p;
    const wave = Math.sin(i * 0.45) * startPrice * 0.003;
    const close = Math.max(1, open + driftPerBar + wave);
    const high = Math.max(open, close) + startPrice * 0.0025;
    const low = Math.max(0.5, Math.min(open, close) - startPrice * 0.0025);
    bars.push({
      time: baseTime + i * 300,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 7) * 25 + (i === count - 1 ? 260 : 0),
    });
    p = close;
  }
  return bars;
}

function makeSampleSignal(overrides: Partial<FullTradeSignal> = {}): FullTradeSignal {
  const now = 1_710_100_000_000;
  return {
    id: 'BTCUSDT-spot-SCALP-LONG-1',
    symbol: 'BTCUSDT',
    baseAsset: 'BTC',
    marketMode: 'spot',
    direction: 'LONG',
    style: 'SCALP',
    timeframeLabel: '5m',
    confidencePct: 82,
    referencePrice: 100.5,
    entryPrice: 100,
    stopLoss: 99,
    tp1: 101.5,
    tp2: 102.5,
    tp3: 104,
    riskPct: 1,
    tp1Pct: 1.5,
    tp2Pct: 2.5,
    tp3Pct: 4,
    riskRewardRatio: 2.475,
    reasoning: ['Strong bid wall', 'EMA 9/21 bullish alignment'],
    createdAt: now,
    expiresAt: now + 20 * 60_000,
    recommendedLeverage: 10,
    recommendedMarginMode: 'ISOLATED',
    suggestedOrderType: 'POST_ONLY',
    suggestedOrderLabel: 'POST-ONLY LIMIT',
    trailingStopSuggestion: {
      triggerAfter: 'TP1',
      callbackRatePct: 0.55,
      label: 'Trail 0.55% callback after TP1',
    },
    tp1RoePct: 15,
    tp2RoePct: 25,
    tp3RoePct: 40,
    estimatedLiqPrice: 90.4,
    ...overrides,
  };
}

test('validateTradeLevels enforces strict LONG and SHORT ordering', () => {
  const validLong = validateTradeLevels('LONG', 100, 99, 101.5, 102.5, 104);
  assert.equal(validLong.valid, true);
  assert.ok(validLong.riskPct > 0.99 && validLong.riskPct < 1.01);
  assert.ok(validLong.riskRewardRatio > 2.4);

  // Invalid LONG (SL above entry)
  assert.equal(validateTradeLevels('LONG', 100, 101, 102, 103, 104).valid, false);
  // Invalid LONG (TP2 below TP1)
  assert.equal(validateTradeLevels('LONG', 100, 99, 103, 102, 104).valid, false);

  const validShort = validateTradeLevels('SHORT', 100, 101, 98.5, 97.5, 96);
  assert.equal(validShort.valid, true);
  assert.ok(validShort.riskRewardRatio > 2.4);

  // Invalid SHORT (SL below entry)
  assert.equal(validateTradeLevels('SHORT', 100, 99, 98, 97, 96).valid, false);
});

test('generateCoinTradeSignals produces mathematically valid setups across all 4 styles', () => {
  const candles5m = makeCandles(90, 50_000, 15);
  const candles15m = makeCandles(90, 49_500, 22);
  const candles1h = makeCandles(120, 48_000, 28);
  const candles4h = makeCandles(120, 45_000, 45);
  const livePrice = candles5m[candles5m.length - 1].close;

  assert.ok(computeATR(candles5m, 14) > 0);

  const mockOrderBook: OrderBookSnapshot = {
    symbol: 'BTCUSDT',
    bids: [],
    asks: [],
    bestBid: livePrice - 1,
    bestAsk: livePrice + 1,
    midPrice: livePrice,
    spreadUsd: 2,
    spreadBps: 0.4,
    totalBidUsd: 2_800_000,
    totalAskUsd: 1_100_000,
    bidPressurePct: 71.8,
    askPressurePct: 28.2,
    avgLevelUsd: 90_000,
    whaleWalls: [
      {
        id: 'w1',
        side: 'bid',
        price: livePrice * 0.997,
        qty: 12,
        notionalUsd: 620_000,
        multipleOfAvg: 6.8,
        firstSeenAt: Date.now() - 30_000,
        ageSec: 30,
      },
    ],
    updatedAt: Date.now(),
  };

  const signals = generateCoinTradeSignals({
    symbol: 'BTCUSDT',
    marketMode: 'spot',
    candles5m,
    candles15m,
    candles1h,
    candles4h,
    orderBook: mockOrderBook,
    aggressorFlow: {
      symbol: 'BTCUSDT',
      trades: [],
      buyVolumeUsd: 800_000,
      sellVolumeUsd: 300_000,
      cvdUsd: 500_000,
      buyRatioPct: 72.7,
      tradeCount: 150,
      cvdSeries: [100_000, 300_000, 500_000],
    },
    livePrice,
  });

  assert.equal(signals.length, 4);
  const styles = new Set(signals.map((s) => s.style));
  assert.deepEqual(styles, new Set(['SCALP', 'INTRADAY', 'BREAKOUT', 'SWING']));

  for (const sig of signals) {
    if (sig.isBearishWarning) {
      assert.equal(sig.marketMode, 'spot');
      assert.equal(sig.recommendedLeverage, 1);
      assert.equal(sig.estimatedLiqPrice, 0);
    } else {
      const check = validateTradeLevels(
        sig.direction,
        sig.entryPrice,
        sig.stopLoss,
        sig.tp1,
        sig.tp2,
        sig.tp3
      );
      assert.equal(check.valid, true, `Signal ${sig.style} failed level validation`);
    }
    assert.ok(sig.expiresAt > sig.createdAt);
  }
});

test('paper trade PENDING_LIMIT fills strictly at/below entry for LONG and expires past window', () => {
  const settings: PaperPortfolioSettings = {
    ...DEFAULT_PAPER_SETTINGS,
    sizingMode: 'fixed',
    leverage: 2,
    fixedMarginUsd: 500,
    makerFeeRatePct: 0.04,
    takerFeeRatePct: 0.04,
    feeRatePct: 0.04,
  };
  const sig = makeSampleSignal({ marketMode: 'futures' });
  const trade = createPaperTradeFromSignal(sig, settings, 10_000);

  assert.equal(trade.status, 'PENDING_LIMIT');
  assert.equal(trade.notionalUsd, 1000);
  assert.equal(trade.initialQty, 10);

  // Price above entry does not fill
  const stillPending = evaluatePaperTradeTick(trade, 100.4, sig.createdAt + 10_000, settings);
  assert.equal(stillPending.status, 'PENDING_LIMIT');

  // Past expiry window -> EXPIRED with 0 PnL
  const expired = evaluatePaperTradeTick(trade, 100.4, sig.expiresAt + 1_000, settings);
  assert.equal(expired.status, 'EXPIRED');
  assert.equal(expired.realizedPnlUsd, 0);

  // Price <= entry fills accurately and deducts maker entry fee
  const filled = evaluatePaperTradeTick(trade, 99.95, sig.createdAt + 20_000, settings);
  assert.equal(filled.status, 'ACTIVE');
  assert.ok(filled.feesPaidUsd > 0.39 && filled.feesPaidUsd < 0.41);
  assert.ok(filled.realizedPnlUsd < 0); // entry fee booked
});

test('TP1 partial close (40%) triggers Auto-Breakeven and subsequent SL resolves as profitable CLOSED_BE', () => {
  const settings: PaperPortfolioSettings = {
    ...DEFAULT_PAPER_SETTINGS,
    sizingMode: 'fixed',
    leverage: 1,
    fixedMarginUsd: 1000,
    makerFeeRatePct: 0.04,
    takerFeeRatePct: 0.04,
    feeRatePct: 0.04,
    spotFeeRatePct: 0.04,
    autoBreakevenOnTp1: true,
  };
  const sig = makeSampleSignal();
  let trade = createPaperTradeFromSignal(sig, settings, 10_000);

  // Fill entry at 100
  trade = evaluatePaperTradeTick(trade, 100, sig.createdAt + 5_000, settings);
  assert.equal(trade.status, 'ACTIVE');

  // Hit TP1 at 101.5 -> closes 40% (4 units * +1.5 = +$6.00 gross) and moves SL to 100
  trade = evaluatePaperTradeTick(trade, 101.6, sig.createdAt + 30_000, settings);
  assert.equal(trade.status, 'TP1_HIT');
  assert.equal(trade.tp1Hit, true);
  assert.equal(trade.remainingPct, 60);
  assert.equal(trade.currentStopLoss, 100);
  assert.equal(trade.autoBreakevenTriggered, true);

  // Price reverses to 100 -> stops remaining 60% at breakeven entry, keeping net positive PnL!
  trade = evaluatePaperTradeTick(trade, 99.9, sig.createdAt + 60_000, settings);
  assert.equal(trade.status, 'CLOSED_BE');
  assert.equal(trade.exitReason, 'TP1 + BE');
  assert.equal(trade.remainingPct, 0);
  assert.ok(trade.realizedPnlUsd > 5.0, `Expected net profit > $5, got ${trade.realizedPnlUsd}`);
});

test('Full TP1 -> TP2 -> TP3 win lifecycle and SHORT candle reconciliation', () => {
  const settings: PaperPortfolioSettings = {
    ...DEFAULT_PAPER_SETTINGS,
    sizingMode: 'fixed',
    leverage: 2,
    fixedMarginUsd: 500,
    makerFeeRatePct: 0.04,
    takerFeeRatePct: 0.04,
    feeRatePct: 0.04,
  };
  const sig = makeSampleSignal({ marketMode: 'futures' });
  let trade = createPaperTradeFromSignal(sig, settings, 10_000);

  trade = evaluatePaperTradeTick(trade, 100, sig.createdAt + 1_000, settings);
  trade = evaluatePaperTradeTick(trade, 101.5, sig.createdAt + 2_000, settings);
  trade = evaluatePaperTradeTick(trade, 102.5, sig.createdAt + 3_000, settings);
  assert.equal(trade.status, 'TP2_HIT');
  assert.equal(trade.remainingPct, 25);

  trade = evaluatePaperTradeTick(trade, 104.2, sig.createdAt + 4_000, settings);
  assert.equal(trade.status, 'CLOSED_WIN');
  assert.equal(trade.exitReason, 'FULL TP3');
  // Gross: 4*1.5 + 3.5*2.5 + 2.5*4 = 6 + 8.75 + 10 = 24.75 minus ~0.81 fees = ~23.94
  assert.ok(trade.realizedPnlUsd > 23.5 && trade.realizedPnlUsd < 24.2);

  // Offline candle reconciliation for a SHORT trade
  const shortSig = makeSampleSignal({
    id: 'ETHUSDT-futures-BREAKOUT-SHORT-1',
    symbol: 'ETHUSDT',
    baseAsset: 'ETH',
    direction: 'SHORT',
    style: 'BREAKOUT',
    entryPrice: 2000,
    stopLoss: 2020,
    tp1: 1970,
    tp2: 1950,
    tp3: 1920,
  });
  const shortTrade = createPaperTradeFromSignal(shortSig, settings, 10_000);
  const t0Sec = Math.floor(shortSig.createdAt / 1000);
  const offlineCandles: CandleBar[] = [
    { time: t0Sec + 60, open: 1995, high: 2005, low: 1990, close: 1992, volume: 100 }, // fills SHORT at 2000
    { time: t0Sec + 120, open: 1992, high: 1995, low: 1915, close: 1925, volume: 220 }, // sweeps TP1/TP2/TP3
  ];
  const reconciled = reconcileTradeWithCandles(shortTrade, offlineCandles, settings);
  assert.equal(reconciled.status, 'CLOSED_WIN');
  assert.equal(reconciled.exitReason, 'FULL TP3');
  assert.ok(reconciled.realizedPnlUsd > 0);
});

test('Portfolio stats exclude EXPIRED/CANCELED from Win Rate, enforce dedupe, and export valid CSV', () => {
  const settings: PaperPortfolioSettings = {
    ...DEFAULT_PAPER_SETTINGS,
    sizingMode: 'fixed',
    startingBalance: 10_000,
    leverage: 1,
    fixedMarginUsd: 1000,
    makerFeeRatePct: 0.04,
    takerFeeRatePct: 0.04,
    feeRatePct: 0.04,
  };

  const s1 = makeSampleSignal({ id: 'sig-win', style: 'SCALP' });
  const s2 = makeSampleSignal({ id: 'sig-loss', symbol: 'ETHUSDT', baseAsset: 'ETH', style: 'INTRADAY' });
  const s3 = makeSampleSignal({ id: 'sig-exp', symbol: 'SOLUSDT', baseAsset: 'SOL', style: 'BREAKOUT' });
  const s4 = makeSampleSignal({ id: 'sig-can', symbol: 'XRPUSDT', baseAsset: 'XRP', style: 'SWING' });

  let tWin = createPaperTradeFromSignal(s1, settings, 10_000);
  // Deduplication check while tWin is still open
  assert.equal(canEnrollSignal([tWin], { ...s1, id: 'sig-win-dup' }), false);

  tWin = evaluatePaperTradeTick(tWin, 100, s1.createdAt + 1000, settings);
  tWin = evaluatePaperTradeTick(tWin, 104.5, s1.createdAt + 2000, settings);

  let tLoss = createPaperTradeFromSignal(s2, settings, 10_000);
  tLoss = evaluatePaperTradeTick(tLoss, 100, s2.createdAt + 1000, settings);
  tLoss = evaluatePaperTradeTick(tLoss, 98.5, s2.createdAt + 2000, settings);

  let tExp = createPaperTradeFromSignal(s3, settings, 10_000);
  tExp = evaluatePaperTradeTick(tExp, 101, s3.expiresAt + 5000, settings);

  let tCan = createPaperTradeFromSignal(s4, settings, 10_000);
  tCan = cancelPendingPaperTrade(tCan, s4.createdAt + 5000);

  let tManual = createPaperTradeFromSignal(
    makeSampleSignal({ id: 'sig-man', symbol: 'BNBUSDT', baseAsset: 'BNB', style: 'SCALP' }),
    settings,
    10_000
  );
  tManual = evaluatePaperTradeTick(tManual, 100, s1.createdAt + 1000, settings);
  tManual = manualClosePaperTrade(tManual, 102, s1.createdAt + 5000, settings);

  const stats = computePortfolioStats([tWin, tLoss, tExp, tCan, tManual], settings);
  assert.equal(stats.wins, 2); // tWin + tManual (+PnL)
  assert.equal(stats.losses, 1);
  assert.equal(stats.expiredCount, 2); // tExp + tCan
  assert.ok(Math.abs(stats.winRatePct - (2 / 3) * 100) < 0.01);
  assert.ok(stats.profitFactor > 2);
  assert.equal(stats.byStyle.length, 4);
  assert.ok(stats.equityCurve.length >= 4);

  const csv = exportTradesToCsv([tWin, tLoss]);
  assert.ok(csv.startsWith('Trade ID,Symbol,Market,Order Type,Margin Mode,Direction,Style,Status'));
  assert.ok(csv.includes('BTCUSDT'));
  assert.ok(csv.includes('FULL TP3'));
});
