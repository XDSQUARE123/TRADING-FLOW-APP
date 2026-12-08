import {
  Activity,
  CandlestickChart,
  Cpu,
  Download,
  Flame,
  FlaskConical,
  Gauge,
  Newspaper,
  Radar,
  RefreshCw,
  Scale,
  Settings,
  SlidersHorizontal,
  Star,
  UserCheck,
  Volume2,
  VolumeX,
  Wallet,
  Waves,
} from 'lucide-react';
import type { ConnectionStatus, MarketMode, NavSection, SignalVerdict } from '../types/market';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  signalsCount: number;
  whalesCount: number;
  imbalanceCount: number;
  watchlistCount: number;
  openPaperCount: number;
  activePlanCode: string;
  newsCount: number;
  arenaRunningCount: number;
  taVerdict?: SignalVerdict | null;
  connectionStatus: ConnectionStatus;
  activeEndpointLabel: string;
  marketMode: MarketMode;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onForceReconnect: () => void;
  userEmail?: string | null;
  userName?: string | null;
  onOpenSettings?: () => void;
  onOpenAuth?: () => void;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
  onNavigateLanding?: () => void;
}

export function Sidebar({
  activeSection,
  onSelectSection,
  signalsCount,
  whalesCount,
  imbalanceCount,
  watchlistCount,
  openPaperCount,
  activePlanCode,
  newsCount,
  arenaRunningCount,
  taVerdict,
  connectionStatus,
  activeEndpointLabel,
  soundEnabled,
  onToggleSound,
  onForceReconnect,
  userEmail,
  userName,
  onOpenSettings,
  onOpenAuth,
  canInstallApp,
  onInstallApp,
  onNavigateLanding,
}: SidebarProps) {
  const primaryItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
    badgeClass?: string;
  }> = [
    {
      id: 'radar',
      label: 'Opportunity Radar',
      icon: Radar,
      badge: signalsCount > 0 ? signalsCount : undefined,
      badgeClass: 'bg-[#F05136] text-white',
    },
    {
      id: 'chart',
      label: 'Pro Chart',
      icon: CandlestickChart,
    },
    {
      id: 'signals',
      label: 'Signals & TA',
      icon: Gauge,
      badge: taVerdict
        ? taVerdict === 'STRONG BUY'
          ? 'S.BUY'
          : taVerdict === 'STRONG SELL'
            ? 'S.SELL'
            : taVerdict
        : undefined,
      badgeClass:
        taVerdict && taVerdict.includes('BUY')
          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
          : taVerdict && taVerdict.includes('SELL')
            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
            : 'bg-slate-200/80 dark:bg-white/[0.08] text-slate-700 dark:text-[#C8CDDC]',
    },
    {
      id: 'paper',
      label: 'Paper Lab',
      icon: FlaskConical,
      badge: openPaperCount > 0 ? openPaperCount : undefined,
      badgeClass:
        'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
    },
    {
      id: 'money',
      label: 'Money Plans',
      icon: Wallet,
      badge: activePlanCode,
      badgeClass: 'bg-blue-500/12 dark:bg-[#4B7BFF]/20 text-blue-700 dark:text-[#9EB8FF] border border-blue-500/30',
    },
    {
      id: 'arena',
      label: 'Strategy Arena',
      icon: Cpu,
      badge: arenaRunningCount > 0 ? `${arenaRunningCount} Live` : undefined,
      badgeClass: 'bg-purple-500/15 text-purple-700 dark:text-[#E5B3FF] border border-purple-500/35',
    },
    {
      id: 'news',
      label: 'News & Sentiment',
      icon: Newspaper,
      badge: newsCount > 0 ? newsCount : undefined,
      badgeClass: 'bg-blue-500/12 dark:bg-[#4B7BFF]/20 text-blue-700 dark:text-[#9EB8FF]',
    },
  ];

  const scannerItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    badgeClass?: string;
  }> = [
    { id: 'momentum', label: 'Momentum Spikes', icon: Flame },
    {
      id: 'whales',
      label: 'Whale Walls',
      icon: Waves,
      badge: whalesCount > 0 ? whalesCount : undefined,
      badgeClass: 'bg-[#F05136] text-white',
    },
    {
      id: 'imbalance',
      label: 'Book Imbalance',
      icon: Scale,
      badge: imbalanceCount > 0 ? imbalanceCount : undefined,
      badgeClass: 'bg-[#F05136] text-white',
    },
    {
      id: 'watchlist',
      label: 'Watchlist',
      icon: Star,
      badge: watchlistCount,
      badgeClass: 'bg-slate-200 dark:bg-white/[0.08] text-slate-700 dark:text-[#C8CDDC]',
    },
    { id: 'filters', label: 'Scanner Filters', icon: SlidersHorizontal },
  ];

  const dotColor =
    connectionStatus === 'live'
      ? 'bg-emerald-500'
      : connectionStatus === 'fallback'
        ? 'bg-amber-500'
        : 'bg-sky-500 animate-pulse';

  return (
    <aside
      aria-label="Primary Terminal Navigation"
      className="hidden lg:flex w-[244px] shrink-0 flex-col justify-between border-r border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#0E1015] p-4 select-none"
    >
      <div className="space-y-5 overflow-y-auto pr-0.5">
        {/* Brand Logo */}
        <div className="flex items-center justify-between px-2 pt-1">
          <button
            type="button"
            onClick={onNavigateLanding}
            className="flex items-center gap-2.5 text-left group focus:outline-none"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#4B7BFF] to-[#3358D4] shadow-sm">
              <Radar className="h-4 w-4 text-white" />
            </span>
            <span className="text-[15px] font-extrabold tracking-wider text-slate-900 dark:text-white group-hover:text-[#4B7BFF] dark:group-hover:text-[#9EB8FF] transition-colors">
              DEPTHFLOW
            </span>
          </button>
        </div>

        {/* Main Terminal Modules */}
        <nav className="space-y-1">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`relative flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold transition-all ${
                  active
                    ? 'bg-blue-500/10 dark:bg-white/[0.07] text-blue-700 dark:text-white'
                    : 'text-slate-600 dark:text-[#8B90A2] hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#E2E6F2]'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0 top-2 bottom-2 w-[3px] rounded-l-full bg-[#4B7BFF]"
                  />
                )}
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#4B7BFF] dark:text-[#6B93FF]' : ''}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                      item.badgeClass ?? 'bg-slate-200 dark:bg-white/[0.08] text-slate-800 dark:text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 dark:border-white/[0.06] pt-3 space-y-1">
          <div className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-[#5F6477]">
            Microstructure Lenses
          </div>
          {scannerItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12.5px] font-medium transition-colors ${
                  active
                    ? 'bg-blue-500/10 dark:bg-white/[0.07] text-blue-700 dark:text-white font-semibold'
                    : 'text-slate-600 dark:text-[#848899] hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-[#D5D9E6]'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                      item.badgeClass ?? 'bg-slate-200 dark:bg-white/[0.08] text-slate-800 dark:text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Telemetry + Account & Install Controls */}
      <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-white/[0.06]">
        {canInstallApp && onInstallApp && (
          <button
            type="button"
            onClick={onInstallApp}
            className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-blue-500/35 bg-blue-500/12 dark:bg-[#4B7BFF]/15 px-3 py-2 text-xs font-semibold text-blue-700 dark:text-[#B4CAFF] hover:bg-blue-500/20 transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Install App (PC / Mobile)</span>
          </button>
        )}

        {onOpenSettings && userEmail ? (
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#141720] px-3 py-2 text-left text-xs hover:border-slate-300 dark:hover:border-white/[0.15]"
          >
            <span className="flex items-center gap-2 min-w-0">
              <UserCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="truncate font-semibold text-slate-900 dark:text-white">
                {userName || userEmail}
              </span>
            </span>
            <Settings className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-[#848899]" />
          </button>
        ) : onOpenAuth ? (
          <button
            type="button"
            onClick={onOpenAuth}
            className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.09] hover:text-slate-900 dark:hover:text-white"
          >
            <span>Sign In / Connect API</span>
            <Settings className="h-3.5 w-3.5 text-slate-500 dark:text-[#848899]" />
          </button>
        ) : null}

        {/* Live Stream Card */}
        <div className="rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#13151C] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-semibold text-slate-600 dark:text-[#9CA2B4]">
              <Activity className="h-3.5 w-3.5 text-[#4B7BFF]" />
              <span>Stream Status</span>
            </span>
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${dotColor}`} />
              <button
                type="button"
                onClick={onForceReconnect}
                aria-label="Reconnect Binance stream"
                title="Reconnect stream"
                className="text-slate-500 dark:text-[#7D8294] hover:text-slate-900 dark:hover:text-white"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {activeEndpointLabel}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#6E7488] leading-snug mt-0.5">
              Isolated public WebSocket telemetry.
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleSound}
            className={`flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
              soundEnabled
                ? 'border-blue-500/45 bg-blue-500/15 dark:bg-[#4B7BFF]/20 text-blue-800 dark:text-white'
                : 'border-slate-200 dark:border-white/[0.07] bg-white dark:bg-white/[0.03] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span>{soundEnabled ? 'Audio Alerts Active' : 'Enable Audio Alerts'}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
