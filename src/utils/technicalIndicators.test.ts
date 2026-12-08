import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandleBar, NewsArticle } from '../types/market';
import {
  buildTechnicalAnalysisReport,
  computeBollingerSeries,
  computeEMASeries,
  computeMACDSeries,
  computeRSISeries,
  computeVWAPSeries,
  computeVolumeSpikeRatio,
  detectSupportResistance,
} from './technicalIndicators';
import { classifyNewsSentiment, formatRelativeTime, matchesCoinNews } from './newsSentiment';

function makeTrendingCandles(
  count: number,
  startPrice: number,
  stepPct: number,
  volumeSpikeLast = false
): CandleBar[] {
  const bars: CandleBar[] = [];
  let price = startPrice;
  const baseTime = 1_700_000_000;

  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.65) * 0.0025;
    const open = price;
    const close = open * (1 + stepPct + wave);
    const high = Math.max(open, close) * 1.003;
    const low = Math.min(open, close) * 0.997;
    const volume = volumeSpikeLast && i === count - 1 ? 4500 : 1000 + (i % 5) * 80;
    bars.push({
      time: baseTime + i * 3600,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }
  return bars;
}

test('EMA, RSI(14), MACD(12,26,9), Bollinger(20,2), and VWAP compute accurately on uptrend', () => {
  const candles = makeTrendingCandles(80, 100, 0.004, true);

  const ema9 = computeEMASeries(candles, 9);
  const ema21 = computeEMASeries(candles, 21);
  assert.equal(ema9.length, 80 - 9 + 1);
  assert.ok(ema9.at(-1)!.value > ema21.at(-1)!.value, 'Expected EMA9 above EMA21 in uptrend');

  const rsi = computeRSISeries(candles, 14);
  assert.ok(rsi.length > 50);
  const lastRsi = rsi.at(-1)!.value;
  assert.ok(lastRsi > 60 && lastRsi <= 100, `Expected elevated RSI in uptrend, got ${lastRsi}`);

  const macd = computeMACDSeries(candles, 12, 26, 9);
  assert.ok(macd.length > 30);
  assert.ok(macd.at(-1)!.macd > 0, 'Expected positive MACD in uptrend');

  const bb = computeBollingerSeries(candles, 20, 2);
  assert.equal(bb.length, 80 - 20 + 1);
  const lastBB = bb.at(-1)!;
  assert.ok(lastBB.upper > lastBB.middle && lastBB.middle > lastBB.lower);

  const vwap = computeVWAPSeries(candles);
  assert.equal(vwap.length, candles.length);
  assert.ok(vwap.at(-1)!.value > 0);

  const volRatio = computeVolumeSpikeRatio(candles, 20);
  assert.ok(volRatio > 3.5, `Expected volume spike >3.5x, got ${volRatio}`);
});

test('buildTechnicalAnalysisReport emits bullish confluence on multi-timeframe uptrend + bid pressure', () => {
  const c15m = makeTrendingCandles(90, 200, 0.003, true);
  const c1h = makeTrendingCandles(90, 180, 0.0035, true);
  const c4h = makeTrendingCandles(90, 150, 0.004, false);

  const report = buildTechnicalAnalysisReport({
    symbol: 'SOLUSDT',
    candles15m: c15m,
    candles1h: c1h,
    candles4h: c4h,
    bidPressurePct: 72,
    whaleWalls: [
      {
        id: 'bid:240',
        side: 'bid',
        price: c1h.at(-1)!.close * 0.99,
        qty: 5000,
        notionalUsd: 1_200_000,
        multipleOfAvg: 8.5,
        firstSeenAt: 1000,
        ageSec: 25,
      },
    ],
  });

  assert.ok(report.verdict === 'STRONG BUY' || report.verdict === 'BUY', `Got ${report.verdict}`);
  assert.ok(report.confidencePct >= 60 && report.confidencePct <= 96);
  assert.equal(report.timeframes.length, 3);
  assert.equal(report.indicators.length, 6);
  assert.ok(report.keyLevels.some((k) => k.type === 'whale_bid'));
});

test('buildTechnicalAnalysisReport emits bearish confluence on multi-timeframe downtrend + ask pressure', () => {
  const c15m = makeTrendingCandles(90, 200, -0.004, true);
  const c1h = makeTrendingCandles(90, 220, -0.004, true);
  const c4h = makeTrendingCandles(90, 250, -0.004, false);

  const report = buildTechnicalAnalysisReport({
    symbol: 'ETHUSDT',
    candles15m: c15m,
    candles1h: c1h,
    candles4h: c4h,
    bidPressurePct: 26,
  });

  assert.ok(report.verdict === 'STRONG SELL' || report.verdict === 'SELL', `Got ${report.verdict}`);
  assert.equal(report.zones.bias, 'bearish');
});

test('detectSupportResistance extracts pivot zones cleanly', () => {
  const candles = makeTrendingCandles(60, 100, 0.0005);
  const price = candles.at(-1)!.close;
  const levels = detectSupportResistance(candles, price);
  assert.ok(levels.length > 0);
});

test('classifyNewsSentiment, matchesCoinNews, and formatRelativeTime behave accurately', () => {
  assert.equal(
    classifyNewsSentiment('Bitcoin surges to record high after institutional ETF inflows'),
    'BULLISH'
  );
  assert.equal(
    classifyNewsSentiment('Major crypto exchange hack triggers sharp liquidation sell-off'),
    'BEARISH'
  );
  assert.equal(
    classifyNewsSentiment('Weekly developer call scheduled for Friday afternoon'),
    'NEUTRAL'
  );

  const solArticle: NewsArticle = {
    id: '1',
    title: 'Solana DeFi activity expands across decentralized exchanges',
    body: 'Validators report strong throughput on Solana.',
    url: 'https://example.com/sol',
    source: 'CoinDesk',
    publishedAt: 1_700_000_000_000,
    categories: ['SOL', 'ALTCOIN'],
    tags: ['SOLANA'],
    sentiment: 'BULLISH',
  };

  assert.equal(matchesCoinNews(solArticle, 'SOLUSDT'), true);
  assert.equal(matchesCoinNews(solArticle, 'BTCUSDT'), false);
  assert.equal(formatRelativeTime(100_000, 100_000 + 8 * 60_000), '8m ago');
});
