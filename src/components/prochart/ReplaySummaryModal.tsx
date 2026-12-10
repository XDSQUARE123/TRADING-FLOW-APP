import { BarChart3, RotateCcw, Trophy, X } from 'lucide-react';
import { stripUsdt } from '../../utils/format';
import type { ReplaySessionSummary } from './proChartTypes';

interface ReplaySummaryModalProps {
  summary: ReplaySessionSummary | null;
  onClose: () => void;
  onResetAndReplay: () => void;
}

export function ReplaySummaryModal({
  summary,
  onClose,
  onResetAndReplay,
}: ReplaySummaryModalProps) {
  if (!summary) return null;

  const isProfit = summary.netPnlUsd >= 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Replay Session Performance Summary"
      data-testid="prochart-replay-summary-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[480px] overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#161A25] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#4B7BFF]/15 text-[#4B7BFF]">
              <Trophy className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Replay Session Summary
              </h3>
              <p className="text-[11px] font-mono text-slate-500 dark:text-[#848899]">
                {stripUsdt(summary.symbol)}/USDT · {summary.interval} ·{' '}
                {summary.marketMode === 'spot' ? 'Spot 1x' : 'USD-M Futures'} ·{' '}
                {summary.barsPlayed} bars played
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close replay summary"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Metrics Grid */}
        <div className="p-5 space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#111520] p-4 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-semibold text-slate-500 dark:text-[#848899]">
                Replay Ending Equity
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                ${summary.endingEquityUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-[#848899] tabular-nums">
                Started at ${summary.startingBalanceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>

            <div className="text-right font-mono tabular-nums">
              <div
                className={`text-lg font-bold ${
                  isProfit ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {isProfit ? '+' : '-'}${Math.abs(summary.netPnlUsd).toFixed(2)}
              </div>
              <div
                className={`text-xs font-semibold ${
                  isProfit ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {isProfit ? '+' : ''}
                {summary.netPnlPct.toFixed(2)}% Return
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
            <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#111520] p-3">
              <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                Trades Taken
              </div>
              <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                {summary.totalTrades}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                {summary.closedTrades} closed · {summary.activeTrades} open
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#111520] p-3">
              <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                Win Rate
              </div>
              <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                {summary.wins + summary.losses > 0
                  ? `${summary.winRatePct.toFixed(1)}%`
                  : '--'}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                <span className="text-emerald-600 dark:text-emerald-400">{summary.wins}W</span> ·{' '}
                <span>{summary.breakevens}BE</span> ·{' '}
                <span className="text-rose-600 dark:text-rose-400">{summary.losses}L</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#111520] p-3">
              <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                Profit Factor
              </div>
              <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                {summary.closedTrades > 0 ? summary.profitFactor.toFixed(2) : '--'}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                Realized {summary.realizedPnlUsd >= 0 ? '+' : '-'}$
                {Math.abs(summary.realizedPnlUsd).toFixed(2)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#111520] p-3">
              <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                Est. Fees
              </div>
              <div className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                ${summary.totalFeesUsd.toFixed(2)}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                SL-first intrabar
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-xl bg-slate-100/80 dark:bg-white/[0.04] px-3 py-2 text-[11px] text-slate-600 dark:text-[#9CA3B5]">
            <BarChart3 className="h-3.5 w-3.5 shrink-0 text-[#4B7BFF]" />
            <span>
              Your live Paper Lab wallet and trade history remained 100% isolated and untouched.
            </span>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#121621] px-5 py-3">
          <button
            type="button"
            data-testid="prochart-replay-summary-reset"
            onClick={onResetAndReplay}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.05] px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.1]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>New Replay Cut</span>
          </button>

          <button
            type="button"
            data-testid="prochart-replay-summary-close"
            onClick={onClose}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-4 text-xs font-bold text-white hover:bg-[#3A68EC]"
          >
            <span>Back to Live Market</span>
          </button>
        </div>
      </div>
    </div>
  );
}
