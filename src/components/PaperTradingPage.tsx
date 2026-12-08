import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  Coins,
  Download,
  FlaskConical,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
  Zap,
} from 'lucide-react';
import type {
  EquityPoint,
  FullTradeSignal,
  ManualOrderRequest,
  MarketMode,
  MarketPair,
  MoneyManagementPlan,
  OrderBookSnapshot,
  PaperPortfolioSettings,
  PaperPortfolioStats,
  PaperTrade,
  SpotHolding,
} from '../types/market';
import {
  isActiveTradeStatus,
  isTerminalTradeStatus,
  isWaitingOrderStatus,
} from '../utils/paperTradingEngine';
import { formatPrice, formatSignedPct, formatTimeClock } from '../utils/format';
import { BinanceOrderTicket } from './BinanceOrderTicket';
import { CoinIcon } from './CoinIcon';
import { TriggerAuditCollapsible } from './TriggerAuditCollapsible';
import { useTheme } from '../hooks/useTheme';

type WalletViewTab = 'futures' | 'spot' | 'combined';
type TradeListTab = 'active' | 'open' | 'closed';

interface PaperTradingPageProps {
  globalMarketMode: MarketMode;
  onSwitchGlobalMarketMode?: (mode: MarketMode) => void;
  selectedSymbol: string;
  pairs: MarketPair[];
  orderBook: OrderBookSnapshot | null;
  spotTrades: PaperTrade[];
  futuresTrades: PaperTrade[];
  spotSettings: PaperPortfolioSettings;
  futuresSettings: PaperPortfolioSettings;
  spotStats: PaperPortfolioStats;
  futuresStats: PaperPortfolioStats;
  spotHoldings: SpotHolding[];
  activePlan: MoneyManagementPlan;
  seedSignal: FullTradeSignal | null;
  onClearSeedSignal: () => void;
  getLiveMarketQuote: (
    symbol: string,
    mode: MarketMode
  ) => { price: number; bid: number; ask: number };
  onSelectSymbol: (symbol: string) => void;
  onViewChartSymbol: (symbol: string, mode: MarketMode) => void;
  onUpdateSettings: (patch: Partial<PaperPortfolioSettings>, targetMode: MarketMode) => void;
  onToggleAutoTrade: (targetMode: MarketMode) => void;
  onResetCircuitBreaker: (targetMode: MarketMode) => void;
  onSubmitManualOrder: (request: ManualOrderRequest) => void;
  onManualCloseTrade: (tradeId: string) => void;
  onCancelPendingOrder: (tradeId: string) => void;
  onResetPortfolio: (targetMode: MarketMode) => void;
  onExportCsv: (targetMode: MarketMode | 'combined') => void;
  onOpenMoneyPlans: () => void;
  onExecuteLiveRequest?: (request: ManualOrderRequest) => void;
}

function EquityCurveSvg({
  points,
  baseEquity,
  isDark,
}: {
  points: EquityPoint[];
  baseEquity: number;
  isDark: boolean;
}) {
  const width = 560;
  const height = 165;
  const padX = 14;
  const padY = 18;

  const vals = points.map((p) => p.equity);
  const minE = Math.min(baseEquity * 0.985, ...vals);
  const maxE = Math.max(baseEquity * 1.015, ...vals);
  const span = Math.max(1, maxE - minE);

  const toX = (i: number) =>
    points.length <= 1 ? width / 2 : padX + (i / (points.length - 1)) * (width - padX * 2);
  const toY = (v: number) => padY + ((maxE - v) / span) * (height - padY * 2);

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.equity).toFixed(1)}`)
    .join(' ');
  const areaPath =
    points.length >= 2
      ? `${linePath} L ${toX(points.length - 1).toFixed(1)} ${(height - padY).toFixed(1)} L ${toX(
          0
        ).toFixed(1)} ${(height - padY).toFixed(1)} Z`
      : '';

  const latest = points[points.length - 1]?.equity ?? baseEquity;
  const isUp = latest >= baseEquity;
  const strokeColor = isUp ? '#16A34A' : '#F43F5E';
  const baseLineY = toY(baseEquity);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-[165px] w-full overflow-visible"
      role="img"
      aria-label="Simulated Equity Curve"
    >
      <defs>
        <linearGradient id="eqGradUp" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#22C55E" stopOpacity={isDark ? '0.28' : '0.2'} />
          <stop offset="100%" stopColor="#22C55E" stopOpacity="0.0" />
        </linearGradient>
        <linearGradient id="eqGradDown" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#F43F5E" stopOpacity={isDark ? '0.28' : '0.2'} />
          <stop offset="100%" stopColor="#F43F5E" stopOpacity="0.0" />
        </linearGradient>
      </defs>

      <line
        x1={padX}
        y1={baseLineY}
        x2={width - padX}
        y2={baseLineY}
        stroke={isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.16)'}
        strokeDasharray="4 4"
      />
      {areaPath && <path d={areaPath} fill={isUp ? 'url(#eqGradUp)' : 'url(#eqGradDown)'} />}
      {linePath && (
        <path d={linePath} fill="none" stroke={strokeColor} strokeWidth="2.2" strokeLinecap="round" />
      )}
      <text
        x={padX + 4}
        y={padY + 4}
        fill={isDark ? '#6F7486' : '#475569'}
        fontSize="10"
        fontFamily="JetBrains Mono"
      >
        High ${maxE.toLocaleString('en-US', { maximumFractionDigits: 0 })}
      </text>
      <text
        x={padX + 4}
        y={height - 6}
        fill={isDark ? '#6F7486' : '#475569'}
        fontSize="10"
        fontFamily="JetBrains Mono"
      >
        Low ${minE.toLocaleString('en-US', { maximumFractionDigits: 0 })}
      </text>
    </svg>
  );
}

export function PaperTradingPage({
  globalMarketMode,
  onSwitchGlobalMarketMode,
  selectedSymbol,
  pairs,
  orderBook,
  spotTrades,
  futuresTrades,
  spotSettings,
  futuresSettings,
  spotStats,
  futuresStats,
  spotHoldings,
  activePlan,
  seedSignal,
  onClearSeedSignal,
  getLiveMarketQuote,
  onSelectSymbol,
  onViewChartSymbol,
  onUpdateSettings,
  onToggleAutoTrade,
  onResetCircuitBreaker,
  onSubmitManualOrder,
  onManualCloseTrade,
  onCancelPendingOrder,
  onResetPortfolio,
  onExportCsv,
  onOpenMoneyPlans,
  onExecuteLiveRequest,
}: PaperTradingPageProps) {
  const { isDark } = useTheme();
  const [walletTab, setWalletTab] = useState<WalletViewTab>(globalMarketMode);
  const [tradeTab, setTradeTab] = useState<TradeListTab>('active');
  const [ticketOpen, setTicketOpen] = useState<boolean>(true);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

  useEffect(() => {
    setWalletTab((prev) => (prev === 'combined' ? prev : globalMarketMode));
  }, [globalMarketMode]);

  useEffect(() => {
    if (seedSignal) {
      setWalletTab(seedSignal.marketMode);
      setTicketOpen(true);
    }
  }, [seedSignal]);

  const activeWalletMode: MarketMode = walletTab === 'spot' ? 'spot' : 'futures';
  const isSpotView = activeWalletMode === 'spot';
  const trades = isSpotView ? spotTrades : futuresTrades;
  const settings = isSpotView ? spotSettings : futuresSettings;
  const stats = isSpotView ? spotStats : futuresStats;

  const activePositions = useMemo(
    () => trades.filter((t) => isActiveTradeStatus(t.status)),
    [trades]
  );
  const openOrders = useMemo(
    () => trades.filter((t) => isWaitingOrderStatus(t.status)),
    [trades]
  );
  const closedHistory = useMemo(
    () => trades.filter((t) => isTerminalTradeStatus(t.status)),
    [trades]
  );

  const spotOpenPipeline = spotStats.activeCount + spotStats.pendingCount + spotStats.untriggeredCount;
  const futOpenPipeline =
    futuresStats.activeCount + futuresStats.pendingCount + futuresStats.untriggeredCount;

  const combinedTotalEquity = spotStats.equityUsd + futuresStats.equityUsd;
  const combinedStartBase = spotStats.startingBalance + futuresStats.startingBalance;
  const combinedRealized = spotStats.realizedPnlUsd + futuresStats.realizedPnlUsd;
  const combinedFloating = spotStats.unrealizedPnlUsd + futuresStats.unrealizedPnlUsd;
  const combinedFees = spotStats.totalFeesUsd + futuresStats.totalFeesUsd;
  const combinedWins = spotStats.wins + futuresStats.wins;
  const combinedLosses = spotStats.losses + futuresStats.losses;
  const combinedBe = spotStats.breakevens + futuresStats.breakevens;
  const combinedWinRate =
    combinedWins + combinedLosses > 0
      ? (combinedWins / (combinedWins + combinedLosses)) * 100
      : 0;

  return (
    <section
      aria-label="Dual-Wallet Paper Trading Lab"
      data-testid="paper-trading-page"
      className="space-y-5"
    >
      {/* Dual-Wallet Selector Bar */}
      <div className="glass-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-white/[0.07] p-3">
        <div
          role="tablist"
          aria-label="Paper Lab Wallet Mode"
          className="flex flex-wrap items-center gap-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={walletTab === 'futures'}
            onClick={() => {
              setWalletTab('futures');
              onSwitchGlobalMarketMode?.('futures');
            }}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition-all ${
              walletTab === 'futures'
                ? 'border border-purple-500/45 bg-purple-500/15 dark:bg-[#C65BF7]/20 text-purple-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-[#8B90A2] hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <span>Futures Paper Trades</span>
            <span className="rounded-md bg-slate-200/80 dark:bg-white/[0.1] px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
              {futOpenPipeline}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={walletTab === 'spot'}
            onClick={() => {
              setWalletTab('spot');
              onSwitchGlobalMarketMode?.('spot');
            }}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition-all ${
              walletTab === 'spot'
                ? 'border border-emerald-500/45 bg-emerald-500/15 dark:bg-emerald-500/25 text-emerald-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-[#8B90A2] hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <span>Spot Paper Trades</span>
            <span className="rounded-md bg-slate-200/80 dark:bg-white/[0.1] px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
              {spotOpenPipeline}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={walletTab === 'combined'}
            onClick={() => setWalletTab('combined')}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition-all ${
              walletTab === 'combined'
                ? 'bg-[#4B7BFF] text-white shadow-sm'
                : 'text-slate-600 dark:text-[#8B90A2] hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <span>Combined Summary</span>
            <span className="rounded-md bg-white/20 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
              {spotOpenPipeline + futOpenPipeline}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-3 px-2 font-mono text-xs tabular-nums text-slate-600 dark:text-[#8B90A2]">
          <span>
            Spot Eq{' '}
            <strong className="text-emerald-600 dark:text-emerald-400">
              ${spotStats.equityUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </strong>
          </span>
          <span className="text-slate-300 dark:text-white/15">|</span>
          <span>
            Futures Eq{' '}
            <strong className="text-purple-700 dark:text-[#E0A3FF]">
              ${futuresStats.equityUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </strong>
          </span>
        </div>
      </div>

      {walletTab === 'combined' ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <FlaskConical className="h-5 w-5 text-[#4B7BFF]" />
                <h2 className="text-[19px] sm:text-[22px] font-bold text-slate-900 dark:text-white">
                  Combined Spot &amp; Futures Paper Summary
                </h2>
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-[#848899]">
                Strictly isolated Binance Spot (1x · 0.10% fee) and USD-M Futures (1x–125x · 0.02%/0.05% fee) wallets tracked simultaneously on independent live feeds
              </p>
            </div>

            <button
              type="button"
              onClick={() => onExportCsv('combined')}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.09]"
            >
              <Download className="h-4 w-4" />
              <span>Export Combined CSV</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 font-mono tabular-nums">
            <div className="glass-surface rounded-2xl border border-blue-500/30 p-4">
              <div className="font-sans text-xs font-semibold text-blue-700 dark:text-[#8EA9FF]">
                Combined Total Equity
              </div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
                ${combinedTotalEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                Base ${combinedStartBase.toLocaleString()} ·{' '}
                {formatSignedPct(
                  ((combinedTotalEquity - combinedStartBase) / Math.max(1, combinedStartBase)) * 100
                )}
              </div>
            </div>

            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-xs font-semibold text-slate-500 dark:text-[#848899]">
                Total Realized PnL
              </div>
              <div
                className={`mt-1.5 text-2xl font-bold ${
                  combinedRealized >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {combinedRealized >= 0 ? '+' : '-'}${Math.abs(combinedRealized).toFixed(2)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                Fees ${combinedFees.toFixed(2)}
              </div>
            </div>

            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-xs font-semibold text-slate-500 dark:text-[#848899]">
                Total Floating PnL
              </div>
              <div
                className={`mt-1.5 text-2xl font-bold ${
                  combinedFloating >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {combinedFloating >= 0 ? '+' : '-'}${Math.abs(combinedFloating).toFixed(2)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                {spotStats.activeCount + futuresStats.activeCount} active across both markets
              </div>
            </div>

            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-xs font-semibold text-slate-500 dark:text-[#848899]">
                Combined Win Rate
              </div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
                {combinedWins + combinedLosses > 0 ? `${combinedWinRate.toFixed(1)}%` : '--'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                <span className="text-emerald-600 dark:text-emerald-400">{combinedWins}W</span> ·{' '}
                <span className="text-slate-600 dark:text-[#9CA2B4]">{combinedBe}BE</span> ·{' '}
                <span className="text-rose-600 dark:text-rose-400">{combinedLosses}L</span>
              </div>
            </div>

            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-xs font-semibold text-slate-500 dark:text-[#848899]">
                Total Open Pipeline
              </div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
                {spotStats.activeCount + futuresStats.activeCount}{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-[#848899]">Active</span> ·{' '}
                {spotStats.pendingCount +
                  spotStats.untriggeredCount +
                  futuresStats.pendingCount +
                  futuresStats.untriggeredCount}{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-[#848899]">Open</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                {spotStats.closedCount + futuresStats.closedCount} closed total
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="glass-surface rounded-2xl border border-emerald-500/30 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    SPOT PAPER WALLET · 1x CASH · 0.10% FEE
                  </span>
                  <h3 className="mt-2 text-lg font-bold text-slate-900 dark:text-white">
                    Binance Spot Performance
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setWalletTab('spot')}
                  className="min-h-[38px] rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/25"
                >
                  Open Spot Trades
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5 font-mono text-xs tabular-nums">
                <div className="rounded-xl bg-slate-50 dark:bg-[#11131B] border border-slate-200 dark:border-transparent p-3">
                  <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                    Spot Equity
                  </div>
                  <div className="mt-1 font-bold text-slate-900 dark:text-white">
                    ${spotStats.equityUsd.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                    Cash ${spotStats.availableBalanceUsd.toFixed(0)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-[#11131B] border border-slate-200 dark:border-transparent p-3">
                  <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                    Holdings Value
                  </div>
                  <div className="mt-1 font-bold text-emerald-700 dark:text-emerald-300">
                    ${spotHoldings.reduce((s, h) => s + h.marketValueUsd, 0).toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                    {spotHoldings.length} coins held
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-[#11131B] border border-slate-200 dark:border-transparent p-3">
                  <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                    Realized / Float
                  </div>
                  <div
                    className={`mt-1 font-bold ${
                      spotStats.realizedPnlUsd >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {spotStats.realizedPnlUsd >= 0 ? '+' : '-'}$
                    {Math.abs(spotStats.realizedPnlUsd).toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                    ${spotStats.unrealizedPnlUsd.toFixed(2)} float
                  </div>
                </div>
              </div>
            </div>

            <div className="glass-surface rounded-2xl border border-purple-500/30 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="rounded-md border border-purple-500/40 bg-purple-500/12 px-2 py-0.5 font-mono text-[10px] font-bold text-purple-700 dark:text-[#E5B3FF]">
                    USD-M FUTURES WALLET · 1x–125x · 0.02%/0.05%
                  </span>
                  <h3 className="mt-2 text-lg font-bold text-slate-900 dark:text-white">
                    Binance USD-M Futures Performance
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setWalletTab('futures')}
                  className="min-h-[38px] rounded-xl border border-purple-500/40 bg-purple-500/15 px-3.5 py-1.5 text-xs font-bold text-purple-800 dark:text-[#EABFFF] hover:bg-purple-500/25"
                >
                  Open Futures Trades
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5 font-mono text-xs tabular-nums">
                <div className="rounded-xl bg-slate-50 dark:bg-[#11131B] border border-slate-200 dark:border-transparent p-3">
                  <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                    Futures Equity
                  </div>
                  <div className="mt-1 font-bold text-slate-900 dark:text-white">
                    ${futuresStats.equityUsd.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                    Avail ${futuresStats.availableBalanceUsd.toFixed(0)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-[#11131B] border border-slate-200 dark:border-transparent p-3">
                  <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                    Margin Mode
                  </div>
                  <div className="mt-1 font-bold text-blue-700 dark:text-[#A8C2FF]">
                    {futuresSettings.marginMode} · {futuresSettings.leverage}x
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                    {futuresSettings.positionMode.replace('_', '-')}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-[#11131B] border border-slate-200 dark:border-transparent p-3">
                  <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                    Realized / Float
                  </div>
                  <div
                    className={`mt-1 font-bold ${
                      futuresStats.realizedPnlUsd >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {futuresStats.realizedPnlUsd >= 0 ? '+' : '-'}$
                    {Math.abs(futuresStats.realizedPnlUsd).toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-[#6E7488]">
                    ${futuresStats.unrealizedPnlUsd.toFixed(2)} float
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Wallet Title & Controls */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <FlaskConical
                  className={`h-5 w-5 ${isSpotView ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#C65BF7]'}`}
                />
                <h2 className="text-[19px] sm:text-[22px] font-bold text-slate-900 dark:text-white">
                  {isSpotView ? 'Spot Paper Trading Wallet' : 'USD-M Futures Paper Lab'}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-bold ${
                    settings.autoTradeEnabled
                      ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      settings.autoTradeEnabled ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  {settings.autoTradeEnabled
                    ? `AUTO-${isSpotView ? 'SPOT' : 'FUTURES'} ON`
                    : 'AUTO PAUSED'}
                </span>

                <button
                  type="button"
                  onClick={onOpenMoneyPlans}
                  className="inline-flex items-center gap-1 rounded-full border border-blue-500/40 bg-blue-500/12 dark:bg-[#4B7BFF]/15 px-2.5 py-0.5 font-mono text-[10.5px] font-bold text-blue-700 dark:text-[#A5C0FF] hover:bg-blue-500/20"
                >
                  <Wallet className="h-3 w-3" />
                  <span>
                    {activePlan.code} ·{' '}
                    {settings.sizingMode === 'fixed_risk_usd'
                      ? `$${(settings.fixedRiskUsd ?? 100).toFixed(0)} Risk`
                      : `${settings.riskPerTradePct.toFixed(2)}% Risk`}
                  </span>
                </button>
              </div>

              <p className="text-xs text-slate-600 dark:text-[#848899]">
                {isSpotView
                  ? `Isolated Spot Cash Account (1x · No Shorting · No Liquidation) · ${settings.tpTargetsConfig?.length ?? 3} TP levels · 0.10% Binance Spot fee`
                  : `Binance USD-M Perpetual Engine (${settings.marginMode} · ${settings.positionMode.replace('_', '-')} · MMR Liquidation) · ${settings.tpTargetsConfig?.length ?? 3} TP levels`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTicketOpen((v) => !v)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-blue-500/45 bg-blue-500/12 dark:bg-[#4B7BFF]/15 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-[#B4CAFF] hover:bg-blue-500/20"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>{ticketOpen ? 'Hide Order Ticket' : 'Open Order Ticket'}</span>
              </button>

              <button
                type="button"
                onClick={() => onToggleAutoTrade(activeWalletMode)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/12 px-3.5 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20"
              >
                {settings.autoTradeEnabled ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    <span>Pause Auto</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    <span>Resume Auto</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.09]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Settings</span>
              </button>

              <button
                type="button"
                onClick={() => onExportCsv(activeWalletMode)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.09]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>

              <button
                type="button"
                onClick={() => onResetPortfolio(activeWalletMode)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset {isSpotView ? 'Spot' : 'Futures'} Wallet</span>
              </button>
            </div>
          </div>

          {settings.circuitBreakerTripped && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/12 p-4 text-xs text-rose-800 dark:text-rose-200">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                <span>
                  <strong>Circuit Breaker Tripped:</strong> {settings.circuitBreakerReason}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onResetCircuitBreaker(activeWalletMode)}
                className="min-h-[38px] rounded-xl bg-rose-500 px-3.5 py-1.5 font-semibold text-white hover:bg-rose-600"
              >
                Reset Breaker
              </button>
            </div>
          )}

          {settingsOpen && (
            <div className="glass-surface grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-2xl border border-slate-200 dark:border-white/[0.08] p-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#C8CDDC] mb-1">
                  Starting Balance (USDT)
                </label>
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={settings.startingBalance}
                  onChange={(e) =>
                    onUpdateSettings(
                      { startingBalance: Math.max(100, Number(e.target.value) || 10_000) },
                      activeWalletMode
                    )
                  }
                  className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#12141C] px-3 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#C8CDDC] mb-1">
                  Max Concurrent Open Trades
                </label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={settings.maxConcurrentTrades}
                  onChange={(e) =>
                    onUpdateSettings(
                      { maxConcurrentTrades: Math.max(1, Number(e.target.value) || 4) },
                      activeWalletMode
                    )
                  }
                  className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#12141C] px-3 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                />
              </div>

              {!isSpotView ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#C8CDDC] mb-1">
                    Futures Position Mode
                  </label>
                  <select
                    value={settings.positionMode}
                    onChange={(e) =>
                      onUpdateSettings(
                        { positionMode: e.target.value === 'HEDGE' ? 'HEDGE' : 'ONE_WAY' },
                        'futures'
                      )
                    }
                    className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#12141C] px-3 text-xs font-semibold text-slate-900 dark:text-white"
                  >
                    <option value="ONE_WAY">One-Way Mode (Default)</option>
                    <option value="HEDGE">Hedge Mode (Simultaneous L/S)</option>
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#C8CDDC] mb-1">
                    Spot Trading Fee (%)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={1}
                    value={settings.spotFeeRatePct}
                    onChange={(e) =>
                      onUpdateSettings(
                        { spotFeeRatePct: Math.max(0, Number(e.target.value) || 0.1) },
                        'spot'
                      )
                    }
                    className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#12141C] px-3 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                  />
                </div>
              )}
            </div>
          )}

          {/* Order Ticket */}
          {ticketOpen && (
            <BinanceOrderTicket
              selectedSymbol={selectedSymbol}
              marketMode={activeWalletMode}
              globalMarketMode={globalMarketMode}
              pairs={pairs}
              orderBook={orderBook}
              settings={settings}
              availableBalanceUsd={stats.availableBalanceUsd}
              equityUsd={stats.equityUsd}
              activePlan={activePlan}
              spotHoldings={spotHoldings}
              getLiveMarketQuote={getLiveMarketQuote}
              seedSignal={
                seedSignal && seedSignal.marketMode === activeWalletMode ? seedSignal : null
              }
              onClearSeedSignal={onClearSeedSignal}
              onSelectSymbol={onSelectSymbol}
              onUpdateSettings={(patch) => onUpdateSettings(patch, activeWalletMode)}
              onSubmitOrder={onSubmitManualOrder}
              onExecuteLiveOrder={onExecuteLiveRequest}
            />
          )}

          {/* 5 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5 gap-3.5 font-mono tabular-nums">
            <div
              className={`glass-surface min-w-0 rounded-2xl border p-4 ${
                isSpotView ? 'border-emerald-500/30' : 'border-blue-500/30'
              }`}
            >
              <div
                className={`font-sans text-xs font-semibold ${
                  isSpotView ? 'text-emerald-700 dark:text-emerald-300' : 'text-blue-700 dark:text-[#8EA9FF]'
                }`}
              >
                {isSpotView ? 'Spot Wallet Equity' : 'Virtual Equity Balance'}
              </div>
              <div className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white truncate">
                ${stats.equityUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                <span
                  className={
                    stats.unrealizedPnlUsd >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {stats.unrealizedPnlUsd >= 0 ? '+' : '-'}${Math.abs(stats.unrealizedPnlUsd).toFixed(2)} float
                </span>{' '}
                · Avail ${stats.availableBalanceUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
              </div>
            </div>

            <div className="glass-surface min-w-0 rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-xs font-semibold text-slate-500 dark:text-[#848899]">
                {isSpotView ? 'Spot Realized Net PnL' : 'Realized Net PnL'}
              </div>
              <div
                className={`mt-1.5 text-xl sm:text-2xl font-bold truncate ${
                  stats.realizedPnlUsd >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {stats.realizedPnlUsd >= 0 ? '+' : '-'}${Math.abs(stats.realizedPnlUsd).toFixed(2)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                {formatSignedPct(stats.realizedPnlPct)} · Fees ${stats.totalFeesUsd.toFixed(2)}
              </div>
            </div>

            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-xs font-semibold text-slate-500 dark:text-[#848899]">
                Win Rate
              </div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
                {stats.wins + stats.losses > 0 ? `${stats.winRatePct.toFixed(1)}%` : '--'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                <span className="text-emerald-600 dark:text-emerald-400">{stats.wins}W</span> ·{' '}
                <span>{stats.breakevens}BE</span> ·{' '}
                <span className="text-rose-600 dark:text-rose-400">{stats.losses}L</span>
              </div>
            </div>

            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-xs font-semibold text-slate-500 dark:text-[#848899]">
                Profit Factor / Avg R
              </div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
                {stats.closedCount > 0 ? stats.profitFactor.toFixed(2) : '--'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                Avg {stats.avgAchievedRR >= 0 ? '+' : ''}
                {stats.avgAchievedRR.toFixed(2)}R achieved
              </div>
            </div>

            <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4">
              <div className="font-sans text-xs font-semibold text-slate-500 dark:text-[#848899]">
                {isSpotView ? 'Spot Holdings / Pipeline' : 'Order Pipeline'}
              </div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white">
                {stats.activeCount}{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-[#848899]">
                  {isSpotView ? 'Held' : 'Active'}
                </span>{' '}
                · {stats.pendingCount + stats.untriggeredCount}{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-[#848899]">Open</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-[#848899]">
                {stats.closedCount} Closed · {stats.expiredCount} Exp
              </div>
            </div>
          </div>

          {/* Spot Holdings Summary Card */}
          {isSpotView && spotHoldings.length > 0 && (
            <div className="glass-surface rounded-2xl border border-emerald-500/25 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Coins className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Spot Paper Wallet Holdings
                  </h3>
                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    {spotHoldings.length} ASSETS
                  </span>
                </div>
                <span className="font-mono text-xs text-slate-600 dark:text-[#9CA2B4] tabular-nums">
                  Total Market Value{' '}
                  <strong className="text-slate-900 dark:text-white">
                    ${spotHoldings.reduce((s, h) => s + h.marketValueUsd, 0).toFixed(2)}
                  </strong>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 font-mono text-xs tabular-nums">
                {spotHoldings.map((h) => (
                  <div
                    key={h.symbol}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#12151E] p-3"
                  >
                    <div className="flex items-center gap-2.5">
                      <CoinIcon symbol={h.symbol} size={26} />
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">
                          {h.baseAsset}{' '}
                          <span className="font-normal text-slate-500 dark:text-[#848899]">
                            {h.qty.toPrecision(5)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-[#848899] mt-0.5">
                          Avg ${formatPrice(h.avgBuyPrice)} · Val ${h.marketValueUsd.toFixed(2)}
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div
                        className={`font-bold ${
                          h.unrealizedPnlUsd >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatSignedPct(h.unrealizedPnlPct)}
                      </div>
                      <button
                        type="button"
                        onClick={() => onViewChartSymbol(h.symbol, 'spot')}
                        className="mt-1 font-sans text-[11px] font-semibold text-blue-600 dark:text-[#89A9FF] hover:underline"
                      >
                        Chart →
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Simulated Equity Curve + Performance by Trade Style */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Simulated Equity Curve
                  </h3>
                </div>
                <span className="font-mono text-xs text-slate-500 dark:text-[#848899] tabular-nums">
                  {stats.closedCount} closed trades plotted
                </span>
              </div>
              <EquityCurveSvg
                points={stats.equityCurve}
                baseEquity={stats.startingBalance}
                isDark={isDark}
              />
            </div>

            <div className="lg:col-span-5 glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Performance by Trade Style
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-[#7D8294]">
                  Closed trades only
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                {stats.byStyle.map((st) => (
                  <div
                    key={st.style}
                    className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#12141C] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-900 dark:text-white">{st.style}</span>
                      <span className="text-slate-500 dark:text-[#7D8294]">{st.totalTrades}t</span>
                    </div>
                    <div
                      className={`text-sm font-bold ${
                        st.netPnlUsd > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : st.netPnlUsd < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-600 dark:text-[#C8CDDC]'
                      }`}
                    >
                      {st.netPnlUsd >= 0 ? '' : '-'}${Math.abs(st.netPnlUsd).toFixed(2)}
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-[#848899]">
                      WR {st.totalTrades > 0 ? `${st.winRatePct.toFixed(0)}%` : '--'} · Avg{' '}
                      {st.avgRR >= 0 ? '+' : ''}
                      {st.avgRR.toFixed(2)}R
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Trade Positions & History Tabs */}
          <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTradeTab('active')}
                className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                  tradeTab === 'active'
                    ? 'bg-[#4B7BFF] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Active Positions ({activePositions.length})
              </button>
              <button
                type="button"
                onClick={() => setTradeTab('open')}
                className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                  tradeTab === 'open'
                    ? 'bg-[#4B7BFF] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Open / Trigger Orders ({openOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setTradeTab('closed')}
                className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                  tradeTab === 'closed'
                    ? 'bg-[#4B7BFF] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Closed History ({closedHistory.length})
              </button>
            </div>

            {tradeTab === 'active' && (
              <div className="space-y-3">
                {activePositions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] p-8 text-center text-xs text-slate-500 dark:text-[#848899]">
                    No active {isSpotView ? 'Spot holdings' : 'Futures positions'} right now. Place a manual order above or let Auto-Trade fill resting setups.
                  </div>
                ) : (
                  activePositions.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-2xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#11131B] p-4 space-y-3 font-mono tabular-nums"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <CoinIcon symbol={t.symbol} size={26} />
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                              t.direction === 'LONG'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {t.direction === 'LONG' ? (
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowDownRight className="h-3.5 w-3.5" />
                            )}
                            {t.marketMode === 'spot'
                              ? 'SPOT BUY 1x'
                              : `${t.direction} ${t.leverage}x`}
                          </span>
                          <span className="font-sans text-sm font-bold text-slate-900 dark:text-white">
                            {t.baseAsset}/USDT
                          </span>
                          {t.marketMode !== 'spot' && (
                            <span className="rounded border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-[#9CA2B4]">
                              {t.marginMode}
                            </span>
                          )}
                          <span className="rounded border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-[#9CA2B4]">
                            {t.orderType}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-[#848899]">
                            {t.remainingPct.toFixed(0)}% Open
                          </span>
                        </div>

                        <div className="flex items-center gap-2.5">
                          <div className="text-right">
                            <div
                              className={`text-sm font-bold ${
                                t.unrealizedPnlUsd >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {t.unrealizedPnlUsd >= 0 ? '+' : '-'}$
                              {Math.abs(t.unrealizedPnlUsd).toFixed(2)}
                            </div>
                            <div className="text-[10.5px] text-slate-500 dark:text-[#848899]">
                              {formatSignedPct(t.unrealizedPnlPct)}{' '}
                              {t.marketMode === 'spot' ? 'PnL' : 'ROE'}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onViewChartSymbol(t.symbol, t.marketMode)}
                            aria-label={`View ${t.symbol} chart`}
                            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] text-slate-700 dark:text-[#C8CDDC] hover:text-slate-900 dark:hover:text-white"
                          >
                            <CandlestickChart className="h-4 w-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => onManualCloseTrade(t.id)}
                            className="min-h-[40px] rounded-xl border border-rose-500/40 bg-rose-500/12 px-3.5 py-1.5 font-sans text-xs font-bold text-rose-700 dark:text-rose-200 hover:bg-rose-500/25"
                          >
                            {t.marketMode === 'spot' ? 'Sell' : 'Close'}
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 rounded-xl bg-white dark:bg-[#0D0F15] border border-slate-200 dark:border-transparent px-3 py-2 text-[11px] text-slate-600 dark:text-[#9CA2B4]">
                        <span>
                          {t.marketMode === 'spot' ? 'Cost' : 'Margin'}{' '}
                          <strong className="text-slate-900 dark:text-white">
                            ${t.marginUsd.toFixed(0)}
                          </strong>
                        </span>
                        {t.marketMode === 'futures' && t.liquidationPrice > 0 && (
                          <span className="text-amber-700 dark:text-amber-300">
                            Liq <strong>${formatPrice(t.liquidationPrice)}</strong> · Margin Ratio{' '}
                            {t.marginRatioPct.toFixed(1)}%
                          </span>
                        )}
                        <span className="text-rose-600 dark:text-rose-300 font-semibold">
                          SL ${formatPrice(t.currentStopLoss)}
                          {t.trailingActivated ? ' (Trail)' : ''}
                        </span>
                        <span>
                          Avg Entry{' '}
                          <strong className="text-slate-900 dark:text-white">
                            ${formatPrice(t.avgEntryPrice)}
                          </strong>
                        </span>
                        <span>
                          Live{' '}
                          <strong className="text-slate-900 dark:text-white">
                            ${formatPrice(t.currentPrice)}
                          </strong>
                        </span>
                        {t.tpTargets && t.tpTargets.length > 0 ? (
                          t.tpTargets.map((step) => (
                            <span
                              key={step.level}
                              className={
                                step.hit
                                  ? 'text-emerald-700 dark:text-emerald-300 line-through opacity-75'
                                  : 'text-emerald-600 dark:text-emerald-300 font-semibold'
                              }
                            >
                              TP{step.level} ${formatPrice(step.price)} ({step.closePct}%)
                            </span>
                          ))
                        ) : (
                          <>
                            <span className="text-emerald-600 dark:text-emerald-300">
                              TP1 ${formatPrice(t.tp1)}
                            </span>
                            <span className="text-emerald-600 dark:text-emerald-300">
                              TP2 ${formatPrice(t.tp2)}
                            </span>
                            <span className="text-emerald-600 dark:text-emerald-400">
                              TP3 ${formatPrice(t.tp3)}
                            </span>
                          </>
                        )}
                      </div>
                      <TriggerAuditCollapsible snapshot={t.triggerSnapshot} compact />
                    </div>
                  ))
                )}
              </div>
            )}

            {tradeTab === 'open' && (
              <div className="space-y-2.5">
                {openOrders.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] p-8 text-center text-xs text-slate-500 dark:text-[#848899]">
                    No pending limit or conditional trigger orders queued.
                  </div>
                ) : (
                  openOrders.map((t) => (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#11131B] p-3.5 font-mono text-xs tabular-nums"
                    >
                      <div className="flex items-center gap-2.5">
                        <CoinIcon symbol={t.symbol} size={24} />
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={
                                t.direction === 'LONG'
                                  ? 'font-bold text-emerald-600 dark:text-emerald-300'
                                  : 'font-bold text-rose-600 dark:text-rose-300'
                              }
                            >
                              {t.marketMode === 'spot' ? 'BUY' : t.direction}
                            </span>
                            <span className="font-sans font-bold text-slate-900 dark:text-white">
                              {t.baseAsset}/USDT
                            </span>
                            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                              {t.status.replace('_', ' ')} · {t.orderType}
                            </span>
                          </div>
                            <div className="text-[11px] text-slate-500 dark:text-[#848899]">
                              Entry ${formatPrice(t.entryPrice)} · SL ${formatPrice(t.currentStopLoss)} · TP1 ${formatPrice(t.tp1)}
                            </div>
                            <TriggerAuditCollapsible snapshot={t.triggerSnapshot} compact />
                          </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onViewChartSymbol(t.symbol, t.marketMode)}
                          className="min-h-[38px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-3 py-1.5 font-sans text-xs font-semibold text-slate-700 dark:text-[#D6DAE6]"
                        >
                          Chart
                        </button>
                        <button
                          type="button"
                          onClick={() => onCancelPendingOrder(t.id)}
                          className="min-h-[38px] rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-1.5 font-sans text-xs font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/25"
                        >
                          Cancel
                        </button>
                      </div>
                      <TriggerAuditCollapsible snapshot={t.triggerSnapshot} compact />
                    </div>
                  ))
                )}
              </div>
            )}

            {tradeTab === 'closed' && (
              <div className="space-y-2.5">
                {closedHistory.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] p-8 text-center text-xs text-slate-500 dark:text-[#848899]">
                    No closed trade history recorded in this wallet yet.
                  </div>
                ) : (
                  closedHistory.slice(0, 40).map((t) => (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#11131B] p-3 font-mono text-xs tabular-nums"
                    >
                      <div className="flex items-center gap-2.5">
                        <CoinIcon symbol={t.symbol} size={24} />
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={
                                t.direction === 'LONG'
                                  ? 'font-bold text-emerald-600 dark:text-emerald-300'
                                  : 'font-bold text-rose-600 dark:text-rose-300'
                              }
                            >
                              {t.direction}
                            </span>
                            <span className="font-sans font-bold text-slate-900 dark:text-white">
                              {t.baseAsset}/USDT
                            </span>
                            <span className="rounded bg-slate-200/80 dark:bg-white/[0.06] px-2 py-0.5 text-[10px] text-slate-700 dark:text-[#C8CDDC]">
                              {t.exitReason || t.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#848899] mt-0.5">
                            Entry ${formatPrice(t.avgEntryPrice)} → Exit $
                            {formatPrice(t.exitPrice ?? t.currentPrice)} ·{' '}
                            {t.closedAt ? formatTimeClock(t.closedAt) : ''}
                          </div>
                          <TriggerAuditCollapsible snapshot={t.triggerSnapshot} compact />
                        </div>
                      </div>

                      <div
                        className={`text-sm font-bold ${
                          t.realizedPnlUsd > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : t.realizedPnlUsd < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-600 dark:text-[#9CA2B4]'
                        }`}
                      >
                        {t.realizedPnlUsd >= 0 ? '+' : '-'}${Math.abs(t.realizedPnlUsd).toFixed(2)}
                      </div>
                      <TriggerAuditCollapsible snapshot={t.triggerSnapshot} compact />
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
