import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Check,
  Copy,
  Download,
  GitBranch,
  History,
  Lock,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import type { MarketMode, TradeStyle } from '../types/market';
import type {
  ImprovedRuleLockKey,
  InverseGeometryMode,
  PaperLabLane,
  StyleAdaptationMode,
} from '../types/learningLab';
import type { UseAdaptivePaperLabReturn } from '../hooks/useAdaptivePaperLab';
import { ALL_TRADE_STYLES } from '../services/adaptiveStrategyLearner';
import { LOSS_CAUSE_META } from '../services/tradePostMortemEngine';
import { formatSignedPct, formatTimeClock } from '../utils/format';
import { CoinIcon } from './CoinIcon';

interface PaperLearningLabProps {
  activeMarketMode: MarketMode;
  adaptive: UseAdaptivePaperLabReturn;
  onSelectLane: (lane: PaperLabLane) => void;
  onSwitchToFutures: () => void;
  onOpenAiOptimizer?: () => void;
}

const STYLE_LOCK_KEYS: Record<TradeStyle, ImprovedRuleLockKey> = {
  SCALP: 'style_SCALP',
  INTRADAY: 'style_INTRADAY',
  BREAKOUT: 'style_BREAKOUT',
  SWING: 'style_SWING',
};

const STYLE_MODES: StyleAdaptationMode[] = ['NORMAL', 'INVERT', 'BLOCK'];

export function PaperLearningLab({
  activeMarketMode,
  adaptive,
  onSelectLane,
  onSwitchToFutures,
  onOpenAiOptimizer,
}: PaperLearningLabProps) {
  const [exportJsonOpen, setExportJsonOpen] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [expandedDiagId, setExpandedDiagId] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const exportedJsonText = useMemo(
    () => (exportJsonOpen ? adaptive.exportImprovedStrategyJson(activeMarketMode) : ''),
    [exportJsonOpen, adaptive, activeMarketMode]
  );

  const handleEvolveNow = () => {
    const res = adaptive.learnAndEvolveNow();
    setStatusFeedback(res.message);
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(exportedJsonText);
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleDownloadJson = () => {
    const json = adaptive.exportImprovedStrategyJson(activeMarketMode);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `improved-strategy-v${adaptive.profile.version}-${activeMarketMode}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const { profile } = adaptive;
  const totalDiagnosed = adaptive.diagnosesList.length;

  return (
    <div
      data-testid="paper-learning-lab-panel"
      className="space-y-4"
    >
      {/* Top Learning Engine Command Header */}
      <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141D] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Brain className="h-5 w-5 text-[#4B7BFF] shrink-0" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                3-Lane Self-Learning Quant Engine
              </h2>
              <span className="font-mono text-xs font-bold text-[#4B7BFF] tabular-nums">
                v{profile.version}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-[#8E94A8]">
              Deterministic post-mortem diagnosis across Normal Lab &amp; Inverse Shadow · minimum 4-trade sample guard prevents overfitting
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenAiOptimizer && (
              <button
                type="button"
                onClick={onOpenAiOptimizer}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-blue-500/40 bg-blue-500/12 px-3 text-xs font-bold text-blue-700 dark:text-[#A5C0FF] hover:bg-blue-500/20 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>AI Optimize</span>
              </button>
            )}
            {/* Auto-Evolve Toggle + Cadence */}
            <div className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#161A26] px-2.5 text-xs">
              <button
                type="button"
                data-testid="learning-auto-evolve-toggle"
                onClick={() => adaptive.setAutoEvolveEnabled(!adaptive.autoEvolveEnabled)}
                className={`font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  adaptive.autoEvolveEnabled
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-[#848899]'
                }`}
              >
                Auto-Evolve: {adaptive.autoEvolveEnabled ? 'ON' : 'OFF'}
              </button>
              <span className="text-slate-300 dark:text-white/15">·</span>
              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-[#9CA3B5]">
                <span className="whitespace-nowrap">Every</span>
                <select
                  aria-label="Auto-evolve trade cadence"
                  value={adaptive.evolveEveryNTrades}
                  onChange={(e) => adaptive.setEvolveEveryNTrades(Number(e.target.value))}
                  className="rounded border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1017] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-900 dark:text-white"
                >
                  <option value={3}>3t</option>
                  <option value={5}>5t</option>
                  <option value={10}>10t</option>
                </select>
              </label>
            </div>

            <button
              type="button"
              data-testid="learning-evolve-now-btn"
              onClick={handleEvolveNow}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#4B7BFF] px-3.5 text-xs font-bold text-white hover:bg-[#3A68EB] whitespace-nowrap shrink-0 transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Learn &amp; Evolve Now</span>
            </button>

            <button
              type="button"
              data-testid="learning-export-json-btn"
              onClick={() => setExportJsonOpen((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-3 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.08] whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export StrategyConfig JSON</span>
            </button>

            <button
              type="button"
              data-testid="learning-reset-btn"
              onClick={adaptive.resetLearningLab}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Learning</span>
            </button>
          </div>
        </div>

        {statusFeedback && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-blue-800 dark:text-[#B5CBFF]">
            <span>{statusFeedback}</span>
            <button
              type="button"
              onClick={() => setStatusFeedback(null)}
              aria-label="Dismiss status message"
              className="text-blue-700 dark:text-[#B5CBFF] hover:opacity-80"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Export StrategyConfig v1.0 JSON Preview Drawer */}
        {exportJsonOpen && (
          <div
            data-testid="learning-export-json-drawer"
            className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0D1017] p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                StrategyConfig v1.0 Export · Improved Strategy v{profile.version} ({activeMarketMode.toUpperCase()})
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.05] px-2.5 text-xs font-semibold text-slate-700 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.1] whitespace-nowrap"
                >
                  {copiedJson ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedJson ? 'Copied' : 'Copy JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#4B7BFF] px-2.5 text-xs font-semibold text-white hover:bg-[#3A68EB] whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download .json</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExportJsonOpen(false)}
                  aria-label="Close export preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-white/[0.08] text-slate-500 dark:text-[#8E94A8] hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <pre className="max-h-56 overflow-auto rounded-lg border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#090B11] p-3 font-mono text-[11px] leading-relaxed text-slate-800 dark:text-[#C8D0E4]">
              {exportedJsonText}
            </pre>
          </div>
        )}
      </div>

      {/* 3-WAY LIVE COMPARISON SCORECARD */}
      <div
        data-testid="learning-comparison-scorecard"
        className="grid grid-cols-1 lg:grid-cols-3 gap-3"
      >
        {adaptive.comparisonMetrics.map((m) => {
          const isWinner = adaptive.winningLane === m.lane;
          const pnlUp = m.netPnlUsd >= 0;

          return (
            <div
              key={m.lane}
              data-testid={`learning-scorecard-${m.lane}`}
              className={`rounded-2xl border p-4 bg-white dark:bg-[#11141D] flex flex-col justify-between gap-3 ${
                isWinner
                  ? 'border-emerald-500/60 dark:border-emerald-400/50'
                  : 'border-slate-200 dark:border-white/[0.08]'
              }`}
            >
              <div className="space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[13.5px] font-bold text-slate-900 dark:text-white leading-snug">
                      {m.label}
                    </h3>

                    <button
                      type="button"
                      onClick={() => onSelectLane(m.lane)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] px-2 text-[11px] font-semibold text-slate-700 dark:text-[#D6DAE6] hover:border-[#4B7BFF]/50 hover:text-[#4B7BFF] whitespace-nowrap shrink-0"
                    >
                      <span>Open</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-[#848899]">
                    <span>{m.subtitle}</span>
                    {isWinner && (
                      <>
                        <span className="text-slate-300 dark:text-white/20">·</span>
                        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                          LEADING
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {!m.isAvailableInCurrentMode ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2 text-xs text-amber-900 dark:text-amber-200">
                    <p>
                      Inverse Shadow operates on USD-M Futures where bi-directional Long/Short execution is valid.
                    </p>
                    <button
                      type="button"
                      onClick={onSwitchToFutures}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-purple-600 px-3 text-xs font-bold text-white hover:bg-purple-700 whitespace-nowrap"
                    >
                      <span>Switch to USD-M Futures</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-baseline justify-between gap-2 border-y border-slate-100 dark:border-white/[0.06] py-2.5 font-mono tabular-nums">
                      <div>
                        <div className="font-sans text-[10.5px] font-semibold text-slate-500 dark:text-[#848899]">
                          Equity
                        </div>
                        <div className="text-xl font-bold text-slate-900 dark:text-white">
                          ${m.equityUsd.toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-sans text-[10.5px] font-semibold text-slate-500 dark:text-[#848899]">
                          Net PnL
                        </div>
                        <div
                          className={`text-sm font-bold ${
                            pnlUp
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {pnlUp ? '+' : '-'}${Math.abs(m.netPnlUsd).toFixed(2)}{' '}
                          <span className="text-[11px]">({formatSignedPct(m.netPnlPct)})</span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs font-mono tabular-nums">
                      <div className="flex items-center justify-between">
                        <span className="font-sans text-slate-500 dark:text-[#848899]">Win Rate</span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {m.wins + m.losses > 0 ? `${m.winRatePct.toFixed(1)}%` : '--'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="font-sans text-slate-500 dark:text-[#848899]">Profit Factor</span>
                        <span className="font-bold text-slate-900 dark:text-white">
                          {m.closedTrades > 0 ? m.profitFactor.toFixed(2) : '--'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="font-sans text-slate-500 dark:text-[#848899]">Max DD</span>
                        <span className="font-bold text-rose-600 dark:text-rose-400">
                          {m.maxDrawdownPct.toFixed(2)}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="font-sans text-slate-500 dark:text-[#848899]">Trades</span>
                        <span className="font-semibold text-slate-800 dark:text-[#D6DAE6]">
                          {m.closedTrades}C · {m.activeTrades}A
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {m.isAvailableInCurrentMode && (
                <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-500 dark:text-[#848899]">
                  <span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{m.wins}W</span> ·{' '}
                    <span>{m.breakevens}BE</span> ·{' '}
                    <span className="text-rose-600 dark:text-rose-400 font-semibold">{m.losses}L</span>
                  </span>
                  <span>
                    Float {m.unrealizedPnlUsd >= 0 ? '+' : '-'}${Math.abs(m.unrealizedPnlUsd).toFixed(2)}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* INVERSE SHADOW GEOMETRY CONTROL BAR */}
      <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141D] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-xs font-bold text-slate-900 dark:text-white">
            Futures Inverse Shadow Mirror Configuration
          </div>
          <div className="text-[11px] text-slate-500 dark:text-[#848899]">
            Every Normal USD-M Futures trade automatically opens a mirrored opposite position in the isolated Inverse wallet.
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="inverse-mirror-toggle"
            onClick={() => adaptive.setInverseEnabled(!adaptive.inverseEnabled)}
            className={`h-8 rounded-lg border px-3 text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
              adaptive.inverseEnabled
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#8E94A8]'
            }`}
          >
            Mirroring: {adaptive.inverseEnabled ? 'ACTIVE' : 'PAUSED'}
          </button>

          <div
            role="group"
            aria-label="Inverse Shadow Geometry Mode"
            className="inline-flex rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-[#0D1017] p-0.5"
          >
            {(
              [
                { id: 'symmetric_rr', label: 'Symmetric R:R Mirror' },
                { id: 'exact_swapped', label: 'Exact Swapped Levels' },
              ] as Array<{ id: InverseGeometryMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`inverse-geometry-${opt.id}`}
                onClick={() => adaptive.setInverseGeometry(opt.id)}
                className={`h-7 rounded-md px-2.5 text-[11px] font-bold whitespace-nowrap transition-colors ${
                  adaptive.inverseGeometry === opt.id
                    ? 'bg-white dark:bg-[#1E2434] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-[#8E94A8] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* MAIN 2-COLUMN ANALYTICS: WHY TRADES LOST + ACTIVE IMPROVED RULES */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LEFT: WHY TRADES LOST BREAKDOWN */}
        <div
          data-testid="learning-loss-breakdown"
          className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141D] p-4 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Why Trades Lost (Post-Mortem)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-[#848899]">
                MFE/MAE excursion &amp; market-context root causes
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-slate-600 dark:text-[#9CA3B5] tabular-nums">
              {totalDiagnosed} diagnosed
            </span>
          </div>

          {totalDiagnosed === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] p-6 text-center space-y-1.5">
              <AlertTriangle className="h-5 w-5 mx-auto text-slate-400 dark:text-[#6E7488]" />
              <div className="text-xs font-semibold text-slate-700 dark:text-[#C8CDDC]">
                No losing trades diagnosed yet
              </div>
              <p className="text-[11px] text-slate-500 dark:text-[#848899]">
                When any Paper Lab trade closes at a loss, its MFE/MAE excursion, ADX, BTC alignment, volume, and paired Inverse outcome are automatically analyzed here.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {adaptive.lossCauseBreakdown.map((item) => (
                <div key={item.tag} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-[#E2E6F0] truncate">
                      {item.label}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-[#9CA3B5] shrink-0">
                      {item.count} ({item.pctOfLosses.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.06]">
                    <div
                      className={`h-full rounded-full transition-all ${
                        item.pctOfLosses >= 35
                          ? 'bg-rose-500'
                          : item.pctOfLosses > 25
                            ? 'bg-amber-500'
                            : 'bg-[#4B7BFF]'
                      }`}
                      style={{ width: `${Math.min(100, item.pctOfLosses)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Recent Diagnosed Losses Feed */}
          {adaptive.diagnosesList.length > 0 && (
            <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#848899]">
                Recent Loss Post-Mortems
              </div>
              <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                {adaptive.diagnosesList.slice(0, 8).map((diag) => {
                  const isOpen = expandedDiagId === diag.tradeId;
                  return (
                    <div
                      key={diag.tradeId}
                      className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#151925] p-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDiagId(isOpen ? null : diag.tradeId)
                        }
                        className="w-full flex items-center justify-between gap-2 text-left"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <CoinIcon symbol={diag.symbol} size={18} />
                          <span className="font-bold text-slate-900 dark:text-white truncate">
                            {diag.baseAsset} {diag.side}
                          </span>
                          <span className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold truncate">
                            {LOSS_CAUSE_META[diag.primaryCause].shortLabel}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] font-bold text-rose-600 dark:text-rose-400 tabular-nums shrink-0">
                          -${Math.abs(diag.netPnlUsd).toFixed(2)}
                        </span>
                      </button>

                      {isOpen && (
                        <div className="mt-2 pt-2 border-t border-slate-200 dark:border-white/[0.06] space-y-1.5 text-[11px] text-slate-600 dark:text-[#A5ACBE]">
                          <div className="font-mono tabular-nums text-slate-700 dark:text-[#D6DAE6]">
                            MFE +{diag.mfeR.toFixed(2)}R (+{diag.mfePct.toFixed(2)}%) · MAE -{diag.maeR.toFixed(2)}R (-{diag.maePct.toFixed(2)}%)
                          </div>
                          <p className="leading-relaxed">{diag.explanation}</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT: ACTIVE IMPROVED STRATEGY RULES CARD (vX) */}
        <div
          data-testid="learning-rules-card"
          className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141D] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Active Improved Strategy Rules (v{profile.version})
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-[#848899]">
                Lock any rule to freeze it from automatic evolution, or override manually anytime
              </p>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#848899] tabular-nums">
              Updated {formatTimeClock(profile.updatedAt)}
            </span>
          </div>

          {/* Per-Style Direction Modes */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#848899]">
              Per-Style Execution Modes
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ALL_TRADE_STYLES.map((style) => {
                const lockKey = STYLE_LOCK_KEYS[style];
                const isLocked = Boolean(profile.lockedRules[lockKey]);
                const currentMode = profile.styleModes[style];

                return (
                  <div
                    key={style}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#151925] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                        {style}
                      </span>
                      <button
                        type="button"
                        onClick={() => adaptive.toggleRuleLock(lockKey)}
                        title={isLocked ? 'Unlock rule for auto-evolution' : 'Lock rule against auto-evolution'}
                        aria-label={`${isLocked ? 'Unlock' : 'Lock'} ${style} style mode`}
                        className={`p-1 rounded transition-colors ${
                          isLocked
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-400 dark:text-[#6E7488] hover:text-slate-700 dark:hover:text-white'
                        }`}
                      >
                        {isLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-0.5 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0D1017] p-0.5">
                      {STYLE_MODES.map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          data-testid={`rule-style-${style}-${mode}`}
                          onClick={() =>
                            adaptive.updateProfileManual({
                              styleModes: { ...profile.styleModes, [style]: mode },
                            })
                          }
                          className={`py-1 rounded-md font-mono text-[10px] font-bold whitespace-nowrap transition-colors ${
                            currentMode === mode
                              ? mode === 'INVERT'
                                ? 'bg-purple-600 text-white'
                                : mode === 'BLOCK'
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-emerald-600 text-white'
                              : 'text-slate-500 dark:text-[#8E94A8] hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Calibrated Risk & Filter Parameters */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#848899]">
              SL/TP Calibration &amp; Market Filters
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {/* SL Multiplier */}
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#151925] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-[#9CA3B5]">
                    SL Buffer
                  </span>
                  <button
                    type="button"
                    data-testid="lock-rule-slMultiplier"
                    onClick={() => adaptive.toggleRuleLock('slMultiplier')}
                    aria-label="Toggle SL Buffer lock"
                    className={
                      profile.lockedRules.slMultiplier
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-400 dark:text-[#6E7488] hover:text-slate-700 dark:hover:text-white'
                    }
                  >
                    {profile.lockedRules.slMultiplier ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {profile.slMultiplier.toFixed(2)}×
                  </span>
                  <select
                    aria-label="SL Buffer Multiplier"
                    value={profile.slMultiplier}
                    onChange={(e) =>
                      adaptive.updateProfileManual({ slMultiplier: Number(e.target.value) })
                    }
                    className="rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1017] px-2 py-1 font-mono text-[11px] text-slate-900 dark:text-white"
                  >
                    <option value={1}>1.00×</option>
                    <option value={1.2}>1.20×</option>
                    <option value={1.35}>1.35×</option>
                    <option value={1.5}>1.50×</option>
                  </select>
                </div>
              </div>

              {/* Early Breakeven & TP1 */}
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#151925] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-[#9CA3B5]">
                    Early BE &amp; TP1
                  </span>
                  <button
                    type="button"
                    data-testid="lock-rule-earlyBreakeven"
                    onClick={() => adaptive.toggleRuleLock('earlyBreakeven')}
                    aria-label="Toggle Early Breakeven lock"
                    className={
                      profile.lockedRules.earlyBreakeven
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-400 dark:text-[#6E7488] hover:text-slate-700 dark:hover:text-white'
                    }
                  >
                    {profile.lockedRules.earlyBreakeven ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                    {profile.earlyBreakevenEnabled ? `+${profile.earlyBreakevenTriggerR}R` : 'OFF'} · {profile.tp1Ratio.toFixed(1)}R
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      adaptive.updateProfileManual({
                        earlyBreakevenEnabled: !profile.earlyBreakevenEnabled,
                        tp1Ratio: !profile.earlyBreakevenEnabled ? 1.2 : 1.5,
                      })
                    }
                    className={`rounded-md px-2 py-1 font-mono text-[10px] font-bold ${
                      profile.earlyBreakevenEnabled
                        ? 'bg-emerald-600 text-white'
                        : 'border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1017] text-slate-600 dark:text-[#9CA3B5]'
                    }`}
                  >
                    {profile.earlyBreakevenEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              {/* Min ADX */}
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#151925] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-[#9CA3B5]">
                    Min ADX Floor
                  </span>
                  <button
                    type="button"
                    onClick={() => adaptive.toggleRuleLock('minAdx')}
                    aria-label="Toggle Min ADX lock"
                    className={
                      profile.lockedRules.minAdx
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-400 dark:text-[#6E7488] hover:text-slate-700 dark:hover:text-white'
                    }
                  >
                    {profile.lockedRules.minAdx ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {profile.minAdx}
                  </span>
                  <select
                    aria-label="Min ADX Floor"
                    value={profile.minAdx}
                    onChange={(e) =>
                      adaptive.updateProfileManual({ minAdx: Number(e.target.value) })
                    }
                    className="rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1017] px-2 py-1 font-mono text-[11px] text-slate-900 dark:text-white"
                  >
                    <option value={18}>18</option>
                    <option value={20}>20</option>
                    <option value={24}>24</option>
                    <option value={28}>28</option>
                  </select>
                </div>
              </div>

              {/* Min Confluence Score */}
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#151925] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-[#9CA3B5]">
                    Min Confluence
                  </span>
                  <button
                    type="button"
                    onClick={() => adaptive.toggleRuleLock('minConfluenceScore')}
                    aria-label="Toggle Min Confluence lock"
                    className={
                      profile.lockedRules.minConfluenceScore
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-400 dark:text-[#6E7488] hover:text-slate-700 dark:hover:text-white'
                    }
                  >
                    {profile.lockedRules.minConfluenceScore ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {profile.minConfluenceScore}%
                  </span>
                  <select
                    aria-label="Min Confluence Score"
                    value={profile.minConfluenceScore}
                    onChange={(e) =>
                      adaptive.updateProfileManual({
                        minConfluenceScore: Number(e.target.value),
                      })
                    }
                    className="rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1017] px-2 py-1 font-mono text-[11px] text-slate-900 dark:text-white"
                  >
                    <option value={70}>70%</option>
                    <option value={75}>75%</option>
                    <option value={82}>82%</option>
                    <option value={86}>86%</option>
                  </select>
                </div>
              </div>

              {/* BTC Tailwind Lock */}
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#151925] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-[#9CA3B5]">
                    BTC Tailwind Lock
                  </span>
                  <button
                    type="button"
                    onClick={() => adaptive.toggleRuleLock('requireBtcTailwind')}
                    aria-label="Toggle BTC Tailwind Lock freeze"
                    className={
                      profile.lockedRules.requireBtcTailwind
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-400 dark:text-[#6E7488] hover:text-slate-700 dark:hover:text-white'
                    }
                  >
                    {profile.lockedRules.requireBtcTailwind ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                    {profile.requireBtcTailwind ? 'REQUIRED' : 'OFF'}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      adaptive.updateProfileManual({
                        requireBtcTailwind: !profile.requireBtcTailwind,
                      })
                    }
                    className={`rounded-md px-2 py-1 font-mono text-[10px] font-bold ${
                      profile.requireBtcTailwind
                        ? 'bg-emerald-600 text-white'
                        : 'border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1017] text-slate-600 dark:text-[#9CA3B5]'
                    }`}
                  >
                    {profile.requireBtcTailwind ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              {/* Min Volume Ratio */}
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#151925] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-[#9CA3B5]">
                    Min Volume Ratio
                  </span>
                  <button
                    type="button"
                    onClick={() => adaptive.toggleRuleLock('minVolumeRatio')}
                    aria-label="Toggle Min Volume Ratio lock"
                    className={
                      profile.lockedRules.minVolumeRatio
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-400 dark:text-[#6E7488] hover:text-slate-700 dark:hover:text-white'
                    }
                  >
                    {profile.lockedRules.minVolumeRatio ? (
                      <Lock className="h-3.5 w-3.5" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {profile.minVolumeRatio.toFixed(1)}×
                  </span>
                  <select
                    aria-label="Min Volume Ratio"
                    value={profile.minVolumeRatio}
                    onChange={(e) =>
                      adaptive.updateProfileManual({
                        minVolumeRatio: Number(e.target.value),
                      })
                    }
                    className="rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1017] px-2 py-1 font-mono text-[11px] text-slate-900 dark:text-white"
                  >
                    <option value={1.0}>1.0×</option>
                    <option value={1.2}>1.2×</option>
                    <option value={1.4}>1.4×</option>
                    <option value={1.6}>1.6×</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Quarantined Symbols */}
          <div className="pt-2 border-t border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0" />
              <span className="font-semibold text-slate-700 dark:text-[#D6DAE6]">
                Quarantined Coins
              </span>
              <span className="text-[11px] text-slate-500 dark:text-[#848899]">
                (auto-muted after 3+ consecutive losses in last 5 trades)
              </span>
            </div>

            {profile.mutedSymbols.length === 0 ? (
              <span className="font-mono text-[11px] text-slate-500 dark:text-[#848899]">
                None muted
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {profile.mutedSymbols.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => adaptive.unmuteSymbol(sym)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 font-mono text-[11px] font-bold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20"
                  >
                    <span>{sym.replace(/USDT$/, '')}</span>
                    <span className="font-sans text-[10px] underline">Unmute</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* BOTTOM AUDIT ROW: EVOLUTION HISTORY LOG + SIGNAL GATE FEED */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* EVOLUTION HISTORY LOG */}
        <div
          data-testid="learning-evolution-log"
          className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141D] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[#4B7BFF]" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Evolution Changelog
              </h3>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#848899] tabular-nums">
              {adaptive.evolutionHistory.length} versions
            </span>
          </div>

          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-0.5">
            {adaptive.evolutionHistory.map((entry) => {
              const isCurrent =
                entry.toVersion === profile.version &&
                entry.id === adaptive.evolutionHistory[0]?.id;

              return (
                <div
                  key={entry.id}
                  className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#151925] p-3 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                      <GitBranch className="h-3.5 w-3.5 text-[#4B7BFF]" />
                      <span className="font-bold text-slate-900 dark:text-white">
                        v{entry.fromVersion} → v{entry.toVersion}
                      </span>
                      <span className="text-[10.5px] font-semibold text-slate-500 dark:text-[#8E94A8]">
                        {entry.trigger} · {formatTimeClock(entry.timestamp)}
                      </span>
                    </div>

                    {!isCurrent && (
                      <button
                        type="button"
                        data-testid={`rollback-version-${entry.toVersion}`}
                        onClick={() => adaptive.rollbackToVersion(entry.toVersion)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-2 text-[11px] font-semibold text-slate-700 dark:text-[#D6DAE6] hover:border-[#4B7BFF]/50 hover:text-[#4B7BFF] whitespace-nowrap"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Rollback v{entry.toVersion}</span>
                      </button>
                    )}
                  </div>

                  <div className="text-xs font-semibold text-slate-800 dark:text-[#E2E6F0]">
                    {entry.summary}
                  </div>

                  <ul className="space-y-1 text-[11px] text-slate-600 dark:text-[#9CA3B5] list-disc list-inside">
                    {entry.changes.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>

        {/* IMPROVED SIGNAL GATE DECISION AUDIT */}
        <div
          data-testid="learning-signal-decisions"
          className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141D] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Improved Strategy Signal Gate Log
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-[#848899]">
                Live audit of why incoming setups were Accepted, Inverted, or Blocked
              </p>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#848899] tabular-nums">
              {adaptive.signalDecisions.length} logged
            </span>
          </div>

          {adaptive.signalDecisions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] p-6 text-center text-xs text-slate-500 dark:text-[#848899]">
              Incoming Paper Lab signals will be evaluated through Improved Strategy v{profile.version} and logged here with exact acceptance or rejection reasons.
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
              {adaptive.signalDecisions.slice(0, 20).map((dec) => (
                <div
                  key={dec.id}
                  className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#151925] p-2.5 space-y-1 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      <CoinIcon symbol={dec.symbol} size={18} />
                      <span className="font-sans font-bold text-slate-900 dark:text-white">
                        {dec.baseAsset}/USDT
                      </span>
                      <span className="text-[10.5px] text-slate-500 dark:text-[#848899]">
                        {dec.style} · {dec.originalDirection}
                        {dec.finalDirection && dec.finalDirection !== dec.originalDirection
                          ? ` → ${dec.finalDirection}`
                          : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums">
                      <span
                        className={`font-bold ${
                          dec.action === 'ACCEPTED'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : dec.action === 'INVERTED'
                              ? 'text-purple-600 dark:text-purple-300'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {dec.action}
                      </span>
                      <span className="text-slate-400 dark:text-[#6E7488]">
                        v{dec.profileVersion} · {formatTimeClock(dec.timestamp)}
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-[#9CA3B5]">
                    {dec.reasons.join(' ')}
                    {dec.appliedAdjustments.length > 0 && (
                      <span className="ml-1 font-mono text-slate-700 dark:text-[#CBD3E6]">
                        [{dec.appliedAdjustments.join(' · ')}]
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
