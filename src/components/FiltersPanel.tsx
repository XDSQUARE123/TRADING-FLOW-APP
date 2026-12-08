import { RotateCcw, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import type { ScannerFilters } from '../types/market';
import { DEFAULT_FILTERS } from '../utils/scannerEngine';
import { formatCompactUsd } from '../utils/format';

interface FiltersPanelProps {
  filters: ScannerFilters;
  onChange: (next: ScannerFilters) => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onClearSignals: () => void;
}

const VOLUME_PRESETS = [
  { label: '$500K+', value: 500_000 },
  { label: '$5M+', value: 5_000_000 },
  { label: '$25M+', value: 25_000_000 },
  { label: '$100M+', value: 100_000_000 },
];

const SPIKE_PRESETS = [0.4, 0.8, 1.0, 1.5, 2.5];

export function FiltersPanel({
  filters,
  onChange,
  soundEnabled,
  onToggleSound,
  onClearSignals,
}: FiltersPanelProps) {
  const update = (patch: Partial<ScannerFilters>) => {
    onChange({ ...filters, ...patch });
  };

  return (
    <section
      aria-label="Scanner Threshold Filters"
      className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-5 sm:p-6 space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-white/[0.06] pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#4B7BFF]/15 text-[#4B7BFF]">
            <SlidersHorizontal className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-[16px] font-bold text-slate-900 dark:text-white">
              Scanner Threshold Controls
            </h2>
            <p className="text-xs text-slate-600 dark:text-[#7D8294]">
              Configure real-time anomaly detection sensitivity across all scanned USDT pairs
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onChange(DEFAULT_FILTERS)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.03] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-[#C8CDDC] hover:bg-slate-100 dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset Defaults</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Min 24h Volume */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label htmlFor="filter-min-vol" className="text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              Minimum 24h Quote Volume
            </label>
            <span className="font-mono text-xs font-semibold text-[#4B7BFF] tabular-nums">
              {formatCompactUsd(filters.minVolumeUsd)}+
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {VOLUME_PRESETS.map((preset) => {
              const active = filters.minVolumeUsd === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => update({ minVolumeUsd: preset.value })}
                  className={`min-h-[38px] rounded-xl px-3 py-1.5 font-mono text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#4B7BFF] text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#969CAE] hover:bg-slate-200 dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <input
            id="filter-min-vol"
            type="range"
            min={500_000}
            max={200_000_000}
            step={500_000}
            value={filters.minVolumeUsd}
            onChange={(e) => update({ minVolumeUsd: Number(e.target.value) })}
            className="w-full accent-[#4B7BFF] cursor-pointer"
          />
        </div>

        {/* Min 1m Spike % */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label htmlFor="filter-min-spike" className="text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              Minimum 60s Momentum Spike
            </label>
            <span className="font-mono text-xs font-semibold text-[#F05136] dark:text-[#FF7E52] tabular-nums">
              ±{filters.minSpikePct.toFixed(1)}%
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {SPIKE_PRESETS.map((val) => {
              const active = Math.abs(filters.minSpikePct - val) < 0.01;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => update({ minSpikePct: val })}
                  className={`min-h-[38px] rounded-xl px-3 py-1.5 font-mono text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#FF6B4A] text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#969CAE] hover:bg-slate-200 dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {val.toFixed(1)}%
                </button>
              );
            })}
          </div>
          <input
            id="filter-min-spike"
            type="range"
            min={0.2}
            max={5.0}
            step={0.1}
            value={filters.minSpikePct}
            onChange={(e) => update({ minSpikePct: Number(e.target.value) })}
            className="w-full accent-[#FF6B4A] cursor-pointer"
          />
        </div>

        {/* Imbalance Threshold */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label htmlFor="filter-imbalance" className="text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              Order Book Imbalance Trigger
            </label>
            <span className="font-mono text-xs font-semibold text-purple-600 dark:text-[#C65BF7] tabular-nums">
              &ge;{filters.imbalanceThresholdPct}% / &le;{100 - filters.imbalanceThresholdPct}%
            </span>
          </div>
          <input
            id="filter-imbalance"
            type="range"
            min={55}
            max={85}
            step={1}
            value={filters.imbalanceThresholdPct}
            onChange={(e) => update({ imbalanceThresholdPct: Number(e.target.value) })}
            className="w-full accent-[#C65BF7] cursor-pointer"
          />
          <p className="text-[11.5px] text-slate-600 dark:text-[#7D8294]">
            Flags Bullish Imbalance above {filters.imbalanceThresholdPct}% bids or Bearish below{' '}
            {100 - filters.imbalanceThresholdPct}%.
          </p>
        </div>

        {/* Whale Wall Multiplier */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label htmlFor="filter-whale" className="text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              Whale Wall Size Multiplier
            </label>
            <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
              {filters.whaleMultiplier}x avg level
            </span>
          </div>
          <input
            id="filter-whale"
            type="range"
            min={3}
            max={12}
            step={1}
            value={filters.whaleMultiplier}
            onChange={(e) => update({ whaleMultiplier: Number(e.target.value) })}
            className="w-full accent-emerald-500 cursor-pointer"
          />
          <p className="text-[11.5px] text-slate-600 dark:text-[#7D8294]">
            Highlights single price levels exceeding {filters.whaleMultiplier}x the visible top-20
            book average notional.
          </p>
        </div>

        {/* Signal Cooldown */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label htmlFor="filter-cooldown" className="text-xs font-semibold text-slate-800 dark:text-[#D6DAE6]">
              Alert Cooldown Window
            </label>
            <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
              {filters.cooldownSec}s
            </span>
          </div>
          <input
            id="filter-cooldown"
            type="range"
            min={10}
            max={180}
            step={5}
            value={filters.cooldownSec}
            onChange={(e) => update({ cooldownSec: Number(e.target.value) })}
            className="w-full accent-[#4B7BFF] cursor-pointer"
          />
          <p className="text-[11.5px] text-slate-600 dark:text-[#7D8294]">
            Prevents repeated alerts for the same pair and signal type during cooldown.
          </p>
        </div>

        {/* Audio Alerts & Reset Feed */}
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#12141B] p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                High-Conviction Audio Chime
              </div>
              <div className="text-[11.5px] text-slate-500 dark:text-[#7D8294] mt-0.5">
                Subtle synthesized ping on strong spikes &amp; whale walls
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={soundEnabled}
              aria-label="Toggle high-conviction audio alerts"
              onClick={onToggleSound}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                soundEnabled
                  ? 'bg-[#4B7BFF] text-white'
                  : 'bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-transparent text-slate-700 dark:text-[#9CA2B4] hover:bg-slate-100 dark:hover:bg-white/[0.1]'
              }`}
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span>{soundEnabled ? 'On' : 'Off'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClearSignals}
            className="min-h-[40px] w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.03] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#C8CDDC] hover:bg-slate-100 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            Clear Signal History Feed
          </button>
        </div>
      </div>
    </section>
  );
}
