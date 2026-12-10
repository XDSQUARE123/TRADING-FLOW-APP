import type {
  BinanceOrderType,
  FullTradeSignal,
  KlineInterval,
  MarginMode,
  MarketMode,
  MoneyPlanId,
  PaperPortfolioSettings,
  PaperPortfolioStats,
  PaperTrade,
  TradeStyle,
  TradeTriggerRuleCheck,
  TradeTriggerSnapshot,
} from './market';

export type StrategySchemaVersion = '1.0';

export type StrategyMetricId =
  | 'RSI_14'
  | 'STOCH_RSI_K'
  | 'STOCH_RSI_D'
  | 'EMA_9_VS_21_PCT'
  | 'EMA_21_VS_50_PCT'
  | 'EMA_50_VS_200_PCT'
  | 'PRICE_VS_VWAP_PCT'
  | 'MACD_HIST'
  | 'BB_BANDWIDTH_PCT'
  | 'BB_PERCENT_B'
  | 'VOLUME_SPIKE_RATIO'
  | 'CHANGE_1M_PCT'
  | 'CHANGE_24H_PCT'
  | 'BID_PRESSURE_PCT'
  | 'CVD_BUY_RATIO_PCT';

export type StrategyComparator = '>' | '>=' | '<' | '<=' | 'CROSSES_ABOVE' | 'CROSSES_BELOW';

export type StrategyLogicOperator = 'AND' | 'OR';

export interface StrategyCondition {
  id: string;
  metric: StrategyMetricId;
  comparator: StrategyComparator;
  value: number;
  enabled: boolean;
  candleOffset?: number;
}

export interface StrategyRuleGroup {
  logic: StrategyLogicOperator;
  conditions: StrategyCondition[];
}

export type StrategyUniverseMode = 'SINGLE_PAIR' | 'TOP_VOLUME' | 'WATCHLIST' | 'CUSTOM_LIST';

export type StrategyDirectionMode = 'LONG_ONLY' | 'SHORT_ONLY' | 'BOTH';

export interface StrategyExecutionParams {
  style: TradeStyle;
  orderType: Extract<BinanceOrderType, 'MARKET' | 'LIMIT' | 'POST_ONLY'>;
  entryPullbackPct: number;
  stopLossMode: 'FIXED_PCT' | 'ATR_MULT';
  stopLossValue: number;
  tp1RR: number;
  tp2RR: number;
  tp3RR: number;
  tpSplits: [number, number, number];
  autoBreakevenOnTp1: boolean;
  trailingStopCallbackPct: number;
}

export interface StrategyRiskParams {
  startingCapitalUsd: number;
  riskPerTradePct: number;
  leverage: number;
  marginMode: MarginMode;
  maxConcurrentTrades: number;
  cooldownSec: number;
  autoPaperTrade: boolean;
}

/**
 * Canonical StrategyConfig v1.0 Schema
 * Supports JSON import/export, D1 cloud backup, per-strategy Money Plan overrides,
 * and unlimited concurrent Strategy Arena execution.
 */
export interface StrategyConfig {
  schemaVersion: StrategySchemaVersion;
  id: string;
  name: string;
  description: string;
  author?: string;
  tags: string[];
  marketMode: MarketMode;
  universeMode: StrategyUniverseMode;
  symbols: string[];
  topVolumeLimit: number;
  timeframe: KlineInterval;
  htfTimeframe?: KlineInterval | null;
  directionMode: StrategyDirectionMode;
  longEntry: StrategyRuleGroup;
  shortEntry: StrategyRuleGroup;
  exitLong?: StrategyRuleGroup;
  exitShort?: StrategyRuleGroup;
  execution: StrategyExecutionParams;
  risk: StrategyRiskParams;
  /** Optional override Money Plan ID; null/undefined uses Global Active Money Plan */
  attachedMoneyPlanId?: MoneyPlanId | null;
  createdAt: number;
  updatedAt: number;
}

export type StrategyRunnerStatus = 'RUNNING' | 'PAUSED';

export interface StrategyLogEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'signal' | 'trade' | 'warn';
  message: string;
  triggerSnapshot?: TradeTriggerSnapshot;
}

export interface StrategyBacktestResult {
  symbol: string;
  timeframe: KlineInterval;
  candlesEvaluated: number;
  tradesCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  equityCurve: number[];
  completedAt: number;
}

export interface SymbolRuleEvalMatrix {
  symbol: string;
  timeframe: KlineInterval;
  candleCloseTimeMs: number | null;
  evaluatedAt: number;
  referencePrice: number;
  status:
    | 'TRIGGERED'
    | 'NO_MATCH'
    | 'WAITING_NEXT_CLOSE'
    | 'ALREADY_EVALUATED_BAR'
    | 'SKIPPED_WARMUP'
    | 'COOLDOWN';
  longLogic: StrategyLogicOperator;
  longMet: number;
  longTotal: number;
  longPassed: boolean;
  longRules: TradeTriggerRuleCheck[];
  shortLogic: StrategyLogicOperator;
  shortMet: number;
  shortTotal: number;
  shortPassed: boolean;
  shortRules: TradeTriggerRuleCheck[];
}

export interface StrategyWindowInstance {
  windowId: string;
  strategy: StrategyConfig;
  status: StrategyRunnerStatus;
  settings: PaperPortfolioSettings;
  trades: PaperTrade[];
  stats: PaperPortfolioStats;
  emittedSignals: FullTradeSignal[];
  equityHistory: number[];
  logs: StrategyLogEntry[];
  liveRuleMatrix?: Record<string, SymbolRuleEvalMatrix>;
  lastBacktest?: StrategyBacktestResult | null;
  backtestRunning?: boolean;
  scanCount: number;
  activatedAt: number | null;
  lastEvaluatedCandleCloseMap: Record<string, number>;
  lastEvaluatedAt: number | null;
  lastSignalAt: number | null;
  cooldownMap: Record<string, number>;
  error: string | null;
}

export interface StrategyValidationResult {
  valid: boolean;
  errors: string[];
  normalized?: StrategyConfig;
}
