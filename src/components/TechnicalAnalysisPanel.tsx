import {
  Activity,
  AlertTriangle,
  Crosshair,
  Gauge,
  RefreshCw,
  ShieldCheck,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  KeyLevelZone,
  MarketMode,
  SignalVerdict,
  TechnicalAnalysisReport,
  TrendBias,
} from '../types/market';
import { formatPrice, formatSignedPct, formatTimeClock, stripUsdt } from '../utils/format';
import { CoinIcon } from './CoinIcon';
import { useTheme } from '../hooks/useTheme';

interface TechnicalAnalysisPanelProps {
  symbol: string;
  marketMode: MarketMode;
  report: TechnicalAnalysisReport | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpenChart?: () => void;
}

function getVerdictTheme(verdict: SignalVerdict): {
  badge: string;
  arcColor: string;
  text: string;
} {
  switch (verdict) {
    case 'STRONG BUY':
      return {
        badge:
          'bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/40',
        arcColor: '#16A34A',
        text: 'text-emerald-600 dark:text-emerald-400',
      };
    case 'BUY':
      return {
        badge:
          'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
        arcColor: '#10B981',
        text: 'text-emerald-600 dark:text-emerald-300',
      };
    case 'SELL':
      return {
        badge: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30',
        arcColor: '#F43F5E',
        text: 'text-rose-600 dark:text-rose-300',
      };
    case 'STRONG SELL':
      return {
        badge:
          'bg-rose-500/15 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300 border-rose-500/40',
        arcColor: '#E11D48',
        text: 'text-rose-600 dark:text-rose-400',
      };
    case 'NEUTRAL':
    default:
      return {
        badge: 'bg-blue-500/12 dark:bg-[#4B7BFF]/15 text-blue-700 dark:text-[#98B4FF] border-blue-500/35',
        arcColor: '#4B7BFF',
        text: 'text-blue-600 dark:text-[#89A9FF]',
      };
  }
}

function getBiasBadge(bias: TrendBias): string {
  if (bias === 'bullish')
    return 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 border-emerald-500/30';
  if (bias === 'bearish')
    return 'text-rose-700 dark:text-rose-300 bg-rose-500/12 border-rose-500/30';
  return 'text-slate-600 dark:text-[#9CA2B4] bg-slate-100 dark:bg-white/[0.05] border-slate-200 dark:border-white/[0.09]';
}

function getLevelColor(type: KeyLevelZone['type']): string {
  switch (type) {
    case 'whale_bid':
    case 'support':
      return 'text-emerald-700 dark:text-emerald-300';
    case 'whale_ask':
    case 'resistance':
      return 'text-rose-700 dark:text-rose-300';
  }
}

export function TechnicalAnalysisPanel({
  symbol,
  marketMode,
  report,
  loading,
  error,
  onRefresh,
  onOpenChart,
}: TechnicalAnalysisPanelProps) {
  const { isDark } = useTheme();
  const baseAsset = stripUsdt(symbol);

  if (error && !report) {
    return (
      <section
        aria-label="Automated Technical Analysis"
        className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-6 text-center space-y-3"
      >
        <p className="text-sm font-semibold text-slate-900 dark:text-white">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#4B7BFF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B6BEF]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry Analysis</span>
        </button>
      </section>
    );
  }

  if (loading && !report) {
    return (
      <section
        aria-label="Loading Automated Technical Analysis"
        aria-busy="true"
        className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-5 sm:p-6 space-y-4"
      >
        <div className="h-6 w-52 rounded-lg bg-slate-200 dark:bg-white/[0.06] animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-44 rounded-2xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
          <div className="h-44 rounded-2xl bg-slate-100 dark:bg-white/[0.04] animate-pulse" />
        </div>
      </section>
    );
  }

  if (!report) return null;

  const theme = getVerdictTheme(report.verdict);
  const normalized = (report.compositeScore + 100) / 200;
  const needleAngleDeg = -90 + normalized * 180;
  const arcLen = 220;
  const dashOffset = arcLen * (1 - normalized);

  return (
    <section
      aria-label="Automated Signal and Technical Analysis Engine"
      className="space-y-5"
      data-testid="technical-analysis-panel"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CoinIcon symbol={symbol} size={28} />
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-[18px] sm:text-[20px] font-bold tracking-tight text-slate-900 dark:text-white">
                {baseAsset}/USDT Automated Signal &amp; TA
              </h2>
              <span className="font-mono text-xs text-slate-500 dark:text-[#7D8294] tabular-nums">
                {marketMode === 'spot' ? 'Spot' : 'USD-M'} · Updated {formatTimeClock(report.updatedAt)}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-[#7D8294]">
              Client-side multi-timeframe quantitative confluence (15m · 1h · 4h) + live order book flow
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onOpenChart && (
            <button
              type="button"
              onClick={onOpenChart}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors"
            >
              <Crosshair className="h-3.5 w-3.5 text-[#4B7BFF]" />
              <span>Open Chart</span>
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh technical analysis"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#3B6BEF] transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Recalculate</span>
          </button>
        </div>
      </div>

      {/* Top Row: Confluence Gauge + Market Structure Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-[310px_1fr] gap-4">
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-5 flex flex-col items-center justify-between">
          <div className="flex w-full items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              <Gauge className="h-4 w-4 text-[#4B7BFF]" />
              <span>Confluence Meter</span>
            </span>
            <span className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
              {report.confidencePct}% conf
            </span>
          </div>

          <div className="relative mt-3 flex flex-col items-center">
            <svg
              width="210"
              height="118"
              viewBox="0 0 210 118"
              className="overflow-visible"
              aria-label={`Confluence verdict ${report.verdict}, confidence ${report.confidencePct} percent`}
            >
              <defs>
                <linearGradient id="taGaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#F43F5E" />
                  <stop offset="50%" stopColor="#4B7BFF" />
                  <stop offset="100%" stopColor="#22C55E" />
                </linearGradient>
              </defs>
              <path
                d="M 20 105 A 85 85 0 0 1 190 105"
                fill="none"
                stroke={isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.1)'}
                strokeWidth="12"
                strokeLinecap="round"
              />
              <path
                d="M 20 105 A 85 85 0 0 1 190 105"
                fill="none"
                stroke="url(#taGaugeGrad)"
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={arcLen}
                strokeDashoffset={dashOffset}
                className="transition-all duration-500 ease-out"
              />
              <g
                style={{
                  transform: `rotate(${needleAngleDeg}deg)`,
                  transformOrigin: '105px 105px',
                  transition: 'transform 450ms cubic-bezier(0.16, 1, 0.3, 1)',
                }}
              >
                <line
                  x1="105"
                  y1="105"
                  x2="105"
                  y2="34"
                  stroke={theme.arcColor}
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <circle cx="105" cy="105" r="6" fill={theme.arcColor} />
                <circle cx="105" cy="105" r="2.5" fill={isDark ? '#0E1016' : '#FFFFFF'} />
              </g>
            </svg>

            <span
              className={`-mt-2 inline-flex items-center rounded-xl border px-3.5 py-1 font-mono text-xs font-bold tracking-wide ${theme.badge}`}
              data-testid="ta-verdict-badge"
            >
              {report.verdict}
            </span>
          </div>

          <div className="mt-4 grid w-full grid-cols-3 gap-2 border-t border-slate-200 dark:border-white/[0.06] pt-3.5">
            {report.timeframes.map((tf) => {
              const dotColor =
                tf.bias === 'bullish'
                  ? 'bg-emerald-500'
                  : tf.bias === 'bearish'
                    ? 'bg-rose-500'
                    : 'bg-slate-400';
              const labelColor =
                tf.bias === 'bullish'
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : tf.bias === 'bearish'
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-slate-600 dark:text-[#9CA2B4]';
              return (
                <div
                  key={tf.interval}
                  className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#14161E] px-2.5 py-2 text-center"
                >
                  <div className="flex items-center justify-center gap-1.5 font-mono text-[11px] font-bold text-slate-900 dark:text-white">
                    <span className={`h-2 w-2 rounded-full ${dotColor}`} />
                    <span>{tf.interval}</span>
                  </div>
                  <div className={`mt-0.5 text-[10px] font-semibold capitalize ${labelColor}`}>
                    {tf.bias}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 dark:text-[#7D8294] tabular-nums">
                    RSI {tf.rsi.toFixed(0)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Market Structure Summary & Analytical Zones */}
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
                <Activity className="h-4 w-4 text-[#C65BF7]" />
                <span>Market Structure Summary</span>
              </span>
              <span className="font-mono text-xs text-slate-500 dark:text-[#8D92A5] tabular-nums">
                Score {report.compositeScore >= 0 ? '+' : ''}
                {report.compositeScore}/100
              </span>
            </div>
            <p className="mt-2.5 text-[13.5px] leading-relaxed text-slate-800 dark:text-[#E2E6F0]">
              {report.marketStructureSummary}
            </p>

            {/* Exact TradingView Parity Numeric Readout Strip (1h Primary) */}
            {report.numericSummary && (
              <div
                data-testid="ta-exact-numeric-strip"
                className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-2 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#12151E] p-2.5 font-mono text-[11px] tabular-nums"
              >
                <div>
                  <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
                    Wilder RSI(14) / ATR(14)
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {report.numericSummary.rsi14 !== null
                      ? report.numericSummary.rsi14.toFixed(2)
                      : '--'}{' '}
                    <span className="text-slate-400">·</span>{' '}
                    {report.numericSummary.atr14 !== null
                      ? `$${formatPrice(report.numericSummary.atr14)}`
                      : '--'}
                  </span>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
                    EMA 9 / EMA 21
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {report.numericSummary.ema9 !== null
                      ? `$${formatPrice(report.numericSummary.ema9)}`
                      : '--'}{' '}
                    /{' '}
                    {report.numericSummary.ema21 !== null
                      ? `$${formatPrice(report.numericSummary.ema21)}`
                      : '--'}
                  </span>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
                    EMA 50 / EMA 200
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {report.numericSummary.ema50 !== null
                      ? `$${formatPrice(report.numericSummary.ema50)}`
                      : '--'}{' '}
                    /{' '}
                    {report.numericSummary.ema200 !== null
                      ? `$${formatPrice(report.numericSummary.ema200)}`
                      : 'Warm-up'}
                  </span>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
                    BB(20,2) Low / Basis
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {report.numericSummary.bbLower !== null
                      ? `$${formatPrice(report.numericSummary.bbLower)}`
                      : '--'}{' '}
                    /{' '}
                    {report.numericSummary.bbMiddle !== null
                      ? `$${formatPrice(report.numericSummary.bbMiddle)}`
                      : '--'}
                  </span>
                </div>
                <div>
                  <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
                    BB(20,2) Upper / VWAP
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {report.numericSummary.bbUpper !== null
                      ? `$${formatPrice(report.numericSummary.bbUpper)}`
                      : '--'}{' '}
                    /{' '}
                    {report.numericSummary.vwap !== null
                      ? `$${formatPrice(report.numericSummary.vwap)}`
                      : '--'}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2.5 border-t border-slate-200 dark:border-white/[0.06] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
                <Target className="h-4 w-4 text-[#FF8E5B]" />
                <span>
                  Analytical Zones to Watch (
                  {report.zones.bias === 'bearish' ? 'Downside Setup' : 'Upside Setup'})
                </span>
              </span>
              <span className="inline-flex items-center gap-1 text-[10.5px] text-slate-500 dark:text-[#848899]">
                <AlertTriangle className="h-3 w-3 text-amber-500" />
                <span>Automated Technical Analysis — Not Financial Advice</span>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
              <div className="rounded-xl border border-blue-500/25 bg-blue-500/[0.08] p-3">
                <div className="font-sans text-[10.5px] font-semibold text-blue-700 dark:text-[#9CB7FF]">
                  Breakout / Entry
                </div>
                <div className="mt-1 text-xs font-bold text-slate-900 dark:text-white">
                  ${formatPrice(report.zones.breakoutZoneLow)}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-[#848899]">
                  to ${formatPrice(report.zones.breakoutZoneHigh)}
                </div>
              </div>

              <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.07] p-3">
                <div className="font-sans text-[10.5px] font-semibold text-rose-700 dark:text-rose-300">
                  Invalidation
                </div>
                <div className="mt-1 text-xs font-bold text-slate-900 dark:text-white">
                  ${formatPrice(report.zones.invalidationPrice)}
                </div>
                <div className="text-[10px] text-rose-700/85 dark:text-rose-300/80">
                  {formatSignedPct(
                    ((report.zones.invalidationPrice - report.price) / Math.max(1e-9, report.price)) *
                      100,
                    2
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] p-3">
                <div className="font-sans text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                  Target Zone 1
                </div>
                <div className="mt-1 text-xs font-bold text-slate-900 dark:text-white">
                  ${formatPrice(report.zones.target1Price)}
                </div>
                <div className="text-[10px] text-emerald-700/85 dark:text-emerald-300/80">
                  {formatSignedPct(
                    ((report.zones.target1Price - report.price) / Math.max(1e-9, report.price)) * 100,
                    2
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] p-3">
                <div className="font-sans text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                  Target Zone 2
                </div>
                <div className="mt-1 text-xs font-bold text-slate-900 dark:text-white">
                  ${formatPrice(report.zones.target2Price)}
                </div>
                <div className="text-[10px] text-emerald-700/85 dark:text-emerald-300/80">
                  {formatSignedPct(
                    ((report.zones.target2Price - report.price) / Math.max(1e-9, report.price)) * 100,
                    2
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Row: Indicator Breakdown Grid + Auto-Detected Key Levels */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.35fr_1fr] gap-4">
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>Indicator Breakdown (1h Primary)</span>
            </span>
            <span className="text-[11px] text-slate-500 dark:text-[#7D8294]">6 live signals</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {report.indicators.map((ind) => (
              <div
                key={ind.id}
                className="flex items-start justify-between gap-2.5 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#14161E] p-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {ind.name}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-[#848899] truncate">
                    {ind.detail}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                    {ind.valueText}
                  </div>
                  <span
                    className={`mt-1 inline-flex rounded-md border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase ${getBiasBadge(
                      ind.bias
                    )}`}
                  >
                    {ind.bias}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              Auto-Detected Key Levels
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#7D8294] tabular-nums">
              Ref ${formatPrice(report.price)}
            </span>
          </div>

          {report.keyLevels.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-[#7D8294] py-4">
              Collecting pivot structure levels for {baseAsset}...
            </p>
          ) : (
            <div className="space-y-2">
              {report.keyLevels.slice(0, 6).map((lvl, idx) => {
                const isSupport = lvl.type === 'support' || lvl.type === 'whale_bid';
                return (
                  <div
                    key={`${lvl.type}-${idx}-${lvl.price}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#14161E] px-3 py-2.5 text-xs"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isSupport ? (
                        <TrendingUp className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <TrendingDown className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                      )}
                      <span className={`truncate font-medium ${getLevelColor(lvl.type)}`}>
                        {lvl.label}
                      </span>
                    </span>

                    <div className="text-right font-mono tabular-nums shrink-0">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        ${formatPrice(lvl.price)}
                      </span>
                      <span className="ml-2 text-[11px] text-slate-500 dark:text-[#7D8294]">
                        {formatSignedPct(lvl.distancePct, 2)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
