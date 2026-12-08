import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Coins,
  Layers,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  BinanceOrderType,
  FullTradeSignal,
  ManualOrderRequest,
  MarginMode,
  MarketMode,
  MarketPair,
  MoneyManagementPlan,
  OrderBookSnapshot,
  PaperPortfolioSettings,
  ScaledDistribution,
  SpotHolding,
  TimeInForce,
  TradeDirection,
  TriggerPriceSource,
} from '../types/market';
import {
  calculateLiquidationPrice,
  calculateMaxSafeLeverage,
  getBinanceMaintenanceMarginRate,
} from '../utils/moneyManagement';
import { buildScaledOrderRungs } from '../utils/paperTradingEngine';
import { formatPrice, stripUsdt } from '../utils/format';
import { CoinIcon } from './CoinIcon';

interface BinanceOrderTicketProps {
  selectedSymbol: string;
  marketMode: MarketMode;
  globalMarketMode?: MarketMode;
  pairs: MarketPair[];
  orderBook: OrderBookSnapshot | null;
  settings: PaperPortfolioSettings;
  availableBalanceUsd: number;
  equityUsd: number;
  activePlan: MoneyManagementPlan;
  spotHoldings?: SpotHolding[];
  getLiveMarketQuote?: (
    symbol: string,
    mode: MarketMode
  ) => { price: number; bid: number; ask: number };
  seedSignal: FullTradeSignal | null;
  onClearSeedSignal: () => void;
  onSelectSymbol: (symbol: string) => void;
  onUpdateSettings: (patch: Partial<PaperPortfolioSettings>) => void;
  onSubmitOrder: (request: ManualOrderRequest) => void;
  onExecuteLiveOrder?: (request: ManualOrderRequest) => void;
}

const LEVERAGE_PRESETS = [1, 3, 5, 10, 20, 50, 100, 125];

const ALL_ORDER_TYPES: Array<{
  id: BinanceOrderType;
  label: string;
  short: string;
  spotSupported: boolean;
}> = [
  { id: 'MARKET', label: 'Market', short: 'Market', spotSupported: true },
  { id: 'LIMIT', label: 'Limit', short: 'Limit', spotSupported: true },
  { id: 'POST_ONLY', label: 'Post-Only', short: 'Post-Only', spotSupported: true },
  { id: 'CONDITIONAL_LIMIT', label: 'Stop-Limit', short: 'Stop-Limit', spotSupported: true },
  { id: 'CONDITIONAL_MARKET', label: 'Stop-Market', short: 'Stop-Mkt', spotSupported: false },
  { id: 'TRAILING_STOP', label: 'Trailing Stop', short: 'Trailing', spotSupported: true },
  { id: 'SCALED', label: 'Scaled Order', short: 'Scaled', spotSupported: true },
];

function formatNumInput(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '';
  if (val >= 1000) return val.toFixed(2);
  if (val >= 1) return val.toFixed(4);
  if (val >= 0.01) return val.toFixed(5);
  return val.toFixed(7);
}

export function BinanceOrderTicket({
  selectedSymbol,
  marketMode,
  globalMarketMode,
  pairs,
  orderBook,
  settings,
  availableBalanceUsd,
  equityUsd,
  activePlan,
  spotHoldings = [],
  getLiveMarketQuote,
  seedSignal,
  onClearSeedSignal,
  onSelectSymbol,
  onUpdateSettings,
  onSubmitOrder,
  onExecuteLiveOrder,
}: BinanceOrderTicketProps) {
  const isSpot = marketMode === 'spot';

  const [symbol, setSymbol] = useState<string>(selectedSymbol);
  const [direction, setDirection] = useState<TradeDirection>('LONG');
  const [orderType, setOrderType] = useState<BinanceOrderType>('LIMIT');
  const [marginMode, setMarginMode] = useState<MarginMode>(
    isSpot ? 'ISOLATED' : settings.marginMode
  );
  const [leverage, setLeverage] = useState<number>(
    isSpot ? 1 : Math.min(125, Math.max(1, settings.leverage))
  );
  const [marginInput, setMarginInput] = useState<string>('250');
  const [limitPriceInput, setLimitPriceInput] = useState<string>('');
  const [triggerPriceInput, setTriggerPriceInput] = useState<string>('');
  const [triggerSource, setTriggerSource] = useState<TriggerPriceSource>('MARK');
  const [callbackRateInput, setCallbackRateInput] = useState<string>('1.0');
  const [activationPriceInput, setActivationPriceInput] = useState<string>('');
  const [scaledLowerInput, setScaledLowerInput] = useState<string>('');
  const [scaledUpperInput, setScaledUpperInput] = useState<string>('');
  const [scaledCount, setScaledCount] = useState<number>(4);
  const [scaledDist, setScaledDist] = useState<ScaledDistribution>('ASCENDING');
  const [timeInForce, setTimeInForce] = useState<TimeInForce>('GTC');
  const [reduceOnly, setReduceOnly] = useState<boolean>(false);
  const [tpSlOpen, setTpSlOpen] = useState<boolean>(false);
  const [stopLossInput, setStopLossInput] = useState<string>('');
  const [tp1Input, setTp1Input] = useState<string>('');
  const [tp2Input, setTp2Input] = useState<string>('');
  const [tp3Input, setTp3Input] = useState<string>('');

  useEffect(() => {
    if (!seedSignal) {
      setSymbol(selectedSymbol);
    }
  }, [selectedSymbol, seedSignal]);

  useEffect(() => {
    if (isSpot) {
      setLeverage(1);
      setMarginMode('ISOLATED');
      setReduceOnly(false);
      setTriggerSource('LAST');
      setOrderType((prev) => (prev === 'CONDITIONAL_MARKET' ? 'CONDITIONAL_LIMIT' : prev));
    } else {
      setMarginMode(settings.marginMode);
      setLeverage(Math.min(125, Math.max(1, settings.leverage)));
    }
  }, [isSpot, settings.marginMode, settings.leverage]);

  const useScannerFallback = !globalMarketMode || globalMarketMode === marketMode;
  const activePair = useMemo(
    () => (useScannerFallback ? pairs.find((p) => p.symbol === symbol) : undefined),
    [pairs, symbol, useScannerFallback]
  );

  const isolatedQuote = getLiveMarketQuote?.(symbol, marketMode);

  const livePrice =
    (isolatedQuote && isolatedQuote.price > 0
      ? isolatedQuote.price
      : useScannerFallback && orderBook && orderBook.symbol === symbol && orderBook.midPrice > 0
        ? orderBook.midPrice
        : activePair?.price) ?? 0;

  const bestBid =
    (isolatedQuote && isolatedQuote.bid > 0
      ? isolatedQuote.bid
      : useScannerFallback && orderBook && orderBook.symbol === symbol && orderBook.bestBid > 0
        ? orderBook.bestBid
        : activePair?.bestBid) ?? livePrice * 0.9998;

  const bestAsk =
    (isolatedQuote && isolatedQuote.ask > 0
      ? isolatedQuote.ask
      : useScannerFallback && orderBook && orderBook.symbol === symbol && orderBook.bestAsk > 0
        ? orderBook.bestAsk
        : activePair?.bestAsk) ?? livePrice * 1.0002;

  const currentSpotHolding = useMemo(
    () => (isSpot ? spotHoldings.find((h) => h.symbol === symbol) ?? null : null),
    [isSpot, spotHoldings, symbol]
  );
  const heldSpotQty = currentSpotHolding?.qty ?? 0;
  const heldSpotValueUsd = currentSpotHolding?.marketValueUsd ?? 0;
  const isSpotSellSide = isSpot && direction === 'SHORT';
  const isSpotSellBlocked = isSpotSellSide && heldSpotQty <= 0;

  useEffect(() => {
    if (seedSignal || livePrice <= 0) return;
    setLimitPriceInput(formatNumInput(direction === 'LONG' ? bestBid * 0.999 : bestAsk * 1.001));
    setTriggerPriceInput(formatNumInput(direction === 'LONG' ? livePrice * 1.004 : livePrice * 0.996));
    setScaledLowerInput(formatNumInput(livePrice * 0.985));
    setScaledUpperInput(formatNumInput(livePrice * 1.0));
  }, [symbol, marketMode, livePrice > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const lastAppliedSeedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!seedSignal || seedSignal.isBearishWarning) {
      lastAppliedSeedIdRef.current = null;
      return;
    }
    if (lastAppliedSeedIdRef.current === seedSignal.id) return;
    lastAppliedSeedIdRef.current = seedSignal.id;

    setSymbol(seedSignal.symbol);
    setDirection(isSpot ? 'LONG' : seedSignal.direction);
    setOrderType(
      isSpot && seedSignal.suggestedOrderType === 'CONDITIONAL_MARKET'
        ? 'CONDITIONAL_LIMIT'
        : seedSignal.suggestedOrderType
    );
    const lev = isSpot
      ? 1
      : Math.max(1, Math.min(activePlan.maxLeverageCap, seedSignal.recommendedLeverage));
    setLeverage(lev);
    setMarginMode(isSpot ? 'ISOLATED' : seedSignal.recommendedMarginMode);
    setLimitPriceInput(formatNumInput(seedSignal.entryPrice));
    setTriggerPriceInput(formatNumInput(seedSignal.entryPrice));
    setCallbackRateInput(String(seedSignal.trailingStopSuggestion.callbackRatePct));
    setActivationPriceInput(formatNumInput(seedSignal.tp1));
    const lower =
      seedSignal.direction === 'LONG'
        ? seedSignal.entryPrice * 0.992
        : seedSignal.entryPrice;
    const upper =
      seedSignal.direction === 'LONG'
        ? seedSignal.entryPrice
        : seedSignal.entryPrice * 1.008;
    setScaledLowerInput(formatNumInput(lower));
    setScaledUpperInput(formatNumInput(upper));
    setStopLossInput(formatNumInput(seedSignal.stopLoss));
    setTp1Input(formatNumInput(seedSignal.tp1));
    setTp2Input(formatNumInput(seedSignal.tp2));
    setTp3Input(formatNumInput(seedSignal.tp3));
    setTpSlOpen(true);

    const riskUsd =
      activePlan.riskSizingMode === 'FIXED_USD'
        ? Math.max(5, activePlan.fixedRiskUsd ?? 100)
        : equityUsd * (activePlan.riskPerTradePct / 100);
    const slDistFrac = Math.max(0.0025, seedSignal.riskPct / 100);
    const targetNotional = riskUsd / slDistFrac;
    const maxSafeAvail = Math.max(100, availableBalanceUsd * 0.4);
    const targetMargin = Math.max(
      25,
      Math.min(maxSafeAvail, targetNotional / Math.max(1, lev))
    );
    setMarginInput(targetMargin.toFixed(0));
  }, [seedSignal, isSpot, activePlan, equityUsd, availableBalanceUsd]);

  const effectiveLeverage = isSpot ? 1 : Math.max(1, Math.min(125, leverage));
  const marginUsd = Math.max(0, Number(marginInput) || 0);
  const notionalUsd = isSpot ? marginUsd : marginUsd * effectiveLeverage;

  const estEntryPrice = useMemo(() => {
    if (orderType === 'MARKET' || orderType === 'TRAILING_STOP') return livePrice;
    if (orderType === 'CONDITIONAL_MARKET') return Number(triggerPriceInput) || livePrice;
    if (orderType === 'SCALED') {
      const lo = Number(scaledLowerInput) || livePrice * 0.985;
      const hi = Number(scaledUpperInput) || livePrice;
      return (lo + hi) / 2;
    }
    return Number(limitPriceInput) || livePrice;
  }, [orderType, livePrice, triggerPriceInput, scaledLowerInput, scaledUpperInput, limitPriceInput]);

  const coinQty = estEntryPrice > 0 ? notionalUsd / estEntryPrice : 0;
  const mmr = isSpot ? 0 : getBinanceMaintenanceMarginRate(notionalUsd);
  const crossExtraBufferUsd =
    !isSpot && marginMode === 'CROSS' ? Math.max(0, availableBalanceUsd - marginUsd) : 0;
  const estLiqPrice =
    isSpot || effectiveLeverage <= 1 || estEntryPrice <= 0
      ? 0
      : calculateLiquidationPrice({
          entryPrice: estEntryPrice,
          direction,
          leverage: effectiveLeverage,
          marginMode,
          notionalUsd,
          crossExtraBufferUsd,
          marketMode,
        }).liqPrice;

  const parsedSl = Number(stopLossInput) || 0;
  const slDistPct =
    estEntryPrice > 0 && parsedSl > 0
      ? (Math.abs(estEntryPrice - parsedSl) / estEntryPrice) * 100
      : 0;
  const maxSafeLev =
    slDistPct > 0 ? calculateMaxSafeLeverage(slDistPct, 1.6) : activePlan.maxLeverageCap;
  const isLiqBeforeSl =
    !isSpot &&
    estLiqPrice > 0 &&
    parsedSl > 0 &&
    (direction === 'LONG' ? estLiqPrice >= parsedSl : estLiqPrice <= parsedSl);

  const isMakerOrder = orderType === 'LIMIT' || orderType === 'POST_ONLY' || orderType === 'SCALED';
  const spotFeePct = settings.spotFeeRatePct ?? 0.1;
  const appliedFeePct = isSpot
    ? spotFeePct
    : isMakerOrder
      ? settings.makerFeeRatePct
      : settings.takerFeeRatePct;
  const estFeeUsd = notionalUsd * (appliedFeePct / 100);

  const visibleOrderTypes = useMemo(
    () => (isSpot ? ALL_ORDER_TYPES.filter((o) => o.spotSupported) : ALL_ORDER_TYPES),
    [isSpot]
  );

  const scaledPreviewRungs = useMemo(() => {
    if (orderType !== 'SCALED') return [];
    const lo = Number(scaledLowerInput) || livePrice * 0.985;
    const hi = Number(scaledUpperInput) || livePrice;
    if (lo <= 0 || hi <= 0 || notionalUsd <= 0) return [];
    return buildScaledOrderRungs({
      lowerPrice: Math.min(lo, hi),
      upperPrice: Math.max(lo, hi),
      orderCount: scaledCount,
      distribution: scaledDist,
      totalNotionalUsd: notionalUsd,
      direction,
    });
  }, [
    orderType,
    scaledLowerInput,
    scaledUpperInput,
    livePrice,
    scaledCount,
    scaledDist,
    notionalUsd,
    direction,
  ]);

  const quickPairOptions = useMemo(() => {
    const top = pairs.slice(0, 24).map((p) => p.symbol);
    for (const h of spotHoldings) {
      if (!top.includes(h.symbol)) top.unshift(h.symbol);
    }
    if (!top.includes(symbol)) top.unshift(symbol);
    return top;
  }, [pairs, spotHoldings, symbol]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSpotSellBlocked) return;
    const request: ManualOrderRequest = {
      symbol,
      marketMode,
      direction,
      style: seedSignal?.style ?? 'INTRADAY',
      orderType: isSpot && orderType === 'CONDITIONAL_MARKET' ? 'CONDITIONAL_LIMIT' : orderType,
      marginMode: isSpot ? 'ISOLATED' : marginMode,
      leverage: effectiveLeverage,
      marginUsd: isSpotSellSide && heldSpotValueUsd > 0 ? Math.min(marginUsd, heldSpotValueUsd) : marginUsd,
      limitPrice: Number(limitPriceInput) || undefined,
      triggerPrice: Number(triggerPriceInput) || undefined,
      triggerSource: isSpot ? 'LAST' : triggerSource,
      callbackRatePct: Number(callbackRateInput) || 1,
      activationPrice: Number(activationPriceInput) || undefined,
      scaledLowerPrice: Number(scaledLowerInput) || undefined,
      scaledUpperPrice: Number(scaledUpperInput) || undefined,
      scaledOrderCount: scaledCount,
      scaledDistribution: scaledDist,
      reduceOnly: isSpot ? false : reduceOnly,
      timeInForce,
      stopLoss: isSpotSellSide ? undefined : Number(stopLossInput) || undefined,
      tp1: isSpotSellSide ? undefined : Number(tp1Input) || undefined,
      tp2: isSpotSellSide ? undefined : Number(tp2Input) || undefined,
      tp3: isSpotSellSide ? undefined : Number(tp3Input) || undefined,
      signalId: seedSignal?.id,
    };
    onSubmitOrder(request);
  };

  const baseAsset = stripUsdt(symbol);
  const activeOrderLabel = visibleOrderTypes.find((o) => o.id === orderType)?.label ?? 'Limit';

  return (
    <form
      onSubmit={handleSubmit}
      data-testid="binance-order-ticket"
      data-market-mode={marketMode}
      className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.07] p-4 sm:p-5 space-y-4"
    >
      {/* Ticket Header: Title + CoinIcon + Symbol Picker + Mode Badges */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 dark:border-white/[0.06] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Zap className="h-4 w-4 text-[#4B7BFF]" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            {isSpot ? 'Binance Spot Paper Order Ticket' : 'Binance USD-M Futures Order Ticket'}
          </h3>
          <span
            data-testid="ticket-market-badge"
            className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
              isSpot
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-purple-500/40 bg-purple-500/12 text-purple-700 dark:text-[#E0A3FF]'
            }`}
          >
            {isSpot ? 'SPOT · 1x · NO SHORTING' : 'USD-M FUTURES PERP'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <CoinIcon symbol={symbol} size={22} />
          <select
            aria-label="Order ticket trading pair"
            value={symbol}
            onChange={(e) => {
              setSymbol(e.target.value);
              onSelectSymbol(e.target.value);
              onClearSeedSignal();
            }}
            className="h-8 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#14161E] px-2.5 font-mono text-xs font-bold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
          >
            {quickPairOptions.map((sym) => (
              <option key={sym} value={sym}>
                {stripUsdt(sym)}/USDT
              </option>
            ))}
          </select>

          <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
            ${livePrice > 0 ? formatPrice(livePrice) : '--'}
          </span>
        </div>
      </div>

      {/* Spot Wallet Balance & Asset Holdings Bar */}
      {isSpot && (
        <div
          data-testid="spot-ticket-balance-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2 text-xs font-mono tabular-nums"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-[#C8CDDC]">
              <Coins className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="font-sans text-[11px] text-slate-500 dark:text-[#8B90A2]">
                Spot Cash:
              </span>
              <strong className="text-slate-900 dark:text-white">
                ${availableBalanceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
            </span>
            <span className="text-slate-700 dark:text-[#C8CDDC]">
              <span className="font-sans text-[11px] text-slate-500 dark:text-[#8B90A2]">
                Held {baseAsset}:{' '}
              </span>
              <strong
                className={
                  heldSpotQty > 0
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-slate-500 dark:text-[#8B90A2]'
                }
              >
                {heldSpotQty > 0
                  ? `${heldSpotQty.toFixed(heldSpotQty >= 1 ? 4 : 6)} ${baseAsset} ($${heldSpotValueUsd.toFixed(2)})`
                  : `0 ${baseAsset}`}
              </strong>
            </span>
          </div>
          {heldSpotQty > 0 && (
            <button
              type="button"
              onClick={() => {
                setDirection('SHORT');
                setMarginInput(heldSpotValueUsd.toFixed(2));
              }}
              className="rounded-lg border border-rose-500/35 bg-rose-500/12 px-2 py-0.5 font-sans text-[11px] font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/25 transition-colors"
            >
              Sell 100% Held {baseAsset}
            </button>
          )}
        </div>
      )}

      {/* Seed Signal Banner */}
      {seedSignal && !seedSignal.isBearishWarning && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/35 bg-blue-500/10 dark:bg-[#4B7BFF]/12 px-3 py-2 text-xs">
          <div className="flex items-center gap-2 text-blue-800 dark:text-[#C4D6FF]">
            <Sparkles className="h-3.5 w-3.5 text-[#4B7BFF] shrink-0" />
            <span>
              Pre-filled from{' '}
              <strong className="text-slate-900 dark:text-white">
                {seedSignal.baseAsset} {isSpot ? 'BUY (LONG)' : seedSignal.direction} ({seedSignal.style})
              </strong>{' '}
              ·{' '}
              {isSpot
                ? `SPOT 1x · ${seedSignal.suggestedOrderLabel}`
                : `${seedSignal.recommendedLeverage}x ${seedSignal.recommendedMarginMode} · ${seedSignal.suggestedOrderLabel}`}
            </span>
          </div>
          <button
            type="button"
            onClick={onClearSeedSignal}
            className="text-[11px] font-semibold text-blue-700 dark:text-[#9EB8FF] hover:underline"
          >
            Clear
          </button>
        </div>
      )}

      {/* Row 1: Direction (+ Futures-only Margin Mode & Position Mode) */}
      {isSpot ? (
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#12141C] p-1">
          <button
            type="button"
            onClick={() => setDirection('LONG')}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition-colors ${
              direction === 'LONG'
                ? 'bg-emerald-500 text-white shadow-sm'
                : 'text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
            <span>Buy {baseAsset} (Spot)</span>
          </button>
          <button
            type="button"
            onClick={() => setDirection('SHORT')}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition-colors ${
              direction === 'SHORT'
                ? 'bg-rose-500 text-white shadow-sm'
                : 'text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ArrowDownRight className="h-3.5 w-3.5" />
            <span>Sell {baseAsset} (Holdings)</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#12141C] p-1">
            <button
              type="button"
              onClick={() => setDirection('LONG')}
              className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg text-xs font-bold transition-colors ${
                direction === 'LONG'
                  ? 'bg-emerald-500 text-white shadow-sm'
                  : 'text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
              <span>Buy / Long</span>
            </button>
            <button
              type="button"
              onClick={() => setDirection('SHORT')}
              className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg text-xs font-bold transition-colors ${
                direction === 'SHORT'
                  ? 'bg-rose-500 text-white shadow-sm'
                  : 'text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ArrowDownRight className="h-3.5 w-3.5" />
              <span>Sell / Short</span>
            </button>
          </div>

          <div
            data-testid="futures-margin-mode-selector"
            className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#12141C] p-1"
          >
            {(['ISOLATED', 'CROSS'] as MarginMode[]).map((mode) => {
              const active = marginMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setMarginMode(mode);
                    onUpdateSettings({ marginMode: mode });
                  }}
                  className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#4B7BFF] text-white'
                      : 'text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {mode === 'ISOLATED' ? 'Isolated' : 'Cross'}
                </button>
              );
            })}
          </div>

          <div
            data-testid="futures-position-mode-selector"
            className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#12141C] p-1"
          >
            {(['ONE_WAY', 'HEDGE'] as const).map((pm) => {
              const active = settings.positionMode === pm;
              return (
                <button
                  key={pm}
                  type="button"
                  onClick={() => onUpdateSettings({ positionMode: pm })}
                  className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-white border border-slate-200 dark:border-white/[0.14] shadow-xs'
                      : 'text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {pm === 'ONE_WAY' ? 'One-Way Mode' : 'Hedge Mode'}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {isSpotSellBlocked && (
        <div
          data-testid="spot-short-disabled-banner"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-100"
        >
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold text-amber-900 dark:text-amber-200">
              Spot Short Selling Disabled
            </div>
            <p className="text-[11.5px] leading-snug">
              You hold <strong>0 {baseAsset}</strong> in your Spot Paper Wallet. On Binance Spot you can only sell coins you already own — Buy {baseAsset} first or switch to <strong>USD-M Futures</strong> to open leveraged Short positions.
            </p>
          </div>
        </div>
      )}

      {/* Leverage Slider & Presets (FUTURES ONLY) */}
      {!isSpot && (
        <div
          data-testid="futures-leverage-controls"
          className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#12141B] p-3 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-[#9CA2B4]">
                Leverage
              </span>
              <span className="font-mono text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
                {effectiveLeverage}x
              </span>
              {effectiveLeverage > 20 && (
                <span
                  data-testid="high-leverage-warning"
                  className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-700 dark:text-rose-300"
                >
                  <AlertTriangle className="h-3 w-3" />
                  HIGH RISK (&gt;20x)
                </span>
              )}
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#8B90A2] tabular-nums">
              {activePlan.code} Cap: {activePlan.maxLeverageCap}x
              {slDistPct > 0 ? ` · Max Safe: ${maxSafeLev}x` : ''}
            </span>
          </div>

          <input
            type="range"
            aria-label="Futures leverage slider"
            min={1}
            max={125}
            step={1}
            value={effectiveLeverage}
            onChange={(e) => setLeverage(Number(e.target.value))}
            className="w-full accent-[#4B7BFF] cursor-pointer"
          />

          <div className="grid grid-cols-4 sm:grid-cols-8 gap-1">
            {LEVERAGE_PRESETS.map((lev) => (
              <button
                key={lev}
                type="button"
                onClick={() => setLeverage(lev)}
                className={`min-h-[30px] rounded-lg border font-mono text-[11px] font-bold transition-colors ${
                  effectiveLeverage === lev
                    ? lev > 20
                      ? 'border-rose-500 bg-rose-500 text-white'
                      : 'border-[#4B7BFF] bg-[#4B7BFF] text-white'
                    : 'border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#161924] text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {lev}x
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Order Type Selector */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-[#8B90A2]">
            Order Type
          </span>
          {isSpot && (
            <span className="font-mono text-[10px] text-slate-500 dark:text-[#7D8294]">
              Real Binance Spot Order Types (No Stop-Market / Borrow)
            </span>
          )}
        </div>
        <div
          role="tablist"
          aria-label="Binance Order Type"
          className="flex flex-wrap gap-1.5"
        >
          {visibleOrderTypes.map((ot) => {
            const active = orderType === ot.id;
            return (
              <button
                key={ot.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setOrderType(ot.id)}
                className={`min-h-[34px] rounded-xl border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'border-[#4B7BFF] bg-blue-500/15 dark:bg-[#4B7BFF]/22 text-blue-800 dark:text-white'
                    : 'border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#14161E] text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {ot.short}
              </button>
            );
          })}
        </div>
      </div>

      {/* Contextual Price / Order Inputs Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {(orderType === 'CONDITIONAL_LIMIT' || orderType === 'CONDITIONAL_MARKET') && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-[#A6ACBE]">
                {isSpot ? 'Stop Trigger Price (USDT)' : 'Trigger Price (USDT)'}
              </span>
              {!isSpot && (
                <div className="inline-flex rounded-md border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-[#12141C] p-0.5 text-[10px]">
                  {(['MARK', 'LAST'] as TriggerPriceSource[]).map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setTriggerSource(src)}
                      className={`rounded px-1.5 py-0.5 font-mono font-bold ${
                        triggerSource === src
                          ? 'bg-[#4B7BFF] text-white'
                          : 'text-slate-600 dark:text-[#8B90A2]'
                      }`}
                    >
                      {src}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <input
              type="number"
              step="any"
              aria-label="Trigger Price USDT"
              value={triggerPriceInput}
              onChange={(e) => setTriggerPriceInput(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
            />
          </div>
        )}

        {(orderType === 'LIMIT' ||
          orderType === 'POST_ONLY' ||
          orderType === 'CONDITIONAL_LIMIT') && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-[#A6ACBE]">
                {orderType === 'POST_ONLY' ? 'Post-Only Limit Price' : 'Limit Price (USDT)'}
              </span>
              <div className="inline-flex items-center gap-1 font-mono text-[10px]">
                <button
                  type="button"
                  onClick={() => setLimitPriceInput(formatNumInput(bestBid))}
                  className="text-emerald-600 dark:text-emerald-400 hover:underline font-semibold"
                >
                  Bid
                </button>
                <span className="text-slate-400 dark:text-[#5E6375]">/</span>
                <button
                  type="button"
                  onClick={() => setLimitPriceInput(formatNumInput(bestAsk))}
                  className="text-rose-600 dark:text-rose-400 hover:underline font-semibold"
                >
                  Ask
                </button>
              </div>
            </div>
            <input
              type="number"
              step="any"
              aria-label="Limit Price USDT"
              value={limitPriceInput}
              onChange={(e) => setLimitPriceInput(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
            />
          </div>
        )}

        {orderType === 'TRAILING_STOP' && (
          <>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-700 dark:text-[#A6ACBE]">
                  Callback Rate (%)
                </span>
                <div className="inline-flex gap-1 font-mono text-[10px]">
                  {[0.5, 1, 2, 5].map((cb) => (
                    <button
                      key={cb}
                      type="button"
                      onClick={() => setCallbackRateInput(String(cb))}
                      className="text-blue-600 dark:text-[#9EB8FF] hover:underline font-semibold"
                    >
                      {cb}%
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.1}
                aria-label="Trailing Callback Rate Percent"
                value={callbackRateInput}
                onChange={(e) => setCallbackRateInput(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Activation Price (Optional)
              </span>
              <input
                type="number"
                step="any"
                placeholder="Immediate if empty"
                aria-label="Trailing Activation Price"
                value={activationPriceInput}
                onChange={(e) => setActivationPriceInput(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5E6375] focus:border-[#4B7BFF] focus:outline-none"
              />
            </div>
          </>
        )}

        {orderType === 'SCALED' && (
          <>
            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Lower Price (USDT)
              </span>
              <input
                type="number"
                step="any"
                value={scaledLowerInput}
                onChange={(e) => setScaledLowerInput(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Upper Price (USDT)
              </span>
              <input
                type="number"
                step="any"
                value={scaledUpperInput}
                onChange={(e) => setScaledUpperInput(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
              />
            </label>
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Rungs ({scaledCount}) &amp; Weighting
              </span>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Scaled rung count"
                  value={scaledCount}
                  onChange={(e) => setScaledCount(Number(e.target.value))}
                  className="h-10 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-2 font-mono text-xs font-bold text-slate-900 dark:text-white"
                >
                  {[2, 3, 4, 5, 6, 8, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}x
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Scaled size distribution"
                  value={scaledDist}
                  onChange={(e) => setScaledDist(e.target.value as ScaledDistribution)}
                  className="h-10 flex-1 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-2 text-xs font-semibold text-slate-900 dark:text-white"
                >
                  <option value="FLAT">Flat Equal</option>
                  <option value="ASCENDING">Ascending</option>
                  <option value="DESCENDING">Descending</option>
                </select>
              </div>
            </div>
          </>
        )}

        {/* Order Value (Spot) or Margin Cost (Futures) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-700 dark:text-[#A6ACBE]">
              {isSpot
                ? isSpotSellSide
                  ? `Sell Value (USDT)`
                  : 'Spot Order Total (USDT)'
                : 'Margin Cost (USDT)'}
            </span>
            <span className="font-mono text-[10.5px] text-slate-500 dark:text-[#7D8294] tabular-nums">
              {isSpotSellSide
                ? `Held $${heldSpotValueUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
                : `Avail $${availableBalanceUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`}
            </span>
          </div>
          <input
            type="number"
            min={10}
            step={10}
            aria-label={isSpot ? 'Spot Order Total USDT' : 'Order Margin Cost USDT'}
            value={marginInput}
            onChange={(e) => setMarginInput(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
          />
          <div className="grid grid-cols-4 gap-1">
            {(isSpotSellSide ? [0.25, 0.5, 0.75, 1] : [0.1, 0.25, 0.5, 0.75]).map((pct) => {
              const basePool = isSpotSellSide ? heldSpotValueUsd : availableBalanceUsd;
              return (
                <button
                  key={pct}
                  type="button"
                  disabled={basePool <= 0}
                  onClick={() =>
                    setMarginInput(
                      isSpotSellSide
                        ? (basePool * pct).toFixed(2)
                        : Math.max(25, Math.floor(basePool * pct)).toString()
                    )
                  }
                  className="rounded-md border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-white/[0.03] py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:text-[#9CA2B4] hover:bg-slate-200/70 dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white disabled:opacity-35"
                >
                  {Math.round(pct * 100)}%
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Scaled Ladder Mini Preview */}
      {orderType === 'SCALED' && scaledPreviewRungs.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#101219] p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-[#8B90A2]">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-[#C8CDDC]">
              <Layers className="h-3.5 w-3.5 text-[#4B7BFF]" />
              Laddered Limit Preview ({scaledDist})
            </span>
            <span className="font-mono tabular-nums">{scaledPreviewRungs.length} orders</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-[10.5px] tabular-nums">
            {scaledPreviewRungs.slice(0, 8).map((r) => (
              <div
                key={r.index}
                className="rounded-lg border border-slate-200 dark:border-white/[0.05] bg-white dark:bg-[#161923] px-2 py-1 flex items-center justify-between"
              >
                <span className="text-blue-700 dark:text-[#9EB8FF]">${formatPrice(r.price)}</span>
                <span className="text-slate-500 dark:text-[#8B90A2]">{r.weightPct.toFixed(0)}%</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Execution Flags */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {!isSpot && (
            <label
              data-testid="futures-reduce-only-toggle"
              className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-700 dark:text-[#C8CDDC]"
            >
              <input
                type="checkbox"
                checked={reduceOnly}
                onChange={(e) => setReduceOnly(e.target.checked)}
                className="h-4 w-4 rounded accent-[#4B7BFF]"
              />
              <span>Reduce-Only</span>
            </label>
          )}

          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#12141C] p-0.5">
            {(['GTC', 'IOC', 'FOK'] as TimeInForce[]).map((tif) => (
              <button
                key={tif}
                type="button"
                onClick={() => setTimeInForce(tif)}
                className={`rounded-md px-2 py-0.5 font-mono text-[10.5px] font-bold transition-colors ${
                  timeInForce === tif
                    ? 'bg-[#4B7BFF] text-white'
                    : 'text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tif}
              </button>
            ))}
          </div>
        </div>

        {!isSpotSellSide && (
          <button
            type="button"
            onClick={() => setTpSlOpen((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-[#9EB8FF] hover:underline"
          >
            <span>TP / SL Targets ({settings.tpTargetsConfig?.length ?? 3} Levels Active)</span>
            {tpSlOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>

      {/* Collapsible TP / SL Inputs */}
      {tpSlOpen && !isSpotSellSide && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#11131B] p-3">
          <label className="block space-y-1">
            <span className="text-[10.5px] font-semibold text-rose-700 dark:text-rose-300">
              Stop Loss
            </span>
            <input
              type="number"
              step="any"
              placeholder="Auto"
              value={stopLossInput}
              onChange={(e) => setStopLossInput(e.target.value)}
              className="h-9 w-full rounded-lg border border-rose-500/30 bg-white dark:bg-[#161923] px-2.5 font-mono text-xs text-slate-900 dark:text-white focus:border-rose-400 focus:outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
              TP1 ({settings.tpSplits[0]}%)
            </span>
            <input
              type="number"
              step="any"
              placeholder="Auto"
              value={tp1Input}
              onChange={(e) => setTp1Input(e.target.value)}
              className="h-9 w-full rounded-lg border border-emerald-500/25 bg-white dark:bg-[#161923] px-2.5 font-mono text-xs text-slate-900 dark:text-white focus:border-emerald-400 focus:outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
              TP2 ({settings.tpSplits[1]}%)
            </span>
            <input
              type="number"
              step="any"
              placeholder="Auto"
              value={tp2Input}
              onChange={(e) => setTp2Input(e.target.value)}
              className="h-9 w-full rounded-lg border border-emerald-500/25 bg-white dark:bg-[#161923] px-2.5 font-mono text-xs text-slate-900 dark:text-white focus:border-emerald-400 focus:outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
              TP3 ({settings.tpSplits[2]}%)
            </span>
            <input
              type="number"
              step="any"
              placeholder="Auto"
              value={tp3Input}
              onChange={(e) => setTp3Input(e.target.value)}
              className="h-9 w-full rounded-lg border border-emerald-500/25 bg-white dark:bg-[#161923] px-2.5 font-mono text-xs text-slate-900 dark:text-white focus:border-emerald-400 focus:outline-none"
            />
          </label>
        </div>
      )}

      {/* Live Preview Strip */}
      {isSpot ? (
        <div
          data-testid="spot-ticket-preview-strip"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#101218] p-3 font-mono text-xs tabular-nums"
        >
          <div>
            <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
              Spot Order Value
            </span>
            <span className="font-bold text-slate-900 dark:text-white">
              ${notionalUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}
            </span>
            <span className="block text-[10px] text-slate-500 dark:text-[#8B90A2]">
              {coinQty.toFixed(coinQty >= 1 ? 4 : 6)} {baseAsset}
            </span>
          </div>

          <div>
            <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
              Settlement
            </span>
            <span className="font-bold text-emerald-700 dark:text-emerald-300">Spot 1x Cash</span>
            <span className="block text-[10px] text-slate-500 dark:text-[#8B90A2]">
              No Borrow · No Margin
            </span>
          </div>

          <div>
            <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
              Est. Spot Fee
            </span>
            <span className="font-bold text-slate-800 dark:text-[#D6DAE6]">
              ${estFeeUsd.toFixed(2)}
            </span>
            <span className="block text-[10px] text-slate-500 dark:text-[#8B90A2]">
              {spotFeePct.toFixed(2)}% Binance Spot
            </span>
          </div>

          <div>
            <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
              Liquidation Risk
            </span>
            <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5" />
              None (1x)
            </span>
            <span className="block text-[10px] text-slate-500 dark:text-[#8B90A2]">
              Asset owned outright
            </span>
          </div>
        </div>
      ) : (
        <div
          data-testid="futures-ticket-preview-strip"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#101218] p-3 font-mono text-xs tabular-nums"
        >
          <div>
            <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
              Position Size
            </span>
            <span className="font-bold text-slate-900 dark:text-white">
              ${notionalUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
            </span>
            <span className="block text-[10px] text-slate-500 dark:text-[#8B90A2]">
              {coinQty.toFixed(coinQty >= 1 ? 3 : 5)} {baseAsset}
            </span>
          </div>

          <div>
            <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
              Margin / MMR
            </span>
            <span className="font-bold text-blue-700 dark:text-[#9EB8FF]">
              ${marginUsd.toFixed(0)}
            </span>
            <span className="block text-[10px] text-slate-500 dark:text-[#8B90A2]">
              {(mmr * 100).toFixed(2)}% MMR · {marginMode}
            </span>
          </div>

          <div>
            <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
              Est. Fee
            </span>
            <span className="font-bold text-slate-800 dark:text-[#D6DAE6]">
              ${estFeeUsd.toFixed(2)}
            </span>
            <span className="block text-[10px] text-slate-500 dark:text-[#8B90A2]">
              {isMakerOrder
                ? `${settings.makerFeeRatePct}% Maker`
                : `${settings.takerFeeRatePct}% Taker`}
            </span>
          </div>

          <div>
            <span className="block font-sans text-[10px] text-slate-500 dark:text-[#7D8294]">
              Est. Liq. Price
            </span>
            <span
              className={`font-bold ${
                isLiqBeforeSl
                  ? 'text-rose-600 dark:text-rose-400'
                  : estLiqPrice > 0
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {estLiqPrice > 0 ? `$${formatPrice(estLiqPrice)}` : 'None (1x)'}
            </span>
            {isLiqBeforeSl && (
              <span className="inline-flex items-center gap-0.5 text-[10px] text-rose-600 dark:text-rose-400 font-sans font-semibold">
                <ShieldAlert className="h-3 w-3" /> Liq before SL!
              </span>
            )}
          </div>
        </div>
      )}

      {/* Submit Order CTA */}
      <button
        type="submit"
        disabled={isSpotSellBlocked}
        data-testid="submit-manual-paper-order"
        className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold text-white transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
          isSpotSellBlocked
            ? 'bg-slate-400 dark:bg-[#262936] text-white'
            : direction === 'LONG'
              ? 'bg-emerald-500 hover:bg-emerald-600 shadow-sm'
              : 'bg-rose-500 hover:bg-rose-600 shadow-sm'
        }`}
      >
        {direction === 'LONG' ? (
          <ArrowUpRight className="h-4 w-4" />
        ) : (
          <ArrowDownRight className="h-4 w-4" />
        )}
        <span>
          {isSpot
            ? isSpotSellBlocked
              ? `No ${baseAsset} Held in Spot Wallet — Buy First`
              : isSpotSellSide
                ? orderType === 'TRAILING_STOP'
                  ? `Attach Spot Trailing Stop (${callbackRateInput}%) · Held ${baseAsset}`
                  : `Place Spot Sell ${activeOrderLabel} · ${baseAsset}/USDT (Holdings)`
                : `Place Spot Buy ${activeOrderLabel} · ${baseAsset}/USDT (1x)`
            : `Place ${direction === 'LONG' ? 'Buy / Long' : 'Sell / Short'} ${activeOrderLabel} · ${baseAsset}/USDT (${effectiveLeverage}x)`}
        </span>
      </button>

      {onExecuteLiveOrder && !(isSpot && direction === 'SHORT') && (
        <div className="pt-2 border-t border-slate-200 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-600 dark:text-[#848899]">
            Ready for manual exchange execution via encrypted Binance API?
          </span>
          <button
            type="button"
            data-testid="ticket-execute-on-binance"
            onClick={() =>
              onExecuteLiveOrder({
                symbol,
                marketMode,
                direction: isSpot ? 'LONG' : direction,
                style: seedSignal?.style ?? 'INTRADAY',
                orderType:
                  isSpot && orderType === 'CONDITIONAL_MARKET' ? 'CONDITIONAL_LIMIT' : orderType,
                marginMode: isSpot ? 'ISOLATED' : marginMode,
                leverage: effectiveLeverage,
                marginUsd,
                limitPrice: Number(limitPriceInput) || estEntryPrice,
                triggerPrice: Number(triggerPriceInput) || undefined,
                triggerSource: isSpot ? 'LAST' : triggerSource,
                reduceOnly: isSpot ? false : reduceOnly,
                timeInForce,
                stopLoss: Number(stopLossInput) || undefined,
                tp1: Number(tp1Input) || undefined,
              })
            }
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-amber-500/45 bg-amber-500/15 px-4 py-2 text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-500/25 transition-colors"
          >
            <Send className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            <span>Execute on Binance</span>
          </button>
        </div>
      )}
    </form>
  );
}
