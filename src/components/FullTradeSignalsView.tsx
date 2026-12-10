import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Ban,
  BookOpen,
  CandlestickChart,
  CheckCircle2,
  ChevronDown,
  Clock,
  FlaskConical,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type {
  BtcAlignmentInfo,
  BtcMacroBias,
  FullTradeSignal,
  FuturesDerivativesSnapshot,
  MarketMode,
  MarketPair,
  MarketRegimeInfo,
  MoneyManagementPlan,
  PaperTrade,
  TradeStyle,
} from '../types/market';
import {
  formatCompactUsd,
  formatPrice,
  formatSignedPct,
  formatTimeClock,
  stripUsdt,
} from '../utils/format';
import { CoinIcon } from './CoinIcon';
import { TriggerAuditCollapsible } from './TriggerAuditCollapsible';
import { scoreTradeSetup, type OnlineBrainState } from '../services/onlineQuantAlgo';

interface FullTradeSignalsViewProps {
  selectedSymbol: string;
  marketMode: MarketMode;
  coinSignals: FullTradeSignal[];
  allSignals: FullTradeSignal[];
  regime: MarketRegimeInfo | null;
  btcBias: BtcMacroBias | null;
  derivatives: FuturesDerivativesSnapshot | null;
  strictAPlusOnly: boolean;
  onToggleStrictAPlus: (val: boolean) => void;
  pairs: MarketPair[];
  liveSelectedPrice: number;
  loading: boolean;
  lastUpdatedAt: number | null;
  tradeBySignalId: Map<string, PaperTrade>;
  tradeBySymbolStyle: Map<string, PaperTrade>;
  activePlan: MoneyManagementPlan;
  accountEquityUsd: number;
  onRefresh: () => void;
  onViewOnChart: (signal: FullTradeSignal) => void;
  onLoadInTicket: (signal: FullTradeSignal) => void;
  onOpenPaperLab: () => void;
  onExecuteOnBinance?: (signal: FullTradeSignal) => void;
  brainState?: OnlineBrainState;
}

type SignalScope = 'selected' | 'market';
type StyleFilter = 'ALL' | TradeStyle;

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return 'Expired';
  const totalSec = Math.floor(msRemaining / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function getStyleMeta(style: TradeStyle): { label: string; colorClass: string } {
  switch (style) {
    case 'SCALP':
      return {
        label: 'SCALP',
        colorClass: 'border-orange-500/35 bg-orange-500/12 text-orange-700 dark:text-[#FFB08C]',
      };
    case 'INTRADAY':
      return {
        label: 'INTRADAY',
        colorClass: 'border-blue-500/35 bg-blue-500/12 text-blue-700 dark:text-[#9CB8FF]',
      };
    case 'BREAKOUT':
      return {
        label: 'BREAKOUT',
        colorClass: 'border-purple-500/35 bg-purple-500/12 text-purple-700 dark:text-[#E0A3FF]',
      };
    case 'SWING':
      return {
        label: 'SWING',
        colorClass: 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300',
      };
  }
}

function getBtcBadgeClass(alignment: BtcAlignmentInfo): string {
  switch (alignment.status) {
    case 'TAILWIND':
      return 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    case 'HEADWIND':
      return 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300';
    case 'BTC_SELF':
      return 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300';
    default:
      return 'border-slate-300 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4]';
  }
}

function getRegimeBadgeClass(regime: MarketRegimeInfo['regime']): string {
  switch (regime) {
    case 'TRENDING_UP':
      return 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    case 'TRENDING_DOWN':
      return 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300';
    case 'VOLATILITY_SQUEEZE':
      return 'border-purple-500/35 bg-purple-500/12 text-purple-700 dark:text-[#E0A3FF]';
    case 'RANGING_CHOP':
    default:
      return 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300';
  }
}

function getDerivativesBadgeClass(cls: FuturesDerivativesSnapshot['classification']): string {
  switch (cls) {
    case 'STRONG_TREND':
      return 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    case 'CROWDED_LONGS':
    case 'CROWDED_SHORTS':
      return 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300';
    case 'SHORT_SQUEEZE_WEAK':
      return 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300';
    default:
      return 'border-slate-300 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4]';
  }
}

function getPaperBadge(trade: PaperTrade | undefined): {
  label: string;
  className: string;
} {
  if (!trade) {
    return {
      label: 'READY',
      className:
        'border-slate-200 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4]',
    };
  }
  switch (trade.status) {
    case 'UNTRIGGERED':
      return {
        label: 'PAPER · UNTRIGGERED',
        className: 'border-purple-500/35 bg-purple-500/12 text-purple-700 dark:text-purple-300',
      };
    case 'PENDING_LIMIT':
      return {
        label: 'PAPER · PENDING LIMIT',
        className: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
      };
    case 'ACTIVE':
      return {
        label: `PAPER · ACTIVE (${trade.unrealizedPnlUsd >= 0 ? '+' : ''}$${trade.unrealizedPnlUsd.toFixed(2)})`,
        className: 'border-blue-500/45 bg-blue-500/15 text-blue-700 dark:text-[#A7C0FF]',
      };
    case 'TP1_HIT':
    case 'TP2_HIT':
    case 'TP3_HIT':
    case 'TP4_HIT':
      return {
        label: `PAPER · ${trade.status.replace('_', ' ')}`,
        className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    case 'CLOSED_WIN':
      return {
        label: `PAPER · WIN +$${trade.realizedPnlUsd.toFixed(2)}`,
        className: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    case 'CLOSED_BE':
      return {
        label: `PAPER · BE +$${Math.max(0, trade.realizedPnlUsd).toFixed(2)}`,
        className: 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300',
      };
    case 'CLOSED_LOSS':
      return {
        label: `PAPER · SL -$${Math.abs(trade.realizedPnlUsd).toFixed(2)}`,
        className: 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300',
      };
    case 'LIQUIDATED':
      return {
        label: `PAPER · LIQUIDATED -$${Math.abs(trade.realizedPnlUsd).toFixed(2)}`,
        className: 'border-rose-500/55 bg-rose-500/20 text-rose-800 dark:text-rose-200',
      };
    case 'CLOSED_MANUAL':
      return {
        label: `PAPER · CLOSED ${trade.realizedPnlUsd >= 0 ? '+' : ''}$${trade.realizedPnlUsd.toFixed(2)}`,
        className:
          'border-slate-300 dark:border-white/[0.14] bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-[#D6DAE6]',
      };
    case 'EXPIRED':
    case 'CANCELED':
    default:
      return {
        label: `PAPER · ${trade.status}`,
        className:
          'border-slate-200 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-500 dark:text-[#7D8294]',
      };
  }
}

function StrategyBlueprintCollapsible({
  signal,
}: {
  signal: FullTradeSignal;
}) {
  const [open, setOpen] = useState(false);
  const blueprint = signal.strategyBlueprint;
  const factors = signal.confluenceBreakdown ?? [];
  if (!blueprint && factors.length === 0) return null;

  return (
    <div className="mt-2 border-t border-slate-200/80 dark:border-white/[0.06] pt-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        data-testid="blueprint-toggle"
        className="flex w-full items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-left text-[11px] font-semibold text-slate-700 dark:text-[#C8CDDC] hover:bg-slate-200/60 dark:hover:bg-white/[0.05] transition-colors"
      >
        <span className="inline-flex items-center gap-1.5">
          <BookOpen className="h-3.5 w-3.5 text-[#4B7BFF]" />
          <span>Strategy Blueprint &amp; Confluence Breakdown</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-slate-500 dark:text-[#848899] transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          data-testid="blueprint-content"
          className="mt-2 space-y-2.5 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#0F1117] p-3 text-[11px]"
        >
          {blueprint && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-bold text-slate-900 dark:text-white">
                  {blueprint.styleName}
                </span>
                <span className="font-mono text-[10px] text-slate-500 dark:text-[#848899]">
                  {blueprint.timeframe}
                </span>
              </div>
              <p className="text-slate-600 dark:text-[#9CA2B4] leading-relaxed">
                {blueprint.summary}
              </p>
              <ul className="space-y-1 pt-0.5 text-slate-700 dark:text-[#C8CDDC]">
                {blueprint.rules.map((rule, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#4B7BFF]" />
                    <span>{rule}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {factors.length > 0 && (
            <div className="space-y-1.5 border-t border-slate-200/80 dark:border-white/[0.06] pt-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#848899]">
                Live Factor Score Contributions
              </div>
              <div className="space-y-1">
                {factors.map((f) => {
                  const statusColor =
                    f.status === 'PASS'
                      ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 border-emerald-500/30'
                      : f.status === 'BLOCK'
                        ? 'text-rose-700 dark:text-rose-300 bg-rose-500/12 border-rose-500/35'
                        : f.status === 'WARN'
                          ? 'text-amber-800 dark:text-amber-300 bg-amber-500/12 border-amber-500/35'
                          : 'text-slate-600 dark:text-[#9CA2B4] bg-slate-100 dark:bg-white/[0.05] border-slate-200 dark:border-white/[0.08]';
                  const deltaText =
                    f.scoreDelta > 0
                      ? `+${f.scoreDelta}`
                      : f.scoreDelta < 0
                        ? `${f.scoreDelta}`
                        : '0';
                  return (
                    <div
                      key={f.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/70 dark:border-white/[0.05] bg-slate-50/80 dark:bg-[#141720] px-2.5 py-1.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-slate-800 dark:text-white">
                            {f.label}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500 dark:text-[#8B90A2] truncate">
                            {f.value}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-[#848899]">
                          {f.detail}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                        <span
                          className={`text-[10.5px] font-bold ${
                            f.scoreDelta > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : f.scoreDelta < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-500 dark:text-[#848899]'
                          }`}
                        >
                          {deltaText} pts
                        </span>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold ${statusColor}`}
                        >
                          {f.status}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function FullTradeSignalsView({
  selectedSymbol,
  marketMode,
  coinSignals,
  allSignals,
  regime,
  btcBias,
  derivatives,
  strictAPlusOnly,
  onToggleStrictAPlus,
  pairs,
  liveSelectedPrice,
  loading,
  lastUpdatedAt,
  tradeBySignalId,
  tradeBySymbolStyle,
  activePlan,
  accountEquityUsd,
  onRefresh,
  onViewOnChart,
  onLoadInTicket,
  onOpenPaperLab,
  onExecuteOnBinance,
  brainState,
}: FullTradeSignalsViewProps) {
  const [scope, setScope] = useState<SignalScope>('market');
  const [styleFilter, setStyleFilter] = useState<StyleFilter>('ALL');
  const [nowTs, setNowTs] = useState<number>(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowTs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const priceLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of pairs) map.set(p.symbol, p.price);
    if (liveSelectedPrice > 0) map.set(selectedSymbol, liveSelectedPrice);
    return map;
  }, [pairs, selectedSymbol, liveSelectedPrice]);

  const baseList = scope === 'selected' ? coinSignals : allSignals;

  const filteredSignals = useMemo(() => {
    if (styleFilter === 'ALL') return baseList;
    return baseList.filter((s) => s.style === styleFilter);
  }, [baseList, styleFilter]);

  const styleCounts = useMemo(() => {
    const counts: Record<StyleFilter, number> = {
      ALL: baseList.length,
      SCALP: 0,
      INTRADAY: 0,
      BREAKOUT: 0,
      SWING: 0,
    };
    for (const s of baseList) counts[s.style]++;
    return counts;
  }, [baseList]);

  const aPlusCounts = useMemo(() => {
    let passed = 0;
    let wait = 0;
    for (const s of filteredSignals) {
      if (s.isBearishWarning) continue;
      if (s.aPlusStatus === 'PASSED') passed++;
      else if (s.aPlusStatus === 'BLOCKED') wait++;
    }
    return { passed, wait };
  }, [filteredSignals]);

  const selectedBase = stripUsdt(selectedSymbol);

  return (
    <div className="space-y-4" data-testid="full-trade-signals-view">
      {/* Compact Derivatives & Regime Strip — STRICTLY HIDDEN IN SPOT MODE */}
      {marketMode === 'futures' && (
        <div
          data-testid="derivatives-regime-strip"
          className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-3.5 sm:p-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 font-mono tabular-nums">
            {/* 1. Market Regime (ADX 14 + BB Width) */}
            <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.06] bg-slate-50/80 dark:bg-[#12141B] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#848899]">
                  {selectedBase} Regime (ADX 14)
                </span>
                {regime && (
                  <span
                    className={`rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${getRegimeBadgeClass(
                      regime.regime
                    )}`}
                  >
                    {regime.label}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-baseline gap-2.5 text-xs">
                <span className="font-bold text-slate-900 dark:text-white">
                  ADX {regime ? regime.adx14.toFixed(1) : '--'}
                </span>
                <span className="text-[11px] text-slate-600 dark:text-[#9CA2B4]">
                  BBW {regime ? `${regime.bbBandwidthPct.toFixed(2)}%` : '--'}
                </span>
              </div>
              <div className="mt-0.5 font-sans text-[10.5px] text-slate-500 dark:text-[#7D8294] truncate">
                {regime
                  ? `+DI ${regime.plusDi.toFixed(1)} / -DI ${regime.minusDi.toFixed(1)}`
                  : 'Evaluating Wilder ADX(14)...'}
              </div>
            </div>

            {/* 2. BTC Macro Correlation Bias */}
            <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.06] bg-slate-50/80 dark:bg-[#12141B] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#848899]">
                  BTC Macro Guard
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                    btcBias?.bias === 'BULLISH'
                      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : btcBias?.bias === 'BEARISH'
                        ? 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                        : 'border-slate-300 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4]'
                  }`}
                >
                  {btcBias?.bias === 'BULLISH' ? (
                    <TrendingUp className="h-3 w-3" />
                  ) : btcBias?.bias === 'BEARISH' ? (
                    <TrendingDown className="h-3 w-3" />
                  ) : (
                    <Activity className="h-3 w-3" />
                  )}
                  {btcBias?.label ?? 'BTC Neutral'}
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2 text-xs">
                <span className="font-bold text-slate-900 dark:text-white">
                  {btcBias && btcBias.price > 0 ? `$${formatPrice(btcBias.price)}` : '--'}
                </span>
                {btcBias && btcBias.price > 0 && (
                  <span
                    className={`text-[11px] font-semibold ${
                      btcBias.momentum15mPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    15m {formatSignedPct(btcBias.momentum15mPct, 2)}
                  </span>
                )}
              </div>
              <div className="mt-0.5 font-sans text-[10.5px] text-slate-500 dark:text-[#7D8294] truncate">
                {btcBias && btcBias.price > 0
                  ? `${btcBias.price >= btcBias.ema50 ? 'Above' : 'Below'} EMA50 & ${
                      btcBias.price >= btcBias.vwap ? 'Above' : 'Below'
                    } VWAP`
                  : 'Tracking BTCUSDT 15m/1h structure'}
              </div>
            </div>

            {/* 3. Futures Funding Rate & Mark Price */}
            <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.06] bg-slate-50/80 dark:bg-[#12141B] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#848899]">
                  Futures Funding (8h)
                </span>
                <span className="rounded-md border border-purple-500/30 bg-purple-500/10 px-1.5 py-0.5 text-[9.5px] font-bold text-purple-700 dark:text-[#E5B3FF]">
                  USD-M PERP
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline gap-2 text-xs">
                <span
                  className={`font-bold ${
                    !derivatives || derivatives.isFallback
                      ? 'text-slate-600 dark:text-[#9CA2B4]'
                      : derivatives.fundingRatePct >= 0.05
                        ? 'text-rose-600 dark:text-rose-400'
                        : derivatives.fundingRatePct <= -0.05
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {derivatives
                    ? `${derivatives.fundingRatePct >= 0 ? '+' : ''}${derivatives.fundingRatePct.toFixed(4)}%`
                    : '--'}
                </span>
                {derivatives && derivatives.markPrice > 0 && (
                  <span className="text-[11px] text-slate-500 dark:text-[#8B90A2]">
                    Mark ${formatPrice(derivatives.markPrice)}
                  </span>
                )}
              </div>
              <div className="mt-0.5 font-sans text-[10.5px] text-slate-500 dark:text-[#7D8294] truncate">
                {derivatives?.isFallback
                  ? 'Graceful fallback active'
                  : 'Crowded >= +0.05% / <= -0.05%'}
              </div>
            </div>

            {/* 4. Open Interest & Derivatives Bias */}
            <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.06] bg-slate-50/80 dark:bg-[#12141B] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#848899]">
                  Open Interest &amp; Flow
                </span>
                {derivatives && (
                  <span
                    className={`rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${getDerivativesBadgeClass(
                      derivatives.classification
                    )}`}
                  >
                    {derivatives.label}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-baseline gap-2 text-xs">
                <span className="font-bold text-slate-900 dark:text-white">
                  {derivatives && derivatives.openInterestUsd > 0
                    ? formatCompactUsd(derivatives.openInterestUsd)
                    : '--'}
                </span>
                {derivatives && !derivatives.isFallback && (
                  <>
                    <span
                      className={`text-[11px] font-semibold ${
                        derivatives.oiDelta15mPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      15m {formatSignedPct(derivatives.oiDelta15mPct, 2)}
                    </span>
                    <span className="text-[10.5px] text-slate-500 dark:text-[#848899]">
                      1h {formatSignedPct(derivatives.oiDelta1hPct, 2)}
                    </span>
                  </>
                )}
              </div>
              <div className="mt-0.5 font-sans text-[10.5px] text-slate-500 dark:text-[#7D8294] truncate">
                {derivatives ? derivatives.detail : 'Fetching Binance Futures OI...'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Scope, Style & A+ Strict Filter Controls Bar */}
      <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Trade Signal Scope"
            className="inline-flex rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#12141C] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'selected'}
              onClick={() => setScope('selected')}
              className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                scope === 'selected'
                  ? 'bg-[#4B7BFF] text-white shadow-sm'
                  : 'text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {selectedBase}/USDT Setups ({coinSignals.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'market'}
              onClick={() => setScope('market')}
              className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                scope === 'market'
                  ? 'bg-[#4B7BFF] text-white shadow-sm'
                  : 'text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              All Market Signals ({allSignals.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Strict A+ Setup Only Filter Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={strictAPlusOnly}
              data-testid="strict-aplus-toggle"
              onClick={() => onToggleStrictAPlus(!strictAPlusOnly)}
              className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                strictAPlusOnly
                  ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                  : 'border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] text-slate-700 dark:text-[#C8CDDC]'
              }`}
            >
              <ShieldCheck
                className={`h-3.5 w-3.5 ${
                  strictAPlusOnly
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-[#7D8294]'
                }`}
              />
              <span>A+ Strict Filter</span>
              <span
                className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                  strictAPlusOnly ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-white/20'
                }`}
              >
                <span
                  className={`h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
                    strictAPlusOnly ? 'translate-x-3' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>

            {lastUpdatedAt && (
              <span className="hidden sm:inline font-mono text-[11px] text-slate-500 dark:text-[#7D8294] tabular-nums">
                Scanned {formatTimeClock(lastUpdatedAt)}
              </span>
            )}
            <button
              type="button"
              onClick={onOpenPaperLab}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-blue-500/35 bg-blue-500/12 dark:bg-[#4B7BFF]/15 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-[#A4BFFF] hover:bg-blue-500/20 transition-colors whitespace-nowrap"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>Paper Lab</span>
            </button>
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Rescan full trade signals"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.09] transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Rescan</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Filter by trade style"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(['ALL', 'SCALP', 'INTRADAY', 'BREAKOUT', 'SWING'] as StyleFilter[]).map((st) => {
              const active = styleFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStyleFilter(st)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'border-blue-500/50 bg-blue-500/15 dark:bg-[#4B7BFF]/20 text-blue-800 dark:text-white'
                      : 'border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#14161E] text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{st === 'ALL' ? 'All Styles' : st}</span>
                  <span className="font-mono text-[10.5px] opacity-80 tabular-nums">
                    {styleCounts[st]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              <span>{aPlusCounts.passed} A+ Ready</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] px-2 py-0.5 text-slate-600 dark:text-[#9CA2B4]">
              <Ban className="h-3 w-3" />
              <span>{aPlusCounts.wait} WAIT Filtered</span>
            </span>
            {marketMode === 'spot' && btcBias && btcBias.price > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold ${
                  btcBias.bias === 'BULLISH'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : btcBias.bias === 'BEARISH'
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : 'border-slate-200 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4]'
                }`}
              >
                {btcBias.label} ({formatSignedPct(btcBias.momentum15mPct, 2)})
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Signal Cards Grid */}
      {loading && filteredSignals.length === 0 ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-64 rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-slate-100 dark:bg-white/[0.03] animate-pulse"
            />
          ))}
        </div>
      ) : filteredSignals.length === 0 ? (
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-8 text-center space-y-2">
          <Sparkles className="mx-auto h-6 w-6 text-[#4B7BFF]" />
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            No {styleFilter === 'ALL' ? '' : styleFilter} setups match this filter right now.
          </p>
          <p className="text-xs text-slate-500 dark:text-[#7D8294]">
            Switch to All Styles or All Market Signals to inspect live limit setups across Binance.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filteredSignals.map((sig) => {
            const isSpot = sig.marketMode === 'spot';
            const isBearishWarning = Boolean(sig.isBearishWarning);
            const isBlockedAPlus = sig.aPlusStatus === 'BLOCKED';
            const renderAsWaitCard = strictAPlusOnly && !isBearishWarning && isBlockedAPlus;
            const isLong = sig.direction === 'LONG';
            const styleMeta = getStyleMeta(sig.style);
            const livePx = priceLookup.get(sig.symbol) ?? sig.referencePrice;
            const distToEntryPct =
              livePx > 0 ? ((sig.entryPrice - livePx) / livePx) * 100 : 0;
            const linkedTrade =
              isBearishWarning || isBlockedAPlus
                ? undefined
                : tradeBySignalId.get(sig.id) ??
                  tradeBySymbolStyle.get(`${sig.marketMode}:${sig.symbol}:${sig.style}`) ??
                  tradeBySymbolStyle.get(`${sig.symbol}:${sig.style}`);
            const paperBadge = getPaperBadge(linkedTrade);
            const expiryText = formatCountdown(sig.expiresAt - nowTs);

            if (isBearishWarning) {
              return (
                <article
                  key={sig.id}
                  data-testid="spot-bearish-warning-card"
                  className="glass-surface rounded-2xl border border-amber-500/35 bg-amber-50/70 dark:bg-gradient-to-br dark:from-amber-500/[0.08] dark:via-[#17161D] dark:to-[#12131A] p-4 sm:p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <CoinIcon symbol={sig.symbol} size={24} />
                        <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 dark:text-amber-200">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300" />
                          BEARISH WARNING / AVOID
                        </span>

                        <h3 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                          {sig.baseAsset}
                          <span className="text-slate-500 dark:text-[#7D8294] font-normal">/USDT</span>
                        </h3>

                        <span className="inline-flex items-center rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                          SPOT • 1x • NO LIQ
                        </span>

                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${styleMeta.colorClass}`}
                        >
                          {styleMeta.label} · {sig.timeframeLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                        <span className="font-bold text-amber-800 dark:text-amber-200">
                          {sig.confidencePct}%
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-[#7D8294]">
                          {formatTimeClock(sig.createdAt)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center rounded-md border border-slate-300 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
                        NOT SENT TO SPOT PAPER TRADER
                      </span>
                      <span className="font-mono text-[11px] text-slate-600 dark:text-[#8B90A2] tabular-nums">
                        Spot Price ${formatPrice(livePx)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-amber-500/25 bg-white dark:bg-[#141319] px-3.5 py-3 space-y-1.5 text-[11.5px] leading-snug text-slate-700 dark:text-[#D6DAE6]">
                    <p>{sig.reasoning[0]}</p>
                    <p className="text-amber-800 dark:text-amber-200/85">{sig.reasoning[1]}</p>
                    <StrategyBlueprintCollapsible signal={sig} />
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] text-slate-600 dark:text-[#8B90A2]">
                      Spot Short Selling is disabled. Switch to USD-M Futures for Short setups.
                    </span>
                    <button
                      type="button"
                      onClick={() => onViewOnChart(sig)}
                      className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.1] transition-colors whitespace-nowrap"
                    >
                      <CandlestickChart className="h-3.5 w-3.5" />
                      <span>Inspect Chart</span>
                    </button>
                  </div>
                </article>
              );
            }

            if (renderAsWaitCard) {
              return (
                <article
                  key={sig.id}
                  data-testid="wait-signal-card"
                  className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#12141B] p-4 sm:p-5 flex flex-col justify-between gap-3.5"
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <CoinIcon symbol={sig.symbol} size={24} />
                        <span className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-white/[0.14] bg-slate-200/80 dark:bg-white/[0.07] px-2 py-0.5 font-mono text-[11px] font-bold text-slate-800 dark:text-[#E2E6F2]">
                          <Ban className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                          NO A+ SETUP — WAIT
                        </span>

                        <h3 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                          {sig.baseAsset}
                          <span className="text-slate-500 dark:text-[#7D8294] font-normal">/USDT</span>
                        </h3>

                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${styleMeta.colorClass}`}
                        >
                          {styleMeta.label} · {sig.timeframeLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                        <span className="font-bold text-slate-600 dark:text-[#9CA2B4]">
                          {sig.confidencePct}%
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-[#7D8294]">
                          {formatTimeClock(sig.createdAt)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center rounded-md border border-slate-300 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
                        AUTO-PAPER BLOCKED
                      </span>
                      {sig.btcAlignment && (
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${getBtcBadgeClass(
                            sig.btcAlignment
                          )}`}
                        >
                          {sig.btcAlignment.badgeLabel}
                        </span>
                      )}
                      {sig.regime && (
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${getRegimeBadgeClass(
                            sig.regime.regime
                          )}`}
                        >
                          {sig.regime.label} · ADX {sig.regime.adx14.toFixed(1)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Exact Blocking Reasons */}
                  <div className="rounded-xl border border-rose-500/20 bg-white dark:bg-[#0F1117] px-3.5 py-3 space-y-2">
                    <div className="text-[10.5px] font-bold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                      Blocked by Institutional A+ Gate
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(sig.aPlusBlockReasons ?? []).map((reason, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 font-mono text-[10.5px] font-semibold text-rose-700 dark:text-rose-200"
                        >
                          <ShieldAlert className="h-3 w-3 shrink-0" />
                          <span>{reason}</span>
                        </span>
                      ))}
                    </div>
                    <StrategyBlueprintCollapsible signal={sig} />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <span className="font-mono text-[11px] text-slate-500 dark:text-[#848899] tabular-nums">
                      Candidate {isSpot ? 'BUY' : sig.direction} · Mkt ${formatPrice(livePx)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onViewOnChart(sig)}
                      className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.1] transition-colors whitespace-nowrap"
                    >
                      <CandlestickChart className="h-3.5 w-3.5" />
                      <span>Inspect Chart</span>
                    </button>
                  </div>
                </article>
              );
            }

            return (
              <article
                key={sig.id}
                data-testid="trade-signal-card"
                className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] hover:border-slate-300 dark:hover:border-white/[0.12] p-4 sm:p-5 flex flex-col justify-between gap-4 transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <CoinIcon symbol={sig.symbol} size={26} />
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[11px] font-bold ${
                          isLong
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {isLong ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        {isSpot ? 'BUY (LONG)' : sig.direction}
                      </span>

                      <h3 className="text-[15px] font-bold text-slate-900 dark:text-white tracking-tight">
                        {sig.baseAsset}
                        <span className="text-slate-500 dark:text-[#7D8294] font-normal">/USDT</span>
                      </h3>

                      <span
                        className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          isSpot
                            ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'border-purple-500/35 bg-purple-500/12 text-purple-700 dark:text-[#E5B3FF]'
                        }`}
                      >
                        {isSpot ? 'SPOT • 1x • NO LIQ' : 'FUTURES PERP'}
                      </span>

                      <span
                        className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${styleMeta.colorClass}`}
                      >
                        {styleMeta.label} · {sig.timeframeLabel}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {sig.confidencePct}%
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-[#7D8294]">
                        {formatTimeClock(sig.createdAt)}
                      </span>
                    </div>
                  </div>

                  {/* Status + Institutional Badges Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {sig.aPlusStatus === 'PASSED' ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          A+ SETUP
                        </span>
                      ) : isBlockedAPlus ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="h-3 w-3" />
                          NON-A+ (STRICT OFF)
                        </span>
                      ) : null}

                      {sig.btcAlignment && (
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${getBtcBadgeClass(
                            sig.btcAlignment
                          )}`}
                        >
                          {sig.btcAlignment.badgeLabel}
                        </span>
                      )}

                      {sig.regime && (
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${getRegimeBadgeClass(
                            sig.regime.regime
                          )}`}
                        >
                          ADX {sig.regime.adx14.toFixed(1)}
                        </span>
                      )}

                      {brainState && (() => {
                        const edge = scoreTradeSetup(
                          {
                            symbol: sig.symbol,
                            style: sig.style,
                            regime: sig.regime?.regime,
                            btcAlignment: sig.btcAlignment?.badgeLabel,
                            timestampMs: sig.createdAt,
                          },
                          brainState
                        );
                        const edgeColor =
                          edge.confidenceScore >= 65
                            ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : edge.confidenceScore < 42
                              ? 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                              : 'border-blue-500/35 bg-blue-500/10 text-blue-700 dark:text-[#A5C0FF]';
                        return (
                          <span
                            data-testid="algo-edge-badge"
                            title={edge.reasons.join(' · ')}
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${edgeColor}`}
                          >
                            Algo Edge: {edge.confidenceScore}/100
                          </span>
                        );
                      })()}

                      <button
                        type="button"
                        onClick={onOpenPaperLab}
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold transition-opacity hover:opacity-85 ${paperBadge.className}`}
                      >
                        {paperBadge.label}
                      </button>
                    </div>

                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 dark:text-[#8B90A2] tabular-nums">
                      <Clock className="h-3 w-3 text-slate-400 dark:text-[#6E7488]" />
                      <span>Expires {expiryText}</span>
                    </span>
                  </div>
                </div>

                {/* Limit Entry + Stop Loss + R:R Strip */}
                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                  <div className="rounded-xl border border-blue-500/30 bg-blue-500/[0.08] p-2.5">
                    <div className="font-sans text-[10px] font-semibold uppercase tracking-wide text-blue-700 dark:text-[#9EB8FF]">
                      {isSpot ? 'Spot Buy Entry' : 'Limit Entry'}
                    </div>
                    <div className="mt-1 text-[13px] font-bold text-slate-900 dark:text-white">
                      ${formatPrice(sig.entryPrice)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-600 dark:text-[#9CA6C2]">
                      {formatSignedPct(distToEntryPct, 2)} vs mkt
                    </div>
                  </div>

                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/[0.08] p-2.5">
                    <div className="flex items-center gap-1 font-sans text-[10px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                      <ShieldAlert className="h-3 w-3" />
                      <span>Stop Loss</span>
                    </div>
                    <div className="mt-1 text-[13px] font-bold text-slate-900 dark:text-white">
                      ${formatPrice(sig.stopLoss)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-rose-700/85 dark:text-rose-300/85">
                      -{sig.riskPct.toFixed(2)}% risk
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#14161E] p-2.5">
                    <div className="flex items-center gap-1 font-sans text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-[#9CA2B4]">
                      <Target className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                      <span>Weighted R:R</span>
                    </div>
                    <div className="mt-1 text-[13px] font-bold text-emerald-700 dark:text-emerald-300">
                      1 : {sig.riskRewardRatio.toFixed(2)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 dark:text-[#7D8294]">
                      Mkt ${formatPrice(livePx)}
                    </div>
                  </div>
                </div>

                {/* Safe Leverage Strip */}
                <div
                  data-testid="signal-leverage-strip"
                  className="rounded-xl border border-blue-500/25 bg-slate-50 dark:bg-[#121520] px-3 py-2.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isSpot ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 font-mono text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
                          <ShieldCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                          SPOT • 1x • NO LIQ
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2 py-0.5 font-mono text-[10.5px] font-bold text-blue-700 dark:text-[#B3C8FF]">
                          <ShieldCheck className="h-3 w-3 text-[#4B7BFF]" />
                          {sig.recommendedLeverage}x {sig.recommendedMarginMode}
                        </span>
                      )}
                      <span className="inline-flex items-center rounded-md border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:text-[#D6DAE6]">
                        {sig.suggestedOrderLabel}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 font-mono text-[10.5px] tabular-nums">
                      <span className="text-slate-600 dark:text-[#9CA2B4]">
                        {activePlan.code} Risk{' '}
                        <strong className="text-slate-900 dark:text-white">
                          $
                          {activePlan.riskSizingMode === 'FIXED_USD'
                            ? (activePlan.fixedRiskUsd ?? 100).toFixed(0)
                            : ((accountEquityUsd * activePlan.riskPerTradePct) / 100).toFixed(0)}
                        </strong>
                      </span>
                      {!isSpot && sig.estimatedLiqPrice > 0 && (
                        <span className="text-amber-700 dark:text-amber-300 font-semibold">
                          Liq ${formatPrice(sig.estimatedLiqPrice)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] text-slate-600 dark:text-[#969CB0]">
                    <span className="inline-flex items-center gap-1">
                      <Zap className="h-3 w-3 text-[#C65BF7]" />
                      <span>{sig.trailingStopSuggestion.label}</span>
                    </span>
                    <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-300/90 tabular-nums">
                      {isSpot
                        ? '0.10% Spot Fee · Own Underlying Asset'
                        : 'SL protected >1.6x before Liq'}
                    </span>
                  </div>
                </div>

                {/* 3 Take Profit Targets Strip */}
                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                  {[
                    {
                      label: 'TP1',
                      alloc: `${activePlan.tpSplits[0]}% · BE`,
                      price: sig.tp1,
                      pct: sig.tp1Pct,
                      roe: sig.tp1RoePct,
                    },
                    {
                      label: 'TP2',
                      alloc: `${activePlan.tpSplits[1]}%`,
                      price: sig.tp2,
                      pct: sig.tp2Pct,
                      roe: sig.tp2RoePct,
                    },
                    {
                      label: 'TP3',
                      alloc: `${activePlan.tpSplits[2]}%`,
                      price: sig.tp3,
                      pct: sig.tp3Pct,
                      roe: sig.tp3RoePct,
                    },
                  ].map((tp) => (
                    <div
                      key={tp.label}
                      className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-bold text-emerald-700 dark:text-emerald-300">
                          {tp.label}
                        </span>
                        <span className="text-slate-500 dark:text-[#848899]">{tp.alloc}</span>
                      </div>
                      <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-white">
                        ${formatPrice(tp.price)}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                        <span className="text-emerald-600 dark:text-emerald-400">
                          +{tp.pct.toFixed(2)}%
                        </span>
                        {!isSpot && sig.recommendedLeverage > 1 && (
                          <span className="font-bold text-blue-700 dark:text-[#A5BFFF]">
                            +{tp.roe.toFixed(0)}% ROE
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-white/[0.05] bg-slate-50 dark:bg-[#12141B] px-3 py-2.5 space-y-1 text-[11.5px] leading-snug text-slate-700 dark:text-[#C8CDDC]">
                  <p>{sig.reasoning[0]}</p>
                  <p className="text-slate-500 dark:text-[#969CB0]">{sig.reasoning[1]}</p>
                  <StrategyBlueprintCollapsible signal={sig} />
                  <TriggerAuditCollapsible snapshot={sig.triggerSnapshot} compact />
                </div>

                {/* Actions Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onViewOnChart(sig)}
                    aria-label={`View on Chart — ${sig.baseAsset} ${sig.style}`}
                    className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#4B7BFF] px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#3B6BEF] transition-colors whitespace-nowrap"
                  >
                    <CandlestickChart className="h-3.5 w-3.5" />
                    <span>View on Chart</span>
                  </button>

                  <button
                    type="button"
                    data-testid="load-signal-in-ticket"
                    onClick={() => onLoadInTicket(sig)}
                    aria-label={`Load in Ticket — ${sig.baseAsset} ${sig.style}`}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/20 transition-colors whitespace-nowrap"
                  >
                    <Zap className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Load in Ticket</span>
                  </button>

                  <button
                    type="button"
                    onClick={onOpenPaperLab}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.09] transition-colors whitespace-nowrap"
                  >
                    <FlaskConical className="h-3.5 w-3.5 text-[#C65BF7]" />
                    <span>Track Live</span>
                  </button>

                  {onExecuteOnBinance && !(isSpot && sig.direction === 'SHORT') && (
                    <button
                      type="button"
                      data-testid="execute-signal-on-binance"
                      onClick={() => onExecuteOnBinance(sig)}
                      aria-label={`Execute on Binance — ${sig.baseAsset} ${sig.style}`}
                      className="inline-flex min-h-[40px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-amber-500/45 bg-amber-500/15 px-3.5 py-2 text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-500/25 transition-colors whitespace-nowrap"
                    >
                      <Send className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                      <span>Execute on Binance</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-center text-[11.5px] text-amber-900 dark:text-amber-200/90">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>
          Automated algorithmic technical setups for educational &amp; paper-trading evaluation only
          — not financial advice.
        </span>
      </div>
    </div>
  );
}
