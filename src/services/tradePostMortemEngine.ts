import type {
  FullTradeSignal,
  MarketPair,
  PaperTrade,
} from '../types/market';
import type {
  LossCauseSummaryItem,
  LossCauseTag,
  TradeEntryContext,
  TradePostMortem,
} from '../types/learningLab';

export interface PostCloseCandleBar {
  high: number;
  low: number;
  close: number;
}

export const LOSS_CAUSE_META: Record<
  LossCauseTag,
  { label: string; shortLabel: string; description: string }
> = {
  STOP_HUNT_SL_TOO_TIGHT: {
    label: 'Stop Hunt / SL Too Tight',
    shortLabel: 'Stop Hunt / Tight SL',
    description:
      'Price swept the stop loss then reversed in the intended direction, or initial SL was tighter than 1.2× ATR.',
  },
  PREMATURE_REVERSAL: {
    label: 'Premature Reversal',
    shortLabel: 'Premature Reversal',
    description:
      'Trade moved >= 0.7R in favor toward TP1 before reversing all the way back into a loss.',
  },
  CHOPPY_REGIME_FAKEOUT: {
    label: 'Choppy Regime Fakeout',
    shortLabel: 'Choppy Regime',
    description:
      'Entered inside a low-trend ranging market (ADX < 20 or RANGING_CHOP regime).',
  },
  BTC_HEADWIND: {
    label: 'BTC Macro Headwind',
    shortLabel: 'BTC Headwind',
    description:
      'Altcoin trade opened against live BTC 15m/1h directional bias.',
  },
  CROWDED_FUNDING_FLUSH: {
    label: 'Crowded Funding Flush',
    shortLabel: 'Crowded Funding',
    description:
      'Futures position entered into extreme funding (>= +0.05% for Longs, <= -0.05% for Shorts).',
  },
  LOW_VOLUME_TRAP: {
    label: 'Low-Volume Trap',
    shortLabel: 'Low Volume Trap',
    description:
      'Breakout or entry lacked volume confirmation (< 1.1× 20-bar average volume).',
  },
  DIRECTIONAL_INVERSION_ALPHA: {
    label: 'Directional Inversion Alpha',
    shortLabel: 'Inversion Alpha',
    description:
      'Normal trade hit Stop Loss while its paired Inverse Shadow mirror hit Take Profit cleanly.',
  },
};

export const ALL_LOSS_CAUSE_TAGS: LossCauseTag[] = [
  'STOP_HUNT_SL_TOO_TIGHT',
  'PREMATURE_REVERSAL',
  'CHOPPY_REGIME_FAKEOUT',
  'BTC_HEADWIND',
  'CROWDED_FUNDING_FLUSH',
  'LOW_VOLUME_TRAP',
  'DIRECTIONAL_INVERSION_ALPHA',
];

/**
 * Extracts structured market entry context from a live FullTradeSignal (and optional MarketPair).
 */
export function extractEntryContextFromSignal(
  signal: FullTradeSignal,
  pair?: MarketPair | null
): TradeEntryContext {
  const indicators = signal.triggerSnapshot?.indicators;
  const adx =
    signal.regime?.adx14 ??
    (typeof indicators?.adx14 === 'number' ? indicators.adx14 : null);
  const atr14 =
    typeof indicators?.atr14 === 'number' && Number.isFinite(indicators.atr14)
      ? indicators.atr14
      : null;
  const rsi14 =
    typeof indicators?.rsi14 === 'number' && Number.isFinite(indicators.rsi14)
      ? indicators.rsi14
      : null;
  const volumeRatio =
    typeof signal.volumeRatio === 'number' && Number.isFinite(signal.volumeRatio)
      ? signal.volumeRatio
      : pair && typeof pair.volumeSurgeRatio === 'number'
        ? pair.volumeSurgeRatio
        : null;
  const fundingRatePct =
    signal.derivatives && typeof signal.derivatives.fundingRatePct === 'number'
      ? signal.derivatives.fundingRatePct
      : null;

  return {
    style: signal.style,
    side: signal.direction,
    symbol: signal.symbol,
    marketMode: signal.marketMode,
    adx,
    regime: signal.regime?.regime ?? null,
    btcBias: signal.btcAlignment?.btcBias ?? null,
    btcAlignment: signal.btcAlignment?.status ?? null,
    volumeRatio,
    fundingRatePct,
    confluenceScore: Number.isFinite(signal.confidencePct) ? signal.confidencePct : null,
    rsi14,
    atr14,
    capturedAt: signal.createdAt || Date.now(),
  };
}

/**
 * Computes and updates live Maximum Favorable Excursion (MFE) and Maximum Adverse Excursion (MAE)
 * in both % of entry price and R-multiples relative to initial stop-loss distance.
 */
export function updateTradeExcursion(
  trade: PaperTrade,
  livePrice: number
): Pick<
  PaperTrade,
  'mfePrice' | 'maePrice' | 'mfePct' | 'mfeR' | 'maePct' | 'maeR'
> {
  const basisEntry = trade.avgEntryPrice > 0 ? trade.avgEntryPrice : trade.entryPrice;
  if (!Number.isFinite(livePrice) || livePrice <= 0 || basisEntry <= 0) {
    return {
      mfePrice: trade.mfePrice ?? basisEntry,
      maePrice: trade.maePrice ?? basisEntry,
      mfePct: trade.mfePct ?? 0,
      mfeR: trade.mfeR ?? 0,
      maePct: trade.maePct ?? 0,
      maeR: trade.maeR ?? 0,
    };
  }

  const isLong = trade.direction === 'LONG';
  const riskDist = Math.max(
    basisEntry * 0.0005,
    Math.abs(basisEntry - (trade.initialStopLoss > 0 ? trade.initialStopLoss : trade.currentStopLoss))
  );

  const prevMfePrice = trade.mfePrice ?? basisEntry;
  const prevMaePrice = trade.maePrice ?? basisEntry;

  const nextMfePrice = isLong
    ? Math.max(prevMfePrice, livePrice)
    : Math.min(prevMfePrice, livePrice);
  const nextMaePrice = isLong
    ? Math.min(prevMaePrice, livePrice)
    : Math.max(prevMaePrice, livePrice);

  const favDelta = isLong ? Math.max(0, nextMfePrice - basisEntry) : Math.max(0, basisEntry - nextMfePrice);
  const advDelta = isLong ? Math.max(0, basisEntry - nextMaePrice) : Math.max(0, nextMaePrice - basisEntry);

  const mfePct = Math.max(trade.mfePct ?? 0, (favDelta / basisEntry) * 100);
  const maePct = Math.max(trade.maePct ?? 0, (advDelta / basisEntry) * 100);
  const mfeR = Math.max(trade.mfeR ?? 0, favDelta / riskDist);
  const maeR = Math.max(trade.maeR ?? 0, advDelta / riskDist);

  return {
    mfePrice: nextMfePrice,
    maePrice: nextMaePrice,
    mfePct: Number(mfePct.toFixed(4)),
    mfeR: Number(mfeR.toFixed(3)),
    maePct: Number(maePct.toFixed(4)),
    maeR: Number(maeR.toFixed(3)),
  };
}

function getPairedInverseOutcome(
  pairedInverseTrade?: PaperTrade | null
): 'WIN' | 'LOSS' | 'BE' | 'OPEN' | 'NONE' {
  if (!pairedInverseTrade) return 'NONE';
  if (
    pairedInverseTrade.status === 'CLOSED_WIN' ||
    (pairedInverseTrade.closedAt !== null && pairedInverseTrade.realizedPnlUsd > 0.05) ||
    pairedInverseTrade.tp1Hit
  ) {
    return 'WIN';
  }
  if (
    pairedInverseTrade.status === 'CLOSED_LOSS' ||
    pairedInverseTrade.status === 'LIQUIDATED' ||
    (pairedInverseTrade.closedAt !== null && pairedInverseTrade.realizedPnlUsd < -0.05)
  ) {
    return 'LOSS';
  }
  if (pairedInverseTrade.status === 'CLOSED_BE') {
    return 'BE';
  }
  return 'OPEN';
}

/**
 * Automated Post-Mortem Loss Diagnostic Engine.
 * Evaluates a closed losing (or partial-loss) trade against its MFE/MAE excursion,
 * captured entry market context, optional post-close price/candles, and optional paired Inverse Shadow trade.
 */
export function diagnoseClosedTrade(
  trade: PaperTrade,
  postCloseCandlesOrPrice?: number | PostCloseCandleBar[] | null,
  pairedInverseTrade?: PaperTrade | null
): TradePostMortem {
  const basisEntry = trade.avgEntryPrice > 0 ? trade.avgEntryPrice : trade.entryPrice;
  const exitPrice = trade.exitPrice ?? trade.currentPrice ?? basisEntry;
  const initialSl = trade.initialStopLoss > 0 ? trade.initialStopLoss : trade.currentStopLoss;
  const slDistance = Math.max(basisEntry * 0.0005, Math.abs(basisEntry - initialSl));
  const isLong = trade.direction === 'LONG';
  const ctx = trade.entryContext;

  const mfePct = trade.mfePct ?? 0;
  const mfeR = trade.mfeR ?? 0;
  const maePct = trade.maePct ?? (Math.abs(exitPrice - basisEntry) / Math.max(1e-9, basisEntry)) * 100;
  const maeR = trade.maeR ?? Math.abs(exitPrice - basisEntry) / slDistance;

  const causes: LossCauseTag[] = [];
  const reasons: string[] = [];

  // Determine post-close favorable price movement if candles or price provided
  let postCloseCheckedPrice: number | undefined;
  let sweptAndReversed = false;
  if (typeof postCloseCandlesOrPrice === 'number' && Number.isFinite(postCloseCandlesOrPrice) && postCloseCandlesOrPrice > 0) {
    postCloseCheckedPrice = postCloseCandlesOrPrice;
    const reboundDist = isLong
      ? postCloseCandlesOrPrice - initialSl
      : initialSl - postCloseCandlesOrPrice;
    const movedInIntendedDirection = isLong
      ? postCloseCandlesOrPrice >= basisEntry + slDistance * 0.35
      : postCloseCandlesOrPrice <= basisEntry - slDistance * 0.35;
    if (movedInIntendedDirection || reboundDist >= slDistance * 1.15) {
      sweptAndReversed = true;
    }
  } else if (Array.isArray(postCloseCandlesOrPrice) && postCloseCandlesOrPrice.length > 0) {
    const lastBar = postCloseCandlesOrPrice[postCloseCandlesOrPrice.length - 1];
    postCloseCheckedPrice = lastBar.close;
    const bestPostPrice = isLong
      ? Math.max(...postCloseCandlesOrPrice.map((c) => c.high))
      : Math.min(...postCloseCandlesOrPrice.map((c) => c.low));
    const movedInIntendedDirection = isLong
      ? bestPostPrice >= basisEntry + slDistance * 0.35
      : bestPostPrice <= basisEntry - slDistance * 0.35;
    if (movedInIntendedDirection) {
      sweptAndReversed = true;
    }
  }

  // 1. DIRECTIONAL_INVERSION_ALPHA
  const pairedOutcome = getPairedInverseOutcome(pairedInverseTrade);
  const hitSlLike =
    trade.status === 'CLOSED_LOSS' ||
    trade.status === 'LIQUIDATED' ||
    trade.realizedPnlUsd < 0;
  if (hitSlLike && pairedInverseTrade && pairedOutcome === 'WIN') {
    causes.push('DIRECTIONAL_INVERSION_ALPHA');
    reasons.push(
      `Paired Inverse Shadow ${pairedInverseTrade.direction} won (${
        pairedInverseTrade.realizedPnlUsd >= 0 ? '+' : '-'
      }$${Math.abs(pairedInverseTrade.realizedPnlUsd).toFixed(2)}) while Normal ${trade.direction} hit stop loss.`
    );
  }

  // 2. STOP_HUNT_SL_TOO_TIGHT
  const atrTight = ctx?.atr14 != null && ctx.atr14 > 0 && slDistance < ctx.atr14 * 1.2;
  if (sweptAndReversed || atrTight) {
    causes.push('STOP_HUNT_SL_TOO_TIGHT');
    if (sweptAndReversed && atrTight && ctx?.atr14) {
      reasons.push(
        `SL distance (${((slDistance / basisEntry) * 100).toFixed(2)}%) was under 1.2× ATR and price reversed back into the intended direction after sweeping stop.`
      );
    } else if (sweptAndReversed) {
      reasons.push(
        `Price swept the stop level then rebounded sharply in the intended ${trade.direction} direction (classic liquidity stop-hunt).`
      );
    } else if (ctx?.atr14) {
      reasons.push(
        `Initial SL distance was ${(slDistance / ctx.atr14).toFixed(2)}× ATR (tighter than the 1.20× ATR noise floor).`
      );
    }
  }

  // 3. PREMATURE_REVERSAL
  if (mfeR >= 0.7) {
    causes.push('PREMATURE_REVERSAL');
    reasons.push(
      `Trade reached +${mfeR.toFixed(2)}R (+${mfePct.toFixed(2)}%) MFE toward TP1 before reversing into a loss — early breakeven protection would have saved capital.`
    );
  }

  // 4. CHOPPY_REGIME_FAKEOUT
  const isChoppy =
    ctx?.regime === 'RANGING_CHOP' ||
    (ctx?.adx != null && Number.isFinite(ctx.adx) && ctx.adx < 20);
  if (isChoppy) {
    causes.push('CHOPPY_REGIME_FAKEOUT');
    const adxLabel = ctx?.adx != null ? `ADX ${ctx.adx.toFixed(1)}` : 'low trend strength';
    reasons.push(
      `Opened during choppy conditions (${ctx?.regime ?? 'LOW_ADX'}, ${adxLabel} < 20).`
    );
  }

  // 5. BTC_HEADWIND
  const isNonBtc = trade.symbol !== 'BTCUSDT';
  const btcHeadwind =
    ctx?.btcAlignment === 'HEADWIND' ||
    (isNonBtc &&
      ((trade.direction === 'LONG' && ctx?.btcBias === 'BEARISH') ||
        (trade.direction === 'SHORT' && ctx?.btcBias === 'BULLISH')));
  if (btcHeadwind) {
    causes.push('BTC_HEADWIND');
    reasons.push(
      `Altcoin ${trade.direction} fought against live BTC ${ctx?.btcBias ?? 'opposing'} bias.`
    );
  }

  // 6. CROWDED_FUNDING_FLUSH
  const fundingExtreme =
    trade.marketMode === 'futures' &&
    ctx?.fundingRatePct != null &&
    ((trade.direction === 'LONG' && ctx.fundingRatePct >= 0.05) ||
      (trade.direction === 'SHORT' && ctx.fundingRatePct <= -0.05));
  if (fundingExtreme && ctx?.fundingRatePct != null) {
    causes.push('CROWDED_FUNDING_FLUSH');
    reasons.push(
      `Entered Futures ${trade.direction} into crowded funding (${ctx.fundingRatePct >= 0 ? '+' : ''}${ctx.fundingRatePct.toFixed(3)}%).`
    );
  }

  // 7. LOW_VOLUME_TRAP
  const lowVolume =
    ctx?.volumeRatio != null && Number.isFinite(ctx.volumeRatio) && ctx.volumeRatio < 1.1;
  if (lowVolume && ctx?.volumeRatio != null) {
    causes.push('LOW_VOLUME_TRAP');
    reasons.push(
      `Entry volume was only ${ctx.volumeRatio.toFixed(2)}× the 20-bar average (< 1.10× confirmation threshold).`
    );
  }

  // Fallback classification if manual trade lacked full indicator telemetry
  if (causes.length === 0) {
    const slPct = (slDistance / basisEntry) * 100;
    if (slPct < 0.45) {
      causes.push('STOP_HUNT_SL_TOO_TIGHT');
      reasons.push(
        `Very tight stop placement (${slPct.toFixed(2)}% from entry) got triggered by normal intrabar noise.`
      );
    } else if (mfeR >= 0.4) {
      causes.push('PREMATURE_REVERSAL');
      reasons.push(
        `Trade briefly moved +${mfeR.toFixed(2)}R in favor before momentum faded and stopped out.`
      );
    } else {
      causes.push('CHOPPY_REGIME_FAKEOUT');
      reasons.push(
        `Entry lacked sustained follow-through (max favorable move +${mfeR.toFixed(2)}R) before hitting stop loss.`
      );
    }
  }

  // Primary cause prioritizes explicit alpha / excursion / structural signals in order
  const primaryCause = causes[0];
  const explanation = reasons.join(' ');

  return {
    tradeId: trade.id,
    symbol: trade.symbol,
    baseAsset: trade.baseAsset,
    marketMode: trade.marketMode,
    lane: trade.lane ?? 'normal',
    style: trade.style,
    side: trade.direction,
    closedAt: trade.closedAt ?? Date.now(),
    entryPrice: basisEntry,
    exitPrice,
    stopLoss: initialSl,
    netPnlUsd: Number(trade.realizedPnlUsd.toFixed(2)),
    mfePct: Number(mfePct.toFixed(3)),
    mfeR: Number(mfeR.toFixed(2)),
    maePct: Number(maePct.toFixed(3)),
    maeR: Number(maeR.toFixed(2)),
    primaryCause,
    causes,
    explanation,
    postCloseCheckedPrice,
    pairedInverseTradeId: pairedInverseTrade?.id,
    pairedInversePnlUsd: pairedInverseTrade
      ? Number(pairedInverseTrade.realizedPnlUsd.toFixed(2))
      : undefined,
    pairedInverseOutcome: pairedOutcome,
  };
}

/**
 * Aggregates all diagnosed losing trades into percentage breakdown items for charts & learner thresholds.
 * Each loss can carry multiple root-cause tags; percentage is `count / totalDiagnosedLosses * 100`.
 */
export function aggregateLossCauses(
  diagnoses: TradePostMortem[]
): LossCauseSummaryItem[] {
  const total = diagnoses.length;
  const counts = new Map<LossCauseTag, number>();
  for (const tag of ALL_LOSS_CAUSE_TAGS) {
    counts.set(tag, 0);
  }

  for (const d of diagnoses) {
    const uniqueTags = new Set<LossCauseTag>(d.causes);
    for (const tag of uniqueTags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  return ALL_LOSS_CAUSE_TAGS.map((tag) => {
    const count = counts.get(tag) ?? 0;
    const meta = LOSS_CAUSE_META[tag];
    return {
      tag,
      label: meta.label,
      shortLabel: meta.shortLabel,
      description: meta.description,
      count,
      pctOfLosses: total > 0 ? Number(((count / total) * 100).toFixed(1)) : 0,
    };
  }).sort((a, b) => b.count - a.count);
}

/**
 * Detects symbols that suffered >= 3 consecutive losses within their last 5 closed trades.
 */
export function detectUnderperformingSymbols(trades: PaperTrade[]): string[] {
  const bySymbol = new Map<string, PaperTrade[]>();
  for (const t of trades) {
    if (
      t.status === 'CLOSED_WIN' ||
      t.status === 'CLOSED_LOSS' ||
      t.status === 'CLOSED_BE' ||
      t.status === 'CLOSED_MANUAL' ||
      t.status === 'LIQUIDATED'
    ) {
      const list = bySymbol.get(t.symbol) ?? [];
      list.push(t);
      bySymbol.set(t.symbol, list);
    }
  }

  const quarantine: string[] = [];

  for (const [symbol, list] of bySymbol.entries()) {
    const sorted = [...list].sort(
      (a, b) => (b.closedAt ?? b.createdAt) - (a.closedAt ?? a.createdAt)
    );
    const lastFive = sorted.slice(0, 5);
    let streak = 0;
    let maxStreak = 0;
    for (const tr of lastFive) {
      const isLoss =
        tr.status === 'CLOSED_LOSS' ||
        tr.status === 'LIQUIDATED' ||
        tr.realizedPnlUsd < -0.05;
      if (isLoss) {
        streak += 1;
        if (streak > maxStreak) maxStreak = streak;
      } else {
        streak = 0;
      }
    }
    if (maxStreak >= 3) {
      quarantine.push(symbol);
    }
  }

  return quarantine.sort();
}
