import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CandleBar, FullTradeSignal, PricePoint } from '../types/market';
import {
  compute24hChangePct,
  ROLLING_1M_TARGET_MS,
  ROLLING_BUFFER_RETENTION_MS,
  ROLLING_MIN_ANCHOR_AGE_MS,
  updateRollingHistory,
} from './scannerEngine';
import {
  classifyMarketRegime,
  computeADXSeries,
  computeStochRSISeries,
} from './technicalIndicators';
import { classifyFuturesDerivatives } from '../services/binanceDerivatives';
import {
  applyInstitutionalAPlusGate,
  buildStrategyBlueprint,
  evaluateBtcAlignment,
  evaluateBtcMacroBias,
} from './tradeSignalEngine';
import { canEnrollSignal, DEFAULT_FUTURES_SETTINGS } from './paperTradingEngine';
import {
  computeMinRequiredCandles,
  computeStrategyMetricSnapshots,
  createBlankStrategyConfig,
  evaluateStrategyOnSymbolWithDiagnostics,
  validateStrategyConfigJson,
} from './strategyEngine';

function buildCandles(
  closes: number[],
  options?: { intervalSec?: number; spreadPct?: number; volumeFn?: (idx: number) => number; startTimeSec?: number }
): CandleBar[] {
  const intervalSec = options?.intervalSec ?? 900; // 15m
  const spreadPct = options?.spreadPct ?? 0.004;
  const startTimeSec = options?.startTimeSec ?? 1_700_000_000;
  return closes.map((close, idx) => {
    const prev = idx > 0 ? closes[idx - 1] : close * 0.999;
    const open = prev;
    const high = Math.max(open, close) * (1 + spreadPct);
    const low = Math.min(open, close) * (1 - spreadPct);
    const volume = options?.volumeFn ? options.volumeFn(idx) : 1000;
    return {
      time: startTimeSec + idx * intervalSec,
      open,
      high,
      low,
      close,
      volume,
    };
  });
}

function makeMockSignal(overrides?: Partial<FullTradeSignal>): FullTradeSignal {
  const now = Date.now();
  return {
    id: 'sig-test-1',
    symbol: 'SOLUSDT',
    baseAsset: 'SOL',
    marketMode: 'futures',
    direction: 'LONG',
    style: 'BREAKOUT',
    timeframeLabel: '15m',
    confidencePct: 76,
    referencePrice: 150,
    entryPrice: 149.5,
    stopLoss: 146.5,
    tp1: 154,
    tp2: 157,
    tp3: 161,
    riskPct: 2.0,
    tp1Pct: 3.0,
    tp2Pct: 5.0,
    tp3Pct: 7.7,
    riskRewardRatio: 2.4,
    reasoning: ['Test breakout setup', 'Test confirmation'],
    createdAt: now,
    expiresAt: now + 3_600_000,
    recommendedLeverage: 5,
    recommendedMarginMode: 'ISOLATED',
    suggestedOrderType: 'LIMIT',
    suggestedOrderLabel: 'LIMIT',
    trailingStopSuggestion: { triggerAfter: 'TP1', callbackRatePct: 0.6, label: 'Trail 0.6%' },
    tp1RoePct: 15,
    tp2RoePct: 25,
    tp3RoePct: 38.5,
    estimatedLiqPrice: 120,
    ...overrides,
  };
}

describe('Part 1: Opportunity Radar 1m % and 24h % calculations', () => {
  it('computes 24h % directly from live close and open24h even when WS P field is absent', () => {
    const pct = compute24hChangePct(105, 100, undefined, 0);
    assert.ok(Math.abs(pct - 5.0) < 1e-9);

    const negPct = compute24hChangePct(94, 100, null, 2.5);
    assert.ok(Math.abs(negPct - -6.0) < 1e-9);

    // Falls back to exchange rawPercentField when open24h is missing/zero
    const rawFallback = compute24hChangePct(100, 0, '-3.45', 0);
    assert.ok(Math.abs(rawFallback - -3.45) < 1e-9);

    // Falls back to previous percentage when both open24h and P are absent
    const prevFallback = compute24hChangePct(100, 0, undefined, 1.85);
    assert.ok(Math.abs(prevFallback - 1.85) < 1e-9);
  });

  it('maintains 75s rolling buffer and computes non-zero 1m % after 5s and ~60s', () => {
    const opts = {
      retentionMs: ROLLING_BUFFER_RETENTION_MS,
      targetWindowMs: ROLLING_1M_TARGET_MS,
      minAnchorAgeMs: ROLLING_MIN_ANCHOR_AGE_MS,
    };

    const t0 = 1_700_000_000_000;
    let hist: PricePoint[] = [];

    // Initial tick
    let res = updateRollingHistory(hist, t0, 100, 10_000_000, opts);
    hist = res.history;
    assert.equal(res.change1mPct, 0);

    // 2s later (< 5s minAnchorAgeMs): stays 0
    res = updateRollingHistory(hist, t0 + 2_000, 101, 10_001_000, opts);
    hist = res.history;
    assert.equal(res.change1mPct, 0);

    // 6s later (>= 5s): immediately uses earliest buffered tick instead of sticking at 0.00%
    res = updateRollingHistory(hist, t0 + 6_000, 102, 10_005_000, opts);
    hist = res.history;
    assert.ok(Math.abs(res.change1mPct - 2.0) < 1e-9);

    // Push ticks at 30s and 60s and 70s
    res = updateRollingHistory(hist, t0 + 30_000, 104, 10_020_000, opts);
    hist = res.history;
    res = updateRollingHistory(hist, t0 + 60_000, 105, 10_040_000, opts);
    hist = res.history;
    assert.ok(Math.abs(res.change1mPct - 5.0) < 1e-9);

    // At 70s, 75s buffer still retains t0, and targetWindowMs=60s picks the tick closest to t0+10s (which is t0+6s @ 102)
    res = updateRollingHistory(hist, t0 + 70_000, 107.1, 10_050_000, opts);
    hist = res.history;
    assert.equal(hist[0].ts, t0);
    const expectedPct = ((107.1 - 102) / 102) * 100;
    assert.ok(Math.abs(res.change1mPct - expectedPct) < 1e-9);

    // At 80s, t0 is pruned (> 75s retention)
    res = updateRollingHistory(hist, t0 + 80_000, 108, 10_060_000, opts);
    assert.ok(res.history.every((p) => p.ts >= t0 + 5_000));
  });
});

describe('Part 2: Institutional A+ Accuracy Engine (ADX Regime, BTC Guard, OI/Funding, Strict Gate)', () => {
  it('computes Wilder ADX(14) and classifies TRENDING_UP, TRENDING_DOWN, and RANGING_CHOP', () => {
    const upCloses = Array.from({ length: 65 }, (_, i) => 100 + i * 1.6);
    const upCandles = buildCandles(upCloses, { spreadPct: 0.003 });
    const upAdx = computeADXSeries(upCandles, 14);
    assert.ok(upAdx.length > 0);
    const lastUp = upAdx[upAdx.length - 1];
    assert.ok(lastUp.adx >= 30, `Expected strong uptrend ADX >= 30, got ${lastUp.adx}`);
    assert.ok(lastUp.plusDi > lastUp.minusDi);
    const upRegime = classifyMarketRegime(upCandles);
    assert.equal(upRegime.regime, 'TRENDING_UP');

    const downCloses = Array.from({ length: 65 }, (_, i) => 220 - i * 1.8);
    const downCandles = buildCandles(downCloses, { spreadPct: 0.003 });
    const downRegime = classifyMarketRegime(downCandles);
    assert.equal(downRegime.regime, 'TRENDING_DOWN');
    assert.ok(downRegime.minusDi > downRegime.plusDi);

    // Realistic sideways chop with alternating higher/lower wicks produces ADX < 20
    const chopCloses = Array.from(
      { length: 90 },
      (_, i) => 100 + Math.sin(i * 1.15) * 2.2 + Math.cos(i * 0.65) * 1.1
    );
    const chopCandles = buildCandles(chopCloses, { spreadPct: 0.008 });
    const chopRegime = classifyMarketRegime(chopCandles);
    assert.ok(chopRegime.adx14 < 20, `Expected choppy ADX < 20, got ${chopRegime.adx14}`);
    assert.equal(chopRegime.regime, 'RANGING_CHOP');
  });

  it('tracks BTC macro bias and applies BTC Headwind / Tailwind guard to altcoins', () => {
    const dumpCloses = Array.from({ length: 65 }, (_, i) => (i < 55 ? 70_000 : 70_000 - (i - 54) * 350));
    const dump15m = buildCandles(dumpCloses, { intervalSec: 900 });
    const dump1h = buildCandles(dumpCloses, { intervalSec: 3600 });
    const bearBtc = evaluateBtcMacroBias(dump15m, dump1h);
    assert.equal(bearBtc.bias, 'BEARISH');
    assert.equal(bearBtc.isDumping, true);

    const altLong = evaluateBtcAlignment('SOLUSDT', 'LONG', bearBtc);
    assert.equal(altLong.status, 'HEADWIND');
    assert.equal(altLong.blocked, true);
    assert.equal(altLong.badgeLabel, 'BTC Headwind');

    const altShort = evaluateBtcAlignment('SOLUSDT', 'SHORT', bearBtc);
    assert.equal(altShort.status, 'TAILWIND');
    assert.equal(altShort.blocked, false);
    assert.equal(altShort.badgeLabel, 'BTC Tailwind');

    const btcSelf = evaluateBtcAlignment('BTCUSDT', 'LONG', bearBtc);
    assert.equal(btcSelf.status, 'BTC_SELF');
    assert.equal(btcSelf.blocked, false);
  });

  it('classifies Futures OI + Funding Rate scenarios accurately', () => {
    assert.equal(
      classifyFuturesDerivatives({
        fundingRatePct: 0.06,
        oiDelta15mPct: 1.0,
        oiDelta1hPct: 2.0,
        priceDelta1hPct: 1.5,
      }).classification,
      'CROWDED_LONGS'
    );
    assert.equal(
      classifyFuturesDerivatives({
        fundingRatePct: -0.055,
        oiDelta15mPct: 0.5,
        oiDelta1hPct: 1.0,
        priceDelta1hPct: -1.2,
      }).classification,
      'CROWDED_SHORTS'
    );
    assert.equal(
      classifyFuturesDerivatives({
        fundingRatePct: 0.01,
        oiDelta15mPct: 0.8,
        oiDelta1hPct: 1.4,
        priceDelta1hPct: 1.2,
      }).classification,
      'STRONG_TREND'
    );
    assert.equal(
      classifyFuturesDerivatives({
        fundingRatePct: 0.01,
        oiDelta15mPct: -0.9,
        oiDelta1hPct: -1.5,
        priceDelta1hPct: 1.4,
      }).classification,
      'SHORT_SQUEEZE_WEAK'
    );
  });

  it('blocks choppy / counter-trend / headwind setups as WAIT cards and keeps Spot isolated from derivatives', () => {
    const chopCloses = Array.from(
      { length: 90 },
      (_, i) => 150 + Math.sin(i * 1.15) * 2.5 + Math.cos(i * 0.65) * 1.2
    );
    const chopCandles = buildCandles(chopCloses, {
      spreadPct: 0.008,
      volumeFn: (i) => (i === 89 ? 500 : 1000), // 0.5x thin volume
    });

    const gatedChop = applyInstitutionalAPlusGate({
      signal: makeMockSignal({ marketMode: 'futures', style: 'BREAKOUT', direction: 'LONG' }),
      candles5m: chopCandles,
      candles15m: chopCandles,
      candles1h: chopCandles,
      candles4h: chopCandles,
    });
    assert.equal(gatedChop.aPlusStatus, 'BLOCKED');
    assert.equal(gatedChop.isWaitCard, true);
    assert.ok((gatedChop.aPlusBlockReasons?.length ?? 0) >= 2);
    assert.equal(canEnrollSignal([], gatedChop, DEFAULT_FUTURES_SETTINGS), false);

    // Strong uptrend with 2x volume + BTC tailwind + Strong Trend OI passes A+ gate
    const strongUp = Array.from({ length: 80 }, (_, i) => 100 + i * 1.5);
    const strongCandles = buildCandles(strongUp, {
      spreadPct: 0.0025,
      volumeFn: (i) => (i === 79 ? 2500 : 1000),
    });
    const bullBtc = evaluateBtcMacroBias(strongCandles, strongCandles);
    const passed = applyInstitutionalAPlusGate({
      signal: makeMockSignal({ marketMode: 'futures', style: 'BREAKOUT', direction: 'LONG', confidencePct: 76 }),
      candles5m: strongCandles,
      candles15m: strongCandles,
      candles1h: strongCandles,
      candles4h: strongCandles,
      btcBias: bullBtc,
      derivatives: {
        symbol: 'SOLUSDT',
        markPrice: 218,
        indexPrice: 218,
        fundingRatePct: 0.01,
        nextFundingTime: 0,
        openInterestUsd: 500_000_000,
        openInterestContracts: 2_000_000,
        oiDelta15mPct: 1.2,
        oiDelta1hPct: 2.5,
        priceDelta1hPct: 1.8,
        classification: 'STRONG_TREND',
        label: 'STRONG TREND',
        detail: 'Price and OI rising',
        fetchedAt: Date.now(),
        isFallback: false,
      },
    });
    assert.equal(passed.aPlusStatus, 'PASSED');
    assert.equal(passed.isWaitCard, false);
    assert.ok(passed.confidencePct >= 75);
    assert.ok((passed.confluenceBreakdown?.length ?? 0) >= 5);
    assert.equal(passed.strategyBlueprint?.styleName, buildStrategyBlueprint('BREAKOUT', 'futures').styleName);

    // Counter-trend SHORT during strong uptrend (ADX >= 30) is blocked
    const counterShort = applyInstitutionalAPlusGate({
      signal: makeMockSignal({ marketMode: 'futures', style: 'INTRADAY', direction: 'SHORT', confidencePct: 80 }),
      candles5m: strongCandles,
      candles15m: strongCandles,
      candles1h: strongCandles,
      candles4h: strongCandles,
      btcBias: bullBtc,
    });
    assert.equal(counterShort.aPlusStatus, 'BLOCKED');
    assert.ok(counterShort.aPlusBlockReasons?.some((r) => r.includes('Counter-trend')));

    // Spot isolation: derivatives MUST stay null even if passed
    const spotSignal = applyInstitutionalAPlusGate({
      signal: makeMockSignal({ marketMode: 'spot', style: 'BREAKOUT', direction: 'LONG', confidencePct: 78 }),
      candles5m: strongCandles,
      candles15m: strongCandles,
      candles1h: strongCandles,
      candles4h: strongCandles,
      btcBias: bullBtc,
      derivatives: passed.derivatives,
    });
    assert.equal(spotSignal.derivatives, null);
  });
});

describe('Part 3: Strategy Arena Live Rule Monitor & Stochastic RSI (3,3,14,14)', () => {
  it('computes TradingView-accurate Stochastic RSI %K and %D within [0, 100]', () => {
    const waveCloses = Array.from(
      { length: 70 },
      (_, i) => 100 + Math.sin(i / 4) * 12 + i * 0.15
    );
    const candles = buildCandles(waveCloses);
    const series = computeStochRSISeries(candles, 14, 14, 3, 3);
    assert.ok(series.length > 10);
    for (const pt of series) {
      assert.ok(Number.isFinite(pt.k) && pt.k >= 0 && pt.k <= 100);
      assert.ok(Number.isFinite(pt.d) && pt.d >= 0 && pt.d <= 100);
    }

    // Strongly declining tail pushes %K and %D toward oversold (<= 25)
    const oversoldCloses = [
      ...Array.from({ length: 45 }, (_, i) => 100 + Math.sin(i / 3) * 8),
      ...Array.from({ length: 15 }, (_, i) => 105 - i * 2.4),
    ];
    const oversoldSeries = computeStochRSISeries(buildCandles(oversoldCloses), 14, 14, 3, 3);
    const lastOversold = oversoldSeries[oversoldSeries.length - 1];
    assert.ok(lastOversold.k <= 20, `Expected oversold StochRSI %K <= 20, got ${lastOversold.k}`);
    assert.ok(lastOversold.d <= 25, `Expected oversold StochRSI %D <= 25, got ${lastOversold.d}`);
  });

  it('validates STOCH_RSI_K and STOCH_RSI_D in JSON config and requires >= 36 warmup bars', () => {
    const base = createBlankStrategyConfig('futures');
    base.name = 'Stoch RSI Reversal Engine';
    base.longEntry = {
      logic: 'AND',
      conditions: [
        { id: 'k1', metric: 'STOCH_RSI_K', comparator: '<=', value: 20, enabled: true },
        { id: 'd1', metric: 'STOCH_RSI_D', comparator: '<=', value: 25, enabled: true },
      ],
    };

    const validation = validateStrategyConfigJson(JSON.stringify(base));
    assert.equal(validation.valid, true);
    assert.equal(validation.normalized?.longEntry.conditions[0].metric, 'STOCH_RSI_K');
    assert.equal(validation.normalized?.longEntry.conditions[1].metric, 'STOCH_RSI_D');
    assert.ok(computeMinRequiredCandles(validation.normalized!) >= 36);
  });

  it('populates Live Rule Monitor matrix during WAITING_NEXT_CLOSE while keeping New-Candle-Only gate & Spot isolation intact', () => {
    const oversoldCloses = [
      ...Array.from({ length: 45 }, (_, i) => 100 + Math.sin(i / 3) * 8),
      ...Array.from({ length: 15 }, (_, i) => 105 - i * 2.4),
    ];
    const startSec = 1_700_000_000;
    const candles = buildCandles(oversoldCloses, { intervalSec: 900, startTimeSec: startSec });
    const latestCloseMs = (candles[candles.length - 1].time + 900) * 1000 - 1;

    // Metric snapshots populate STOCH_RSI_K & STOCH_RSI_D
    const snaps = computeStrategyMetricSnapshots({ candles, symbol: 'BTCUSDT' });
    assert.ok(snaps !== null);
    assert.ok(snaps!.current.STOCH_RSI_K !== null && snaps!.current.STOCH_RSI_K <= 20);
    assert.ok(snaps!.current.STOCH_RSI_D !== null && snaps!.current.STOCH_RSI_D <= 25);

    const futuresStrat = createBlankStrategyConfig('futures');
    futuresStrat.timeframe = '15m';
    futuresStrat.longEntry = {
      logic: 'AND',
      conditions: [
        { id: 'lk', metric: 'STOCH_RSI_K', comparator: '<=', value: 20, enabled: true },
        { id: 'ld', metric: 'STOCH_RSI_D', comparator: '<=', value: 25, enabled: true },
      ],
    };
    futuresStrat.shortEntry = {
      logic: 'AND',
      conditions: [
        { id: 'sk', metric: 'STOCH_RSI_K', comparator: '>=', value: 80, enabled: true },
      ],
    };

    // Activated AFTER latest candle closed -> MUST NOT trigger signal, MUST still populate live ruleMatrix
    const diagWaiting = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: futuresStrat,
      symbol: 'BTCUSDT',
      candles,
      cooldownMap: {},
      now: latestCloseMs + 60_000,
      activatedAt: latestCloseMs + 30_000,
      enforceClosedCandleGate: true,
    });
    assert.equal(diagWaiting.signal, null);
    assert.equal(diagWaiting.status, 'WAITING_NEXT_CLOSE');
    assert.ok(diagWaiting.ruleMatrix, 'Expected ruleMatrix during WAITING_NEXT_CLOSE');
    assert.equal(diagWaiting.ruleMatrix!.longMet, 2);
    assert.equal(diagWaiting.ruleMatrix!.longTotal, 2);
    assert.equal(diagWaiting.ruleMatrix!.longPassed, true);
    assert.equal(diagWaiting.ruleMatrix!.shortMet, 0);
    assert.equal(diagWaiting.ruleMatrix!.shortTotal, 1);
    assert.equal(diagWaiting.ruleMatrix!.candleCloseTimeMs, latestCloseMs);
    assert.ok(diagWaiting.ruleMatrix!.longRules.every((r) => r.summary.includes('[PASS]')));
    assert.ok(diagWaiting.ruleMatrix!.shortRules.every((r) => r.summary.includes('[FAIL]')));

    // Activated BEFORE latest candle closed -> triggers LONG signal with Stoch RSI in triggerSnapshot
    const diagTriggered = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: futuresStrat,
      symbol: 'BTCUSDT',
      candles,
      cooldownMap: {},
      now: latestCloseMs + 60_000,
      activatedAt: latestCloseMs - 60_000,
      enforceClosedCandleGate: true,
    });
    assert.equal(diagTriggered.status, 'TRIGGERED');
    assert.ok(diagTriggered.signal !== null);
    assert.equal(diagTriggered.signal!.direction, 'LONG');
    assert.ok(diagTriggered.signal!.triggerSnapshot?.indicators.stochRsiK !== null);
    assert.equal(diagTriggered.ruleMatrix?.status, 'TRIGGERED');

    // Spot Strategy -> NEVER evaluates or exposes Short rules in ruleMatrix
    const spotStrat = createBlankStrategyConfig('spot');
    spotStrat.timeframe = '15m';
    spotStrat.longEntry = futuresStrat.longEntry;
    const diagSpot = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: spotStrat,
      symbol: 'ETHUSDT',
      candles,
      cooldownMap: {},
      now: latestCloseMs + 60_000,
      activatedAt: latestCloseMs + 30_000,
      enforceClosedCandleGate: true,
    });
    assert.equal(diagSpot.ruleMatrix?.shortTotal, 0);
    assert.equal(diagSpot.ruleMatrix?.shortRules.length, 0);
    assert.equal(diagSpot.ruleMatrix?.longMet, 2);
  });
});
