import type { DerivativesBiasType, FuturesDerivativesSnapshot } from '../types/market';

const CACHE_TTL_MS = 60_000;

interface CachedDerivativesEntry {
  fetchedAt: number;
  data: FuturesDerivativesSnapshot;
}

const derivativesCache = new Map<string, CachedDerivativesEntry>();

interface PremiumIndexResponse {
  symbol?: string;
  markPrice?: string;
  indexPrice?: string;
  lastFundingRate?: string;
  nextFundingTime?: number;
}

interface OpenInterestHistRow {
  symbol?: string;
  sumOpenInterest?: string;
  sumOpenInterestValue?: string;
  timestamp?: number;
}

/**
 * Pure institutional classifier for Binance USD-M Futures Open Interest & Funding Rate.
 * - CROWDED_LONGS: Funding >= +0.05%
 * - CROWDED_SHORTS: Funding <= -0.05%
 * - STRONG_TREND: Price + OI rising together (or price falling + OI rising aggressively)
 * - SHORT_SQUEEZE_WEAK: Price rising while OI falls (short covering / weak rally)
 */
export function classifyFuturesDerivatives(params: {
  fundingRatePct: number;
  oiDelta15mPct: number;
  oiDelta1hPct: number;
  priceDelta1hPct: number;
}): {
  classification: DerivativesBiasType;
  label: string;
  detail: string;
} {
  const { fundingRatePct, oiDelta15mPct, oiDelta1hPct, priceDelta1hPct } = params;

  if (fundingRatePct >= 0.05) {
    return {
      classification: 'CROWDED_LONGS',
      label: 'CROWDED LONGS',
      detail: `Funding +${fundingRatePct.toFixed(4)}% (>= +0.05%) — elevated long squeeze risk`,
    };
  }
  if (fundingRatePct <= -0.05) {
    return {
      classification: 'CROWDED_SHORTS',
      label: 'CROWDED SHORTS',
      detail: `Funding ${fundingRatePct.toFixed(4)}% (<= -0.05%) — elevated short squeeze risk`,
    };
  }

  const effectiveOiDelta = Math.abs(oiDelta15mPct) >= 0.15 ? oiDelta15mPct : oiDelta1hPct;

  if (priceDelta1hPct > 0.12 && effectiveOiDelta > 0.2) {
    return {
      classification: 'STRONG_TREND',
      label: 'STRONG TREND',
      detail: `Price +${priceDelta1hPct.toFixed(2)}% & OI +${effectiveOiDelta.toFixed(2)}% rising in sync`,
    };
  }

  if (priceDelta1hPct < -0.12 && effectiveOiDelta > 0.25) {
    return {
      classification: 'STRONG_TREND',
      label: 'STRONG TREND',
      detail: `Price ${priceDelta1hPct.toFixed(2)}% with OI +${effectiveOiDelta.toFixed(2)}% fresh short build`,
    };
  }

  if (priceDelta1hPct > 0.12 && effectiveOiDelta < -0.2) {
    return {
      classification: 'SHORT_SQUEEZE_WEAK',
      label: 'SHORT SQUEEZE / WEAK',
      detail: `Price +${priceDelta1hPct.toFixed(2)}% while OI ${effectiveOiDelta.toFixed(2)}% falling — short covering`,
    };
  }

  if (priceDelta1hPct < -0.12 && effectiveOiDelta < -0.25) {
    return {
      classification: 'SHORT_SQUEEZE_WEAK',
      label: 'LIQ FLUSH / WEAK',
      detail: `Price ${priceDelta1hPct.toFixed(2)}% with OI ${effectiveOiDelta.toFixed(2)}% unwinding`,
    };
  }

  return {
    classification: 'NEUTRAL',
    label: 'BALANCED OI',
    detail: `Funding ${fundingRatePct >= 0 ? '+' : ''}${fundingRatePct.toFixed(4)}% · OI 15m ${oiDelta15mPct >= 0 ? '+' : ''}${oiDelta15mPct.toFixed(2)}%`,
  };
}

function buildFallbackSnapshot(
  symbol: string,
  priceDelta1hPct: number,
  anchorPrice: number,
  now: number
): FuturesDerivativesSnapshot {
  return {
    symbol,
    markPrice: anchorPrice,
    indexPrice: anchorPrice,
    fundingRatePct: 0.01,
    nextFundingTime: 0,
    openInterestUsd: 0,
    openInterestContracts: 0,
    oiDelta15mPct: 0,
    oiDelta1hPct: 0,
    priceDelta1hPct,
    classification: 'NEUTRAL',
    label: 'DERIVATIVES UNAVAILABLE',
    detail: 'Public Futures OI/Funding endpoint temporarily unreachable — neutral fallback applied',
    fetchedAt: now,
    isFallback: true,
  };
}

/**
 * Fetches free public Binance USD-M Futures Funding Rate, Mark Price, and 15m/1h Open Interest Delta
 * with 60-second caching and graceful fallback if CORS or network blocks a request.
 * MUST ONLY be called in USD-M Futures mode (never Spot mode).
 */
export async function fetchFuturesDerivativesSnapshot(params: {
  symbol: string;
  priceDelta1hPct?: number;
  anchorPrice?: number;
  signal?: AbortSignal;
  forceRefresh?: boolean;
}): Promise<FuturesDerivativesSnapshot> {
  const sym = params.symbol.toUpperCase();
  const priceDelta1hPct = Number.isFinite(params.priceDelta1hPct) ? params.priceDelta1hPct! : 0;
  const anchorPrice = Number.isFinite(params.anchorPrice) ? params.anchorPrice! : 0;
  const now = Date.now();

  if (!params.forceRefresh) {
    const cached = derivativesCache.get(sym);
    if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      // Re-classify with the freshest priceDelta1hPct while honoring 60s network cache
      const reclassified = classifyFuturesDerivatives({
        fundingRatePct: cached.data.fundingRatePct,
        oiDelta15mPct: cached.data.oiDelta15mPct,
        oiDelta1hPct: cached.data.oiDelta1hPct,
        priceDelta1hPct,
      });
      return {
        ...cached.data,
        priceDelta1hPct,
        classification: cached.data.isFallback ? 'NEUTRAL' : reclassified.classification,
        label: cached.data.isFallback ? cached.data.label : reclassified.label,
        detail: cached.data.isFallback ? cached.data.detail : reclassified.detail,
      };
    }
  }

  const premiumUrl = `https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(sym)}`;
  const oiHistUrl = `https://fapi.binance.com/futures/data/openInterestHist?symbol=${encodeURIComponent(sym)}&period=15m&limit=5`;

  try {
    const [premiumRes, oiRes] = await Promise.allSettled([
      fetch(premiumUrl, { signal: params.signal }),
      fetch(oiHistUrl, { signal: params.signal }),
    ]);

    let markPrice = anchorPrice;
    let indexPrice = anchorPrice;
    let fundingRatePct = 0;
    let nextFundingTime = 0;
    let gotPremium = false;

    if (premiumRes.status === 'fulfilled' && premiumRes.value.ok) {
      const pData = (await premiumRes.value.json()) as PremiumIndexResponse;
      const m = Number(pData.markPrice);
      const ix = Number(pData.indexPrice);
      const fr = Number(pData.lastFundingRate);
      if (Number.isFinite(m) && m > 0) markPrice = m;
      if (Number.isFinite(ix) && ix > 0) indexPrice = ix;
      if (Number.isFinite(fr)) {
        fundingRatePct = fr * 100;
        gotPremium = true;
      }
      if (Number.isFinite(Number(pData.nextFundingTime))) {
        nextFundingTime = Number(pData.nextFundingTime);
      }
    }

    let openInterestUsd = 0;
    let openInterestContracts = 0;
    let oiDelta15mPct = 0;
    let oiDelta1hPct = 0;
    let gotOi = false;

    if (oiRes.status === 'fulfilled' && oiRes.value.ok) {
      const rows = (await oiRes.value.json()) as OpenInterestHistRow[];
      if (Array.isArray(rows) && rows.length > 0) {
        const sorted = [...rows].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
        const latest = sorted[sorted.length - 1];
        const prev15m = sorted.length >= 2 ? sorted[sorted.length - 2] : null;
        const prev1h = sorted[0];

        const latestVal = Number(latest.sumOpenInterestValue) || 0;
        const latestContracts = Number(latest.sumOpenInterest) || 0;
        if (latestVal > 0 || latestContracts > 0) {
          openInterestUsd = latestVal;
          openInterestContracts = latestContracts;
          gotOi = true;
        }

        const prev15Val = Number(prev15m?.sumOpenInterestValue) || 0;
        if (prev15Val > 0 && latestVal > 0) {
          oiDelta15mPct = ((latestVal - prev15Val) / prev15Val) * 100;
        }

        const prev1hVal = Number(prev1h?.sumOpenInterestValue) || 0;
        if (prev1hVal > 0 && latestVal > 0) {
          oiDelta1hPct = ((latestVal - prev1hVal) / prev1hVal) * 100;
        }
      }
    }

    if (!gotPremium && !gotOi) {
      const fallback = buildFallbackSnapshot(sym, priceDelta1hPct, anchorPrice, now);
      derivativesCache.set(sym, { fetchedAt: now, data: fallback });
      return fallback;
    }

    const classified = classifyFuturesDerivatives({
      fundingRatePct,
      oiDelta15mPct,
      oiDelta1hPct,
      priceDelta1hPct,
    });

    const snapshot: FuturesDerivativesSnapshot = {
      symbol: sym,
      markPrice,
      indexPrice,
      fundingRatePct,
      nextFundingTime,
      openInterestUsd,
      openInterestContracts,
      oiDelta15mPct,
      oiDelta1hPct,
      priceDelta1hPct,
      classification: classified.classification,
      label: classified.label,
      detail: classified.detail,
      fetchedAt: now,
      isFallback: false,
    };

    derivativesCache.set(sym, { fetchedAt: now, data: snapshot });
    return snapshot;
  } catch {
    const fallback = buildFallbackSnapshot(sym, priceDelta1hPct, anchorPrice, now);
    derivativesCache.set(sym, { fetchedAt: now, data: fallback });
    return fallback;
  }
}

export function clearDerivativesCache(): void {
  derivativesCache.clear();
}
