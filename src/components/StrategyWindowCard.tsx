import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  ChevronDown,
  ChevronUp,
  Edit3,
  FileJson,
  FlaskConical,
  History,
  Layers,
  ListChecks,
  Power,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Terminal,
  Wallet,
} from 'lucide-react';
import type {
  FullTradeSignal,
  MoneyManagementPlan,
  MoneyPlanId,
} from '../types/market';
import type { StrategyConfig, StrategyWindowInstance } from '../types/strategy';
import { isActiveTradeStatus, isTerminalTradeStatus } from '../utils/paperTradingEngine';
import { formatPrice, formatSignedPct, formatTimeClock, stripUsdt } from '../utils/format';
import { CoinIcon } from './CoinIcon';
import { TriggerAuditCollapsible } from './TriggerAuditCollapsible';

interface StrategyWindowCardProps {
  instance: StrategyWindowInstance;
  expanded: boolean;
  onToggleExpand: () => void;
  allMoneyPlans?: MoneyManagementPlan[];
  globalActivePlan?: MoneyManagementPlan | null;
  onAttachMoneyPlan?: (strategyId: string, planId: MoneyPlanId | null) => void;
  onToggleStatus: (windowId: string) => void;
  onScanNow: (windowId: string) => void;
  onRunBacktest?: (windowId: string) => void;
  onResetLedger: (windowId: string) => void;
  onCloseTrade: (windowId: string, tradeId: string) => void;
  onRemoveWindow: (windowId: string) => void;
  onEditStrategy: (strategy: StrategyConfig) => void;
  onExportStrategy: (strategy: StrategyConfig) => void;
  onViewSignalOnChart: (signal: FullTradeSignal) => void;
  onExecuteSignalLive?: (signal: FullTradeSignal) => void;
  onAiOptimize?: (strategyId: string) => void;
}

function MiniEquitySparkline({
  points,
  baseline,
}: {
  points: number[];
  baseline: number;
}) {
  const width = 220;
  const height = 44;
  const pad = 4;

  const series = points.length >= 2 ? points : [baseline, points[0] ?? baseline];
  const minVal = Math.min(baseline * 0.995, ...series);
  const maxVal = Math.max(baseline * 1.005, ...series);
  const span = Math.max(1e-6, maxVal - minVal);

  const path = series
    .map((val, idx) => {
      const x = pad + (idx / Math.max(1, series.length - 1)) * (width - pad * 2);
      const y = pad + ((maxVal - val) / span) * (height - pad * 2);
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  const lastVal = series[series.length - 1] ?? baseline;
  const positive = lastVal >= baseline;
  const baseY = pad + ((maxVal - baseline) / span) * (height - pad * 2);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-11 w-full max-w-[230px]"
      aria-label="Mini live sub-wallet equity curve"
    >
      <line
        x1={pad}
        y1={baseY}
        x2={width - pad}
        y2={baseY}
        stroke="currentColor"
        strokeOpacity="0.2"
        strokeDasharray="3 3"
        strokeWidth="1"
      />
      <path
        d={path}
        fill="none"
        stroke={positive ? '#10B981' : '#F43F5E'}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function StrategyWindowCard({
  instance,
  expanded,
  onToggleExpand,
  allMoneyPlans = [],
  globalActivePlan = null,
  onAttachMoneyPlan,
  onToggleStatus,
  onScanNow,
  onRunBacktest,
  onResetLedger,
  onCloseTrade,
  onRemoveWindow,
  onEditStrategy,
  onExportStrategy,
  onViewSignalOnChart,
  onExecuteSignalLive,
  onAiOptimize,
}: StrategyWindowCardProps) {
  const [detailTab, setDetailTab] = useState<
    'positions' | 'history' | 'console' | 'rules' | 'backtest'
  >('positions');

  const {
    strategy,
    status,
    stats,
    trades,
    emittedSignals,
    equityHistory,
    logs,
    liveRuleMatrix,
    lastBacktest,
    backtestRunning,
    scanCount,
    lastEvaluatedAt,
  } = instance;

  const isSpot = strategy.marketMode === 'spot';
  const isRunning = status === 'RUNNING';
  const netPnlUsd = stats.realizedPnlUsd + stats.unrealizedPnlUsd;
  const netPnlPct = (netPnlUsd / Math.max(1, instance.settings.startingBalance)) * 100;

  const openTrades = useMemo(
    () => trades.filter((t) => !isTerminalTradeStatus(t.status)),
    [trades]
  );
  const closedTrades = useMemo(
    () => trades.filter((t) => isTerminalTradeStatus(t.status)),
    [trades]
  );

  const ruleMatrixRows = useMemo(() => {
    const entries = Object.values(liveRuleMatrix ?? {});
    return entries.sort((a, b) => {
      const aScore = (a.status === 'TRIGGERED' ? 10 : 0) + Math.max(
        a.longTotal > 0 ? a.longMet / a.longTotal : 0,
        !isSpot && a.shortTotal > 0 ? a.shortMet / a.shortTotal : 0
      );
      const bScore = (b.status === 'TRIGGERED' ? 10 : 0) + Math.max(
        b.longTotal > 0 ? b.longMet / b.longTotal : 0,
        !isSpot && b.shortTotal > 0 ? b.shortMet / b.shortTotal : 0
      );
      if (bScore !== aScore) return bScore - aScore;
      return a.symbol.localeCompare(b.symbol);
    });
  }, [liveRuleMatrix, isSpot]);

  const primarySymbol = strategy.symbols[0] || 'BTCUSDT';

  const effectivePlan = useMemo(() => {
    if (strategy.attachedMoneyPlanId) {
      return allMoneyPlans.find((p) => p.id === strategy.attachedMoneyPlanId) ?? globalActivePlan;
    }
    return globalActivePlan;
  }, [strategy.attachedMoneyPlanId, allMoneyPlans, globalActivePlan]);

  return (
    <article
      data-testid="strategy-window-card"
      className={`glass-surface rounded-2xl border transition-all ${
        isRunning
          ? 'border-emerald-500/35 dark:border-emerald-400/25'
          : 'border-slate-200 dark:border-white/[0.07]'
      }`}
    >
      {/* COMPACT STATUS BAR (Default Sleek Horizontal Row on Desktop/Tablet, Clean Compact Card on Mobile) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-4 py-3">
        {/* Left Identity Cluster */}
        <div
          className="flex items-center gap-3 min-w-0 cursor-pointer"
          onClick={onToggleExpand}
        >
          {/* Live Status Pulse Indicator */}
          <span
            title={isRunning ? 'Running in Arena' : 'Paused in Arena'}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[10px] font-bold shrink-0 ${
              isRunning
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isRunning ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
              }`}
            />
            {status}
          </span>

          <CoinIcon symbol={primarySymbol} size={26} />

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate max-w-[220px] sm:max-w-[280px]">
                {strategy.name}
              </h3>

              <span
                className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase shrink-0 ${
                  isSpot
                    ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'border-purple-500/40 bg-purple-500/12 text-purple-700 dark:text-[#E5B3FF]'
                }`}
              >
                {isSpot ? 'SPOT · 1x' : `FUTURES · ${instance.settings.leverage}x`}
              </span>

              <span className="rounded-md border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 dark:text-[#C8CDDC] shrink-0">
                {strategy.timeframe}
              </span>

              {effectivePlan && (
                <span className="hidden xl:inline-flex items-center gap-1 rounded-md border border-blue-500/25 bg-blue-500/10 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-blue-700 dark:text-[#A5C0FF]">
                  <Wallet className="h-2.5 w-2.5" />
                  {strategy.attachedMoneyPlanId ? effectivePlan.code : `Global (${effectivePlan.code})`}
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#848899] truncate">
              {strategy.universeMode === 'SINGLE_PAIR'
                ? primarySymbol
                : `${strategy.universeMode.replace('_', ' ')} (${strategy.symbols.slice(0, 3).join(', ')})`}
            </div>
          </div>
        </div>

        {/* Center / Right Live Telemetry Strip + Controls */}
        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 sm:gap-4">
          <div
            className="grid grid-cols-3 sm:grid-cols-5 gap-3 sm:gap-4 font-mono tabular-nums cursor-pointer"
            onClick={onToggleExpand}
          >
            {/* Live Net PnL ($ & %) */}
            <div>
              <span className="block font-sans text-[9.5px] font-semibold text-slate-500 dark:text-[#7D8294]">
                Net PnL
              </span>
              <span
                className={`text-xs font-extrabold ${
                  netPnlUsd >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {netPnlUsd >= 0 ? '+' : '-'}${Math.abs(netPnlUsd).toFixed(2)}{' '}
                <span className="text-[10px] font-semibold">
                  ({formatSignedPct(netPnlPct, 2)})
                </span>
              </span>
            </div>

            {/* Unrealized Floating PnL */}
            <div>
              <span className="block font-sans text-[9.5px] font-semibold text-slate-500 dark:text-[#7D8294]">
                Floating PnL
              </span>
              <span
                className={`text-xs font-bold ${
                  stats.unrealizedPnlUsd >= 0
                    ? 'text-emerald-600 dark:text-emerald-300'
                    : 'text-rose-600 dark:text-rose-300'
                }`}
              >
                {stats.unrealizedPnlUsd >= 0 ? '+' : '-'}$
                {Math.abs(stats.unrealizedPnlUsd).toFixed(2)}
              </span>
            </div>

            {/* Win Rate % */}
            <div className="hidden sm:block">
              <span className="block font-sans text-[9.5px] font-semibold text-slate-500 dark:text-[#7D8294]">
                Win Rate
              </span>
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                {stats.closedCount > 0 ? `${stats.winRatePct.toFixed(0)}%` : '--'}{' '}
                <span className="text-[10px] text-slate-500 dark:text-[#7D8294]">
                  ({stats.wins}W/{stats.losses}L)
                </span>
              </span>
            </div>

            {/* Active / Pending Trades */}
            <div>
              <span className="block font-sans text-[9.5px] font-semibold text-slate-500 dark:text-[#7D8294]">
                Open / Pend
              </span>
              <span className="text-xs font-bold text-blue-700 dark:text-[#9EB8FF]">
                {openTrades.length} active
              </span>
            </div>

            {/* Sub-Wallet Equity */}
            <div className="hidden sm:block">
              <span className="block font-sans text-[9.5px] font-semibold text-slate-500 dark:text-[#7D8294]">
                Sub-Wallet
              </span>
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                ${stats.equityUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {/* Inline ON/OFF Switch + Expand Chevron */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={isRunning}
              aria-label={`Toggle ${strategy.name} ${isRunning ? 'off' : 'on'}`}
              onClick={() => onToggleStatus(instance.windowId)}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1 font-mono text-[11px] font-bold transition-all ${
                isRunning
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:text-emerald-200 hover:bg-emerald-500/25'
                  : 'border-slate-300 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  isRunning ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
              />
              <span>{isRunning ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleExpand}
              aria-expanded={expanded}
              aria-label={expanded ? `Collapse ${strategy.name}` : `Expand ${strategy.name}`}
              data-testid={`expand-strategy-${strategy.id}`}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-700 dark:text-[#C8CDDC] hover:bg-slate-100 dark:hover:bg-white/[0.1]"
            >
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* EXPANDABLE DETAIL WORKSPACE */}
      {expanded && (
        <div
          data-testid="strategy-expanded-panel"
          className="border-t border-slate-200 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#0E1017]/80 px-4 py-4 space-y-4 rounded-b-2xl"
        >
          {/* Top Action & Equity Sparkline Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#13161F] p-3">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#7D8294]">
                  Live Sub-Wallet Equity Curve
                </span>
                <div className="text-slate-600 dark:text-[#848899]">
                  <MiniEquitySparkline
                    points={equityHistory}
                    baseline={instance.settings.startingBalance}
                  />
                </div>
              </div>

              {/* Per-Strategy Attached Money Management Plan Selector */}
              {allMoneyPlans.length > 0 && onAttachMoneyPlan && (
                <label className="block space-y-1">
                  <span className="block text-[10.5px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
                    Attached Money Management Plan
                  </span>
                  <select
                    aria-label={`Attached Money Management Plan for ${strategy.name}`}
                    value={strategy.attachedMoneyPlanId ?? ''}
                    onChange={(e) =>
                      onAttachMoneyPlan(strategy.id, e.target.value ? e.target.value : null)
                    }
                    className="h-9 rounded-lg border border-blue-500/35 bg-slate-50 dark:bg-[#0E1017] px-2.5 text-xs font-semibold text-slate-900 dark:text-white"
                  >
                    <option value="">
                      Global Active Plan ({globalActivePlan?.code ?? 'Default'} ·{' '}
                      {globalActivePlan?.name ?? 'Synced'})
                    </option>
                    {allMoneyPlans.map((plan) => (
                      <option key={plan.id} value={plan.id}>
                        {plan.code} — {plan.name} ({plan.tpTargets?.length ?? 3} TPs ·{' '}
                        {plan.riskSizingMode === 'FIXED_USD'
                          ? `$${plan.fixedRiskUsd ?? 100}`
                          : `${plan.riskPerTradePct}%`}
                        )
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {/* Action Toolbar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onScanNow(instance.windowId)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.1]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Scan Now</span>
              </button>

              {onRunBacktest && (
                <button
                  type="button"
                  disabled={backtestRunning}
                  onClick={() => {
                    setDetailTab('backtest');
                    onRunBacktest(instance.windowId);
                  }}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-purple-500/35 bg-purple-500/12 px-2.5 py-1 text-xs font-semibold text-purple-700 dark:text-[#E5B3FF] hover:bg-purple-500/20 disabled:opacity-50"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  <span>{backtestRunning ? 'Running...' : '200-Bar Backtest'}</span>
                </button>
              )}

              {onAiOptimize && (
                <button
                  type="button"
                  onClick={() => onAiOptimize(strategy.id)}
                  data-testid="strategy-ai-optimize-btn"
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/12 px-2.5 py-1 text-xs font-semibold text-blue-700 dark:text-[#A5C0FF] hover:bg-blue-500/20"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>AI Optimize</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onEditStrategy(strategy)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.1]"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>Edit</span>
              </button>

              <button
                type="button"
                onClick={() => onExportStrategy(strategy)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.1]"
              >
                <FileJson className="h-3.5 w-3.5" />
                <span>Export .json</span>
              </button>

              <button
                type="button"
                onClick={() => onResetLedger(instance.windowId)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:text-amber-600 dark:hover:text-amber-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Sub-Wallet</span>
              </button>

              <button
                type="button"
                onClick={() => onRemoveWindow(instance.windowId)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2.5 py-1 text-xs font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20"
              >
                <Power className="h-3.5 w-3.5" />
                <span>Unload</span>
              </button>
            </div>
          </div>

          {/* Detail Sub-Tabs */}
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#12141C] p-1">
            {(
              [
                {
                  id: 'positions',
                  label: `Live Positions & Signals (${openTrades.length})`,
                  icon: Layers,
                },
                {
                  id: 'history',
                  label: `Trade History (${closedTrades.length})`,
                  icon: History,
                },
                {
                  id: 'console',
                  label: `Live Logic Console (${logs.length})`,
                  icon: Terminal,
                  testId: 'live-logic-console-tab',
                },
                {
                  id: 'rules',
                  label: `Live Rule Monitor (${ruleMatrixRows.length})`,
                  icon: ListChecks,
                  testId: 'live-rule-monitor-tab',
                },
                {
                  id: 'backtest',
                  label: '200-Candle Backtest Preview',
                  icon: Activity,
                  testId: 'backtest-preview-tab',
                },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-testid={'testId' in t ? t.testId : undefined}
                  onClick={() => setDetailTab(t.id)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                    detailTab === t.id
                      ? 'bg-[#4B7BFF] text-white'
                      : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Tab Content */}
          <div className="max-h-[290px] overflow-y-auto space-y-2.5 pr-1">
            {detailTab === 'positions' && (
              <>
                {openTrades.length === 0 && emittedSignals.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] bg-white dark:bg-[#13161F] p-5 text-center">
                    <p className="text-xs font-semibold text-slate-700 dark:text-[#C8CDDC]">
                      Monitoring {strategy.universeMode.replace('_', ' ')} ({scanCount} scans completed)
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-[#7D8294]">
                      New positions open automatically with your {instance.settings.tpTargetsConfig?.length ?? 3}-step Take Profit &amp; SL chain as soon as live candles match your rules.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {openTrades.map((t) => {
                      const totalTradePnl = t.realizedPnlUsd + t.unrealizedPnlUsd;
                      return (
                        <div
                          key={t.id}
                          className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#13161F] p-3 font-mono text-xs tabular-nums"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5">
                              <CoinIcon symbol={t.symbol} size={24} />
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                      t.direction === 'LONG'
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    }`}
                                  >
                                    {t.direction}
                                  </span>
                                  <span className="font-bold text-slate-900 dark:text-white">
                                    {t.baseAsset}/USDT
                                  </span>
                                  <span className="rounded bg-blue-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-[#A5C0FF]">
                                    {t.status} · {t.remainingPct.toFixed(0)}% rem
                                  </span>
                                </div>
                                <div className="mt-0.5 text-[10.5px] text-slate-500 dark:text-[#848899]">
                                  Entry ${formatPrice(t.avgEntryPrice)} · Live $
                                  {formatPrice(t.currentPrice)} · SL $
                                  {formatPrice(t.currentStopLoss)}
                                  {t.trailingActivated && ' (Trailing Active)'}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5">
                              <div className="text-right">
                                <div
                                  className={`font-bold ${
                                    totalTradePnl >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {totalTradePnl >= 0 ? '+' : '-'}${Math.abs(totalTradePnl).toFixed(2)}
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-[#848899]">
                                  {formatSignedPct(
                                    (totalTradePnl / Math.max(1, t.marginUsd)) * 100,
                                    2
                                  )}{' '}
                                  {t.marketMode === 'spot' ? 'PnL' : 'ROE'}
                                </div>
                              </div>

                              {isActiveTradeStatus(t.status) && (
                                <button
                                  type="button"
                                  onClick={() => onCloseTrade(instance.windowId, t.id)}
                                  className="min-h-[32px] rounded-lg border border-rose-500/35 bg-rose-500/12 px-2.5 py-1 font-sans text-[11px] font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20"
                                >
                                  Close
                                </button>
                              )}
                            </div>
                          </div>

                          <TriggerAuditCollapsible snapshot={t.triggerSnapshot} compact />
                        </div>
                      );
                    })}

                    {emittedSignals.slice(0, 5).map((sig) => (
                      <div
                        key={sig.id}
                        className="rounded-xl border border-slate-200 dark:border-white/[0.05] bg-white/80 dark:bg-[#13161F]/70 p-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <CoinIcon symbol={sig.symbol} size={22} />
                            <span
                              className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                sig.direction === 'LONG'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              {sig.direction === 'LONG' ? (
                                <ArrowUpRight className="h-3 w-3" />
                              ) : (
                                <ArrowDownRight className="h-3 w-3" />
                              )}
                              {sig.direction}
                            </span>
                            <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                              {sig.baseAsset}/USDT
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-[#848899] truncate">
                              @ ${formatPrice(sig.entryPrice)} · {formatTimeClock(sig.createdAt)}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onViewSignalOnChart(sig)}
                              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-blue-500/12 px-2.5 py-1 text-[10.5px] font-semibold text-blue-700 dark:text-[#A8C2FF] hover:bg-blue-500/20"
                            >
                              <CandlestickChart className="h-3 w-3" />
                              <span>Chart</span>
                            </button>
                            {onExecuteSignalLive && (
                              <button
                                type="button"
                                onClick={() => onExecuteSignalLive(sig)}
                                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 text-[10.5px] font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20"
                              >
                                <Send className="h-3 w-3" />
                                <span>Binance</span>
                              </button>
                            )}
                          </div>
                        </div>
                        <TriggerAuditCollapsible snapshot={sig.triggerSnapshot} compact />
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {detailTab === 'history' && (
              <>
                {closedTrades.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] bg-white dark:bg-[#13161F] p-5 text-center text-xs text-slate-500 dark:text-[#848899]">
                    No closed trades recorded in this strategy sub-wallet yet.
                  </div>
                ) : (
                  closedTrades.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#13161F] p-2.5 font-mono text-xs tabular-nums"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <CoinIcon symbol={t.symbol} size={22} />
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={
                                  t.direction === 'LONG'
                                    ? 'font-bold text-emerald-600 dark:text-emerald-300'
                                    : 'font-bold text-rose-600 dark:text-rose-300'
                                }
                              >
                                {t.direction}
                              </span>
                              <span className="font-bold text-slate-900 dark:text-white">
                                {t.baseAsset}/USDT
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-[#848899]">
                                {t.status}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-slate-500 dark:text-[#848899]">
                              {t.exitReason ?? 'Closed'} ·{' '}
                              {(t.realizedPnlUsd / Math.max(1, t.initialRiskUsd)).toFixed(2)}R
                            </div>
                          </div>
                        </div>

                        <div
                          className={`font-bold ${
                            t.realizedPnlUsd >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {t.realizedPnlUsd >= 0 ? '+' : '-'}${Math.abs(t.realizedPnlUsd).toFixed(2)}
                        </div>
                      </div>
                      <TriggerAuditCollapsible snapshot={t.triggerSnapshot} compact />
                    </div>
                  ))
                )}
              </>
            )}

            {detailTab === 'console' && (
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-900 dark:bg-[#090B10] p-3 font-mono text-[11px] text-slate-200 space-y-1.5">
                {logs.length === 0 ? (
                  <div className="text-slate-400">Console initialized — waiting for next kline cycle...</div>
                ) : (
                  logs.map((entry) => (
                    <div key={entry.id} className="space-y-1">
                      <div className="flex items-start gap-2 leading-relaxed">
                        <span className="text-slate-500 shrink-0 tabular-nums">
                          [{formatTimeClock(entry.timestamp)}]
                        </span>
                        <span
                          className={
                            entry.level === 'signal'
                              ? 'text-blue-400 font-semibold'
                              : entry.level === 'trade'
                                ? 'text-emerald-400 font-semibold'
                                : entry.level === 'warn'
                                  ? 'text-amber-400'
                                  : 'text-slate-300'
                          }
                        >
                          {entry.message}
                        </span>
                      </div>
                      {entry.triggerSnapshot && (
                        <div className="pl-16">
                          <TriggerAuditCollapsible
                            snapshot={entry.triggerSnapshot}
                            compact
                            darkConsole
                          />
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {detailTab === 'rules' && (
              <div data-testid="live-rule-monitor-panel" className="space-y-2.5">
                {ruleMatrixRows.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] bg-white dark:bg-[#13161F] p-5 text-center space-y-2">
                    <p className="text-xs font-semibold text-slate-700 dark:text-[#C8CDDC]">
                      No closed-candle rule evaluations recorded yet.
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#7D8294]">
                      Run a scan to inspect live per-symbol indicator values and [PASS] / [FAIL] condition checks.
                    </p>
                    <button
                      type="button"
                      onClick={() => onScanNow(instance.windowId)}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-[#4B7BFF] px-3 py-1 text-xs font-bold text-white hover:bg-[#3B6BEF]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Scan Universe Now</span>
                    </button>
                  </div>
                ) : (
                  ruleMatrixRows.map((row) => {
                    const statusBadge =
                      row.status === 'TRIGGERED'
                        ? {
                            label: 'TRIGGERED',
                            cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
                          }
                        : row.status === 'WAITING_NEXT_CLOSE' ||
                            row.status === 'ALREADY_EVALUATED_BAR'
                          ? {
                              label: 'WAITING CLOSE',
                              cls: 'border-blue-500/35 bg-blue-500/10 text-blue-700 dark:text-[#A5C0FF]',
                            }
                          : row.status === 'COOLDOWN'
                            ? {
                                label: 'COOLDOWN',
                                cls: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                              }
                            : row.status === 'SKIPPED_WARMUP'
                              ? {
                                  label: 'WARM-UP',
                                  cls: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                                }
                              : {
                                  label: 'NO MATCH',
                                  cls: 'border-slate-300 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4]',
                                };

                    return (
                      <div
                        key={row.symbol}
                        data-testid={`rule-matrix-row-${row.symbol}`}
                        className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#13161F] p-3 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <CoinIcon symbol={row.symbol} size={20} />
                            <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                              {stripUsdt(row.symbol)}/USDT
                            </span>
                            {row.referencePrice > 0 && (
                              <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-[#848899] tabular-nums">
                                ${formatPrice(row.referencePrice)}
                              </span>
                            )}
                            <span
                              className={`rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${statusBadge.cls}`}
                            >
                              {statusBadge.label}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500 dark:text-[#7D8294] tabular-nums">
                              {row.timeframe} closed:{' '}
                              {row.candleCloseTimeMs ? formatTimeClock(row.candleCloseTimeMs) : '--'}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
                            {row.longTotal > 0 && (
                              <span
                                className={`rounded-md border px-2 py-0.5 font-bold ${
                                  row.longPassed
                                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-700 dark:text-[#C8CDDC]'
                                }`}
                              >
                                {row.longMet} / {row.longTotal} Long Rules Met
                              </span>
                            )}
                            {!isSpot && row.shortTotal > 0 && (
                              <span
                                className={`rounded-md border px-2 py-0.5 font-bold ${
                                  row.shortPassed
                                    ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-700 dark:text-[#C8CDDC]'
                                }`}
                              >
                                {row.shortMet} / {row.shortTotal} Short Rules Met
                              </span>
                            )}
                          </div>
                        </div>

                        <div
                          className={`grid gap-2 ${
                            !isSpot && row.longTotal > 0 && row.shortTotal > 0
                              ? 'grid-cols-1 md:grid-cols-2'
                              : 'grid-cols-1'
                          }`}
                        >
                          {row.longRules.length > 0 && (
                            <div className="rounded-lg border border-slate-200/80 dark:border-white/[0.05] bg-slate-50 dark:bg-[#0E1017] p-2 space-y-1">
                              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                                <span>Long Entry ({row.longLogic})</span>
                                <span className="font-mono tabular-nums">
                                  {row.longMet}/{row.longTotal}
                                </span>
                              </div>
                              {row.longRules.map((rule) => {
                                const isSkipped = rule.summary.includes('[SKIPPED]');
                                const tag = isSkipped ? 'SKIPPED' : rule.passed ? 'PASS' : 'FAIL';
                                return (
                                  <div
                                    key={rule.id}
                                    className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] tabular-nums"
                                  >
                                    <span className="text-slate-700 dark:text-[#C8CDDC] truncate">
                                      {rule.metric}
                                    </span>
                                    <span className="flex items-center gap-1.5 shrink-0">
                                      <span className="text-slate-500 dark:text-[#848899]">
                                        {rule.actualDisplay.split(': ').slice(1).join(': ')} {rule.thresholdDisplay}
                                      </span>
                                      <span
                                        className={`rounded px-1.5 py-0.5 text-[9.5px] font-extrabold ${
                                          isSkipped
                                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                            : rule.passed
                                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                        }`}
                                      >
                                        [{tag}]
                                      </span>
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {!isSpot && row.shortRules.length > 0 && (
                            <div className="rounded-lg border border-slate-200/80 dark:border-white/[0.05] bg-slate-50 dark:bg-[#0E1017] p-2 space-y-1">
                              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                                <span>Short Entry ({row.shortLogic})</span>
                                <span className="font-mono tabular-nums">
                                  {row.shortMet}/{row.shortTotal}
                                </span>
                              </div>
                              {row.shortRules.map((rule) => {
                                const isSkipped = rule.summary.includes('[SKIPPED]');
                                const tag = isSkipped ? 'SKIPPED' : rule.passed ? 'PASS' : 'FAIL';
                                return (
                                  <div
                                    key={rule.id}
                                    className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] tabular-nums"
                                  >
                                    <span className="text-slate-700 dark:text-[#C8CDDC] truncate">
                                      {rule.metric}
                                    </span>
                                    <span className="flex items-center gap-1.5 shrink-0">
                                      <span className="text-slate-500 dark:text-[#848899]">
                                        {rule.actualDisplay.split(': ').slice(1).join(': ')} {rule.thresholdDisplay}
                                      </span>
                                      <span
                                        className={`rounded px-1.5 py-0.5 text-[9.5px] font-extrabold ${
                                          isSkipped
                                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                            : rule.passed
                                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                        }`}
                                      >
                                        [{tag}]
                                      </span>
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {detailTab === 'backtest' && (
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#13161F] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                      200-Candle Historical Simulation ({primarySymbol} · {strategy.timeframe})
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-[#848899]">
                      Tests your entry logic + attached {effectivePlan?.code ?? 'Money Plan'} TP/SL automation over the last 200 Binance klines.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onAiOptimize && (
                      <button
                        type="button"
                        onClick={() => onAiOptimize(strategy.id)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-blue-500/40 bg-blue-500/12 px-3 py-1 text-xs font-bold text-blue-700 dark:text-[#A5C0FF] hover:bg-blue-500/20"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>AI Optimize</span>
                      </button>
                    )}
                    {onRunBacktest && (
                      <button
                        type="button"
                        disabled={backtestRunning}
                        onClick={() => onRunBacktest(instance.windowId)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-3.5 py-1 text-xs font-bold text-white hover:bg-[#3B6BEF] disabled:opacity-50"
                      >
                        <FlaskConical className="h-3.5 w-3.5" />
                        <span>
                          {backtestRunning ? 'Simulating 200 Bars...' : 'Run 200-Candle Backtest'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {lastBacktest ? (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono text-xs tabular-nums">
                    <div className="rounded-lg border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0E1017] p-2.5">
                      <span className="block font-sans text-[10px] text-slate-500 dark:text-[#848899]">
                        Trades
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {lastBacktest.tradesCount} ({lastBacktest.wins}W/{lastBacktest.losses}L)
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0E1017] p-2.5">
                      <span className="block font-sans text-[10px] text-slate-500 dark:text-[#848899]">
                        Win Rate
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {lastBacktest.winRatePct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0E1017] p-2.5">
                      <span className="block font-sans text-[10px] text-slate-500 dark:text-[#848899]">
                        Net Return
                      </span>
                      <span
                        className={`font-bold ${
                          lastBacktest.netReturnPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatSignedPct(lastBacktest.netReturnPct, 2)} ($
                        {lastBacktest.netPnlUsd.toFixed(2)})
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0E1017] p-2.5">
                      <span className="block font-sans text-[10px] text-slate-500 dark:text-[#848899]">
                        Profit Factor
                      </span>
                      <span className="font-bold text-blue-700 dark:text-[#9EB8FF]">
                        {lastBacktest.profitFactor.toFixed(2)}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0E1017] p-2.5">
                      <span className="block font-sans text-[10px] text-slate-500 dark:text-[#848899]">
                        Max Drawdown
                      </span>
                      <span className="font-bold text-amber-700 dark:text-amber-300">
                        -{lastBacktest.maxDrawdownPct.toFixed(2)}%
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-[#848899]">
                    Click &ldquo;Run 200-Candle Backtest&rdquo; to benchmark this strategy on recent market history.
                  </p>
                )}
              </div>
            )}
          </div>

          {lastEvaluatedAt && (
            <div className="flex items-center justify-between text-[10.5px] font-mono text-slate-500 dark:text-[#6E7488] tabular-nums">
              <span>
                Last kline scan: {formatTimeClock(lastEvaluatedAt)} · {scanCount} cycles completed
              </span>
              <span>
                Queue: Deduplicated &amp; Rate-Limit Safe
              </span>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
