import {
  Activity,
  ArrowRight,
  CandlestickChart,
  Cpu,
  Download,
  FlaskConical,
  Laptop,
  Lock,
  Radar,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Waves,
  Zap,
} from 'lucide-react';
import type { AuthUser } from '../services/apiClient';
import { ThemeToggleButton } from '../hooks/useTheme';
import { CoinIcon } from './CoinIcon';

interface LandingPageProps {
  user: AuthUser | null;
  canInstallApp: boolean;
  onOpenTerminal: () => void;
  onNavigateAuth: (mode: 'login' | 'register') => void;
  onInstallApp: () => void;
}

export function LandingPage({
  user,
  canInstallApp,
  onOpenTerminal,
  onNavigateAuth,
  onInstallApp,
}: LandingPageProps) {
  const features = [
    {
      icon: Waves,
      badge: 'MICROSTRUCTURE',
      title: 'Live Order Book & Whale Wall Scanner',
      desc: 'Track top-20 depth pressure, spoofing persistence timers, 60-second momentum spikes, and live @aggTrade taker CVD across 700+ USDT pairs.',
      accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/12 border-emerald-500/30',
    },
    {
      icon: CandlestickChart,
      badge: 'DUAL ENGINE',
      title: 'Pro TradingView & Fast Terminal Charts',
      desc: 'Switch seamlessly between TradingView Pro embeds and ultra-fast Lightweight-Charts v5 with client-side EMA, VWAP, Bollinger, RSI, MACD, and Whale Wall lines.',
      accent: 'text-blue-600 dark:text-[#89A9FF] bg-blue-500/12 border-blue-500/35',
    },
    {
      icon: FlaskConical,
      badge: 'STRICT ISOLATION',
      title: 'Dual-Wallet Spot & USD-M Futures Paper Lab',
      desc: '100% isolated Spot (1x cash, no shorting, 0.10% fee) and USD-M Futures (1x–125x, MMR liquidation, Post-Only, Scaled Rungs & Trailing Stops) simulation.',
      accent: 'text-purple-700 dark:text-[#E5B3FF] bg-purple-500/12 border-purple-500/35',
    },
    {
      icon: Cpu,
      badge: 'UNLIMITED SLOTS',
      title: 'Unlimited Strategy Arena (Spot & Futures)',
      desc: 'Build, import/export JSON, categorize Spot vs. Futures, and run unlimited quantitative rule engines concurrently with deduplicated kline queues.',
      accent: 'text-orange-700 dark:text-[#FFB08C] bg-orange-500/12 border-orange-500/35',
    },
    {
      icon: ShieldCheck,
      badge: '1–5 TP AUTOMATION',
      title: 'Full-Control Automated Money Plans',
      desc: 'Configure custom 1–5 Take Profit ladders, automated Stop-Loss shifts (Breakeven, Fee Buffer, Prev TP, Trailing), compounding vs. fixed-$ risk, and streak guardrails.',
      accent: 'text-sky-700 dark:text-sky-300 bg-sky-500/12 border-sky-500/30',
    },
    {
      icon: Lock,
      badge: 'ZERO-TRUST VAULT',
      title: 'Server-Signed Manual Binance Execution',
      desc: 'Connect Testnet or Live keys encrypted with AES-256-GCM on Cloudflare Workers. Zero auto-live bots—every real order requires explicit manual confirmation.',
      accent: 'text-amber-700 dark:text-amber-300 bg-amber-500/12 border-amber-500/35',
    },
  ];

  return (
    <div className="min-h-[100dvh] bg-[#F5F7FB] dark:bg-[#0B0C0E] text-slate-900 dark:text-[#F5F6FA] selection:bg-[#4B7BFF]/30">
      {/* Ambient background glow */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-48 left-1/2 h-[520px] w-[880px] -translate-x-1/2 rounded-full bg-[#4B7BFF]/10 dark:bg-[#4B7BFF]/12 blur-[140px]" />
        <div className="absolute top-[38%] -right-32 h-[420px] w-[520px] rounded-full bg-[#C65BF7]/8 dark:bg-[#C65BF7]/10 blur-[140px]" />
      </div>

      {/* Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-white/[0.06] bg-white/90 dark:bg-[#0B0C0E]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#4B7BFF] to-[#3358D4] shadow-sm">
              <Radar className="h-4 w-4 text-white" />
            </span>
            <span className="text-[15px] font-extrabold tracking-wider text-slate-900 dark:text-white">
              DEPTHFLOW
            </span>
            <span className="hidden sm:inline-flex rounded-md border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
              v1.0 TERMINAL
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-xs font-semibold text-slate-600 dark:text-[#9CA2B4]">
            <a href="#features" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              Modules
            </a>
            <a href="#platforms" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              Install App
            </a>
            <a href="#security" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              Zero-Trust Security
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggleButton compact />

            {canInstallApp && (
              <button
                type="button"
                onClick={onInstallApp}
                className="hidden sm:inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.09]"
              >
                <Download className="h-3.5 w-3.5 text-[#4B7BFF]" />
                <span>Install App</span>
              </button>
            )}

            {user ? (
              <button
                type="button"
                onClick={onOpenTerminal}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#4B7BFF] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#3B6BEF]"
              >
                <span>Open Terminal</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateAuth('login')}
                  className="min-h-[42px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.09]"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateAuth('register')}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#3B6BEF]"
                >
                  <span>Create Free Account</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main className="relative z-10 mx-auto max-w-7xl px-4 pt-12 pb-20 sm:px-6 sm:pt-16 space-y-24">
        <section className="grid grid-cols-1 lg:grid-cols-12 items-center gap-10">
          <div className="lg:col-span-6 space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/35 bg-blue-500/10 dark:bg-[#4B7BFF]/12 px-3.5 py-1.5 text-xs font-semibold text-blue-700 dark:text-[#B4CAFF]">
              <Sparkles className="h-3.5 w-3.5 text-[#4B7BFF]" />
              <span>Binance Spot (1x) &amp; USD-M Perpetual Microstructure Terminal</span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.12]">
              Institutional Order Book Radar,{' '}
              <span className="bg-gradient-to-r from-[#2563EB] via-[#7C3AED] to-[#C026D3] dark:from-[#6B9BFF] dark:via-[#9E7BFF] dark:to-[#E063FF] bg-clip-text text-transparent">
                Strategy Arena
              </span>{' '}
              &amp; Precision Execution.
            </h1>

            <p className="text-sm sm:text-base text-slate-600 dark:text-[#9CA2B4] leading-relaxed max-w-xl">
              Scan 700+ live Binance Spot and USD-M Futures pairs in real time. Detect resting Whale Walls, validate setups in an isolated Dual-Wallet Paper Lab, run unlimited custom StrategyConfig v1.0 engines with 1–5 TP Money Plans, and execute manual Testnet or Live orders.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {user ? (
                <button
                  type="button"
                  onClick={onOpenTerminal}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[#4B7BFF] px-6 py-3 text-sm font-bold text-white shadow-md hover:bg-[#3B6BEF] transition-transform hover:-translate-y-0.5"
                >
                  <span>Open Live Terminal ({user.name})</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigateAuth('register')}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[#4B7BFF] px-6 py-3 text-sm font-bold text-white shadow-md hover:bg-[#3B6BEF] transition-transform hover:-translate-y-0.5"
                  >
                    <span>Create Free Account</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigateAuth('login')}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-white/[0.04] px-6 py-3 text-sm font-bold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.09]"
                  >
                    <span>Sign In</span>
                  </button>
                </>
              )}

              <a
                href="#features"
                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-5 py-3 text-xs font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/20"
              >
                <Zap className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Explore 6 Core Modules</span>
              </a>
            </div>

            <div className="grid grid-cols-3 gap-4 pt-4 border-t border-slate-200 dark:border-white/[0.06] font-mono tabular-nums">
              <div>
                <div className="text-xl font-bold text-slate-900 dark:text-white">100ms</div>
                <div className="font-sans text-xs text-slate-500 dark:text-[#7D8294]">
                  Depth20 + CVD Stream
                </div>
              </div>
              <div>
                <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400">100%</div>
                <div className="font-sans text-xs text-slate-500 dark:text-[#7D8294]">
                  Spot / Futures Isolation
                </div>
              </div>
              <div>
                <div className="text-xl font-bold text-blue-700 dark:text-[#B4CAFF]">AES-256</div>
                <div className="font-sans text-xs text-slate-500 dark:text-[#7D8294]">
                  GCM Server Key Vault
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Live-Feel Terminal Preview Mockup */}
          <div className="lg:col-span-6">
            <div className="glass-surface overflow-hidden rounded-3xl border border-slate-200 dark:border-white/[0.1] p-4 sm:p-5 space-y-4 shadow-xl">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/[0.06] pb-3">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-500/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
                  <span className="ml-2 font-mono text-xs font-semibold text-slate-500 dark:text-[#9CA2B4]">
                    depthflow://terminal/radar
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  LIVE BINANCE WS
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2.5 font-mono tabular-nums">
                <div className="hero-card-coral rounded-2xl p-3.5 text-white">
                  <div className="text-[10px] font-sans font-semibold opacity-90">Active Signals</div>
                  <div className="mt-1 text-2xl font-bold">48</div>
                  <div className="mt-0.5 text-[10px] opacity-85">31 Bull · 17 Bear</div>
                </div>
                <div className="hero-card-violet rounded-2xl p-3.5 text-white">
                  <div className="text-[10px] font-sans font-semibold opacity-90">Whale Walls</div>
                  <div className="mt-1 text-2xl font-bold">12.4x</div>
                  <div className="mt-0.5 text-[10px] opacity-85">BTC 74% Bid Depth</div>
                </div>
                <div className="hero-card-cobalt rounded-2xl p-3.5 text-white">
                  <div className="text-[10px] font-sans font-semibold opacity-90">Arena v1.0</div>
                  <div className="mt-1 text-2xl font-bold">&infin; Slots</div>
                  <div className="mt-0.5 text-[10px] opacity-85">Spot &amp; Perp Isolated</div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0F1117] p-3.5 space-y-2.5 font-mono text-xs tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-sans font-bold text-slate-900 dark:text-white">
                    <CoinIcon symbol="BTCUSDT" size={22} />
                    <span>
                      BTC/USDT <span className="text-blue-600 dark:text-[#89A9FF]">USD-M Perp</span>
                    </span>
                  </span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                    $96,420.50 (+2.84%)
                  </span>
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-rose-500/30">
                  <div className="h-full w-[72%] rounded-l-full bg-emerald-500" />
                </div>

                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    Bids 72.0% ($418.4K)
                  </span>
                  <span className="text-rose-600 dark:text-rose-400 font-semibold">
                    ($162.7K) 28.0% Asks
                  </span>
                </div>

                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
                    <span className="font-bold text-emerald-700 dark:text-emerald-300">
                      WHALE BID WALL @ $96,400.00
                    </span>
                    <span className="text-slate-900 dark:text-white font-semibold">
                      $245.8K · 11.2x avg
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-2">
                    <span className="font-bold text-blue-700 dark:text-[#A8C2FF]">
                      SCALP LONG · 10x ISOLATED
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                      TP1–TP5 Armed · Liq Safe
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Core Feature Showcase */}
        <section id="features" className="space-y-8">
          <div className="text-center max-w-2xl mx-auto space-y-2">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
              Complete Quantitative Workflow in One Institutional Terminal
            </h2>
            <p className="text-sm text-slate-600 dark:text-[#848899]">
              Every module strictly isolates Binance Spot (1x cash) from USD-M Perpetual Futures (leverage, margin, and MMR liquidation).
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {features.map((f) => {
              const Icon = f.icon;
              return (
                <article
                  key={f.title}
                  className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.07] p-6 space-y-3.5 transition-transform duration-200 hover:-translate-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className={`flex h-10 w-10 items-center justify-center rounded-xl border ${f.accent}`}>
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="font-mono text-[10px] font-bold tracking-wider text-slate-500 dark:text-[#848899]">
                      {f.badge}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">{f.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-[#9CA2B4] leading-relaxed">{f.desc}</p>
                </article>
              );
            })}
          </div>
        </section>

        {/* Cross-Platform Install Preview */}
        <section
          id="platforms"
          className="glass-surface rounded-3xl border border-slate-200 dark:border-white/[0.08] p-6 sm:p-10"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 items-center gap-8">
            <div className="lg:col-span-7 space-y-4">
              <span className="rounded-lg border border-blue-500/35 bg-blue-500/12 px-2.5 py-1 font-mono text-[10.5px] font-bold text-blue-700 dark:text-[#A5C0FF]">
                INSTALLABLE PWA · WEB · PC · ANDROID · IPHONE
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
                Run DepthFlow as a Standalone App Everywhere
              </h2>
              <p className="text-sm text-slate-600 dark:text-[#9CA2B4] leading-relaxed">
                Install directly from your browser onto Windows/Mac desktops, Android devices, and iOS Home Screens. Features full safe-area inset adaptation, Light &amp; Dark theme sync, and strict NetworkOnly guards so live order books are never stale.
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={onInstallApp}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#4B7BFF] px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#3B6BEF]"
                >
                  <Download className="h-4 w-4" />
                  <span>Install on This Device</span>
                </button>
                <button
                  type="button"
                  onClick={() => (user ? onOpenTerminal() : onNavigateAuth('register'))}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-slate-300 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-5 py-2.5 text-xs font-bold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.09]"
                >
                  <span>{user ? 'Open Web Terminal' : 'Launch in Web Browser'}</span>
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#11131B] p-4 space-y-2">
                <Laptop className="h-5 w-5 text-[#4B7BFF]" />
                <div className="font-bold text-slate-900 dark:text-white">Windows &amp; macOS</div>
                <p className="text-[11px] text-slate-600 dark:text-[#848899]">
                  One-click Chrome / Edge desktop app window with multi-monitor chart focus mode.
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#11131B] p-4 space-y-2">
                <Smartphone className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <div className="font-bold text-slate-900 dark:text-white">Android &amp; iPhone</div>
                <p className="text-[11px] text-slate-600 dark:text-[#848899]">
                  Touch-first 48px navigation bar, slide-up Order Book drawer &amp; iOS Home Screen support.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Security & Non-Custodial Disclaimer Strip */}
        <section
          id="security"
          className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 sm:p-6 space-y-2"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
            <Activity className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <span>Non-Custodial Architecture &amp; Risk Disclosure</span>
          </div>
          <p className="text-xs text-slate-700 dark:text-[#C8CDDC] leading-relaxed">
            DepthFlow never holds user funds and never executes automated live orders. Optional Binance API keys are encrypted at rest via Web Crypto <strong>AES-256-GCM</strong> inside Cloudflare Workers, secrets are never returned to the browser, and every live order requires explicit manual review and confirmation. Cryptocurrency trading—especially leveraged USD-M Futures—carries substantial risk; always validate setups in Paper Lab or Binance Testnet first.
          </p>
        </section>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#090A0D] py-8 px-4 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-[#6E7488]">
          <div className="flex items-center gap-2">
            <Radar className="h-4 w-4 text-[#4B7BFF]" />
            <span className="font-bold text-slate-800 dark:text-[#C8CDDC]">DEPTHFLOW</span>
            <span>· Real-Time Binance Market &amp; Order Book Scanner</span>
          </div>
          <div>Spot &amp; USD-M Futures Isolated · Cloudflare Pages + D1 Ready</div>
        </div>
      </footer>
    </div>
  );
}
