import type {
  AggressorFlowState,
  CandleBar,
  FullTradeSignal,
  MarketMode,
  MarketPair,
  MoneyManagementPlan,
  OrderBookSnapshot,
  PaperPortfolioSettings,
  PaperTrade,
  TradeDirection,
  TradeTriggerRuleCheck,
  TradeTriggerSnapshot,
} from '../types/market';
import type {
  StrategyBacktestResult,
  StrategyComparator,
  StrategyCondition,
  StrategyConfig,
  StrategyMetricId,
  StrategyRuleGroup,
  StrategyValidationResult,
} from '../types/strategy';
import {
  computeATRNullable,
  computeBollingerSeries,
  computeEMAValues,
  computeMACDSeries,
  computeRSISeries,
  computeVWAPSeries,
  computeVolumeSpikeRatioNullable,
} from './technicalIndicators';
import { getCandleCloseTimeMs, getClosedCandles } from '../services/binanceKlines';
import { computeATR, STYLE_EXPIRY_MS, validateTradeLevels } from './tradeSignalEngine';
import {
  applyMoneyPlanToSettings,
  calculateLiquidationPrice,
  calculateMaxSafeLeverage,
} from './moneyManagement';
import {
  computePortfolioStats,
  createPaperTradeFromSignal,
  DEFAULT_FUTURES_SETTINGS,
  DEFAULT_SPOT_SETTINGS,
  evaluatePaperTradeTick,
  isTerminalTradeStatus,
} from './paperTradingEngine';
import { formatPrice, stripUsdt } from './format';

export interface StrategyMetricMeta {
  id: StrategyMetricId;
  label: string;
  unit: string;
  defaultComparator: StrategyComparator;
  defaultValue: number;
  description: string;
}

export const STRATEGY_METRICS: StrategyMetricMeta[] = [
  {
    id: 'RSI_14',
    label: 'RSI (14)',
    unit: 'pts',
    defaultComparator: '<=',
    defaultValue: 35,
    description: 'Wilder 14-period Relative Strength Index (0–100)',
  },
  {
    id: 'EMA_9_VS_21_PCT',
    label: 'EMA 9 vs EMA 21 Spread',
    unit: '%',
    defaultComparator: '>',
    defaultValue: 0.05,
    description: 'Percentage spread ((EMA9 - EMA21) / EMA21) * 100',
  },
  {
    id: 'EMA_21_VS_50_PCT',
    label: 'EMA 21 vs EMA 50 Spread',
    unit: '%',
    defaultComparator: '>',
    defaultValue: 0.1,
    description: 'Percentage spread ((EMA21 - EMA50) / EMA50) * 100',
  },
  {
    id: 'EMA_50_VS_200_PCT',
    label: 'EMA 50 vs EMA 200 Macro',
    unit: '%',
    defaultComparator: '>',
    defaultValue: 0,
    description: 'Macro trend spread ((EMA50 - EMA200) / EMA200) * 100',
  },
  {
    id: 'PRICE_VS_VWAP_PCT',
    label: 'Price vs Session VWAP',
    unit: '%',
    defaultComparator: '>',
    defaultValue: 0,
    description: 'Distance of close price above/below VWAP in %',
  },
  {
    id: 'MACD_HIST',
    label: 'MACD Histogram (12,26,9)',
    unit: 'val',
    defaultComparator: '>',
    defaultValue: 0,
    description: 'MACD minus Signal line histogram momentum',
  },
  {
    id: 'BB_BANDWIDTH_PCT',
    label: 'Bollinger Bandwidth (20,2)',
    unit: '%',
    defaultComparator: '<=',
    defaultValue: 3.2,
    description: 'Band squeeze width ((Upper - Lower) / Middle) * 100',
  },
  {
    id: 'BB_PERCENT_B',
    label: 'Bollinger %B Position',
    unit: '%',
    defaultComparator: '>=',
    defaultValue: 80,
    description: '0% = Lower Band, 50% = Middle SMA20, 100% = Upper Band',
  },
  {
    id: 'VOLUME_SPIKE_RATIO',
    label: 'Volume vs 20-SMA Multiple',
    unit: 'x',
    defaultComparator: '>=',
    defaultValue: 1.5,
    description: 'Current bar volume divided by 20-bar average volume',
  },
  {
    id: 'CHANGE_1M_PCT',
    label: '1-Min Rolling Delta',
    unit: '%',
    defaultComparator: '>=',
    defaultValue: 0.4,
    description: 'Live 60-second price velocity % from scanner stream',
  },
  {
    id: 'CHANGE_24H_PCT',
    label: '24h Price Change',
    unit: '%',
    defaultComparator: '>=',
    defaultValue: 1.5,
    description: '24-hour rolling percentage change',
  },
  {
    id: 'BID_PRESSURE_PCT',
    label: 'Order Book Bid Pressure',
    unit: '%',
    defaultComparator: '>=',
    defaultValue: 58,
    description: 'Top-of-book / Top-20 bid depth share (0–100%)',
  },
  {
    id: 'CVD_BUY_RATIO_PCT',
    label: 'Aggressive Taker Buy Ratio',
    unit: '%',
    defaultComparator: '>=',
    defaultValue: 55,
    description: 'Live @aggTrade taker buy share (0–100%)',
  },
];

export type MetricSnapshotMap = Record<StrategyMetricId, number>;
export type NullableMetricSnapshotMap = Record<StrategyMetricId, number | null>;

const VALID_METRICS = new Set<StrategyMetricId>(STRATEGY_METRICS.map((m) => m.id));
const VALID_COMPARATORS = new Set<StrategyComparator>([
  '>',
  '>=',
  '<',
  '<=',
  'CROSSES_ABOVE',
  'CROSSES_BELOW',
]);

/**
 * Creates a clean user-owned blank template when opening the Strategy Builder modal.
 * Never auto-populates into the user's Strategy Library or Arena on startup.
 */
export function createBlankStrategyConfig(marketMode: MarketMode = 'futures'): StrategyConfig {
  const now = Date.now();
  const isSpot = marketMode === 'spot';
  return {
    schemaVersion: '1.0',
    id: `strat-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name: isSpot ? 'Custom Spot Strategy' : 'Custom Futures Strategy',
    description: isSpot
      ? 'Rule-based Spot 1x cash strategy with automated multi-TP profit banking.'
      : 'Rule-based USD-M Futures strategy with automated multi-TP & SL management.',
    author: 'Trader',
    tags: [isSpot ? 'SPOT' : 'FUTURES'],
    marketMode,
    universeMode: 'TOP_VOLUME',
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
    topVolumeLimit: 6,
    timeframe: '15m',
    directionMode: isSpot ? 'LONG_ONLY' : 'BOTH',
    longEntry: {
      logic: 'AND',
      conditions: [
        { id: 'c1', metric: 'EMA_9_VS_21_PCT', comparator: '>', value: 0.04, enabled: true },
        { id: 'c2', metric: 'RSI_14', comparator: '>=', value: 52, enabled: true },
      ],
    },
    shortEntry: isSpot
      ? { logic: 'AND', conditions: [] }
      : {
          logic: 'AND',
          conditions: [
            { id: 's1', metric: 'EMA_9_VS_21_PCT', comparator: '<', value: -0.04, enabled: true },
            { id: 's2', metric: 'RSI_14', comparator: '<=', value: 48, enabled: true },
          ],
        },
    execution: {
      style: 'INTRADAY',
      orderType: 'MARKET',
      entryPullbackPct: 0.08,
      stopLossMode: 'ATR_MULT',
      stopLossValue: 1.4,
      tp1RR: 1.5,
      tp2RR: 2.5,
      tp3RR: 4.0,
      tpSplits: [40, 35, 25],
      autoBreakevenOnTp1: true,
      trailingStopCallbackPct: 0.6,
    },
    risk: {
      startingCapitalUsd: 10_000,
      riskPerTradePct: 1.25,
      leverage: isSpot ? 1 : 10,
      marginMode: 'ISOLATED',
      maxConcurrentTrades: 4,
      cooldownSec: 60,
      autoPaperTrade: true,
    },
    attachedMoneyPlanId: null,
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeSplits(raw?: unknown): [number, number, number] {
  if (Array.isArray(raw) && raw.length === 3) {
    const a = Math.max(0, Number(raw[0]) || 0);
    const b = Math.max(0, Number(raw[1]) || 0);
    const c = Math.max(0, Number(raw[2]) || 0);
    const sum = a + b + c;
    if (sum > 0) {
      const s1 = Math.round((a / sum) * 100);
      const s2 = Math.round((b / sum) * 100);
      const s3 = Math.max(0, 100 - s1 - s2);
      return [s1, s2, s3];
    }
  }
  return [40, 35, 25];
}

function sanitizeRuleGroup(raw: unknown, fallback: StrategyRuleGroup): StrategyRuleGroup {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Partial<StrategyRuleGroup>;
  const logic = obj.logic === 'OR' ? 'OR' : 'AND';
  const rawConds = Array.isArray(obj.conditions) ? obj.conditions : fallback.conditions;
  const conditions: StrategyCondition[] = rawConds
    .filter((c): c is StrategyCondition => Boolean(c && typeof c === 'object'))
    .map((c, idx) => ({
      id: typeof c.id === 'string' && c.id.trim() ? c.id : `cond-${idx + 1}`,
      metric: VALID_METRICS.has(c.metric) ? c.metric : 'RSI_14',
      comparator: VALID_COMPARATORS.has(c.comparator) ? c.comparator : '>=',
      value: Number.isFinite(Number(c.value)) ? Number(c.value) : 50,
      enabled: c.enabled !== false,
    }));
  return { logic, conditions };
}

/**
 * Normalizes and enforces strict Spot vs. Futures invariants on any StrategyConfig v1.0 object.
 */
export function sanitizeStrategyConfig(raw: Partial<StrategyConfig>): StrategyConfig {
  const marketMode = raw.marketMode === 'spot' ? 'spot' : 'futures';
  const base = createBlankStrategyConfig(marketMode);
  const now = Date.now();
  const isSpot = marketMode === 'spot';

  const rawDir = raw.directionMode ?? (isSpot ? 'LONG_ONLY' : 'BOTH');
  // STRICT SPOT INVARIANT: Spot strategies can NEVER short
  const directionMode = isSpot ? 'LONG_ONLY' : rawDir;

  const symbols = Array.isArray(raw.symbols)
    ? raw.symbols
        .map((s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, ''))
        .filter((s) => s.endsWith('USDT'))
    : ['BTCUSDT'];

  const rawExec = raw.execution ?? base.execution;
  const tp1RR = Math.max(0.5, Math.min(10, Number(rawExec.tp1RR) || 1.3));
  const tp2RR = Math.max(tp1RR + 0.2, Math.min(15, Number(rawExec.tp2RR) || 2.2));
  const tp3RR = Math.max(tp2RR + 0.3, Math.min(25, Number(rawExec.tp3RR) || 3.4));

  const rawRisk = raw.risk ?? base.risk;

  return {
    schemaVersion: '1.0',
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `strat-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name:
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim().slice(0, 80)
        : base.name,
    description:
      typeof raw.description === 'string'
        ? raw.description.trim().slice(0, 320)
        : base.description,
    author: typeof raw.author === 'string' ? raw.author.trim().slice(0, 48) : 'Trader',
    tags: Array.isArray(raw.tags)
      ? raw.tags.map((t) => String(t).trim().toUpperCase()).filter(Boolean).slice(0, 6)
      : [marketMode.toUpperCase()],
    marketMode,
    universeMode:
      raw.universeMode === 'SINGLE_PAIR' ||
      raw.universeMode === 'TOP_VOLUME' ||
      raw.universeMode === 'WATCHLIST' ||
      raw.universeMode === 'CUSTOM_LIST'
        ? raw.universeMode
        : 'TOP_VOLUME',
    symbols: symbols.length > 0 ? symbols : ['BTCUSDT'],
    topVolumeLimit: Math.max(1, Math.min(25, Math.round(Number(raw.topVolumeLimit) || 6))),
    timeframe:
      raw.timeframe === '1m' ||
      raw.timeframe === '5m' ||
      raw.timeframe === '15m' ||
      raw.timeframe === '1h' ||
      raw.timeframe === '4h' ||
      raw.timeframe === '1d'
        ? raw.timeframe
        : '15m',
    directionMode,
    longEntry: sanitizeRuleGroup(raw.longEntry, base.longEntry),
    shortEntry: isSpot
      ? { logic: 'AND', conditions: [] }
      : sanitizeRuleGroup(raw.shortEntry, base.shortEntry),
    execution: {
      style:
        rawExec.style === 'SCALP' ||
        rawExec.style === 'INTRADAY' ||
        rawExec.style === 'BREAKOUT' ||
        rawExec.style === 'SWING'
          ? rawExec.style
          : 'INTRADAY',
      orderType:
        rawExec.orderType === 'MARKET' ||
        rawExec.orderType === 'LIMIT' ||
        rawExec.orderType === 'POST_ONLY'
          ? rawExec.orderType
          : 'LIMIT',
      entryPullbackPct: Math.max(0, Math.min(5, Number(rawExec.entryPullbackPct) || 0)),
      stopLossMode: rawExec.stopLossMode === 'FIXED_PCT' ? 'FIXED_PCT' : 'ATR_MULT',
      stopLossValue: Math.max(0.15, Math.min(20, Number(rawExec.stopLossValue) || 1.4)),
      tp1RR,
      tp2RR,
      tp3RR,
      tpSplits: normalizeSplits(rawExec.tpSplits),
      autoBreakevenOnTp1: rawExec.autoBreakevenOnTp1 !== false,
      trailingStopCallbackPct: Math.max(
        0,
        Math.min(8, Number(rawExec.trailingStopCallbackPct ?? 0.6))
      ),
    },
    risk: {
      startingCapitalUsd: Math.max(
        100,
        Math.min(10_000_000, Number(rawRisk.startingCapitalUsd) || 10_000)
      ),
      riskPerTradePct: Math.max(0.1, Math.min(10, Number(rawRisk.riskPerTradePct) || 1.25)),
      leverage: isSpot ? 1 : Math.max(1, Math.min(125, Math.round(Number(rawRisk.leverage) || 5))),
      marginMode: isSpot ? 'ISOLATED' : rawRisk.marginMode === 'CROSS' ? 'CROSS' : 'ISOLATED',
      maxConcurrentTrades: Math.max(
        1,
        Math.min(30, Math.round(Number(rawRisk.maxConcurrentTrades) || 4))
      ),
      cooldownSec: Math.max(10, Math.min(3600, Math.round(Number(rawRisk.cooldownSec) || 60))),
      autoPaperTrade: rawRisk.autoPaperTrade !== false,
    },
    attachedMoneyPlanId:
      typeof raw.attachedMoneyPlanId === 'string' && raw.attachedMoneyPlanId.trim()
        ? raw.attachedMoneyPlanId.trim()
        : null,
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
  };
}

/**
 * Validates raw imported JSON against the StrategyConfig v1.0 specification.
 * Supports single strategy objects, `{ strategy: { ... } }`, or multi-strategy arrays `[...]`.
 */
export function validateStrategyConfigJson(rawJson: string): StrategyValidationResult & {
  normalizedList?: StrategyConfig[];
} {
  const errors: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid JSON syntax: ${(err as Error).message}`],
    };
  }

  let candidates: unknown[] = [];
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return { valid: false, errors: ['Strategy array is empty.'] };
    }
    candidates = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    'strategy' in (parsed as Record<string, unknown>)
  ) {
    candidates = [(parsed as Record<string, unknown>).strategy];
  } else {
    candidates = [parsed];
  }

  const normalizedList: StrategyConfig[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const prefix = candidates.length > 1 ? `[Item #${i + 1}] ` : '';
    if (!candidate || typeof candidate !== 'object') {
      errors.push(`${prefix}Payload must be a StrategyConfig v1.0 object.`);
      continue;
    }

    const obj = candidate as Record<string, unknown>;
    if (obj.schemaVersion !== undefined && obj.schemaVersion !== '1.0') {
      errors.push(
        `${prefix}Unsupported schemaVersion "${String(obj.schemaVersion)}". Expected "1.0".`
      );
    }
    if (typeof obj.name !== 'string' || obj.name.trim().length < 2) {
      errors.push(`${prefix}Strategy "name" must be a non-empty string (at least 2 characters).`);
    }
    if (obj.marketMode !== undefined && obj.marketMode !== 'spot' && obj.marketMode !== 'futures') {
      errors.push(`${prefix}Field "marketMode" must be "spot" or "futures".`);
    }

    if (errors.length > 0) continue;

    const normalized = sanitizeStrategyConfig(obj as Partial<StrategyConfig>);
    const hasLong = normalized.longEntry.conditions.some((c) => c.enabled);
    const hasShort =
      normalized.marketMode === 'futures' &&
      normalized.shortEntry.conditions.some((c) => c.enabled);

    if (!hasLong && !hasShort) {
      errors.push(`${prefix}Strategy must contain at least one enabled entry condition.`);
      continue;
    }

    normalizedList.push(normalized);
  }

  if (errors.length > 0 || normalizedList.length === 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    normalized: normalizedList[0],
    normalizedList,
  };
}

export function exportStrategyToJson(strategy: StrategyConfig): string {
  return JSON.stringify(sanitizeStrategyConfig(strategy), null, 2);
}

/**
 * Dynamically computes the minimum number of CLOSED candles required to warm up
 * all enabled strategy indicators (e.g. EMA 200 requires >= 210 closed candles and fetches >= 260).
 */
export function computeMinRequiredCandles(strategy: StrategyConfig): number {
  const isSpot = strategy.marketMode === 'spot';
  const activeConds = [
    ...strategy.longEntry.conditions.filter((c) => c.enabled),
    ...(!isSpot ? strategy.shortEntry.conditions.filter((c) => c.enabled) : []),
  ];

  let minBars = strategy.execution.stopLossMode === 'ATR_MULT' ? 25 : 22;

  for (const cond of activeConds) {
    switch (cond.metric) {
      case 'EMA_50_VS_200_PCT':
        minBars = Math.max(minBars, 210);
        break;
      case 'EMA_21_VS_50_PCT':
        minBars = Math.max(minBars, 60);
        break;
      case 'MACD_HIST':
        minBars = Math.max(minBars, 45);
        break;
      case 'RSI_14':
      case 'BB_BANDWIDTH_PCT':
      case 'BB_PERCENT_B':
      case 'VOLUME_SPIKE_RATIO':
        minBars = Math.max(minBars, 28);
        break;
      case 'EMA_9_VS_21_PCT':
      case 'PRICE_VS_VWAP_PCT':
        minBars = Math.max(minBars, 25);
        break;
      default:
        minBars = Math.max(minBars, 22);
        break;
    }
  }

  return minBars;
}

export function computeRecommendedKlineFetchLimit(strategy: StrategyConfig): number {
  const minReq = computeMinRequiredCandles(strategy);
  return Math.max(260, minReq + 50);
}

/**
 * Computes current & previous bar StrategyMetricId snapshots from OHLCV candles + live order book/ticker.
 * STRICT WARM-UP & NaN GUARD: Never coerces missing or unwarmed indicators to `0` or fake defaults.
 */
export function computeStrategyMetricSnapshots(params: {
  candles: CandleBar[];
  symbol?: string;
  pair?: MarketPair;
  orderBook?: OrderBookSnapshot | null;
  aggressorFlow?: AggressorFlowState | null;
}): {
  current: NullableMetricSnapshotMap;
  previous: NullableMetricSnapshotMap;
  rawIndicators: TradeTriggerSnapshot['indicators'];
} | null {
  const { candles, symbol, pair, orderBook, aggressorFlow } = params;
  if (candles.length < 16) return null;

  const targetSym = symbol || pair?.symbol || orderBook?.symbol || '';

  const buildAt = (
    slice: CandleBar[]
  ): {
    metrics: NullableMetricSnapshotMap;
    rawIndicators: TradeTriggerSnapshot['indicators'];
  } => {
    const closes = slice.map((c) => c.close);
    const price = closes[closes.length - 1];
    const validPrice = Number.isFinite(price) && price > 0 ? price : null;

    const ema9 = computeEMAValues(closes, 9).at(-1) ?? null;
    const ema21 = computeEMAValues(closes, 21).at(-1) ?? null;
    const ema50 = computeEMAValues(closes, 50).at(-1) ?? null;
    const ema200 = computeEMAValues(closes, 200).at(-1) ?? null;
    const vwap = slice.length > 0 ? (computeVWAPSeries(slice).at(-1)?.value ?? null) : null;
    const rsi = computeRSISeries(slice, 14).at(-1)?.value ?? null;
    const atr14 = computeATRNullable(slice, 14);
    const macdHist = computeMACDSeries(slice, 12, 26, 9).at(-1)?.histogram ?? null;
    const bb = computeBollingerSeries(slice, 20, 2).at(-1) ?? null;
    const volRatio = computeVolumeSpikeRatioNullable(slice, 20);

    const bbSpan = bb ? bb.upper - bb.lower : 0;
    const percentB =
      bb && validPrice !== null && bbSpan > 0 ? ((validPrice - bb.lower) / bbSpan) * 100 : null;

    const bidPressure =
      orderBook && (!targetSym || orderBook.symbol === targetSym) && Number.isFinite(orderBook.bidPressurePct)
        ? orderBook.bidPressurePct
        : pair && Number.isFinite(pair.bidPressurePct)
          ? pair.bidPressurePct
          : null;

    const cvdBuyRatio =
      aggressorFlow &&
      (!targetSym || aggressorFlow.symbol === targetSym) &&
      aggressorFlow.tradeCount > 0 &&
      Number.isFinite(aggressorFlow.buyRatioPct)
        ? aggressorFlow.buyRatioPct
        : null;

    const metrics: NullableMetricSnapshotMap = {
      RSI_14: rsi !== null && Number.isFinite(rsi) ? rsi : null,
      EMA_9_VS_21_PCT:
        ema9 !== null && ema21 !== null && ema21 > 0 ? ((ema9 - ema21) / ema21) * 100 : null,
      EMA_21_VS_50_PCT:
        ema21 !== null && ema50 !== null && ema50 > 0 ? ((ema21 - ema50) / ema50) * 100 : null,
      EMA_50_VS_200_PCT:
        ema50 !== null && ema200 !== null && ema200 > 0 ? ((ema50 - ema200) / ema200) * 100 : null,
      PRICE_VS_VWAP_PCT:
        validPrice !== null && vwap !== null && vwap > 0 ? ((validPrice - vwap) / vwap) * 100 : null,
      MACD_HIST: macdHist !== null && Number.isFinite(macdHist) ? macdHist : null,
      BB_BANDWIDTH_PCT: bb && Number.isFinite(bb.bandwidthPct) ? bb.bandwidthPct : null,
      BB_PERCENT_B: percentB !== null && Number.isFinite(percentB) ? percentB : null,
      VOLUME_SPIKE_RATIO: volRatio !== null && Number.isFinite(volRatio) ? volRatio : null,
      CHANGE_1M_PCT: pair && Number.isFinite(pair.change1mPct) ? pair.change1mPct : null,
      CHANGE_24H_PCT: pair && Number.isFinite(pair.change24hPct) ? pair.change24hPct : null,
      BID_PRESSURE_PCT: bidPressure,
      CVD_BUY_RATIO_PCT: cvdBuyRatio,
    };

    return {
      metrics,
      rawIndicators: {
        rsi14: metrics.RSI_14,
        atr14,
        ema9,
        ema21,
        ema50,
        ema200,
        bbUpper: bb?.upper ?? null,
        bbMiddle: bb?.middle ?? null,
        bbLower: bb?.lower ?? null,
        vwap,
        bidPressurePct: bidPressure,
        cvdBuyRatioPct: cvdBuyRatio,
      },
    };
  };

  const curSnap = buildAt(candles);
  const prevSnap = buildAt(candles.slice(0, -1));

  return {
    current: curSnap.metrics,
    previous: prevSnap.metrics,
    rawIndicators: curSnap.rawIndicators,
  };
}

export function evaluateCondition(
  cond: StrategyCondition,
  current: NullableMetricSnapshotMap | MetricSnapshotMap,
  previous: NullableMetricSnapshotMap | MetricSnapshotMap
): { passed: boolean; missingData: boolean } {
  const curVal = current[cond.metric];
  const prevVal = previous[cond.metric];
  if (curVal === null || curVal === undefined || !Number.isFinite(curVal)) {
    return { passed: false, missingData: true };
  }

  switch (cond.comparator) {
    case '>':
      return { passed: curVal > cond.value, missingData: false };
    case '>=':
      return { passed: curVal >= cond.value, missingData: false };
    case '<':
      return { passed: curVal < cond.value, missingData: false };
    case '<=':
      return { passed: curVal <= cond.value, missingData: false };
    case 'CROSSES_ABOVE':
      if (prevVal === null || prevVal === undefined || !Number.isFinite(prevVal)) {
        return { passed: false, missingData: true };
      }
      return { passed: prevVal <= cond.value && curVal > cond.value, missingData: false };
    case 'CROSSES_BELOW':
      if (prevVal === null || prevVal === undefined || !Number.isFinite(prevVal)) {
        return { passed: false, missingData: true };
      }
      return { passed: prevVal >= cond.value && curVal < cond.value, missingData: false };
  }
}

export function evaluateRuleGroup(
  group: StrategyRuleGroup,
  current: NullableMetricSnapshotMap | MetricSnapshotMap,
  previous: NullableMetricSnapshotMap | MetricSnapshotMap
): {
  matched: boolean;
  matchedLabels: string[];
  ruleChecks: TradeTriggerRuleCheck[];
  skippedWarmup: boolean;
} {
  const active = group.conditions.filter((c) => c.enabled);
  if (active.length === 0) {
    return { matched: false, matchedLabels: [], ruleChecks: [], skippedWarmup: false };
  }

  let hasMissingOperand = false;
  const results = active.map((c) => {
    const evalRes = evaluateCondition(c, current, previous);
    if (evalRes.missingData) {
      hasMissingOperand = true;
    }
    const meta = STRATEGY_METRICS.find((m) => m.id === c.metric);
    const rawVal = current[c.metric];
    const unit = meta?.unit === '%' ? '%' : meta?.unit === 'x' ? 'x' : '';
    const curText =
      rawVal !== null && rawVal !== undefined && Number.isFinite(rawVal)
        ? `${rawVal.toFixed(2)}${unit}`
        : 'N/A (Warm-Up)';
    const threshText = `${c.value}${unit}`;
    const shortMetric = c.metric.toLowerCase();
    const statusTag = evalRes.missingData ? 'SKIPPED' : evalRes.passed ? 'PASS' : 'FAIL';

    const check: TradeTriggerRuleCheck = {
      id: c.id,
      metric: meta?.label ?? c.metric,
      actualDisplay: `${shortMetric}: ${curText}`,
      comparator: c.comparator,
      thresholdDisplay: `${c.comparator} ${threshText}`,
      passed: evalRes.passed,
      summary: `${shortMetric}: ${curText} ${c.comparator} ${threshText} [${statusTag}]`,
    };

    return {
      ok: evalRes.passed,
      missing: evalRes.missingData,
      label: `${meta?.label ?? c.metric} (${curText}) ${c.comparator} ${threshText}`,
      check,
    };
  });

  // Strict Warm-Up & NaN Invariant: If any operand is null/undefined/NaN, NEVER match or coerce to 0
  if (hasMissingOperand) {
    return {
      matched: false,
      matchedLabels: [],
      ruleChecks: results.map((r) => r.check),
      skippedWarmup: true,
    };
  }

  const matched =
    group.logic === 'AND' ? results.every((r) => r.ok) : results.some((r) => r.ok);

  return {
    matched,
    matchedLabels: results.filter((r) => r.ok).map((r) => r.label),
    ruleChecks: results.map((r) => r.check),
    skippedWarmup: false,
  };
}

export function resolveStrategyUniverse(
  strategy: StrategyConfig,
  pairs: MarketPair[],
  watchlist: string[],
  selectedSymbol: string
): string[] {
  switch (strategy.universeMode) {
    case 'SINGLE_PAIR':
      return [strategy.symbols[0] || selectedSymbol || 'BTCUSDT'];
    case 'WATCHLIST':
      return watchlist.length > 0 ? watchlist.slice(0, 15) : [selectedSymbol || 'BTCUSDT'];
    case 'CUSTOM_LIST':
      return strategy.symbols.length > 0 ? strategy.symbols.slice(0, 15) : ['BTCUSDT'];
    case 'TOP_VOLUME':
    default: {
      if (pairs.length === 0) return strategy.symbols.slice(0, 6);
      return [...pairs]
        .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h)
        .slice(0, Math.max(1, Math.min(15, strategy.topVolumeLimit)))
        .map((p) => p.symbol);
    }
  }
}

function roundPx(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return price;
  const decimals = price >= 1000 ? 2 : price >= 10 ? 3 : price >= 1 ? 4 : price >= 0.01 ? 5 : 6;
  const factor = Math.pow(10, decimals);
  return Math.round(price * factor) / factor;
}

export type StrategySymbolEvalStatus =
  | 'WAITING_NEXT_CLOSE'
  | 'ALREADY_EVALUATED_BAR'
  | 'SKIPPED_WARMUP'
  | 'COOLDOWN'
  | 'NO_MATCH'
  | 'TRIGGERED';

export interface StrategySymbolEvalDiagnostic {
  signal: FullTradeSignal | null;
  status: StrategySymbolEvalStatus;
  reason?: string;
  latestClosedCandleCloseMs: number | null;
}

/**
 * Evaluates a StrategyConfig v1.0 against a symbol's CLOSED klines + live market telemetry
 * with strict New-Candle-Only activation gating, dynamic indicator warm-up / NaN protection,
 * live Bid/Ask limit pricing, and structured Proof-of-Logic Trade Audit Snapshots.
 */
export function evaluateStrategyOnSymbolWithDiagnostics(params: {
  strategy: StrategyConfig;
  symbol: string;
  candles: CandleBar[];
  pair?: MarketPair;
  orderBook?: OrderBookSnapshot | null;
  aggressorFlow?: AggressorFlowState | null;
  liveQuote?: { price: number; bid: number; ask: number } | null;
  cooldownMap: Record<string, number>;
  now?: number;
  activatedAt?: number | null;
  lastEvaluatedCandleCloseMs?: number;
  enforceClosedCandleGate?: boolean;
}): StrategySymbolEvalDiagnostic {
  const {
    strategy,
    symbol,
    candles,
    pair,
    orderBook,
    aggressorFlow,
    liveQuote,
    cooldownMap,
    now = Date.now(),
    activatedAt = null,
    lastEvaluatedCandleCloseMs,
    enforceClosedCandleGate = false,
  } = params;

  const evaluableCandles = enforceClosedCandleGate
    ? getClosedCandles(candles, strategy.timeframe, now)
    : candles;

  const minRequired = computeMinRequiredCandles(strategy);
  const latestBar = evaluableCandles[evaluableCandles.length - 1];
  const latestCloseMs = latestBar ? getCandleCloseTimeMs(latestBar, strategy.timeframe) : null;

  if (evaluableCandles.length < minRequired || !latestBar || latestCloseMs === null) {
    return {
      signal: null,
      status: 'SKIPPED_WARMUP',
      reason: `SKIPPED (Insufficient warm-up data: ${evaluableCandles.length}/${minRequired} closed ${strategy.timeframe} candles)`,
      latestClosedCandleCloseMs: latestCloseMs,
    };
  }

  // NEW-CANDLE-ONLY GATE: Never fire on historical candles that closed BEFORE strategy activation
  if (enforceClosedCandleGate && activatedAt !== null && latestCloseMs < activatedAt) {
    return {
      signal: null,
      status: 'WAITING_NEXT_CLOSE',
      reason: `Waiting for next ${strategy.timeframe} candle close...`,
      latestClosedCandleCloseMs: latestCloseMs,
    };
  }

  // Evaluate each closed candle at most once per symbol
  if (
    enforceClosedCandleGate &&
    lastEvaluatedCandleCloseMs !== undefined &&
    latestCloseMs <= lastEvaluatedCandleCloseMs
  ) {
    return {
      signal: null,
      status: 'ALREADY_EVALUATED_BAR',
      reason: `Waiting for next ${strategy.timeframe} candle close...`,
      latestClosedCandleCloseMs: latestCloseMs,
    };
  }

  const snapshots = computeStrategyMetricSnapshots({
    candles: evaluableCandles,
    symbol,
    pair,
    orderBook,
    aggressorFlow,
  });
  if (!snapshots) {
    return {
      signal: null,
      status: 'SKIPPED_WARMUP',
      reason: 'SKIPPED (Insufficient warm-up data)',
      latestClosedCandleCloseMs: latestCloseMs,
    };
  }

  const isSpot = strategy.marketMode === 'spot';
  const bookMatches = Boolean(orderBook && orderBook.symbol === symbol && orderBook.midPrice > 0);
  const livePrice =
    (liveQuote && liveQuote.price > 0
      ? liveQuote.price
      : bookMatches
        ? orderBook!.midPrice
        : pair?.price) ?? latestBar.close ?? 0;

  if (!Number.isFinite(livePrice) || livePrice <= 0) {
    return {
      signal: null,
      status: 'SKIPPED_WARMUP',
      reason: 'SKIPPED (Insufficient warm-up data)',
      latestClosedCandleCloseMs: latestCloseMs,
    };
  }

  const bestBid =
    (bookMatches && orderBook!.bestBid > 0
      ? orderBook!.bestBid
      : liveQuote && liveQuote.bid > 0
        ? liveQuote.bid
        : pair && pair.bestBid > 0
          ? pair.bestBid
          : livePrice * 0.9998);
  const bestAsk =
    (bookMatches && orderBook!.bestAsk > 0
      ? orderBook!.bestAsk
      : liveQuote && liveQuote.ask > 0
        ? liveQuote.ask
        : pair && pair.bestAsk > 0
          ? pair.bestAsk
          : livePrice * 1.0002);

  let triggeredDirection: TradeDirection | null = null;
  let matchedSummary: string[] = [];
  let matchedRuleChecks: TradeTriggerRuleCheck[] = [];
  let sawWarmupSkip = false;

  if (strategy.directionMode === 'LONG_ONLY' || strategy.directionMode === 'BOTH') {
    const longRes = evaluateRuleGroup(strategy.longEntry, snapshots.current, snapshots.previous);
    if (longRes.skippedWarmup) {
      sawWarmupSkip = true;
    } else if (longRes.matched) {
      triggeredDirection = 'LONG';
      matchedSummary = longRes.matchedLabels;
      matchedRuleChecks = longRes.ruleChecks;
    }
  }

  // STRICT SPOT INVARIANT: Never evaluate or emit SHORT entries in Spot mode
  if (
    !triggeredDirection &&
    !isSpot &&
    (strategy.directionMode === 'SHORT_ONLY' || strategy.directionMode === 'BOTH')
  ) {
    const shortRes = evaluateRuleGroup(strategy.shortEntry, snapshots.current, snapshots.previous);
    if (shortRes.skippedWarmup) {
      sawWarmupSkip = true;
    } else if (shortRes.matched) {
      triggeredDirection = 'SHORT';
      matchedSummary = shortRes.matchedLabels;
      matchedRuleChecks = shortRes.ruleChecks;
    }
  }

  if (!triggeredDirection) {
    if (sawWarmupSkip) {
      return {
        signal: null,
        status: 'SKIPPED_WARMUP',
        reason: 'SKIPPED (Insufficient warm-up data)',
        latestClosedCandleCloseMs: latestCloseMs,
      };
    }
    return {
      signal: null,
      status: 'NO_MATCH',
      latestClosedCandleCloseMs: latestCloseMs,
    };
  }

  const cdKey = `${symbol}:${triggeredDirection}`;
  const lastAt = cooldownMap[cdKey] ?? 0;
  if (now - lastAt < strategy.risk.cooldownSec * 1000) {
    return {
      signal: null,
      status: 'COOLDOWN',
      latestClosedCandleCloseMs: latestCloseMs,
    };
  }

  // Strict ATR warm-up check when ATR_MULT stop-loss is configured
  const rawAtr = computeATRNullable(evaluableCandles, 14);
  if (strategy.execution.stopLossMode === 'ATR_MULT' && (rawAtr === null || !Number.isFinite(rawAtr))) {
    return {
      signal: null,
      status: 'SKIPPED_WARMUP',
      reason: 'SKIPPED (Insufficient warm-up data: ATR-14)',
      latestClosedCandleCloseMs: latestCloseMs,
    };
  }

  const dirSign = triggeredDirection === 'LONG' ? 1 : -1;

  // FRESH LIMIT ENTRY VALIDATION:
  // Anchor LIMIT / POST_ONLY relative to live Best Bid (LONG) / Best Ask (SHORT)
  // so resting limit orders always queue as PENDING_LIMIT instead of instant-filling on stale closes.
  let rawEntry: number;
  if (strategy.execution.orderType === 'MARKET') {
    const slip = 0.0002; // 0.02% realistic market slippage
    rawEntry = triggeredDirection === 'LONG' ? bestAsk * (1 + slip) : bestBid * (1 - slip);
  } else {
    const minMakerOffset = strategy.execution.orderType === 'POST_ONLY' ? 0.0005 : 0.0003;
    const pullbackFrac = Math.max(minMakerOffset, strategy.execution.entryPullbackPct / 100);
    if (triggeredDirection === 'LONG') {
      rawEntry = Math.min(bestBid * (1 - pullbackFrac), bestAsk * 0.9995);
    } else {
      rawEntry = Math.max(bestAsk * (1 + pullbackFrac), bestBid * 1.0005);
    }
  }

  const atr = Math.max(rawAtr ?? computeATR(evaluableCandles, 14), livePrice * 0.002);
  const rawStopDist =
    strategy.execution.stopLossMode === 'ATR_MULT'
      ? atr * strategy.execution.stopLossValue
      : rawEntry * (strategy.execution.stopLossValue / 100);
  const safeStopDist = Math.max(rawEntry * 0.0012, rawStopDist);

  const entryPrice = roundPx(rawEntry);
  const stopLoss = roundPx(rawEntry - dirSign * safeStopDist);
  const actualRiskDist = Math.max(entryPrice * 0.0008, Math.abs(entryPrice - stopLoss));

  const tp1 = roundPx(entryPrice + dirSign * actualRiskDist * strategy.execution.tp1RR);
  const tp2 = roundPx(entryPrice + dirSign * actualRiskDist * strategy.execution.tp2RR);
  const tp3 = roundPx(entryPrice + dirSign * actualRiskDist * strategy.execution.tp3RR);

  const validMetrics = validateTradeLevels(triggeredDirection, entryPrice, stopLoss, tp1, tp2, tp3);
  if (!validMetrics.valid) {
    return {
      signal: null,
      status: 'NO_MATCH',
      latestClosedCandleCloseMs: latestCloseMs,
    };
  }

  const safeMaxLev = isSpot ? 1 : calculateMaxSafeLeverage(validMetrics.riskPct, 1.65);
  const effectiveLeverage = isSpot ? 1 : Math.max(1, Math.min(strategy.risk.leverage, safeMaxLev));
  const marginMode = isSpot ? 'ISOLATED' : strategy.risk.marginMode;

  const { liqPrice } = isSpot
    ? { liqPrice: 0 }
    : calculateLiquidationPrice({
        direction: triggeredDirection,
        entryPrice,
        leverage: effectiveLeverage,
        marginMode,
        notionalUsd: strategy.risk.startingCapitalUsd,
        marketMode: 'futures',
      });

  cooldownMap[cdKey] = now;

  const confidencePct = Math.min(95, 68 + matchedSummary.length * 6);
  const triggerSnapshot: TradeTriggerSnapshot = {
    source: 'STRATEGY_ARENA',
    strategyName: strategy.name,
    timeframe: strategy.timeframe,
    candleCloseTime: latestCloseMs,
    evaluatedAt: now,
    referencePrice: livePrice,
    bestBid,
    bestAsk,
    indicators: snapshots.rawIndicators,
    rules: matchedRuleChecks,
  };

  const signal: FullTradeSignal = {
    id: `strat-${strategy.id}-${symbol}-${triggeredDirection}-${Math.floor(latestCloseMs / 1000)}`,
    symbol,
    baseAsset: stripUsdt(symbol),
    marketMode: strategy.marketMode,
    direction: triggeredDirection,
    style: strategy.execution.style,
    timeframeLabel: strategy.timeframe,
    confidencePct,
    referencePrice: livePrice,
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    riskPct: validMetrics.riskPct,
    tp1Pct: validMetrics.tp1Pct,
    tp2Pct: validMetrics.tp2Pct,
    tp3Pct: validMetrics.tp3Pct,
    riskRewardRatio: validMetrics.riskRewardRatio,
    reasoning: [
      `[${strategy.name}] ${matchedSummary.slice(0, 2).join(' · ')}`,
      `${isSpot ? 'Spot 1x' : `Futures ${effectiveLeverage}x ${marginMode}`} ${strategy.execution.orderType} @ $${formatPrice(entryPrice)} · R:R 1:${validMetrics.riskRewardRatio.toFixed(2)}`,
    ],
    createdAt: now,
    expiresAt: now + STYLE_EXPIRY_MS[strategy.execution.style],
    recommendedLeverage: effectiveLeverage,
    recommendedMarginMode: marginMode,
    suggestedOrderType: strategy.execution.orderType,
    suggestedOrderLabel: `${strategy.execution.orderType.replace('_', '-')} (${strategy.name})`,
    trailingStopSuggestion: {
      triggerAfter: 'TP1',
      callbackRatePct: strategy.execution.trailingStopCallbackPct,
      label:
        strategy.execution.trailingStopCallbackPct > 0
          ? `Trail ${strategy.execution.trailingStopCallbackPct.toFixed(2)}% after TP1`
          : 'Partial TP1/TP2/TP3 + Auto-BE',
    },
    tp1RoePct: validMetrics.tp1Pct * effectiveLeverage,
    tp2RoePct: validMetrics.tp2Pct * effectiveLeverage,
    tp3RoePct: validMetrics.tp3Pct * effectiveLeverage,
    estimatedLiqPrice: isSpot ? 0 : roundPx(liqPrice),
    isBearishWarning: false,
    strategyId: strategy.id,
    strategyName: strategy.name,
    triggerSnapshot,
  };

  return {
    signal,
    status: 'TRIGGERED',
    latestClosedCandleCloseMs: latestCloseMs,
  };
}

export function evaluateStrategyOnSymbol(params: {
  strategy: StrategyConfig;
  symbol: string;
  candles: CandleBar[];
  pair?: MarketPair;
  orderBook?: OrderBookSnapshot | null;
  aggressorFlow?: AggressorFlowState | null;
  liveQuote?: { price: number; bid: number; ask: number } | null;
  cooldownMap: Record<string, number>;
  now?: number;
  activatedAt?: number | null;
  lastEvaluatedCandleCloseMs?: number;
  enforceClosedCandleGate?: boolean;
}): FullTradeSignal | null {
  return evaluateStrategyOnSymbolWithDiagnostics(params).signal;
}

/**
 * Builds isolated sub-wallet PaperPortfolioSettings for a Strategy Window,
 * honoring either an attached MoneyManagementPlan override or the strategy's intrinsic parameters.
 */
export function buildStrategyPortfolioSettings(
  strategy: StrategyConfig,
  attachedPlan?: MoneyManagementPlan | null
): PaperPortfolioSettings {
  const isSpot = strategy.marketMode === 'spot';
  const base = isSpot ? DEFAULT_SPOT_SETTINGS : DEFAULT_FUTURES_SETTINGS;
  const strategySettings: PaperPortfolioSettings = {
    ...base,
    startingBalance: strategy.risk.startingCapitalUsd,
    sizingMode: 'risk_pct',
    riskPerTradePct: strategy.risk.riskPerTradePct,
    leverage: isSpot ? 1 : strategy.risk.leverage,
    marginMode: isSpot ? 'ISOLATED' : strategy.risk.marginMode,
    autoBreakevenOnTp1: strategy.execution.autoBreakevenOnTp1,
    autoTradeEnabled: strategy.risk.autoPaperTrade,
    tpSplits: [...strategy.execution.tpSplits] as [number, number, number],
    maxConcurrentTrades: strategy.risk.maxConcurrentTrades,
  };

  if (!attachedPlan) {
    return strategySettings;
  }

  const withPlan = applyMoneyPlanToSettings(strategySettings, attachedPlan, 0, 0);
  return {
    ...withPlan,
    startingBalance: strategy.risk.startingCapitalUsd,
    autoTradeEnabled: strategy.risk.autoPaperTrade,
    leverage: isSpot ? 1 : Math.min(strategy.risk.leverage, attachedPlan.maxLeverageCap),
    marginMode: isSpot ? 'ISOLATED' : attachedPlan.preferredMarginMode,
  };
}

/**
 * Runs a fast, deterministic 200-candle historical backtest preview for a strategy
 * using the exact multi-TP & automated Stop-Loss rules from its attached Money Plan.
 */
export function run200CandleBacktestPreview(params: {
  strategy: StrategyConfig;
  symbol: string;
  candles: CandleBar[];
  attachedPlan?: MoneyManagementPlan | null;
}): StrategyBacktestResult {
  const { strategy, symbol, candles, attachedPlan } = params;
  const settings = buildStrategyPortfolioSettings(strategy, attachedPlan);
  const cooldownMap: Record<string, number> = {};
  let trades: PaperTrade[] = [];
  const equityCurve: number[] = [settings.startingBalance];

  if (candles.length < 30) {
    return {
      symbol,
      timeframe: strategy.timeframe,
      candlesEvaluated: candles.length,
      tradesCount: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      netPnlUsd: 0,
      netReturnPct: 0,
      maxDrawdownPct: 0,
      profitFactor: 0,
      equityCurve,
      completedAt: Date.now(),
    };
  }

  for (let i = 26; i < candles.length; i++) {
    const bar = candles[i];
    const barTimeMs = bar.time * 1000;

    // 1. Step existing active/pending trades across bar OHLC path
    if (trades.some((t) => !isTerminalTradeStatus(t.status))) {
      const pathPrices =
        bar.close >= bar.open
          ? [bar.open, bar.low, bar.high, bar.close]
          : [bar.open, bar.high, bar.low, bar.close];

      for (const px of pathPrices) {
        trades = trades.map((t) =>
          isTerminalTradeStatus(t.status)
            ? t
            : evaluatePaperTradeTick(t, px, barTimeMs, settings)
        );
      }
    }

    // 2. Evaluate strategy entry rules on historical slice up to bar i
    const activeOpen = trades.filter((t) => !isTerminalTradeStatus(t.status));
    if (activeOpen.length < settings.maxConcurrentTrades) {
      const slice = candles.slice(Math.max(0, i - 205), i + 1);
      const sig = evaluateStrategyOnSymbol({
        strategy,
        symbol,
        candles: slice,
        cooldownMap,
        now: barTimeMs,
      });

      if (sig) {
        const curStats = computePortfolioStats(trades, settings, { [symbol]: bar.close });
        const created = createPaperTradeFromSignal(sig, settings, curStats.equityUsd);
        const opened: PaperTrade =
          strategy.execution.orderType === 'MARKET'
            ? {
                ...created,
                orderType: 'MARKET',
                status: 'ACTIVE',
                filledAt: barTimeMs,
                filledQty: created.initialQty,
                remainingQty: created.initialQty,
                remainingPct: 100,
              }
            : created;
        trades = [opened, ...trades];
      }
    }

    const stepStats = computePortfolioStats(trades, settings, { [symbol]: bar.close });
    equityCurve.push(Number(stepStats.equityUsd.toFixed(2)));
  }

  const lastClose = candles[candles.length - 1]?.close ?? 0;
  const finalStats = computePortfolioStats(
    trades,
    settings,
    lastClose > 0 ? { [symbol]: lastClose } : undefined
  );
  const netPnlUsd = finalStats.realizedPnlUsd + finalStats.unrealizedPnlUsd;

  let peakEq = settings.startingBalance;
  let maxDrawdownPct = 0;
  for (const eq of equityCurve) {
    if (eq > peakEq) peakEq = eq;
    if (peakEq > 0 && eq < peakEq) {
      const dd = ((peakEq - eq) / peakEq) * 100;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;
    }
  }

  return {
    symbol,
    timeframe: strategy.timeframe,
    candlesEvaluated: candles.length,
    tradesCount: finalStats.closedCount + finalStats.activeCount,
    wins: finalStats.wins,
    losses: finalStats.losses,
    winRatePct: finalStats.winRatePct,
    netPnlUsd,
    netReturnPct: (netPnlUsd / Math.max(1, settings.startingBalance)) * 100,
    maxDrawdownPct,
    profitFactor: finalStats.profitFactor,
    equityCurve,
    completedAt: Date.now(),
  };
}
