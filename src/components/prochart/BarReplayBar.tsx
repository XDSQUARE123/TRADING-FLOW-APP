import {
  Pause,
  Play,
  RotateCcw,
  Scissors,
  SkipForward,
  X,
} from 'lucide-react';
import type { MarketMode, PaperPortfolioStats } from '../../types/market';
import { REPLAY_SPEED_OPTIONS } from '../../utils/barReplayEngine';
import type { ReplaySpeed } from './proChartTypes';

interface ReplaySandboxBannerProps {
  marketMode: MarketMode;
  sandboxStats: PaperPortfolioStats;
  sandboxStartingBalance: number;
  liveEquityUsd: number;
  totalSandboxTrades: number;
  onChangeStartingBalance: (balance: number) => void;
  onResetSandbox: () => void;
}

export function ReplaySandboxBanner({
  marketMode,
  sandboxStats,
  sandboxStartingBalance,
  liveEquityUsd,
  totalSandboxTrades,
  onChangeStartingBalance,
  onResetSandbox,
}: ReplaySandboxBannerProps) {
  const netPnl = sandboxStats.equityUsd - sandboxStats.startingBalance;
  const netPct =
    sandboxStats.startingBalance > 0
      ? (netPnl / sandboxStats.startingBalance) * 100
      : 0;
  const isUp = netPnl >= 0;
  const walletMirrorBal = Math.max(100, Math.round(liveEquityUsd));

  return (
    <div
      data-testid="prochart-replay-sandbox-banner"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-500/25 bg-blue-50/90 dark:bg-[#101829] px-3 py-1.5 text-[11px]"
    >
      <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
        <span className="inline-flex items-center gap-1.5 font-sans text-[11px] font-bold text-blue-700 dark:text-[#93B4FF]">
          <Scissors className="h-3.5 w-3.5" />
          <span>Replay Sandbox ({marketMode === 'spot' ? 'Spot 1x' : 'Futures'})</span>
        </span>

        <span className="text-slate-300 dark:text-white/15">|</span>

        <span className="text-slate-600 dark:text-[#9CA3B5]">
          Equity{' '}
          <strong className="text-slate-900 dark:text-white">
            ${sandboxStats.equityUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </strong>
        </span>

        <span className="text-slate-600 dark:text-[#9CA3B5]">
          PnL{' '}
          <strong className={isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
            {isUp ? '+' : '-'}${Math.abs(netPnl).toFixed(2)} ({isUp ? '+' : ''}
            {netPct.toFixed(2)}%)
          </strong>
        </span>

        <span className="text-slate-600 dark:text-[#9CA3B5]">
          Trades <strong className="text-slate-900 dark:text-white">{totalSandboxTrades}</strong>
        </span>

        <span className="hidden sm:inline text-slate-600 dark:text-[#9CA3B5]">
          Win Rate{' '}
          <strong className="text-slate-900 dark:text-white">
            {sandboxStats.wins + sandboxStats.losses > 0
              ? `${sandboxStats.winRatePct.toFixed(0)}%`
              : '--'}
          </strong>
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <span className="hidden md:inline text-[10px] font-medium text-slate-500 dark:text-[#848899]">
          Start Bal:
        </span>
        {[100, 1000, walletMirrorBal]
          .filter((v, idx, arr) => arr.indexOf(v) === idx)
          .map((amt) => {
            const active = Math.round(sandboxStartingBalance) === amt;
            return (
              <button
                key={amt}
                type="button"
                onClick={() => onChangeStartingBalance(amt)}
                className={`h-6 rounded px-1.5 font-mono text-[10px] font-bold transition-colors tabular-nums ${
                  active
                    ? 'bg-[#4B7BFF] text-white'
                    : 'bg-white/80 dark:bg-white/[0.06] text-slate-700 dark:text-[#B4BAC9] hover:bg-white dark:hover:bg-white/[0.12]'
                }`}
                title={`Reset Replay Sandbox balance to $${amt.toLocaleString()}`}
              >
                ${amt >= 1000 ? `${(amt / 1000).toFixed(amt % 1000 === 0 ? 0 : 1)}k` : amt}
              </button>
            );
          })}

        <button
          type="button"
          onClick={onResetSandbox}
          title="Reset Sandbox & Return to Cut Bar"
          className="inline-flex h-6 items-center gap-1 rounded bg-white/80 dark:bg-white/[0.06] px-2 text-[10px] font-semibold text-slate-700 dark:text-[#C8CDDC] hover:bg-white dark:hover:bg-white/[0.12]"
        >
          <RotateCcw className="h-3 w-3" />
          <span className="hidden sm:inline">Reset</span>
        </button>
      </div>
    </div>
  );
}

interface BarReplayBarProps {
  isPlaying: boolean;
  speed: ReplaySpeed;
  currentBarTime: number | null;
  remainingBars: number;
  barsPlayed: number;
  onJumpToBar: () => void;
  onTogglePlay: () => void;
  onStepForward: () => void;
  onSelectSpeed: (speed: ReplaySpeed) => void;
  onExitReplay: () => void;
}

function formatReplayTimestamp(unixSec: number | null): string {
  if (!unixSec) return '--';
  const d = new Date(unixSec * 1000);
  const mon = d.toLocaleString('en-US', { month: 'short' });
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${mon} ${day} ${hh}:${mm}`;
}

export function BarReplayBar({
  isPlaying,
  speed,
  currentBarTime,
  remainingBars,
  barsPlayed,
  onJumpToBar,
  onTogglePlay,
  onStepForward,
  onSelectSpeed,
  onExitReplay,
}: BarReplayBarProps) {
  return (
    <div
      data-testid="prochart-replay-control-bar"
      className="pointer-events-auto absolute bottom-2.5 left-1/2 z-30 -translate-x-1/2 flex flex-nowrap items-center gap-1 rounded-xl border border-slate-200 dark:border-white/[0.14] bg-white/95 dark:bg-[#141925]/95 px-2 py-1 shadow-2xl backdrop-blur-md max-w-[calc(100%-16px)] overflow-x-auto"
    >
      {/* Jump to Bar */}
      <button
        type="button"
        data-testid="prochart-replay-jump"
        onClick={onJumpToBar}
        title="Jump to Bar (Re-select Cut Point)"
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-slate-700 dark:text-[#D5DAE8] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap"
      >
        <Scissors className="h-3.5 w-3.5 text-[#4B7BFF]" />
        <span className="hidden lg:inline">Jump</span>
      </button>

      <span className="h-4 w-px shrink-0 bg-slate-200 dark:bg-white/[0.1]" />

      {/* Play / Pause */}
      <button
        type="button"
        data-testid="prochart-replay-play"
        onClick={onTogglePlay}
        disabled={remainingBars === 0}
        title="Play / Pause (Space)"
        aria-label={isPlaying ? 'Pause Replay' : 'Play Replay'}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#4B7BFF] text-white hover:bg-[#3A68EC] disabled:opacity-45 transition-colors"
      >
        {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-0.5" />}
      </button>

      {/* Step Forward 1 Bar */}
      <button
        type="button"
        data-testid="prochart-replay-step"
        onClick={onStepForward}
        disabled={remainingBars === 0}
        title="Step Forward 1 Bar (Shift + Right Arrow)"
        aria-label="Step Forward 1 Bar"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-white/[0.1] text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-45 transition-colors"
      >
        <SkipForward className="h-3.5 w-3.5" />
      </button>

      {/* Speed Selector */}
      <div
        role="group"
        aria-label="Replay Playback Speed"
        className="flex shrink-0 items-center rounded-lg bg-slate-100 dark:bg-[#0D1018] p-0.5"
      >
        {REPLAY_SPEED_OPTIONS.map((sp) => (
          <button
            key={sp}
            type="button"
            data-testid={`prochart-replay-speed-${sp}`}
            onClick={() => onSelectSpeed(sp)}
            className={`h-6 rounded-md px-1.5 font-mono text-[10px] font-bold transition-colors tabular-nums ${
              speed === sp
                ? 'bg-white dark:bg-[#232A3C] text-blue-700 dark:text-white shadow-xs'
                : 'text-slate-500 dark:text-[#8B91A4] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {sp}x
          </button>
        ))}
      </div>

      <span className="hidden md:block h-4 w-px shrink-0 bg-slate-200 dark:bg-white/[0.1]" />

      {/* Progress Readout */}
      <div
        data-testid="prochart-replay-progress"
        className="hidden md:flex shrink-0 items-center gap-1.5 px-1 font-mono text-[10.5px] tabular-nums text-slate-600 dark:text-[#9CA3B5] whitespace-nowrap"
      >
        <span className="font-semibold text-slate-900 dark:text-white">
          {formatReplayTimestamp(currentBarTime)}
        </span>
        <span className="text-slate-400">·</span>
        <span>+{barsPlayed}</span>
        <span className="text-slate-400">·</span>
        <span className={remainingBars === 0 ? 'text-amber-600 dark:text-amber-300 font-bold' : ''}>
          {remainingBars} left
        </span>
      </div>

      <span className="h-4 w-px shrink-0 bg-slate-200 dark:bg-white/[0.1]" />

      {/* Exit Replay (Back to Live) */}
      <button
        type="button"
        data-testid="prochart-replay-exit"
        onClick={onExitReplay}
        title="Exit Bar Replay & Return to Live Feed"
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-rose-500/15 px-2 text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/25 transition-colors whitespace-nowrap"
      >
        <X className="h-3.5 w-3.5" />
        <span>Exit</span>
      </button>
    </div>
  );
}
