import { useState } from 'react';
import {
  BookOpen,
  CandlestickChart,
  Cpu,
  Download,
  FlaskConical,
  Gauge,
  LayoutGrid,
  Newspaper,
  Radar,
  Settings,
  SlidersHorizontal,
  Star,
  Wallet,
  X,
} from 'lucide-react';
import type { NavSection } from '../types/market';
import { ThemeToggleButton } from '../hooks/useTheme';

interface MobileNavProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  onOpenOrderBook: () => void;
  signalsCount: number;
  openPaperCount: number;
  watchlistCount: number;
  newsCount: number;
  arenaRunningCount: number;
  onOpenSettings?: () => void;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
}

export function MobileNav({
  activeSection,
  onSelectSection,
  onOpenOrderBook,
  signalsCount,
  openPaperCount,
  watchlistCount,
  newsCount,
  arenaRunningCount,
  onOpenSettings,
  canInstallApp,
  onInstallApp,
}: MobileNavProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  const tabs: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    badgeColor?: string;
  }> = [
    {
      id: 'radar',
      label: 'Radar',
      icon: Radar,
      badge: signalsCount > 0 ? signalsCount : undefined,
      badgeColor: 'bg-[#F05136] text-white',
    },
    { id: 'chart', label: 'Chart', icon: CandlestickChart },
    { id: 'signals', label: 'Signals', icon: Gauge },
    {
      id: 'paper',
      label: 'Paper',
      icon: FlaskConical,
      badge: openPaperCount > 0 ? openPaperCount : undefined,
      badgeColor: 'bg-emerald-500 text-white',
    },
    {
      id: 'arena',
      label: 'Arena',
      icon: Cpu,
      badge: arenaRunningCount > 0 ? arenaRunningCount : undefined,
      badgeColor: 'bg-[#C65BF7] text-white',
    },
  ];

  const isMoreSection =
    activeSection === 'money' ||
    activeSection === 'news' ||
    activeSection === 'watchlist' ||
    activeSection === 'filters' ||
    activeSection === 'whales' ||
    activeSection === 'imbalance' ||
    activeSection === 'momentum';

  return (
    <>
      {moreOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="More Terminal Modules"
          className="fixed inset-0 z-50 flex flex-col justify-end bg-slate-900/60 dark:bg-black/70 backdrop-blur-sm lg:hidden animate-fade-in"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="rounded-t-3xl border-t border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#13151D] p-5 pb-8 space-y-4 animate-sheet-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 dark:bg-white/15" />
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">More Modules</h3>
              <div className="flex items-center gap-2">
                <ThemeToggleButton />
                <button
                  type="button"
                  onClick={() => setMoreOpen(false)}
                  aria-label="Close More Modules"
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenOrderBook();
                }}
                className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#181B25] p-3.5 text-left hover:border-[#4B7BFF]/40"
              >
                <BookOpen className="h-5 w-5 shrink-0 text-[#4B7BFF]" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">Order Book</div>
                  <div className="text-[11px] text-slate-500 dark:text-[#848899] truncate">
                    Whale walls &amp; depth
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSelectSection('money');
                }}
                className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#181B25] p-3.5 text-left hover:border-[#4B7BFF]/40"
              >
                <Wallet className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">Money Plans</div>
                  <div className="text-[11px] text-slate-500 dark:text-[#848899] truncate">
                    1–5 TP &amp; risk rules
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSelectSection('news');
                }}
                className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#181B25] p-3.5 text-left hover:border-[#4B7BFF]/40"
              >
                <Newspaper className="h-5 w-5 shrink-0 text-[#C65BF7]" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    News &amp; Sentiment
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#848899] truncate">
                    {newsCount} headlines
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSelectSection('watchlist');
                }}
                className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#181B25] p-3.5 text-left hover:border-[#4B7BFF]/40"
              >
                <Star className="h-5 w-5 shrink-0 text-amber-500" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">Watchlist</div>
                  <div className="text-[11px] text-slate-500 dark:text-[#848899] truncate">
                    {watchlistCount} pinned pairs
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSelectSection('filters');
                }}
                className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#181B25] p-3.5 text-left hover:border-[#4B7BFF]/40"
              >
                <SlidersHorizontal className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-300" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Scanner Filters
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#848899] truncate">
                    Thresholds &amp; alerts
                  </div>
                </div>
              </button>

              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenSettings();
                  }}
                  className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#181B25] p-3.5 text-left hover:border-[#4B7BFF]/40"
                >
                  <Settings className="h-5 w-5 shrink-0 text-[#4B7BFF]" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      Account &amp; API
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#848899] truncate">
                      Binance keys &amp; prefs
                    </div>
                  </div>
                </button>
              )}
            </div>

            {canInstallApp && onInstallApp && (
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onInstallApp();
                }}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#4B7BFF] px-4 py-3 text-xs font-bold text-white shadow-sm"
              >
                <Download className="h-4 w-4" />
                <span>Install DepthFlow App</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 dark:border-white/[0.08] bg-white/95 dark:bg-[#0D0F14]/95 px-1.5 pt-1 pb-safe backdrop-blur-xl lg:hidden"
      >
        <div className="grid grid-cols-6 gap-0.5">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectSection(tab.id)}
                className={`relative flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 transition-colors ${
                  active
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-500 dark:text-[#7D8294] hover:text-slate-900 dark:hover:text-[#D5D9E6]'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 h-[2.5px] w-6 rounded-full bg-[#4B7BFF]"
                  />
                )}
                <span className="relative">
                  <Icon className={`h-[19px] w-[19px] ${active ? 'text-[#4B7BFF] dark:text-[#6B93FF]' : ''}`} />
                  {tab.badge !== undefined && (
                    <span
                      className={`absolute -right-2.5 -top-1.5 rounded-full px-1.5 py-0.2 font-mono text-[9px] font-bold leading-tight tabular-nums ${tab.badgeColor}`}
                    >
                      {tab.badge > 99 ? '99+' : tab.badge}
                    </span>
                  )}
                </span>
                <span className="text-[10.5px] font-semibold leading-none">{tab.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className={`relative flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 transition-colors ${
              isMoreSection || moreOpen
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-[#7D8294] hover:text-slate-900 dark:hover:text-[#D5D9E6]'
            }`}
          >
            <span className="relative">
              <LayoutGrid className="h-[19px] w-[19px]" />
            </span>
            <span className="text-[10.5px] font-semibold leading-none">More</span>
          </button>
        </div>
      </nav>
    </>
  );
}
