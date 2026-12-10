export type MarketMode = 'spot' | 'futures';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'fallback';

export type NavSection =
  | 'radar'
  | 'chart'
  | 'signals'
  | 'paper'
  | 'money'
  | 'arena'
  | 'news'
  | 'momentum'
  | 'whales'
  | 'imbalance'
  | 'watchlist'
  | 'filters';

export interface PricePoint {
  ts: number;
  price: number;
  quoteVolume: number;
}

export interface MarketPair {
  symbol: string;
  baseAsset: string;
  price: number;
  prevPrice: number;
  change24hPct: number;
  change1mPct: number;
  quoteVolume24h: number;
  volumeSurgeRatio: number;
  high24h: number;
  low24h: number;
  bestBid: number;
  bestBidQty: number;
  bestAsk: number;
  bestAskQty: number;
  bidPressurePct: number;
  trades24h: number;
  updatedAt: number;
}

export interface WhaleWall {
  id: string;
  side: 'bid' | 'ask';
  price: number;
  qty: number;
  notionalUsd: number;
  multipleOfAvg: number;
  firstSeenAt: number;
  ageSec: number;
}

export interface OrderBookLevel {
  price: number;
  qty: number;
  notionalUsd: number;
  cumulativeUsd: number;
  depthPct: number;
  isWhale: boolean;
  whaleMultiple: number;
  wallAgeSec: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  spreadUsd: number;
  spreadBps: number;
  totalBidUsd: number;
  totalAskUsd: number;
  bidPressurePct: number;
  askPressurePct: number;
  avgLevelUsd: number;
  whaleWalls: WhaleWall[];
  updatedAt: number;
}

export interface AggTradeItem {
  id: string;
  price: number;
  qty: number;
  notionalUsd: number;
  isBuy: boolean;
  timestamp: number;
}

export interface AggressorFlowState {
  symbol: string;
  trades: AggTradeItem[];
  buyVolumeUsd: number;
  sellVolumeUsd: number;
  cvdUsd: number;
  buyRatioPct: number;
  tradeCount: number;
  cvdSeries: number[];
}

export type SignalType =
  | 'PUMP_SPIKE'
  | 'DUMP_ALERT'
  | 'VOLUME_SURGE'
  | 'BULLISH_IMBALANCE'
  | 'BEARISH_IMBALANCE'
  | 'WHALE_BID_WALL'
  | 'WHALE_ASK_WALL';

export interface OpportunitySignal {
  id: string;
  symbol: string;
  baseAsset: string;
  type: SignalType;
  label: string;
  direction: 'bullish' | 'bearish' | 'neutral';
  price: number;
  change1mPct: number;
  change24hPct: number;
  quoteVolume24h: number;
  bidPressurePct: number;
  metricText: string;
  conviction: 'high' | 'medium';
  timestamp: number;
}

export interface ScannerFilters {
  minVolumeUsd: number;
  minSpikePct: number;
  imbalanceThresholdPct: number;
  whaleMultiplier: number;
  cooldownSec: number;
  signalFilter: 'all' | 'bullish' | 'bearish' | 'whales';
}

export interface MarketOverviewStats {
  activeSignalsCount: number;
  bullishSignalsCount: number;
  bearishSignalsCount: number;
  whaleAndImbalanceCount: number;
  pairsScannedCount: number;
  totalVolume24hUsd: number;
  topGainer: MarketPair | null;
  topSignal: OpportunitySignal | null;
}

export type KlineInterval = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export interface CandleBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Exact candle close epoch in milliseconds (e.g. Binance kline field [6]) */
  closeTimeMs?: number;
}

export interface IndicatorOverlayFlags {
  ema9: boolean;
  ema21: boolean;
  ema50: boolean;
  ema200: boolean;
  bb: boolean;
  vwap: boolean;
  volume: boolean;
  rsi: boolean;
  macd: boolean;
  levels: boolean;
}

export type TrendBias = 'bullish' | 'bearish' | 'neutral';

export type SignalVerdict = 'STRONG BUY' | 'BUY' | 'NEUTRAL' | 'SELL' | 'STRONG SELL';

export interface KeyLevelZone {
  type: 'support' | 'resistance' | 'whale_bid' | 'whale_ask';
  label: string;
  price: number;
  distancePct: number;
}

export interface TimeframeTrend {
  interval: '15m' | '1h' | '4h';
  bias: TrendBias;
  rsi: number;
  macdHist: number;
  emaAlignment: string;
}

export interface AnalyticalZones {
  bias: TrendBias;
  breakoutZoneLow: number;
  breakoutZoneHigh: number;
  invalidationPrice: number;
  target1Price: number;
  target2Price: number;
}

export interface IndicatorReading {
  id: string;
  name: string;
  valueText: string;
  detail: string;
  bias: TrendBias;
}

export interface TechnicalAnalysisNumericSummary {
  rsi14: number | null;
  atr14: number | null;
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  ema200: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  vwap: number | null;
}

export interface TechnicalAnalysisReport {
  symbol: string;
  price: number;
  verdict: SignalVerdict;
  confidencePct: number;
  compositeScore: number;
  timeframes: TimeframeTrend[];
  marketStructureSummary: string;
  keyLevels: KeyLevelZone[];
  zones: AnalyticalZones;
  indicators: IndicatorReading[];
  numericSummary?: TechnicalAnalysisNumericSummary;
  updatedAt: number;
  isFallbackData: boolean;
}

export type NewsSentiment = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export interface NewsArticle {
  id: string;
  title: string;
  body: string;
  url: string;
  source: string;
  publishedAt: number;
  categories: string[];
  tags: string[];
  sentiment: NewsSentiment;
}

export type TradeDirection = 'LONG' | 'SHORT';

export type TradeStyle = 'SCALP' | 'INTRADAY' | 'BREAKOUT' | 'SWING';

export type MarginMode = 'ISOLATED' | 'CROSS';

export type PositionMode = 'ONE_WAY' | 'HEDGE';

export type TimeInForce = 'GTC' | 'IOC' | 'FOK';

export type TriggerPriceSource = 'LAST' | 'MARK';

export type ScaledDistribution = 'FLAT' | 'ASCENDING' | 'DESCENDING';

export type BinanceOrderType =
  | 'MARKET'
  | 'LIMIT'
  | 'POST_ONLY'
  | 'CONDITIONAL_LIMIT'
  | 'CONDITIONAL_MARKET'
  | 'TRAILING_STOP'
  | 'SCALED';

export interface TrailingStopSuggestion {
  triggerAfter: 'TP1' | 'TP2';
  callbackRatePct: number;
  label: string;
}

export interface TradeTriggerRuleCheck {
  id: string;
  metric: string;
  actualDisplay: string;
  comparator: string;
  thresholdDisplay: string;
  passed: boolean;
  summary: string;
}

export type MarketRegimeType =
  | 'TRENDING_UP'
  | 'TRENDING_DOWN'
  | 'RANGING_CHOP'
  | 'VOLATILITY_SQUEEZE';

export interface MarketRegimeInfo {
  regime: MarketRegimeType;
  adx14: number;
  plusDi: number;
  minusDi: number;
  bbBandwidthPct: number;
  avgBandwidthPct: number;
  label: string;
  detail: string;
}

export interface BtcMacroBias {
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  price: number;
  ema50: number;
  vwap: number;
  momentum15mPct: number;
  isDumping: boolean;
  isPumping: boolean;
  label: string;
  detail: string;
  updatedAt: number;
}

export type BtcAlignmentStatus = 'TAILWIND' | 'HEADWIND' | 'NEUTRAL' | 'BTC_SELF';

export interface BtcAlignmentInfo {
  status: BtcAlignmentStatus;
  btcBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  badgeLabel: string;
  scoreDelta: number;
  blocked: boolean;
  detail: string;
}

export type DerivativesBiasType =
  | 'STRONG_TREND'
  | 'SHORT_SQUEEZE_WEAK'
  | 'CROWDED_LONGS'
  | 'CROWDED_SHORTS'
  | 'NEUTRAL';

export interface FuturesDerivativesSnapshot {
  symbol: string;
  markPrice: number;
  indexPrice: number;
  fundingRatePct: number;
  nextFundingTime: number;
  openInterestUsd: number;
  openInterestContracts: number;
  oiDelta15mPct: number;
  oiDelta1hPct: number;
  priceDelta1hPct: number;
  classification: DerivativesBiasType;
  label: string;
  detail: string;
  fetchedAt: number;
  isFallback: boolean;
}

export interface ConfluenceFactor {
  id: string;
  label: string;
  value: string;
  scoreDelta: number;
  status: 'PASS' | 'WARN' | 'BLOCK' | 'NEUTRAL';
  detail: string;
}

export interface StrategyBlueprint {
  styleName: string;
  timeframe: string;
  summary: string;
  rules: string[];
}

export interface TradeTriggerSnapshot {
  source: 'STRATEGY_ARENA' | 'SIGNALS_TA';
  strategyName?: string;
  timeframe: string;
  candleCloseTime: number;
  evaluatedAt: number;
  referencePrice: number;
  bestBid?: number;
  bestAsk?: number;
  indicators: {
    rsi14?: number | null;
    stochRsiK?: number | null;
    stochRsiD?: number | null;
    adx14?: number | null;
    atr14?: number | null;
    ema9?: number | null;
    ema21?: number | null;
    ema50?: number | null;
    ema200?: number | null;
    bbUpper?: number | null;
    bbMiddle?: number | null;
    bbLower?: number | null;
    vwap?: number | null;
    bidPressurePct?: number | null;
    cvdBuyRatioPct?: number | null;
  };
  rules: TradeTriggerRuleCheck[];
}

export interface FullTradeSignal {
  id: string;
  symbol: string;
  baseAsset: string;
  marketMode: MarketMode;
  direction: TradeDirection;
  style: TradeStyle;
  timeframeLabel: string;
  confidencePct: number;
  referencePrice: number;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  tp4?: number;
  tp5?: number;
  tpTargets?: ResolvedTradeTpStep[];
  riskPct: number;
  tp1Pct: number;
  tp2Pct: number;
  tp3Pct: number;
  riskRewardRatio: number;
  reasoning: [string, string];
  createdAt: number;
  expiresAt: number;
  recommendedLeverage: number;
  recommendedMarginMode: MarginMode;
  suggestedOrderType: BinanceOrderType;
  suggestedOrderLabel: string;
  trailingStopSuggestion: TrailingStopSuggestion;
  tp1RoePct: number;
  tp2RoePct: number;
  tp3RoePct: number;
  estimatedLiqPrice: number;
  isBearishWarning?: boolean;
  strategyId?: string;
  strategyName?: string;
  triggerSnapshot?: TradeTriggerSnapshot;
  /** Institutional A+ Accuracy Engine metadata */
  regime?: MarketRegimeInfo;
  btcAlignment?: BtcAlignmentInfo;
  derivatives?: FuturesDerivativesSnapshot | null;
  volumeRatio?: number;
  htfAligned?: boolean;
  aPlusStatus?: 'PASSED' | 'BLOCKED';
  aPlusBlockReasons?: string[];
  isWaitCard?: boolean;
  confluenceBreakdown?: ConfluenceFactor[];
  strategyBlueprint?: StrategyBlueprint;
}

export interface ScaledOrderRung {
  index: number;
  price: number;
  weightPct: number;
  notionalUsd: number;
  qty: number;
  filled: boolean;
  filledAt?: number;
}

export type PaperTradeStatus =
  | 'UNTRIGGERED'
  | 'PENDING_LIMIT'
  | 'ACTIVE'
  | 'TP1_HIT'
  | 'TP2_HIT'
  | 'TP3_HIT'
  | 'TP4_HIT'
  | 'CLOSED_WIN'
  | 'CLOSED_BE'
  | 'CLOSED_LOSS'
  | 'CLOSED_MANUAL'
  | 'LIQUIDATED'
  | 'EXPIRED'
  | 'CANCELED';

export type TpTriggerMode = 'RR_MULTIPLE' | 'FIXED_PCT';

export type TpStopLossAction =
  | 'KEEP_CURRENT_SL'
  | 'MOVE_TO_BREAKEVEN'
  | 'MOVE_TO_ENTRY_BUFFER'
  | 'MOVE_TO_PREV_TP'
  | 'ACTIVATE_TRAILING_STOP';

export interface MoneyPlanTpTarget {
  level: 1 | 2 | 3 | 4 | 5;
  triggerMode: TpTriggerMode;
  triggerValue: number;
  closePct: number;
  slAction: TpStopLossAction;
  slBufferPct?: number;
  trailingCallbackPct?: number;
}

export interface ResolvedTradeTpStep {
  level: 1 | 2 | 3 | 4 | 5;
  price: number;
  closePct: number;
  slAction: TpStopLossAction;
  slBufferPct?: number;
  trailingCallbackPct?: number;
  hit: boolean;
  hitAt?: number;
}

export type RiskSizingMode = 'COMPOUNDING_PCT' | 'FIXED_USD';

export interface StreakAutomationRules {
  reduceAfterLossesEnabled: boolean;
  lossStreakTrigger: number;
  lossRiskCutPct: number;
  boostAfterWinsEnabled: boolean;
  winStreakTrigger: number;
  winRiskBoostPct: number;
  maxRiskCapPct: number;
}

export interface PaperTrade {
  id: string;
  signalId: string;
  symbol: string;
  baseAsset: string;
  marketMode: MarketMode;
  direction: TradeDirection;
  style: TradeStyle;
  timeframeLabel: string;
  confidencePct: number;
  entryPrice: number;
  avgEntryPrice: number;
  initialStopLoss: number;
  currentStopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  tp4?: number;
  tp5?: number;
  tpTargets?: ResolvedTradeTpStep[];
  riskPct: number;
  riskRewardRatio: number;
  reasoning: [string, string];
  status: PaperTradeStatus;
  orderType: BinanceOrderType;
  marginMode: MarginMode;
  positionMode: PositionMode;
  timeInForce: TimeInForce;
  reduceOnly: boolean;
  isManual: boolean;
  liquidationPrice: number;
  maintenanceMarginRate: number;
  marginRatioPct: number;
  triggerPrice?: number;
  triggerSource?: TriggerPriceSource;
  triggerDirection?: 'ABOVE' | 'BELOW';
  triggeredAt?: number | null;
  callbackRatePct?: number;
  activationPrice?: number;
  trailingActivated?: boolean;
  trailingExtremePrice?: number;
  trailingStopTriggerPrice?: number;
  scaledRungs?: ScaledOrderRung[];
  scaledDistribution?: ScaledDistribution;
  tpSplits: [number, number, number];
  marginUsd: number;
  leverage: number;
  notionalUsd: number;
  initialQty: number;
  filledQty: number;
  remainingQty: number;
  remainingPct: number;
  initialRiskUsd: number;
  tp1Hit: boolean;
  tp2Hit: boolean;
  tp3Hit: boolean;
  tp4Hit?: boolean;
  tp5Hit?: boolean;
  autoBreakevenTriggered: boolean;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  feesPaidUsd: number;
  currentPrice: number;
  exitPrice: number | null;
  exitReason: string | null;
  createdAt: number;
  expiresAt: number;
  filledAt: number | null;
  closedAt: number | null;
  lastCheckedAt: number;
  triggerSnapshot?: TradeTriggerSnapshot;
  /** Self-Learning Paper Lab live excursion, context & lane metadata */
  lane?: 'normal' | 'inverse' | 'improved';
  linkedNormalTradeId?: string;
  mfePrice?: number;
  maePrice?: number;
  mfePct?: number;
  mfeR?: number;
  maePct?: number;
  maeR?: number;
  earlyBreakevenAtR?: number;
  earlyBreakevenTriggered?: boolean;
  entryContext?: import('./learningLab').TradeEntryContext;
  postMortem?: import('./learningLab').TradePostMortem;
  aiAutopsy?: {
    rootCauseTitle: string;
    plainExplanation: string;
    actionableLesson: string;
    category: string;
    confidence: number;
  };
}

export interface SpotHolding {
  symbol: string;
  baseAsset: string;
  qty: number;
  avgBuyPrice: number;
  currentPrice: number;
  costBasisUsd: number;
  marketValueUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  openLotCount: number;
}

export interface ManualOrderRequest {
  symbol: string;
  marketMode: MarketMode;
  direction: TradeDirection;
  style?: TradeStyle;
  orderType: BinanceOrderType;
  marginMode: MarginMode;
  leverage: number;
  marginUsd: number;
  limitPrice?: number;
  triggerPrice?: number;
  triggerSource?: TriggerPriceSource;
  callbackRatePct?: number;
  activationPrice?: number;
  scaledLowerPrice?: number;
  scaledUpperPrice?: number;
  scaledOrderCount?: number;
  scaledDistribution?: ScaledDistribution;
  reduceOnly: boolean;
  timeInForce: TimeInForce;
  stopLoss?: number;
  tp1?: number;
  tp2?: number;
  tp3?: number;
  signalId?: string;
}

export interface OrderExecutionFeedback {
  id: string;
  ok: boolean;
  kind: 'success' | 'rejected' | 'warning';
  title: string;
  message: string;
  timestamp: number;
  trade?: PaperTrade;
}

export interface PaperPortfolioSettings {
  startingBalance: number;
  sizingMode: 'risk_pct' | 'fixed_risk_usd' | 'fixed' | 'fixed_margin';
  fixedMarginUsd: number;
  fixedRiskUsd?: number;
  riskPerTradePct: number;
  leverage: number;
  marginMode: MarginMode;
  positionMode: PositionMode;
  feeRatePct: number;
  makerFeeRatePct: number;
  takerFeeRatePct: number;
  spotFeeRatePct: number;
  slippageRatePct?: number;
  autoBreakevenOnTp1: boolean;
  autoTradeEnabled: boolean;
  tpSplits: [number, number, number];
  tpTargetsConfig?: MoneyPlanTpTarget[];
  maxConcurrentTrades: number;
  dailyLossLimitPct: number;
  overallDrawdownLimitPct: number;
  dailyProfitTargetPct?: number;
  dailyProfitAutoPauseEnabled?: boolean;
  circuitBreakerEnabled: boolean;
  circuitBreakerTripped: boolean;
  circuitBreakerReason: string | null;
}

export interface EquityPoint {
  time: number;
  equity: number;
  label: string;
}

export interface StylePerformanceStat {
  style: TradeStyle;
  totalTrades: number;
  wins: number;
  breakevens: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  avgRR: number;
}

export interface PaperPortfolioStats {
  startingBalance: number;
  equityUsd: number;
  availableBalanceUsd: number;
  usedIsolatedMarginUsd: number;
  usedCrossMarginUsd: number;
  crossMaintenanceMarginUsd: number;
  crossMarginRatioPct: number;
  realizedPnlUsd: number;
  realizedPnlPct: number;
  unrealizedPnlUsd: number;
  totalFeesUsd: number;
  activeCount: number;
  pendingCount: number;
  untriggeredCount: number;
  closedCount: number;
  liquidatedCount: number;
  expiredCount: number;
  wins: number;
  breakevens: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  avgAchievedRR: number;
  currentWinStreak: number;
  currentLossStreak: number;
  equityCurve: EquityPoint[];
  byStyle: StylePerformanceStat[];
}

export type PresetMoneyPlanId = 'PLAN_A' | 'PLAN_B' | 'PLAN_C' | 'PLAN_D' | 'PLAN_E';
export type MoneyPlanId = PresetMoneyPlanId | (string & {});

export interface MoneyManagementPlan {
  id: MoneyPlanId;
  code: string;
  name: string;
  subtitle: string;
  badge: string;
  isCustom?: boolean;
  riskSizingMode?: RiskSizingMode;
  fixedRiskUsd?: number;
  riskPerTradePct: number;
  minRiskPct?: number;
  maxRiskPct?: number;
  maxLeverageCap: number;
  preferredMarginMode: MarginMode;
  maxConcurrentTrades: number;
  dailyLossLimitPct: number;
  overallDrawdownLimitPct: number;
  dailyProfitTargetPct?: number;
  dailyProfitAutoPauseEnabled?: boolean;
  weeklyProfitTargetPct: number;
  autoBreakevenOnTp1: boolean;
  tpSplits: [number, number, number];
  tpTargets?: MoneyPlanTpTarget[];
  streakRules?: StreakAutomationRules;
  compoundingEnabled: boolean;
  antiMartingaleEnabled: boolean;
  circuitBreakerEnabled: boolean;
  capitalAllocation: {
    coreSwingPct: number;
    intradayScalpPct: number;
    emergencyReservePct: number;
  };
}

export interface DrawdownHealth {
  dailyPnlUsd: number;
  dailyDrawdownPct: number;
  dailyLimitPct: number;
  dailyUtilizationPct: number;
  overallDrawdownPct: number;
  overallLimitPct: number;
  overallUtilizationPct: number;
  dailyProfitPct?: number;
  dailyProfitTargetPct?: number;
  dailyProfitTargetReached?: boolean;
  weeklyPnlPct: number;
  weeklyTargetPct: number;
  weeklyProgressPct: number;
  effectiveRiskPct: number;
  antiMartingaleNote: string | null;
  dailyLimitBreached: boolean;
  overallLimitBreached: boolean;
}

export interface PositionSizingCalculation {
  dollarRiskUsd: number;
  notionalUsd: number;
  coinQty: number;
  requiredMarginUsd: number;
  maxSafeLeverage: number;
  estimatedLiqPrice: number;
  maintenanceMarginRate: number;
  slDistancePct: number;
  liqDistancePct: number;
  safetyMultiple: number;
  isLeverageSafe: boolean;
  tp1ProfitUsd: number;
  tp2ProfitUsd: number;
  tp3ProfitUsd: number;
}

export interface CompoundingPoint {
  tradeIndex: number;
  expectedEquity: number;
  conservativeEquity: number;
  aggressiveEquity: number;
}

export interface CompoundingSimulationResult {
  points: CompoundingPoint[];
  finalExpectedEquity: number;
  finalConservativeEquity: number;
  finalAggressiveEquity: number;
  expectedReturnPct: number;
  estimatedMaxDrawdownPct: number;
  expectedMaxLosingStreak: number;
  riskOfRuinPct: number;
  expectancyPerTradeR: number;
}

/** Live Manual Binance Execution Types (Authenticated Vault & Signer) */
export type LiveBinanceOrderType = 'MARKET' | 'LIMIT' | 'POST_ONLY' | 'STOP_LIMIT';

export interface LiveExecutionPayload {
  marketMode: MarketMode;
  symbol: string;
  direction: TradeDirection;
  orderType: LiveBinanceOrderType;
  quantity?: number;
  quoteOrderUsd?: number;
  price?: number;
  stopPrice?: number;
  leverage?: number;
  marginMode?: MarginMode;
  reduceOnly?: boolean;
  attachTpSl?: boolean;
  stopLossPrice?: number;
  takeProfitPrice?: number;
}

export interface LiveExecutionLogEntry {
  id: string;
  orderId: string;
  symbol: string;
  marketMode: MarketMode;
  isTestnet: boolean;
  direction: TradeDirection;
  orderType: LiveBinanceOrderType;
  status: string;
  executedQty: number;
  price: number;
  notionalUsd: number;
  slOrderId?: string | null;
  tpOrderId?: string | null;
  timestamp: number;
  message: string;
}
