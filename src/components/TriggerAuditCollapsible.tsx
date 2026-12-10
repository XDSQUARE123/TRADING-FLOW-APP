import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, ShieldCheck, XCircle } from 'lucide-react';
import type { TradeTriggerSnapshot } from '../types/market';
import { formatPrice, formatTimeClock } from '../utils/format';

interface TriggerAuditCollapsibleProps {
  snapshot?: TradeTriggerSnapshot | null;
  compact?: boolean;
  darkConsole?: boolean;
}

export function TriggerAuditCollapsible({
  snapshot,
  compact = false,
  darkConsole = false,
}: TriggerAuditCollapsibleProps) {
  const [open, setOpen] = useState(false);

  if (!snapshot) return null;

  const ind = snapshot.indicators;
  const indicatorBadges: Array<{ label: string; value: string }> = [];

  if (ind.rsi14 !== null && ind.rsi14 !== undefined) {
    indicatorBadges.push({ label: 'RSI(14)', value: ind.rsi14.toFixed(2) });
  }
  if (ind.atr14 !== null && ind.atr14 !== undefined) {
    indicatorBadges.push({ label: 'ATR(14)', value: `$${formatPrice(ind.atr14)}` });
  }
  if (ind.ema9 !== null && ind.ema9 !== undefined) {
    indicatorBadges.push({ label: 'EMA 9', value: `$${formatPrice(ind.ema9)}` });
  }
  if (ind.ema21 !== null && ind.ema21 !== undefined) {
    indicatorBadges.push({ label: 'EMA 21', value: `$${formatPrice(ind.ema21)}` });
  }
  if (ind.ema50 !== null && ind.ema50 !== undefined) {
    indicatorBadges.push({ label: 'EMA 50', value: `$${formatPrice(ind.ema50)}` });
  }
  if (ind.ema200 !== null && ind.ema200 !== undefined) {
    indicatorBadges.push({ label: 'EMA 200', value: `$${formatPrice(ind.ema200)}` });
  }
  if (ind.bbLower !== null && ind.bbLower !== undefined && ind.bbUpper !== null && ind.bbUpper !== undefined) {
    indicatorBadges.push({
      label: 'BB(20,2)',
      value: `$${formatPrice(ind.bbLower)} – $${formatPrice(ind.bbUpper)}`,
    });
  }
  if (ind.vwap !== null && ind.vwap !== undefined) {
    indicatorBadges.push({ label: 'VWAP', value: `$${formatPrice(ind.vwap)}` });
  }
  if (ind.bidPressurePct !== null && ind.bidPressurePct !== undefined) {
    indicatorBadges.push({ label: 'OB Bid', value: `${ind.bidPressurePct.toFixed(1)}%` });
  }
  if (ind.cvdBuyRatioPct !== null && ind.cvdBuyRatioPct !== undefined) {
    indicatorBadges.push({ label: 'Taker Buy', value: `${ind.cvdBuyRatioPct.toFixed(1)}%` });
  }

  const closeUtc = new Date(snapshot.candleCloseTime).toISOString().replace('T', ' ').slice(0, 19);

  return (
    <div className={compact ? 'mt-1.5 w-full' : 'mt-2.5 w-full'}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        data-testid="trigger-audit-toggle"
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[10.5px] font-semibold transition-colors ${
          darkConsole
            ? 'border-blue-500/35 bg-blue-500/12 text-blue-300 hover:bg-blue-500/20'
            : 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-[#A5C0FF] hover:bg-blue-500/20'
        }`}
      >
        <ShieldCheck className="h-3 w-3 shrink-0" />
        <span>Why This Trade Triggered ({snapshot.timeframe} close)</span>
        {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          data-testid="trigger-audit-panel"
          className={`mt-2 rounded-xl border p-3 font-mono text-[10.5px] tabular-nums space-y-2 ${
            darkConsole
              ? 'border-white/10 bg-[#0D1018] text-slate-200'
              : 'border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0D1018] text-slate-800 dark:text-[#D6DAE6]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-[#8B90A2]">
            <span>
              Closed Candle ({snapshot.timeframe}): <strong className="text-slate-800 dark:text-white">{closeUtc} UTC</strong> ({formatTimeClock(snapshot.candleCloseTime)})
            </span>
            <span>
              Ref ${formatPrice(snapshot.referencePrice)}
              {snapshot.bestBid && snapshot.bestAsk
                ? ` · Bid $${formatPrice(snapshot.bestBid)} / Ask $${formatPrice(snapshot.bestAsk)}`
                : ''}
            </span>
          </div>

          {snapshot.rules.length > 0 && (
            <div className="space-y-1">
              {snapshot.rules.map((r) => (
                <div
                  key={r.id}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1 ${
                    r.passed
                      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : 'border-rose-500/25 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    {r.passed ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                    ) : (
                      <XCircle className="h-3 w-3 shrink-0 text-rose-500" />
                    )}
                    <span className="truncate">{r.summary}</span>
                  </span>
                </div>
              ))}
            </div>
          )}

          {indicatorBadges.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200/80 dark:border-white/[0.07]">
              {indicatorBadges.map((item) => (
                <span
                  key={item.label}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] ${
                    darkConsole
                      ? 'border-white/10 bg-white/[0.04] text-slate-300'
                      : 'border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#141722] text-slate-700 dark:text-[#C8CDDC]'
                  }`}
                >
                  <span className="text-slate-500 dark:text-[#7D8294]">{item.label}:</span>
                  <span className="font-bold">{item.value}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
