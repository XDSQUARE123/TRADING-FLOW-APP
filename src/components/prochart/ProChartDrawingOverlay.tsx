import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bell,
  Check,
  GripVertical,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  MarketMode,
  MoneyManagementPlan,
  PaperPortfolioSettings,
  PaperTrade,
} from '../../types/market';
import type { PaperTradeLevelPatch } from '../../utils/paperTradingEngine';
import { isActiveTradeStatus, isWaitingOrderStatus } from '../../utils/paperTradingEngine';
import { formatPrice, stripUsdt } from '../../utils/format';
import {
  computeLiveRMultiple,
  computeMeasureMetrics,
  computeProjectedPnlUsd,
  computeRrBoxMetrics,
  FIB_LEVELS,
} from './proChartMath';
import type {
  ChartContextMenuState,
  ChartDrawing,
  DrawingAnchor,
  DrawingToolId,
  PositionRrDrawing,
  PriceAlertItem,
} from './proChartTypes';

export interface ChartCoordBridge {
  priceToY: (price: number) => number | null;
  yToPrice: (y: number) => number | null;
  timeToX: (time: number) => number | null;
  xToTime: (x: number) => number | null;
  snapPrice: (x: number, rawPrice: number) => number;
}

interface ProChartDrawingOverlayProps {
  width: number;
  height: number;
  plotHeight: number;
  priceScaleWidth: number;
  isDark: boolean;
  symbol: string;
  marketMode: MarketMode;
  intervalSec: number;
  livePrice: number;
  hasSpotHolding: boolean;
  trades: PaperTrade[];
  drawings: ChartDrawing[];
  alerts: PriceAlertItem[];
  activeTool: DrawingToolId;
  selectedDrawingId: string | null;
  drawingsLocked: boolean;
  drawingsHidden: boolean;
  equityUsd: number;
  availableBalanceUsd: number;
  settings: PaperPortfolioSettings;
  activePlan: MoneyManagementPlan;
  coordBridge: ChartCoordBridge;
  renderTick: number;
  contextMenu: ChartContextMenuState | null;
  onCloseContextMenu: () => void;
  onOpenContextMenu: (menu: ChartContextMenuState) => void;
  onSelectDrawing: (id: string | null) => void;
  onAddDrawing: (drawing: ChartDrawing) => void;
  onUpdateDrawing: (id: string, updater: (prev: ChartDrawing) => ChartDrawing) => void;
  onDeleteDrawing: (id: string) => void;
  onFinishTool: () => void;
  onModifyTradeLevels: (tradeId: string, patch: PaperTradeLevelPatch) => void;
  onCloseTrade: (tradeId: string) => void;
  onReverseTrade: (tradeId: string) => void;
  onCancelOrder: (tradeId: string) => void;
  onExecuteRrSetup: (drawing: PositionRrDrawing) => void;
  onPlaceContextLimitOrder: (direction: 'LONG' | 'SHORT', price: number) => void;
  onAddPriceAlert: (price: number) => void;
  onUpdatePriceAlert: (id: string, price: number) => void;
  onDeletePriceAlert: (id: string) => void;
  onResetChartView: () => void;
}

type OrderDragState = {
  kind: 'order';
  tradeId: string;
  field: 'stopLoss' | 'tp1' | 'tp2' | 'tp3' | 'entryPrice';
  label: string;
  previewPrice: number;
  trade: PaperTrade;
};

type AlertDragState = {
  kind: 'alert';
  alertId: string;
  previewPrice: number;
};

type RrDragState = {
  kind: 'rr';
  drawingId: string;
  handle: 'entry' | 'tp' | 'sl' | 'width';
  startPrice: number;
  origEntry: number;
  origSl: number;
  origTp: number;
};

type DrawingDragState = {
  kind: 'drawing_anchor';
  drawingId: string;
  anchorKey: 'p1' | 'p2' | 'price';
};

type ActiveDrag = OrderDragState | AlertDragState | RrDragState | DrawingDragState | null;

const FIB_COLORS: Record<number, string> = {
  0: '#64748B',
  0.236: '#F43F5E',
  0.382: '#F59E0B',
  0.5: '#10B981',
  0.618: '#06B6D4',
  0.786: '#4B7BFF',
  1: '#8B5CF6',
};

export function ProChartDrawingOverlay({
  width,
  height,
  plotHeight,
  priceScaleWidth,
  isDark,
  symbol,
  marketMode,
  intervalSec,
  livePrice,
  hasSpotHolding,
  trades,
  drawings,
  alerts,
  activeTool,
  selectedDrawingId,
  drawingsLocked,
  drawingsHidden,
  equityUsd,
  availableBalanceUsd,
  settings,
  activePlan,
  coordBridge,
  renderTick,
  contextMenu,
  onCloseContextMenu,
  onOpenContextMenu,
  onSelectDrawing,
  onAddDrawing,
  onUpdateDrawing,
  onDeleteDrawing,
  onFinishTool,
  onModifyTradeLevels,
  onCloseTrade,
  onReverseTrade,
  onCancelOrder,
  onExecuteRrSetup,
  onPlaceContextLimitOrder,
  onAddPriceAlert,
  onUpdatePriceAlert,
  onDeletePriceAlert,
  onResetChartView,
}: ProChartDrawingOverlayProps) {
  // Keep reference to renderTick so TS knows it's used to trigger coordinate recalculation on pan/zoom
  void renderTick;
  void height;

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [draftAnchor, setDraftAnchor] = useState<DrawingAnchor | null>(null);
  const [hoverAnchor, setHoverAnchor] = useState<DrawingAnchor | null>(null);
  const [hoverScaleY, setHoverScaleY] = useState<number | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveDrag>(null);

  const plotWidth = Math.max(80, width - priceScaleWidth);
  const safePlotHeight = Math.max(120, plotHeight);

  // Clear draft when tool changes
  useEffect(() => {
    setDraftAnchor(null);
    setHoverAnchor(null);
  }, [activeTool, symbol, marketMode]);

  // Global drag listeners for smooth 60fps dragging of Order Lines, Alerts, R:R handles, and Drawing anchors
  useEffect(() => {
    if (!activeDrag) return;

    const handleMove = (e: PointerEvent) => {
      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect) return;
      const localX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
      const localY = Math.max(4, Math.min(safePlotHeight - 4, e.clientY - rect.top));
      const rawPrice = coordBridge.yToPrice(localY);
      if (rawPrice === null || !Number.isFinite(rawPrice) || rawPrice <= 0) return;

      if (activeDrag.kind === 'order') {
        setActiveDrag((prev) =>
          prev && prev.kind === 'order' ? { ...prev, previewPrice: rawPrice } : prev
        );
      } else if (activeDrag.kind === 'alert') {
        setActiveDrag((prev) =>
          prev && prev.kind === 'alert' ? { ...prev, previewPrice: rawPrice } : prev
        );
      } else if (activeDrag.kind === 'rr') {
        const snapped = coordBridge.snapPrice(localX, rawPrice);
        onUpdateDrawing(activeDrag.drawingId, (prev) => {
          if (prev.type !== 'position_rr') return prev;
          const isLong = prev.side === 'LONG';
          if (activeDrag.handle === 'tp') {
            const clampedTp = isLong
              ? Math.max(prev.entryPrice * 1.0005, snapped)
              : Math.min(prev.entryPrice * 0.9995, snapped);
            return { ...prev, takeProfit: clampedTp };
          }
          if (activeDrag.handle === 'sl') {
            const clampedSl = isLong
              ? Math.min(prev.entryPrice * 0.9995, snapped)
              : Math.max(prev.entryPrice * 1.0005, snapped);
            return { ...prev, stopLoss: clampedSl };
          }
          if (activeDrag.handle === 'entry') {
            const delta = snapped - activeDrag.startPrice;
            const nextEntry = Math.max(1e-8, activeDrag.origEntry + delta);
            const nextSl = Math.max(1e-8, activeDrag.origSl + delta);
            const nextTp = Math.max(1e-8, activeDrag.origTp + delta);
            return { ...prev, entryPrice: nextEntry, stopLoss: nextSl, takeProfit: nextTp };
          }
          if (activeDrag.handle === 'width') {
            const t = coordBridge.xToTime(localX);
            if (t !== null && t > prev.startTime + intervalSec * 2) {
              return { ...prev, endTime: t };
            }
          }
          return prev;
        });
      } else if (activeDrag.kind === 'drawing_anchor') {
        const snapped = coordBridge.snapPrice(localX, rawPrice);
        const t = coordBridge.xToTime(localX);
        onUpdateDrawing(activeDrag.drawingId, (prev) => {
          if (prev.type === 'hline' && activeDrag.anchorKey === 'price') {
            return { ...prev, price: snapped };
          }
          if (prev.type === 'hray' && activeDrag.anchorKey === 'p1' && t !== null) {
            return { ...prev, p1: { time: t, price: snapped } };
          }
          if (
            (prev.type === 'trendline' ||
              prev.type === 'rect' ||
              prev.type === 'fib' ||
              prev.type === 'measure') &&
            t !== null
          ) {
            if (activeDrag.anchorKey === 'p1') return { ...prev, p1: { time: t, price: snapped } };
            if (activeDrag.anchorKey === 'p2') return { ...prev, p2: { time: t, price: snapped } };
          }
          return prev;
        });
      }
    };

    const handleUp = () => {
      if (activeDrag.kind === 'order') {
        const patch: PaperTradeLevelPatch = {
          [activeDrag.field]: activeDrag.previewPrice,
        };
        onModifyTradeLevels(activeDrag.tradeId, patch);
      } else if (activeDrag.kind === 'alert') {
        onUpdatePriceAlert(activeDrag.alertId, activeDrag.previewPrice);
      }
      setActiveDrag(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [
    activeDrag,
    coordBridge,
    intervalSec,
    onModifyTradeLevels,
    onUpdateDrawing,
    onUpdatePriceAlert,
    plotWidth,
    safePlotHeight,
  ]);

  const getPointerAnchor = (clientX: number, clientY: number): DrawingAnchor | null => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const localX = Math.max(0, Math.min(plotWidth, clientX - rect.left));
    const localY = Math.max(0, Math.min(safePlotHeight, clientY - rect.top));
    const rawPrice = coordBridge.yToPrice(localY);
    const time = coordBridge.xToTime(localX);
    if (rawPrice === null || time === null || !Number.isFinite(rawPrice) || rawPrice <= 0) {
      return null;
    }
    const price = coordBridge.snapPrice(localX, rawPrice);
    return { time, price };
  };

  // Click handler when a drawing tool is active
  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (contextMenu) {
      onCloseContextMenu();
      return;
    }
    if (activeTool === 'cursor') return;
    if (e.button !== 0) return;

    const anchor = getPointerAnchor(e.clientX, e.clientY);
    if (!anchor) return;
    const now = Date.now();
    const id = `drw-${now}-${Math.random().toString(36).slice(2, 6)}`;

    if (activeTool === 'hline') {
      onAddDrawing({
        id,
        type: 'hline',
        price: anchor.price,
        color: '#4B7BFF',
        createdAt: now,
      });
      onSelectDrawing(id);
      onFinishTool();
      return;
    }

    if (activeTool === 'hray') {
      onAddDrawing({
        id,
        type: 'hray',
        p1: anchor,
        color: '#06B6D4',
        createdAt: now,
      });
      onSelectDrawing(id);
      onFinishTool();
      return;
    }

    if (activeTool === 'long_rr' || activeTool === 'short_rr') {
      const side: 'LONG' | 'SHORT' =
        activeTool === 'short_rr' && marketMode === 'futures' ? 'SHORT' : 'LONG';
      const dir = side === 'LONG' ? 1 : -1;
      const defaultRiskPct = 0.012;
      const defaultRewardPct = 0.028;
      const rrBox: PositionRrDrawing = {
        id,
        type: 'position_rr',
        side,
        startTime: anchor.time,
        endTime: anchor.time + intervalSec * 18,
        entryPrice: anchor.price,
        stopLoss: Math.max(1e-8, anchor.price * (1 - dir * defaultRiskPct)),
        takeProfit: Math.max(1e-8, anchor.price * (1 + dir * defaultRewardPct)),
        color: side === 'LONG' ? '#16A34A' : '#F43F5E',
        createdAt: now,
      };
      onAddDrawing(rrBox);
      onSelectDrawing(id);
      onFinishTool();
      return;
    }

    // 2-point tools: trendline, rect, fib, measure
    if (!draftAnchor) {
      setDraftAnchor(anchor);
      setHoverAnchor(anchor);
      return;
    }

    if (activeTool === 'trendline') {
      onAddDrawing({
        id,
        type: 'trendline',
        p1: draftAnchor,
        p2: anchor,
        color: '#4B7BFF',
        createdAt: now,
      });
    } else if (activeTool === 'rect') {
      onAddDrawing({
        id,
        type: 'rect',
        p1: draftAnchor,
        p2: anchor,
        color: '#8B5CF6',
        createdAt: now,
      });
    } else if (activeTool === 'fib') {
      onAddDrawing({
        id,
        type: 'fib',
        p1: draftAnchor,
        p2: anchor,
        color: '#F59E0B',
        createdAt: now,
      });
    } else if (activeTool === 'measure') {
      onAddDrawing({
        id,
        type: 'measure',
        p1: draftAnchor,
        p2: anchor,
        color: '#06B6D4',
        createdAt: now,
      });
    }

    setDraftAnchor(null);
    setHoverAnchor(null);
    onSelectDrawing(id);
    onFinishTool();
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool === 'cursor') return;
    const anchor = getPointerAnchor(e.clientX, e.clientY);
    if (anchor) setHoverAnchor(anchor);
  };

  const handleRightClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return;
    const localX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
    const localY = Math.max(0, Math.min(safePlotHeight, e.clientY - rect.top));
    const price = coordBridge.yToPrice(localY);
    const time = coordBridge.xToTime(localX) ?? Math.floor(Date.now() / 1000);
    if (price === null || !Number.isFinite(price) || price <= 0) return;

    onOpenContextMenu({
      x: Math.min(localX, Math.max(8, plotWidth - 235)),
      y: Math.min(localY, Math.max(8, safePlotHeight - 175)),
      price,
      time,
    });
  };

  // Active & Pending Paper Lab trades for THIS symbol and THIS market mode
  const symbolTrades = trades.filter(
    (t) =>
      t.symbol === symbol &&
      t.marketMode === marketMode &&
      (isActiveTradeStatus(t.status) || isWaitingOrderStatus(t.status))
  );

  // Build renderable drawings list (including live 2-point preview if drafting)
  const visibleDrawings: ChartDrawing[] = drawingsHidden ? [] : drawings;

  const hoverScalePrice =
    hoverScaleY !== null ? coordBridge.yToPrice(hoverScaleY) : null;

  return (
    <div
      ref={overlayRef}
      onContextMenu={handleRightClick}
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    >
      {/* Interactive drawing capture plane ONLY when a drawing tool is armed */}
      {activeTool !== 'cursor' && (
        <div
          data-testid="prochart-drawing-capture"
          onClick={handleCanvasClick}
          onMouseMove={handleCanvasMouseMove}
          className="pointer-events-auto absolute left-0 top-0 cursor-crosshair"
          style={{ width: plotWidth, height: safePlotHeight }}
        />
      )}

      {/* SVG Layer: Drawings + Order Lines + Alerts + Draft Preview */}
      <svg
        width={plotWidth}
        height={safePlotHeight}
        className="pointer-events-none absolute left-0 top-0"
      >
        {/* 1. Saved Drawings */}
        {visibleDrawings.map((drw) => {
          const isSelected = drw.id === selectedDrawingId;
          if (drw.type === 'hline') {
            const y = coordBridge.priceToY(drw.price);
            if (y === null || y < -20 || y > safePlotHeight + 20) return null;
            return (
              <g key={drw.id}>
                <line
                  x1={0}
                  y1={y}
                  x2={plotWidth}
                  y2={y}
                  stroke={drw.color}
                  strokeWidth={isSelected ? 2 : 1.5}
                />
                <rect
                  x={plotWidth - 78}
                  y={y - 9}
                  width={76}
                  height={18}
                  rx={4}
                  fill={drw.color}
                />
                <text
                  x={plotWidth - 40}
                  y={y + 3.5}
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="700"
                >
                  ${formatPrice(drw.price)}
                </text>
              </g>
            );
          }

          if (drw.type === 'hray') {
            const x1 = coordBridge.timeToX(drw.p1.time);
            const y1 = coordBridge.priceToY(drw.p1.price);
            if (x1 === null || y1 === null) return null;
            return (
              <g key={drw.id}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={plotWidth}
                  y2={y1}
                  stroke={drw.color}
                  strokeWidth={isSelected ? 2.2 : 1.5}
                />
                <circle cx={x1} cy={y1} r={4} fill={drw.color} stroke="#FFFFFF" strokeWidth={1.2} />
                <rect x={plotWidth - 78} y={y1 - 9} width={76} height={18} rx={4} fill={drw.color} />
                <text
                  x={plotWidth - 40}
                  y={y1 + 3.5}
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="700"
                >
                  ${formatPrice(drw.p1.price)}
                </text>
              </g>
            );
          }

          if (drw.type === 'trendline') {
            const x1 = coordBridge.timeToX(drw.p1.time);
            const y1 = coordBridge.priceToY(drw.p1.price);
            const x2 = coordBridge.timeToX(drw.p2.time);
            const y2 = coordBridge.priceToY(drw.p2.price);
            if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
            return (
              <g key={drw.id}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={drw.color}
                  strokeWidth={isSelected ? 2.5 : 1.8}
                />
                <circle cx={x1} cy={y1} r={4} fill={drw.color} stroke="#FFFFFF" strokeWidth={1.2} />
                <circle cx={x2} cy={y2} r={4} fill={drw.color} stroke="#FFFFFF" strokeWidth={1.2} />
              </g>
            );
          }

          if (drw.type === 'rect') {
            const x1 = coordBridge.timeToX(drw.p1.time);
            const y1 = coordBridge.priceToY(drw.p1.price);
            const x2 = coordBridge.timeToX(drw.p2.time);
            const y2 = coordBridge.priceToY(drw.p2.price);
            if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
            const rx = Math.min(x1, x2);
            const ry = Math.min(y1, y2);
            const rw = Math.max(4, Math.abs(x2 - x1));
            const rh = Math.max(4, Math.abs(y2 - y1));
            return (
              <g key={drw.id}>
                <rect
                  x={rx}
                  y={ry}
                  width={rw}
                  height={rh}
                  fill="rgba(139, 92, 246, 0.16)"
                  stroke={drw.color}
                  strokeWidth={isSelected ? 2 : 1.3}
                />
                <text
                  x={rx + 6}
                  y={ry + 13}
                  fill={isDark ? '#DDD6FE' : '#5B21B6'}
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="700"
                >
                  OB / Zone
                </text>
              </g>
            );
          }

          if (drw.type === 'fib') {
            const x1 = coordBridge.timeToX(drw.p1.time);
            const y1 = coordBridge.priceToY(drw.p1.price);
            const x2 = coordBridge.timeToX(drw.p2.time);
            const y2 = coordBridge.priceToY(drw.p2.price);
            if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
            const leftX = Math.min(x1, x2);
            const rightX = Math.max(x1, x2, leftX + 110);
            const diff = drw.p2.price - drw.p1.price;
            return (
              <g key={drw.id}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={isDark ? 'rgba(255,255,255,0.35)' : 'rgba(15,23,42,0.35)'}
                  strokeDasharray="4 4"
                  strokeWidth={1}
                />
                {FIB_LEVELS.map((lvl, idx) => {
                  const lvlPrice = drw.p2.price - diff * lvl;
                  const ly = coordBridge.priceToY(lvlPrice);
                  if (ly === null) return null;
                  const col = FIB_COLORS[lvl] ?? '#4B7BFF';
                  const nextLvl = FIB_LEVELS[idx + 1];
                  const nextY =
                    nextLvl !== undefined
                      ? coordBridge.priceToY(drw.p2.price - diff * nextLvl)
                      : null;
                  return (
                    <g key={lvl}>
                      {nextY !== null && (
                        <rect
                          x={leftX}
                          y={Math.min(ly, nextY)}
                          width={rightX - leftX}
                          height={Math.abs(nextY - ly)}
                          fill={col}
                          fillOpacity={0.07}
                        />
                      )}
                      <line
                        x1={leftX}
                        y1={ly}
                        x2={rightX}
                        y2={ly}
                        stroke={col}
                        strokeWidth={lvl === 0.618 || lvl === 0.5 ? 1.5 : 1}
                      />
                      <text
                        x={leftX + 5}
                        y={ly - 3}
                        fill={col}
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                        fontWeight="700"
                      >
                        {lvl.toFixed(3)} (${formatPrice(lvlPrice)})
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          }

          if (drw.type === 'measure') {
            const x1 = coordBridge.timeToX(drw.p1.time);
            const y1 = coordBridge.priceToY(drw.p1.price);
            const x2 = coordBridge.timeToX(drw.p2.time);
            const y2 = coordBridge.priceToY(drw.p2.price);
            if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
            const metrics = computeMeasureMetrics(drw.p1, drw.p2, intervalSec);
            const isUp = metrics.priceDelta >= 0;
            const fill = isUp ? 'rgba(22, 163, 74, 0.16)' : 'rgba(244, 63, 94, 0.16)';
            const stroke = isUp ? '#16A34A' : '#F43F5E';
            const rx = Math.min(x1, x2);
            const ry = Math.min(y1, y2);
            const rw = Math.max(4, Math.abs(x2 - x1));
            const rh = Math.max(4, Math.abs(y2 - y1));
            const labelX = Math.max(6, Math.min(plotWidth - 196, rx + rw / 2 - 95));
            const labelY = Math.max(8, Math.min(safePlotHeight - 44, ry + rh + 6));
            return (
              <g key={drw.id}>
                <rect x={rx} y={ry} width={rw} height={rh} fill={fill} stroke={stroke} strokeWidth={1.4} />
                <rect x={labelX} y={labelY} width={190} height={36} rx={6} fill={stroke} />
                <text
                  x={labelX + 95}
                  y={labelY + 14}
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="10.5"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="700"
                >
                  {isUp ? '+' : ''}
                  {formatPrice(Math.abs(metrics.priceDelta))} ({isUp ? '+' : ''}
                  {metrics.priceDeltaPct.toFixed(2)}%)
                </text>
                <text
                  x={labelX + 95}
                  y={labelY + 28}
                  textAnchor="middle"
                  fill="rgba(255,255,255,0.9)"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {metrics.barCount} bars · {metrics.elapsedLabel}
                </text>
              </g>
            );
          }

          return null;
        })}

        {/* 2. Live Draft 2-Point Preview */}
        {draftAnchor && hoverAnchor && (
          (() => {
            const x1 = coordBridge.timeToX(draftAnchor.time);
            const y1 = coordBridge.priceToY(draftAnchor.price);
            const x2 = coordBridge.timeToX(hoverAnchor.time);
            const y2 = coordBridge.priceToY(hoverAnchor.price);
            if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
            if (activeTool === 'trendline' || activeTool === 'fib') {
              return (
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="#4B7BFF"
                  strokeWidth={1.8}
                  strokeDasharray="5 4"
                />
              );
            }
            const rx = Math.min(x1, x2);
            const ry = Math.min(y1, y2);
            const rw = Math.max(2, Math.abs(x2 - x1));
            const rh = Math.max(2, Math.abs(y2 - y1));
            return (
              <rect
                x={rx}
                y={ry}
                width={rw}
                height={rh}
                fill="rgba(75, 123, 255, 0.14)"
                stroke="#4B7BFF"
                strokeWidth={1.5}
                strokeDasharray="5 4"
              />
            );
          })()
        )}

        {/* 3. Live Paper Position & Order Lines */}
        {symbolTrades.map((trade) => {
          const isActive = isActiveTradeStatus(trade.status);
          const isWaiting = isWaitingOrderStatus(trade.status);
          const basisEntry = trade.avgEntryPrice > 0 ? trade.avgEntryPrice : trade.entryPrice;

          const activeEntryPrice =
            activeDrag?.kind === 'order' &&
            activeDrag.tradeId === trade.id &&
            activeDrag.field === 'entryPrice'
              ? activeDrag.previewPrice
              : basisEntry;
          const activeSlPrice =
            activeDrag?.kind === 'order' &&
            activeDrag.tradeId === trade.id &&
            activeDrag.field === 'stopLoss'
              ? activeDrag.previewPrice
              : trade.currentStopLoss;
          const activeTp1Price =
            activeDrag?.kind === 'order' &&
            activeDrag.tradeId === trade.id &&
            activeDrag.field === 'tp1'
              ? activeDrag.previewPrice
              : trade.tp1;
          const activeTp2Price =
            activeDrag?.kind === 'order' &&
            activeDrag.tradeId === trade.id &&
            activeDrag.field === 'tp2'
              ? activeDrag.previewPrice
              : trade.tp2;
          const activeTp3Price =
            activeDrag?.kind === 'order' &&
            activeDrag.tradeId === trade.id &&
            activeDrag.field === 'tp3'
              ? activeDrag.previewPrice
              : trade.tp3;

          const yEntry = coordBridge.priceToY(activeEntryPrice);
          const ySl = coordBridge.priceToY(activeSlPrice);
          const yTp1 = !trade.tp1Hit && activeTp1Price > 0 ? coordBridge.priceToY(activeTp1Price) : null;
          const yTp2 = !trade.tp2Hit && activeTp2Price > 0 ? coordBridge.priceToY(activeTp2Price) : null;
          const yTp3 = !trade.tp3Hit && activeTp3Price > 0 ? coordBridge.priceToY(activeTp3Price) : null;

          const entryColor = isWaiting
            ? '#F59E0B'
            : trade.direction === 'LONG'
              ? '#2563EB'
              : '#E11D48';

          return (
            <g key={`lines-${trade.id}`}>
              {yEntry !== null && yEntry >= 0 && yEntry <= safePlotHeight && (
                <line
                  x1={0}
                  y1={yEntry}
                  x2={plotWidth}
                  y2={yEntry}
                  stroke={entryColor}
                  strokeWidth={isActive ? 1.8 : 1.5}
                  strokeDasharray={isWaiting ? '6 4' : undefined}
                />
              )}
              {ySl !== null && ySl >= 0 && ySl <= safePlotHeight && (
                <line
                  x1={0}
                  y1={ySl}
                  x2={plotWidth}
                  y2={ySl}
                  stroke="#F43F5E"
                  strokeWidth={1.4}
                  strokeDasharray="5 4"
                />
              )}
              {yTp1 !== null && yTp1 >= 0 && yTp1 <= safePlotHeight && (
                <line
                  x1={0}
                  y1={yTp1}
                  x2={plotWidth}
                  y2={yTp1}
                  stroke="#10B981"
                  strokeWidth={1.3}
                  strokeDasharray="5 4"
                />
              )}
              {yTp2 !== null && yTp2 >= 0 && yTp2 <= safePlotHeight && (
                <line
                  x1={0}
                  y1={yTp2}
                  x2={plotWidth}
                  y2={yTp2}
                  stroke="#16A34A"
                  strokeWidth={1.2}
                  strokeDasharray="3 4"
                />
              )}
              {yTp3 !== null && yTp3 >= 0 && yTp3 <= safePlotHeight && (
                <line
                  x1={0}
                  y1={yTp3}
                  x2={plotWidth}
                  y2={yTp3}
                  stroke="#059669"
                  strokeWidth={1.4}
                  strokeDasharray="5 3"
                />
              )}
            </g>
          );
        })}

        {/* 4. On-Chart Price Alert Lines */}
        {alerts.map((al) => {
          const px =
            activeDrag?.kind === 'alert' && activeDrag.alertId === al.id
              ? activeDrag.previewPrice
              : al.price;
          const y = coordBridge.priceToY(px);
          if (y === null || y < 0 || y > safePlotHeight) return null;
          return (
            <line
              key={`al-line-${al.id}`}
              x1={0}
              y1={y}
              x2={plotWidth}
              y2={y}
              stroke={al.triggered ? '#94A3B8' : '#F59E0B'}
              strokeWidth={1.3}
              strokeDasharray="4 4"
            />
          );
        })}
      </svg>

      {/* HTML Interactive Layer: Draggable Handles for Drawings (only when Cursor active & not locked) */}
      {!drawingsHidden &&
        activeTool === 'cursor' &&
        !drawingsLocked &&
        visibleDrawings.map((drw) => {
          if (drw.type === 'position_rr') return null; // rendered in dedicated interactive block below

          const anchorNodes: Array<{
            key: 'p1' | 'p2' | 'price';
            x: number;
            y: number;
          }> = [];

          if (drw.type === 'hline') {
            const y = coordBridge.priceToY(drw.price);
            if (y !== null && y >= 0 && y <= safePlotHeight) {
              anchorNodes.push({ key: 'price', x: Math.max(40, plotWidth * 0.45), y });
            }
          } else if (drw.type === 'hray') {
            const x = coordBridge.timeToX(drw.p1.time);
            const y = coordBridge.priceToY(drw.p1.price);
            if (x !== null && y !== null) anchorNodes.push({ key: 'p1', x, y });
          } else {
            const x1 = coordBridge.timeToX(drw.p1.time);
            const y1 = coordBridge.priceToY(drw.p1.price);
            const x2 = coordBridge.timeToX(drw.p2.time);
            const y2 = coordBridge.priceToY(drw.p2.price);
            if (x1 !== null && y1 !== null) anchorNodes.push({ key: 'p1', x: x1, y: y1 });
            if (x2 !== null && y2 !== null) anchorNodes.push({ key: 'p2', x: x2, y: y2 });
          }

          if (anchorNodes.length === 0) return null;
          const isSelected = drw.id === selectedDrawingId;
          const first = anchorNodes[0];

          return (
            <div key={`handles-${drw.id}`}>
              {anchorNodes.map((node) => (
                <button
                  key={`${drw.id}-${node.key}`}
                  type="button"
                  aria-label="Drag drawing handle"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectDrawing(drw.id);
                    setActiveDrag({
                      kind: 'drawing_anchor',
                      drawingId: drw.id,
                      anchorKey: node.key,
                    });
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectDrawing(drw.id);
                  }}
                  style={{
                    left: node.x - 7,
                    top: node.y - 7,
                  }}
                  className={`pointer-events-auto absolute h-3.5 w-3.5 rounded-full border-2 border-white shadow-sm cursor-grab active:cursor-grabbing transition-transform hover:scale-125 ${
                    isSelected ? 'bg-[#4B7BFF] scale-110' : 'bg-slate-600/80'
                  }`}
                />
              ))}

              {isSelected && (
                <button
                  type="button"
                  aria-label="Delete selected drawing"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteDrawing(drw.id);
                  }}
                  style={{
                    left: Math.min(plotWidth - 32, Math.max(8, first.x + 12)),
                    top: Math.max(8, first.y - 24),
                  }}
                  className="pointer-events-auto absolute flex h-6 w-6 items-center justify-center rounded-md bg-rose-600 text-white shadow-md hover:bg-rose-700"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}

      {/* HTML Interactive Layer: Long / Short Position Risk-Reward Tool Boxes */}
      {!drawingsHidden &&
        visibleDrawings
          .filter((d): d is PositionRrDrawing => d.type === 'position_rr')
          .map((box) => {
            const x1Raw = coordBridge.timeToX(box.startTime);
            const x2Raw = coordBridge.timeToX(box.endTime);
            const yEntry = coordBridge.priceToY(box.entryPrice);
            const yTp = coordBridge.priceToY(box.takeProfit);
            const ySl = coordBridge.priceToY(box.stopLoss);

            if (yEntry === null || yTp === null || ySl === null) return null;
            const boxMinW = Math.min(220, Math.max(150, plotWidth - 24));
            const leftRaw = Math.max(4, x1Raw ?? plotWidth * 0.45);
            const left = Math.min(leftRaw, Math.max(4, plotWidth - boxMinW - 8));
            const right = Math.min(plotWidth - 8, Math.max(left + boxMinW, x2Raw ?? left + boxMinW));
            const boxWidth = Math.max(boxMinW, right - left);

            const profitTop = Math.min(yEntry, yTp);
            const profitHeight = Math.max(20, Math.abs(yTp - yEntry));
            const stopTop = Math.min(yEntry, ySl);
            const stopHeight = Math.max(20, Math.abs(ySl - yEntry));

            const metrics = computeRrBoxMetrics({
              side: box.side,
              entryPrice: box.entryPrice,
              stopLoss: box.stopLoss,
              takeProfit: box.takeProfit,
              equityUsd,
              availableBalanceUsd,
              settings,
              activePlan,
              marketMode,
            });

            const canDrag = !drawingsLocked;

            return (
              <div
                key={box.id}
                data-testid={`prochart-rr-box-${box.side.toLowerCase()}`}
                className="pointer-events-none absolute inset-0"
              >
                {/* Profit Zone (Green) */}
                <div
                  style={{
                    left,
                    top: profitTop,
                    width: boxWidth,
                    height: profitHeight,
                  }}
                  className="pointer-events-none absolute overflow-hidden border border-emerald-500/70 bg-emerald-500/20"
                >
                  <div className="flex items-center justify-between gap-2 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-950 dark:text-emerald-200 tabular-nums whitespace-nowrap">
                    <span className="truncate">
                      TP ${formatPrice(box.takeProfit)} · +{metrics.rewardPct.toFixed(2)}%
                    </span>
                    <span className="shrink-0">+${metrics.projectedProfitUsd.toFixed(0)}</span>
                  </div>
                </div>

                {/* Stop Zone (Red) */}
                <div
                  style={{
                    left,
                    top: stopTop,
                    width: boxWidth,
                    height: stopHeight,
                  }}
                  className="pointer-events-none absolute overflow-hidden border border-rose-500/70 bg-rose-500/20"
                >
                  <div className="flex items-center justify-between gap-2 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-950 dark:text-rose-200 tabular-nums whitespace-nowrap">
                    <span className="truncate">
                      SL ${formatPrice(box.stopLoss)} · -{metrics.riskPct.toFixed(2)}%
                    </span>
                    <span className="shrink-0">-${metrics.projectedLossUsd.toFixed(0)}</span>
                  </div>
                </div>

                {/* Entry Midline + Stats & Execute Setup Action Bar */}
                <div
                  style={{
                    left,
                    top: Math.max(6, Math.min(safePlotHeight - 36, yEntry - 14)),
                    minWidth: Math.max(boxWidth, 230),
                  }}
                  className="pointer-events-auto absolute flex flex-wrap items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900/95 px-2 py-1 text-[10.5px] text-white shadow-lg font-mono tabular-nums"
                >
                  {canDrag && (
                    <span
                      title="Drag to move entire R:R setup"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectDrawing(box.id);
                        setActiveDrag({
                          kind: 'rr',
                          drawingId: box.id,
                          handle: 'entry',
                          startPrice: box.entryPrice,
                          origEntry: box.entryPrice,
                          origSl: box.stopLoss,
                          origTp: box.takeProfit,
                        });
                      }}
                      className="cursor-ns-resize text-slate-400 hover:text-white"
                    >
                      <GripVertical className="h-3 w-3" />
                    </span>
                  )}

                  <span
                    className={`rounded px-1 py-0.5 text-[9.5px] font-bold ${
                      box.side === 'LONG' ? 'bg-emerald-500/25 text-emerald-300' : 'bg-rose-500/25 text-rose-300'
                    }`}
                  >
                    {box.side}
                  </span>

                  <span className="font-bold text-blue-300">
                    R:R {metrics.rrRatio.toFixed(2)}
                  </span>

                  <span className="text-slate-300">
                    Qty {metrics.coinQty.toPrecision(4)} (${metrics.marginUsd.toFixed(0)})
                  </span>

                  <button
                    type="button"
                    data-testid="prochart-rr-execute-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onExecuteRrSetup(box);
                    }}
                    className="ml-auto inline-flex items-center gap-1 rounded bg-[#4B7BFF] px-2 py-0.5 font-sans text-[10.5px] font-bold text-white hover:bg-[#3A68EC] transition-colors"
                  >
                    <Check className="h-3 w-3" />
                    <span>Execute Setup</span>
                  </button>

                  <button
                    type="button"
                    aria-label="Remove R:R setup box"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteDrawing(box.id);
                    }}
                    className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>

                {/* Draggable TP Handle */}
                {canDrag && (
                  <button
                    type="button"
                    aria-label="Drag Take Profit level"
                    title="Drag Take Profit"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setActiveDrag({
                        kind: 'rr',
                        drawingId: box.id,
                        handle: 'tp',
                        startPrice: box.takeProfit,
                        origEntry: box.entryPrice,
                        origSl: box.stopLoss,
                        origTp: box.takeProfit,
                      });
                    }}
                    style={{ left: left + boxWidth / 2 - 22, top: yTp - 5 }}
                    className="pointer-events-auto absolute h-2.5 w-11 rounded-full border border-white bg-emerald-500 shadow cursor-ns-resize hover:bg-emerald-400"
                  />
                )}

                {/* Draggable SL Handle */}
                {canDrag && (
                  <button
                    type="button"
                    aria-label="Drag Stop Loss level"
                    title="Drag Stop Loss"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setActiveDrag({
                        kind: 'rr',
                        drawingId: box.id,
                        handle: 'sl',
                        startPrice: box.stopLoss,
                        origEntry: box.entryPrice,
                        origSl: box.stopLoss,
                        origTp: box.takeProfit,
                      });
                    }}
                    style={{ left: left + boxWidth / 2 - 22, top: ySl - 5 }}
                    className="pointer-events-auto absolute h-2.5 w-11 rounded-full border border-white bg-rose-500 shadow cursor-ns-resize hover:bg-rose-400"
                  />
                )}
              </div>
            );
          })}

      {/* HTML Interactive Layer: Live Paper Position & Order Right-Aligned Pill Labels */}
      {symbolTrades.map((trade) => {
        const isActive = isActiveTradeStatus(trade.status);
        const isWaiting = isWaitingOrderStatus(trade.status);
        const basisEntry = trade.avgEntryPrice > 0 ? trade.avgEntryPrice : trade.entryPrice;
        const currentPx = livePrice > 0 ? livePrice : trade.currentPrice;

        const entryPx =
          activeDrag?.kind === 'order' &&
          activeDrag.tradeId === trade.id &&
          activeDrag.field === 'entryPrice'
            ? activeDrag.previewPrice
            : basisEntry;
        const slPx =
          activeDrag?.kind === 'order' &&
          activeDrag.tradeId === trade.id &&
          activeDrag.field === 'stopLoss'
            ? activeDrag.previewPrice
            : trade.currentStopLoss;
        const tp1Px =
          activeDrag?.kind === 'order' &&
          activeDrag.tradeId === trade.id &&
          activeDrag.field === 'tp1'
            ? activeDrag.previewPrice
            : trade.tp1;
        const tp2Px =
          activeDrag?.kind === 'order' &&
          activeDrag.tradeId === trade.id &&
          activeDrag.field === 'tp2'
            ? activeDrag.previewPrice
            : trade.tp2;
        const tp3Px =
          activeDrag?.kind === 'order' &&
          activeDrag.tradeId === trade.id &&
          activeDrag.field === 'tp3'
            ? activeDrag.previewPrice
            : trade.tp3;

        const yEntry = coordBridge.priceToY(entryPx);
        const ySl = coordBridge.priceToY(slPx);
        const yTp1 = !trade.tp1Hit && tp1Px > 0 ? coordBridge.priceToY(tp1Px) : null;
        const yTp2 = !trade.tp2Hit && tp2Px > 0 ? coordBridge.priceToY(tp2Px) : null;
        const yTp3 = !trade.tp3Hit && tp3Px > 0 ? coordBridge.priceToY(tp3Px) : null;

        const livePnl = isActive ? computeProjectedPnlUsd(trade, currentPx) : 0;
        const liveR = isActive ? computeLiveRMultiple(trade, currentPx) : 0;
        const slPnl = computeProjectedPnlUsd(trade, slPx);
        const tp1Pnl = computeProjectedPnlUsd(trade, tp1Px);
        const tp2Pnl = computeProjectedPnlUsd(trade, tp2Px);
        const tp3Pnl = computeProjectedPnlUsd(trade, tp3Px);

        const renderDraggableOrderPill = (
          field: 'stopLoss' | 'tp1' | 'tp2' | 'tp3',
          label: string,
          y: number | null,
          price: number,
          projUsd: number,
          tone: 'sl' | 'tp'
        ) => {
          if (y === null || y < 2 || y > safePlotHeight - 2) return null;
          const isDraggingThis =
            activeDrag?.kind === 'order' &&
            activeDrag.tradeId === trade.id &&
            activeDrag.field === field;

          return (
            <div
              key={`${trade.id}-${field}`}
              data-testid={`prochart-order-pill-${field}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                setActiveDrag({
                  kind: 'order',
                  tradeId: trade.id,
                  field,
                  label,
                  previewPrice: price,
                  trade,
                });
              }}
              style={{
                right: priceScaleWidth + 6,
                top: Math.max(2, Math.min(safePlotHeight - 24, y - 11)),
              }}
              title={`Drag vertically to modify ${label} directly on chart`}
              className={`pointer-events-auto absolute flex h-[22px] items-center gap-1.5 rounded border px-1.5 font-mono text-[10px] font-bold shadow-md select-none cursor-ns-resize tabular-nums transition-transform ${
                isDraggingThis ? 'scale-105 ring-2 ring-white z-30' : 'z-20'
              } ${
                tone === 'sl'
                  ? 'border-rose-400/70 bg-rose-600 text-white'
                  : 'border-emerald-400/70 bg-emerald-600 text-white'
              }`}
            >
              <GripVertical className="h-3 w-3 opacity-80" />
              <span>{label}</span>
              <span className="opacity-95">${formatPrice(price)}</span>
              <span className="rounded bg-black/25 px-1">
                {projUsd >= 0 ? '+' : '-'}${Math.abs(projUsd).toFixed(2)}
              </span>
            </div>
          );
        };

        return (
          <div key={`pills-${trade.id}`}>
            {/* ENTRY / PENDING LIMIT Pill */}
            {yEntry !== null && yEntry >= 2 && yEntry <= safePlotHeight - 2 && (
              <div
                data-testid={isWaiting ? 'prochart-pending-pill' : 'prochart-entry-pill'}
                onPointerDown={
                  isWaiting
                    ? (e) => {
                        e.stopPropagation();
                        setActiveDrag({
                          kind: 'order',
                          tradeId: trade.id,
                          field: 'entryPrice',
                          label: 'LIMIT',
                          previewPrice: entryPx,
                          trade,
                        });
                      }
                    : undefined
                }
                style={{
                  right: priceScaleWidth + 6,
                  top: Math.max(2, Math.min(safePlotHeight - 26, yEntry - 12)),
                }}
                className={`pointer-events-auto absolute z-20 flex h-[24px] items-center overflow-hidden rounded border font-mono text-[10.5px] font-bold shadow-md tabular-nums ${
                  isWaiting
                    ? 'cursor-ns-resize border-amber-400/80 bg-amber-500 text-slate-950'
                    : trade.direction === 'LONG'
                      ? 'border-blue-400/80 bg-[#2563EB] text-white'
                      : 'border-rose-400/80 bg-[#E11D48] text-white'
                }`}
              >
                {isWaiting && (
                  <span className="pl-1 pr-0.5" title="Drag vertically to move Limit price">
                    <GripVertical className="h-3 w-3" />
                  </span>
                )}
                <span className="px-1.5">
                  {isWaiting
                    ? `LIMIT ${trade.marketMode === 'spot' ? 'BUY' : trade.direction} $${formatPrice(entryPx)}`
                    : `${trade.marketMode === 'spot' ? 'SPOT' : `${trade.direction} ${trade.leverage}x`} · ${trade.remainingQty.toPrecision(4)}`}
                </span>

                {isActive && (
                  <span
                    className={`flex h-full items-center px-1.5 ${
                      livePnl >= 0 ? 'bg-emerald-600 text-white' : 'bg-rose-700 text-white'
                    }`}
                  >
                    {livePnl >= 0 ? '+' : '-'}${Math.abs(livePnl).toFixed(2)} ({liveR >= 0 ? '+' : ''}
                    {liveR.toFixed(2)}R)
                  </span>
                )}

                {/* Futures-Only Reverse Button */}
                {isActive && trade.marketMode === 'futures' && (
                  <button
                    type="button"
                    data-testid="prochart-entry-reverse-btn"
                    title="Reverse Futures Position"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onReverseTrade(trade.id);
                    }}
                    className="flex h-full items-center gap-0.5 border-l border-white/25 bg-black/20 px-1.5 hover:bg-black/40 transition-colors"
                  >
                    <ArrowLeftRight className="h-3 w-3" />
                    <span className="hidden sm:inline font-sans text-[10px]">Reverse</span>
                  </button>
                )}

                {/* Close Active Position OR Cancel Pending Limit */}
                <button
                  type="button"
                  data-testid={isWaiting ? 'prochart-pending-cancel-btn' : 'prochart-entry-close-btn'}
                  title={isWaiting ? 'Cancel Pending Limit Order' : 'Close Position at Market'}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isWaiting) onCancelOrder(trade.id);
                    else onCloseTrade(trade.id);
                  }}
                  className="flex h-full items-center gap-0.5 border-l border-white/25 bg-black/25 px-1.5 hover:bg-rose-700 hover:text-white transition-colors"
                >
                  <X className="h-3 w-3" />
                  <span className="font-sans text-[10px]">{isWaiting ? 'Cancel' : 'Close'}</span>
                </button>
              </div>
            )}

            {/* Draggable SL, TP1, TP2, TP3 Pills */}
            {renderDraggableOrderPill('stopLoss', 'SL', ySl, slPx, slPnl, 'sl')}
            {renderDraggableOrderPill('tp1', 'TP1', yTp1, tp1Px, tp1Pnl, 'tp')}
            {renderDraggableOrderPill('tp2', 'TP2', yTp2, tp2Px, tp2Pnl, 'tp')}
            {renderDraggableOrderPill('tp3', 'TP3', yTp3, tp3Px, tp3Pnl, 'tp')}
          </div>
        );
      })}

      {/* HTML Interactive Layer: On-Chart Price Alert Pills */}
      {alerts.map((al) => {
        const px =
          activeDrag?.kind === 'alert' && activeDrag.alertId === al.id
            ? activeDrag.previewPrice
            : al.price;
        const y = coordBridge.priceToY(px);
        if (y === null || y < 2 || y > safePlotHeight - 2) return null;
        return (
          <div
            key={`al-pill-${al.id}`}
            data-testid="prochart-alert-pill"
            onPointerDown={(e) => {
              e.stopPropagation();
              setActiveDrag({ kind: 'alert', alertId: al.id, previewPrice: px });
            }}
            style={{
              left: 12,
              top: Math.max(2, Math.min(safePlotHeight - 24, y - 11)),
            }}
            title="Drag vertically to adjust price alert"
            className={`pointer-events-auto absolute z-20 flex h-[22px] items-center gap-1 rounded border px-1.5 font-mono text-[10px] font-bold shadow cursor-ns-resize tabular-nums ${
              al.triggered
                ? 'border-slate-400 bg-slate-600 text-white opacity-80'
                : 'border-amber-400 bg-amber-500 text-slate-950'
            }`}
          >
            <Bell className="h-3 w-3" />
            <span>
              {al.triggered ? 'HIT' : 'ALERT'} ${formatPrice(px)}
            </span>
            <button
              type="button"
              aria-label="Delete price alert"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onDeletePriceAlert(al.id);
              }}
              className="ml-0.5 rounded hover:bg-black/20 p-0.5"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </div>
        );
      })}

      {/* Right Price Scale Hover Strip with TradingView '+' Quick Price Alert Button */}
      <div
        onMouseMove={(e) => {
          const rect = overlayRef.current?.getBoundingClientRect();
          if (!rect) return;
          const localY = e.clientY - rect.top;
          if (localY >= 12 && localY <= safePlotHeight - 12) {
            setHoverScaleY(localY);
          }
        }}
        onMouseLeave={() => setHoverScaleY(null)}
        style={{
          left: Math.max(0, plotWidth - 22),
          top: 0,
          width: 24,
          height: safePlotHeight,
        }}
        className="pointer-events-auto absolute z-20"
      >
        {hoverScaleY !== null && hoverScalePrice !== null && hoverScalePrice > 0 && (
          <button
            type="button"
            data-testid="prochart-scale-add-alert"
            onClick={(e) => {
              e.stopPropagation();
              onAddPriceAlert(hoverScalePrice);
            }}
            style={{ top: Math.max(4, Math.min(safePlotHeight - 24, hoverScaleY - 10)) }}
            title={`Add Price Alert @ $${formatPrice(hoverScalePrice)}`}
            aria-label={`Add Price Alert at ${formatPrice(hoverScalePrice)}`}
            className="absolute right-0.5 flex h-5 w-5 items-center justify-center rounded bg-[#4B7BFF] text-white shadow-md hover:bg-[#3A68EC] transition-transform hover:scale-110"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Live Drag Readout Tooltip */}
      {activeDrag && (activeDrag.kind === 'order' || activeDrag.kind === 'alert') && (
        <div
          className="pointer-events-none absolute left-1/2 top-3 z-40 -translate-x-1/2 rounded-lg border border-blue-500/50 bg-slate-900/95 px-3 py-1.5 font-mono text-xs font-bold text-white shadow-xl tabular-nums"
        >
          {activeDrag.kind === 'order' ? (
            <span>
              Moving {activeDrag.label} → ${formatPrice(activeDrag.previewPrice)} (
              {(() => {
                const pnl = computeProjectedPnlUsd(activeDrag.trade, activeDrag.previewPrice);
                return `${pnl >= 0 ? '+' : '-'}$${Math.abs(pnl).toFixed(2)}`;
              })()}
              )
            </span>
          ) : (
            <span>Moving Price Alert → ${formatPrice(activeDrag.previewPrice)}</span>
          )}
        </div>
      )}

      {/* TradingView Right-Click Context Menu */}
      {contextMenu && (
        <div
          role="menu"
          data-testid="prochart-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="pointer-events-auto absolute z-50 w-[232px] overflow-hidden rounded-xl border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#161A25] p-1 shadow-2xl text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-2.5 py-1.5 font-mono text-[10.5px] font-bold text-slate-500 dark:text-[#848899] border-b border-slate-100 dark:border-white/[0.06] tabular-nums">
            {stripUsdt(symbol)}/USDT @ ${formatPrice(contextMenu.price)}
          </div>

          <button
            type="button"
            role="menuitem"
            data-testid="prochart-ctx-limit-buy"
            onClick={() => {
              onPlaceContextLimitOrder('LONG', contextMenu.price);
              onCloseContextMenu();
            }}
            className="mt-0.5 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/12 transition-colors"
          >
            <span>Place Limit Buy @ ${formatPrice(contextMenu.price)}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="prochart-ctx-limit-sell"
            disabled={marketMode === 'spot' && !hasSpotHolding}
            onClick={() => {
              onPlaceContextLimitOrder('SHORT', contextMenu.price);
              onCloseContextMenu();
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left font-semibold transition-colors ${
              marketMode === 'spot' && !hasSpotHolding
                ? 'opacity-45 cursor-not-allowed text-slate-400'
                : 'text-rose-700 dark:text-rose-300 hover:bg-rose-500/12'
            }`}
          >
            <span>
              {marketMode === 'spot'
                ? hasSpotHolding
                  ? `Limit Sell Held @ $${formatPrice(contextMenu.price)}`
                  : 'Sell Held (0 Spot Held)'
                : `Place Limit Short @ $${formatPrice(contextMenu.price)}`}
            </span>
          </button>

          <div className="my-1 h-px bg-slate-100 dark:bg-white/[0.06]" />

          <button
            type="button"
            role="menuitem"
            data-testid="prochart-ctx-add-alert"
            onClick={() => {
              onAddPriceAlert(contextMenu.price);
              onCloseContextMenu();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/12 transition-colors"
          >
            <Bell className="h-3.5 w-3.5" />
            <span>Add Price Alert @ ${formatPrice(contextMenu.price)}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="prochart-ctx-reset-view"
            onClick={() => {
              onResetChartView();
              onCloseContextMenu();
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.07] transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Chart View</span>
          </button>
        </div>
      )}
    </div>
  );
}
