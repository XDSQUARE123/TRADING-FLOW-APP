import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  CloudUpload,
  Download,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sun,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { MarketMode } from '../types/market';
import {
  apiDeleteAiKey,
  apiDeleteBinanceKeys,
  apiSaveBinanceKeys,
  apiTestBinanceConnection,
  apiUpdateAiConfig,
  apiUpdateProfile,
  type AiAgentConfigStatus,
  type AuthUser,
  type BinanceKeyStatus,
  type UserPreferences,
} from '../services/apiClient';
import {
  CURATED_GEMINI_MODELS,
  type GeminiModelGroup,
} from '../constants/geminiModels';
import { playSignalChime } from '../utils/sound';
import { useTheme } from '../hooks/useTheme';

type SettingsTab = 'profile' | 'binance' | 'ai' | 'preferences' | 'install';

interface UserSettingsModalProps {
  isOpen: boolean;
  initialTab?: SettingsTab;
  user: AuthUser;
  preferences: UserPreferences;
  binanceKey: BinanceKeyStatus;
  aiConfig: AiAgentConfigStatus;
  usingLocalFallback: boolean;
  isStandalonePwa: boolean;
  onClose: () => void;
  onRefreshSession: () => Promise<void>;
  onRefreshAiConfig: () => Promise<void>;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  onSyncStrategiesCloud: () => Promise<void>;
  onOpenInstallGuide: () => void;
  onSignOut: () => Promise<void>;
}

export function UserSettingsModal({
  isOpen,
  initialTab = 'profile',
  user,
  preferences,
  binanceKey,
  aiConfig,
  usingLocalFallback,
  isStandalonePwa,
  onClose,
  onRefreshSession,
  onRefreshAiConfig,
  onUpdatePreferences,
  onSyncStrategiesCloud,
  onOpenInstallGuide,
  onSignOut,
}: UserSettingsModalProps) {
  const { theme, setTheme } = useTheme();
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  // Profile state
  const [displayName, setDisplayName] = useState(user.name);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileMsg, setProfileMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);

  // Binance API state
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiSecretInput, setApiSecretInput] = useState('');
  const [isTestnet, setIsTestnet] = useState<boolean>(binanceKey.isTestnet ?? true);
  const [keyBusy, setKeyBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [keyMsg, setKeyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testResult, setTestResult] = useState<{
    spotConnected?: boolean;
    futuresConnected?: boolean;
    spotUsdtBalance?: number | null;
    futuresUsdtBalance?: number | null;
  } | null>(null);

  // Gemini AI Vault state
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [aiModel, setAiModel] = useState<AiAgentConfigStatus['model']>(aiConfig.model);
  const [aiEnabled, setAiEnabled] = useState<boolean>(aiConfig.enabled);
  const [aiPreTradeVeto, setAiPreTradeVeto] = useState<boolean>(aiConfig.preTradeVeto);
  const [aiAutoDiagnoseLosses, setAiAutoDiagnoseLosses] = useState<boolean>(
    aiConfig.autoDiagnoseLosses ?? true
  );
  const [aiHourlyLimit, setAiHourlyLimit] = useState<number>(aiConfig.hourlyCallLimit);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Preferences state
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncDone, setSyncDone] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setDisplayName(user.name);
      setIsTestnet(binanceKey.isTestnet ?? true);
      setProfileMsg(null);
      setKeyMsg(null);
      setAiModel(aiConfig.model);
      setAiEnabled(aiConfig.enabled);
      setAiPreTradeVeto(aiConfig.preTradeVeto);
      setAiAutoDiagnoseLosses(aiConfig.autoDiagnoseLosses ?? true);
      setAiHourlyLimit(aiConfig.hourlyCallLimit);
      setAiMsg(null);
    }
  }, [isOpen, initialTab, user.name, binanceKey.isTestnet, aiConfig]);

  if (!isOpen) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileBusy(true);
    setProfileMsg(null);
    try {
      const res = await apiUpdateProfile({
        name: displayName,
        currentPassword: currentPassword || undefined,
        newPassword: newPassword || undefined,
      });
      if (!res.ok) {
        setProfileMsg({ ok: false, text: res.error || 'Could not update profile.' });
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      await onRefreshSession();
      setProfileMsg({ ok: true, text: 'Profile and security settings updated.' });
    } finally {
      setProfileBusy(false);
    }
  };

  const handleSaveKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    setKeyBusy(true);
    setKeyMsg(null);
    setTestResult(null);
    try {
      const res = await apiSaveBinanceKeys({
        apiKey: apiKeyInput,
        apiSecret: apiSecretInput,
        isTestnet,
      });
      if (!res.ok) {
        setKeyMsg({ ok: false, text: res.error || 'Failed to encrypt & store API keys.' });
        return;
      }
      setApiKeyInput('');
      setApiSecretInput('');
      await onRefreshSession();
      setKeyMsg({
        ok: true,
        text: `Encrypted with AES-256-GCM (${isTestnet ? 'Testnet Vault' : 'Mainnet Vault'}). Secret is never exposed back to the browser.`,
      });
    } finally {
      setKeyBusy(false);
    }
  };

  const handleDeleteKeys = async () => {
    setKeyBusy(true);
    setKeyMsg(null);
    setTestResult(null);
    try {
      await apiDeleteBinanceKeys();
      await onRefreshSession();
      setKeyMsg({ ok: true, text: 'Binance API credentials permanently wiped from vault.' });
    } finally {
      setKeyBusy(false);
    }
  };

  const handleTestConnection = async () => {
    setTestBusy(true);
    setKeyMsg(null);
    setTestResult(null);
    try {
      const res = await apiTestBinanceConnection();
      if (!res.ok) {
        setKeyMsg({ ok: false, text: res.error || 'Connection test failed.' });
        return;
      }
      setTestResult({
        spotConnected: res.spotConnected,
        futuresConnected: res.futuresConnected,
        spotUsdtBalance: res.spotUsdtBalance,
        futuresUsdtBalance: res.futuresUsdtBalance,
      });
      setKeyMsg({
        ok: true,
        text: `Authenticated with Binance ${res.isTestnet ? 'Testnet' : 'Mainnet'} successfully.`,
      });
    } finally {
      setTestBusy(false);
    }
  };

  const handleSaveAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiBusy(true);
    setAiMsg(null);
    try {
      const res = await apiUpdateAiConfig({
        ...(geminiKeyInput.trim() ? { geminiApiKey: geminiKeyInput.trim() } : {}),
        model: aiModel,
        enabled: aiEnabled,
        preTradeVeto: aiPreTradeVeto,
        autoDiagnoseLosses: aiAutoDiagnoseLosses,
        hourlyCallLimit: aiHourlyLimit,
      });
      if (!res.ok) {
        setAiMsg({ ok: false, text: res.error || 'Could not save Gemini AI settings.' });
        return;
      }
      setGeminiKeyInput('');
      await onRefreshAiConfig();
      setAiMsg({
        ok: true,
        text: 'Gemini AI Quant Agent settings saved securely in Cloudflare D1 Vault.',
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleDeleteAiKey = async () => {
    setAiBusy(true);
    setAiMsg(null);
    try {
      await apiDeleteAiKey();
      await onRefreshAiConfig();
      setAiMsg({ ok: true, text: 'Gemini API key permanently wiped from D1 Vault.' });
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="User Settings and Binance Vault"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-black/75 p-3 sm:p-6 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="glass-surface flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#12141C]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/[0.07] px-5 py-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              Account, Security &amp; Binance API Vault
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#848899]">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 border-b border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#101219] p-2">
          {(
            [
              { id: 'profile', label: 'Profile & Security', icon: User },
              { id: 'binance', label: 'Binance API', icon: KeyRound },
              { id: 'ai', label: 'Gemini AI', icon: Bot },
              { id: 'preferences', label: 'Preferences', icon: Sliders },
              { id: 'install', label: 'Install App', icon: Download },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            const handleSaveAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiBusy(true);
    setAiMsg(null);
    try {
      const res = await apiUpdateAiConfig({
        ...(geminiKeyInput.trim() ? { geminiApiKey: geminiKeyInput.trim() } : {}),
        model: aiModel,
        enabled: aiEnabled,
        preTradeVeto: aiPreTradeVeto,
        autoDiagnoseLosses: aiAutoDiagnoseLosses,
        hourlyCallLimit: aiHourlyLimit,
      });
      if (!res.ok) {
        setAiMsg({ ok: false, text: res.error || 'Could not save Gemini AI settings.' });
        return;
      }
      setGeminiKeyInput('');
      await onRefreshAiConfig();
      setAiMsg({
        ok: true,
        text: 'Gemini AI Quant Agent settings saved securely in Cloudflare D1 Vault.',
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleDeleteAiKey = async () => {
    setAiBusy(true);
    setAiMsg(null);
    try {
      await apiDeleteAiKey();
      await onRefreshAiConfig();
      setAiMsg({ ok: true, text: 'Gemini API key permanently wiped from D1 Vault.' });
    } finally {
      setAiBusy(false);
    }
  };

  return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#4B7BFF] text-white shadow-sm'
                    : 'text-slate-600 dark:text-[#848899] hover:bg-slate-200/70 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {tab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#12141D] p-3.5 text-xs">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    Active Session Security
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#848899] mt-0.5">
                    {usingLocalFallback
                      ? 'Local Dev Vault active (run `wrangler pages dev` for full Cloudflare D1 + HttpOnly cookies)'
                      : 'Cloudflare D1 + HttpOnly SameSite=Lax HMAC-SHA256 Session'}
                  </div>
                </div>
                <span className="rounded-md border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 font-mono text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
                  ACTIVE
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                  Display Name
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-white/[0.06]">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                    Current Password (to change)
                  </label>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Leave blank to keep current"
                    className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3.5 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                    New Password (min. 8 chars)
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password"
                    className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3.5 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
                  />
                </div>
              </div>

              {profileMsg && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    profileMsg.ok
                      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                      : 'border-rose-500/40 bg-rose-500/12 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  {profileMsg.text}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/12 px-4 py-2 text-xs font-bold text-rose-700 dark:text-rose-200 hover:bg-rose-500/25"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Sign Out</span>
                </button>

                <button
                  type="submit"
                  disabled={profileBusy}
                  className="min-h-[42px] rounded-xl bg-[#4B7BFF] px-5 py-2 text-xs font-bold text-white hover:bg-[#3B6BEF] disabled:opacity-50"
                >
                  {profileBusy ? 'Saving...' : 'Save Profile Changes'}
                </button>
              </div>
            </form>
          )}

          {tab === 'binance' && (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-100">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="space-y-1">
                  <div className="font-bold text-slate-900 dark:text-white">
                    Zero-Trust Key Security Rule: Never enable Withdrawals on your Binance API key
                  </div>
                  <p className="text-[11.5px] leading-relaxed">
                    Enable <strong>Reading</strong> and <strong>Spot / Futures Trading</strong> only. Your API Secret is encrypted with <strong>AES-256-GCM</strong> before storage and is never returned to the client. Start with <strong>Testnet Mode</strong> first.
                  </p>
                </div>
              </div>

              {binanceKey.connected && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.08] p-3.5">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                        Connected Key: {binanceKey.maskedApiKey}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                          binanceKey.isTestnet
                            ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                            : 'bg-rose-500/20 text-rose-800 dark:text-rose-200'
                        }`}
                      >
                        {binanceKey.isTestnet ? 'TESTNET (SAFE)' : 'MAINNET LIVE'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-[#9CA2B4]">
                      Secret stored in encrypted server vault (masked)
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={testBusy}
                      onClick={() => void handleTestConnection()}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#3B6BEF] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${testBusy ? 'animate-spin' : ''}`} />
                      <span>Test Connection &amp; Fetch Balances</span>
                    </button>

                    <button
                      type="button"
                      disabled={keyBusy}
                      onClick={() => void handleDeleteKeys()}
                      aria-label="Delete Binance API Keys"
                      className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-200 hover:bg-rose-500/30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              {testResult && (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#11131B] p-3.5 font-mono text-xs tabular-nums">
                  <div>
                    <div className="font-sans text-[11px] text-slate-500 dark:text-[#848899]">
                      Spot USDT Balance
                    </div>
                    <div className="mt-1 text-base font-bold text-emerald-700 dark:text-emerald-300">
                      {testResult.spotConnected && testResult.spotUsdtBalance !== null
                        ? `$${Number(testResult.spotUsdtBalance).toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}`
                        : 'N/A'}
                    </div>
                  </div>
                  <div>
                    <div className="font-sans text-[11px] text-slate-500 dark:text-[#848899]">
                      Futures USDT Balance
                    </div>
                    <div className="mt-1 text-base font-bold text-purple-700 dark:text-[#E0A3FF]">
                      {testResult.futuresConnected && testResult.futuresUsdtBalance !== null
                        ? `$${Number(testResult.futuresUsdtBalance).toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}`
                        : 'N/A'}
                    </div>
                  </div>
                </div>
              )}

              <form onSubmit={handleSaveKeys} className="space-y-3.5 pt-1">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                    Execution Environment
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setIsTestnet(true)}
                      className={`flex min-h-[46px] items-center justify-between rounded-xl border px-3.5 py-2 text-left text-xs transition-colors ${
                        isTestnet
                          ? 'border-amber-500/50 bg-amber-500/15 text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#12141C] text-slate-600 dark:text-[#848899]'
                      }`}
                    >
                      <div>
                        <div className="font-bold">Testnet Mode (Recommended)</div>
                        <div className="text-[10.5px] opacity-80">
                          testnet.binance.vision / binancefuture
                        </div>
                      </div>
                      {isTestnet && (
                        <CheckCircle2 className="h-4 w-4 text-amber-600 dark:text-amber-300 shrink-0" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsTestnet(false)}
                      className={`flex min-h-[46px] items-center justify-between rounded-xl border px-3.5 py-2 text-left text-xs transition-colors ${
                        !isTestnet
                          ? 'border-rose-500/50 bg-rose-500/15 text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#12141C] text-slate-600 dark:text-[#848899]'
                      }`}
                    >
                      <div>
                        <div className="font-bold">Mainnet Live Mode</div>
                        <div className="text-[10.5px] opacity-80">
                          Real funds · Manual confirm required
                        </div>
                      </div>
                      {!isTestnet && <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1">
                    {binanceKey.connected ? 'Replace Binance API Key' : 'Binance API Key'}
                  </label>
                  <input
                    type="text"
                    required
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="Paste your Binance API Key..."
                    className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3.5 font-mono text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1">
                    Binance API Secret (Encrypted with AES-256-GCM)
                  </label>
                  <input
                    type="password"
                    required
                    value={apiSecretInput}
                    onChange={(e) => setApiSecretInput(e.target.value)}
                    placeholder="Paste your Binance Secret Key..."
                    className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3.5 font-mono text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
                  />
                </div>

                {keyMsg && (
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                      keyMsg.ok
                        ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                        : 'border-rose-500/40 bg-rose-500/12 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    {keyMsg.text}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={keyBusy}
                    className="min-h-[44px] rounded-xl bg-[#4B7BFF] px-5 py-2 text-xs font-bold text-white hover:bg-[#3B6BEF] disabled:opacity-50"
                  >
                    {keyBusy
                      ? 'Encrypting...'
                      : binanceKey.connected
                        ? 'Update Encrypted Keys'
                        : 'Encrypt & Save API Keys'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'ai' && (
            <form onSubmit={handleSaveAiConfig} className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/35 bg-blue-500/10 p-3.5 text-xs text-blue-900 dark:text-blue-100">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#4B7BFF]" />
                <div>
                  <strong>Zero-Trust Gemini Free API Vault:</strong> Your Gemini API key is
                  encrypted with AES-256-GCM (fresh random IV per write) inside Cloudflare D1 and
                  sent strictly via <code>x-goog-api-key</code> server-side. Never stored in{' '}
                  <code>localStorage</code>.
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] p-3.5 text-xs">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">
                    Vault Status:{' '}
                    {aiConfig.hasKey ? `Connected (${aiConfig.maskedKey})` : 'No Key Saved'}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-[#848899] mt-0.5">
                    {aiHourlyLimit <= 0
                      ? `Unlimited Calls Active · ${aiConfig.callsUsedLastHour} calls in last hour`
                      : `Hourly Cap: ${aiConfig.callsUsedLastHour} / ${aiHourlyLimit} calls used`}
                  </div>
                </div>
                {aiConfig.hasKey && (
                  <button
                    type="button"
                    disabled={aiBusy}
                    onClick={() => void handleDeleteAiKey()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-200 hover:bg-rose-500/25"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Key</span>
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                  Gemini API Key (leave blank to keep existing)
                </label>
                <input
                  type="password"
                  value={geminiKeyInput}
                  onChange={(e) => setGeminiKeyInput(e.target.value)}
                  placeholder={aiConfig.hasKey ? '•••••••••••••••••••• (saved in vault)' : 'AIza...'}
                  className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3.5 font-mono text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5">
                    Gemini Model
                  </label>
                  <select
                    value={aiModel}
                    onChange={(e) => setAiModel(e.target.value)}
                    className="h-11 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] px-3 text-xs text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
                  >
                    {(
                      [
                        'Gemini 4 (Flagship)',
                        'Gemini 3 (Flash & Lite)',
                        'Legacy Active',
                      ] as GeminiModelGroup[]
                    ).map((groupName) => (
                      <optgroup key={groupName} label={groupName}>
                        {CURATED_GEMINI_MODELS.filter((m) => m.group === groupName).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} [{m.tierBadge}] — {m.description}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] mb-1.5 cursor-pointer">
                    <span>Unlimited Calls (Default)</span>
                    <input
                      type="checkbox"
                      checked={aiHourlyLimit <= 0}
                      onChange={(e) => setAiHourlyLimit(e.target.checked ? 0 : 15)}
                      className="h-4 w-4 accent-[#4B7BFF]"
                    />
                  </label>
                  {aiHourlyLimit > 0 ? (
                    <div className="space-y-1">
                      <div className="flex justify-between font-mono text-[11px] text-slate-500 dark:text-[#848899]">
                        <span>Optional Hourly Cap</span>
                        <span>{aiHourlyLimit} / hr</span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={60}
                        step={1}
                        value={aiHourlyLimit}
                        onChange={(e) => setAiHourlyLimit(Number(e.target.value))}
                        className="w-full accent-[#4B7BFF]"
                      />
                    </div>
                  ) : (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-800 dark:text-emerald-200">
                      No artificial hourly block — paid &amp; free keys run freely.
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] p-3 text-xs cursor-pointer">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">Master AI Agent</div>
                    <div className="text-[11px] text-slate-500 dark:text-[#848899]">
                      Enable Copilot, Optimizer &amp; Proxy
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={aiEnabled}
                    onChange={(e) => setAiEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[#4B7BFF]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] p-3 text-xs cursor-pointer">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">Pre-Trade Veto</div>
                    <div className="text-[11px] text-slate-500 dark:text-[#848899]">
                      Screen A+ setups before entry
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={aiPreTradeVeto}
                    onChange={(e) => setAiPreTradeVeto(e.target.checked)}
                    className="h-4 w-4 accent-[#4B7BFF]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] p-3 text-xs cursor-pointer">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">Auto-Diagnose Losses</div>
                    <div className="text-[11px] text-slate-500 dark:text-[#848899]">
                      Auto-autopsy &amp; learn from losses
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={aiAutoDiagnoseLosses}
                    onChange={(e) => setAiAutoDiagnoseLosses(e.target.checked)}
                    className="h-4 w-4 accent-[#4B7BFF]"
                  />
                </label>
              </div>

              {aiMsg && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    aiMsg.ok
                      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200'
                      : 'border-rose-500/40 bg-rose-500/12 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  {aiMsg.text}
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={aiBusy}
                  className="min-h-[42px] rounded-xl bg-[#4B7BFF] px-5 py-2 text-xs font-bold text-white hover:bg-[#3B6BEF] disabled:opacity-50"
                >
                  {aiBusy ? 'Saving...' : 'Save Gemini AI Config'}
                </button>
              </div>
            </form>
          )}

          {tab === 'preferences' && (
            <div className="space-y-4">
              {/* Appearance Theme Switcher */}
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#12141D] p-4 space-y-3">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Appearance Theme (Light / Dark Mode)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTheme('light')}
                    className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-xs font-bold transition-colors ${
                      theme === 'light'
                        ? 'border-[#4B7BFF] bg-blue-500/15 text-blue-800 dark:text-white'
                        : 'border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#0F1117] text-slate-600 dark:text-[#848899]'
                    }`}
                  >
                    <Sun className="h-4 w-4 text-amber-500" />
                    <span>Institutional Light Mode</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme('dark')}
                    className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-xs font-bold transition-colors ${
                      theme === 'dark'
                        ? 'border-[#4B7BFF] bg-[#4B7BFF]/20 text-white'
                        : 'border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#0F1117] text-slate-600 dark:text-[#848899]'
                    }`}
                  >
                    <Moon className="h-4 w-4 text-blue-500" />
                    <span>Terminal Dark Mode</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#12141D] p-4 space-y-3">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Default Startup Market
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(['spot', 'futures'] as Array<MarketMode>).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => void onUpdatePreferences({ defaultMarket: m })}
                      className={`min-h-[42px] rounded-xl border text-xs font-bold transition-colors ${
                        preferences.defaultMarket === m
                          ? 'border-[#4B7BFF] bg-blue-500/15 dark:bg-[#4B7BFF]/20 text-blue-800 dark:text-white'
                          : 'border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#0F1117] text-slate-600 dark:text-[#848899]'
                      }`}
                    >
                      {m === 'spot' ? 'Binance Spot (1x)' : 'USD-M Perpetual Futures'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#12141D] p-4">
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Audio Signal Chime Alerts
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#848899] mt-0.5">
                    Synthesized Web Audio alert on high-conviction whale walls &amp; spikes
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => playSignalChime('bullish')}
                    className="min-h-[38px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6]"
                  >
                    <Bell className="inline h-3.5 w-3.5 mr-1" />
                    Test Sound
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdatePreferences({ alertSound: !preferences.alertSound })
                    }
                    className={`min-h-[38px] rounded-xl px-4 py-1.5 text-xs font-bold ${
                      preferences.alertSound
                        ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 border border-emerald-500/40'
                        : 'bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-transparent text-slate-600 dark:text-[#9CA2B4]'
                    }`}
                  >
                    {preferences.alertSound ? 'Enabled' : 'Muted'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#12141D] p-4">
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Cloud Backup Custom Strategies (D1)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#848899] mt-0.5">
                    Sync all StrategyConfig v1.0 definitions in Strategy Arena to your account
                  </div>
                </div>
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={async () => {
                    setSyncBusy(true);
                    setSyncDone(false);
                    try {
                      await onSyncStrategiesCloud();
                      setSyncDone(true);
                    } finally {
                      setSyncBusy(false);
                    }
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-4 py-2 text-xs font-bold text-white hover:bg-[#3B6BEF] disabled:opacity-50"
                >
                  <CloudUpload className="h-4 w-4" />
                  <span>
                    {syncBusy ? 'Syncing...' : syncDone ? 'Synced to D1!' : 'Backup Strategies'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {tab === 'install' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#12141D] p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Cross-Platform Standalone App (PWA)
                  </h3>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                      isStandalonePwa
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-blue-500/15 text-blue-700 dark:text-[#9EB8FF]'
                    }`}
                  >
                    {isStandalonePwa ? 'INSTALLED' : 'READY TO INSTALL'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-[#9CA2B4] leading-relaxed">
                  DepthFlow installs directly on Windows/Mac desktops, Android phones, and iPhones with full-screen standalone chrome, safe-area insets, and strict NetworkOnly protection for live Binance streams.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenInstallGuide();
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#4B7BFF] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#3B6BEF]"
                >
                  <Download className="h-4 w-4" />
                  <span>Open Install Prompt / Device Guide</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
