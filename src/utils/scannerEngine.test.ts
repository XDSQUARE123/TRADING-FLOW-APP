import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FILTERS,
  analyzeOrderBook,
  appendAggTrades,
  computeBidPressure,
  createEmptyFlow,
  evaluateOpportunitySignals,
  filterMarketPairs,
  updateRollingHistory,
  type SignalCooldownMap,
  type WallTrackerMap,
} from './scannerEngine';
import { formatCompactUsd, formatPrice, formatSignedPct } from './format';
import type { MarketPair } from '../types/market';

test('updateRollingHistory calculates 60-second momentum spike and prunes stale points', () => {
  const t0 = 1_000_000;
  const step1 = updateRollingHistory([], t0, 100, 10_000_000);
  assert.equal(step1.change1mPct, 0);

  const step2 = updateRollingHistory(step1.history, t0 + 30_000, 102.5, 10_050_000);
  assert.equal(Number(step2.change1mPct.toFixed(2)), 2.5);
  assert.equal(step2.history.length, 2);

  // After 65s, t0 should be pruned so baseline becomes t0 + 30_000 (price 102.5)
  const step3 = updateRollingHistory(step2.history, t0 + 65_000, 104.55, 10_100_000);
  assert.equal(step3.history.length, 2);
  assert.equal(Number(step3.change1mPct.toFixed(2)), 2.0);
});

test('analyzeOrderBook computes spread, mid-price, pressure, whale walls, and wall persistence', () => {
  const wallTracker: WallTrackerMap = {};
  const rawBids: Array<[string, string]> = [
    ['100.00', '100'], // $10,000
    ['99.90', '120'], // $11,988
    ['99.80', '110'], // $10,978
    ['99.70', '1500'], // $149,550 -> Whale wall (>5x avg)
    ['99.60', '90'], // $8,964
  ];
  const rawAsks: Array<[string, string]> = [
    ['100.10', '100'], // $10,010
    ['100.20', '95'], // $9,519
    ['100.30', '105'], // $10,531.5
    ['100.40', '110'], // $11,044
    ['100.50', '100'], // $10,050
  ];

  const t1 = 10_000;
  const snap1 = analyzeOrderBook('SOLUSDT', rawBids, rawAsks, 5, wallTracker, t1);
  assert.equal(snap1.bestBid, 100);
  assert.equal(snap1.bestAsk, 100.1);
  assert.equal(Number(snap1.midPrice.toFixed(2)), 100.05);
  assert.equal(Number(snap1.spreadUsd.toFixed(2)), 0.1);
  assert.ok(snap1.bidPressurePct > 75, 'Expected strong bullish bid pressure');
  assert.equal(snap1.whaleWalls.length, 1);
  assert.equal(snap1.whaleWalls[0].side, 'bid');
  assert.equal(snap1.whaleWalls[0].price, 99.7);
  assert.equal(snap1.whaleWalls[0].ageSec, 0);

  // 12 seconds later with the same wall still resting in the book
  const snap2 = analyzeOrderBook('SOLUSDT', rawBids, rawAsks, 5, wallTracker, t1 + 12_000);
  assert.equal(snap2.whaleWalls.length, 1);
  assert.equal(snap2.whaleWalls[0].ageSec, 12);

  // Wall gets pulled (spoofing) -> tracker should clean it up
  const reducedBids = rawBids.filter(([p]) => p !== '99.70');
  const snap3 = analyzeOrderBook('SOLUSDT', reducedBids, rawAsks, 5, wallTracker, t1 + 15_000);
  assert.equal(snap3.whaleWalls.length, 0);
  assert.equal(Object.keys(wallTracker).length, 0);
});

test('appendAggTrades tracks CVD and aggressive buy/sell pressure accurately', () => {
  const initial = createEmptyFlow('BTCUSDT');
  const updated = appendAggTrades(initial, [
    { id: '1', price: 90000, qty: 0.5, notionalUsd: 45000, isBuy: true, timestamp: 1000 },
    { id: '2', price: 90010, qty: 0.25, notionalUsd: 22502.5, isBuy: true, timestamp: 1100 },
    { id: '3', price: 89990, qty: 0.25, notionalUsd: 22497.5, isBuy: false, timestamp: 1200 },
  ]);

  assert.equal(updated.tradeCount, 3);
  assert.equal(updated.buyVolumeUsd, 67502.5);
  assert.equal(updated.sellVolumeUsd, 22497.5);
  assert.equal(updated.cvdUsd, 45005);
  assert.ok(updated.buyRatioPct > 74 && updated.buyRatioPct < 76);
});

test('evaluateOpportunitySignals enforces thresholds and cooldown deduplication', () => {
  const pair: MarketPair = {
    symbol: 'PEPEUSDT',
    baseAsset: 'PEPE',
    price: 0.0000182,
    prevPrice: 0.0000178,
    change24hPct: 14.5,
    change1mPct: 2.1,
    quoteVolume24h: 180_000_000,
    volumeSurgeRatio: 4.5,
    high24h: 0.000019,
    low24h: 0.000015,
    bestBid: 0.00001819,
    bestBidQty: 1_000_000_000,
    bestAsk: 0.0000182,
    bestAskQty: 300_000_000,
    bidPressurePct: 76.9,
    trades24h: 450_000,
    updatedAt: 50_000,
  };

  const cooldowns: SignalCooldownMap = {};
  const firstRun = evaluateOpportunitySignals([pair], DEFAULT_FILTERS, cooldowns, 50_000);
  const types = new Set(firstRun.map((s) => s.type));
  assert.ok(types.has('PUMP_SPIKE'));
  assert.ok(types.has('VOLUME_SURGE'));
  assert.ok(types.has('BULLISH_IMBALANCE'));

  // Re-running within cooldown window emits zero duplicate signals
  const secondRun = evaluateOpportunitySignals([pair], DEFAULT_FILTERS, cooldowns, 60_000);
  assert.equal(secondRun.length, 0);

  // Re-running after cooldown window allows fresh signals
  const thirdRun = evaluateOpportunitySignals([pair], DEFAULT_FILTERS, cooldowns, 100_000);
  assert.ok(thirdRun.length > 0);
});

test('filterMarketPairs filters by search, min volume, and watchlist', () => {
  const basePair: MarketPair = {
    symbol: 'BTCUSDT',
    baseAsset: 'BTC',
    price: 92000,
    prevPrice: 91900,
    change24hPct: 3.2,
    change1mPct: 0.4,
    quoteVolume24h: 2_500_000_000,
    volumeSurgeRatio: 1.4,
    high24h: 93000,
    low24h: 89000,
    bestBid: 91999,
    bestBidQty: 2,
    bestAsk: 92000,
    bestAskQty: 1,
    bidPressurePct: 66.7,
    trades24h: 1_200_000,
    updatedAt: 1000,
  };
  const smallPair: MarketPair = {
    ...basePair,
    symbol: 'LOWUSDT',
    baseAsset: 'LOW',
    quoteVolume24h: 400_000,
  };

  const volFiltered = filterMarketPairs([basePair, smallPair], '', 5_000_000, [], false);
  assert.equal(volFiltered.length, 1);
  assert.equal(volFiltered[0].symbol, 'BTCUSDT');

  const watchFiltered = filterMarketPairs([basePair, smallPair], '', 5_000_000, ['LOWUSDT'], true);
  assert.equal(watchFiltered.length, 1);
  assert.equal(watchFiltered[0].symbol, 'LOWUSDT');
});

test('computeBidPressure and numeric formatters behave predictably', () => {
  assert.equal(computeBidPressure(75, 25), 75);
  assert.equal(computeBidPressure(0, 0), 50);
  assert.equal(formatCompactUsd(1_450_000_000), '$1.45B');
  assert.equal(formatCompactUsd(48_200_000), '$48.20M');
  assert.equal(formatSignedPct(1.85), '+1.85%');
  assert.equal(formatPrice(0.00001824), '0.00001824');
});
