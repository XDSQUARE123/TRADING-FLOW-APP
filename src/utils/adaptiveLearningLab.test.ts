import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  FullTradeSignal,
  PaperTrade,
  TradeStyle,
} from '../types/market';
import type { TradeEntryContext } from '../types/learningLab';
import {
  DEFAULT_PAPER_SETTINGS,
  createPaperTradeFromSignal,
  evaluatePaperTradeTick,
} from './paperTradingEngine';
import {
  aggregateLossCauses,
  detectUnderperformingSymbols,
  diagnoseClosedTrade,
  updateTradeExcursion,
} from '../services/tradePostMortemEngine';
import {
  buildInverseShadowTrade,
  computeLaneComparisonMetrics,
  createInitialImprovedProfile,
  evaluateAndEvolveProfile,
  evaluateSignalThroughImprovedProfile,
  exportImprovedProfileAsStrategyConfig,
  selectWinningLane,
} from '../services/adaptiveStrategyLearner';
import { validateStrategyConfigJson } from './strategyEngine';

function makeSignal(overrides: Partial<FullTradeSignal> = {}): FullTradeSignal {
  const now = 1_735_000_000_000;
  return {
    id: `sig-${Math.random().toString(36).slice(2, 8)}`,
    symbol: 'SOLUSDT',
    baseAsset: 'SOL',
    marketMode: 'futures',
    direction: 'LONG',
    style: 'SCALP',
    timeframeLabel: '5m',
    confidencePct: 84,
    referencePrice: 100,
    entryPrice: 100,
    stopLoss: 98,
    tp1: 103,
    tp2: 105,
    tp3: 108,
    riskPct: 2.0,
    tp1Pct: 3.0,
    tp2Pct: 5.0,
    tp3Pct: 8.0,
    riskRewardRatio: 2.5,
    reasoning: ['Test signal reason 1', 'Test signal reason 2'],
    createdAt: now,
    expiresAt: now + 3_600_000,
    recommendedLeverage: 5,
    recommendedMarginMode: 'ISOLATED',
    suggestedOrderType: 'MARKET',
    suggestedOrderLabel: 'MARKET',
    trailingStopSuggestion: { triggerAfter: 'TP1', callbackRatePct: 0.6, label: '0.6%' },
    tp1RoePct: 15,
    tp2RoePct: 25,
    tp3RoePct: 40,
    estimatedLiqPrice: 82,
    volumeRatio: 1.5,
    regime: {
      regime: 'TRENDING_UP',
      adx14: 26,
      plusDi: 28,
      minusDi: 12,
      bbBandwidthPct: 2.4,
      avgBandwidthPct: 2.1,
      label: 'Trending Up',
      detail: 'ADX 26',
    },
    btcAlignment: {
      status: 'TAILWIND',
      btcBias: 'BULLISH',
      badgeLabel: 'BTC Tailwind',
      scoreDelta: 8,
      blocked: false,
      detail: 'Aligned with BTC',
    },
    derivatives: {
      symbol: 'SOLUSDT',
      markPrice: 100,
      indexPrice: 100,
      fundingRatePct: 0.01,
      nextFundingTime: now + 3_600_000,
      openInterestUsd: 500_000_000,
      openInterestContracts: 5_000_000,
      oiDelta15mPct: 0.4,
      oiDelta1hPct: 1.1,
      priceDelta1hPct: 0.8,
      classification: 'STRONG_TREND',
      label: 'Strong Trend',
      detail: 'Balanced funding',
      fetchedAt: now,
      isFallback: false,
    },
    ...overrides,
  };
}

function makeClosedTrade(params: {
  id: string;
  symbol?: string;
  style?: TradeStyle;
  direction?: 'LONG' | 'SHORT';
  marketMode?: 'spot' | 'futures';
  entryPrice?: number;
  stopLoss?: number;
  exitPrice?: number;
  realizedPnlUsd: number;
  status: 'CLOSED_WIN' | 'CLOSED_LOSS' | 'CLOSED_BE';
  mfeR?: number;
  mfePct?: number;
  maeR?: number;
  maePct?: number;
  closedAt?: number;
  linkedNormalTradeId?: string;
  lane?: 'normal' | 'inverse' | 'improved';
  entryContext?: Partial<TradeEntryContext>;
}): PaperTrade {
  const sig = makeSignal({
    id: params.id,
    symbol: params.symbol ?? 'SOLUSDT',
    baseAsset: (params.symbol ?? 'SOLUSDT').replace(/USDT$/, ''),
    style: params.style ?? 'SCALP',
    direction: params.direction ?? 'LONG',
    marketMode: params.marketMode ?? 'futures',
    entryPrice: params.entryPrice ?? 100,
    stopLoss: params.stopLoss ?? (params.direction === 'SHORT' ? 102 : 98),
    tp1: params.direction === 'SHORT' ? 97 : 103,
    tp2: params.direction === 'SHORT' ? 95 : 105,
    tp3: params.direction === 'SHORT' ? 92 : 108,
  });
  const base = createPaperTradeFromSignal(sig, DEFAULT_PAPER_SETTINGS, 10_000);
  const ctx: TradeEntryContext = {
    style: sig.style,
    side: sig.direction,
    symbol: sig.symbol,
    marketMode: sig.marketMode,
    adx: 26,
    regime: 'TRENDING_UP',
    btcBias: 'BULLISH',
    btcAlignment: 'TAILWIND',
    volumeRatio: 1.5,
    fundingRatePct: 0.01,
    confluenceScore: 84,
    rsi14: 56,
    atr14: 1.0,
    capturedAt: sig.createdAt,
    ...(params.entryContext ?? {}),
  };

  return {
    ...base,
    id: params.id,
    lane: params.lane ?? 'normal',
    linkedNormalTradeId: params.linkedNormalTradeId,
    status: params.status,
    remainingQty: 0,
    remainingPct: 0,
    realizedPnlUsd: params.realizedPnlUsd,
    exitPrice: params.exitPrice ?? (params.status === 'CLOSED_LOSS' ? base.initialStopLoss : base.tp2),
    exitReason: params.status === 'CLOSED_LOSS' ? 'SL HIT' : 'TP2 HIT',
    closedAt: params.closedAt ?? Date.now(),
    mfeR: params.mfeR ?? 0.2,
    mfePct: params.mfePct ?? 0.4,
    maeR: params.maeR ?? 1.0,
    maePct: params.maePct ?? 2.0,
    entryContext: ctx,
  };
}

describe('Part 1: MFE/MAE Live Excursion & Post-Mortem Loss Diagnostic Engine', () => {
  it('tracks live MFE & MAE in % and R-multiples and triggers Early Breakeven at +0.7R', () => {
    const sig = makeSignal({ entryPrice: 100, stopLoss: 98, tp1: 103, tp2: 105, tp3: 108 });
    const base = createPaperTradeFromSignal(sig, DEFAULT_PAPER_SETTINGS, 10_000);
    const active: PaperTrade = {
      ...base,
      status: 'ACTIVE',
      filledAt: Date.now(),
      filledQty: base.initialQty,
      remainingQty: base.initialQty,
      earlyBreakevenAtR: 0.7,
      earlyBreakevenTriggered: false,
    };

    // Move favorably +1.5 points (+0.75R, since risk dist = 2.0) -> must record MFE 0.75R & shift SL to BE+buffer!
    const t1 = evaluatePaperTradeTick(active, 101.5, Date.now() + 1000, DEFAULT_PAPER_SETTINGS);
    assert.equal(t1.mfeR, 0.75);
    assert.equal(t1.mfePct, 1.5);
    assert.equal(t1.earlyBreakevenTriggered, true);
    assert.ok(t1.currentStopLoss >= 100, 'SL must tighten to breakeven + fee buffer at +0.7R');

    // Now price reverses back to 99.8 -> protected by Early BE instead of taking full -1R stop loss!
    const t2 = evaluatePaperTradeTick(t1, 99.8, Date.now() + 2000, DEFAULT_PAPER_SETTINGS);
    assert.ok(t2.status === 'CLOSED_BE' || t2.status === 'CLOSED_WIN');
    assert.equal(t2.exitReason, 'EARLY BE PROTECTED');
    assert.ok(t2.realizedPnlUsd >= 0, 'Early BE buffer should protect capital against fee bleed');
  });

  it('tracks MAE cleanly on adverse ticks without erasing peak MFE', () => {
    const sig = makeSignal({ entryPrice: 100, stopLoss: 98 });
    const t0 = createPaperTradeFromSignal(sig, DEFAULT_PAPER_SETTINGS, 10_000);
    const ex1 = updateTradeExcursion(t0, 101.6);
    assert.equal(ex1.mfeR, 0.8);
    const ex2 = updateTradeExcursion({ ...t0, ...ex1 }, 98.8);
    assert.equal(ex2.mfeR, 0.8);
    assert.equal(ex2.maeR, 0.6);
    assert.equal(ex2.maePct, 1.2);
  });

  it('accurately diagnoses all 7 structured root-cause tags', () => {
    // 1. STOP_HUNT_SL_TOO_TIGHT (swept SL then rebounded in intended direction + tight ATR)
    const stopHuntTrade = makeClosedTrade({
      id: 'loss-stophunt',
      entryPrice: 100,
      stopLoss: 99,
      realizedPnlUsd: -100,
      status: 'CLOSED_LOSS',
      entryContext: { atr14: 1.5 }, // SL dist 1.0 < 1.2 * 1.5 (1.8)
    });
    const d1 = diagnoseClosedTrade(stopHuntTrade, 101.2);
    assert.ok(d1.causes.includes('STOP_HUNT_SL_TOO_TIGHT'));

    // 2. PREMATURE_REVERSAL (MFE >= 0.7R before hitting SL)
    const premRevTrade = makeClosedTrade({
      id: 'loss-premrev',
      realizedPnlUsd: -100,
      status: 'CLOSED_LOSS',
      mfeR: 0.85,
      mfePct: 1.7,
    });
    const d2 = diagnoseClosedTrade(premRevTrade);
    assert.ok(d2.causes.includes('PREMATURE_REVERSAL'));

    // 3. CHOPPY_REGIME_FAKEOUT (ADX < 20 or RANGING_CHOP)
    const chopTrade = makeClosedTrade({
      id: 'loss-chop',
      realizedPnlUsd: -100,
      status: 'CLOSED_LOSS',
      entryContext: { adx: 15.2, regime: 'RANGING_CHOP' },
    });
    const d3 = diagnoseClosedTrade(chopTrade);
    assert.ok(d3.causes.includes('CHOPPY_REGIME_FAKEOUT'));

    // 4. BTC_HEADWIND
    const btcTrade = makeClosedTrade({
      id: 'loss-btc',
      symbol: 'ETHUSDT',
      direction: 'LONG',
      realizedPnlUsd: -100,
      status: 'CLOSED_LOSS',
      entryContext: { btcBias: 'BEARISH', btcAlignment: 'HEADWIND' },
    });
    const d4 = diagnoseClosedTrade(btcTrade);
    assert.ok(d4.causes.includes('BTC_HEADWIND'));

    // 5. CROWDED_FUNDING_FLUSH (Long into >= +0.05% funding)
    const fundTrade = makeClosedTrade({
      id: 'loss-funding',
      direction: 'LONG',
      marketMode: 'futures',
      realizedPnlUsd: -100,
      status: 'CLOSED_LOSS',
      entryContext: { fundingRatePct: 0.065 },
    });
    const d5 = diagnoseClosedTrade(fundTrade);
    assert.ok(d5.causes.includes('CROWDED_FUNDING_FLUSH'));

    // 6. LOW_VOLUME_TRAP (volumeRatio < 1.1)
    const lowVolTrade = makeClosedTrade({
      id: 'loss-lowvol',
      realizedPnlUsd: -100,
      status: 'CLOSED_LOSS',
      entryContext: { volumeRatio: 0.78 },
    });
    const d6 = diagnoseClosedTrade(lowVolTrade);
    assert.ok(d6.causes.includes('LOW_VOLUME_TRAP'));

    // 7. DIRECTIONAL_INVERSION_ALPHA (paired Inverse Shadow won cleanly)
    const invWin = makeClosedTrade({
      id: 'inv-loss-stophunt',
      direction: 'SHORT',
      realizedPnlUsd: 220,
      status: 'CLOSED_WIN',
      lane: 'inverse',
      linkedNormalTradeId: 'loss-stophunt',
    });
    const d7 = diagnoseClosedTrade(stopHuntTrade, null, invWin);
    assert.ok(d7.causes.includes('DIRECTIONAL_INVERSION_ALPHA'));
    assert.equal(d7.pairedInverseOutcome, 'WIN');

    const summary = aggregateLossCauses([d1, d2, d3, d4, d5, d6, d7]);
    assert.equal(summary.length, 7);
    assert.ok(summary.every((s) => s.count >= 1));
  });
});

describe('Part 2: Futures-Only Inverse Shadow Mirror Engine', () => {
  it('strictly refuses to mirror SPOT trades', () => {
    const spotSig = makeSignal({ marketMode: 'spot', direction: 'LONG' });
    const spotTrade = createPaperTradeFromSignal(spotSig, DEFAULT_PAPER_SETTINGS, 10_000);
    const inv = buildInverseShadowTrade({
      normalTrade: spotTrade,
      geometryMode: 'symmetric_rr',
      inverseSettings: DEFAULT_PAPER_SETTINGS,
      inverseEquityUsd: 10_000,
    });
    assert.equal(inv, null);
  });

  it('mirrors Symmetric R:R identically to the opposite side on Futures', () => {
    const futSig = makeSignal({
      marketMode: 'futures',
      direction: 'LONG',
      entryPrice: 100,
      stopLoss: 98, // 2 below
      tp1: 103, // 3 above
      tp2: 105, // 5 above
      tp3: 108, // 8 above
    });
    const normal = createPaperTradeFromSignal(futSig, DEFAULT_PAPER_SETTINGS, 10_000);
    const inv = buildInverseShadowTrade({
      normalTrade: normal,
      geometryMode: 'symmetric_rr',
      inverseSettings: DEFAULT_PAPER_SETTINGS,
      inverseEquityUsd: 10_000,
    });
    assert.ok(inv);
    assert.equal(inv.direction, 'SHORT');
    assert.equal(inv.lane, 'inverse');
    assert.equal(inv.linkedNormalTradeId, normal.id);
    assert.equal(inv.entryPrice, 100);
    assert.equal(inv.initialStopLoss, 102);
    assert.equal(inv.tp1, 97);
    assert.equal(inv.tp2, 95);
    assert.equal(inv.tp3, 92);
    assert.equal(inv.riskRewardRatio, 2.5);
  });

  it('swaps Normal SL <-> TP1 cleanly in exact_swapped mode', () => {
    const futSig = makeSignal({
      marketMode: 'futures',
      direction: 'LONG',
      entryPrice: 100,
      stopLoss: 98, // dist 2
      tp1: 103, // dist 3
      tp2: 105,
      tp3: 108,
    });
    const normal = createPaperTradeFromSignal(futSig, DEFAULT_PAPER_SETTINGS, 10_000);
    const inv = buildInverseShadowTrade({
      normalTrade: normal,
      geometryMode: 'exact_swapped',
      inverseSettings: DEFAULT_PAPER_SETTINGS,
      inverseEquityUsd: 10_000,
    });
    assert.ok(inv);
    assert.equal(inv.direction, 'SHORT');
    assert.equal(inv.tp1, 98, 'Normal SL (98) becomes Inverse TP1 (98)');
    assert.equal(inv.initialStopLoss, 103, 'Normal TP1 (103) becomes Inverse SL (103)');
  });
});

describe('Part 3: Self-Evolving Quant Strategy Learner & StrategyConfig v1.0 Export', () => {
  it('enforces >= 4 trade anti-overfitting guard before mutating rules', () => {
    const profile = createInitialImprovedProfile();
    const normalTrades = [
      makeClosedTrade({ id: 'n1', style: 'SCALP', realizedPnlUsd: -100, status: 'CLOSED_LOSS' }),
      makeClosedTrade({ id: 'n2', style: 'SCALP', realizedPnlUsd: -100, status: 'CLOSED_LOSS' }),
      makeClosedTrade({ id: 'n3', style: 'SCALP', realizedPnlUsd: -100, status: 'CLOSED_LOSS' }),
    ];
    const inverseTrades = normalTrades.map((n) =>
      makeClosedTrade({
        id: `inv-${n.id}`,
        style: 'SCALP',
        direction: 'SHORT',
        realizedPnlUsd: 200,
        status: 'CLOSED_WIN',
        lane: 'inverse',
        linkedNormalTradeId: n.id,
      })
    );
    const diagnoses = normalTrades.map((t) => diagnoseClosedTrade(t));

    // Note: symbol quarantine triggers on 3 consecutive losses of SOLUSDT; test style/SL rules with 3 distinct symbols
    const distinctNormals = normalTrades.map((t, i) => ({
      ...t,
      symbol: ['BTCUSDT', 'ETHUSDT', 'BNBUSDT'][i],
    }));
    const distinctInverses = inverseTrades.map((t, i) => ({
      ...t,
      symbol: ['BTCUSDT', 'ETHUSDT', 'BNBUSDT'][i],
    }));

    const res = evaluateAndEvolveProfile({
      currentProfile: profile,
      normalTrades: distinctNormals,
      inverseTrades: distinctInverses,
      diagnoses,
      trigger: 'MANUAL',
    });
    assert.equal(res.evolved, false);
    assert.equal(res.nextProfile.version, 1);
    assert.equal(res.nextProfile.styleModes.SCALP, 'NORMAL');
  });

  it('evolves SCALP -> INVERT, BREAKOUT -> BLOCK, SL widening, Early BE, Regime/BTC/Vol filters, and Coin Quarantine', () => {
    const profile = createInitialImprovedProfile();

    // 4 paired SCALP trades: Normal 25% WR (1W/3L), Inverse 75% WR (3W/1L) -> SCALP = INVERT
    const scalpNormals = [0, 1, 2, 3].map((i) =>
      makeClosedTrade({
        id: `sc-${i}`,
        symbol: i === 0 ? 'ETHUSDT' : 'DOGEUSDT', // DOGE gets 3 consecutive losses -> Quarantined!
        style: 'SCALP',
        realizedPnlUsd: i === 0 ? 150 : -100,
        status: i === 0 ? 'CLOSED_WIN' : 'CLOSED_LOSS',
        closedAt: 1_735_000_000_000 + i * 1000,
        mfeR: 0.8, // Premature reversal on losses
        entryContext: {
          atr14: 2.5, // Stop hunt / tight SL (SL dist 2 < 1.2 * 2.5)
          adx: 16, // Choppy regime
          regime: 'RANGING_CHOP',
          btcBias: 'BEARISH',
          btcAlignment: 'HEADWIND',
          volumeRatio: 0.85, // Low volume trap
        },
      })
    );
    const scalpInverses = scalpNormals.map((n, i) =>
      makeClosedTrade({
        id: `inv-sc-${i}`,
        symbol: n.symbol,
        style: 'SCALP',
        direction: 'SHORT',
        realizedPnlUsd: i === 0 ? -100 : 180,
        status: i === 0 ? 'CLOSED_LOSS' : 'CLOSED_WIN',
        lane: 'inverse',
        linkedNormalTradeId: n.id,
      })
    );

    // 4 paired BREAKOUT trades: BOTH Normal & Inverse negative expectancy -> BREAKOUT = BLOCK
    const brkNormals = [0, 1, 2, 3].map((i) =>
      makeClosedTrade({
        id: `bk-${i}`,
        symbol: ['BTCUSDT', 'AVAXUSDT', 'LINKUSDT', 'ADAUSDT'][i],
        style: 'BREAKOUT',
        realizedPnlUsd: -120,
        status: 'CLOSED_LOSS',
        mfeR: 0.78,
        entryContext: {
          atr14: 2.5,
          adx: 15,
          regime: 'RANGING_CHOP',
          btcBias: 'BEARISH',
          btcAlignment: 'HEADWIND',
          volumeRatio: 0.9,
        },
      })
    );
    const brkInverses = brkNormals.map((n, i) =>
      makeClosedTrade({
        id: `inv-bk-${i}`,
        symbol: n.symbol,
        style: 'BREAKOUT',
        direction: 'SHORT',
        realizedPnlUsd: -80,
        status: 'CLOSED_LOSS',
        lane: 'inverse',
        linkedNormalTradeId: n.id,
      })
    );

    const allNormals = [...scalpNormals, ...brkNormals];
    const allInverses = [...scalpInverses, ...brkInverses];
    const diagnoses = allNormals
      .filter((t) => t.status === 'CLOSED_LOSS')
      .map((t) =>
        diagnoseClosedTrade(
          t,
          null,
          allInverses.find((inv) => inv.linkedNormalTradeId === t.id)
        )
      );

    // Lock minAdx to prove manual rule locks are never overwritten
    const lockedProfile = {
      ...profile,
      lockedRules: { minAdx: true },
    };

    const evo = evaluateAndEvolveProfile({
      currentProfile: lockedProfile,
      normalTrades: allNormals,
      inverseTrades: allInverses,
      diagnoses,
      trigger: 'AUTO',
    });

    assert.equal(evo.evolved, true);
    assert.equal(evo.nextProfile.version, 2);
    assert.equal(evo.nextProfile.styleModes.SCALP, 'INVERT');
    assert.equal(evo.nextProfile.styleModes.BREAKOUT, 'BLOCK');
    assert.equal(evo.nextProfile.slMultiplier, 1.2);
    assert.equal(evo.nextProfile.earlyBreakevenEnabled, true);
    assert.equal(evo.nextProfile.earlyBreakevenTriggerR, 0.7);
    assert.equal(evo.nextProfile.tp1Ratio, 1.2);
    assert.equal(evo.nextProfile.minAdx, 20, 'Locked minAdx rule must remain untouched');
    assert.equal(evo.nextProfile.minConfluenceScore, 82);
    assert.equal(evo.nextProfile.requireBtcTailwind, true);
    assert.equal(evo.nextProfile.minVolumeRatio, 1.4);
    assert.ok(evo.nextProfile.mutedSymbols.includes('DOGEUSDT'));
    assert.ok(evo.changelogEntry && evo.changelogEntry.changes.length >= 6);

    // Verify symbol quarantine helper directly
    assert.deepEqual(detectUnderperformingSymbols(scalpNormals), ['DOGEUSDT']);

    // Verify signal gate applies INVERT, SL widening (1.2x), TP1 tightening (1.2R), and Early BE (+0.7R)
    const scalpSig = makeSignal({
      symbol: 'ETHUSDT',
      baseAsset: 'ETH',
      style: 'SCALP',
      direction: 'LONG',
      entryPrice: 100,
      stopLoss: 98, // base SL dist = 2.0 -> widened 1.2x = 2.4
      tp1: 104,
      tp2: 106,
      tp3: 109,
      confidencePct: 86,
      volumeRatio: 1.8,
      btcAlignment: {
        status: 'HEADWIND',
        btcBias: 'BEARISH', // When inverted to SHORT, BEARISH BTC becomes a TAILWIND!
        badgeLabel: 'Headwind',
        scoreDelta: -5,
        blocked: false,
        detail: 'BTC Bearish',
      },
    });
    const gated = evaluateSignalThroughImprovedProfile(scalpSig, evo.nextProfile);
    assert.equal(gated.decision.action, 'INVERTED');
    assert.ok(gated.transformedSignal);
    assert.equal(gated.transformedSignal.direction, 'SHORT');
    assert.equal(Number(gated.transformedSignal.stopLoss.toFixed(2)), 102.4);
    assert.equal(gated.earlyBreakevenAtR, 0.7);

    // Verify quarantined DOGEUSDT is blocked
    const dogeGate = evaluateSignalThroughImprovedProfile(
      makeSignal({ symbol: 'DOGEUSDT', baseAsset: 'DOGE', style: 'INTRADAY', confidencePct: 90 }),
      evo.nextProfile
    );
    assert.equal(dogeGate.decision.action, 'BLOCKED');
    assert.equal(dogeGate.transformedSignal, null);

    // Verify Spot cannot invert into a Short
    const spotInvertGate = evaluateSignalThroughImprovedProfile(
      makeSignal({ marketMode: 'spot', style: 'SCALP', confidencePct: 90 }),
      evo.nextProfile
    );
    assert.equal(spotInvertGate.decision.action, 'BLOCKED');

    // Verify StrategyConfig v1.0 JSON export passes Strategy Arena's strict validator!
    const exportedCfg = exportImprovedProfileAsStrategyConfig(evo.nextProfile, 'futures');
    const validation = validateStrategyConfigJson(JSON.stringify(exportedCfg));
    assert.equal(validation.valid, true, `Exported StrategyConfig must validate cleanly: ${validation.errors.join(', ')}`);
    assert.equal(exportedCfg.schemaVersion, '1.0');
    assert.equal(exportedCfg.execution.tp1RR, 1.2);
  });

  it('computes 3-lane scorecard metrics and highlights the leading lane accurately', () => {
    const normalTrade = makeClosedTrade({ id: 'n-w', realizedPnlUsd: -150, status: 'CLOSED_LOSS' });
    const inverseTrade = makeClosedTrade({ id: 'i-w', realizedPnlUsd: 260, status: 'CLOSED_WIN', lane: 'inverse' });
    const improvedTrade = makeClosedTrade({ id: 'm-w', realizedPnlUsd: 420, status: 'CLOSED_WIN', lane: 'improved' });

    const metrics = [
      computeLaneComparisonMetrics({
        lane: 'normal',
        label: 'Normal',
        subtitle: 'Base',
        trades: [normalTrade],
        settings: DEFAULT_PAPER_SETTINGS,
        prices: {},
      }),
      computeLaneComparisonMetrics({
        lane: 'inverse',
        label: 'Inverse',
        subtitle: 'Mirror',
        trades: [inverseTrade],
        settings: DEFAULT_PAPER_SETTINGS,
        prices: {},
      }),
      computeLaneComparisonMetrics({
        lane: 'improved',
        label: 'Improved',
        subtitle: 'Evolved',
        trades: [improvedTrade],
        settings: DEFAULT_PAPER_SETTINGS,
        prices: {},
      }),
    ];

    assert.equal(selectWinningLane(metrics), 'improved');
    assert.ok(metrics[2].equityUsd > metrics[1].equityUsd);
    assert.ok(metrics[1].equityUsd > metrics[0].equityUsd);
  });
});
