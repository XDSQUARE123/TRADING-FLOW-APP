import type {
  MarketMode,
  MarketRegimeType,
  TradeDirection,
  TradeStyle,
} from './market';

export type PaperLabLane = 'normal' | 'inverse' | 'improved' | 'learning';

export type TradeLaneId = 'normal' | 'inverse' | 'improved';

export type InverseGeometryMode = 'symmetric_rr' | 'exact_swapped';

export type LossCauseTag =
  | 'STOP_HUNT_SL_TOO_TIGHT'
  | 'PREMATURE_REVERSAL'
  | 'CHOPPY_REGIME_FAKEOUT'
  | 'BTC_HEADWIND'
  | 'CROWDED_FUNDING_FLUSH'
  | 'LOW_VOLUME_TRAP'
  | 'DIRECTIONAL_INVERSION_ALPHA';

export interface TradeEntryContext {
  style: TradeStyle;
  side: TradeDirection;
  symbol: string;
  marketMode: MarketMode;
  adx: number | null;
  regime: MarketRegimeType | null;
  btcBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | null;
  btcAlignment: 'TAILWIND' | 'HEADWIND' | 'NEUTRAL' | 'BTC_SELF' | null;
  volumeRatio: number | null;
  fundingRatePct: number | null;
  confluenceScore: number | null;
  rsi14: number | null;
  atr14: number | null;
  capturedAt: number;
}

export interface TradePostMortem {
  tradeId: string;
  symbol: string;
  baseAsset: string;
  marketMode: MarketMode;
  lane: TradeLaneId;
  style: TradeStyle;
  side: TradeDirection;
  closedAt: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  netPnlUsd: number;
  mfePct: number;
  mfeR: number;
  maePct: number;
  maeR: number;
  primaryCause: LossCauseTag;
  causes: LossCauseTag[];
  explanation: string;
  postCloseCheckedPrice?: number;
  pairedInverseTradeId?: string;
  pairedInversePnlUsd?: number;
  pairedInverseOutcome?: 'WIN' | 'LOSS' | 'BE' | 'OPEN' | 'NONE';
}

export interface LossCauseSummaryItem {
  tag: LossCauseTag;
  label: string;
  shortLabel: string;
  description: string;
  count: number;
  pctOfLosses: number;
}

export type StyleAdaptationMode = 'NORMAL' | 'INVERT' | 'BLOCK';

export type ImprovedRuleLockKey =
  | 'style_SCALP'
  | 'style_INTRADAY'
  | 'style_BREAKOUT'
  | 'style_SWING'
  | 'slMultiplier'
  | 'earlyBreakeven'
  | 'minAdx'
  | 'minConfluenceScore'
  | 'requireBtcTailwind'
  | 'minVolumeRatio'
  | 'mutedSymbols';

export interface ImprovedStrategyProfile {
  version: number;
  updatedAt: number;
  styleModes: Record<TradeStyle, StyleAdaptationMode>;
  slMultiplier: number;
  earlyBreakevenEnabled: boolean;
  earlyBreakevenTriggerR: number;
  tp1Ratio: number;
  minAdx: number;
  minConfluenceScore: number;
  requireBtcTailwind: boolean;
  minVolumeRatio: number;
  mutedSymbols: string[];
  lockedRules: Partial<Record<ImprovedRuleLockKey, boolean>>;
}

export interface EvolutionEvidenceStats {
  normalClosedCount: number;
  inverseClosedCount: number;
  diagnosedLossCount: number;
  normalWinRatePct: number;
  inverseWinRatePct: number;
  topLossCause: LossCauseTag | null;
  topLossCausePct: number;
}

export interface EvolutionChangeEntry {
  id: string;
  fromVersion: number;
  toVersion: number;
  timestamp: number;
  trigger: 'AUTO' | 'MANUAL' | 'ROLLBACK' | 'RESET';
  sampleSize: number;
  summary: string;
  changes: string[];
  evidenceStats: EvolutionEvidenceStats;
  snapshot: ImprovedStrategyProfile;
}

export type ImprovedSignalAction = 'ACCEPTED' | 'INVERTED' | 'BLOCKED';

export interface ImprovedSignalDecision {
  id: string;
  timestamp: number;
  signalId: string;
  symbol: string;
  baseAsset: string;
  marketMode: MarketMode;
  style: TradeStyle;
  originalDirection: TradeDirection;
  finalDirection: TradeDirection | null;
  action: ImprovedSignalAction;
  reasons: string[];
  appliedAdjustments: string[];
  profileVersion: number;
}

export interface LaneComparisonMetrics {
  lane: TradeLaneId;
  label: string;
  subtitle: string;
  startingBalance: number;
  equityUsd: number;
  netPnlUsd: number;
  netPnlPct: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  closedTrades: number;
  activeTrades: number;
  pendingOrders: number;
  wins: number;
  losses: number;
  breakevens: number;
  isAvailableInCurrentMode: boolean;
}

export interface AdaptiveLabPersistedState {
  version: number;
  inverseEnabled: boolean;
  inverseGeometry: InverseGeometryMode;
  autoEvolveEnabled: boolean;
  evolveEveryNTrades: number;
  lastEvaluatedClosedCount: number;
  inverseFuturesTrades: import('./market').PaperTrade[];
  improvedSpotTrades: import('./market').PaperTrade[];
  improvedFuturesTrades: import('./market').PaperTrade[];
  profile: ImprovedStrategyProfile;
  evolutionHistory: EvolutionChangeEntry[];
  diagnoses: Record<string, TradePostMortem>;
  signalDecisions: ImprovedSignalDecision[];
}
