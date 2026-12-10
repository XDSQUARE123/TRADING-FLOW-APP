import type { PaperTrade, TradeStyle } from '../types/market';

export type BrainDimension =
  | 'style'
  | 'regime'
  | 'btcAlignment'
  | 'sessionUtc'
  | 'symbol'
  | 'lossPattern';

export type BrainSessionUtc = 'ASIA' | 'LONDON' | 'NY_OVERLAP' | 'NY_LATE';
export type BrainRegimeBucket =
  | 'STRONG_TREND'
  | 'MODERATE_TREND'
  | 'RANGING_CHOP'
  | 'HIGH_VOLATILITY';
export type BrainBtcBucket = 'TAILWIND' | 'NEUTRAL' | 'HEADWIND';

export interface BrainFeatureBucket {
  key: string;
  dimension: BrainDimension;
  label: string;
  rawCount: number;
  wins: number;
  losses: number;
  decayedCount: number;
  decayedWins: number;
  decayedNetR: number;
  score: number; // 0..100 (50 = neutral)
  lastUpdatedAt: number;
}

export interface OnlineBrainState {
  version: number;
  decayFactor: number;
  totalTradesLearned: number;
  learnedTradeIds: string[];
  buckets: Record<string, BrainFeatureBucket>;
  updatedAt: number;
}

export interface TradeSetupContext {
  symbol: string;
  style?: TradeStyle | string | null;
  regime?: string | null;
  btcAlignment?: string | null;
  timestampMs?: number;
  lossPattern?: string | null;
}

export interface TradeEdgeScoreResult {
  confidenceScore: number; // 0..100
  sizeMultiplier: 0 | 0.5 | 1 | 1.25;
  reasons: string[];
  bucketBreakdown: Array<{
    dimension: BrainDimension;
    label: string;
    score: number;
    rawCount: number;
  }>;
}

export const BRAIN_DECAY_FACTOR = 0.96;
export const BRAIN_MIN_SAMPLES = 4;
const BRAIN_STORAGE_KEY = 'depthflow_online_brain_v1';

export function createInitialBrainState(): OnlineBrainState {
  return {
    version: 1,
    decayFactor: BRAIN_DECAY_FACTOR,
    totalTradesLearned: 0,
    learnedTradeIds: [],
    buckets: {},
    updatedAt: Date.now(),
  };
}

export function getUtcSessionBucket(timestampMs = Date.now()): BrainSessionUtc {
  const hour = new Date(timestampMs).getUTCHours();
  if (hour <= 7) return 'ASIA';
  if (hour <= 12) return 'LONDON';
  if (hour <= 16) return 'NY_OVERLAP';
  return 'NY_LATE';
}

export function normalizeRegimeBucket(rawRegime?: string | null): BrainRegimeBucket {
  const r = String(rawRegime || '').toUpperCase();
  if (r.includes('HIGH_VOL') || r.includes('VOLATIL')) return 'HIGH_VOLATILITY';
  if (r.includes('CHOP') || r.includes('RANG')) return 'RANGING_CHOP';
  if (r.includes('TRENDING_UP') || r.includes('TRENDING_DOWN') || r.includes('STRONG')) {
    return 'STRONG_TREND';
  }
  return 'MODERATE_TREND';
}

export function normalizeBtcBucket(rawBtc?: string | null): BrainBtcBucket {
  const b = String(rawBtc || '').toUpperCase();
  if (b.includes('TAILWIND') || b.includes('ALIGNED')) return 'TAILWIND';
  if (b.includes('HEADWIND') || b.includes('COUNTER')) return 'HEADWIND';
  return 'NEUTRAL';
}

function inferLossPatternBucket(trade: PaperTrade): string {
  const mfeR = trade.mfeR ?? 0;
  const maeR = trade.maeR ?? 0;
  if (trade.realizedPnlUsd < 0) {
    if (mfeR >= 0.6) return 'PROFIT_GIVEN_BACK';
    if (maeR >= 0.9 && (trade.exitReason || '').toUpperCase().includes('SL')) {
      return 'STOP_HUNT_OR_TIGHT_SL';
    }
    return 'ADVERSE_ENTRY';
  }
  return 'CLEAN_EXECUTION';
}

function computeBucketScore(bucket: BrainFeatureBucket): number {
  if (bucket.rawCount < BRAIN_MIN_SAMPLES || bucket.decayedCount <= 0) {
    return 50;
  }
  const winRate = bucket.decayedWins / bucket.decayedCount; // 0..1
  const avgR = bucket.decayedNetR / bucket.decayedCount; // typically -1.5..+2.5
  // Blend win rate (60% weight) + expectancy R (40% weight), centered at 50
  const wrComponent = (winRate - 0.5) * 70;
  const rComponent = Math.max(-1.5, Math.min(2.0, avgR)) * 18;
  const raw = 50 + wrComponent + rComponent;
  return Math.max(5, Math.min(95, Math.round(raw)));
}

function resolveContextKeys(context: TradeSetupContext): Array<{
  dimension: BrainDimension;
  key: string;
  label: string;
}> {
  const style = String(context.style || 'INTRADAY').toUpperCase();
  const regime = normalizeRegimeBucket(context.regime);
  const btc = normalizeBtcBucket(context.btcAlignment);
  const session = getUtcSessionBucket(context.timestampMs ?? Date.now());
  const sym = String(context.symbol || 'BTCUSDT').toUpperCase();
  const lossPat = String(context.lossPattern || 'CLEAN_EXECUTION').toUpperCase();

  return [
    { dimension: 'style', key: `style:${style}`, label: `Style ${style}` },
    { dimension: 'regime', key: `regime:${regime}`, label: `Regime ${regime}` },
    { dimension: 'btcAlignment', key: `btcAlignment:${btc}`, label: `BTC ${btc}` },
    { dimension: 'sessionUtc', key: `sessionUtc:${session}`, label: `Session ${session}` },
    { dimension: 'symbol', key: `symbol:${sym}`, label: `Coin ${sym}` },
    { dimension: 'lossPattern', key: `lossPattern:${lossPat}`, label: `Pattern ${lossPat}` },
  ];
}

const DIMENSION_WEIGHTS: Record<BrainDimension, number> = {
  style: 0.24,
  regime: 0.22,
  btcAlignment: 0.18,
  sessionUtc: 0.12,
  symbol: 0.16,
  lossPattern: 0.08,
};

export function scoreTradeSetup(
  context: TradeSetupContext,
  state: OnlineBrainState
): TradeEdgeScoreResult {
  const items = resolveContextKeys(context);
  let weightedSum = 0;
  let totalWeight = 0;

  const breakdown: TradeEdgeScoreResult['bucketBreakdown'] = [];

  for (const item of items) {
    const bucket = state.buckets[item.key];
    const score = bucket && bucket.rawCount >= BRAIN_MIN_SAMPLES ? bucket.score : 50;
    const rawCount = bucket?.rawCount ?? 0;
    const w = DIMENSION_WEIGHTS[item.dimension];
    weightedSum += score * w;
    totalWeight += w;
    breakdown.push({
      dimension: item.dimension,
      label: item.label,
      score,
      rawCount,
    });
  }

  const confidenceScore =
    totalWeight > 0 ? Math.max(0, Math.min(100, Math.round(weightedSum / totalWeight))) : 50;

  let sizeMultiplier: TradeEdgeScoreResult['sizeMultiplier'] = 1;
  if (confidenceScore >= 72) sizeMultiplier = 1.25;
  else if (confidenceScore >= 45) sizeMultiplier = 1;
  else if (confidenceScore >= 30) sizeMultiplier = 0.5;
  else sizeMultiplier = 0;

  const sortedReasons = [...breakdown]
    .filter((b) => b.rawCount >= BRAIN_MIN_SAMPLES)
    .sort((a, b) => Math.abs(b.score - 50) - Math.abs(a.score - 50))
    .slice(0, 3)
    .map((b) => `${b.label}: ${b.score}/100 (${b.rawCount}t)`);

  if (sortedReasons.length === 0) {
    sortedReasons.push(`Warming up (${state.totalTradesLearned} trades learned; min ${BRAIN_MIN_SAMPLES}/bucket)`);
  }

  return {
    confidenceScore,
    sizeMultiplier,
    reasons: sortedReasons,
    bucketBreakdown: breakdown,
  };
}

export function learnFromClosedTrade(
  trade: PaperTrade,
  state: OnlineBrainState,
  contextOverride?: Partial<TradeSetupContext>
): {
  nextState: OnlineBrainState;
  weightDeltas: Array<{ key: string; prevScore: number; nextScore: number }>;
} {
  if (state.learnedTradeIds.includes(trade.id)) {
    return { nextState: state, weightDeltas: [] };
  }

  const isWin = trade.realizedPnlUsd > 0;
  const riskBasis = Math.max(1, trade.initialRiskUsd || trade.marginUsd * 0.1 || 10);
  const netR = Math.max(-2.5, Math.min(5, trade.realizedPnlUsd / riskBasis));
  const now = trade.closedAt ?? Date.now();

  const ctx: TradeSetupContext = {
    symbol: trade.symbol,
    style: contextOverride?.style ?? trade.style,
    regime: contextOverride?.regime ?? 'MODERATE_TREND',
    btcAlignment: contextOverride?.btcAlignment ?? 'NEUTRAL',
    timestampMs: trade.filledAt ?? trade.createdAt ?? now,
    lossPattern: contextOverride?.lossPattern ?? inferLossPatternBucket(trade),
  };

  const keys = resolveContextKeys(ctx);
  const nextBuckets = { ...state.buckets };
  const weightDeltas: Array<{ key: string; prevScore: number; nextScore: number }> = [];

  for (const item of keys) {
    const prev = nextBuckets[item.key] ?? {
      key: item.key,
      dimension: item.dimension,
      label: item.label,
      rawCount: 0,
      wins: 0,
      losses: 0,
      decayedCount: 0,
      decayedWins: 0,
      decayedNetR: 0,
      score: 50,
      lastUpdatedAt: now,
    };

    const updated: BrainFeatureBucket = {
      ...prev,
      rawCount: prev.rawCount + 1,
      wins: prev.wins + (isWin ? 1 : 0),
      losses: prev.losses + (isWin ? 0 : 1),
      decayedCount: prev.decayedCount * state.decayFactor + 1,
      decayedWins: prev.decayedWins * state.decayFactor + (isWin ? 1 : 0),
      decayedNetR: prev.decayedNetR * state.decayFactor + netR,
      score: 50,
      lastUpdatedAt: now,
    };
    updated.score = computeBucketScore(updated);
    nextBuckets[item.key] = updated;
    weightDeltas.push({
      key: item.key,
      prevScore: prev.score,
      nextScore: updated.score,
    });
  }

  const nextState: OnlineBrainState = {
    ...state,
    totalTradesLearned: state.totalTradesLearned + 1,
    learnedTradeIds: [...state.learnedTradeIds, trade.id].slice(-500),
    buckets: nextBuckets,
    updatedAt: now,
  };

  return { nextState, weightDeltas };
}

export function summarizeBrainStrengths(state: OnlineBrainState): {
  strongest: BrainFeatureBucket[];
  weakest: BrainFeatureBucket[];
} {
  const mature = Object.values(state.buckets).filter((b) => b.rawCount >= BRAIN_MIN_SAMPLES);
  const strongest = [...mature].sort((a, b) => b.score - a.score).slice(0, 4);
  const weakest = [...mature].sort((a, b) => a.score - b.score).slice(0, 4);
  return { strongest, weakest };
}

export function loadLocalBrainState(): OnlineBrainState {
  try {
    const raw = localStorage.getItem(BRAIN_STORAGE_KEY);
    if (!raw) return createInitialBrainState();
    const parsed = JSON.parse(raw) as Partial<OnlineBrainState>;
    if (!parsed || typeof parsed !== 'object' || !parsed.buckets) {
      return createInitialBrainState();
    }
    return {
      version: parsed.version ?? 1,
      decayFactor: parsed.decayFactor ?? BRAIN_DECAY_FACTOR,
      totalTradesLearned: parsed.totalTradesLearned ?? 0,
      learnedTradeIds: Array.isArray(parsed.learnedTradeIds) ? parsed.learnedTradeIds : [],
      buckets: parsed.buckets,
      updatedAt: parsed.updatedAt ?? Date.now(),
    };
  } catch {
    return createInitialBrainState();
  }
}

export function saveLocalBrainState(state: OnlineBrainState): void {
  try {
    localStorage.setItem(BRAIN_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
}

export function resetLocalBrainState(): OnlineBrainState {
  const fresh = createInitialBrainState();
  saveLocalBrainState(fresh);
  return fresh;
}
