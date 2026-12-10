import { useMemo, useState } from 'react';
import { BarChart3, Eye, EyeOff, Plus, Search, Trash2, X } from 'lucide-react';
import {
  formatIndicatorLabel,
  INDICATOR_CATALOG,
  type IndicatorCatalogEntry,
} from './proChartMath';
import type {
  IndicatorInstance,
  VpvrBinCount,
  VpvrConfig,
  VpvrPlacement,
} from './proChartTypes';

interface ProChartIndicatorsModalProps {
  open: boolean;
  indicators: IndicatorInstance[];
  vpvrConfig: VpvrConfig;
  onClose: () => void;
  onAddIndicator: (entry: IndicatorCatalogEntry) => void;
  onUpdateIndicator: (id: string, patch: Partial<IndicatorInstance>) => void;
  onRemoveIndicator: (id: string) => void;
  onUpdateVpvrConfig: (patch: Partial<VpvrConfig>) => void;
}

const COLOR_SWATCHES = [
  '#4B7BFF',
  '#FF8E5B',
  '#10B981',
  '#F43F5E',
  '#F59E0B',
  '#C65BF7',
  '#06B6D4',
  '#64748B',
];

export function ProChartIndicatorsModal({
  open,
  indicators,
  vpvrConfig,
  onClose,
  onAddIndicator,
  onUpdateIndicator,
  onRemoveIndicator,
  onUpdateVpvrConfig,
}: ProChartIndicatorsModalProps) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'all' | 'overlay' | 'pane' | 'active'>('all');

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return INDICATOR_CATALOG.filter((item) => {
      if (tab === 'overlay' && item.category !== 'overlay') return false;
      if (tab === 'pane' && item.category !== 'pane') return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortName.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [query, tab]);

  const showVpvrInLibrary = useMemo(() => {
    if (tab === 'pane' || tab === 'active') return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      'volume profile visible range vpvr poc vah val value area'.includes(q) ||
      q.includes('vpvr') ||
      q.includes('profile') ||
      q.includes('poc')
    );
  }, [query, tab]);

  if (!open) return null;

  const activeTotalCount = indicators.length + (vpvrConfig.enabled ? 1 : 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chart Indicators Library"
      data-testid="prochart-indicators-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[84vh] w-full max-w-[680px] flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#161A25] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/[0.08] px-4 py-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Indicators, Volume Profile &amp; Sub-Panes
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-[#848899]">
              Add unlimited moving averages, VPVR Volume Profile (POC/VAH/VAL), and resizable oscillator panes
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close indicators modal"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & Filter Tabs */}
        <div className="space-y-2.5 border-b border-slate-200 dark:border-white/[0.08] px-4 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search VPVR, EMA, SMA, Bollinger, VWAP, Supertrend, RSI, Stoch RSI, MACD, ATR, ADX..."
              className="h-9 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0F121A] pl-9 pr-3 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:border-[#4B7BFF] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Library' },
                { id: 'overlay', label: 'Price Overlays & VPVR' },
                { id: 'pane', label: 'Sub-Pane Oscillators' },
                { id: 'active', label: `Active on Chart (${activeTotalCount})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`h-7 rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                  tab === t.id
                    ? 'bg-[#4B7BFF] text-white'
                    : 'bg-slate-100 dark:bg-white/[0.05] text-slate-600 dark:text-[#9CA3B5] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {tab === 'active' ? (
            <>
              {/* Active VPVR Config Card */}
              {vpvrConfig.enabled && (
                <div
                  data-testid="prochart-vpvr-settings-card"
                  className="rounded-xl border border-amber-500/35 bg-amber-50/40 dark:bg-[#151823] p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BarChart3 className="h-4 w-4 text-amber-500" />
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          Volume Profile Visible Range (VPVR)
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-[#848899]">
                          POC · VAH / VAL ({vpvrConfig.valueAreaPct}% Value Area) · {vpvrConfig.bins} Bins
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onUpdateVpvrConfig({ enabled: false })}
                      aria-label="Disable VPVR"
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    {/* Row Size Bins */}
                    <div className="space-y-1">
                      <span className="text-[10.5px] font-semibold text-slate-600 dark:text-[#9CA3B5]">
                        Row Size (Bins)
                      </span>
                      <div className="flex items-center gap-1">
                        {([24, 48, 72] as VpvrBinCount[]).map((b) => (
                          <button
                            key={b}
                            type="button"
                            data-testid={`prochart-vpvr-bins-${b}`}
                            onClick={() => onUpdateVpvrConfig({ bins: b })}
                            className={`h-7 flex-1 rounded-md font-mono text-[11px] font-bold transition-colors ${
                              vpvrConfig.bins === b
                                ? 'bg-[#4B7BFF] text-white'
                                : 'border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1018] text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {b}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Value Area % */}
                    <div className="space-y-1">
                      <span className="text-[10.5px] font-semibold text-slate-600 dark:text-[#9CA3B5]">
                        Value Area %
                      </span>
                      <input
                        type="number"
                        min={20}
                        max={95}
                        step={5}
                        data-testid="prochart-vpvr-va-input"
                        value={vpvrConfig.valueAreaPct}
                        onChange={(e) =>
                          onUpdateVpvrConfig({
                            valueAreaPct: Math.max(20, Math.min(95, Number(e.target.value) || 70)),
                          })
                        }
                        className="h-7 w-full rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1018] px-2 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                      />
                    </div>

                    {/* Placement Side */}
                    <div className="space-y-1">
                      <span className="text-[10.5px] font-semibold text-slate-600 dark:text-[#9CA3B5]">
                        Placement Side
                      </span>
                      <div className="flex items-center gap-1">
                        {(['right', 'left'] as VpvrPlacement[]).map((side) => (
                          <button
                            key={side}
                            type="button"
                            data-testid={`prochart-vpvr-side-${side}`}
                            onClick={() => onUpdateVpvrConfig({ placement: side })}
                            className={`h-7 flex-1 rounded-md text-[11px] font-semibold capitalize transition-colors ${
                              vpvrConfig.placement === side
                                ? 'bg-[#4B7BFF] text-white'
                                : 'border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1018] text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {side}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* VPVR Boolean Toggles */}
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-700 dark:text-[#C8CDDC]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={vpvrConfig.showPocLine}
                        onChange={(e) => onUpdateVpvrConfig({ showPocLine: e.target.checked })}
                        className="rounded border-slate-300 text-[#4B7BFF]"
                      />
                      <span>Show POC Line</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={vpvrConfig.showValueAreaLines}
                        onChange={(e) =>
                          onUpdateVpvrConfig({ showValueAreaLines: e.target.checked })
                        }
                        className="rounded border-slate-300 text-[#4B7BFF]"
                      />
                      <span>Show VAH / VAL Lines</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={vpvrConfig.upDownSplit}
                        onChange={(e) => onUpdateVpvrConfig({ upDownSplit: e.target.checked })}
                        className="rounded border-slate-300 text-[#4B7BFF]"
                      />
                      <span>Up/Down Volume Split</span>
                    </label>
                  </div>
                </div>
              )}

              {indicators.length === 0 && !vpvrConfig.enabled ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.1] p-8 text-center text-xs text-slate-500 dark:text-[#848899]">
                  No indicators added yet. Switch to All Library to add overlays, VPVR, or sub-panes.
                </div>
              ) : (
                indicators.map((ind) => (
                  <div
                    key={ind.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#11141E] p-3"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className="h-3 w-3 rounded-full shrink-0"
                        style={{ backgroundColor: ind.color }}
                      />
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {formatIndicatorLabel(ind)}
                        </div>
                        <div className="text-[10.5px] uppercase text-slate-500 dark:text-[#848899]">
                          {ind.category === 'overlay' ? 'Main Price Overlay' : 'Sub-Pane Indicator'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {ind.kind !== 'VWAP' && ind.kind !== 'VOLUME' && (
                        <label className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-[#9CA3B5]">
                          <span>Len</span>
                          <input
                            type="number"
                            min={2}
                            max={500}
                            value={ind.period}
                            onChange={(e) =>
                              onUpdateIndicator(ind.id, {
                                period: Math.max(
                                  2,
                                  Math.min(500, Number(e.target.value) || ind.period)
                                ),
                              })
                            }
                            className="h-7 w-14 rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1018] px-1.5 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                          />
                        </label>
                      )}

                      {(ind.kind === 'BB' || ind.kind === 'SUPERTREND') && (
                        <label className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-[#9CA3B5]">
                          <span>Mult</span>
                          <input
                            type="number"
                            step="0.5"
                            min={0.5}
                            max={10}
                            value={ind.multiplier ?? (ind.kind === 'BB' ? 2 : 3)}
                            onChange={(e) =>
                              onUpdateIndicator(ind.id, {
                                multiplier: Math.max(
                                  0.5,
                                  Math.min(10, Number(e.target.value) || 2)
                                ),
                              })
                            }
                            className="h-7 w-14 rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0D1018] px-1.5 font-mono text-xs text-slate-900 dark:text-white tabular-nums"
                          />
                        </label>
                      )}

                      <div className="flex items-center gap-1">
                        {COLOR_SWATCHES.slice(0, 6).map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            aria-label={`Set color ${hex}`}
                            onClick={() => onUpdateIndicator(ind.id, { color: hex })}
                            className={`h-4 w-4 rounded-full transition-transform ${
                              ind.color === hex
                                ? 'scale-125 ring-2 ring-slate-900 dark:ring-white'
                                : ''
                            }`}
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => onUpdateIndicator(ind.id, { visible: !ind.visible })}
                        aria-label={ind.visible ? 'Hide indicator' : 'Show indicator'}
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-[#9CA3B5] hover:text-slate-900 dark:hover:text-white"
                      >
                        {ind.visible ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onRemoveIndicator(ind.id)}
                        aria-label="Remove indicator"
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </>
          ) : (
            <>
              {/* Featured Library Row: Volume Profile (VPVR) */}
              {showVpvrInLibrary && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-50/40 dark:bg-[#151823] px-3.5 py-2.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full shrink-0 bg-amber-500" />
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          Volume Profile Visible Range (VPVR)
                        </span>
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-amber-700 dark:text-amber-300">
                          Profile
                        </span>
                        {vpvrConfig.enabled && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                            Active · {vpvrConfig.bins} bins
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-[#848899]">
                        Horizontal Up/Down volume histogram across visible bars with Point of Control (POC) and 70% Value Area (VAH/VAL).
                      </p>
                    </div>

                    <button
                      type="button"
                      data-testid="prochart-add-ind-VPVR"
                      onClick={() => onUpdateVpvrConfig({ enabled: !vpvrConfig.enabled })}
                      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-3 text-xs font-bold transition-colors ${
                        vpvrConfig.enabled
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-[#4B7BFF] text-white hover:bg-[#3A68EC]'
                      }`}
                    >
                      {vpvrConfig.enabled ? (
                        <span>Enabled</span>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" />
                          <span>Enable</span>
                        </>
                      )}
                    </button>
                  </div>

                  {vpvrConfig.enabled && (
                    <div className="flex flex-wrap items-center gap-3 border-t border-amber-500/20 pt-2 text-[11px]">
                      <div className="flex items-center gap-1">
                        <span className="text-slate-500 dark:text-[#848899]">Bins:</span>
                        {([24, 48, 72] as VpvrBinCount[]).map((b) => (
                          <button
                            key={b}
                            type="button"
                            data-testid={`prochart-vpvr-lib-bins-${b}`}
                            onClick={() => onUpdateVpvrConfig({ bins: b })}
                            className={`h-6 rounded px-1.5 font-mono text-[10.5px] font-bold ${
                              vpvrConfig.bins === b
                                ? 'bg-[#4B7BFF] text-white'
                                : 'bg-white dark:bg-[#0D1018] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/[0.1]'
                            }`}
                          >
                            {b}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1">
                        <span className="text-slate-500 dark:text-[#848899]">Side:</span>
                        {(['right', 'left'] as VpvrPlacement[]).map((side) => (
                          <button
                            key={side}
                            type="button"
                            data-testid={`prochart-vpvr-lib-side-${side}`}
                            onClick={() => onUpdateVpvrConfig({ placement: side })}
                            className={`h-6 rounded px-2 text-[10.5px] font-semibold capitalize ${
                              vpvrConfig.placement === side
                                ? 'bg-[#4B7BFF] text-white'
                                : 'bg-white dark:bg-[#0D1018] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/[0.1]'
                            }`}
                          >
                            {side}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => setTab('active')}
                        className="ml-auto text-[11px] font-semibold text-[#4B7BFF] hover:underline"
                      >
                        Full VPVR Settings →
                      </button>
                    </div>
                  )}
                </div>
              )}

              {filteredCatalog.map((entry) => {
                const count = indicators.filter((i) => i.kind === entry.kind).length;
                return (
                  <div
                    key={entry.kind}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#11141E] px-3.5 py-2.5 hover:border-[#4B7BFF]/45 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: entry.defaults.color }}
                        />
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {entry.name}
                        </span>
                        <span className="rounded bg-slate-200/80 dark:bg-white/[0.08] px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-slate-600 dark:text-[#9CA3B5]">
                          {entry.category === 'overlay' ? 'Overlay' : 'Sub-Pane'}
                        </span>
                        {count > 0 && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                            {count} active
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-[#848899]">
                        {entry.description}
                      </p>
                    </div>

                    <button
                      type="button"
                      data-testid={`prochart-add-ind-${entry.kind}`}
                      onClick={() => onAddIndicator(entry)}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#4B7BFF] px-3 text-xs font-bold text-white hover:bg-[#3A68EC] transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </button>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
