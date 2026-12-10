import { Bell, BellOff, BookOpen, Bot, Download, Search, Settings, User, X } from 'lucide-react';
import type { ConnectionStatus, MarketMode } from '../types/market';
import { formatPrice, stripUsdt } from '../utils/format';
import { ThemeToggleButton } from '../hooks/useTheme';
import { CoinIcon } from './CoinIcon';

interface TopBarProps {
  selectedSymbol?: string;
  selectedPrice?: number;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  marketMode: MarketMode;
  onMarketModeChange: (mode: MarketMode) => void;
  connectionStatus: ConnectionStatus;
  pairsScanned: number;
  soundEnabled: boolean;
  onToggleSound: () => void;
  userName?: string | null;
  userEmail?: string | null;
  isTestnet?: boolean | null;
  hasBinanceKeys?: boolean;
  onOpenSettings?: () => void;
  onOpenAuth?: () => void;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
  onOpenOrderBook?: () => void;
  onOpenAiAgent?: () => void;
  aiAgentActive?: boolean;
}

export function TopBar({
  selectedSymbol = 'BTCUSDT',
  selectedPrice = 0,
  searchQuery,
  onSearchChange,
  marketMode,
  onMarketModeChange,
  connectionStatus,
  pairsScanned,
  soundEnabled,
  onToggleSound,
  userName,
  userEmail,
  isTestnet,
  hasBinanceKeys,
  onOpenSettings,
  onOpenAuth,
  canInstallApp,
  onInstallApp,
  onOpenOrderBook,
  onOpenAiAgent,
  aiAgentActive = false,
}: TopBarProps) {
  const statusBadge =
    connectionStatus === 'live'
      ? { label: 'LIVE', dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300' }
      : connectionStatus === 'reconnecting'
        ? {
            label: 'RECONNECTING',
            dot: 'bg-amber-500 animate-pulse',
            text: 'text-amber-700 dark:text-amber-300',
          }
        : connectionStatus === 'fallback'
          ? { label: 'FALLBACK', dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300' }
          : {
              label: 'CONNECTING',
              dot: 'bg-sky-500 animate-pulse',
              text: 'text-sky-700 dark:text-sky-300',
            };

  const activeBase = stripUsdt(selectedSymbol);

  return (
    <header className="hidden lg:flex h-[72px] shrink-0 items-center justify-between gap-2.5 border-b border-slate-200 dark:border-white/[0.06] bg-white/95 dark:bg-[#0B0C0E]/90 px-4 xl:px-5 backdrop-blur-md">
      {/* Search Bar + Active Selected Coin Pill */}
      <div className="flex items-center gap-2.5 flex-1 min-w-[165px]">
        <div className="relative flex-1 min-w-[165px] max-w-[290px] 2xl:max-w-[360px]">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-[#6F7486]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search USDT pairs (BTC, SOL, PEPE)..."
            aria-label="Search USDT pairs"
            className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#15171E] pl-10 pr-9 text-[13.5px] text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#6F7486] transition-colors focus:border-[#4B7BFF]/60 focus:bg-white dark:focus:bg-[#181B24] focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 dark:text-[#7D8294] hover:bg-slate-200/70 dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Active Coin Ticker Chip */}
        <div className="hidden 2xl:inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#14161E] px-3 py-1.5 font-mono text-xs tabular-nums shrink-0">
          <CoinIcon symbol={selectedSymbol} size={20} />
          <span className="font-bold text-slate-900 dark:text-white">{activeBase}/USDT</span>
          {selectedPrice > 0 && (
            <span className="text-blue-700 dark:text-[#9EB8FF] font-semibold">
              ${formatPrice(selectedPrice)}
            </span>
          )}
        </div>
      </div>

      {/* Right Controls: Market Mode Switcher + Live Telemetry + Theme Toggle + Bell + User */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Market Mode Switcher */}
        <div
          role="tablist"
          aria-label="Binance Market Mode"
          className="relative grid grid-cols-2 items-center rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#14161D] p-1"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-lg bg-gradient-to-b from-[#5584FF] to-[#3E67E6] shadow-sm transition-transform duration-200 ease-out ${
              marketMode === 'futures' ? 'translate-x-full' : 'translate-x-0'
            }`}
          />
          {(
            [
              { id: 'spot', shortLabel: 'Spot', label: 'Binance Spot' },
              { id: 'futures', shortLabel: 'USD-M', label: 'USD-M Futures' },
            ] as const
          ).map((tab) => {
            const active = marketMode === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => onMarketModeChange(tab.id)}
                className={`relative z-10 rounded-lg px-2.5 xl:px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4B7BFF] ${
                  active ? 'text-white' : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-[#D1D5E0]'
                }`}
              >
                <span className="xl:hidden">{tab.shortLabel}</span>
                <span className="hidden xl:inline">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Live Telemetry Metadata */}
        <div className="hidden xl:flex items-center gap-1.5 text-xs text-slate-500 dark:text-[#8D92A5] whitespace-nowrap">
          <span className="flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${statusBadge.dot}`} />
            <span className={`font-semibold tracking-wide ${statusBadge.text}`}>
              {statusBadge.label}
            </span>
          </span>
          <span aria-hidden="true" className="hidden 2xl:inline text-slate-300 dark:text-white/15">
            ·
          </span>
          <span className="hidden 2xl:inline font-mono tabular-nums text-slate-800 dark:text-[#C9CEDD]">
            {pairsScanned}{' '}
            <span className="font-sans text-slate-500 dark:text-[#7D8294]">pairs</span>
          </span>
        </div>

        {onOpenOrderBook && (
          <button
            type="button"
            onClick={onOpenOrderBook}
            aria-label="Open Order Book Inspector"
            title="Order Book & Whale Walls"
            className="flex min-[1360px]:hidden h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#15171E] text-slate-600 dark:text-[#8B90A2] hover:bg-slate-100 dark:hover:bg-[#1B1E28] hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <BookOpen className="h-[17px] w-[17px]" />
          </button>
        )}

        {/* Light / Dark Theme Toggle */}
        <ThemeToggleButton compact />

        {/* Audio Alert Bell Button */}
        {onOpenAiAgent && (
          <button
            type="button"
            onClick={onOpenAiAgent}
            data-testid="topbar-ai-agent-btn"
            className="relative inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#15171E] px-2.5 sm:px-3 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:border-[#4B7BFF]/45 hover:text-[#4B7BFF] transition-colors"
            title="Gemini AI Quant Agent"
          >
            <Bot className="h-4 w-4 text-[#4B7BFF]" />
            <span className="hidden md:inline">AI Agent</span>
            {aiAgentActive && (
              <span className="h-2 w-2 rounded-full bg-emerald-500" aria-label="AI Agent Active" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onToggleSound}
          aria-label={soundEnabled ? 'Mute audio signal alerts' : 'Enable audio signal alerts'}
          aria-pressed={soundEnabled}
          className={`relative flex h-10 w-10 items-center justify-center rounded-xl border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4B7BFF] ${
            soundEnabled
              ? 'border-blue-500/45 bg-blue-500/12 dark:bg-[#4B7BFF]/15 text-blue-700 dark:text-white'
              : 'border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#15171E] text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1B1E28]'
          }`}
          title={soundEnabled ? 'Audio alerts enabled' : 'Audio alerts muted'}
        >
          {soundEnabled ? <Bell className="h-[17px] w-[17px]" /> : <BellOff className="h-[17px] w-[17px]" />}
          {soundEnabled && (
            <span className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-[#4B7BFF]" />
          )}
        </button>

        {canInstallApp && onInstallApp && (
          <button
            type="button"
            onClick={onInstallApp}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-blue-500/40 bg-blue-500/12 dark:bg-[#4B7BFF]/15 px-3 text-xs font-semibold text-blue-700 dark:text-[#B4CAFF] hover:bg-blue-500/20 transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Install</span>
          </button>
        )}

        {userEmail && onOpenSettings ? (
          <button
            type="button"
            onClick={onOpenSettings}
            data-testid="topbar-user-settings-btn"
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#15171E] pl-2.5 pr-3 text-xs font-semibold text-slate-900 dark:text-white hover:border-slate-300 dark:hover:border-white/[0.18] hover:bg-slate-100 dark:hover:bg-[#1B1E28] transition-colors"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-gradient-to-br from-[#4B7BFF] to-[#C65BF7] text-[11px] font-bold text-white">
              {(userName || userEmail)[0]?.toUpperCase()}
            </span>
            <span className="hidden 2xl:inline max-w-[100px] truncate">
              {userName || userEmail.split('@')[0]}
            </span>
            {hasBinanceKeys && (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                  isTestnet
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-rose-500/20 text-rose-700 dark:text-rose-200'
                }`}
              >
                {isTestnet ? 'TESTNET' : 'MAINNET'}
              </span>
            )}
            <Settings className="h-3.5 w-3.5 text-slate-500 dark:text-[#848899]" />
          </button>
        ) : onOpenAuth ? (
          <button
            type="button"
            onClick={onOpenAuth}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-3.5 text-xs font-bold text-white shadow-sm hover:bg-[#3B6BEF] transition-colors"
          >
            <User className="h-3.5 w-3.5" />
            <span>Sign In</span>
          </button>
        ) : null}
      </div>
    </header>
  );
}
