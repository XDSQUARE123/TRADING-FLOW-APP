import {
  ArrowDownRight,
  ArrowUpRight,
  Crosshair,
  Eye,
  EyeOff,
  GitFork,
  Lock,
  Magnet,
  Minus,
  MoveRight,
  Ruler,
  Square,
  Trash2,
  TrendingUp,
  Unlock,
} from 'lucide-react';
import type { MarketMode } from '../../types/market';
import type { DrawingToolId } from './proChartTypes';

interface ProChartLeftToolbarProps {
  activeTool: DrawingToolId;
  marketMode: MarketMode;
  magnetEnabled: boolean;
  drawingsLocked: boolean;
  drawingsHidden: boolean;
  drawingsCount: number;
  onSelectTool: (tool: DrawingToolId) => void;
  onToggleMagnet: () => void;
  onToggleLock: () => void;
  onToggleHide: () => void;
  onClearAll: () => void;
}

interface ToolButtonDef {
  id: DrawingToolId;
  label: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass?: string;
  futuresOnly?: boolean;
}

const DRAWING_TOOLS: ToolButtonDef[] = [
  { id: 'cursor', label: 'Crosshair / Select', shortcut: 'Esc', icon: Crosshair },
  { id: 'trendline', label: 'Trendline', shortcut: 'Alt+T', icon: TrendingUp },
  { id: 'hline', label: 'Horizontal Line', shortcut: 'Alt+H', icon: Minus },
  { id: 'hray', label: 'Horizontal Ray', icon: MoveRight },
  { id: 'rect', label: 'Supply / Demand Order Block Box', icon: Square },
  { id: 'fib', label: 'Fibonacci Retracement', shortcut: 'Alt+F', icon: GitFork },
  { id: 'measure', label: 'Price & Date Range Measure', icon: Ruler },
];

const POSITION_TOOLS: ToolButtonDef[] = [
  {
    id: 'long_rr',
    label: 'Long Position R:R Tool',
    icon: ArrowUpRight,
    accentClass: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    id: 'short_rr',
    label: 'Short Position R:R Tool (Futures Only)',
    icon: ArrowDownRight,
    accentClass: 'text-rose-600 dark:text-rose-400',
    futuresOnly: true,
  },
];

export function ProChartLeftToolbar({
  activeTool,
  marketMode,
  magnetEnabled,
  drawingsLocked,
  drawingsHidden,
  drawingsCount,
  onSelectTool,
  onToggleMagnet,
  onToggleLock,
  onToggleHide,
  onClearAll,
}: ProChartLeftToolbarProps) {
  const renderToolBtn = (tool: ToolButtonDef) => {
    const Icon = tool.icon;
    const disabled = Boolean(tool.futuresOnly && marketMode === 'spot');
    const active = activeTool === tool.id && !disabled;
    const tooltip = disabled
      ? 'Short Position Tool disabled in Spot mode (no leveraged shorting)'
      : tool.shortcut
        ? `${tool.label} (${tool.shortcut})`
        : tool.label;

    return (
      <button
        key={tool.id}
        type="button"
        disabled={disabled}
        aria-label={tooltip}
        aria-pressed={active}
        data-testid={`prochart-tool-${tool.id}`}
        title={tooltip}
        onClick={() => onSelectTool(tool.id)}
        className={`relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
          disabled
            ? 'opacity-30 cursor-not-allowed text-slate-400 dark:text-slate-600'
            : active
              ? 'bg-[#4B7BFF] text-white shadow-xs'
              : `text-slate-600 dark:text-[#9CA3B5] hover:bg-slate-200/70 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white ${
                  tool.accentClass ?? ''
                }`
        }`}
      >
        <Icon className="h-4 w-4" />
      </button>
    );
  };

  return (
    <aside
      aria-label="Chart Drawing Toolbar"
      data-testid="prochart-left-toolbar"
      className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-slate-200 dark:border-white/[0.08] bg-slate-50/95 dark:bg-[#131722] py-2 select-none z-20"
    >
      {DRAWING_TOOLS.map(renderToolBtn)}

      <div className="my-1 h-px w-6 bg-slate-200 dark:bg-white/[0.08]" />

      {POSITION_TOOLS.map(renderToolBtn)}

      <div className="my-1 h-px w-6 bg-slate-200 dark:bg-white/[0.08]" />

      {/* Magnet Mode */}
      <button
        type="button"
        aria-label="Magnet Mode (Snap to candle OHLC)"
        aria-pressed={magnetEnabled}
        data-testid="prochart-tool-magnet"
        title={magnetEnabled ? 'Magnet Mode ON (Snaps to OHLC)' : 'Magnet Mode OFF'}
        onClick={onToggleMagnet}
        className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
          magnetEnabled
            ? 'bg-blue-500/20 text-blue-700 dark:text-[#8FB0FF] ring-1 ring-blue-500/40'
            : 'text-slate-600 dark:text-[#9CA3B5] hover:bg-slate-200/70 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        <Magnet className="h-4 w-4" />
      </button>

      {/* Lock Drawings */}
      <button
        type="button"
        aria-label="Lock All Drawings"
        aria-pressed={drawingsLocked}
        data-testid="prochart-tool-lock"
        title={drawingsLocked ? 'Drawings Locked (Click to Unlock)' : 'Lock All Drawings'}
        onClick={onToggleLock}
        className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
          drawingsLocked
            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/40'
            : 'text-slate-600 dark:text-[#9CA3B5] hover:bg-slate-200/70 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        {drawingsLocked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
      </button>

      {/* Hide / Show Drawings */}
      <button
        type="button"
        aria-label={drawingsHidden ? 'Show All Drawings' : 'Hide All Drawings'}
        aria-pressed={drawingsHidden}
        data-testid="prochart-tool-hide"
        title={drawingsHidden ? 'Show All Drawings' : 'Hide All Drawings'}
        onClick={onToggleHide}
        className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
          drawingsHidden
            ? 'bg-slate-300/70 dark:bg-white/[0.12] text-slate-900 dark:text-white'
            : 'text-slate-600 dark:text-[#9CA3B5] hover:bg-slate-200/70 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        {drawingsHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>

      {/* Clear All Drawings */}
      <button
        type="button"
        aria-label="Clear All Drawings"
        data-testid="prochart-tool-clear"
        disabled={drawingsCount === 0}
        title={drawingsCount > 0 ? `Clear All Drawings (${drawingsCount})` : 'No drawings to clear'}
        onClick={onClearAll}
        className={`relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
          drawingsCount === 0
            ? 'opacity-35 cursor-not-allowed text-slate-400 dark:text-slate-600'
            : 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/15'
        }`}
      >
        <Trash2 className="h-4 w-4" />
        {drawingsCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 font-mono text-[9px] font-bold text-white tabular-nums">
            {drawingsCount}
          </span>
        )}
      </button>
    </aside>
  );
}
