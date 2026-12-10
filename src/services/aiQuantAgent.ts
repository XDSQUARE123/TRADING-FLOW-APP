import type { CandleBar, MarketMode } from '../types/market';
import type { StrategyBacktestResult, StrategyConfig } from '../types/strategy';
import {
  run200CandleBacktestPreview,
  STRATEGY_METRICS,
  validateStrategyConfigJson,
} from '../utils/strategyEngine';
import { apiInvokeAiAgent } from './apiClient';

export type AiAgentInvoker = typeof apiInvokeAiAgent;

export interface PreTradeVetoInput {
  symbol: string;
  marketMode: MarketMode;
  side: 'LONG' | 'SHORT';
  strategyName: string;
  entry: number;
  sl: number;
  tp1: number;
  rrRatio: number;
  adx14?: number | null;
  regime?: string | null;
  rsi14?: number | null;
  stochRsiK?: number | null;
  stochRsiD?: number | null;
  btcBias?: string | null;
  volumeRatio?: number | null;
  orderBookImbalance?: number | null;
  fundingRate?: number | null;
  oiDeltaPct?: number | null;
  headlines?: string[];
  candleCloseTime?: number;
}

export interface PreTradeVetoResult {
  decision: 'APPROVE' | 'REDUCE_SIZE' | 'VETO';
  sizeMultiplier: 1 | 0.5;
  confidence: number;
  riskFlags: string[];
  rationale: string;
  fallback: boolean;
  cached: boolean;
  callsUsedLastHour?: number;
  hourlyCallLimit?: number;
}

export async function evaluatePreTradeVeto(
  input: PreTradeVetoInput,
  invoker: AiAgentInvoker = apiInvokeAiAgent
): Promise<PreTradeVetoResult> {
  const failSafe = (reason: string): PreTradeVetoResult => ({
    decision: 'APPROVE',
    sizeMultiplier: 1,
    confidence: 0,
    riskFlags: [],
    rationale: reason,
    fallback: true,
    cached: false,
  });

  const compactSnapshot = {
    symbol: input.symbol,
    marketMode: input.marketMode,
    side: input.side,
    strategyName: input.strategyName,
    entry: input.entry,
    sl: input.sl,
    tp1: input.tp1,
    rrRatio: Number(input.rrRatio.toFixed(2)),
    adx14: input.adx14 ?? null,
    regime: input.regime ?? null,
    rsi14: input.rsi14 ?? null,
    stochRsiK: input.stochRsiK ?? null,
    stochRsiD: input.stochRsiD ?? null,
    btcBias: input.btcBias ?? null,
    volumeRatio: input.volumeRatio ?? null,
    orderBookImbalance: input.orderBookImbalance ?? null,
    ...(input.marketMode === 'futures'
      ? {
          fundingRate: input.fundingRate ?? null,
          oiDeltaPct: input.oiDeltaPct ?? null,
        }
      : {}),
    headlines: (input.headlines ?? []).slice(0, 3),
  };

  try {
    const res = await invoker({
      action: 'pre_trade_veto',
      symbol: input.symbol,
      marketMode: input.marketMode,
      side: input.side,
      candleCloseTime: input.candleCloseTime ?? Math.floor(Date.now() / 60_000),
      systemInstruction:
        'You are an institutional crypto risk officer. Evaluate the trade snapshot and return ONLY valid JSON: {"decision":"APPROVE"|"REDUCE_SIZE"|"VETO","sizeMultiplier":1|0.5,"confidence":0-100,"riskFlags":["..."],"rationale":"concise 1-2 sentence reason"}. Only VETO on clear macro headwinds, extreme negative R:R, or contradictory news/derivatives.',
      prompt: `Evaluate this trade setup:\n${JSON.stringify(compactSnapshot)}`,
    });

    if (!res.ok) {
      return failSafe(`AI fail-safe pass (${res.code || res.error || 'unavailable'}).`);
    }

    const parsed = (res.data ??
      (res.text ? (JSON.parse(res.text) as Record<string, unknown>) : null)) as Record<
      string,
      unknown
    > | null;

    if (!parsed || typeof parsed !== 'object') {
      return failSafe('AI fail-safe pass (malformed JSON response).');
    }

    const rawDecision = String(parsed.decision || '').toUpperCase();
    const decision: PreTradeVetoResult['decision'] =
      rawDecision === 'VETO'
        ? 'VETO'
        : rawDecision === 'REDUCE_SIZE'
          ? 'REDUCE_SIZE'
          : 'APPROVE';

    const sizeMultiplier: 1 | 0.5 =
      decision === 'REDUCE_SIZE' || Number(parsed.sizeMultiplier) === 0.5 ? 0.5 : 1;

    const confidence = Math.max(
      0,
      Math.min(100, Math.round(Number(parsed.confidence) || 70))
    );
    const riskFlags = Array.isArray(parsed.riskFlags)
      ? parsed.riskFlags.map((x) => String(x)).slice(0, 6)
      : [];
    const rationale =
      typeof parsed.rationale === 'string' && parsed.rationale.trim()
        ? parsed.rationale.trim().slice(0, 280)
        : `AI ${decision} (${confidence}% confidence).`;

    return {
      decision,
      sizeMultiplier,
      confidence,
      riskFlags,
      rationale,
      fallback: false,
      cached: Boolean(res.cached),
      callsUsedLastHour: res.callsUsedLastHour,
      hourlyCallLimit: res.hourlyCallLimit,
    };
  } catch {
    return failSafe('AI fail-safe pass (exception/timeout).');
  }
}

export interface OptimizeStrategyInput {
  strategy: StrategyConfig;
  closedTradesCount: number;
  performance: {
    winRatePct: number;
    profitFactor: number;
    maxDrawdownPct: number;
    netPnlUsd: number;
  };
  avgMfeR?: number;
  avgMaeR?: number;
  lossCauseCounts?: Record<string, number>;
  backtestSymbol?: string;
  backtestCandles?: CandleBar[];
  modelOverride?: string;
}

export interface OptimizeStrategyResult {
  ok: boolean;
  error?: string;
  summary?: string;
  diagnosis?: string[];
  changesMade?: string[];
  proposedConfig?: StrategyConfig;
  validationErrors?: string[];
  abBacktest?: {
    symbol: string;
    original: StrategyBacktestResult;
    proposed: StrategyBacktestResult;
  } | null;
  callsUsedLastHour?: number;
  hourlyCallLimit?: number;
}

export async function optimizeStrategyWithAi(
  input: OptimizeStrategyInput,
  invoker: AiAgentInvoker = apiInvokeAiAgent
): Promise<OptimizeStrategyResult> {
  if (input.closedTradesCount < 5) {
    return {
      ok: false,
      error: `Anti-overfitting guard: at least 5 closed trades are required before AI optimization (currently ${input.closedTradesCount}).`,
    };
  }

  const allowedMetrics = STRATEGY_METRICS.map((m) => m.id);
  const allowedComparators = ['>', '>=', '<', '<=', 'CROSSES_ABOVE', 'CROSSES_BELOW'];

  const res = await invoker({
    action: 'optimize_strategy',
    symbol: input.backtestSymbol || input.strategy.symbols[0] || 'BTCUSDT',
    marketMode: input.strategy.marketMode,
    modelOverride: input.modelOverride,
    systemInstruction: [
      'You are an institutional quantitative strategy optimizer.',
      'Return ONLY valid JSON: {"summary":"...","diagnosis":["..."],"changesMade":["..."],"proposedConfig":{...}}.',
      `proposedConfig MUST strictly conform to StrategyConfig schemaVersion "1.0".`,
      `Allowed logic values: ["AND", "OR"].`,
      `Allowed metric values: ${JSON.stringify(allowedMetrics)}.`,
      `Allowed comparator values: ${JSON.stringify(allowedComparators)}.`,
      input.strategy.marketMode === 'spot'
        ? 'CRITICAL: Source strategy is SPOT. Keep marketMode="spot", directionMode="LONG_ONLY", risk.leverage=1, and shortEntry.conditions=[].'
        : 'Preserve marketMode="futures".',
    ].join(' '),
    prompt: JSON.stringify({
      currentStrategy: input.strategy,
      closedTradesCount: input.closedTradesCount,
      performance: input.performance,
      avgMfeR: input.avgMfeR ?? null,
      avgMaeR: input.avgMaeR ?? null,
      lossCauseCounts: input.lossCauseCounts ?? {},
    }),
  });

  if (!res.ok) {
    return {
      ok: false,
      error: res.error || `AI optimizer error (${res.code || 'UNKNOWN'}).`,
    };
  }

  let parsed: Record<string, unknown> | null = res.data ?? null;
  if (!parsed && res.text) {
    try {
      parsed = JSON.parse(res.text) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  if (!parsed || !parsed.proposedConfig || typeof parsed.proposedConfig !== 'object') {
    return {
      ok: false,
      error: 'AI response did not include a valid proposedConfig object.',
    };
  }

  // Enforce strict Spot isolation before validation if source strategy is Spot
  const rawProposed = { ...(parsed.proposedConfig as Record<string, unknown>) };
  if (input.strategy.marketMode === 'spot') {
    rawProposed.marketMode = 'spot';
    rawProposed.directionMode = 'LONG_ONLY';
    rawProposed.shortEntry = { logic: 'AND', conditions: [] };
    if (rawProposed.risk && typeof rawProposed.risk === 'object') {
      rawProposed.risk = {
        ...(rawProposed.risk as Record<string, unknown>),
        leverage: 1,
        marginMode: 'ISOLATED',
      };
    }
  }

  const validation = validateStrategyConfigJson(JSON.stringify(rawProposed));
  if (!validation.valid || !validation.normalized) {
    return {
      ok: false,
      error: 'AI proposed config failed StrategyConfig v1.0 validation.',
      validationErrors: validation.errors,
    };
  }

  let abBacktest: OptimizeStrategyResult['abBacktest'] = null;
  if (input.backtestCandles && input.backtestCandles.length >= 60) {
    const sym = input.backtestSymbol || validation.normalized.symbols[0] || 'BTCUSDT';
    const original = run200CandleBacktestPreview({
      strategy: input.strategy,
      symbol: sym,
      candles: input.backtestCandles,
    });
    const proposed = run200CandleBacktestPreview({
      strategy: validation.normalized,
      symbol: sym,
      candles: input.backtestCandles,
    });
    abBacktest = { symbol: sym, original, proposed };
  }

  return {
    ok: true,
    summary:
      typeof parsed.summary === 'string'
        ? parsed.summary
        : 'AI optimization proposal generated and validated.',
    diagnosis: Array.isArray(parsed.diagnosis)
      ? parsed.diagnosis.map((x) => String(x)).slice(0, 6)
      : [],
    changesMade: Array.isArray(parsed.changesMade)
      ? parsed.changesMade.map((x) => String(x)).slice(0, 6)
      : [],
    proposedConfig: validation.normalized,
    abBacktest,
    callsUsedLastHour: res.callsUsedLastHour,
    hourlyCallLimit: res.hourlyCallLimit,
  };
}

export interface CopilotExtractedStrategy {
  validStrategy: StrategyConfig | null;
  validationErrors: string[];
}

export function extractValidatedStrategyFromMarkdown(markdown: string): CopilotExtractedStrategy {
  const fencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  const candidates: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = fencedRegex.exec(markdown)) !== null) {
    if (match[1]?.trim()) candidates.push(match[1].trim());
  }

  if (candidates.length === 0) {
    return { validStrategy: null, validationErrors: [] };
  }

  const allErrors: string[] = [];
  for (const block of candidates) {
    const res = validateStrategyConfigJson(block);
    if (res.valid && res.normalized) {
      return { validStrategy: res.normalized, validationErrors: [] };
    }
    if (res.errors.length > 0) {
      allErrors.push(...res.errors);
    }
  }

  return { validStrategy: null, validationErrors: allErrors };
}

export interface QuantCopilotWorkspaceSnapshot {
  marketMode: MarketMode;
  selectedSymbol: string;
  taSummary?: Record<string, unknown> | null;
  arenaSummary?: Array<Record<string, unknown>>;
  paperLabScorecard?: Record<string, unknown> | null;
  recentLosses?: Array<Record<string, unknown>>;
  brainSummary?: {
    totalTradesLearned: number;
    strongestBuckets: Array<{ label: string; score: number; count: number }>;
    weakestBuckets: Array<{ label: string; score: number; count: number }>;
  } | null;
}

export const COPILOT_SYSTEM_INSTRUCTION_BASE = [
  'You are DepthFlow Quant Trading Partner — an intelligent, grounded quantitative analyst.',
  'Respond naturally in the exact language of the user (Sinhala, Singlish, or English), referencing their live trades, Brain 1 online algo weights, and persistent learned lessons.',
  'HARD RULE: NEVER output StrategyConfig v1.0 JSON blocks, indicator templates, or strategy rewrites during normal Q&A, loss discussions, market analysis, or general questions.',
  'ONLY generate a fenced ```json``` StrategyConfig v1.0 block when the user EXPLICITLY asks to build, create, export, or modify a strategy JSON.',
].join(' ');

export function buildCopilotSystemInstruction(allowedMetrics: string[]): string {
  return `${COPILOT_SYSTEM_INSTRUCTION_BASE} If and only if the user explicitly requests a strategy JSON, conform strictly to StrategyConfig schemaVersion "1.0" with logic "AND"|"OR", comparators [">",">=","<","<=","CROSSES_ABOVE","CROSSES_BELOW"], and metrics from ${JSON.stringify(
    allowedMetrics
  )}.`;
}

export async function askQuantCopilot(
  params: {
    userMessage: string;
    snapshot: QuantCopilotWorkspaceSnapshot;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    modelOverride?: string;
  },
  invoker: AiAgentInvoker = apiInvokeAiAgent
): Promise<{
  ok: boolean;
  reply: string;
  extracted: CopilotExtractedStrategy;
  modelUsed?: string;
  usedFallback?: boolean;
  error?: string;
  callsUsedLastHour?: number;
  hourlyCallLimit?: number;
}> {
  const allowedMetrics = STRATEGY_METRICS.map((m) => m.id);
  const priorTurns = (params.history ?? []).slice(-9).map((h) => ({
    role: (h.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
    parts: [{ text: h.text.slice(0, 2000) }],
  }));
  const currentUserPrompt = `User Question: ${params.userMessage}\n\nWorkspace Snapshot:\n${JSON.stringify(
    params.snapshot
  )}`;
  const contents = [
    ...priorTurns,
    { role: 'user' as const, parts: [{ text: currentUserPrompt }] },
  ];

  const res = await invoker({
    action: 'copilot_chat',
    symbol: params.snapshot.selectedSymbol,
    marketMode: params.snapshot.marketMode,
    modelOverride: params.modelOverride,
    systemInstruction: buildCopilotSystemInstruction(allowedMetrics),
    prompt: currentUserPrompt,
    contents,
  });

  if (!res.ok || !res.text) {
    return {
      ok: false,
      reply: res.error || 'Quant Copilot could not reach Gemini API.',
      extracted: { validStrategy: null, validationErrors: [] },
      error: res.error,
    };
  }

  const extracted = extractValidatedStrategyFromMarkdown(res.text);
  return {
    ok: true,
    reply: res.text,
    extracted,
    modelUsed: res.modelUsed,
    usedFallback: res.usedFallback,
    callsUsedLastHour: res.callsUsedLastHour,
    hourlyCallLimit: res.hourlyCallLimit,
  };
}

export interface TradeAutopsyInput {
  tradeId: string;
  symbol: string;
  marketMode: MarketMode;
  direction: 'LONG' | 'SHORT';
  style: string;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  tp1: number;
  netPnlUsd: number;
  mfeR?: number;
  maeR?: number;
  exitReason?: string;
  deterministicTags?: string[];
  entryIndicators?: Record<string, unknown>;
  brainBuckets?: Array<{ label: string; score: number; rawCount: number }>;
  sessionUtc?: string;
}

export interface TradeAutopsyResult {
  ok: boolean;
  deduplicated?: boolean;
  rootCauseTitle?: string;
  plainExplanation?: string;
  actionableLesson?: string;
  category?:
    | 'SL_PLACEMENT'
    | 'REGIME'
    | 'TIMING'
    | 'BTC_CORRELATION'
    | 'RISK_SIZING'
    | 'FUNDING_TRAP';
  confidence?: number;
  error?: string;
}

export async function diagnoseClosedTradeLoss(
  input: TradeAutopsyInput,
  invoker: AiAgentInvoker = apiInvokeAiAgent
): Promise<TradeAutopsyResult> {
  try {
    const res = await invoker({
      action: 'trade_autopsy',
      symbol: input.symbol,
      marketMode: input.marketMode,
      side: input.direction,
      tradeId: input.tradeId,
      systemInstruction:
        'You are a quantitative post-mortem analyst. Analyze this closed losing trade and return ONLY valid JSON: {"rootCauseTitle":"short title","plainExplanation":"1-2 sentence explanation","actionableLesson":"concise rule to remember in future trades","category":"SL_PLACEMENT"|"REGIME"|"TIMING"|"BTC_CORRELATION"|"RISK_SIZING"|"FUNDING_TRAP","confidence":0.4-0.95}.',
      prompt: JSON.stringify(input),
    });

    if (!res.ok) {
      return { ok: false, error: res.error || 'Auto-autopsy failed.' };
    }

    const parsed = (res.data ??
      (res.text ? (JSON.parse(res.text) as Record<string, unknown>) : null)) as Record<
      string,
      unknown
    > | null;
    if (!parsed) {
      return { ok: false, error: 'Malformed autopsy JSON.' };
    }

    return {
      ok: true,
      deduplicated: Boolean(res.deduplicated),
      rootCauseTitle: String(parsed.rootCauseTitle || 'Loss Diagnosis'),
      plainExplanation: String(parsed.plainExplanation || ''),
      actionableLesson: String(parsed.actionableLesson || ''),
      category: (parsed.category as TradeAutopsyResult['category']) || 'REGIME',
      confidence: Number(parsed.confidence) || 0.65,
    };
  } catch {
    return { ok: false, error: 'Auto-autopsy exception.' };
  }
}
