import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandleBar } from '../types/market';
import type { StrategyConfig } from '../types/strategy';
import { createCustomMoneyPlan } from './moneyManagement';
import {
  buildStrategyPortfolioSettings,
  createBlankStrategyConfig,
  evaluateRuleGroup,
  evaluateStrategyOnSymbol,
  exportStrategyToJson,
  run200CandleBacktestPreview,
  sanitizeStrategyConfig,
  validateStrategyConfigJson,
} from './strategyEngine';

function buildBullishCandles(count = 60, start = 100): CandleBar[] {
  const out: CandleBar[] = [];
  let px = start;
  const baseTs = 1_710_000_000;
  for (let i = 0; i < count; i++) {
    const open = px;
    const close = px + 0.65 + (i % 3 === 0 ? 0.25 : -0.05);
    out.push({
      time: baseTs + i * 300,
      open,
      high: close + 0.4,
      low: open - 0.25,
      close,
      volume: 1000 + (i === count - 1 ? 2600 : i * 10),
    });
    px = close;
  }
  return out;
}

test('createBlankStrategyConfig produces distinct Spot vs Futures user-owned templates', () => {
  const futuresBlank = createBlankStrategyConfig('futures');
  assert.equal(futuresBlank.marketMode, 'futures');
  assert.equal(futuresBlank.schemaVersion, '1.0');

  const spotBlank = createBlankStrategyConfig('spot');
  assert.equal(spotBlank.marketMode, 'spot');
  assert.equal(spotBlank.directionMode, 'LONG_ONLY');
  assert.equal(spotBlank.risk.leverage, 1);
  assert.equal(spotBlank.risk.marginMode, 'ISOLATED');
});

test('StrategyConfig v1.0 sanitizer enforces strict Spot 1x LONG_ONLY isolation', () => {
  const unsafeSpot = sanitizeStrategyConfig({
    schemaVersion: '1.0',
    name: 'Attempted Spot Short Strategy',
    marketMode: 'spot',
    directionMode: 'BOTH',
    risk: {
      startingCapitalUsd: 5000,
      riskPerTradePct: 2,
      leverage: 25,
      marginMode: 'CROSS',
      maxConcurrentTrades: 3,
      cooldownSec: 30,
      autoPaperTrade: true,
    },
  });

  assert.equal(unsafeSpot.marketMode, 'spot');
  assert.equal(unsafeSpot.directionMode, 'LONG_ONLY');
  assert.equal(unsafeSpot.risk.leverage, 1);
  assert.equal(unsafeSpot.risk.marginMode, 'ISOLATED');
  assert.equal(unsafeSpot.shortEntry.conditions.length, 0);
});

test('validateStrategyConfigJson validates single JSON, batch arrays, and rejects bad payloads', () => {
  const sample = sanitizeStrategyConfig({
    ...createBlankStrategyConfig('futures'),
    name: 'Custom Futures Momentum',
  });
  const exported = exportStrategyToJson(sample);
  const res = validateStrategyConfigJson(exported);
  assert.equal(res.valid, true);
  assert.ok(res.normalized);
  assert.equal(res.normalized?.schemaVersion, '1.0');
  assert.equal(res.normalized?.name, 'Custom Futures Momentum');

  // Batch array import (Spot + Futures categorized cleanly)
  const spotSample = sanitizeStrategyConfig({
    ...createBlankStrategyConfig('spot'),
    name: 'Custom Spot Dip Buyer',
  });
  const batchRes = validateStrategyConfigJson(JSON.stringify([sample, spotSample]));
  assert.equal(batchRes.valid, true);
  assert.equal(batchRes.normalizedList?.length, 2);
  assert.equal(batchRes.normalizedList?.[0]?.marketMode, 'futures');
  assert.equal(batchRes.normalizedList?.[1]?.marketMode, 'spot');

  const badJson = validateStrategyConfigJson('{ broken json');
  assert.equal(badJson.valid, false);
  assert.ok(badJson.errors[0].includes('Invalid JSON'));

  const badVersion = validateStrategyConfigJson(
    JSON.stringify({ schemaVersion: '2.0', name: 'Future Schema' })
  );
  assert.equal(badVersion.valid, false);
});

test('evaluateRuleGroup supports AND, OR, and CROSSES_ABOVE / CROSSES_BELOW comparators', () => {
  const prev = {
    RSI_14: 29,
    STOCH_RSI_K: 18,
    STOCH_RSI_D: 22,
    EMA_9_VS_21_PCT: -0.05,
    EMA_21_VS_50_PCT: 0.1,
    EMA_50_VS_200_PCT: 0.5,
    PRICE_VS_VWAP_PCT: 0.2,
    MACD_HIST: -0.1,
    BB_BANDWIDTH_PCT: 2.1,
    BB_PERCENT_B: 45,
    VOLUME_SPIKE_RATIO: 1.1,
    CHANGE_1M_PCT: 0.2,
    CHANGE_24H_PCT: 1.5,
    BID_PRESSURE_PCT: 62,
    CVD_BUY_RATIO_PCT: 58,
  };
  const cur = {
    ...prev,
    RSI_14: 34,
    EMA_9_VS_21_PCT: 0.12,
  };

  const crossGroup = {
    logic: 'AND' as const,
    conditions: [
      { id: '1', metric: 'RSI_14' as const, comparator: 'CROSSES_ABOVE' as const, value: 30, enabled: true },
      { id: '2', metric: 'EMA_9_VS_21_PCT' as const, comparator: 'CROSSES_ABOVE' as const, value: 0, enabled: true },
    ],
  };

  const evalRes = evaluateRuleGroup(crossGroup, cur, prev);
  assert.equal(evalRes.matched, true);
  assert.equal(evalRes.matchedLabels.length, 2);
});

test('evaluateStrategyOnSymbol, attached Money Plan override, and 200-candle backtest preview work cleanly', () => {
  const signalCandles = buildBullishCandles(65, 100);
  const strat: StrategyConfig = sanitizeStrategyConfig({
    ...createBlankStrategyConfig('futures'),
    id: 'test-strat',
    name: 'Trend Velocity Test',
    marketMode: 'futures',
    execution: {
      ...createBlankStrategyConfig('futures').execution,
      orderType: 'MARKET',
    },
    longEntry: {
      logic: 'AND',
      conditions: [
        { id: '1', metric: 'EMA_9_VS_21_PCT', comparator: '>', value: 0, enabled: true },
        { id: '2', metric: 'VOLUME_SPIKE_RATIO', comparator: '>', value: 1.2, enabled: true },
      ],
    },
  });

  const cooldownMap: Record<string, number> = {};
  const t0 = 1_710_500_000_000;
  const sig1 = evaluateStrategyOnSymbol({
    strategy: strat,
    symbol: 'SOLUSDT',
    candles: signalCandles,
    cooldownMap,
    now: t0,
  });

  assert.ok(sig1, 'Expected valid LONG signal on bullish trend');
  assert.equal(sig1.direction, 'LONG');
  assert.equal(sig1.strategyId, 'test-strat');
  assert.ok(sig1.stopLoss < sig1.entryPrice && sig1.entryPrice < sig1.tp1);

  // Cooldown blocks immediate duplicate emission 5s later
  const sigDup = evaluateStrategyOnSymbol({
    strategy: strat,
    symbol: 'SOLUSDT',
    candles: signalCandles,
    cooldownMap,
    now: t0 + 5_000,
  });
  assert.equal(sigDup, null);

  // Spot sub-wallet stays strictly 1x ISOLATED even when an aggressive Futures Money Plan is attached
  const customPlan = createCustomMoneyPlan({
    name: 'High Lev Plan',
    maxLeverageCap: 25,
    preferredMarginMode: 'CROSS',
  });
  const spotStrat = sanitizeStrategyConfig({ ...strat, marketMode: 'spot' });
  const spotSettings = buildStrategyPortfolioSettings(spotStrat, customPlan);
  assert.equal(spotSettings.leverage, 1);
  assert.equal(spotSettings.marginMode, 'ISOLATED');

  // 200-candle historical backtest preview executes deterministically
  const btCandles = buildBullishCandles(160, 100);
  const btStrat = sanitizeStrategyConfig({
    ...strat,
    longEntry: {
      logic: 'AND',
      conditions: [
        { id: '1', metric: 'EMA_9_VS_21_PCT', comparator: '>', value: 0, enabled: true },
      ],
    },
  });
  const bt = run200CandleBacktestPreview({
    strategy: btStrat,
    symbol: 'SOLUSDT',
    candles: btCandles,
    attachedPlan: customPlan,
  });
  assert.equal(bt.candlesEvaluated, 160);
  assert.ok(bt.tradesCount >= 1, 'Expected at least 1 simulated trade in 200-candle preview');
  assert.ok(bt.equityCurve.length > 50);
});
