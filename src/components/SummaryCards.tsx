import { Activity, ArrowRight, Flame, Pin, Waves } from 'lucide-react';
import type { MarketOverviewStats, NavSection, OpportunitySignal } from '../types/market';
import { formatCompactUsd, formatPrice, formatSignedPct } from '../utils/format';
import { CoinIcon } from './CoinIcon';

interface SummaryCardsProps {
  stats: MarketOverviewStats;
  selectedSymbol: string;
  isSelectedPinned: boolean;
  onTogglePinSelected: () => void;
  onNavigateSection: (section: NavSection) => void;
  recentSignals: OpportunitySignal[];
  onSelectSymbol: (symbol: string) => void;
}

export function SummaryCards({
  stats,
  selectedSymbol,
  isSelectedPinned,
  onTogglePinSelected,
  onNavigateSection,
  recentSignals,
  onSelectSymbol,
}: SummaryCardsProps) {
  const latestMomentum = recentSignals.find(
    (s) => s.type === 'PUMP_SPIKE' || s.type === 'DUMP_ALERT' || s.type === 'VOLUME_SURGE'
  );
  const latestWhale = recentSignals.find(
    (s) =>
      s.type === 'WHALE_BID_WALL' ||
      s.type === 'WHALE_ASK_WALL' ||
      s.type === 'BULLISH_IMBALANCE' ||
      s.type === 'BEARISH_IMBALANCE'
  );

  return (
    <section aria-label="Market Radar Summary" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] sm:text-[22px] font-bold tracking-tight text-slate-900 dark:text-white">
            Market Summary
          </h1>
          <p className="text-[12.5px] text-slate-600 dark:text-[#7D8294] mt-0.5">
            Real-time momentum, order book imbalance, and whale wall detection
          </p>
        </div>

        <button
          type="button"
          onClick={onTogglePinSelected}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4B7BFF] ${
            isSelectedPinned
              ? 'bg-white dark:bg-white/[0.09] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.12] hover:bg-slate-100 dark:hover:bg-white/[0.14]'
              : 'bg-[#4B7BFF] text-white shadow-sm hover:bg-[#3B6BEF]'
          }`}
        >
          <CoinIcon symbol={selectedSymbol} size={18} />
          <Pin className={`h-3.5 w-3.5 ${isSelectedPinned ? 'fill-current text-[#4B7BFF]' : ''}`} />
          <span>{isSelectedPinned ? `Pinned ${selectedSymbol}` : `Pin ${selectedSymbol}`}</span>
        </button>
      </div>

      {/* 3 Signature Vibrant Gradient Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* Card 1: Coral-Orange — Active Signals */}
        <button
          type="button"
          onClick={() => onNavigateSection('radar')}
          className="hero-card-coral group relative overflow-hidden rounded-[22px] p-5 text-left text-white transition-transform duration-200 ease-out hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4B7BFF]"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-8 -top-10 h-44 w-28 rotate-[24deg] rounded-3xl bg-white/[0.14] transition-transform duration-300 group-hover:translate-x-1 group-hover:-translate-y-1"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-6 top-10 h-32 w-20 rotate-[24deg] rounded-2xl bg-white/[0.08]"
          />

          <div className="relative z-10 flex items-center justify-between">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/20 backdrop-blur-sm">
              <Flame className="h-5 w-5 text-white" />
            </span>
            {latestMomentum && (
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectSymbol(latestMomentum.symbol);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-black/25 px-2.5 py-1 text-[11px] font-semibold backdrop-blur-sm opacity-95 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:bg-black/35"
              >
                <CoinIcon symbol={latestMomentum.symbol} size={16} />
                <span>
                  {latestMomentum.baseAsset} {formatSignedPct(latestMomentum.change1mPct, 1)}
                </span>
              </span>
            )}
          </div>

          <div className="relative z-10 mt-6 flex items-end justify-between gap-2">
            <div>
              <div className="font-mono text-[38px] leading-none font-bold tracking-tight tabular-nums">
                {stats.activeSignalsCount}
              </div>
              <div className="mt-2 text-[13px] font-semibold text-white/95">Active Signals</div>
              <div className="mt-0.5 text-[11.5px] font-medium text-white/80 tabular-nums">
                {stats.bullishSignalsCount} bullish · {stats.bearishSignalsCount} bearish
              </div>
            </div>
            <ArrowRight className="h-5 w-5 shrink-0 text-white/80 transition-transform duration-200 group-hover:translate-x-1 group-hover:text-white" />
          </div>
        </button>

        {/* Card 2: Violet-Magenta — Whale Walls & Imbalance */}
        <button
          type="button"
          onClick={() => onNavigateSection('whales')}
          className="hero-card-violet group relative overflow-hidden rounded-[22px] p-5 text-left text-white transition-transform duration-200 ease-out hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4B7BFF]"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-6 -top-8 h-44 w-28 rotate-[24deg] rounded-3xl bg-white/[0.14] transition-transform duration-300 group-hover:translate-x-1 group-hover:-translate-y-1"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-8 top-12 h-32 w-20 rotate-[24deg] rounded-2xl bg-white/[0.08]"
          />

          <div className="relative z-10 flex items-center justify-between">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/20 backdrop-blur-sm">
              <Waves className="h-5 w-5 text-white" />
            </span>
            {latestWhale && (
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectSymbol(latestWhale.symbol);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-black/25 px-2.5 py-1 text-[11px] font-semibold backdrop-blur-sm opacity-95 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:bg-black/35"
              >
                <CoinIcon symbol={latestWhale.symbol} size={16} />
                <span>
                  {latestWhale.baseAsset} · {latestWhale.bidPressurePct.toFixed(0)}% Bid
                </span>
              </span>
            )}
          </div>

          <div className="relative z-10 mt-6 flex items-end justify-between gap-2">
            <div>
              <div className="font-mono text-[38px] leading-none font-bold tracking-tight tabular-nums">
                {stats.whaleAndImbalanceCount}
              </div>
              <div className="mt-2 text-[13px] font-semibold text-white/95">
                Whales &amp; Imbalance
              </div>
              <div className="mt-0.5 text-[11.5px] font-medium text-white/80">
                Order book pressure alerts
              </div>
            </div>
            <ArrowRight className="h-5 w-5 shrink-0 text-white/80 transition-transform duration-200 group-hover:translate-x-1 group-hover:text-white" />
          </div>
        </button>

        {/* Card 3: Cobalt-Blue — Active Pairs & 24h Volume */}
        <button
          type="button"
          onClick={() => onNavigateSection('momentum')}
          className="hero-card-cobalt group relative overflow-hidden rounded-[22px] p-5 text-left text-white transition-transform duration-200 ease-out hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4B7BFF]"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-8 -top-10 h-44 w-28 rotate-[24deg] rounded-3xl bg-white/[0.14] transition-transform duration-300 group-hover:translate-x-1 group-hover:-translate-y-1"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-6 top-10 h-32 w-20 rotate-[24deg] rounded-2xl bg-white/[0.08]"
          />

          <div className="relative z-10 flex items-center justify-between">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/20 backdrop-blur-sm">
              <Activity className="h-5 w-5 text-white" />
            </span>
            {stats.topGainer && (
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectSymbol(stats.topGainer!.symbol);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-black/25 px-2.5 py-1 text-[11px] font-semibold backdrop-blur-sm opacity-95 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:bg-black/35 tabular-nums"
              >
                <CoinIcon symbol={stats.topGainer.symbol} size={16} />
                <span>
                  {stats.topGainer.baseAsset} ${formatPrice(stats.topGainer.price)}
                </span>
              </span>
            )}
          </div>

          <div className="relative z-10 mt-6 flex items-end justify-between gap-2">
            <div>
              <div className="font-mono text-[38px] leading-none font-bold tracking-tight tabular-nums">
                {stats.pairsScannedCount}
              </div>
              <div className="mt-2 text-[13px] font-semibold text-white/95">
                USDT Pairs Scanned
              </div>
              <div className="mt-0.5 text-[11.5px] font-medium text-white/80 tabular-nums">
                24h Vol {formatCompactUsd(stats.totalVolume24hUsd)}
              </div>
            </div>
            <ArrowRight className="h-5 w-5 shrink-0 text-white/80 transition-transform duration-200 group-hover:translate-x-1 group-hover:text-white" />
          </div>
        </button>
      </div>
    </section>
  );
}
