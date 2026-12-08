import { useMemo } from 'react';
import {
  Activity,
  Clock,
  ShieldAlert,
  Star,
  TrendingDown,
  TrendingUp,
  Waves,
  X,
} from 'lucide-react';
import type {
  AggressorFlowState,
  MarketMode,
  MarketPair,
  OrderBookSnapshot,
} from '../types/market';
import {
  formatAgeSeconds,
  formatCompactUsd,
  formatPrice,
  formatQty,
  formatSignedPct,
  formatTimeClock,
  stripUsdt,
} from '../utils/format';
import { CoinIcon } from './CoinIcon';

interface OrderBookInspectorProps {
  symbol: string;
  marketMode: MarketMode;
  pair: MarketPair | undefined;
  orderBook: OrderBookSnapshot | null;
  aggressorFlow: AggressorFlowState;
  isPinned: boolean;
  whaleMultiplier: number;
  onTogglePin: () => void;
  onCloseMobile?: () => void;
}

export function OrderBookInspector({
  symbol,
  marketMode,
  pair,
  orderBook,
  aggressorFlow,
  isPinned,
  whaleMultiplier,
  onTogglePin,
  onCloseMobile,
}: OrderBookInspectorProps) {
  const baseAsset = stripUsdt(symbol);
  const livePrice = orderBook?.midPrice || pair?.price || 0;
  const change24h = pair?.change24hPct ?? 0;
  const isUp = change24h >= 0;

  const displayAsks = useMemo(
    () => (orderBook ? orderBook.asks.slice(0, 8).reverse() : []),
    [orderBook]
  );
  const displayBids = useMemo(
    () => (orderBook ? orderBook.bids.slice(0, 8) : []),
    [orderBook]
  );

  const cvdSparkline = useMemo(() => {
    const pts = aggressorFlow.cvdSeries;
    if (pts.length < 2) return '';
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const range = max - min || 1;
    const width = 112;
    const height = 28;
    return pts
      .map((val, idx) => {
        const x = (idx / (pts.length - 1)) * width;
        const y = height - ((val - min) / range) * (height - 4) - 2;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [aggressorFlow.cvdSeries]);

  const cvdPositive = aggressorFlow.cvdUsd >= 0;

  return (
    <div className="flex h-full flex-col bg-white dark:bg-[#121318] text-slate-900 dark:text-[#F5F6FA]">
      {/* Section 1: Selected Pair Header */}
      <div className="shrink-0 border-b border-slate-200 dark:border-white/[0.06] px-5 py-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <CoinIcon symbol={symbol} size={34} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[17px] font-bold tracking-tight text-slate-900 dark:text-white truncate">
                  {baseAsset}
                  <span className="font-normal text-slate-500 dark:text-[#7D8294]">/USDT</span>
                </h2>
                <span className="rounded-md bg-blue-500/12 px-1.5 py-0.5 text-[10.5px] font-semibold text-blue-700 dark:text-[#8EA9FF]">
                  {marketMode === 'spot' ? 'Spot' : 'USD-M Perp'}
                </span>
              </div>
              <div className="mt-0.5 flex items-baseline gap-2.5">
                <span className="font-mono text-[21px] font-bold tracking-tight text-slate-900 dark:text-white tabular-nums">
                  ${formatPrice(livePrice)}
                </span>
                <span
                  className={`font-mono text-xs font-semibold tabular-nums ${
                    isUp
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatSignedPct(change24h)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onTogglePin}
              aria-label={isPinned ? `Unpin ${symbol} from Watchlist` : `Pin ${symbol} to Watchlist`}
              className={`flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl border transition-colors ${
                isPinned
                  ? 'border-amber-400/50 bg-amber-400/15 text-amber-600 dark:text-amber-300'
                  : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.03] text-slate-500 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Star className={`h-4 w-4 ${isPinned ? 'fill-current' : ''}`} />
            </button>

            {onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close Order Book Inspector"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-white/[0.05] text-slate-700 dark:text-white active:bg-slate-200 dark:active:bg-white/[0.12]"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>

        {/* Spread & Top-20 Liquidity Summary */}
        <div className="mt-3 flex items-center justify-between text-[11.5px] text-slate-500 dark:text-[#848899] font-mono tabular-nums">
          <span>
            Spread{' '}
            <strong className="text-slate-800 dark:text-[#D6DAE6] font-semibold">
              {orderBook ? `$${formatPrice(orderBook.spreadUsd)}` : '--'}
            </strong>{' '}
            ({orderBook ? `${orderBook.spreadBps.toFixed(2)} bps` : '--'})
          </span>
          <span>
            24h Vol{' '}
            <strong className="text-slate-800 dark:text-[#D6DAE6] font-semibold">
              {pair ? formatCompactUsd(pair.quoteVolume24h) : '--'}
            </strong>
          </span>
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
        {/* Section 2: Bid / Ask Liquidity Pressure Gauge */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              Top-20 Depth Pressure
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#7D8294] tabular-nums">
              {orderBook
                ? `${formatCompactUsd(orderBook.totalBidUsd + orderBook.totalAskUsd)} book`
                : 'Connecting depth...'}
            </span>
          </div>

          <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-rose-500/30">
            <div
              className="h-full rounded-l-full bg-gradient-to-r from-emerald-600 to-emerald-400 transition-all duration-300"
              style={{ width: `${orderBook ? orderBook.bidPressurePct : 50}%` }}
            />
          </div>

          <div className="flex items-center justify-between font-mono text-[11.5px] tabular-nums">
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
              Bids {orderBook ? `${orderBook.bidPressurePct.toFixed(1)}%` : '--'}{' '}
              <span className="font-normal text-slate-500 dark:text-[#7D8294]">
                ({orderBook ? formatCompactUsd(orderBook.totalBidUsd) : '--'})
              </span>
            </span>
            <span className="text-rose-600 dark:text-rose-400 font-semibold">
              <span className="font-normal text-slate-500 dark:text-[#7D8294]">
                ({orderBook ? formatCompactUsd(orderBook.totalAskUsd) : '--'})
              </span>{' '}
              {orderBook ? `${orderBook.askPressurePct.toFixed(1)}%` : '--'} Asks
            </span>
          </div>
        </div>

        {/* Section 3: Whale Wall Detector */}
        <div className="border-t border-slate-200 dark:border-white/[0.06] pt-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              <Waves className="h-3.5 w-3.5 text-[#C65BF7]" />
              <span>Whale Wall Detector</span>
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#7D8294] tabular-nums">
              &ge;{whaleMultiplier}x avg level
            </span>
          </div>

          {orderBook && orderBook.whaleWalls.length > 0 ? (
            <div className="space-y-2" data-testid="whale-walls-list">
              {orderBook.whaleWalls.slice(0, 3).map((wall) => {
                const isBid = wall.side === 'bid';
                const isPersistent = wall.ageSec >= 10;
                return (
                  <div
                    key={wall.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                      isBid
                        ? 'border-emerald-500/30 bg-emerald-500/[0.08]'
                        : 'border-rose-500/30 bg-rose-500/[0.08]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-mono font-semibold tabular-nums">
                        <span
                          className={
                            isBid
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }
                        >
                          {isBid ? 'BID WALL' : 'ASK WALL'}
                        </span>
                        <span className="text-slate-900 dark:text-white">
                          @ ${formatPrice(wall.price)}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-600 dark:text-[#9CA2B4] tabular-nums">
                        {formatCompactUsd(wall.notionalUsd)} · {wall.multipleOfAvg.toFixed(1)}x avg
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums ${
                          isPersistent
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        <span>{formatAgeSeconds(wall.ageSec)}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-[#7D8294]">
                        {isPersistent ? 'Resting' : 'Fresh'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.05] bg-slate-50 dark:bg-[#161820] px-3 py-2.5 text-[11.5px] text-slate-600 dark:text-[#848899]">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-[#6F7486]" />
              <span>
                No resting walls &ge;{whaleMultiplier}x avg ({orderBook ? formatCompactUsd(orderBook.avgLevelUsd) : '--'}/lvl).
              </span>
            </div>
          )}
        </div>

        {/* Section 4: Visual Depth Ladder */}
        <div className="border-t border-slate-200 dark:border-white/[0.06] pt-4 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-[#6F7486]">
            <span>Price (USDT)</span>
            <span>Size ({baseAsset})</span>
            <span>Notional</span>
          </div>

          {!orderBook ? (
            <div className="space-y-1.5 py-2">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-6 rounded-md bg-slate-100 dark:bg-[#171922] animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="space-y-0.5 font-mono text-[11.5px] tabular-nums" data-testid="depth-ladder">
              {/* Asks (Red) */}
              {displayAsks.map((ask, idx) => (
                <div
                  key={`ask-${idx}-${ask.price}`}
                  className={`relative flex items-center justify-between rounded-md px-2 py-1 overflow-hidden ${
                    ask.isWhale ? 'ring-1 ring-rose-500/45 bg-rose-500/10' : ''
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 bg-rose-500/15 dark:bg-rose-500/18 transition-all duration-200"
                    style={{ width: `${ask.depthPct}%` }}
                  />
                  <span className="relative z-10 flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-semibold">
                    <span>{formatPrice(ask.price)}</span>
                    {ask.isWhale && (
                      <span className="rounded bg-rose-500/20 px-1 text-[9.5px] font-bold text-rose-800 dark:text-rose-200">
                        W·{formatAgeSeconds(ask.wallAgeSec)}
                      </span>
                    )}
                  </span>
                  <span className="relative z-10 text-slate-600 dark:text-[#A8AEBE]">
                    {formatQty(ask.qty)}
                  </span>
                  <span className="relative z-10 text-slate-900 dark:text-[#DCE0EC] font-medium">
                    {formatCompactUsd(ask.notionalUsd)}
                  </span>
                </div>
              ))}

              {/* Spread / Mid-Price Divider */}
              <div className="my-1.5 flex items-center justify-between rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#181A24] px-3 py-1.5">
                <span className="font-mono text-[13px] font-bold text-slate-900 dark:text-white">
                  ${formatPrice(orderBook.midPrice)}
                </span>
                <span className="text-[10.5px] text-slate-500 dark:text-[#848899]">
                  Mid · Spread {orderBook.spreadBps.toFixed(2)} bps
                </span>
              </div>

              {/* Bids (Green) */}
              {displayBids.map((bid, idx) => (
                <div
                  key={`bid-${idx}-${bid.price}`}
                  className={`relative flex items-center justify-between rounded-md px-2 py-1 overflow-hidden ${
                    bid.isWhale ? 'ring-1 ring-emerald-500/45 bg-emerald-500/10' : ''
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 bg-emerald-500/15 dark:bg-emerald-500/18 transition-all duration-200"
                    style={{ width: `${bid.depthPct}%` }}
                  />
                  <span className="relative z-10 flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                    <span>{formatPrice(bid.price)}</span>
                    {bid.isWhale && (
                      <span className="rounded bg-emerald-500/20 px-1 text-[9.5px] font-bold text-emerald-800 dark:text-emerald-200">
                        W·{formatAgeSeconds(bid.wallAgeSec)}
                      </span>
                    )}
                  </span>
                  <span className="relative z-10 text-slate-600 dark:text-[#A8AEBE]">
                    {formatQty(bid.qty)}
                  </span>
                  <span className="relative z-10 text-slate-900 dark:text-[#DCE0EC] font-medium">
                    {formatCompactUsd(bid.notionalUsd)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Section 5: Live Order Flow / Aggressor Tape (CVD) */}
        <div className="border-t border-slate-200 dark:border-white/[0.06] pt-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
                <Activity className="h-3.5 w-3.5 text-[#4B7BFF]" />
                <span>Aggressor Flow (CVD)</span>
              </div>
              <div className="mt-1 flex items-center gap-2 font-mono text-[13px] font-bold tabular-nums">
                <span
                  className={
                    cvdPositive
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {cvdPositive ? '+' : ''}
                  {formatCompactUsd(aggressorFlow.cvdUsd)}
                </span>
                <span className="text-[11px] font-normal text-slate-500 dark:text-[#7D8294]">
                  {aggressorFlow.buyRatioPct.toFixed(0)}% Taker Buys
                </span>
              </div>
            </div>

            {cvdSparkline && (
              <svg
                width="112"
                height="28"
                viewBox="0 0 112 28"
                className="shrink-0 overflow-visible"
                aria-label="CVD trajectory sparkline"
              >
                <polyline
                  fill="none"
                  stroke={cvdPositive ? '#10B981' : '#F43F5E'}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={cvdSparkline}
                />
              </svg>
            )}
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-rose-500/30">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${Math.max(4, Math.min(96, aggressorFlow.buyRatioPct))}%` }}
            />
          </div>

          <div className="space-y-1 font-mono text-[11px] tabular-nums" data-testid="aggressor-tape">
            {aggressorFlow.trades.length === 0 ? (
              <div className="py-3 text-center font-sans text-xs text-slate-500 dark:text-[#7D8294]">
                Waiting for live @aggTrade prints...
              </div>
            ) : (
              aggressorFlow.trades.slice(0, 10).map((trade) => (
                <div
                  key={trade.id}
                  className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-[#161821] border border-slate-200/70 dark:border-transparent px-2.5 py-1.5"
                >
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      trade.isBuy
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {trade.isBuy ? (
                      <TrendingUp className="h-3 w-3" />
                    ) : (
                      <TrendingDown className="h-3 w-3" />
                    )}
                    <span>{formatPrice(trade.price)}</span>
                  </span>
                  <span className="text-slate-800 dark:text-[#D6DAE6] font-medium">
                    {formatCompactUsd(trade.notionalUsd)}
                  </span>
                  <span className="text-slate-500 dark:text-[#6F7486]">
                    {formatTimeClock(trade.timestamp)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
