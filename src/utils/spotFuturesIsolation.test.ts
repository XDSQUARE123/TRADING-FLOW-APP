import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  AggressorFlowState,
  CandleBar,
  MarketPair,
  OrderBookSnapshot,
} from '../types/market';
import {
  generateBreakoutSignal,
  generateIntradaySignal,
  generateMarketWideSignals,
  generateScalpSignal,
  generateSwingSignal,
} from './tradeSignalEngine';
import {
  canEnrollSignal,
  computePortfolioStats,
  computeSpotHoldings,
  DEFAULT_FUTURES_SETTINGS,
  DEFAULT_SPOT_SETTINGS,
  evaluatePortfolioTick,
  submitManualPaperOrder,
} from './paperTradingEngine';

function buildDowntrendCandles(startPrice: number, count = 120): CandleBar[] {
  const out: CandleBar[] = [];
  let px = startPrice;
  const baseTime = Math.floor(Date.now() / 1000) - count * 300;
  for (let i = 0; i < count; i++) {
    const open = px;
    // Consolidation for first half, then accelerating breakdown with mild bounce bars so RSI ~38 and MACD < 0
    let delta = 0;
    if (i < 55) {
      delta = i % 2 === 0 ? 15 : -12;
    } else {
      delta = i % 5 === 0 ? 55 : -(120 + (i - 55) * 4);
    }
    const close = Number(Math.max(1000, open + delta).toFixed(4));
    const high = Number((Math.max(open, close) + 35).toFixed(4));
    const low = Number((Math.min(open, close) - 35).toFixed(4));
    out.push({
      time: baseTime + i * 300,
      open,
      high,
      low,
      close,
      volume: i > 90 ? 3800 + i * 25 : 1200 + i * 5,
    });
    px = close;
  }
  return out;
}

function buildBearishBook(symbol: string, midPrice: number): OrderBookSnapshot {
  const now = Date.now();
  return {
    symbol,
    bestBid: midPrice * 0.9999,
    bestAsk: midPrice * 1.0001,
    midPrice,
    spreadUsd: midPrice * 0.0002,
    spreadBps: 2,
    bids: [
      {
        price: midPrice * 0.999,
        qty: 10,
        notionalUsd: 10 * midPrice,
        cumulativeUsd: 10 * midPrice,
        depthPct: 12.5,
        isWhale: false,
        whaleMultiple: 1,
        wallAgeSec: 20,
      },
    ],
    asks: [
      {
        price: midPrice * 1.001,
        qty: 80,
        notionalUsd: 80 * midPrice,
        cumulativeUsd: 80 * midPrice,
        depthPct: 100,
        isWhale: true,
        whaleMultiple: 6.2,
        wallAgeSec: 45,
      },
    ],
    totalBidUsd: 10 * midPrice,
    totalAskUsd: 80 * midPrice,
    bidPressurePct: 11.1,
    askPressurePct: 88.9,
    avgLevelUsd: 12 * midPrice,
    whaleWalls: [
      {
        id: 'ask-wall-1',
        side: 'ask',
        price: midPrice * 1.001,
        qty: 80,
        notionalUsd: 80 * midPrice,
        multipleOfAvg: 6.2,
        firstSeenAt: now - 45_000,
        ageSec: 45,
      },
    ],
    updatedAt: now,
  };
}

function buildBearishFlow(symbol: string): AggressorFlowState {
  return {
    symbol,
    trades: [],
    buyVolumeUsd: 220_000,
    sellVolumeUsd: 780_000,
    cvdUsd: -560_000,
    buyRatioPct: 22,
    tradeCount: 150,
    cvdSeries: [-120_000, -340_000, -560_000],
  };
}

describe('Strict Spot vs. USD-M Futures Signal Isolation', () => {
  it('converts bearish Spot setups into non-tradable BEARISH WARNING cards and NEVER emits actionable Spot SHORTs', () => {
    const candles = buildDowntrendCandles(50000);
    const livePrice = candles[candles.length - 1].close;
    const book = buildBearishBook('BTCUSDT', livePrice);
    const flow = buildBearishFlow('BTCUSDT');

    const spotScalp = generateScalpSignal({
      symbol: 'BTCUSDT',
      marketMode: 'spot',
      candles5m: candles,
      livePrice,
      orderBook: book,
      aggressorFlow: flow,
    });
    const spotIntraday = generateIntradaySignal({
      symbol: 'BTCUSDT',
      marketMode: 'spot',
      candles15m: candles,
      candles1h: candles,
      livePrice,
      orderBook: book,
    });
    const spotBreakout = generateBreakoutSignal({
      symbol: 'BTCUSDT',
      marketMode: 'spot',
      candles15m: candles,
      livePrice,
      orderBook: book,
      aggressorFlow: flow,
    });
    const spotSwing = generateSwingSignal({
      symbol: 'BTCUSDT',
      marketMode: 'spot',
      candles4h: candles,
      livePrice,
      orderBook: book,
    });

    for (const sig of [spotScalp, spotIntraday, spotBreakout, spotSwing]) {
      assert.ok(sig, 'Expected signal or warning object');
      assert.equal(sig.marketMode, 'spot');
      assert.equal(
        sig.isBearishWarning,
        true,
        `${sig.style} bearish Spot setup must be marked isBearishWarning`
      );
      assert.equal(sig.recommendedLeverage, 1);
      assert.equal(sig.estimatedLiqPrice, 0);
      assert.equal(
        canEnrollSignal([], sig, DEFAULT_SPOT_SETTINGS),
        false,
        'Spot Bearish Warning must NEVER enroll in Paper Trading Engine'
      );
    }

    // Meanwhile in USD-M Futures mode, the exact same bearish setup emits an actionable SHORT trade!
    const futIntraday = generateIntradaySignal({
      symbol: 'BTCUSDT',
      marketMode: 'futures',
      candles15m: candles,
      candles1h: candles,
      livePrice,
      orderBook: book,
    });
    assert.ok(futIntraday);
    assert.equal(futIntraday.direction, 'SHORT');
    assert.equal(Boolean(futIntraday.isBearishWarning), false);
    assert.ok(futIntraday.recommendedLeverage >= 1);
    assert.equal(canEnrollSignal([], futIntraday, DEFAULT_FUTURES_SETTINGS), true);
  });

  it('filters bearish pairs out of Spot market-wide signals so only BUY (LONG) setups appear in Spot', () => {
    const now = Date.now();
    const samplePairs: MarketPair[] = [
      {
        symbol: 'BEARUSDT',
        baseAsset: 'BEAR',
        price: 100,
        prevPrice: 101.8,
        change24hPct: -7.4,
        change1mPct: -1.8,
        quoteVolume24h: 90_000_000,
        volumeSurgeRatio: 2.5,
        high24h: 109,
        low24h: 98,
        bestBid: 99.98,
        bestBidQty: 120,
        bestAsk: 100.02,
        bestAskQty: 480,
        bidPressurePct: 20,
        trades24h: 85_000,
        updatedAt: now,
      },
      {
        symbol: 'BULLUSDT',
        baseAsset: 'BULL',
        price: 50,
        prevPrice: 49.2,
        change24hPct: 8.7,
        change1mPct: 1.6,
        quoteVolume24h: 120_000_000,
        volumeSurgeRatio: 2.8,
        high24h: 51,
        low24h: 45.5,
        bestBid: 49.99,
        bestBidQty: 620,
        bestAsk: 50.01,
        bestAskQty: 180,
        bidPressurePct: 77.5,
        trades24h: 112_000,
        updatedAt: now,
      },
    ];

    const spotMarketSigs = generateMarketWideSignals(samplePairs, 'spot', 'BTCUSDT', now);
    assert.ok(spotMarketSigs.length > 0);
    for (const sig of spotMarketSigs) {
      assert.equal(sig.direction, 'LONG');
      assert.equal(Boolean(sig.isBearishWarning), false);
      assert.equal(sig.recommendedLeverage, 1);
      assert.equal(sig.estimatedLiqPrice, 0);
      assert.notEqual(sig.symbol, 'BEARUSDT');
    }

    const futuresMarketSigs = generateMarketWideSignals(samplePairs, 'futures', 'BTCUSDT', now);
    assert.ok(
      futuresMarketSigs.some((s) => s.symbol === 'BEARUSDT' && s.direction === 'SHORT'),
      'Futures scanner should emit SHORT signals for bearish pairs'
    );
  });
});

describe('Strict Spot vs. USD-M Futures Paper Order & Dual-Wallet Isolation', () => {
  it('blocks Spot short selling when holding 0 coins, blocks Stop-Market in Spot, and enforces 1x + 0.10% fee', () => {
    const now = Date.now();

    // 1. Selling BTC with 0 BTC held in Spot -> strictly rejected
    const blockedShort = submitManualPaperOrder({
      request: {
        symbol: 'BTCUSDT',
        marketMode: 'spot',
        direction: 'SHORT',
        style: 'INTRADAY',
        orderType: 'MARKET',
        marginMode: 'CROSS',
        leverage: 20,
        marginUsd: 500,
        reduceOnly: false,
        timeInForce: 'GTC',
      },
      existingTrades: [],
      livePrice: 60000,
      settings: DEFAULT_SPOT_SETTINGS,
      availableBalanceUsd: 10000,
      now,
    });
    assert.equal(blockedShort.feedback.ok, false);
    assert.match(blockedShort.feedback.title, /Spot Short Selling Disabled/i);
    assert.equal(blockedShort.updatedTrades.length, 0);

    // 2. CONDITIONAL_MARKET is Futures-only -> strictly rejected in Spot
    const blockedStopMkt = submitManualPaperOrder({
      request: {
        symbol: 'BTCUSDT',
        marketMode: 'spot',
        direction: 'LONG',
        style: 'BREAKOUT',
        orderType: 'CONDITIONAL_MARKET',
        marginMode: 'ISOLATED',
        leverage: 1,
        marginUsd: 500,
        triggerPrice: 61000,
        reduceOnly: false,
        timeInForce: 'GTC',
      },
      existingTrades: [],
      livePrice: 60000,
      settings: DEFAULT_SPOT_SETTINGS,
      availableBalanceUsd: 10000,
      now,
    });
    assert.equal(blockedStopMkt.feedback.ok, false);

    // 3. Spot Market Buy executes at 1x, ISOLATED, liqPrice=0, and charges 0.10% Spot fee ($1.00 on $1000)
    const spotBuy = submitManualPaperOrder({
      request: {
        symbol: 'BTCUSDT',
        marketMode: 'spot',
        direction: 'LONG',
        style: 'INTRADAY',
        orderType: 'MARKET',
        marginMode: 'CROSS',
        leverage: 50,
        marginUsd: 1000,
        reduceOnly: true,
        timeInForce: 'GTC',
      },
      existingTrades: [],
      livePrice: 60000,
      settings: DEFAULT_SPOT_SETTINGS,
      availableBalanceUsd: 10000,
      now,
    });
    assert.equal(spotBuy.feedback.ok, true);
    assert.equal(spotBuy.updatedTrades.length, 1);
    const bought = spotBuy.updatedTrades[0];
    assert.equal(bought.marketMode, 'spot');
    assert.equal(bought.leverage, 1);
    assert.equal(bought.marginMode, 'ISOLATED');
    assert.equal(bought.liquidationPrice, 0);
    assert.equal(bought.reduceOnly, false);
    assert.ok(
      Math.abs(bought.feesPaidUsd - 1.0) < 0.01,
      `Expected ~$1.00 (0.10%) Spot fee, got ${bought.feesPaidUsd}`
    );

    // 4. computeSpotHoldings accurately reflects the held BTC (matching slippage-adjusted fill qty)
    const holdings = computeSpotHoldings(spotBuy.updatedTrades, { BTCUSDT: 63000 });
    assert.equal(holdings.length, 1);
    assert.equal(holdings[0].baseAsset, 'BTC');
    assert.ok(Math.abs(holdings[0].qty - bought.remainingQty) < 1e-8);
    assert.ok(holdings[0].marketValueUsd > 1045 && holdings[0].marketValueUsd < 1055);
    assert.ok(holdings[0].unrealizedPnlUsd > 45 && holdings[0].unrealizedPnlUsd < 55);

    // 5. Selling held Spot BTC at Market closes the Spot holding cleanly
    const spotSell = submitManualPaperOrder({
      request: {
        symbol: 'BTCUSDT',
        marketMode: 'spot',
        direction: 'SHORT',
        style: 'INTRADAY',
        orderType: 'MARKET',
        marginMode: 'ISOLATED',
        leverage: 1,
        marginUsd: 1050,
        reduceOnly: false,
        timeInForce: 'GTC',
      },
      existingTrades: spotBuy.updatedTrades,
      livePrice: 63000,
      settings: DEFAULT_SPOT_SETTINGS,
      availableBalanceUsd: 9000,
      now: now + 5000,
    });
    assert.equal(spotSell.feedback.ok, true);
    assert.equal(spotSell.updatedTrades[0].status, 'CLOSED_MANUAL');
    assert.ok(
      spotSell.updatedTrades[0].realizedPnlUsd > 45,
      'Expected profitable Spot sell PnL net of 0.10% entry + exit fees'
    );
  });

  it('keeps Spot and Futures wallets + tick price evaluations 100% isolated from each other', () => {
    const now = Date.now();
    const spotRes = submitManualPaperOrder({
      request: {
        symbol: 'ETHUSDT',
        marketMode: 'spot',
        direction: 'LONG',
        style: 'SWING',
        orderType: 'MARKET',
        marginMode: 'ISOLATED',
        leverage: 1,
        marginUsd: 1000,
        reduceOnly: false,
        timeInForce: 'GTC',
        stopLoss: 2700,
        tp1: 3300,
        tp2: 3600,
        tp3: 3900,
      },
      existingTrades: [],
      livePrice: 3000,
      settings: DEFAULT_SPOT_SETTINGS,
      availableBalanceUsd: 10000,
      now,
    });

    const futRes = submitManualPaperOrder({
      request: {
        symbol: 'ETHUSDT',
        marketMode: 'futures',
        direction: 'SHORT',
        style: 'SCALP',
        orderType: 'MARKET',
        marginMode: 'ISOLATED',
        leverage: 10,
        marginUsd: 500,
        reduceOnly: false,
        timeInForce: 'GTC',
        stopLoss: 3150,
        tp1: 2940,
        tp2: 2880,
        tp3: 2820,
      },
      existingTrades: [],
      livePrice: 3000,
      settings: DEFAULT_FUTURES_SETTINGS,
      availableBalanceUsd: 10000,
      now,
    });

    assert.equal(spotRes.feedback.ok, true);
    assert.equal(futRes.feedback.ok, true);
    assert.ok(
      futRes.updatedTrades[0].liquidationPrice > 3000,
      'Futures 10x SHORT must have valid Liq price above entry'
    );

    // Feed a massive Futures crash price (2500) into a 'futures' tick on Spot trades -> must NEVER mutate Spot trades!
    const crossContamAttempt = evaluatePortfolioTick(
      spotRes.updatedTrades,
      { ETHUSDT: 2500 },
      now + 1000,
      DEFAULT_SPOT_SETTINGS,
      'futures'
    );
    assert.equal(crossContamAttempt.changed, false);
    assert.equal(crossContamAttempt.updatedTrades[0].currentPrice, 3000);

    // Evaluate Spot wallet against Spot price (3150) & Futures wallet against Futures price (2910) independently
    const spotTick = evaluatePortfolioTick(
      spotRes.updatedTrades,
      { ETHUSDT: 3150 },
      now + 2000,
      DEFAULT_SPOT_SETTINGS,
      'spot'
    );
    const futTick = evaluatePortfolioTick(
      futRes.updatedTrades,
      { ETHUSDT: 2910 },
      now + 2000,
      DEFAULT_FUTURES_SETTINGS,
      'futures'
    );

    const spotStats = computePortfolioStats(spotTick.updatedTrades, DEFAULT_SPOT_SETTINGS, {
      ETHUSDT: 3150,
    });
    const futStats = computePortfolioStats(futTick.updatedTrades, DEFAULT_FUTURES_SETTINGS, {
      ETHUSDT: 2910,
    });

    assert.ok(spotStats.unrealizedPnlUsd > 40, 'Spot LONG profits on Spot 3150');
    assert.ok(
      futStats.realizedPnlUsd + futStats.unrealizedPnlUsd > 100,
      'Futures 10x SHORT profits on Futures 2910'
    );
    assert.equal(spotStats.liquidatedCount, 0);
  });
});
