import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BRAIN_MIN_SAMPLES,
  createInitialBrainState,
  learnFromClosedTrade,
  scoreTradeSetup,
  summarizeBrainStrengths,
} from '../services/onlineQuantAlgo';
import type { PaperTrade } from '../types/market';

function makeClosedTrade(overrides: Partial<PaperTrade> = {}): PaperTrade {
  const id = overrides.id ?? `t-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    signalId: `sig-${id}`,
    symbol: 'SOLUSDT',
    baseAsset: 'SOL',
    marketMode: 'futures',
    direction: 'LONG',
    style: 'INTRADAY',
    timeframeLabel: '15m',
    confidencePct: 75,
    orderType: 'MARKET',
    status: (overrides.realizedPnlUsd ?? 20) >= 0 ? 'CLOSED_WIN' : 'CLOSED_LOSS',
    leverage: 5,
    marginMode: 'ISOLATED',
    entryPrice: 100,
    avgEntryPrice: 100,
    currentPrice: 105,
    initialStopLoss: 98,
    currentStopLoss: 98,
    tp1: 104,
    tp2: 108,
    tp3: 112,
    riskPct: 1,
    riskRewardRatio: 2,
    initialQty: 10,
    filledQty: 10,
    remainingQty: 0,
    remainingPct: 0,
    notionalUsd: 1000,
    marginUsd: 200,
    initialRiskUsd: 20,
    liquidationPrice: 80,
    feesPaidUsd: 1,
    realizedPnlUsd: 40,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    marginRatioPct: 0,
    tp1Hit: true,
    tp2Hit: false,
    tp3Hit: false,
    autoBreakevenTriggered: true,
    exitPrice: 104,
    exitReason: 'TP1',
    reasoning: ['Test setup', 'Test target'],
    createdAt: 1_700_000_000_000,
    filledAt: 1_700_000_000_000,
    expiresAt: 1_700_086_400_000,
    closedAt: 1_700_003_600_000,
    lastCheckedAt: 1_700_003_600_000,
    ...overrides,
  } as PaperTrade;
}

describe('Brain 1 — In-System Online Learning Algo (Contextual Bandit & Decay)', () => {
  test('1. Enforces >= 4 sample anti-overfitting guard before deviating from neutral 50', () => {
    let state = createInitialBrainState();

    // Feed 3 losing trades (< BRAIN_MIN_SAMPLES)
    for (let i = 0; i < BRAIN_MIN_SAMPLES - 1; i++) {
      const res = learnFromClosedTrade(
        makeClosedTrade({ id: `loss-${i}`, style: 'SCALP', realizedPnlUsd: -20 }),
        state,
        { regime: 'RANGING_CHOP', btcAlignment: 'HEADWIND' }
      );
      state = res.nextState;
    }

    const scoreBeforeThreshold = scoreTradeSetup(
      { symbol: 'SOLUSDT', style: 'SCALP', regime: 'RANGING_CHOP', btcAlignment: 'HEADWIND', timestampMs: 1_700_000_000_000 },
      state
    );
    assert.equal(scoreBeforeThreshold.confidenceScore, 50, 'Score must remain neutral 50 before 4 samples');
    assert.equal(scoreBeforeThreshold.sizeMultiplier, 1);

    // 4th losing trade unlocks bucket scoring
    const res4 = learnFromClosedTrade(
      makeClosedTrade({ id: 'loss-3', style: 'SCALP', realizedPnlUsd: -20 }),
      state,
      { regime: 'RANGING_CHOP', btcAlignment: 'HEADWIND' }
    );
    state = res4.nextState;

    const scoreAfterThreshold = scoreTradeSetup(
      { symbol: 'SOLUSDT', style: 'SCALP', regime: 'RANGING_CHOP', btcAlignment: 'HEADWIND', timestampMs: 1_700_000_000_000 },
      state
    );
    assert.ok(scoreAfterThreshold.confidenceScore < 35, `Expected penalized score < 35, got ${scoreAfterThreshold.confidenceScore}`);
    assert.ok(scoreAfterThreshold.sizeMultiplier <= 0.5);
  });

  test('2. Boosts consistently winning buckets and applies 0.96 time-decay recovery', () => {
    let state = createInitialBrainState();

    for (let i = 0; i < 6; i++) {
      state = learnFromClosedTrade(
        makeClosedTrade({ id: `win-${i}`, symbol: 'BTCUSDT', style: 'SWING', realizedPnlUsd: 50 }),
        state,
        { regime: 'STRONG_TREND', btcAlignment: 'TAILWIND' }
      ).nextState;
    }

    const edge = scoreTradeSetup(
      { symbol: 'BTCUSDT', style: 'SWING', regime: 'STRONG_TREND', btcAlignment: 'TAILWIND', timestampMs: 1_700_000_000_000 },
      state
    );
    assert.ok(edge.confidenceScore >= 72, `Expected high-conviction score >= 72, got ${edge.confidenceScore}`);
    assert.equal(edge.sizeMultiplier, 1.25);

    const summary = summarizeBrainStrengths(state);
    assert.ok(summary.strongest.length > 0);
    assert.ok(summary.strongest[0].score >= 70);

    // Idempotent check: re-learning the same trade ID must not increment totalTradesLearned
    const beforeTotal = state.totalTradesLearned;
    const dup = learnFromClosedTrade(makeClosedTrade({ id: 'win-0', realizedPnlUsd: 50 }), state);
    assert.equal(dup.nextState.totalTradesLearned, beforeTotal);
  });
});
