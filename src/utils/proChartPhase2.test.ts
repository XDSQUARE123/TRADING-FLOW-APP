import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { CandleBar, MoneyManagementPlan, PaperPortfolioSettings } from '../types/market';
import {
  computeVisibleRangeVpvr,
  DEFAULT_VPVR_CONFIG,
  sliceVisibleCandles,
} from '../components/prochart/vpvrCalculator';
import {
  buildReplaySandboxSettings,
  cancelReplaySandboxOrder,
  closeReplaySandboxTrade,
  computeReplaySessionSummary,
  evaluateReplayBarOnTrade,
  modifyReplaySandboxTrade,
  reverseReplaySandboxTrade,
  stepReplaySandboxBar,
  submitReplaySandboxOrder,
} from './barReplayEngine';
import { DEFAULT_PAPER_SETTINGS } from './paperTradingEngine';
import { MONEY_MANAGEMENT_PLANS } from './moneyManagement';
import { getVisiblePaneCount } from '../components/prochart/MultiChartContainer';

function makeBar(
  time: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 100
): CandleBar {
  return { time, open, high, low, close, volume };
}

const DEFAULT_PLAN: MoneyManagementPlan = Object.values(MONEY_MANAGEMENT_PLANS)[0];

describe('Phase 2 VPVR Calculator', () => {
  it('distributes volume proportionally across intersected price bins with Up/Down split', () => {
    const candles: CandleBar[] = [
      makeBar(1000, 100, 110, 100, 108, 100), // bullish spanning full range
      makeBar(1060, 104, 106, 104, 105.5, 500), // bullish concentrated near 105
      makeBar(1120, 105.5, 106, 104, 104.2, 300), // bearish concentrated near 105
    ];

    const res = computeVisibleRangeVpvr(candles, {
      bins: 24,
      valueAreaPct: 70,
    });

    assert.ok(res !== null);
    assert.equal(res.bins.length, 24);
    assert.ok(Math.abs(res.totalVolume - 900) < 1e-6);

    const sumUp = res.bins.reduce((acc, b) => acc + b.upVolume, 0);
    const sumDown = res.bins.reduce((acc, b) => acc + b.downVolume, 0);
    assert.ok(Math.abs(sumUp - 600) < 1e-6, `Expected sumUp=600, got ${sumUp}`);
    assert.ok(Math.abs(sumDown - 300) < 1e-6, `Expected sumDown=300, got ${sumDown}`);

    // POC should lie right inside the high-volume 104-106 cluster
    assert.ok(res.pocPrice >= 104 && res.pocPrice <= 106, `Unexpected POC ${res.pocPrice}`);
    // Value Area must bracket POC and capture at least 70% of total volume
    assert.ok(res.vahPrice >= res.pocPrice && res.valPrice <= res.pocPrice);
    const vaVolume = res.bins
      .filter((b) => b.inValueArea)
      .reduce((acc, b) => acc + b.totalVolume, 0);
    assert.ok(vaVolume >= res.totalVolume * 0.7 - 1e-6);
  });

  it('sliceVisibleCandles respects logical range strictly with zero lookahead', () => {
    const bars = Array.from({ length: 50 }, (_, i) =>
      makeBar(1000 + i * 60, 100 + i, 102 + i, 99 + i, 101 + i, 50)
    );
    const sliced = sliceVisibleCandles(bars, { from: 10.2, to: 19.7 });
    // floor(10.2)=10 through ceil(19.7)=20 inclusive => 11 bars
    assert.equal(sliced.length, 11);
    assert.equal(sliced[0].time, bars[10].time);
    assert.equal(sliced[sliced.length - 1].time, bars[20].time);

    // Default VPVR config sanity check
    assert.equal(DEFAULT_VPVR_CONFIG.bins, 48);
    assert.equal(DEFAULT_VPVR_CONFIG.valueAreaPct, 70);
  });
});

describe('Phase 2 Bar Replay Sandbox Engine', () => {
  const futuresSettings: PaperPortfolioSettings = buildReplaySandboxSettings(
    DEFAULT_PAPER_SETTINGS,
    'futures',
    100
  );

  it('enforces conservative worst-case SL-first ordering when BOTH SL and TP fall inside the same bar', () => {
    const entryBar = makeBar(1000, 100, 101, 99, 100, 50);
    const { feedback, updatedTrades } = submitReplaySandboxOrder({
      request: {
        symbol: 'BTCUSDT',
        marketMode: 'futures',
        direction: 'LONG',
        orderType: 'MARKET',
        marginMode: 'ISOLATED',
        leverage: 5,
        marginUsd: 20,
        stopLoss: 98,
        tp1: 102,
        tp2: 104,
        tp3: 106,
        reduceOnly: false,
        timeInForce: 'GTC',
      },
      existingTrades: [],
      bar: entryBar,
      settings: futuresSettings,
      activePlan: DEFAULT_PLAN,
    });

    assert.equal(feedback.ok, true);
    assert.equal(updatedTrades.length, 1);

    // Volatile bar hits BOTH SL (98) and TP3 (106) inside [97, 108]
    const volatileBar = makeBar(1060, 100, 108, 97, 105, 200);
    const evaluated = evaluateReplayBarOnTrade(updatedTrades[0], volatileBar, futuresSettings);

    assert.equal(
      evaluated.status,
      'CLOSED_LOSS',
      'SL must trigger BEFORE TP when both lie in [low, high]'
    );
    assert.ok(evaluated.realizedPnlUsd < 0);
  });

  it('fills pending limit orders intrabar and handles TP1 partial profit + SL-to-BE progression', () => {
    const t0 = makeBar(1000, 105, 106, 104, 105, 50);
    const { feedback, updatedTrades } = submitReplaySandboxOrder({
      request: {
        symbol: 'ETHUSDT',
        marketMode: 'futures',
        direction: 'LONG',
        orderType: 'LIMIT',
        marginMode: 'ISOLATED',
        leverage: 5,
        marginUsd: 25,
        limitPrice: 100,
        stopLoss: 96,
        tp1: 104,
        tp2: 108,
        tp3: 112,
        reduceOnly: false,
        timeInForce: 'GTC',
      },
      existingTrades: [],
      bar: t0,
      settings: futuresSettings,
      activePlan: DEFAULT_PLAN,
    });

    assert.equal(feedback.ok, true);
    assert.equal(updatedTrades[0].status, 'PENDING_LIMIT');

    // Bar dips to 99.5 (fills limit @ 100) without touching SL 96
    const fillBar = makeBar(1060, 104, 104.5, 99.5, 101, 100);
    const afterFill = stepReplaySandboxBar(updatedTrades, 'ETHUSDT', fillBar, futuresSettings);
    assert.equal(afterFill[0].status, 'ACTIVE');

    // Next bar rallies to 105 (hits TP1 @ 104, takes partial profit)
    const tp1Bar = makeBar(1120, 101, 105, 100.5, 104.5, 120);
    const afterTp1 = stepReplaySandboxBar(afterFill, 'ETHUSDT', tp1Bar, futuresSettings);
    assert.equal(afterTp1[0].status, 'TP1_HIT');
    assert.ok(afterTp1[0].realizedPnlUsd > 0);
    assert.ok(afterTp1[0].remainingPct < 100);
  });

  it('supports modify, reverse (Futures only), close, cancel, and blocks Spot shorting', () => {
    const spotSettings = buildReplaySandboxSettings(DEFAULT_PAPER_SETTINGS, 'spot', 100);
    const bar = makeBar(2000, 50, 51, 49, 50, 100);

    // Spot short without holding must be rejected
    const spotShort = submitReplaySandboxOrder({
      request: {
        symbol: 'SOLUSDT',
        marketMode: 'spot',
        direction: 'SHORT',
        orderType: 'MARKET',
        marginMode: 'ISOLATED',
        leverage: 1,
        marginUsd: 20,
        reduceOnly: false,
        timeInForce: 'GTC',
      },
      existingTrades: [],
      bar,
      settings: spotSettings,
      activePlan: DEFAULT_PLAN,
    });
    assert.equal(spotShort.feedback.ok, false);

    // Futures open -> modify SL -> reverse -> close -> summary
    const futOpen = submitReplaySandboxOrder({
      request: {
        symbol: 'SOLUSDT',
        marketMode: 'futures',
        direction: 'LONG',
        orderType: 'MARKET',
        marginMode: 'ISOLATED',
        leverage: 5,
        marginUsd: 20,
        stopLoss: 48,
        tp1: 52,
        tp2: 54,
        tp3: 56,
        reduceOnly: false,
        timeInForce: 'GTC',
      },
      existingTrades: [],
      bar,
      settings: futuresSettings,
      activePlan: DEFAULT_PLAN,
    });
    assert.equal(futOpen.feedback.ok, true);
    const id = futOpen.updatedTrades[0].id;

    const mod = modifyReplaySandboxTrade(futOpen.updatedTrades, id, { stopLoss: 48.5 }, 2060_000);
    assert.equal(mod.ok, true);
    assert.equal(mod.updatedTrades[0].currentStopLoss, 48.5);

    const revBar = makeBar(2120, 50, 52, 49.5, 51.5, 100);
    const rev = reverseReplaySandboxTrade({
      tradeId: id,
      trades: mod.updatedTrades,
      bar: revBar,
      settings: futuresSettings,
    });
    assert.equal(rev.feedback.ok, true);
    assert.equal(rev.updatedTrades.length, 2);
    assert.equal(rev.updatedTrades[0].direction, 'SHORT');

    const closed = closeReplaySandboxTrade(
      rev.updatedTrades,
      rev.updatedTrades[0].id,
      makeBar(2180, 51.5, 52, 50, 50.2, 80),
      futuresSettings
    );
    const summary = computeReplaySessionSummary({
      symbol: 'SOLUSDT',
      marketMode: 'futures',
      interval: '15m',
      trades: closed,
      settings: futuresSettings,
      currentPrice: 50.2,
      barsPlayed: 3,
      startBarTime: 2000,
      endBarTime: 2180,
    });

    assert.equal(summary.totalTrades, 2);
    assert.equal(summary.closedTrades, 2);
    assert.equal(summary.activeTrades, 0);
    assert.equal(summary.barsPlayed, 3);
    assert.ok(summary.endingEquityUsd > summary.startingBalanceUsd);

    // Cancel pending order cleanly
    const pendingRes = submitReplaySandboxOrder({
      request: {
        symbol: 'SOLUSDT',
        marketMode: 'futures',
        direction: 'LONG',
        orderType: 'LIMIT',
        marginMode: 'ISOLATED',
        leverage: 5,
        marginUsd: 20,
        limitPrice: 45,
        reduceOnly: false,
        timeInForce: 'GTC',
      },
      existingTrades: [],
      bar,
      settings: futuresSettings,
      activePlan: DEFAULT_PLAN,
    });
    const canceled = cancelReplaySandboxOrder(
      pendingRes.updatedTrades,
      pendingRes.updatedTrades[0].id,
      2060_000
    );
    assert.equal(canceled[0].status, 'CANCELED');
  });
});

describe('Phase 2 Multi-Chart Split Screen Layout Helper', () => {
  it('returns accurate visible pane counts for 1x1, 2x1, 1x2, and 2x2', () => {
    assert.equal(getVisiblePaneCount('1x1'), 1);
    assert.equal(getVisiblePaneCount('2x1'), 2);
    assert.equal(getVisiblePaneCount('1x2'), 2);
    assert.equal(getVisiblePaneCount('2x2'), 4);
  });
});
