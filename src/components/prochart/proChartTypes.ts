import type { ProChartInterval } from '../../services/binanceKlines';
import type { MarketMode } from '../../types/market';

export type { ProChartInterval };

export type ProChartStyle = 'candles' | 'hollow' | 'heikin_ashi' | 'line' | 'area';

export type IndicatorCategory = 'overlay' | 'pane';

export type IndicatorKind =
  | 'EMA'
  | 'SMA'
  | 'BB'
  | 'VWAP'
  | 'SUPERTREND'
  | 'VPVR'
  | 'VOLUME'
  | 'RSI'
  | 'STOCH_RSI'
  | 'MACD'
  | 'ATR'
  | 'ADX';

export interface IndicatorInstance {
  id: string;
  kind: IndicatorKind;
  category: IndicatorCategory;
  visible: boolean;
  period: number;
  period2?: number;
  period3?: number;
  period4?: number;
  multiplier?: number;
  color: string;
  color2?: string;
  color3?: string;
}

export type DrawingToolId =
  | 'cursor'
  | 'trendline'
  | 'hline'
  | 'hray'
  | 'rect'
  | 'fib'
  | 'measure'
  | 'long_rr'
  | 'short_rr';

export interface DrawingAnchor {
  time: number; // Unix seconds
  price: number;
}

export interface BaseDrawing {
  id: string;
  color: string;
  createdAt: number;
  locked?: boolean;
}

export interface TrendlineDrawing extends BaseDrawing {
  type: 'trendline';
  p1: DrawingAnchor;
  p2: DrawingAnchor;
}

export interface HLineDrawing extends BaseDrawing {
  type: 'hline';
  price: number;
  label?: string;
}

export interface HRayDrawing extends BaseDrawing {
  type: 'hray';
  p1: DrawingAnchor;
}

export interface RectDrawing extends BaseDrawing {
  type: 'rect';
  p1: DrawingAnchor;
  p2: DrawingAnchor;
  label?: string;
}

export interface FibDrawing extends BaseDrawing {
  type: 'fib';
  p1: DrawingAnchor;
  p2: DrawingAnchor;
}

export interface MeasureDrawing extends BaseDrawing {
  type: 'measure';
  p1: DrawingAnchor;
  p2: DrawingAnchor;
}

export interface PositionRrDrawing extends BaseDrawing {
  type: 'position_rr';
  side: 'LONG' | 'SHORT';
  startTime: number;
  endTime: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
}

export type ChartDrawing =
  | TrendlineDrawing
  | HLineDrawing
  | HRayDrawing
  | RectDrawing
  | FibDrawing
  | MeasureDrawing
  | PositionRrDrawing;

export interface PriceAlertItem {
  id: string;
  symbol: string;
  marketMode: MarketMode;
  price: number;
  condition: 'CROSS_ABOVE' | 'CROSS_BELOW' | 'CROSS';
  triggered: boolean;
  triggeredAt?: number;
  createdAt: number;
}

export interface ChartContextMenuState {
  x: number;
  y: number;
  price: number;
  time: number;
}

export interface RrBoxMetrics {
  riskPct: number;
  rewardPct: number;
  rrRatio: number;
  dollarRiskUsd: number;
  positionNotionalUsd: number;
  marginUsd: number;
  coinQty: number;
  projectedProfitUsd: number;
  projectedLossUsd: number;
  leverage: number;
}

export interface MeasureMetrics {
  priceDelta: number;
  priceDeltaPct: number;
  barCount: number;
  elapsedSec: number;
  elapsedLabel: string;
}

/* ===========================
 * PHASE 2: VPVR TYPES
 * =========================== */
export type VpvrBinCount = 24 | 48 | 72;
export type VpvrPlacement = 'right' | 'left';

export interface VpvrConfig {
  enabled: boolean;
  bins: VpvrBinCount;
  valueAreaPct: number; // default 70
  placement: VpvrPlacement;
  showPocLine: boolean;
  showValueAreaLines: boolean;
  upDownSplit: boolean;
}

export interface VpvrBin {
  index: number;
  low: number;
  high: number;
  mid: number;
  upVolume: number;
  downVolume: number;
  totalVolume: number;
  inValueArea: boolean;
  isPoc: boolean;
}

export interface VpvrResult {
  bins: VpvrBin[];
  pocPrice: number;
  pocIndex: number;
  vahPrice: number;
  valPrice: number;
  maxBinVolume: number;
  totalVolume: number;
  minPrice: number;
  maxPrice: number;
}

/* ===========================
 * PHASE 2: BAR REPLAY TYPES
 * =========================== */
export type ReplayMode = 'idle' | 'selecting' | 'active';
export type ReplaySpeed = 0.5 | 1 | 2 | 5 | 10;

export interface ReplaySessionSummary {
  symbol: string;
  marketMode: MarketMode;
  interval: ProChartInterval;
  startingBalanceUsd: number;
  endingEquityUsd: number;
  netPnlUsd: number;
  netPnlPct: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalFeesUsd: number;
  totalTrades: number;
  closedTrades: number;
  activeTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRatePct: number;
  profitFactor: number;
  barsPlayed: number;
  startBarTime: number;
  endBarTime: number;
}

/* ===========================
 * PHASE 2: MULTI-CHART SPLIT TYPES
 * =========================== */
export type SplitLayoutMode = '1x1' | '2x1' | '1x2' | '2x2';

export interface SplitSyncConfig {
  syncCrosshair: boolean;
  syncSymbol: boolean;
  syncInterval: boolean;
}

export interface SplitPaneConfig {
  id: string;
  symbol: string;
  interval: ProChartInterval;
  chartStyle: ProChartStyle;
}

export interface CrosshairSyncPayload {
  sourcePaneId: string;
  time: number | null; // Unix seconds or null when pointer leaves
  price: number | null;
}
