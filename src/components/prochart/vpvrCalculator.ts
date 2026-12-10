import type { CandleBar } from '../../types/market';
import type { VpvrBin, VpvrConfig, VpvrResult } from './proChartTypes';

export const DEFAULT_VPVR_CONFIG: VpvrConfig = {
  enabled: false,
  bins: 48,
  valueAreaPct: 70,
  placement: 'right',
  showPocLine: true,
  showValueAreaLines: true,
  upDownSplit: true,
};

/**
 * Slices a candle series strictly to the visible logical range returned by lightweight-charts
 * `timeScale().getVisibleLogicalRange()`, safely clamped to `[0, candles.length - 1]`.
 * Because callers pass the already Replay-sliced array when Bar Replay is active,
 * this guarantees zero future-bar lookahead.
 */
export function sliceVisibleCandles(
  candles: CandleBar[],
  logicalRange: { from: number; to: number } | null
): CandleBar[] {
  if (candles.length === 0) return [];
  if (!logicalRange) return candles;
  const fromIdx = Math.max(0, Math.floor(logicalRange.from));
  const toIdx = Math.min(candles.length - 1, Math.ceil(logicalRange.to));
  if (fromIdx > toIdx) return [];
  return candles.slice(fromIdx, toIdx + 1);
}

/**
 * Computes institutional Visible Range Volume Profile (VPVR) with:
 * - Proportional distribution of each candle's volume across all price bins intersected by [low, high]
 * - Up Volume (close >= open) vs Down Volume (close < open) split per bin
 * - Exact Point of Control (POC): midpoint of the bin with highest total volume
 * - Exact Value Area High (VAH) & Value Area Low (VAL): expands outward from POC one bin at a time,
 *   choosing the higher-volume adjacent bin until cumulative volume reaches `valueAreaPct`% (default 70%).
 */
export function computeVisibleRangeVpvr(
  visibleCandles: CandleBar[],
  config: Pick<VpvrConfig, 'bins' | 'valueAreaPct'> = DEFAULT_VPVR_CONFIG
): VpvrResult | null {
  if (!visibleCandles || visibleCandles.length === 0) return null;

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (const bar of visibleCandles) {
    if (!Number.isFinite(bar.low) || !Number.isFinite(bar.high)) continue;
    if (bar.low < minPrice) minPrice = bar.low;
    if (bar.high > maxPrice) maxPrice = bar.high;
  }

  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || maxPrice <= 0) {
    return null;
  }

  const binCount = Math.max(8, Math.min(120, Math.round(config.bins || 48)));
  const span = maxPrice - minPrice;
  const safeSpan = span > 1e-12 ? span : Math.max(maxPrice * 0.002, 1e-8);
  const effectiveMin = span > 1e-12 ? minPrice : minPrice - safeSpan / 2;
  const effectiveMax = effectiveMin + safeSpan;
  const step = safeSpan / binCount;

  const upVolumes = new Float64Array(binCount);
  const downVolumes = new Float64Array(binCount);

  let totalVolume = 0;

  for (const bar of visibleCandles) {
    const vol = Number.isFinite(bar.volume) && bar.volume > 0 ? bar.volume : 0;
    if (vol <= 0) continue;

    const isBull = bar.close >= bar.open;
    const barLow = Math.max(effectiveMin, Math.min(bar.low, bar.high));
    const barHigh = Math.min(effectiveMax, Math.max(bar.low, bar.high));
    const barRange = barHigh - barLow;

    if (barRange <= 1e-12) {
      const idx = Math.max(
        0,
        Math.min(binCount - 1, Math.floor((bar.close - effectiveMin) / step))
      );
      if (isBull) upVolumes[idx] += vol;
      else downVolumes[idx] += vol;
      totalVolume += vol;
      continue;
    }

    const startBin = Math.max(
      0,
      Math.min(binCount - 1, Math.floor((barLow - effectiveMin) / step))
    );
    const endBin = Math.max(
      startBin,
      Math.min(binCount - 1, Math.floor((barHigh - effectiveMin) / step))
    );

    if (startBin === endBin) {
      if (isBull) upVolumes[startBin] += vol;
      else downVolumes[startBin] += vol;
      totalVolume += vol;
      continue;
    }

    // Proportional overlap weight per intersected bin
    for (let i = startBin; i <= endBin; i++) {
      const bLow = effectiveMin + i * step;
      const bHigh = bLow + step;
      const overlap = Math.max(0, Math.min(barHigh, bHigh) - Math.max(barLow, bLow));
      if (overlap <= 0) continue;
      const share = vol * (overlap / barRange);
      if (isBull) upVolumes[i] += share;
      else downVolumes[i] += share;
    }
    totalVolume += vol;
  }

  if (totalVolume <= 0) return null;

  let pocIndex = 0;
  let maxBinVolume = 0;
  const totals = new Float64Array(binCount);

  for (let i = 0; i < binCount; i++) {
    const t = upVolumes[i] + downVolumes[i];
    totals[i] = t;
    if (t > maxBinVolume) {
      maxBinVolume = t;
      pocIndex = i;
    }
  }

  // Expand Value Area outward from POC one bin at a time, choosing the higher-volume adjacent side
  const clampedVaPct = Math.max(10, Math.min(99, config.valueAreaPct || 70));
  const targetVolume = totalVolume * (clampedVaPct / 100);
  let vaLowIdx = pocIndex;
  let vaHighIdx = pocIndex;
  let cumulative = totals[pocIndex];

  while (cumulative < targetVolume && (vaLowIdx > 0 || vaHighIdx < binCount - 1)) {
    const belowVol = vaLowIdx > 0 ? totals[vaLowIdx - 1] : -1;
    const aboveVol = vaHighIdx < binCount - 1 ? totals[vaHighIdx + 1] : -1;

    if (aboveVol >= belowVol && vaHighIdx < binCount - 1) {
      vaHighIdx++;
      cumulative += totals[vaHighIdx];
    } else if (vaLowIdx > 0) {
      vaLowIdx--;
      cumulative += totals[vaLowIdx];
    } else {
      break;
    }
  }

  const bins: VpvrBin[] = new Array(binCount);
  for (let i = 0; i < binCount; i++) {
    const low = effectiveMin + i * step;
    const high = low + step;
    bins[i] = {
      index: i,
      low,
      high,
      mid: (low + high) / 2,
      upVolume: upVolumes[i],
      downVolume: downVolumes[i],
      totalVolume: totals[i],
      inValueArea: i >= vaLowIdx && i <= vaHighIdx,
      isPoc: i === pocIndex,
    };
  }

  return {
    bins,
    pocPrice: bins[pocIndex].mid,
    pocIndex,
    vahPrice: bins[vaHighIdx].high,
    valPrice: bins[vaLowIdx].low,
    maxBinVolume,
    totalVolume,
    minPrice: effectiveMin,
    maxPrice: effectiveMax,
  };
}
