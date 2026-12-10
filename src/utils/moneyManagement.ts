import type {
  CompoundingPoint,
  CompoundingSimulationResult,
  DrawdownHealth,
  MarginMode,
  MarketMode,
  MoneyManagementPlan,
  MoneyPlanTpTarget,
  PaperPortfolioSettings,
  PaperPortfolioStats,
  PaperTrade,
  PositionSizingCalculation,
  PresetMoneyPlanId,
  StreakAutomationRules,
  TradeDirection,
  TradeStyle,
} from '../types/market';

export const DEFAULT_STREAK_RULES: StreakAutomationRules = {
  reduceAfterLossesEnabled: true,
  lossStreakTrigger: 2,
  lossRiskCutPct: 40,
  boostAfterWinsEnabled: false,
  winStreakTrigger: 3,
  winRiskBoostPct: 25,
  maxRiskCapPct: 2.5,
};

export function buildDefaultTpTargets(
  splits: [number, number, number] = [40, 35, 25],
  autoBe = true
): MoneyPlanTpTarget[] {
  return [
    {
      level: 1,
      triggerMode: 'RR_MULTIPLE',
      triggerValue: 1.5,
      closePct: splits[0],
      slAction: autoBe ? 'MOVE_TO_BREAKEVEN' : 'KEEP_CURRENT_SL',
      slBufferPct: 0.15,
      trailingCallbackPct: 0.5,
    },
    {
      level: 2,
      triggerMode: 'RR_MULTIPLE',
      triggerValue: 2.5,
      closePct: splits[1],
      slAction: 'MOVE_TO_PREV_TP',
      slBufferPct: 0.15,
      trailingCallbackPct: 0.5,
    },
    {
      level: 3,
      triggerMode: 'RR_MULTIPLE',
      triggerValue: 4.0,
      closePct: splits[2],
      slAction: 'ACTIVATE_TRAILING_STOP',
      slBufferPct: 0.15,
      trailingCallbackPct: 0.6,
    },
  ];
}

export function getEffectivePlanTpTargets(plan: MoneyManagementPlan): MoneyPlanTpTarget[] {
  if (Array.isArray(plan.tpTargets) && plan.tpTargets.length >= 1 && plan.tpTargets.length <= 5) {
    return plan.tpTargets;
  }
  return buildDefaultTpTargets(plan.tpSplits, plan.autoBreakevenOnTp1);
}

export function validateTpTargetsTotal(targets: MoneyPlanTpTarget[]): {
  valid: boolean;
  totalPct: number;
} {
  const sum = targets.reduce((acc, t) => acc + (Number(t.closePct) || 0), 0);
  const rounded = Math.round(sum * 100) / 100;
  return {
    valid: targets.length >= 1 && targets.length <= 5 && Math.abs(rounded - 100) < 0.05,
    totalPct: rounded,
  };
}

/**
 * Normalizes 1–5 TP close percentages so they sum cleanly to 100%.
 */
export function autoBalanceTpTargets(targets: MoneyPlanTpTarget[]): MoneyPlanTpTarget[] {
  if (targets.length === 0) return buildDefaultTpTargets();
  const capped = targets.slice(0, 5);
  const rawSum = capped.reduce((s, t) => s + Math.max(1, Number(t.closePct) || 0), 0);

  let running = 0;
  return capped.map((t, idx) => {
    const level = (idx + 1) as 1 | 2 | 3 | 4 | 5;
    if (idx === capped.length - 1) {
      return { ...t, level, closePct: Math.max(1, 100 - running) };
    }
    const share =
      rawSum > 0
        ? Math.max(5, Math.round((Math.max(1, Number(t.closePct) || 1) / rawSum) * 100))
        : Math.floor(100 / capped.length);
    const bounded = Math.min(share, 100 - running - (capped.length - 1 - idx));
    running += bounded;
    return { ...t, level, closePct: bounded };
  });
}

export function formatTpSlActionSummary(target: MoneyPlanTpTarget): string {
  switch (target.slAction) {
    case 'KEEP_CURRENT_SL':
      return 'Keep SL';
    case 'MOVE_TO_BREAKEVEN':
      return 'SL to Breakeven';
    case 'MOVE_TO_ENTRY_BUFFER':
      return `SL to Entry +${(target.slBufferPct ?? 0.15).toFixed(2)}%`;
    case 'MOVE_TO_PREV_TP':
      return target.level > 1 ? `SL locks at TP${target.level - 1}` : 'SL to Breakeven';
    case 'ACTIVATE_TRAILING_STOP':
      return `Trail ${(target.trailingCallbackPct ?? 0.5).toFixed(2)}%`;
  }
}

export function buildAutomationFlowPreview(targets: MoneyPlanTpTarget[]): string[] {
  return targets.map((t) => {
    const trig =
      t.triggerMode === 'RR_MULTIPLE'
        ? `+${t.triggerValue.toFixed(1)}R`
        : `+${t.triggerValue.toFixed(2)}%`;
    return `TP${t.level} (${trig}): Collect ${t.closePct}% + ${formatTpSlActionSummary(t)}`;
  });
}

/**
 * Standard Binance USD-M Futures Maintenance Margin Rate (MMR) tier lookup by notional USD.
 */
export function getBinanceMaintenanceMarginRate(notionalUsd: number): number {
  const n = Math.abs(notionalUsd);
  if (n <= 50_000) return 0.004; // 0.40%
  if (n <= 250_000) return 0.005; // 0.50%
  if (n <= 1_000_000) return 0.01; // 1.00%
  if (n <= 5_000_000) return 0.025; // 2.50%
  return 0.05; // 5.00%
}

/**
 * Computes realistic Isolated or Cross Liquidation Price using Binance MMR formulas.
 * Spot (or 1x non-leveraged) returns 0 (no forced liquidation).
 */
export function calculateLiquidationPrice(params: {
  direction: TradeDirection;
  entryPrice: number;
  leverage: number;
  marginMode: MarginMode;
  notionalUsd: number;
  crossExtraBufferUsd?: number;
  marketMode?: MarketMode;
}): { liqPrice: number; mmr: number } {
  const {
    direction,
    entryPrice,
    leverage,
    marginMode,
    notionalUsd,
    crossExtraBufferUsd = 0,
    marketMode = 'futures',
  } = params;

  if (entryPrice <= 0 || leverage <= 1 || marketMode === 'spot') {
    return { liqPrice: 0, mmr: 0 };
  }

  const mmr = getBinanceMaintenanceMarginRate(notionalUsd);
  const initialMarginRate = 1 / Math.max(1, leverage);
  const extraBufferRate =
    marginMode === 'CROSS' && notionalUsd > 0
      ? Math.max(0, crossExtraBufferUsd) / notionalUsd
      : 0;

  const effectiveMarginRate = initialMarginRate + extraBufferRate;

  if (direction === 'LONG') {
    const raw = (entryPrice * (1 - effectiveMarginRate)) / Math.max(0.001, 1 - mmr);
    return { liqPrice: Math.max(0, raw), mmr };
  }

  const raw = (entryPrice * (1 + effectiveMarginRate)) / (1 + mmr);
  return { liqPrice: raw, mmr };
}

export function calculateMaxSafeLeverage(
  riskPct: number,
  safetyFactor = 1.75,
  mmr = 0.004
): number {
  const slFrac = Math.max(0.0015, riskPct / 100);
  const requiredMarginFrac = slFrac * safetyFactor + mmr;
  const rawMax = Math.floor(1 / requiredMarginFrac);
  return Math.max(1, Math.min(125, rawMax));
}

export function computeSafeRecommendedLeverage(params: {
  style: TradeStyle;
  riskPct: number;
  marketMode: MarketMode;
}): { leverage: number; marginMode: MarginMode } {
  const { style, riskPct, marketMode } = params;
  if (marketMode === 'spot') {
    return { leverage: 1, marginMode: 'ISOLATED' };
  }

  const styleRanges: Record<
    TradeStyle,
    { min: number; max: number; safetyMult: number; mode: MarginMode }
  > = {
    SCALP: { min: 5, max: 20, safetyMult: 1.75, mode: 'ISOLATED' },
    BREAKOUT: { min: 4, max: 15, safetyMult: 1.85, mode: 'ISOLATED' },
    INTRADAY: { min: 3, max: 10, safetyMult: 1.9, mode: 'ISOLATED' },
    SWING: { min: 2, max: 5, safetyMult: 2.0, mode: 'ISOLATED' },
  };

  const spec = styleRanges[style];
  const mathMax = calculateMaxSafeLeverage(riskPct, spec.safetyMult, 0.004);
  const safeLev = Math.max(1, Math.min(spec.max, mathMax));

  return {
    leverage: safeLev,
    marginMode: spec.mode,
  };
}

/**
 * Preset Institutional Money Management Plans (Plans A–E).
 */
export const MONEY_MANAGEMENT_PLANS: Record<PresetMoneyPlanId, MoneyManagementPlan> = {
  PLAN_A: {
    id: 'PLAN_A',
    code: 'Plan A',
    name: 'Capital Preservation',
    subtitle: 'Conservative survival profile with low leverage cap & strict daily stop.',
    badge: 'CONSERVATIVE',
    riskSizingMode: 'COMPOUNDING_PCT',
    fixedRiskUsd: 75,
    riskPerTradePct: 0.75,
    maxLeverageCap: 5,
    preferredMarginMode: 'ISOLATED',
    maxConcurrentTrades: 2,
    dailyLossLimitPct: 2.5,
    overallDrawdownLimitPct: 6.0,
    dailyProfitTargetPct: 3.0,
    dailyProfitAutoPauseEnabled: false,
    weeklyProfitTargetPct: 4.0,
    autoBreakevenOnTp1: true,
    tpSplits: [50, 30, 20],
    tpTargets: buildDefaultTpTargets([50, 30, 20], true),
    compoundingEnabled: false,
    antiMartingaleEnabled: false,
    circuitBreakerEnabled: true,
    capitalAllocation: {
      coreSwingPct: 50,
      intradayScalpPct: 20,
      emergencyReservePct: 30,
    },
  },
  PLAN_B: {
    id: 'PLAN_B',
    code: 'Plan B',
    name: 'Balanced Compounding Growth',
    subtitle: 'Dynamic compounding risk per trade with TP1 partial close + Auto-BE.',
    badge: 'STANDARD',
    riskSizingMode: 'COMPOUNDING_PCT',
    fixedRiskUsd: 150,
    riskPerTradePct: 1.5,
    maxLeverageCap: 15,
    preferredMarginMode: 'ISOLATED',
    maxConcurrentTrades: 4,
    dailyLossLimitPct: 5.0,
    overallDrawdownLimitPct: 12.0,
    dailyProfitTargetPct: 6.0,
    dailyProfitAutoPauseEnabled: false,
    weeklyProfitTargetPct: 8.0,
    autoBreakevenOnTp1: true,
    tpSplits: [40, 35, 25],
    tpTargets: buildDefaultTpTargets([40, 35, 25], true),
    compoundingEnabled: true,
    antiMartingaleEnabled: false,
    circuitBreakerEnabled: true,
    capitalAllocation: {
      coreSwingPct: 40,
      intradayScalpPct: 40,
      emergencyReservePct: 20,
    },
  },
  PLAN_C: {
    id: 'PLAN_C',
    code: 'Plan C',
    name: 'Prop-Firm Challenge Guardrail',
    subtitle: 'Strict 1% risk with hard 4% Daily & 8% Overall auto-lock drawdown circuit breakers.',
    badge: 'FUNDED RULES',
    riskSizingMode: 'COMPOUNDING_PCT',
    fixedRiskUsd: 100,
    riskPerTradePct: 1.0,
    maxLeverageCap: 10,
    preferredMarginMode: 'ISOLATED',
    maxConcurrentTrades: 3,
    dailyLossLimitPct: 4.0,
    overallDrawdownLimitPct: 8.0,
    dailyProfitTargetPct: 4.0,
    dailyProfitAutoPauseEnabled: true,
    weeklyProfitTargetPct: 6.0,
    autoBreakevenOnTp1: true,
    tpSplits: [40, 35, 25],
    tpTargets: buildDefaultTpTargets([40, 35, 25], true),
    compoundingEnabled: false,
    antiMartingaleEnabled: false,
    circuitBreakerEnabled: true,
    capitalAllocation: {
      coreSwingPct: 35,
      intradayScalpPct: 35,
      emergencyReservePct: 30,
    },
  },
  PLAN_D: {
    id: 'PLAN_D',
    code: 'Plan D',
    name: 'Anti-Martingale Momentum',
    subtitle: 'Scales risk up to 2.0% on 2+ win streaks and cuts to 0.5% after 2 losses to halt tilt.',
    badge: 'ADAPTIVE',
    riskSizingMode: 'COMPOUNDING_PCT',
    fixedRiskUsd: 100,
    riskPerTradePct: 1.0,
    minRiskPct: 0.5,
    maxRiskPct: 2.0,
    maxLeverageCap: 15,
    preferredMarginMode: 'ISOLATED',
    maxConcurrentTrades: 4,
    dailyLossLimitPct: 4.5,
    overallDrawdownLimitPct: 10.0,
    dailyProfitTargetPct: 6.0,
    dailyProfitAutoPauseEnabled: false,
    weeklyProfitTargetPct: 10.0,
    autoBreakevenOnTp1: true,
    tpSplits: [35, 35, 30],
    tpTargets: buildDefaultTpTargets([35, 35, 30], true),
    compoundingEnabled: true,
    antiMartingaleEnabled: true,
    circuitBreakerEnabled: true,
    capitalAllocation: {
      coreSwingPct: 35,
      intradayScalpPct: 45,
      emergencyReservePct: 20,
    },
  },
  PLAN_E: {
    id: 'PLAN_E',
    code: 'Plan E',
    name: 'Custom Automation Plan',
    subtitle: 'Configurable 1–5 TP automation chain, dynamic SL rules, risk sizing, and streak guardrails.',
    badge: 'CUSTOM',
    isCustom: true,
    riskSizingMode: 'COMPOUNDING_PCT',
    fixedRiskUsd: 150,
    riskPerTradePct: 1.5,
    maxLeverageCap: 20,
    preferredMarginMode: 'ISOLATED',
    maxConcurrentTrades: 5,
    dailyLossLimitPct: 5.0,
    overallDrawdownLimitPct: 12.0,
    dailyProfitTargetPct: 6.0,
    dailyProfitAutoPauseEnabled: false,
    weeklyProfitTargetPct: 10.0,
    autoBreakevenOnTp1: true,
    tpSplits: [40, 35, 25],
    tpTargets: buildDefaultTpTargets([40, 35, 25], true),
    streakRules: { ...DEFAULT_STREAK_RULES },
    compoundingEnabled: true,
    antiMartingaleEnabled: false,
    circuitBreakerEnabled: true,
    capitalAllocation: {
      coreSwingPct: 40,
      intradayScalpPct: 40,
      emergencyReservePct: 20,
    },
  },
};

export function createCustomMoneyPlan(overrides?: Partial<MoneyManagementPlan>): MoneyManagementPlan {
  const id = overrides?.id ?? `plan-custom-${Date.now().toString(36)}`;
  const targets =
    overrides?.tpTargets && overrides.tpTargets.length > 0
      ? autoBalanceTpTargets(overrides.tpTargets)
      : buildDefaultTpTargets([40, 35, 25], true);

  const s1 = targets[0]?.closePct ?? 100;
  const s2 = targets[1]?.closePct ?? 0;
  const s3 = Math.max(0, 100 - s1 - s2);

  return {
    ...MONEY_MANAGEMENT_PLANS.PLAN_E,
    ...(overrides ?? {}),
    id,
    isCustom: true,
    code: overrides?.code ?? 'Custom',
    name: overrides?.name ?? 'My Automated Risk Plan',
    subtitle:
      overrides?.subtitle ??
      'User-defined automated multi-TP profit banking & dynamic stop-loss progression.',
    badge: overrides?.badge ?? 'USER PLAN',
    tpTargets: targets,
    tpSplits: [s1, s2, s3],
    autoBreakevenOnTp1: targets[0]?.slAction !== 'KEEP_CURRENT_SL',
    streakRules: {
      ...DEFAULT_STREAK_RULES,
      ...(overrides?.streakRules ?? {}),
    },
  };
}

/**
 * Computes effective risk % under the active Money Management Plan,
 * honoring custom Streak Automation Rules as well as legacy Plan D Anti-Martingale.
 */
export function computeEffectiveRiskPct(
  plan: MoneyManagementPlan,
  winStreak: number,
  lossStreak: number
): { effectiveRiskPct: number; note: string | null } {
  const sr = plan.streakRules;
  if (sr && (sr.reduceAfterLossesEnabled || sr.boostAfterWinsEnabled)) {
    const base = plan.riskPerTradePct;
    if (sr.reduceAfterLossesEnabled && lossStreak >= Math.max(1, sr.lossStreakTrigger)) {
      const cutFrac = Math.max(5, Math.min(90, sr.lossRiskCutPct)) / 100;
      const reduced = Math.max(0.1, Math.round(base * (1 - cutFrac) * 100) / 100);
      return {
        effectiveRiskPct: reduced,
        note: `Streak Guard: ${lossStreak} losses -> risk auto-cut by ${sr.lossRiskCutPct}% (${reduced}%)`,
      };
    }
    if (sr.boostAfterWinsEnabled && winStreak >= Math.max(1, sr.winStreakTrigger)) {
      const boostFrac = Math.max(5, Math.min(100, sr.winRiskBoostPct)) / 100;
      const boosted = Math.min(
        Math.max(base, sr.maxRiskCapPct),
        Math.round(base * (1 + boostFrac) * 100) / 100
      );
      return {
        effectiveRiskPct: boosted,
        note: `Win Streak Boost: ${winStreak} wins -> risk scaled to ${boosted}% (cap ${sr.maxRiskCapPct}%)`,
      };
    }
  }

  if (!plan.antiMartingaleEnabled) {
    return { effectiveRiskPct: plan.riskPerTradePct, note: null };
  }

  const base = plan.riskPerTradePct;
  const minRisk = plan.minRiskPct ?? 0.5;
  const maxRisk = plan.maxRiskPct ?? 2.0;

  if (lossStreak >= 2) {
    return {
      effectiveRiskPct: minRisk,
      note: `Tilt Shield Active (${lossStreak} consecutive losses -> risk reduced to ${minRisk}%)`,
    };
  }
  if (winStreak >= 3) {
    return {
      effectiveRiskPct: maxRisk,
      note: `Hot Streak Scaling (${winStreak} wins -> risk scaled to ${maxRisk}% cap)`,
    };
  }
  if (winStreak >= 2) {
    const stepped = Math.min(maxRisk, Math.round((base + 0.5) * 100) / 100);
    return {
      effectiveRiskPct: stepped,
      note: `Momentum Scaling (${winStreak} wins -> risk stepped up to ${stepped}%)`,
    };
  }

  return {
    effectiveRiskPct: base,
    note: `Base Streak Risk (${base}% — scales on 2+ wins, cuts on 2+ losses)`,
  };
}

/**
 * Converts a Money Management Plan into PaperPortfolioSettings overrides,
 * including 1–5 TP automation chains, fixed-$ vs compounding-% sizing, and daily profit auto-pause.
 */
export function applyMoneyPlanToSettings(
  current: PaperPortfolioSettings,
  plan: MoneyManagementPlan,
  winStreak = 0,
  lossStreak = 0
): PaperPortfolioSettings {
  const { effectiveRiskPct } = computeEffectiveRiskPct(plan, winStreak, lossStreak);
  const targets = getEffectivePlanTpTargets(plan);
  const s1 = targets[0]?.closePct ?? plan.tpSplits[0] ?? 40;
  const s2 = targets[1]?.closePct ?? plan.tpSplits[1] ?? 35;
  const s3 = Math.max(0, 100 - s1 - s2);

  return {
    ...current,
    sizingMode: plan.riskSizingMode === 'FIXED_USD' ? 'fixed_risk_usd' : 'risk_pct',
    fixedRiskUsd: plan.fixedRiskUsd ?? 100,
    riskPerTradePct: effectiveRiskPct,
    leverage: Math.min(current.leverage, plan.maxLeverageCap),
    marginMode: plan.preferredMarginMode,
    autoBreakevenOnTp1: targets[0]?.slAction !== 'KEEP_CURRENT_SL' && plan.autoBreakevenOnTp1,
    tpSplits: [s1, s2, s3],
    tpTargetsConfig: plan.isCustom || plan.tpTargets ? targets : undefined,
    maxConcurrentTrades: plan.maxConcurrentTrades,
    dailyLossLimitPct: plan.dailyLossLimitPct,
    overallDrawdownLimitPct: plan.overallDrawdownLimitPct,
    dailyProfitTargetPct: plan.dailyProfitTargetPct ?? 6.0,
    dailyProfitAutoPauseEnabled: Boolean(plan.dailyProfitAutoPauseEnabled),
    circuitBreakerEnabled: plan.circuitBreakerEnabled,
  };
}

/**
 * Evaluates Live Risk Health (Daily Drawdown, Overall Drawdown, Daily Profit Target Auto-Pause, Weekly Goal).
 */
export function evaluateDrawdownHealth(params: {
  trades: PaperTrade[];
  stats: PaperPortfolioStats;
  plan: MoneyManagementPlan;
  now?: number;
}): DrawdownHealth {
  const { trades, stats, plan, now = Date.now() } = params;
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const dayStartMs = dayStart.getTime();
  const weekStartMs = now - 7 * 24 * 3600_000;

  let dailyRealizedUsd = 0;
  let weeklyRealizedUsd = 0;

  for (const t of trades) {
    const ts = t.closedAt ?? t.filledAt ?? t.createdAt;
    if (ts >= dayStartMs) {
      dailyRealizedUsd += t.realizedPnlUsd;
    }
    if (ts >= weekStartMs) {
      weeklyRealizedUsd += t.realizedPnlUsd;
    }
  }

  const dailyPnlUsd = dailyRealizedUsd + stats.unrealizedPnlUsd;
  const startBal = Math.max(1, stats.startingBalance);
  const dailyDrawdownPct = dailyPnlUsd < 0 ? (Math.abs(dailyPnlUsd) / startBal) * 100 : 0;
  const dailyProfitPct = dailyPnlUsd > 0 ? (dailyPnlUsd / startBal) * 100 : 0;
  const dailyProfitTargetPct = plan.dailyProfitTargetPct ?? 6.0;
  const dailyProfitTargetReached =
    Boolean(plan.dailyProfitAutoPauseEnabled) && dailyProfitPct >= dailyProfitTargetPct;

  const peakEquity = Math.max(startBal, ...stats.equityCurve.map((p) => p.equity));
  const overallDrawdownPct =
    stats.equityUsd < peakEquity ? ((peakEquity - stats.equityUsd) / peakEquity) * 100 : 0;

  const weeklyPnlPct = ((weeklyRealizedUsd + stats.unrealizedPnlUsd) / startBal) * 100;
  const dailyUtilizationPct = Math.min(
    100,
    (dailyDrawdownPct / Math.max(0.1, plan.dailyLossLimitPct)) * 100
  );
  const overallUtilizationPct = Math.min(
    100,
    (overallDrawdownPct / Math.max(0.1, plan.overallDrawdownLimitPct)) * 100
  );
  const weeklyProgressPct = Math.max(
    0,
    Math.min(100, (weeklyPnlPct / Math.max(0.1, plan.weeklyProfitTargetPct)) * 100)
  );

  const { effectiveRiskPct, note } = computeEffectiveRiskPct(
    plan,
    stats.currentWinStreak,
    stats.currentLossStreak
  );

  return {
    dailyPnlUsd,
    dailyDrawdownPct,
    dailyLimitPct: plan.dailyLossLimitPct,
    dailyUtilizationPct,
    overallDrawdownPct,
    overallLimitPct: plan.overallDrawdownLimitPct,
    overallUtilizationPct,
    dailyProfitPct,
    dailyProfitTargetPct,
    dailyProfitTargetReached,
    weeklyPnlPct,
    weeklyTargetPct: plan.weeklyProfitTargetPct,
    weeklyProgressPct,
    effectiveRiskPct,
    antiMartingaleNote: note,
    dailyLimitBreached: dailyDrawdownPct >= plan.dailyLossLimitPct,
    overallLimitBreached: overallDrawdownPct >= plan.overallDrawdownLimitPct,
  };
}

export function calculateSmartPositionSizing(params: {
  accountEquityUsd: number;
  riskPct: number;
  fixedRiskUsd?: number;
  direction: TradeDirection;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  leverage: number;
  marginMode: MarginMode;
  marketMode: MarketMode;
  tpSplits?: [number, number, number];
}): PositionSizingCalculation {
  const {
    accountEquityUsd,
    riskPct,
    fixedRiskUsd,
    direction,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    leverage,
    marginMode,
    marketMode,
  } = params;

  const safeEquity = Math.max(100, accountEquityUsd);
  const dollarRiskUsd =
    fixedRiskUsd && fixedRiskUsd > 0
      ? Math.min(safeEquity * 0.5, fixedRiskUsd)
      : safeEquity * (Math.max(0.1, riskPct) / 100);
  const slDist = Math.abs(entryPrice - stopLoss);
  const slDistancePct = entryPrice > 0 ? (slDist / entryPrice) * 100 : 1;
  const safeSlFrac = Math.max(0.0005, slDistancePct / 100);

  const effLeverage = marketMode === 'spot' ? 1 : Math.max(1, Math.min(125, leverage));
  const rawNotionalUsd = dollarRiskUsd / safeSlFrac;
  const notionalUsd =
    marketMode === 'spot' ? Math.min(safeEquity, rawNotionalUsd) : rawNotionalUsd;
  const coinQty = entryPrice > 0 ? notionalUsd / entryPrice : 0;
  const requiredMarginUsd = notionalUsd / effLeverage;

  const crossExtraBufferUsd =
    marginMode === 'CROSS' ? Math.max(0, safeEquity - requiredMarginUsd) : 0;

  const { liqPrice, mmr } = calculateLiquidationPrice({
    direction,
    entryPrice,
    leverage: effLeverage,
    marginMode,
    notionalUsd,
    crossExtraBufferUsd,
    marketMode,
  });

  const maxSafeLeverage =
    marketMode === 'spot' ? 1 : calculateMaxSafeLeverage(slDistancePct, 1.75, mmr || 0.004);

  const liqDistancePct =
    liqPrice > 0 && entryPrice > 0
      ? (Math.abs(entryPrice - liqPrice) / entryPrice) * 100
      : 100;

  const safetyMultiple = slDistancePct > 0 ? liqDistancePct / slDistancePct : 10;

  const isLeverageSafe =
    marketMode === 'spot' ||
    effLeverage <= 1 ||
    ((direction === 'LONG' ? liqPrice < stopLoss : liqPrice > stopLoss) && safetyMultiple >= 1.15);

  const calcPnl = (target: number) =>
    direction === 'LONG'
      ? Math.max(0, (target - entryPrice) * coinQty)
      : Math.max(0, (entryPrice - target) * coinQty);

  return {
    dollarRiskUsd,
    notionalUsd,
    coinQty,
    requiredMarginUsd,
    maxSafeLeverage,
    estimatedLiqPrice: liqPrice,
    maintenanceMarginRate: mmr,
    slDistancePct,
    liqDistancePct,
    safetyMultiple,
    isLeverageSafe,
    tp1ProfitUsd: calcPnl(tp1),
    tp2ProfitUsd: calcPnl(tp2),
    tp3ProfitUsd: calcPnl(tp3),
  };
}

export function simulateCompoundingProjection(params: {
  startingCapitalUsd: number;
  winRatePct: number;
  avgRewardToRisk: number;
  riskPerTradePct: number;
  numTrades: number;
  compounding: boolean;
}): CompoundingSimulationResult {
  const {
    startingCapitalUsd,
    winRatePct,
    avgRewardToRisk,
    riskPerTradePct,
    numTrades,
    compounding,
  } = params;

  const p = Math.max(0.05, Math.min(0.95, winRatePct / 100));
  const q = 1 - p;
  const r = Math.max(0.2, avgRewardToRisk);
  const f = Math.max(0.001, Math.min(0.15, riskPerTradePct / 100));
  const n = Math.max(10, Math.min(200, Math.round(numTrades)));

  const expectancyPerTradeR = p * r - q;

  const expectedLogGrowth =
    p * Math.log(Math.max(0.05, 1 + f * r)) + q * Math.log(Math.max(0.05, 1 - f));
  const varianceR =
    p * Math.pow(r - expectancyPerTradeR, 2) + q * Math.pow(-1 - expectancyPerTradeR, 2);
  const stdDevPct = Math.sqrt(Math.max(0.0001, varianceR)) * f;

  const points: CompoundingPoint[] = [];
  for (let i = 0; i <= n; i++) {
    let expectedEquity: number;
    let conservativeEquity: number;
    let aggressiveEquity: number;

    if (compounding) {
      expectedEquity = startingCapitalUsd * Math.exp(expectedLogGrowth * i);
      const bandShift = 0.65 * stdDevPct * Math.sqrt(i);
      conservativeEquity = startingCapitalUsd * Math.exp(expectedLogGrowth * i - bandShift);
      aggressiveEquity = startingCapitalUsd * Math.exp(expectedLogGrowth * i + bandShift);
    } else {
      const unitRisk = startingCapitalUsd * f;
      expectedEquity = Math.max(0, startingCapitalUsd + i * unitRisk * expectancyPerTradeR);
      const bandUsd = 0.65 * stdDevPct * startingCapitalUsd * Math.sqrt(i);
      conservativeEquity = Math.max(0, expectedEquity - bandUsd);
      aggressiveEquity = Math.max(0, expectedEquity + bandUsd);
    }

    points.push({
      tradeIndex: i,
      expectedEquity,
      conservativeEquity,
      aggressiveEquity,
    });
  }

  const expectedMaxLosingStreak = Math.max(
    1,
    Math.ceil(Math.log(Math.max(2, n * p)) / Math.log(1 / Math.max(0.05, q)))
  );
  const estimatedMaxDrawdownPct = Math.min(
    99,
    (1 - Math.pow(1 - f, expectedMaxLosingStreak)) * 100
  );

  const unitsToRuin = Math.max(1, Math.round(0.5 / f));
  let riskOfRuinPct: number;
  if (expectancyPerTradeR <= 0) {
    riskOfRuinPct = 100;
  } else {
    const edgeRatio = Math.max(
      0.001,
      Math.min(0.999, (1 - expectancyPerTradeR / (r + 1)) / (1 + expectancyPerTradeR / (r + 1)))
    );
    riskOfRuinPct = Math.min(100, Math.pow(edgeRatio, unitsToRuin) * 100);
  }

  const last = points[points.length - 1];
  return {
    points,
    finalExpectedEquity: last.expectedEquity,
    finalConservativeEquity: last.conservativeEquity,
    finalAggressiveEquity: last.aggressiveEquity,
    expectedReturnPct:
      ((last.expectedEquity - startingCapitalUsd) / Math.max(1, startingCapitalUsd)) * 100,
    estimatedMaxDrawdownPct,
    expectedMaxLosingStreak,
    riskOfRuinPct,
    expectancyPerTradeR,
  };
}

export interface MinNotionalLegCheck {
  level: number;
  splitPct: number;
  legNotionalUsd: number;
  belowMinNotional: boolean;
}

export interface BinanceMinNotionalValidation {
  minNotionalUsd: number;
  recommendedSafeTotalUsd: number;
  totalNotionalUsd: number;
  primaryOrderValid: boolean;
  hasSubMinPartialTpLeg: boolean;
  legs: MinNotionalLegCheck[];
  warningMessage: string | null;
  blockingError: string | null;
}

/**
 * Validates primary order notional and every partial TP leg against Binance exchange
 * `MIN_NOTIONAL` filters ($5.00 USDT on USD-M Futures, $10.00 USDT on Binance Spot)
 * to protect $100 small-capital accounts from rejected partial TP orders.
 */
export function validateBinanceMinNotional(params: {
  marketMode: MarketMode;
  totalNotionalUsd: number;
  tpSplits?: number[];
}): BinanceMinNotionalValidation {
  const { marketMode, totalNotionalUsd, tpSplits = [40, 35, 25] } = params;
  const minNotionalUsd = marketMode === 'spot' ? 10 : 5;
  const activeSplits = tpSplits.filter((s) => Number.isFinite(s) && s > 0);
  const minSplitFrac =
    activeSplits.length > 0 ? Math.min(...activeSplits) / 100 : 1;
  const recommendedSafeTotalUsd = Math.ceil(minNotionalUsd / Math.max(0.05, minSplitFrac));

  const legs: MinNotionalLegCheck[] = activeSplits.map((splitPct, idx) => {
    const legNotionalUsd = totalNotionalUsd * (splitPct / 100);
    return {
      level: idx + 1,
      splitPct,
      legNotionalUsd,
      belowMinNotional: legNotionalUsd + 1e-6 < minNotionalUsd,
    };
  });

  const primaryOrderValid = totalNotionalUsd + 1e-6 >= minNotionalUsd;
  const failingLegs = legs.filter((l) => l.belowMinNotional);
  const hasSubMinPartialTpLeg = primaryOrderValid && failingLegs.length > 0;

  let blockingError: string | null = null;
  let warningMessage: string | null = null;

  if (!primaryOrderValid) {
    blockingError = `Order notional ($${totalNotionalUsd.toFixed(
      2
    )} USDT) is below Binance ${marketMode === 'spot' ? 'Spot' : 'USD-M Futures'} MIN_NOTIONAL ($${minNotionalUsd.toFixed(
      2
    )} USDT). Increase order size to at least $${minNotionalUsd} USDT.`;
  } else if (hasSubMinPartialTpLeg) {
    const legDesc = failingLegs
      .map((l) => `TP${l.level} (${l.splitPct}% = $${l.legNotionalUsd.toFixed(2)})`)
      .join(', ');
    warningMessage = `Small-Account MIN_NOTIONAL Alert: ${legDesc} falls below Binance's $${minNotionalUsd} USDT leg minimum. Use a single Close-Position TP or raise total notional to ≥ $${recommendedSafeTotalUsd} USDT so partial TPs are never rejected.`;
  }

  return {
    minNotionalUsd,
    recommendedSafeTotalUsd,
    totalNotionalUsd,
    primaryOrderValid,
    hasSubMinPartialTpLeg,
    legs,
    warningMessage,
    blockingError,
  };
}
