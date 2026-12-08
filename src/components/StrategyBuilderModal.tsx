import { useEffect, useState } from 'react';
import { Plus, ShieldCheck, Trash2, Wallet, X } from 'lucide-react';
import type {
  KlineInterval,
  MarginMode,
  MarketMode,
  MoneyManagementPlan,
  TradeStyle,
} from '../types/market';
import type {
  StrategyComparator,
  StrategyCondition,
  StrategyConfig,
  StrategyDirectionMode,
  StrategyMetricId,
  StrategyRuleGroup,
  StrategyUniverseMode,
} from '../types/strategy';
import {
  createBlankStrategyConfig,
  sanitizeStrategyConfig,
  STRATEGY_METRICS,
} from '../utils/strategyEngine';

interface StrategyBuilderModalProps {
  isOpen: boolean;
  initialStrategy?: StrategyConfig | null;
  defaultMarketMode: MarketMode;
  allMoneyPlans?: MoneyManagementPlan[];
  globalActivePlan?: MoneyManagementPlan | null;
  onClose: () => void;
  onSave: (strategy: StrategyConfig, spawnAfterSave: boolean) => void;
}

const COMPARATORS: Array<{ id: StrategyComparator; label: string }> = [
  { id: '>', label: '>' },
  { id: '>=', label: '>=' },
  { id: '<', label: '<' },
  { id: '<=', label: '<=' },
  { id: 'CROSSES_ABOVE', label: 'Crosses Above' },
  { id: 'CROSSES_BELOW', label: 'Crosses Below' },
];

export function StrategyBuilderModal({
  isOpen,
  initialStrategy,
  defaultMarketMode,
  allMoneyPlans = [],
  globalActivePlan = null,
  onClose,
  onSave,
}: StrategyBuilderModalProps) {
  const [draft, setDraft] = useState<StrategyConfig>(() =>
    sanitizeStrategyConfig(initialStrategy ?? createBlankStrategyConfig(defaultMarketMode))
  );
  const [symbolsInput, setSymbolsInput] = useState<string>(() => draft.symbols.join(', '));
  const [spawnOnSave, setSpawnOnSave] = useState<boolean>(!initialStrategy);

  useEffect(() => {
    if (!isOpen) return;
    const base = sanitizeStrategyConfig(
      initialStrategy ?? createBlankStrategyConfig(defaultMarketMode)
    );
    setDraft(base);
    setSymbolsInput(base.symbols.join(', '));
    setSpawnOnSave(!initialStrategy);
  }, [isOpen, initialStrategy, defaultMarketMode]);

  if (!isOpen) return null;

  const isSpot = draft.marketMode === 'spot';

  const setMarketMode = (mode: MarketMode) => {
    setDraft((prev) =>
      sanitizeStrategyConfig({
        ...prev,
        marketMode: mode,
        directionMode: mode === 'spot' ? 'LONG_ONLY' : prev.directionMode,
        risk: {
          ...prev.risk,
          leverage: mode === 'spot' ? 1 : Math.max(2, prev.risk.leverage),
          marginMode: mode === 'spot' ? 'ISOLATED' : prev.risk.marginMode,
        },
      })
    );
  };

  const updateGroup = (side: 'longEntry' | 'shortEntry', nextGroup: StrategyRuleGroup) => {
    setDraft((prev) => ({ ...prev, [side]: nextGroup }));
  };

  const addCondition = (side: 'longEntry' | 'shortEntry') => {
    const group = draft[side];
    const nextCond: StrategyCondition = {
      id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      metric: 'RSI_14',
      comparator: side === 'longEntry' ? '<=' : '>=',
      value: side === 'longEntry' ? 40 : 60,
      enabled: true,
    };
    updateGroup(side, { ...group, conditions: [...group.conditions, nextCond] });
  };

  const updateCondition = (
    side: 'longEntry' | 'shortEntry',
    id: string,
    patch: Partial<StrategyCondition>
  ) => {
    const group = draft[side];
    updateGroup(side, {
      ...group,
      conditions: group.conditions.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const removeCondition = (side: 'longEntry' | 'shortEntry', id: string) => {
    const group = draft[side];
    updateGroup(side, {
      ...group,
      conditions: group.conditions.filter((c) => c.id !== id),
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedSymbols = symbolsInput
      .split(/[\s,]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
      .map((s) => (s.endsWith('USDT') ? s : `${s}USDT`));

    const finalized = sanitizeStrategyConfig({
      ...draft,
      symbols: parsedSymbols.length > 0 ? parsedSymbols : ['BTCUSDT'],
      updatedAt: Date.now(),
    });
    onSave(finalized, spawnOnSave);
    onClose();
  };

  const renderConditionBuilder = (
    side: 'longEntry' | 'shortEntry',
    title: string,
    accentClass: string
  ) => {
    const group = draft[side];
    return (
      <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#11131A] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${accentClass}`}>
              {title}
            </span>
            <select
              aria-label={`${title} boolean operator`}
              value={group.logic}
              onChange={(e) =>
                updateGroup(side, {
                  ...group,
                  logic: e.target.value === 'OR' ? 'OR' : 'AND',
                })
              }
              className="h-8 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#181B24] px-2 text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
            >
              <option value="AND">Match ALL (AND)</option>
              <option value="OR">Match ANY (OR)</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => addCondition(side)}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.05] px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.1]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Rule</span>
          </button>
        </div>

        {group.conditions.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-[#7D8294] py-2">
            No conditions configured for this direction.
          </p>
        ) : (
          <div className="space-y-2">
            {group.conditions.map((cond) => (
              <div
                key={cond.id}
                className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 rounded-lg border border-slate-200 dark:border-white/[0.05] bg-white dark:bg-[#161922] p-2.5"
              >
                <div className="sm:col-span-5">
                  <select
                    aria-label="Indicator metric"
                    value={cond.metric}
                    onChange={(e) => {
                      const nextMetric = e.target.value as StrategyMetricId;
                      const meta = STRATEGY_METRICS.find((m) => m.id === nextMetric);
                      updateCondition(side, cond.id, {
                        metric: nextMetric,
                        comparator: meta?.defaultComparator ?? cond.comparator,
                        value: meta?.defaultValue ?? cond.value,
                      });
                    }}
                    className="h-10 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#101218] px-2.5 text-xs font-medium text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
                  >
                    {STRATEGY_METRICS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label} ({m.unit})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <select
                    aria-label="Comparator"
                    value={cond.comparator}
                    onChange={(e) =>
                      updateCondition(side, cond.id, {
                        comparator: e.target.value as StrategyComparator,
                      })
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#101218] px-2.5 font-mono text-xs text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
                  >
                    {COMPARATORS.map((op) => (
                      <option key={op.id} value={op.id}>
                        {op.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <input
                    type="number"
                    step="any"
                    aria-label="Threshold value"
                    value={cond.value}
                    onChange={(e) =>
                      updateCondition(side, cond.id, { value: Number(e.target.value) })
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#101218] px-2.5 font-mono text-xs text-slate-900 dark:text-white tabular-nums focus:border-[#4B7BFF] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => removeCondition(side, cond.id)}
                    aria-label="Remove condition"
                    className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Strategy Builder Modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-black/75 p-3 sm:p-6 backdrop-blur-sm animate-fade-in"
    >
      <form
        onSubmit={handleSubmit}
        className="glass-surface flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#12141C]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-white/[0.07] px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                {initialStrategy ? 'Edit StrategyConfig v1.0' : 'Create Custom Strategy'}
              </h2>
              <span className="rounded-md border border-blue-500/40 bg-blue-500/12 px-2 py-0.5 font-mono text-[10px] font-bold text-blue-700 dark:text-[#A5C0FF]">
                SCHEMA v1.0
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#848899] mt-0.5">
              Strict Spot vs. Futures categorization, indicator rules, and automated Money Plan attachment
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close builder"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Identity & Market Isolation */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                Strategy Name
              </label>
              <input
                type="text"
                required
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141C] px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                Strategy Category (Market Feed)
              </label>
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-[#12141C] p-1">
                <button
                  type="button"
                  onClick={() => setMarketMode('futures')}
                  className={`min-h-[36px] rounded-lg text-xs font-bold transition-colors ${
                    !isSpot
                      ? 'bg-purple-500/20 text-purple-800 dark:text-[#EABFFF] border border-purple-500/45'
                      : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  USD-M Futures
                </button>
                <button
                  type="button"
                  onClick={() => setMarketMode('spot')}
                  className={`min-h-[36px] rounded-lg text-xs font-bold transition-colors ${
                    isSpot
                      ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-500/40'
                      : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Binance Spot (1x)
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                Strategy Description
              </label>
              <input
                type="text"
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141C] px-3.5 text-xs text-slate-800 dark:text-[#D6DAE6] focus:border-[#4B7BFF] focus:outline-none"
              />
            </div>

            {allMoneyPlans.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5 flex items-center gap-1.5">
                  <Wallet className="h-3.5 w-3.5 text-[#4B7BFF]" />
                  <span>Attached Money Management Plan</span>
                </label>
                <select
                  value={draft.attachedMoneyPlanId ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      attachedMoneyPlanId: e.target.value ? e.target.value : null,
                    })
                  }
                  className="h-10 w-full rounded-xl border border-blue-500/35 bg-slate-50 dark:bg-[#12141C] px-3 text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
                >
                  <option value="">
                    Inherit Global Active Plan ({globalActivePlan?.code ?? 'Default'})
                  </option>
                  {allMoneyPlans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Universe, Timeframe, Direction */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                Pair Universe
              </label>
              <select
                value={draft.universeMode}
                onChange={(e) =>
                  setDraft({ ...draft, universeMode: e.target.value as StrategyUniverseMode })
                }
                className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141C] px-3 text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
              >
                <option value="TOP_VOLUME">Top Liquid USDT Pairs</option>
                <option value="SINGLE_PAIR">Single Pair</option>
                <option value="WATCHLIST">Pinned Watchlist</option>
                <option value="CUSTOM_LIST">Custom Symbol List</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                Candle Timeframe
              </label>
              <select
                value={draft.timeframe}
                onChange={(e) =>
                  setDraft({ ...draft, timeframe: e.target.value as KlineInterval })
                }
                className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141C] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
              >
                {(['1m', '5m', '15m', '1h', '4h', '1d'] as const).map((tf) => (
                  <option key={tf} value={tf}>
                    {tf} Klines
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                Allowed Direction
              </label>
              {isSpot ? (
                <div className="flex h-11 items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>Spot 1x LONG ONLY</span>
                </div>
              ) : (
                <select
                  value={draft.directionMode}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      directionMode: e.target.value as StrategyDirectionMode,
                    })
                  }
                  className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141C] px-3 text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
                >
                  <option value="BOTH">Long &amp; Short</option>
                  <option value="LONG_ONLY">Long Only</option>
                  <option value="SHORT_ONLY">Short Only</option>
                </select>
              )}
            </div>
          </div>

          {(draft.universeMode === 'SINGLE_PAIR' || draft.universeMode === 'CUSTOM_LIST') && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                Target Symbols (comma-separated, e.g. BTCUSDT, SOLUSDT)
              </label>
              <input
                type="text"
                value={symbolsInput}
                onChange={(e) => setSymbolsInput(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141C] px-3.5 font-mono text-xs text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
              />
            </div>
          )}

          {/* Condition Groups */}
          {(draft.directionMode === 'LONG_ONLY' || draft.directionMode === 'BOTH') &&
            renderConditionBuilder(
              'longEntry',
              isSpot ? 'SPOT BUY (LONG) RULES' : 'LONG ENTRY RULES',
              'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
            )}

          {!isSpot &&
            (draft.directionMode === 'SHORT_ONLY' || draft.directionMode === 'BOTH') &&
            renderConditionBuilder(
              'shortEntry',
              'SHORT ENTRY RULES',
              'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35'
            )}

          {/* Execution & Sub-Wallet Risk */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#11131A] p-4">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4] mb-1">
                Trade Style
              </label>
              <select
                value={draft.execution.style}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    execution: { ...draft.execution, style: e.target.value as TradeStyle },
                  })
                }
                className="h-10 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161922] px-2.5 text-xs font-semibold text-slate-900 dark:text-white"
              >
                <option value="SCALP">SCALP</option>
                <option value="INTRADAY">INTRADAY</option>
                <option value="BREAKOUT">BREAKOUT</option>
                <option value="SWING">SWING</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4] mb-1">
                Order Type
              </label>
              <select
                value={draft.execution.orderType}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    execution: {
                      ...draft.execution,
                      orderType: e.target.value as 'MARKET' | 'LIMIT' | 'POST_ONLY',
                    },
                  })
                }
                className="h-10 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161922] px-2.5 text-xs font-semibold text-slate-900 dark:text-white"
              >
                <option value="MARKET">MARKET</option>
                <option value="LIMIT">LIMIT</option>
                <option value="POST_ONLY">POST-ONLY</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4] mb-1">
                Sub-Wallet ($)
              </label>
              <input
                type="number"
                step="100"
                min={100}
                max={10000000}
                value={draft.risk.startingCapitalUsd}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    risk: {
                      ...draft.risk,
                      startingCapitalUsd: Math.max(100, Number(e.target.value) || 10000),
                    },
                  })
                }
                className="h-10 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161922] px-2.5 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
              />
            </div>

            {!isSpot ? (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4] mb-1">
                  Max Leverage ({draft.risk.marginMode})
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={125}
                    value={draft.risk.leverage}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        risk: { ...draft.risk, leverage: Number(e.target.value) },
                      })
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161922] px-2.5 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        risk: {
                          ...draft.risk,
                          marginMode:
                            draft.risk.marginMode === 'ISOLATED' ? 'CROSS' : ('ISOLATED' as MarginMode),
                        },
                      })
                    }
                    className="h-10 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161922] px-2 font-mono text-[10px] font-bold text-slate-700 dark:text-[#C8CDDC]"
                  >
                    {draft.risk.marginMode === 'ISOLATED' ? 'ISO' : 'CROSS'}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4] mb-1">
                  Spot Settlement
                </label>
                <div className="flex h-10 items-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  1x Cash · No Liq
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#0F1117] px-5 py-3.5">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-[#C8CDDC] cursor-pointer">
            <input
              type="checkbox"
              checked={spawnOnSave}
              onChange={(e) => setSpawnOnSave(e.target.checked)}
              className="h-4 w-4 rounded accent-[#4B7BFF]"
            />
            <span>Load &amp; Start in Active Arena immediately</span>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-[#C8CDDC] hover:bg-slate-100 dark:hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[42px] rounded-xl bg-[#4B7BFF] px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#3B6BEF]"
            >
              Save Strategy
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
