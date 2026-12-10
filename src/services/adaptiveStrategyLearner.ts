import type {
  FullTradeSignal,
  MarketMode,
  MarketPair,
  PaperPortfolioSettings,
  PaperTrade,
  ResolvedTradeTpStep,
  TradeDirection,
  TradeStyle,
} from '../types/market';
import type { StrategyConfig } from '../types/strategy';
import type {
  EvolutionChangeEntry,
  EvolutionEvidenceStats,
  ImprovedRuleLockKey,
  ImprovedSignalDecision,
  ImprovedStrategyProfile,
  InverseGeometryMode,
  LaneComparisonMetrics,
  StyleAdaptationMode,
  TradeLaneId,
  TradePostMortem,
} from '../types/learningLab';
import {
  computePortfolioStats,
  isActiveTradeStatus,
  isTerminalTradeStatus,
} from '../utils/paperTradingEngine';
import { calculateLiquidationPrice } from '../utils/moneyManagement';
import { sanitizeStrategyConfig } from '../utils/strategyEngine';
import {
  aggregateLossCauses,
  detectUnderperformingSymbols,
  extractEntryContextFromSignal,
} from './tradePostMortemEngine';

export const ALL_TRADE_STYLES: TradeStyle[] = ['SCALP', 'INTRADAY', 'BREAKOUT', 'SWING'];
export const MIN_SAMPLE_SIZE_FOR_MUTATION = 4;

export function createInitialImprovedProfile(now = Date.now()): ImprovedStrategyProfile {
  return {
    version: 1,
    updatedAt: now,
    styleModes: {
      SCALP: 'NORMAL',
      INTRADAY: 'NORMAL',
      BREAKOUT: 'NORMAL',
      SWING: 'NORMAL',
    },
    slMultiplier: 1.0,
    earlyBreakevenEnabled: false,
    earlyBreakevenTriggerR: 0.7,
    tp1Ratio: 1.5,
    minAdx: 20,
    minConfluenceScore: 75,
    requireBtcTailwind: false,
    minVolumeRatio: 1.2,
    mutedSymbols: [],
    lockedRules: {},
  };
}

function getStyleLockKey(style: TradeStyle): ImprovedRuleLockKey {
  switch (style) {
    case 'SCALP':
      return 'style_SCALP';
    case 'INTRADAY':
      return 'style_INTRADAY';
    case 'BREAKOUT':
      return 'style_BREAKOUT';
    case 'SWING':
      return 'style_SWING';
  }
}

function isClosedOutcomeTrade(t: PaperTrade): boolean {
  return (
    t.status === 'CLOSED_WIN' ||
    t.status === 'CLOSED_LOSS' ||
    t.status === 'CLOSED_BE' ||
    t.status === 'CLOSED_MANUAL' ||
    t.status === 'LIQUIDATED'
  );
}

function isWinningTrade(t: PaperTrade): boolean {
  return t.status === 'CLOSED_WIN' || (isClosedOutcomeTrade(t) && t.realizedPnlUsd > 0.05);
}

function isLosingTrade(t: PaperTrade): boolean {
  return (
    t.status === 'CLOSED_LOSS' ||
    t.status === 'LIQUIDATED' ||
    (isClosedOutcomeTrade(t) && t.realizedPnlUsd < -0.05)
  );
}

/**
 * Mirrors a Normal Paper Lab Futures trade into the isolated Inverse Shadow lane.
 * Strictly returns null in SPOT mode (no leveraged short selling on Spot).
 */
export function buildInverseShadowTrade(params: {
  normalTrade: PaperTrade;
  geometryMode: InverseGeometryMode;
  inverseSettings: PaperPortfolioSettings;
  inverseEquityUsd: number;
  now?: number;
}): PaperTrade | null {
  const { normalTrade, geometryMode, inverseSettings, inverseEquityUsd, now = Date.now() } = params;

  // Strict Spot isolation: Inverse Shadow is USD-M Futures only
  if (normalTrade.marketMode !== 'futures') {
    return null;
  }

  const inverseDirection: TradeDirection = normalTrade.direction === 'LONG' ? 'SHORT' : 'LONG';
  const isInvLong = inverseDirection === 'LONG';
  const dirSign = isInvLong ? 1 : -1;

  const entry = normalTrade.avgEntryPrice > 0 ? normalTrade.avgEntryPrice : normalTrade.entryPrice;
  if (!Number.isFinite(entry) || entry <= 0) {
    return null;
  }

  const normalSlDist = Math.max(
    entry * 0.001,
    Math.abs(entry - (normalTrade.initialStopLoss > 0 ? normalTrade.initialStopLoss : entry * (normalTrade.direction === 'LONG' ? 0.99 : 1.01)))
  );
  const normalTp1Dist = Math.max(
    entry * 0.001,
    Math.abs(normalTrade.tp1 > 0 ? normalTrade.tp1 - entry : normalSlDist * 1.5)
  );
  const normalTp2Dist = Math.max(
    normalTp1Dist * 1.25,
    Math.abs(normalTrade.tp2 > 0 ? normalTrade.tp2 - entry : normalTp1Dist * 1.65)
  );
  const normalTp3Dist = Math.max(
    normalTp2Dist * 1.25,
    Math.abs(normalTrade.tp3 > 0 ? normalTrade.tp3 - entry : normalTp1Dist * 2.4)
  );

  let invSlDist: number;
  let invTp1Dist: number;
  let invTp2Dist: number;
  let invTp3Dist: number;

  if (geometryMode === 'exact_swapped') {
    // Exact Swapped Levels: Normal's SL becomes Inverse's TP1; Normal's TP1 becomes Inverse's SL
    invTp1Dist = normalSlDist;
    invSlDist = normalTp1Dist;
    invTp2Dist = normalSlDist * 1.65;
    invTp3Dist = normalSlDist * 2.4;
  } else {
    // Symmetric R:R Mirror (Default): Exact mirrored SL & TP1/TP2/TP3 distances -> identical R:R
    invSlDist = normalSlDist;
    invTp1Dist = normalTp1Dist;
    invTp2Dist = normalTp2Dist;
    invTp3Dist = normalTp3Dist;
  }

  const invStopLoss = Math.max(entry * 0.0001, entry - dirSign * invSlDist);
  const invTp1 = Math.max(entry * 0.0001, entry + dirSign * invTp1Dist);
  const invTp2 = Math.max(entry * 0.0001, entry + dirSign * invTp2Dist);
  const invTp3 = Math.max(entry * 0.0001, entry + dirSign * invTp3Dist);

  const safeEquity = Math.max(100, inverseEquityUsd);
  const leverage = Math.max(1, Math.min(125, normalTrade.leverage || inverseSettings.leverage || 5));
  const riskFrac = Math.max(0.0005, invSlDist / entry);

  let marginUsd: number;
  let notionalUsd: number;
  if (inverseSettings.sizingMode === 'fixed_risk_usd' && inverseSettings.fixedRiskUsd && inverseSettings.fixedRiskUsd > 0) {
    const riskUsd = Math.min(safeEquity * 0.25, Math.max(5, inverseSettings.fixedRiskUsd));
    notionalUsd = Math.min(safeEquity * leverage * 0.25, riskUsd / riskFrac);
    marginUsd = notionalUsd / leverage;
  } else if (inverseSettings.sizingMode === 'risk_pct') {
    const riskUsd = safeEquity * (Math.max(0.25, Math.min(10, inverseSettings.riskPerTradePct)) / 100);
    notionalUsd = Math.min(safeEquity * leverage * 0.25, riskUsd / riskFrac);
    marginUsd = notionalUsd / leverage;
  } else {
    marginUsd = Math.min(safeEquity * 0.15, Math.max(25, normalTrade.marginUsd || inverseSettings.fixedMarginUsd));
    notionalUsd = marginUsd * leverage;
  }

  const initialQty = notionalUsd / entry;
  const initialRiskUsd = Math.max(1, initialQty * invSlDist);
  const riskPct = Number(((invSlDist / entry) * 100).toFixed(2));
  const riskRewardRatio = Number((invTp2Dist / Math.max(1e-9, invSlDist)).toFixed(2));

  const { liqPrice, mmr } = calculateLiquidationPrice({
    direction: inverseDirection,
    entryPrice: entry,
    leverage,
    marginMode: normalTrade.marginMode || inverseSettings.marginMode,
    notionalUsd,
    marketMode: 'futures',
  });

  const isImmediateActive = isActiveTradeStatus(normalTrade.status);
  const takerFeePct = inverseSettings.takerFeeRatePct ?? 0.05;
  const entryFee = isImmediateActive ? notionalUsd * (takerFeePct / 100) : 0;

  const tpTargets: ResolvedTradeTpStep[] = [
    {
      level: 1,
      price: invTp1,
      closePct: normalTrade.tpSplits?.[0] ?? 40,
      slAction: 'MOVE_TO_BREAKEVEN',
      hit: false,
    },
    {
      level: 2,
      price: invTp2,
      closePct: normalTrade.tpSplits?.[1] ?? 35,
      slAction: 'MOVE_TO_PREV_TP',
      hit: false,
    },
    {
      level: 3,
      price: invTp3,
      closePct: normalTrade.tpSplits?.[2] ?? 25,
      slAction: 'KEEP_CURRENT_SL',
      hit: false,
    },
  ];

  const mirroredContext = normalTrade.entryContext
    ? {
        ...normalTrade.entryContext,
        side: inverseDirection,
      }
    : undefined;

  return {
    ...normalTrade,
    id: `inv-${normalTrade.id}`,
    lane: 'inverse',
    linkedNormalTradeId: normalTrade.id,
    direction: inverseDirection,
    entryPrice: entry,
    avgEntryPrice: entry,
    initialStopLoss: invStopLoss,
    currentStopLoss: invStopLoss,
    tp1: invTp1,
    tp2: invTp2,
    tp3: invTp3,
    tp4: undefined,
    tp5: undefined,
    tpTargets,
    riskPct,
    riskRewardRatio,
    reasoning: [
      `Inverse Shadow (${geometryMode === 'exact_swapped' ? 'Exact Swapped SL/TP1' : 'Symmetric R:R Mirror'}) of ${normalTrade.direction} ${normalTrade.baseAsset}`,
      `Mirrored opposite side on USD-M Futures at $${entry.toPrecision(6)} to test directional edge.`,
    ],
    status: isImmediateActive ? 'ACTIVE' : 'PENDING_LIMIT',
    orderType: isImmediateActive ? 'MARKET' : 'LIMIT',
    marginUsd,
    leverage,
    notionalUsd,
    initialQty,
    filledQty: isImmediateActive ? initialQty : 0,
    remainingQty: initialQty,
    remainingPct: 100,
    initialRiskUsd,
    liquidationPrice: liqPrice,
    maintenanceMarginRate: mmr,
    marginRatioPct: 0,
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    tp4Hit: false,
    tp5Hit: false,
    autoBreakevenTriggered: false,
    earlyBreakevenTriggered: false,
    trailingActivated: false,
    trailingExtremePrice: undefined,
    trailingStopTriggerPrice: undefined,
    scaledRungs: undefined,
    realizedPnlUsd: -entryFee,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    feesPaidUsd: entryFee,
    currentPrice: entry,
    exitPrice: null,
    exitReason: null,
    createdAt: normalTrade.createdAt || now,
    filledAt: isImmediateActive ? (normalTrade.filledAt ?? now) : null,
    closedAt: null,
    lastCheckedAt: now,
    mfePrice: entry,
    maePrice: entry,
    mfePct: 0,
    mfeR: 0,
    maePct: 0,
    maeR: 0,
    entryContext: mirroredContext,
    postMortem: undefined,
  };
}

/**
 * Deterministic Self-Evolving Quant Strategy Learner.
 * Analyzes Normal + Inverse Shadow closed histories and Post-Mortem loss diagnoses,
 * enforcing strict minimum sample sizes (>= 4) to prevent overfitting and respecting user rule locks.
 */
export function evaluateAndEvolveProfile(params: {
  currentProfile: ImprovedStrategyProfile;
  normalTrades: PaperTrade[];
  inverseTrades: PaperTrade[];
  diagnoses: TradePostMortem[];
  trigger: 'AUTO' | 'MANUAL';
  now?: number;
}): {
  evolved: boolean;
  nextProfile: ImprovedStrategyProfile;
  changelogEntry: EvolutionChangeEntry | null;
  reasonIfUnchanged?: string;
} {
  const { currentProfile, normalTrades, inverseTrades, diagnoses, trigger, now = Date.now() } = params;

  const closedNormal = normalTrades.filter(isClosedOutcomeTrade);
  const closedInverse = inverseTrades.filter(isClosedOutcomeTrade);

  const nextProfile: ImprovedStrategyProfile = {
    ...currentProfile,
    styleModes: { ...currentProfile.styleModes },
    mutedSymbols: [...currentProfile.mutedSymbols],
    lockedRules: { ...currentProfile.lockedRules },
  };

  const changes: string[] = [];

  // Map Inverse trades by linkedNormalTradeId for exact paired analysis
  const inverseByNormalId = new Map<string, PaperTrade>();
  for (const inv of closedInverse) {
    if (inv.linkedNormalTradeId) {
      inverseByNormalId.set(inv.linkedNormalTradeId, inv);
    }
  }

  // 1. Per-Style Action Mode (NORMAL | INVERT | BLOCK)
  for (const style of ALL_TRADE_STYLES) {
    const lockKey = getStyleLockKey(style);
    if (nextProfile.lockedRules[lockKey]) continue;

    const styleNormals = closedNormal.filter((t) => t.style === style);
    const paired: Array<{ normal: PaperTrade; inverse: PaperTrade }> = [];
    for (const norm of styleNormals) {
      const inv = inverseByNormalId.get(norm.id);
      if (inv) {
        paired.push({ normal: norm, inverse: inv });
      }
    }

    // Fallback to unpaired same-style pools only if both sides have >= MIN_SAMPLE_SIZE_FOR_MUTATION
    const sampleNormals =
      paired.length >= MIN_SAMPLE_SIZE_FOR_MUTATION
        ? paired.map((p) => p.normal)
        : styleNormals;
    const sampleInverses =
      paired.length >= MIN_SAMPLE_SIZE_FOR_MUTATION
        ? paired.map((p) => p.inverse)
        : closedInverse.filter((t) => t.style === style);

    if (
      sampleNormals.length >= MIN_SAMPLE_SIZE_FOR_MUTATION &&
      sampleInverses.length >= MIN_SAMPLE_SIZE_FOR_MUTATION
    ) {
      const normWins = sampleNormals.filter(isWinningTrade).length;
      const normDecided = sampleNormals.filter((t) => isWinningTrade(t) || isLosingTrade(t)).length;
      const normWr = normDecided > 0 ? (normWins / normDecided) * 100 : 0;
      const normExp =
        sampleNormals.reduce((s, t) => s + t.realizedPnlUsd, 0) / sampleNormals.length;

      const invWins = sampleInverses.filter(isWinningTrade).length;
      const invDecided = sampleInverses.filter((t) => isWinningTrade(t) || isLosingTrade(t)).length;
      const invWr = invDecided > 0 ? (invWins / invDecided) * 100 : 0;
      const invExp =
        sampleInverses.reduce((s, t) => s + t.realizedPnlUsd, 0) / sampleInverses.length;

      const currentMode = nextProfile.styleModes[style];
      let targetMode: StyleAdaptationMode = currentMode;

      if (normWr < 38 && invWr >= 55) {
        targetMode = 'INVERT';
      } else if (normExp < 0 && invExp < 0) {
        targetMode = 'BLOCK';
      } else if (normWr >= 50 && normExp > 0 && currentMode !== 'NORMAL') {
        targetMode = 'NORMAL';
      }

      if (targetMode !== currentMode) {
        nextProfile.styleModes[style] = targetMode;
        changes.push(
          `${style}: ${currentMode} → ${targetMode} (Normal ${normWr.toFixed(0)}% WR / ${
            normExp >= 0 ? '+' : '-'
          }$${Math.abs(normExp).toFixed(1)} exp vs Inverse ${invWr.toFixed(0)}% WR / ${
            invExp >= 0 ? '+' : '-'
          }$${Math.abs(invExp).toFixed(1)} exp across ${sampleNormals.length} trades)`
        );
      }
    }
  }

  // 2 & 3. Dynamic SL/TP Calibration + Adaptive Regime/BTC/Volume Filters (requires >= 4 diagnosed losses)
  const aggregated = aggregateLossCauses(diagnoses);
  const causePct = new Map(aggregated.map((item) => [item.tag, item.pctOfLosses]));
  const totalDiagLosses = diagnoses.length;

  if (totalDiagLosses >= MIN_SAMPLE_SIZE_FOR_MUTATION) {
    // 2A. Stop Hunt / SL Too Tight >= 35% -> step SL multiplier (1.0 -> 1.2 -> 1.35 -> 1.5 cap)
    const stopHuntPct = causePct.get('STOP_HUNT_SL_TOO_TIGHT') ?? 0;
    if (!nextProfile.lockedRules.slMultiplier && stopHuntPct >= 35 && nextProfile.slMultiplier < 1.5) {
      const prevMult = nextProfile.slMultiplier;
      const nextMult =
        prevMult < 1.15 ? 1.2 : prevMult < 1.3 ? 1.35 : 1.5;
      if (nextMult > prevMult) {
        nextProfile.slMultiplier = nextMult;
        changes.push(
          `SL Buffer widened ${prevMult.toFixed(2)}× → ${nextMult.toFixed(2)}× (${stopHuntPct.toFixed(0)}% of ${totalDiagLosses} losses were Stop-Hunt / Tight SL)`
        );
      }
    }

    // 2B. Premature Reversal >= 35% -> enable Early BE at +0.7R & tighten TP1 ratio (1.5R -> 1.2R)
    const premRevPct = causePct.get('PREMATURE_REVERSAL') ?? 0;
    if (!nextProfile.lockedRules.earlyBreakeven && premRevPct >= 35) {
      let changedBe = false;
      if (!nextProfile.earlyBreakevenEnabled) {
        nextProfile.earlyBreakevenEnabled = true;
        nextProfile.earlyBreakevenTriggerR = 0.7;
        changedBe = true;
      }
      if (nextProfile.tp1Ratio > 1.2) {
        nextProfile.tp1Ratio = 1.2;
        changedBe = true;
      }
      if (changedBe) {
        changes.push(
          `Enabled Early Breakeven at +0.7R & tightened TP1 target to 1.2R (${premRevPct.toFixed(0)}% Premature Reversal losses)`
        );
      }
    }

    // 3A. Choppy Regime Fakeout > 25% -> raise minAdx (20 -> 24) & minConfluenceScore (75 -> 82)
    const chopPct = causePct.get('CHOPPY_REGIME_FAKEOUT') ?? 0;
    if (chopPct > 25) {
      if (!nextProfile.lockedRules.minAdx && nextProfile.minAdx < 24) {
        const prevAdx = nextProfile.minAdx;
        nextProfile.minAdx = 24;
        changes.push(
          `Raised Min ADX trend gate ${prevAdx} → 24 (${chopPct.toFixed(0)}% Choppy Regime losses)`
        );
      }
      if (!nextProfile.lockedRules.minConfluenceScore && nextProfile.minConfluenceScore < 82) {
        const prevConf = nextProfile.minConfluenceScore;
        nextProfile.minConfluenceScore = 82;
        changes.push(
          `Raised Min Confluence Score ${prevConf} → 82 (${chopPct.toFixed(0)}% Choppy Regime losses)`
        );
      }
    }

    // 3B. BTC Headwind > 25% -> require BTC tailwind
    const btcPct = causePct.get('BTC_HEADWIND') ?? 0;
    if (!nextProfile.lockedRules.requireBtcTailwind && btcPct > 25 && !nextProfile.requireBtcTailwind) {
      nextProfile.requireBtcTailwind = true;
      changes.push(
        `Enabled BTC Tailwind Lock (${btcPct.toFixed(0)}% of losses fought against BTC macro trend)`
      );
    }

    // 3C. Low Volume Trap > 25% -> raise minVolumeRatio (1.2 -> 1.4)
    const lowVolPct = causePct.get('LOW_VOLUME_TRAP') ?? 0;
    if (!nextProfile.lockedRules.minVolumeRatio && lowVolPct > 25 && nextProfile.minVolumeRatio < 1.4) {
      const prevVol = nextProfile.minVolumeRatio;
      nextProfile.minVolumeRatio = 1.4;
      changes.push(
        `Raised Min Volume Ratio ${prevVol.toFixed(1)}× → 1.4× (${lowVolPct.toFixed(0)}% Low-Volume Trap losses)`
      );
    }

    // 3D. Crowded Funding Flush > 25% -> raise minConfluenceScore to 82 if still below
    const fundingPct = causePct.get('CROWDED_FUNDING_FLUSH') ?? 0;
    if (
      !nextProfile.lockedRules.minConfluenceScore &&
      fundingPct > 25 &&
      nextProfile.minConfluenceScore < 82
    ) {
      const prevConf = nextProfile.minConfluenceScore;
      nextProfile.minConfluenceScore = 82;
      changes.push(
        `Raised Min Confluence Score ${prevConf} → 82 (${fundingPct.toFixed(0)}% Crowded Funding Flush losses)`
      );
    }
  }

  // 4. Underperforming Coin Quarantine (>= 3 consecutive losses in last 5 closed trades)
  if (!nextProfile.lockedRules.mutedSymbols) {
    const detectedMutes = detectUnderperformingSymbols(closedNormal);
    const newlyMuted = detectedMutes.filter((sym) => !nextProfile.mutedSymbols.includes(sym));
    if (newlyMuted.length > 0) {
      nextProfile.mutedSymbols = Array.from(
        new Set([...nextProfile.mutedSymbols, ...newlyMuted])
      ).sort();
      changes.push(
        `Quarantined ${newlyMuted.join(', ')} (>= 3 consecutive losses in last 5 closed trades)`
      );
    }
  }

  if (changes.length === 0) {
    const sampleCount = Math.max(closedNormal.length, totalDiagLosses);
    const reasonIfUnchanged =
      sampleCount < MIN_SAMPLE_SIZE_FOR_MUTATION
        ? `Collecting evidence: ${sampleCount}/${MIN_SAMPLE_SIZE_FOR_MUTATION} closed trades needed before mutating rules (anti-overfitting guard).`
        : 'All active strategy rules already match current statistical thresholds — no mutation needed.';
    return {
      evolved: false,
      nextProfile: currentProfile,
      changelogEntry: null,
      reasonIfUnchanged,
    };
  }

  const fromVersion = currentProfile.version;
  const toVersion = fromVersion + 1;
  nextProfile.version = toVersion;
  nextProfile.updatedAt = now;

  const normWins = closedNormal.filter(isWinningTrade).length;
  const normDecided = closedNormal.filter((t) => isWinningTrade(t) || isLosingTrade(t)).length;
  const invWins = closedInverse.filter(isWinningTrade).length;
  const invDecided = closedInverse.filter((t) => isWinningTrade(t) || isLosingTrade(t)).length;
  const topCause = aggregated[0]?.count > 0 ? aggregated[0] : null;

  const evidenceStats: EvolutionEvidenceStats = {
    normalClosedCount: closedNormal.length,
    inverseClosedCount: closedInverse.length,
    diagnosedLossCount: totalDiagLosses,
    normalWinRatePct: normDecided > 0 ? Number(((normWins / normDecided) * 100).toFixed(1)) : 0,
    inverseWinRatePct: invDecided > 0 ? Number(((invWins / invDecided) * 100).toFixed(1)) : 0,
    topLossCause: topCause ? topCause.tag : null,
    topLossCausePct: topCause ? topCause.pctOfLosses : 0,
  };

  const changelogEntry: EvolutionChangeEntry = {
    id: `evo-v${toVersion}-${now}`,
    fromVersion,
    toVersion,
    timestamp: now,
    trigger,
    sampleSize: Math.max(closedNormal.length, totalDiagLosses),
    summary: `Evolved v${fromVersion} → v${toVersion}: ${changes.length} rule ${
      changes.length === 1 ? 'adaptation' : 'adaptations'
    } applied`,
    changes,
    evidenceStats,
    snapshot: {
      ...nextProfile,
      styleModes: { ...nextProfile.styleModes },
      mutedSymbols: [...nextProfile.mutedSymbols],
      lockedRules: { ...nextProfile.lockedRules },
    },
  };

  return {
    evolved: true,
    nextProfile,
    changelogEntry,
  };
}

/**
 * Runs an incoming signal through the active ImprovedStrategyProfile.
 * Returns an explicit audit decision (ACCEPTED | INVERTED | BLOCKED) plus the transformed
 * FullTradeSignal ready for paper execution (with SL widening, TP1 tightening, and Early BE).
 */
export function evaluateSignalThroughImprovedProfile(
  signal: FullTradeSignal,
  profile: ImprovedStrategyProfile,
  pair?: MarketPair | null,
  now = Date.now()
): {
  decision: ImprovedSignalDecision;
  transformedSignal: FullTradeSignal | null;
  earlyBreakevenAtR?: number;
} {
  const ctx = extractEntryContextFromSignal(signal, pair);
  const reasons: string[] = [];
  const appliedAdjustments: string[] = [];

  // 1. Coin Quarantine Check
  if (profile.mutedSymbols.includes(signal.symbol)) {
    reasons.push(`${signal.baseAsset} is quarantined due to recent consecutive losses.`);
  }

  // 2. Per-Style Mode Check
  const styleMode = profile.styleModes[signal.style] ?? 'NORMAL';
  if (styleMode === 'BLOCK') {
    reasons.push(`${signal.style} style is BLOCKED (negative expectancy on both Normal & Inverse lanes).`);
  }

  // 3. Confluence Score Gate
  if (signal.confidencePct < profile.minConfluenceScore) {
    reasons.push(
      `Confluence ${signal.confidencePct.toFixed(0)}% is below evolved minimum ${profile.minConfluenceScore}%.`
    );
  }

  // 4. ADX / Regime Gate
  if (ctx.adx !== null && ctx.adx < profile.minAdx) {
    reasons.push(`ADX ${ctx.adx.toFixed(1)} is below evolved trend floor ${profile.minAdx}.`);
  } else if (profile.minAdx >= 24 && ctx.regime === 'RANGING_CHOP') {
    reasons.push('Blocked in RANGING_CHOP regime by evolved trend filter.');
  }

  // 5. Volume Ratio Gate
  if (ctx.volumeRatio !== null && ctx.volumeRatio < profile.minVolumeRatio) {
    reasons.push(
      `Volume ratio ${ctx.volumeRatio.toFixed(2)}× is below evolved threshold ${profile.minVolumeRatio.toFixed(2)}×.`
    );
  }

  // 6. Determine Effective Direction (NORMAL vs INVERT)
  let finalDirection: TradeDirection = signal.direction;
  let wasInverted = false;
  if (styleMode === 'INVERT') {
    if (signal.marketMode === 'spot') {
      reasons.push(
        `${signal.style} is set to INVERT, but Spot mode cannot short-sell — setup blocked.`
      );
    } else {
      finalDirection = signal.direction === 'LONG' ? 'SHORT' : 'LONG';
      wasInverted = true;
      appliedAdjustments.push(
        `Auto-Inverted ${signal.style}: ${signal.direction} → ${finalDirection}`
      );
    }
  }

  // 7. BTC Macro Tailwind Gate (checked against finalDirection for altcoins)
  if (profile.requireBtcTailwind && signal.symbol !== 'BTCUSDT') {
    const fightsBtc =
      (finalDirection === 'LONG' && ctx.btcBias === 'BEARISH') ||
      (finalDirection === 'SHORT' && ctx.btcBias === 'BULLISH') ||
      (!wasInverted && ctx.btcAlignment === 'HEADWIND');
    if (fightsBtc) {
      reasons.push(
        `BTC Tailwind Lock blocked ${finalDirection} ${signal.baseAsset} against ${ctx.btcBias ?? 'HEADWIND'} BTC bias.`
      );
    }
  }

  if (reasons.length > 0) {
    return {
      decision: {
        id: `dec-${signal.id}-v${profile.version}-${now}`,
        timestamp: now,
        signalId: signal.id,
        symbol: signal.symbol,
        baseAsset: signal.baseAsset,
        marketMode: signal.marketMode,
        style: signal.style,
        originalDirection: signal.direction,
        finalDirection: null,
        action: 'BLOCKED',
        reasons,
        appliedAdjustments: [],
        profileVersion: profile.version,
      },
      transformedSignal: null,
    };
  }

  // Build transformed signal geometry
  const entry = signal.entryPrice;
  const baseSlDist = Math.max(entry * 0.001, Math.abs(entry - signal.stopLoss));
  const scaledSlDist = baseSlDist * Math.max(1.0, Math.min(1.5, profile.slMultiplier));
  const dirSign = finalDirection === 'LONG' ? 1 : -1;

  if (profile.slMultiplier > 1.001) {
    appliedAdjustments.push(`SL Buffer ${profile.slMultiplier.toFixed(2)}×`);
  }

  const baseTp1Dist = Math.max(entry * 0.001, Math.abs(signal.tp1 - entry));
  const baseTp2Dist = Math.max(baseTp1Dist * 1.25, Math.abs(signal.tp2 - entry));
  const baseTp3Dist = Math.max(baseTp2Dist * 1.25, Math.abs(signal.tp3 - entry));

  let tp1Dist = baseTp1Dist;
  if (profile.tp1Ratio < 1.49) {
    tp1Dist = Math.min(baseTp1Dist, scaledSlDist * profile.tp1Ratio);
    appliedAdjustments.push(`TP1 tightened to ${profile.tp1Ratio.toFixed(1)}R`);
  }
  const tp2Dist = Math.max(tp1Dist * 1.35, baseTp2Dist);
  const tp3Dist = Math.max(tp2Dist * 1.35, baseTp3Dist);

  const newSl = Math.max(entry * 0.0001, entry - dirSign * scaledSlDist);
  const newTp1 = Math.max(entry * 0.0001, entry + dirSign * tp1Dist);
  const newTp2 = Math.max(entry * 0.0001, entry + dirSign * tp2Dist);
  const newTp3 = Math.max(entry * 0.0001, entry + dirSign * tp3Dist);

  if (profile.earlyBreakevenEnabled) {
    appliedAdjustments.push(`Early BE +${profile.earlyBreakevenTriggerR.toFixed(1)}R`);
  }

  const transformedSignal: FullTradeSignal = {
    ...signal,
    id: `imp-v${profile.version}-${signal.id}`,
    direction: finalDirection,
    stopLoss: newSl,
    tp1: newTp1,
    tp2: newTp2,
    tp3: newTp3,
    tpTargets: undefined,
    riskPct: Number(((scaledSlDist / entry) * 100).toFixed(2)),
    tp1Pct: Number(((tp1Dist / entry) * 100).toFixed(2)),
    tp2Pct: Number(((tp2Dist / entry) * 100).toFixed(2)),
    tp3Pct: Number(((tp3Dist / entry) * 100).toFixed(2)),
    riskRewardRatio: Number((tp2Dist / Math.max(1e-9, scaledSlDist)).toFixed(2)),
    reasoning: [
      `Improved Strategy v${profile.version} (${wasInverted ? 'Auto-Inverted' : 'Filtered & Calibrated'})`,
      appliedAdjustments.length > 0
        ? `Applied: ${appliedAdjustments.join(' · ')}`
        : signal.reasoning[1],
    ],
  };

  return {
    decision: {
      id: `dec-${signal.id}-v${profile.version}-${now}`,
      timestamp: now,
      signalId: signal.id,
      symbol: signal.symbol,
      baseAsset: signal.baseAsset,
      marketMode: signal.marketMode,
      style: signal.style,
      originalDirection: signal.direction,
      finalDirection,
      action: wasInverted ? 'INVERTED' : 'ACCEPTED',
      reasons: [
        wasInverted
          ? `Passed all v${profile.version} filters and auto-inverted ${signal.style} direction.`
          : `Passed all v${profile.version} confluence, regime, volume & quarantine gates.`,
      ],
      appliedAdjustments,
      profileVersion: profile.version,
    },
    transformedSignal,
    earlyBreakevenAtR: profile.earlyBreakevenEnabled ? profile.earlyBreakevenTriggerR : undefined,
  };
}

/**
 * Computes consistent 3-way comparison scorecard metrics using the exact same
 * calculatePaperPortfolioStats math engine as Paper Lab.
 */
export function computeLaneComparisonMetrics(params: {
  lane: TradeLaneId;
  label: string;
  subtitle: string;
  trades: PaperTrade[];
  settings: PaperPortfolioSettings;
  prices: Record<string, number>;
  isAvailableInCurrentMode?: boolean;
}): LaneComparisonMetrics {
  const {
    lane,
    label,
    subtitle,
    trades,
    settings,
    prices,
    isAvailableInCurrentMode = true,
  } = params;

  const stats = computePortfolioStats(trades, settings, prices);
  const netPnlUsd = stats.equityUsd - stats.startingBalance;
  const netPnlPct =
    stats.startingBalance > 0 ? (netPnlUsd / stats.startingBalance) * 100 : 0;

  // Peak-to-trough max drawdown % across equityCurve + live equity
  let peakEquity = Math.max(1, stats.startingBalance);
  let maxDrawdownPct = 0;
  for (const pt of stats.equityCurve) {
    if (pt.equity > peakEquity) peakEquity = pt.equity;
    const dd = ((peakEquity - pt.equity) / peakEquity) * 100;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;
  }
  if (stats.equityUsd > peakEquity) peakEquity = stats.equityUsd;
  const liveDd = ((peakEquity - stats.equityUsd) / peakEquity) * 100;
  if (liveDd > maxDrawdownPct) maxDrawdownPct = liveDd;

  return {
    lane,
    label,
    subtitle,
    startingBalance: stats.startingBalance,
    equityUsd: stats.equityUsd,
    netPnlUsd: Number(netPnlUsd.toFixed(2)),
    netPnlPct: Number(netPnlPct.toFixed(2)),
    realizedPnlUsd: Number(stats.realizedPnlUsd.toFixed(2)),
    unrealizedPnlUsd: Number(stats.unrealizedPnlUsd.toFixed(2)),
    winRatePct: Number(stats.winRatePct.toFixed(1)),
    profitFactor: Number(stats.profitFactor.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    closedTrades: stats.closedCount,
    activeTrades: stats.activeCount,
    pendingOrders: stats.pendingCount + stats.untriggeredCount,
    wins: stats.wins,
    losses: stats.losses,
    breakevens: stats.breakevens,
    isAvailableInCurrentMode,
  };
}

/**
 * Identifies the winning lane across Normal, Inverse Shadow, and Improved Strategy
 * based on highest Net Return % among available lanes with at least 1 closed or active trade.
 */
export function selectWinningLane(metrics: LaneComparisonMetrics[]): TradeLaneId | null {
  const eligible = metrics.filter(
    (m) => m.isAvailableInCurrentMode && (m.closedTrades > 0 || m.activeTrades > 0)
  );
  if (eligible.length === 0) return null;
  const sorted = [...eligible].sort((a, b) => {
    if (Math.abs(b.netPnlPct - a.netPnlPct) > 0.01) {
      return b.netPnlPct - a.netPnlPct;
    }
    if (Math.abs(b.profitFactor - a.profitFactor) > 0.01) {
      return b.profitFactor - a.profitFactor;
    }
    return b.winRatePct - a.winRatePct;
  });
  return sorted[0].lane;
}

/**
 * Exports the current ImprovedStrategyProfile as a valid StrategyConfig v1.0 JSON payload
 * directly compatible with Strategy Arena's `validateStrategyConfigJson` importer.
 */
export function exportImprovedProfileAsStrategyConfig(
  profile: ImprovedStrategyProfile,
  marketMode: MarketMode = 'futures',
  now = Date.now()
): StrategyConfig {
  const isSpot = marketMode === 'spot';
  const invertedStyles = ALL_TRADE_STYLES.filter((s) => profile.styleModes[s] === 'INVERT');
  const blockedStyles = ALL_TRADE_STYLES.filter((s) => profile.styleModes[s] === 'BLOCK');
  const preferredStyle =
    ALL_TRADE_STYLES.find((s) => profile.styleModes[s] !== 'BLOCK') ?? 'INTRADAY';

  const baseAtrSl = Number((1.4 * profile.slMultiplier).toFixed(2));
  const tp1RR = Number(profile.tp1Ratio.toFixed(2));
  const tp2RR = Number(Math.max(tp1RR + 1.0, 2.5).toFixed(2));
  const tp3RR = Number(Math.max(tp2RR + 1.5, 4.0).toFixed(2));

  const tags = [
    'ADAPTIVE_LAB',
    `V${profile.version}`,
    isSpot ? 'SPOT' : 'FUTURES',
    ...(profile.earlyBreakevenEnabled ? ['EARLY_BE_0.7R'] : []),
    ...(profile.requireBtcTailwind ? ['BTC_TAILWIND'] : []),
    ...(invertedStyles.length > 0 ? [`INVERT_${invertedStyles[0]}`] : []),
  ];

  const descriptionParts = [
    `Self-Evolved Paper Lab Strategy v${profile.version}.`,
    `SL Buffer ${profile.slMultiplier.toFixed(2)}× (${baseAtrSl}× ATR), TP1 ${tp1RR}R.`,
    `Min ADX ${profile.minAdx}, Min Confluence ${profile.minConfluenceScore}%, Min Volume ${profile.minVolumeRatio.toFixed(1)}×.`,
    profile.earlyBreakevenEnabled ? `Early BE active at +${profile.earlyBreakevenTriggerR}R.` : '',
    profile.requireBtcTailwind ? 'BTC Tailwind Lock enabled.' : '',
    invertedStyles.length > 0 ? `Auto-Inverted styles: ${invertedStyles.join(', ')}.` : '',
    blockedStyles.length > 0 ? `Blocked styles: ${blockedStyles.join(', ')}.` : '',
    profile.mutedSymbols.length > 0 ? `Quarantined: ${profile.mutedSymbols.join(', ')}.` : '',
  ].filter(Boolean);

  const raw: Partial<StrategyConfig> = {
    schemaVersion: '1.0',
    id: `adaptive-improved-v${profile.version}-${marketMode}`,
    name: `Adaptive Improved Strategy v${profile.version} (${isSpot ? 'Spot' : 'Futures'})`,
    description: descriptionParts.join(' '),
    author: 'Paper Lab Self-Learning Engine',
    tags,
    marketMode,
    universeMode: 'TOP_VOLUME',
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'].filter(
      (s) => !profile.mutedSymbols.includes(s)
    ),
    topVolumeLimit: 8,
    timeframe: preferredStyle === 'SCALP' ? '5m' : preferredStyle === 'SWING' ? '1h' : '15m',
    directionMode: isSpot ? 'LONG_ONLY' : 'BOTH',
    longEntry: {
      logic: 'AND',
      conditions: [
        {
          id: 'imp-l1',
          metric: 'EMA_9_VS_21_PCT',
          comparator: '>',
          value: 0.05,
          enabled: true,
        },
        {
          id: 'imp-l2',
          metric: 'VOLUME_SPIKE_RATIO',
          comparator: '>=',
          value: Number(profile.minVolumeRatio.toFixed(2)),
          enabled: true,
        },
        {
          id: 'imp-l3',
          metric: 'RSI_14',
          comparator: '>=',
          value: profile.minConfluenceScore >= 82 ? 55 : 52,
          enabled: true,
        },
      ],
    },
    shortEntry: isSpot
      ? { logic: 'AND', conditions: [] }
      : {
          logic: 'AND',
          conditions: [
            {
              id: 'imp-s1',
              metric: 'EMA_9_VS_21_PCT',
              comparator: '<',
              value: -0.05,
              enabled: true,
            },
            {
              id: 'imp-s2',
              metric: 'VOLUME_SPIKE_RATIO',
              comparator: '>=',
              value: Number(profile.minVolumeRatio.toFixed(2)),
              enabled: true,
            },
            {
              id: 'imp-s3',
              metric: 'RSI_14',
              comparator: '<=',
              value: profile.minConfluenceScore >= 82 ? 45 : 48,
              enabled: true,
            },
          ],
        },
    execution: {
      style: preferredStyle,
      orderType: 'MARKET',
      entryPullbackPct: 0.05,
      stopLossMode: 'ATR_MULT',
      stopLossValue: baseAtrSl,
      tp1RR,
      tp2RR,
      tp3RR,
      tpSplits: [40, 35, 25],
      autoBreakevenOnTp1: true,
      trailingStopCallbackPct: profile.earlyBreakevenEnabled ? 0.5 : 0.7,
    },
    risk: {
      startingCapitalUsd: 10_000,
      riskPerTradePct: 1.0,
      leverage: isSpot ? 1 : 5,
      marginMode: 'ISOLATED',
      maxConcurrentTrades: 4,
      cooldownSec: 90,
      autoPaperTrade: true,
    },
    attachedMoneyPlanId: null,
    createdAt: now,
    updatedAt: now,
  };

  return sanitizeStrategyConfig(raw);
}

/**
 * Helper: checks whether a closed trade should receive a post-mortem loss diagnosis.
 */
export function shouldDiagnoseClosedTrade(trade: PaperTrade): boolean {
  if (!isTerminalTradeStatus(trade.status)) return false;
  if (trade.status === 'EXPIRED' || trade.status === 'CANCELED') return false;
  return (
    trade.status === 'CLOSED_LOSS' ||
    trade.status === 'LIQUIDATED' ||
    trade.realizedPnlUsd < -0.05
  );
}
