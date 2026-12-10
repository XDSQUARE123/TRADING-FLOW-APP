import { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  Radar,
  SlidersHorizontal,
  Star,
  Trash2,
  Waves,
} from 'lucide-react';
import type {
  MarketPair,
  NavSection,
  OpportunitySignal,
  ScannerFilters,
  SignalType,
} from '../types/market';
import {
  formatCompactUsd,
  formatPrice,
  formatSignedPct,
  formatTimeClock,
} from '../utils/format';
import { filterMarketPairs } from '../utils/scannerEngine';
import { CoinIcon } from './CoinIcon';

interface OpportunityFeedProps {
  activeSection: NavSection;
  pairs: MarketPair[];
  signals: OpportunitySignal[];
  selectedSymbol: string;
  watchlist: string[];
  searchQuery: string;
  filters: ScannerFilters;
  onUpdateFilters: (next: ScannerFilters) => void;
  onSelectSymbol: (symbol: string) => void;
  onToggleWatchlist: (symbol: string) => void;
  onClearSignals: () => void;
  onOpenFilters: () => void;
}

type FeedTab = 'signals' | 'markets';
type SortOption = 'score' | 'volume' | 'change1m' | 'change24h' | 'imbalance';

function getSignalBadgeClass(type: SignalType): string {
  switch (type) {
    case 'PUMP_SPIKE':
    case 'WHALE_BID_WALL':
    case 'BULLISH_IMBALANCE':
      return 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 border-emerald-500/30';
    case 'DUMP_ALERT':
    case 'WHALE_ASK_WALL':
    case 'BEARISH_IMBALANCE':
      return 'text-rose-700 dark:text-rose-300 bg-rose-500/12 border-rose-500/30';
    case 'VOLUME_SURGE':
      return 'text-blue-700 dark:text-[#89A9FF] bg-blue-500/12 dark:bg-[#4B7BFF]/15 border-blue-500/30';
  }
}

export function OpportunityFeed({
  activeSection,
  pairs,
  signals,
  selectedSymbol,
  watchlist,
  searchQuery,
  filters,
  onUpdateFilters,
  onSelectSymbol,
  onToggleWatchlist,
  onClearSignals,
  onOpenFilters,
}: OpportunityFeedProps) {
  const [feedTab, setFeedTab] = useState<FeedTab>('signals');
  const [sortBy, setSortBy] = useState<SortOption>('score');

  const watchSet = useMemo(() => new Set(watchlist), [watchlist]);
  const livePairBySymbol = useMemo(
    () => new Map(pairs.map((p) => [p.symbol, p])),
    [pairs]
  );

  const effectiveTab: FeedTab = activeSection === 'watchlist' ? 'markets' : feedTab;

  const filteredSignals = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    return signals.filter((sig) => {
      if (q && !sig.symbol.includes(q) && !sig.baseAsset.includes(q)) return false;
      if (activeSection === 'momentum') {
        return sig.type === 'PUMP_SPIKE' || sig.type === 'DUMP_ALERT' || sig.type === 'VOLUME_SURGE';
      }
      if (activeSection === 'whales') {
        return sig.type === 'WHALE_BID_WALL' || sig.type === 'WHALE_ASK_WALL';
      }
      if (activeSection === 'imbalance') {
        return sig.type === 'BULLISH_IMBALANCE' || sig.type === 'BEARISH_IMBALANCE';
      }
      if (activeSection === 'watchlist') {
        return watchSet.has(sig.symbol);
      }
      if (filters.signalFilter === 'bullish') return sig.direction === 'bullish';
      if (filters.signalFilter === 'bearish') return sig.direction === 'bearish';
      if (filters.signalFilter === 'whales') {
        return (
          sig.type === 'WHALE_BID_WALL' ||
          sig.type === 'WHALE_ASK_WALL' ||
          sig.type === 'BULLISH_IMBALANCE' ||
          sig.type === 'BEARISH_IMBALANCE'
        );
      }
      return true;
    });
  }, [signals, searchQuery, activeSection, watchSet, filters.signalFilter]);

  const filteredPairs = useMemo(() => {
    const effectiveSort: SortOption =
      activeSection === 'imbalance'
        ? 'imbalance'
        : activeSection === 'momentum'
          ? 'change1m'
          : sortBy;
    return filterMarketPairs(
      pairs,
      searchQuery,
      filters.minVolumeUsd,
      watchlist,
      activeSection === 'watchlist',
      effectiveSort
    ).slice(0, 60);
  }, [pairs, searchQuery, filters.minVolumeUsd, watchlist, activeSection, sortBy]);

  const sectionTitle =
    activeSection === 'momentum'
      ? 'Momentum Spike Radar'
      : activeSection === 'whales'
        ? 'Whale Wall Alerts'
        : activeSection === 'imbalance'
          ? 'Order Book Imbalance'
          : activeSection === 'watchlist'
            ? 'Pinned Watchlist'
            : 'Opportunity Radar';

  const showSignalsList = effectiveTab === 'signals' && filteredSignals.length > 0;

  return (
    <section aria-label={sectionTitle} className="space-y-4">
      {/* Section Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-[18px] font-bold tracking-tight text-slate-900 dark:text-white">
            {sectionTitle}
          </h2>
          <span className="font-mono text-xs text-slate-500 dark:text-[#7D8294] tabular-nums">
            {effectiveTab === 'signals'
              ? `${filteredSignals.length} alerts`
              : `${filteredPairs.length} pairs`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeSection !== 'watchlist' && (
            <div
              role="tablist"
              aria-label="Radar display mode"
              className="flex items-center rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#14161D] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'signals'}
                onClick={() => setFeedTab('signals')}
                className={`relative min-h-[40px] sm:min-h-[32px] rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  effectiveTab === 'signals'
                    ? 'bg-white dark:bg-[#222633] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-[#D5D8E2]'
                }`}
              >
                Signal Feed
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'markets'}
                onClick={() => setFeedTab('markets')}
                className={`relative min-h-[40px] sm:min-h-[32px] rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  effectiveTab === 'markets'
                    ? 'bg-white dark:bg-[#222633] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-[#D5D8E2]'
                }`}
              >
                Live Scanner
              </button>
            </div>
          )}

          {effectiveTab === 'markets' ? (
            <select
              aria-label="Sort scanned pairs"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="h-11 sm:h-9 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#15171F] px-3 text-xs font-medium text-slate-800 dark:text-[#D6DAE6] focus:border-[#4B7BFF] focus:outline-none cursor-pointer"
            >
              <option value="score">Opportunity Score</option>
              <option value="change1m">1m Momentum</option>
              <option value="imbalance">Book Imbalance</option>
              <option value="volume">24h Volume</option>
              <option value="change24h">24h % Move</option>
            </select>
          ) : (
            <select
              aria-label="Filter signal direction"
              value={filters.signalFilter}
              onChange={(e) =>
                onUpdateFilters({
                  ...filters,
                  signalFilter: e.target.value as ScannerFilters['signalFilter'],
                })
              }
              className="h-11 sm:h-9 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#15171F] px-3 text-xs font-medium text-slate-800 dark:text-[#D6DAE6] focus:border-[#4B7BFF] focus:outline-none cursor-pointer"
            >
              <option value="all">All Signals</option>
              <option value="bullish">Bullish Only</option>
              <option value="bearish">Bearish Only</option>
              <option value="whales">Whales &amp; Imbalance</option>
            </select>
          )}
        </div>
      </div>

      {/* Clean Inline Quick-Threshold Bar (Desktop/Tablet) */}
      <div className="hidden md:flex items-center justify-between gap-2 rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#121319] px-3.5 py-2 text-xs overflow-x-auto">
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 dark:text-[#7D8294] whitespace-nowrap">Min Vol</span>
            {[
              { label: '$1M', value: 1_000_000 },
              { label: '$5M', value: 5_000_000 },
              { label: '$25M', value: 25_000_000 },
              { label: '$100M', value: 100_000_000 },
            ].map((v) => {
              const active = filters.minVolumeUsd === v.value;
              return (
                <button
                  key={v.value}
                  type="button"
                  onClick={() => onUpdateFilters({ ...filters, minVolumeUsd: v.value })}
                  className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-blue-500/15 dark:bg-[#4B7BFF]/20 text-blue-700 dark:text-[#86A8FF] ring-1 ring-blue-500/40'
                      : 'text-slate-600 dark:text-[#848899] hover:bg-slate-100 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {v.label}
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className="h-3.5 w-px bg-slate-200 dark:bg-white/[0.08]" />

          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 dark:text-[#7D8294] whitespace-nowrap">1m Spike</span>
            {[0.5, 1.0, 2.0].map((sp) => {
              const active = Math.abs(filters.minSpikePct - sp) < 0.01;
              return (
                <button
                  key={sp}
                  type="button"
                  onClick={() => onUpdateFilters({ ...filters, minSpikePct: sp })}
                  className={`rounded-lg px-2 py-1 font-mono text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-orange-500/15 dark:bg-[#FF6B4A]/20 text-orange-700 dark:text-[#FF9478] ring-1 ring-orange-500/40'
                      : 'text-slate-600 dark:text-[#848899] hover:bg-slate-100 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sp.toFixed(1)}%
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className="h-3.5 w-px bg-slate-200 dark:bg-white/[0.08]" />

          <div className="flex items-center gap-1 text-slate-600 dark:text-[#8D92A5] font-mono tabular-nums whitespace-nowrap">
            <span className="font-sans text-slate-500 dark:text-[#7D8294]">CD</span>
            <span className="text-slate-900 dark:text-[#D6DAE6]">{filters.cooldownSec}s</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {signals.length > 0 && (
            <button
              type="button"
              onClick={onClearSignals}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-slate-600 dark:text-[#848899] hover:bg-slate-100 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenFilters}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 dark:bg-white/[0.04] px-2.5 py-1 text-[11.5px] font-medium text-slate-700 dark:text-[#C8CDDC] hover:bg-slate-200 dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#4B7BFF]" />
            <span>Tune</span>
          </button>
        </div>
      </div>

      {/* Main Feed Container */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#101116] shadow-xs">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden md:grid grid-cols-6 opacity-40"
        >
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="border-r border-slate-200/70 dark:border-white/[0.04] last:border-r-0"
            />
          ))}
        </div>

        <div className="relative z-10 p-3 sm:p-4 space-y-2.5">
          {pairs.length === 0 ? (
            <div className="space-y-2.5" aria-busy="true" aria-label="Loading market stream">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-[62px] rounded-2xl border border-slate-200 dark:border-white/[0.05] bg-slate-100 dark:bg-[#161821] animate-pulse"
                />
              ))}
            </div>
          ) : effectiveTab === 'signals' && !showSignalsList ? (
            <div className="space-y-4 py-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#151720]/90 p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#4B7BFF]/15 text-[#4B7BFF]">
                    {activeSection === 'whales' ? (
                      <Waves className="h-5 w-5" />
                    ) : (
                      <Radar className="h-5 w-5" />
                    )}
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      Scanning {pairs.length} live USDT pairs for fresh breakouts
                    </div>
                    <p className="text-xs text-slate-600 dark:text-[#848899] mt-0.5">
                      Alerts appear here automatically when 60s spikes exceed ±{filters.minSpikePct.toFixed(1)}%,
                      imbalance crosses {filters.imbalanceThresholdPct}%, or whale walls form.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFeedTab('markets')}
                  className="min-h-[40px] shrink-0 rounded-xl bg-[#4B7BFF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B6BEF] transition-colors"
                >
                  Browse All Pairs
                </button>
              </div>

              <div className="space-y-2">
                <div className="px-1 text-[11.5px] font-semibold text-slate-500 dark:text-[#7D8294]">
                  Most Active USDT Pairs Right Now
                </div>
                {filteredPairs.slice(0, 8).map((pair) => (
                  <MarketPairRow
                    key={pair.symbol}
                    pair={pair}
                    isSelected={selectedSymbol === pair.symbol}
                    isPinned={watchSet.has(pair.symbol)}
                    onSelect={() => onSelectSymbol(pair.symbol)}
                    onTogglePin={() => onToggleWatchlist(pair.symbol)}
                  />
                ))}
              </div>
            </div>
          ) : showSignalsList ? (
            <div className="space-y-2.5" data-testid="signal-feed-list">
              <div className="hidden lg:grid grid-cols-[minmax(135px,1.5fr)_minmax(76px,0.9fr)_minmax(72px,0.85fr)_minmax(62px,0.75fr)_minmax(112px,1.15fr)_54px] items-center gap-2 px-3 pb-1 text-[11px] font-medium text-slate-500 dark:text-[#6F7486]">
                <span>Pair &amp; Metric</span>
                <span className="text-right">Price</span>
                <span className="text-right">1m / 24h</span>
                <span className="text-right">24h Vol</span>
                <span>Signal</span>
                <span className="text-right">Time</span>
              </div>

              {filteredSignals.slice(0, 35).map((signal) => {
                const isSelected = selectedSymbol === signal.symbol;
                const isPinned = watchSet.has(signal.symbol);
                const livePair = livePairBySymbol.get(signal.symbol);
                const livePrice = livePair && livePair.price > 0 ? livePair.price : signal.price;
                const live1mPct = livePair ? livePair.change1mPct : signal.change1mPct;
                const live24hPct =
                  livePair && Number.isFinite(livePair.change24hPct)
                    ? livePair.change24hPct
                    : signal.change24hPct;
                const isUp1m = live1mPct >= 0;

                return (
                  <div
                    key={signal.id}
                    className={`animate-signal-enter group relative rounded-2xl border transition-all duration-150 ${
                      isSelected
                        ? 'border-[#4B7BFF] bg-blue-50/70 dark:bg-[#1A1F31] shadow-sm'
                        : 'border-slate-200 dark:border-white/[0.06] bg-slate-50/60 dark:bg-[#161820]/95 hover:border-slate-300 dark:hover:border-white/[0.14] hover:bg-slate-100/80 dark:hover:bg-[#1A1D27]'
                    }`}
                  >
                    {/* Desktop Row */}
                    <div className="hidden lg:grid grid-cols-[minmax(135px,1.5fr)_minmax(76px,0.9fr)_minmax(72px,0.85fr)_minmax(62px,0.75fr)_minmax(112px,1.15fr)_54px] items-center gap-2 px-3 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatchlist(signal.symbol);
                          }}
                          aria-label={isPinned ? `Unpin ${signal.symbol}` : `Pin ${signal.symbol}`}
                          className="shrink-0 rounded-lg p-1 text-slate-400 dark:text-[#6C7082] hover:bg-slate-200/70 dark:hover:bg-white/[0.06] hover:text-amber-500 transition-colors"
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${
                              isPinned ? 'fill-amber-400 text-amber-400' : ''
                            }`}
                          />
                        </button>

                        <button
                          type="button"
                          onClick={() => onSelectSymbol(signal.symbol)}
                          className="flex items-center gap-2.5 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4B7BFF] rounded-lg"
                        >
                          <CoinIcon symbol={signal.symbol} size={32} />
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-bold text-slate-900 dark:text-white truncate">
                              {signal.baseAsset}
                              <span className="font-normal text-slate-500 dark:text-[#6F7486]">
                                /USDT
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-[#8B90A2] truncate tabular-nums">
                              {signal.metricText}
                            </div>
                          </div>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectSymbol(signal.symbol)}
                        className="text-right font-mono text-[13px] font-semibold text-slate-900 dark:text-white tabular-nums"
                      >
                        ${formatPrice(livePrice)}
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectSymbol(signal.symbol)}
                        className="text-right font-mono tabular-nums"
                      >
                        <div
                          className={`text-[12.5px] font-semibold ${
                            isUp1m
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatSignedPct(live1mPct)}
                        </div>
                        <div
                          className={`text-[10.5px] font-medium ${
                            live24hPct >= 0
                              ? 'text-emerald-600/90 dark:text-emerald-300/90'
                              : 'text-rose-600/90 dark:text-rose-300/90'
                          }`}
                        >
                          24h {formatSignedPct(live24hPct, 2)}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectSymbol(signal.symbol)}
                        className="text-right font-mono text-[12px] text-slate-700 dark:text-[#C8CDDC] tabular-nums"
                      >
                        {formatCompactUsd(livePair?.quoteVolume24h ?? signal.quoteVolume24h)}
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectSymbol(signal.symbol)}
                        className="flex items-center justify-start"
                      >
                        <span
                          className={`inline-flex items-center rounded-lg border px-2 py-1 font-mono text-[10.5px] font-semibold tracking-tight whitespace-nowrap ${getSignalBadgeClass(
                            signal.type
                          )}`}
                        >
                          {signal.label}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSelectSymbol(signal.symbol)}
                        className="text-right font-mono text-[11px] text-slate-500 dark:text-[#7D8294] tabular-nums"
                      >
                        {formatTimeClock(signal.timestamp)}
                      </button>
                    </div>

                    {/* Mobile / Tablet Stacked Opportunity Card */}
                    <div className="lg:hidden p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(signal.symbol)}
                          className="flex items-center gap-2.5 min-w-0 text-left min-h-[44px]"
                        >
                          <CoinIcon symbol={signal.symbol} size={34} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[14px] font-bold text-slate-900 dark:text-white">
                                {signal.baseAsset}
                              </span>
                              <span className="text-[11px] text-slate-500 dark:text-[#6F7486]">
                                USDT
                              </span>
                            </div>
                            <span
                              className={`mt-1 inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getSignalBadgeClass(
                                signal.type
                              )}`}
                            >
                              {signal.label}
                            </span>
                          </div>
                        </button>

                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <div className="text-[14px] font-bold text-slate-900 dark:text-white">
                            ${formatPrice(livePrice)}
                          </div>
                          <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px]">
                            <span
                              className={`font-semibold ${
                                isUp1m
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {formatSignedPct(live1mPct)} <span className="opacity-70">1m</span>
                            </span>
                            <span className="text-slate-400 dark:text-[#6F7486]">·</span>
                            <span
                              className={`font-medium ${
                                live24hPct >= 0
                                  ? 'text-emerald-600 dark:text-emerald-300'
                                  : 'text-rose-600 dark:text-rose-300'
                              }`}
                            >
                              {formatSignedPct(live24hPct, 2)} <span className="opacity-70">24h</span>
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-200 dark:border-white/[0.05] pt-2.5">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-[#8B90A2] mb-1">
                            <span>Bid Pressure</span>
                            <span className="font-mono tabular-nums text-slate-800 dark:text-[#D6DAE6]">
                              {signal.bidPressurePct.toFixed(0)}% · Vol{' '}
                              {formatCompactUsd(signal.quoteVolume24h)}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-rose-500/30">
                            <div
                              className="h-full rounded-full bg-emerald-500"
                              style={{
                                width: `${Math.max(4, Math.min(96, signal.bidPressurePct))}%`,
                              }}
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onSelectSymbol(signal.symbol)}
                          aria-label={`Inspect ${signal.symbol} order book`}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-200/80 dark:bg-white/[0.05] text-slate-700 dark:text-[#CBD0DF] active:bg-[#4B7BFF] active:text-white"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : filteredPairs.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {activeSection === 'watchlist'
                  ? 'Your Watchlist is empty'
                  : 'No USDT pairs match your search or filter'}
              </p>
              <p className="text-xs text-slate-500 dark:text-[#7D8294] max-w-sm mx-auto">
                {activeSection === 'watchlist'
                  ? 'Tap the star icon on any pair or click Pin in the header to monitor favorite markets here.'
                  : 'Try lowering the minimum 24h volume filter or clearing your search query.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2" data-testid="market-pairs-list">
              <div className="hidden lg:grid grid-cols-[minmax(130px,1.4fr)_minmax(80px,0.95fr)_minmax(62px,0.75fr)_minmax(66px,0.8fr)_minmax(68px,0.8fr)_minmax(104px,1.1fr)] items-center gap-2 px-3 pb-1 text-[11px] font-medium text-slate-500 dark:text-[#6F7486]">
                <span>Pair</span>
                <span className="text-right">Live Price</span>
                <span className="text-right">1m %</span>
                <span className="text-right">24h %</span>
                <span className="text-right">24h Vol</span>
                <span>Bid / Ask Pressure</span>
              </div>

              {filteredPairs.map((pair) => (
                <MarketPairRow
                  key={pair.symbol}
                  pair={pair}
                  isSelected={selectedSymbol === pair.symbol}
                  isPinned={watchSet.has(pair.symbol)}
                  onSelect={() => onSelectSymbol(pair.symbol)}
                  onTogglePin={() => onToggleWatchlist(pair.symbol)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

interface MarketPairRowProps {
  pair: MarketPair;
  isSelected: boolean;
  isPinned: boolean;
  onSelect: () => void;
  onTogglePin: () => void;
}

function MarketPairRow({
  pair,
  isSelected,
  isPinned,
  onSelect,
  onTogglePin,
}: MarketPairRowProps) {
  const isUp1m = pair.change1mPct >= 0;
  const isUp24h = pair.change24hPct >= 0;

  return (
    <div
      className={`group rounded-2xl border transition-all duration-150 ${
        isSelected
          ? 'border-[#4B7BFF] bg-blue-50/70 dark:bg-[#1A1F31] shadow-sm'
          : 'border-slate-200 dark:border-white/[0.06] bg-slate-50/60 dark:bg-[#161820]/95 hover:border-slate-300 dark:hover:border-white/[0.14] hover:bg-slate-100/80 dark:hover:bg-[#1A1D27]'
      }`}
    >
      {/* Desktop Row */}
      <div className="hidden lg:grid grid-cols-[minmax(130px,1.4fr)_minmax(80px,0.95fr)_minmax(62px,0.75fr)_minmax(66px,0.8fr)_minmax(68px,0.8fr)_minmax(104px,1.1fr)] items-center gap-2 px-3 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin();
            }}
            aria-label={isPinned ? `Unpin ${pair.symbol}` : `Pin ${pair.symbol}`}
            className="shrink-0 rounded-lg p-1 text-slate-400 dark:text-[#6C7082] hover:bg-slate-200/70 dark:hover:bg-white/[0.06] hover:text-amber-500 transition-colors"
          >
            <Star className={`h-3.5 w-3.5 ${isPinned ? 'fill-amber-400 text-amber-400' : ''}`} />
          </button>

          <button
            type="button"
            onClick={onSelect}
            className="flex items-center gap-2.5 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4B7BFF] rounded-lg"
          >
            <CoinIcon symbol={pair.symbol} size={32} />
            <span className="text-[13.5px] font-bold text-slate-900 dark:text-white truncate">
              {pair.baseAsset}
              <span className="font-normal text-slate-500 dark:text-[#6F7486]">/USDT</span>
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={onSelect}
          className="text-right font-mono text-[13px] font-semibold text-slate-900 dark:text-white tabular-nums"
        >
          ${formatPrice(pair.price)}
        </button>

        <button
          type="button"
          onClick={onSelect}
          className={`text-right font-mono text-[12.5px] font-semibold tabular-nums ${
            isUp1m
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-rose-600 dark:text-rose-400'
          }`}
        >
          {formatSignedPct(pair.change1mPct)}
        </button>

        <button
          type="button"
          onClick={onSelect}
          className={`inline-flex items-center justify-end gap-0.5 font-mono text-[12.5px] font-medium tabular-nums ${
            isUp24h
              ? 'text-emerald-600 dark:text-emerald-300'
              : 'text-rose-600 dark:text-rose-300'
          }`}
        >
          {isUp24h ? (
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{Math.abs(pair.change24hPct).toFixed(2)}%</span>
        </button>

        <button
          type="button"
          onClick={onSelect}
          className="text-right font-mono text-[12px] text-slate-700 dark:text-[#C8CDDC] tabular-nums"
        >
          {formatCompactUsd(pair.quoteVolume24h)}
        </button>

        <button type="button" onClick={onSelect} className="space-y-1 text-left">
          <div className="flex items-center justify-between font-mono text-[10.5px] tabular-nums">
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
              {pair.bidPressurePct.toFixed(0)}% B
            </span>
            <span className="text-rose-600 dark:text-rose-400 font-semibold">
              {(100 - pair.bidPressurePct).toFixed(0)}% A
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-rose-500/30">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${Math.max(4, Math.min(96, pair.bidPressurePct))}%` }}
            />
          </div>
        </button>
      </div>

      {/* Mobile / Tablet Stacked Card */}
      <div className="lg:hidden p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTogglePin();
              }}
              aria-label={isPinned ? `Unpin ${pair.symbol}` : `Pin ${pair.symbol}`}
              className="flex h-11 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 dark:text-[#6C7082]"
            >
              <Star className={`h-4 w-4 ${isPinned ? 'fill-amber-400 text-amber-400' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onSelect}
              className="flex items-center gap-2.5 min-w-0 text-left min-h-[44px]"
            >
              <CoinIcon symbol={pair.symbol} size={34} />
              <div className="min-w-0">
                <div className="text-[14px] font-bold text-slate-900 dark:text-white truncate">
                  {pair.baseAsset}
                </div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-[#7D8294] tabular-nums">
                  Vol {formatCompactUsd(pair.quoteVolume24h)}
                </div>
              </div>
            </button>
          </div>

          <button type="button" onClick={onSelect} className="text-right shrink-0 min-h-[44px]">
            <div className="font-mono text-[14px] font-bold text-slate-900 dark:text-white tabular-nums">
              ${formatPrice(pair.price)}
            </div>
            <div className="flex items-center justify-end gap-1.5 font-mono text-[11px] tabular-nums">
              <span
                className={
                  isUp1m
                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    : 'text-rose-600 dark:text-rose-400 font-semibold'
                }
              >
                {formatSignedPct(pair.change1mPct)} <span className="opacity-70">1m</span>
              </span>
              <span className="text-slate-400 dark:text-[#6F7486]">·</span>
              <span
                className={
                  isUp24h
                    ? 'text-emerald-600 dark:text-emerald-300 font-medium'
                    : 'text-rose-600 dark:text-rose-300 font-medium'
                }
              >
                {formatSignedPct(pair.change24hPct, 2)} <span className="opacity-70">24h</span>
              </span>
            </div>
          </button>
        </div>

        <div className="mt-2.5 flex items-center gap-3">
          <div className="flex-1 h-1.5 overflow-hidden rounded-full bg-rose-500/30">
            <div
              className="h-full rounded-full bg-emerald-500"
              style={{ width: `${Math.max(4, Math.min(96, pair.bidPressurePct))}%` }}
            />
          </div>
          <span className="font-mono text-[11px] text-slate-600 dark:text-[#9CA2B4] tabular-nums shrink-0">
            {pair.bidPressurePct.toFixed(0)}% Bid
          </span>
        </div>
      </div>
    </div>
  );
}
