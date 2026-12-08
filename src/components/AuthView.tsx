import { useState } from 'react';
import { ArrowLeft, Lock, Mail, Radar, ShieldCheck, User } from 'lucide-react';
import { apiLogin, apiRegister } from '../services/apiClient';
import { ThemeToggleButton } from '../hooks/useTheme';

interface AuthViewProps {
  initialMode: 'login' | 'register';
  onSuccess: () => Promise<void>;
  onNavigateMode: (mode: 'login' | 'register') => void;
  onBackToLanding: () => void;
}

export function AuthView({
  initialMode,
  onSuccess,
  onNavigateMode,
  onBackToLanding,
}: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError(null);
    onNavigateMode(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (mode === 'register' && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res =
        mode === 'register'
          ? await apiRegister({ name: name.trim() || email.split('@')[0], email, password })
          : await apiLogin({ email, password });

      if (!res.ok) {
        setError(res.error || 'Authentication failed. Please check your credentials.');
        return;
      }
      await onSuccess();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-[100dvh] flex-col justify-center bg-[#F5F7FB] dark:bg-[#0B0C0E] px-4 py-10 text-slate-900 dark:text-[#F5F6FA]">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-40 left-1/2 h-[420px] w-[620px] -translate-x-1/2 rounded-full bg-[#4B7BFF]/10 dark:bg-[#4B7BFF]/12 blur-[120px]" />
        <div className="absolute bottom-0 right-1/4 h-[340px] w-[480px] rounded-full bg-[#C65BF7]/8 dark:bg-[#C65BF7]/10 blur-[120px]" />
      </div>

      <div className="relative z-10 mx-auto w-full max-w-md space-y-6">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBackToLanding}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.03] px-3.5 py-2 text-xs font-semibold text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to DepthFlow</span>
          </button>

          <ThemeToggleButton compact />
        </div>

        <div className="glass-surface rounded-3xl border border-slate-200 dark:border-white/[0.09] p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-[#4B7BFF] to-[#3358D4] shadow-sm">
              <Radar className="h-5 w-5 text-white" />
            </span>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                {mode === 'register' ? 'Create Free Account' : 'Sign In to Terminal'}
              </h1>
              <p className="text-xs text-slate-600 dark:text-[#848899]">
                Sync custom strategies, risk plans &amp; encrypted Binance Testnet/Live keys
              </p>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#11131A] p-1">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
                mode === 'login'
                  ? 'bg-[#4B7BFF] text-white'
                  : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
                mode === 'register'
                  ? 'bg-[#4B7BFF] text-white'
                  : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                  Display Name
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-[#6F7486]" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Quant"
                    className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] pl-10 pr-3.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-[#6F7486]" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="trader@example.com"
                  className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] pl-10 pr-3.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                Password (min. 8 characters)
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-[#6F7486]" />
                <input
                  type="password"
                  required
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] pl-10 pr-3.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
                />
              </div>
            </div>

            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-[#6F7486]" />
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] pl-10 pr-3.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-500/12 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-200"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[#4B7BFF] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#3B6BEF] disabled:opacity-55"
            >
              {submitting
                ? 'Authenticating...'
                : mode === 'register'
                  ? 'Create Free Account & Open Terminal'
                  : 'Sign In to Terminal'}
            </button>
          </form>

          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.08] p-3 text-[11.5px] text-slate-600 dark:text-[#9CA2B4]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              Secured with Web Crypto <strong>PBKDF2-SHA256</strong> (100k iterations),{' '}
              <strong>HttpOnly</strong> JWT cookies, and server-side{' '}
              <strong>AES-256-GCM</strong> API vault encryption.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
