import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  KeyRound,
  Send,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  LiveBinanceOrderType,
  LiveExecutionLogEntry,
  MarginMode,
  MarketMode,
  TradeDirection,
} from '../types/market';
import { apiExecuteBinanceOrder, type BinanceKeyStatus } from '../services/apiClient';
import { formatPrice, formatTimeClock, stripUsdt } from '../utils/format';
import { validateBinanceMinNotional } from '../utils/moneyManagement';
import { CoinIcon } from './CoinIcon';

export interface PreTradeSeed {
  marketMode: MarketMode;
  symbol: string;
  direction: TradeDirection;
  orderType: LiveBinanceOrderType;
  usdtSize: number;
  entryPrice: number;
  stopPrice?: number;
  leverage: number;
  marginMode: MarginMode;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  tpSplits?: number[];
}

interface LiveBinanceExecutionModalProps {
  isOpen: boolean;
  seed: PreTradeSeed | null;
  isAuthenticated: boolean;
  binanceKey: BinanceKeyStatus;
  executionLogs: LiveExecutionLogEntry[];
  onRecordExecution: (entry: LiveExecutionLogEntry) => void;
  onOpenConnectApiSettings: () => void;
  onOpenAuth: () => void;
  onClose: () => void;
}

export function LiveBinanceExecutionModal({
  isOpen,
  seed,
  isAuthenticated,
  binanceKey,
  executionLogs,
  onRecordExecution,
  onOpenConnectApiSettings,
  onOpenAuth,
  onClose,
}: LiveBinanceExecutionModalProps) {
  const [orderType, setOrderType] = useState<LiveBinanceOrderType>('LIMIT');
  const [usdtSizeInput, setUsdtSizeInput] = useState<string>('100');
  const [priceInput, setPriceInput] = useState<string>('');
  const [stopPriceInput, setStopPriceInput] = useState<string>('');
  const [leverage, setLeverage] = useState<number>(5);
  const [marginMode, setMarginMode] = useState<MarginMode>('ISOLATED');
  const [attachTpSl, setAttachTpSl] = useState<boolean>(true);
  const [slInput, setSlInput] = useState<string>('');
  const [tpInput, setTpInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen || !seed) return;
    setOrderType(seed.orderType);
    setUsdtSizeInput(Math.max(5, Math.round(seed.usdtSize)).toString());
    setPriceInput(seed.entryPrice > 0 ? String(seed.entryPrice) : '');
    setStopPriceInput(seed.stopPrice ? String(seed.stopPrice) : String(seed.entryPrice));
    setLeverage(seed.marketMode === 'spot' ? 1 : Math.max(1, Math.min(125, seed.leverage)));
    setMarginMode(seed.marketMode === 'spot' ? 'ISOLATED' : seed.marginMode);
    setSlInput(seed.stopLossPrice ? String(seed.stopLossPrice) : '');
    setTpInput(seed.takeProfitPrice ? String(seed.takeProfitPrice) : '');
    setAttachTpSl(Boolean(seed.stopLossPrice || seed.takeProfitPrice));
    setSubmitting(false);
    setFeedback(null);
  }, [isOpen, seed]);

  if (!isOpen || !seed) return null;

  const isSpot = seed.marketMode === 'spot';
  const direction: TradeDirection = isSpot ? 'LONG' : seed.direction;
  const baseAsset = stripUsdt(seed.symbol);
  const entryPx = Number(priceInput) || seed.entryPrice || 1;
  const rawUsdtSize = Math.max(0, Number(usdtSizeInput) || 0);
  const usdtNotional = rawUsdtSize;
  const computedQty = entryPx > 0 ? usdtNotional / entryPx : 0;
  const notionalGuard = validateBinanceMinNotional({
    marketMode: seed.marketMode,
    totalNotionalUsd: usdtNotional,
    tpSplits: seed.tpSplits ?? [40, 35, 25],
  });

  const handleConfirmExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!notionalGuard.primaryOrderValid) {
      setFeedback({
        ok: false,
        text: notionalGuard.blockingError || 'Order notional is below Binance MIN_NOTIONAL.',
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiExecuteBinanceOrder({
        marketMode: seed.marketMode,
        symbol: seed.symbol,
        direction,
        orderType,
        quantity: computedQty,
        quoteOrderUsd: usdtNotional,
        price: Number(priceInput) || seed.entryPrice,
        stopPrice: Number(stopPriceInput) || undefined,
        leverage: isSpot ? 1 : leverage,
        marginMode: isSpot ? 'ISOLATED' : marginMode,
        attachTpSl: !isSpot && attachTpSl,
        stopLossPrice: Number(slInput) || undefined,
        takeProfitPrice: Number(tpInput) || undefined,
      });

      if (!res.ok) {
        setFeedback({
          ok: false,
          text: res.error || 'Binance rejected the manual order request.',
        });
        return;
      }

      const logItem: LiveExecutionLogEntry = {
        id: `exec-${Date.now()}`,
        orderId: res.orderId || `ORD-${Date.now()}`,
        symbol: seed.symbol,
        marketMode: seed.marketMode,
        isTestnet: Boolean(res.isTestnet),
        direction,
        orderType,
        status: res.status || 'NEW',
        executedQty: res.executedQty ?? computedQty,
        price: res.price || entryPx,
        notionalUsd: usdtNotional,
        slOrderId: res.slOrderId ?? null,
        tpOrderId: res.tpOrderId ?? null,
        timestamp: Date.now(),
        message: `${res.isTestnet ? 'TESTNET' : 'MAINNET'} ${seed.marketMode.toUpperCase()} ${direction} Order #${res.orderId} (${res.status})`,
      };

      onRecordExecution(logItem);
      setFeedback({
        ok: true,
        text: `Order Confirmed! Binance Order ID #${logItem.orderId} — Status: ${logItem.status}`,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pre-Trade Binance Execution Confirmation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-black/80 p-3 sm:p-6 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="glass-surface flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#12141C]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/[0.07] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Send className="h-4 w-4 text-amber-500" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Manual Binance Order Confirmation
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close execution modal"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Small-Capital MIN_NOTIONAL & Partial TP Pre-Check Banner (always visible) */}
          {(notionalGuard.blockingError || notionalGuard.warningMessage) && (
            <div
              data-testid="min-notional-guard-banner"
              className={`rounded-xl border p-3.5 text-xs space-y-2 ${
                notionalGuard.blockingError
                  ? 'border-rose-500/45 bg-rose-500/12 text-rose-900 dark:text-rose-100'
                  : 'border-amber-500/45 bg-amber-500/12 text-amber-900 dark:text-amber-100'
              }`}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                <div className="space-y-1">
                  <div className="font-bold">
                    {notionalGuard.blockingError
                      ? `Binance MIN_NOTIONAL Guard ($${notionalGuard.minNotionalUsd} Min)`
                      : 'Small-Account Partial TP Protection ($100 Account Guard)'}
                  </div>
                  <p className="leading-relaxed">
                    {notionalGuard.blockingError ?? notionalGuard.warningMessage}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={() =>
                    setUsdtSizeInput(String(notionalGuard.recommendedSafeTotalUsd))
                  }
                  className="rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 font-mono text-[11px] font-bold text-blue-800 dark:text-[#B4CAFF] hover:bg-blue-500/25"
                >
                  Auto-Size to ${notionalGuard.recommendedSafeTotalUsd} USDT (Safe 3-TP Minimum)
                </button>
                {!notionalGuard.primaryOrderValid && (
                  <button
                    type="button"
                    onClick={() => setUsdtSizeInput(String(notionalGuard.minNotionalUsd))}
                    className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/25"
                  >
                    Set Minimum ${notionalGuard.minNotionalUsd} USDT (Single TP)
                  </button>
                )}
              </div>
            </div>
          )}

          {!isAuthenticated ? (
            <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] p-6 text-center space-y-3">
              <KeyRound className="mx-auto h-8 w-8 text-[#4B7BFF]" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Sign In Required for Live Execution
              </h3>
              <p className="text-xs text-slate-600 dark:text-[#9CA2B4]">
                Create a free account or sign in to connect your encrypted Binance Testnet or Mainnet API key.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuth();
                }}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#4B7BFF] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#3B6BEF]"
              >
                Sign In / Create Account
              </button>
            </div>
          ) : !binanceKey.connected ? (
            <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-6 text-center space-y-3">
              <KeyRound className="mx-auto h-8 w-8 text-amber-600 dark:text-amber-400" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Connect Your Binance API Key First
              </h3>
              <p className="text-xs text-amber-900 dark:text-amber-100/85 leading-relaxed">
                No Binance API key is connected to your vault yet. Connect a <strong>Binance Testnet</strong> (recommended) or Mainnet key in Settings to enable manual server-signed orders.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenConnectApiSettings();
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#4B7BFF] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#3B6BEF]"
              >
                <KeyRound className="h-4 w-4" />
                <span>Open Settings → Binance API</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleConfirmExecute} className="space-y-4">
              {binanceKey.isTestnet ? (
                <div
                  data-testid="exec-env-banner"
                  className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/45 bg-amber-500/15 px-4 py-3 text-xs text-amber-900 dark:text-amber-100"
                >
                  <span className="flex items-center gap-2 font-bold">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                    <span>BINANCE TESTNET (SAFE SANDBOX FUNDS)</span>
                  </span>
                  <span className="font-mono text-[11px] opacity-85">{binanceKey.maskedApiKey}</span>
                </div>
              ) : (
                <div
                  data-testid="exec-env-banner"
                  className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/60 bg-rose-500/15 px-4 py-3 text-xs text-rose-900 dark:text-rose-100"
                >
                  <span className="flex items-center gap-2 font-bold">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />
                    <span>LIVE BINANCE MAINNET (REAL FUNDS)</span>
                  </span>
                  <span className="font-mono text-[11px] opacity-90">{binanceKey.maskedApiKey}</span>
                </div>
              )}

              {/* Exact Market, Symbol & Side Summary */}
              <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#101219] p-3.5 font-mono text-xs tabular-nums">
                <div>
                  <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                    Market
                  </div>
                  <div className="mt-1 font-bold text-slate-900 dark:text-white">
                    {isSpot ? 'SPOT (1x)' : 'USD-M FUTURES'}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                    Pair
                  </div>
                  <div className="mt-1 inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                    <CoinIcon symbol={seed.symbol} size={18} />
                    <span>{baseAsset}/USDT</span>
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10.5px] text-slate-500 dark:text-[#848899]">
                    Side
                  </div>
                  <div
                    className={`mt-1 font-bold ${
                      direction === 'LONG'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {isSpot ? 'BUY (SPOT)' : direction === 'LONG' ? 'BUY / LONG' : 'SELL / SHORT'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1">
                    Order Type
                  </label>
                  <select
                    value={orderType}
                    onChange={(e) => setOrderType(e.target.value as LiveBinanceOrderType)}
                    className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3 text-xs font-bold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
                  >
                    <option value="LIMIT">LIMIT (GTC)</option>
                    <option value="MARKET">MARKET</option>
                    <option value="POST_ONLY">POST-ONLY (Maker Only)</option>
                    <option value="STOP_LIMIT">STOP-LIMIT</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1">
                    Notional Order Size (USDT)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="any"
                    required
                    value={usdtSizeInput}
                    onChange={(e) => setUsdtSizeInput(e.target.value)}
                    className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3 font-mono text-xs text-slate-900 dark:text-white tabular-nums focus:border-[#4B7BFF] focus:outline-none"
                  />
                  <div className="mt-1 font-mono text-[10.5px] text-slate-500 dark:text-[#848899] tabular-nums">
                    ≈ {computedQty.toFixed(computedQty >= 1 ? 3 : 5)} {baseAsset}
                  </div>
                </div>
              </div>

              {orderType !== 'MARKET' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1">
                      Limit Entry Price (USDT)
                    </label>
                    <input
                      type="number"
                      step="any"
                      required
                      value={priceInput}
                      onChange={(e) => setPriceInput(e.target.value)}
                      className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                    />
                  </div>
                  {orderType === 'STOP_LIMIT' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1">
                        Stop Trigger Price (USDT)
                      </label>
                      <input
                        type="number"
                        step="any"
                        required
                        value={stopPriceInput}
                        onChange={(e) => setStopPriceInput(e.target.value)}
                        className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                      />
                    </div>
                  )}
                </div>
              )}

              {!isSpot && (
                <div className="space-y-3 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#11131B] p-3.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4] mb-1">
                        Futures Leverage (1x–125x)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={125}
                        value={leverage}
                        onChange={(e) =>
                          setLeverage(Math.max(1, Math.min(125, Number(e.target.value) || 1)))
                        }
                        className="h-10 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161923] px-3 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4] mb-1">
                        Margin Mode
                      </label>
                      <select
                        value={marginMode}
                        onChange={(e) =>
                          setMarginMode(e.target.value === 'CROSS' ? 'CROSS' : 'ISOLATED')
                        }
                        className="h-10 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161923] px-3 text-xs font-bold text-slate-900 dark:text-white"
                      >
                        <option value="ISOLATED">ISOLATED</option>
                        <option value="CROSS">CROSS</option>
                      </select>
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={attachTpSl}
                      onChange={(e) => setAttachTpSl(e.target.checked)}
                      className="h-4 w-4 rounded accent-[#4B7BFF]"
                    />
                    <span>Attach Close-Position Stop Loss &amp; Take Profit</span>
                  </label>

                  {attachTpSl && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-rose-700 dark:text-rose-300 mb-1">
                          Stop Loss Price
                        </label>
                        <input
                          type="number"
                          step="any"
                          value={slInput}
                          onChange={(e) => setSlInput(e.target.value)}
                          className="h-10 w-full rounded-lg border border-rose-500/30 bg-white dark:bg-[#161923] px-3 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-emerald-700 dark:text-emerald-300 mb-1">
                          Take Profit Price
                        </label>
                        <input
                          type="number"
                          step="any"
                          value={tpInput}
                          onChange={(e) => setTpInput(e.target.value)}
                          className="h-10 w-full rounded-lg border border-emerald-500/30 bg-white dark:bg-[#161923] px-3 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {feedback && (
                <div
                  role="alert"
                  className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-xs ${
                    feedback.ok
                      ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-900 dark:text-emerald-100'
                      : 'border-rose-500/45 bg-rose-500/12 text-rose-900 dark:text-rose-100'
                  }`}
                >
                  {feedback.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !notionalGuard.primaryOrderValid}
                data-testid="confirm-send-binance-btn"
                className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold text-white transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                  binanceKey.isTestnet
                    ? 'bg-[#4B7BFF] hover:bg-[#3B6BEF] shadow-sm'
                    : 'bg-rose-600 hover:bg-rose-500 shadow-sm'
                }`}
              >
                <Send className="h-4 w-4" />
                <span>
                  {submitting
                    ? 'Signing & Sending to Binance...'
                    : 'Confirm & Send to Binance'}
                </span>
              </button>
            </form>
          )}

          {executionLogs.length > 0 && (
            <div className="border-t border-slate-200 dark:border-white/[0.07] pt-4 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-[#C8CDDC]">
                <History className="h-3.5 w-3.5 text-[#4B7BFF]" />
                <span>Live Execution Log ({executionLogs.length})</span>
              </div>
              <div className="max-h-[150px] overflow-y-auto space-y-1.5 font-mono text-[11px] tabular-nums">
                {executionLogs.slice(0, 10).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#101218] px-3 py-2"
                  >
                    <div className="inline-flex items-center gap-2 min-w-0">
                      <CoinIcon symbol={log.symbol} size={18} />
                      <span
                        className={`font-bold ${
                          log.isTestnet
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        [{log.isTestnet ? 'TESTNET' : 'MAINNET'}]
                      </span>{' '}
                      <span className="text-slate-900 dark:text-white font-bold">{log.symbol}</span>{' '}
                      <span className="text-slate-600 dark:text-[#9CA2B4] truncate">
                        {log.direction} {log.orderType} #{log.orderId}
                      </span>
                    </div>
                    <span className="text-emerald-600 dark:text-emerald-400 shrink-0">
                      {log.status} · ${formatPrice(log.price)} · {formatTimeClock(log.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
