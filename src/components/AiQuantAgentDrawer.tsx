import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CopyPlus,
  History,
  KeyRound,
  MessageSquare,
  Pin,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import type { MarketMode } from '../types/market';
import type { StrategyConfig, StrategyWindowInstance } from '../types/strategy';
import {
  apiDeleteAiLesson,
  apiGetAiLessons,
  apiGetAiLogs,
  apiGetAiModels,
  apiTogglePinAiLesson,
  type AiAgentConfigStatus,
  type AiAgentLogItem,
  type AiLearnedLesson,
} from '../services/apiClient';
import {
  summarizeBrainStrengths,
  type OnlineBrainState,
} from '../services/onlineQuantAlgo';
import {
  CURATED_GEMINI_MODELS,
  DEFAULT_GEMINI_MODEL,
  type GeminiModelCatalogEntry,
  type GeminiModelGroup,
} from '../constants/geminiModels';
import {
  askQuantCopilot,
  optimizeStrategyWithAi,
  type CopilotExtractedStrategy,
  type OptimizeStrategyResult,
  type QuantCopilotWorkspaceSnapshot,
} from '../services/aiQuantAgent';
import { fetchBinanceKlines } from '../services/binanceKlines';
import { formatTimeClock } from '../utils/format';

export type AiDrawerTab = 'copilot' | 'veto_feed' | 'optimizer' | 'brain_memory';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  modelUsed?: string;
  usedFallback?: boolean;
  extracted?: CopilotExtractedStrategy;
  timestamp: number;
}

const COPILOT_MODEL_STORAGE_KEY = 'depthflow_copilot_model';
const MODEL_GROUPS: GeminiModelGroup[] = [
  'Gemini 4 (Flagship)',
  'Gemini 3 (Flash & Lite)',
  'Legacy Active',
  'More From Your API Key',
];

function loadSavedCopilotModel(fallbackModel: string): string {
  try {
    const saved = localStorage.getItem(COPILOT_MODEL_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore
  }
  return fallbackModel || DEFAULT_GEMINI_MODEL;
}

interface AiQuantAgentDrawerProps {
  isOpen: boolean;
  initialTab?: AiDrawerTab;
  initialStrategyId?: string | null;
  aiConfig: AiAgentConfigStatus;
  marketMode: MarketMode;
  selectedSymbol: string;
  strategies: StrategyConfig[];
  strategyWindows: StrategyWindowInstance[];
  workspaceSnapshot: QuantCopilotWorkspaceSnapshot;
  brainState?: OnlineBrainState;
  onResetBrain?: () => void;
  onClose: () => void;
  onOpenAiSettings: () => void;
  onRefreshAiConfig: () => Promise<void>;
  onImportStrategy: (strategy: StrategyConfig) => void;
  onUpdateStrategy: (strategy: StrategyConfig) => void;
}

const QUICK_PROMPTS = [
  'මගේ අන්තිම loss එක වුණේ ඇයි?',
  'දැන් Algo Brain එකේ හොඳම setup මොනවද?',
  'අද market regime එක කොහොමද?',
];

export function AiQuantAgentDrawer({
  isOpen,
  initialTab = 'copilot',
  initialStrategyId = null,
  aiConfig,
  marketMode,
  selectedSymbol,
  strategies,
  strategyWindows,
  workspaceSnapshot,
  brainState,
  onResetBrain,
  onClose,
  onOpenAiSettings,
  onRefreshAiConfig,
  onImportStrategy,
  onUpdateStrategy,
}: AiQuantAgentDrawerProps) {
  const [tab, setTab] = useState<AiDrawerTab>(initialTab);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'DepthFlow Quant Copilot ready. Ask me to diagnose Paper Lab losses, inspect active market regime, or generate a validated StrategyConfig v1.0 JSON.',
      timestamp: Date.now(),
    },
  ]);

  const [logs, setLogs] = useState<AiAgentLogItem[]>([]);
  const [logsBusy, setLogsBusy] = useState(false);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [lessons, setLessons] = useState<AiLearnedLesson[]>([]);
  const [lessonsBusy, setLessonsBusy] = useState(false);

  const [selectedStratId, setSelectedStratId] = useState<string>(
    initialStrategyId || strategies[0]?.id || ''
  );
  const [optBusy, setOptBusy] = useState(false);
  const [optResult, setOptResult] = useState<OptimizeStrategyResult | null>(null);
  const [importedToast, setImportedToast] = useState<string | null>(null);

  const [modelCatalog, setModelCatalog] = useState<GeminiModelCatalogEntry[]>(CURATED_GEMINI_MODELS);
  const [modelsSource, setModelsSource] = useState<'live' | 'curated'>('curated');
  const [modelsBusy, setModelsBusy] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string>(() =>
    loadSavedCopilotModel(aiConfig.model)
  );

  const refreshModels = async (force = false) => {
    setModelsBusy(true);
    try {
      const res = await apiGetAiModels(force);
      if (res.models.length > 0) {
        setModelCatalog(res.models);
        setModelsSource(res.source);
      }
    } finally {
      setModelsBusy(false);
    }
  };

  const handleSelectModel = (nextModel: string) => {
    setSelectedModel(nextModel);
    try {
      localStorage.setItem(COPILOT_MODEL_STORAGE_KEY, nextModel);
    } catch {
      // ignore
    }
  };

  const wasOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;
    setTab(initialTab);
    if (initialStrategyId) {
      setSelectedStratId(initialStrategyId);
    } else if (strategies[0]?.id) {
      setSelectedStratId((prev) => prev || strategies[0].id);
    }
  }, [isOpen, initialTab, initialStrategyId, strategies]);

  const loadLogs = async () => {
    setLogsBusy(true);
    try {
      const items = await apiGetAiLogs();
      setLogs(items);
    } finally {
      setLogsBusy(false);
    }
  };

  const loadLessons = async () => {
    setLessonsBusy(true);
    try {
      const [lessonItems, logItems] = await Promise.all([apiGetAiLessons(), apiGetAiLogs()]);
      setLessons(lessonItems);
      setLogs(logItems);
    } finally {
      setLessonsBusy(false);
    }
  };

  useEffect(() => {
    if (isOpen && tab === 'veto_feed') {
      void loadLogs();
    } else if (isOpen && tab === 'brain_memory') {
      void loadLessons();
    }
  }, [isOpen, tab]);

  useEffect(() => {
    if (isOpen && aiConfig.hasKey) {
      void refreshModels(false);
    }
  }, [isOpen, aiConfig.hasKey]);

  if (!isOpen) return null;

  const handleSendChat = async (promptText?: string) => {
    const text = (promptText ?? chatInput).trim();
    if (!text || chatBusy) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
    if (!promptText) setChatInput('');
    setChatBusy(true);

    try {
      const historyTurns = messages
        .filter((m) => m.id !== 'welcome')
        .slice(-9)
        .map((m) => ({ role: m.role, text: m.text }));
      const res = await askQuantCopilot({
        userMessage: text,
        snapshot: workspaceSnapshot,
        history: historyTurns,
        modelOverride: selectedModel,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          modelUsed: res.modelUsed ?? selectedModel,
          usedFallback: res.usedFallback,
          extracted: res.extracted,
          timestamp: Date.now(),
        },
      ]);
      void onRefreshAiConfig();
    } finally {
      setChatBusy(false);
    }
  };

  const handleRunOptimizer = async () => {
    const strat = strategies.find((s) => s.id === selectedStratId) ?? strategies[0];
    if (!strat || optBusy) return;

    const win = strategyWindows.find((w) => w.strategy.id === strat.id);
    const closedCount = win ? win.stats.closedCount : 0;
    setOptBusy(true);
    setOptResult(null);

    try {
      const targetSym = strat.symbols[0] || selectedSymbol || 'BTCUSDT';
      const klineRes = await fetchBinanceKlines(targetSym, strat.timeframe, strat.marketMode, 280);
      const res = await optimizeStrategyWithAi({
        strategy: strat,
        closedTradesCount: closedCount,
        performance: {
          winRatePct: win?.stats.winRatePct ?? 0,
          profitFactor: win?.stats.profitFactor ?? 0,
          maxDrawdownPct: 0,
          netPnlUsd: (win?.stats.realizedPnlUsd ?? 0) + (win?.stats.unrealizedPnlUsd ?? 0),
        },
        backtestSymbol: targetSym,
        backtestCandles: klineRes.candles,
        modelOverride: selectedModel,
      });
      setOptResult(res);
      void onRefreshAiConfig();
    } finally {
      setOptBusy(false);
    }
  };

  const handlePromoteStrategy = (proposed: StrategyConfig, asShadow: boolean) => {
    const now = Date.now();
    if (asShadow) {
      onImportStrategy({
        ...proposed,
        id: `strat-ai-${now.toString(36)}`,
        name: `${proposed.name} (AI Shadow)`,
        createdAt: now,
        updatedAt: now,
      });
      setImportedToast(`Cloned "${proposed.name} (AI Shadow)" to Strategy Arena.`);
    } else {
      const target = strategies.find((s) => s.id === selectedStratId);
      onUpdateStrategy({
        ...proposed,
        id: target?.id ?? proposed.id,
        updatedAt: now,
      });
      setImportedToast(`Promoted updated strategy "${proposed.name}" (v+1).`);
    }
    setTimeout(() => setImportedToast(null), 4000);
  };

  const activeStrat = strategies.find((s) => s.id === selectedStratId) ?? strategies[0] ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Gemini AI Quant Agent Command Drawer"
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/55 dark:bg-black/75 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#12141C] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-white/[0.08] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 text-[#4B7BFF]">
              <Bot className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Gemini AI Quant Agent
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                    aiConfig.hasKey && aiConfig.enabled
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-200/80 dark:bg-white/[0.07] text-slate-600 dark:text-[#9CA2B4]'
                  }`}
                >
                  {aiConfig.hasKey && aiConfig.enabled ? 'ACTIVE' : 'STANDBY'}
                </span>
              </div>
              <p className="font-mono text-[11px] text-slate-500 dark:text-[#848899] truncate">
                {aiConfig.model} ·{' '}
                {aiConfig.hourlyCallLimit <= 0
                  ? 'Unlimited'
                  : `Quota ${aiConfig.callsUsedLastHour}/${aiConfig.hourlyCallLimit}/hr`}{' '}
                · {marketMode.toUpperCase()}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAiSettings();
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.08]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Vault</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Quant Agent"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Setup Banner if Key Missing or Disabled */}
        {(!aiConfig.hasKey || !aiConfig.enabled) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-100">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                {!aiConfig.hasKey
                  ? 'Add your free Gemini API key in Settings → Gemini AI Vault to activate live calls.'
                  : 'Master AI Agent toggle is OFF in Settings.'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAiSettings();
              }}
              className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
            >
              Configure Key
            </button>
          </div>
        )}

        {/* Tabs */}
        <div className="grid grid-cols-4 gap-1 border-b border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#0E1017] p-2">
          {(
            [
              { id: 'copilot', label: 'Copilot', icon: MessageSquare },
              { id: 'brain_memory', label: 'AI Brain & Memory', icon: Brain },
              { id: 'veto_feed', label: 'Veto & Logs', icon: History },
              { id: 'optimizer', label: 'Optimizer', icon: Sparkles },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#4B7BFF] text-white shadow-sm'
                    : 'text-slate-600 dark:text-[#8B90A2] hover:bg-slate-200/70 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {importedToast && (
          <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-3.5 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
            <span>{importedToast}</span>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {tab === 'copilot' && (
            <div className="flex h-full flex-col gap-3">
              {/* Compact Copilot Model Selector Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-3 py-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <select
                    aria-label="Copilot Gemini Model"
                    data-testid="copilot-model-select"
                    value={selectedModel}
                    onChange={(e) => handleSelectModel(e.target.value)}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#151822] px-2.5 text-[11px] font-semibold text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
                  >
                    {MODEL_GROUPS.map((groupName) => {
                      const items = modelCatalog.filter((m) => m.group === groupName);
                      if (items.length === 0) return null;
                      return (
                        <optgroup key={groupName} label={groupName}>
                          {items.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.label} [{m.tierBadge}] — {m.description}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  </select>
                  {(() => {
                    const activeMeta = modelCatalog.find((m) => m.id === selectedModel);
                    const isPaid = Boolean(activeMeta?.paidOnly);
                    return (
                      <span
                        className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                          isPaid
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {activeMeta?.tierBadge ?? 'Free / Paid'}
                      </span>
                    );
                  })()}
                </div>

                <button
                  type="button"
                  onClick={() => void refreshModels(true)}
                  disabled={modelsBusy}
                  data-testid="refresh-models-btn"
                  title={`Refresh live models from Gemini API (${modelsSource})`}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#151822] text-slate-600 dark:text-[#9CA2B4] hover:text-[#4B7BFF] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${modelsBusy ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp}
                    type="button"
                    disabled={chatBusy}
                    onClick={() => void handleSendChat(qp)}
                    className="rounded-full border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-slate-700 dark:text-[#D6DAE6] hover:border-[#4B7BFF]/50 hover:text-[#4B7BFF] disabled:opacity-50"
                  >
                    {qp}
                  </button>
                ))}
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto rounded-2xl border border-slate-200 dark:border-white/[0.07] bg-slate-50/70 dark:bg-[#0D0F16] p-3.5">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        m.role === 'user'
                          ? 'bg-[#4B7BFF] text-white'
                          : 'border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#151822] text-slate-800 dark:text-[#E2E6F2]'
                      }`}
                    >
                      {m.text}
                      {m.role === 'assistant' && m.modelUsed && (
                        <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-slate-400 dark:text-[#7D8294]">
                          <span className="rounded border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.03] px-1.5 py-0.5">
                            {m.usedFallback ? `Fallback: ${m.modelUsed}` : m.modelUsed}
                          </span>
                        </div>
                      )}
                    </div>
                    {m.extracted?.validStrategy && (
                      <button
                        type="button"
                        onClick={() => {
                          onImportStrategy(m.extracted!.validStrategy!);
                          setImportedToast(
                            `Imported "${m.extracted!.validStrategy!.name}" to Strategy Arena.`
                          );
                          setTimeout(() => setImportedToast(null), 4000);
                        }}
                        className="mt-1.5 inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/25"
                      >
                        <Zap className="h-3.5 w-3.5 text-emerald-500" />
                        <span>
                          1-Click Import to Strategy Arena ({m.extracted.validStrategy.name})
                        </span>
                      </button>
                    )}
                    {m.extracted &&
                      !m.extracted.validStrategy &&
                      m.extracted.validationErrors.length > 0 && (
                        <div className="mt-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-700 dark:text-rose-200">
                          JSON blocked by StrategyConfig v1.0 validator:{' '}
                          {m.extracted.validationErrors[0]}
                        </div>
                      )}
                  </div>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendChat();
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask Quant Copilot (English or Sinhala)..."
                  className="h-11 flex-1 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0E1017] px-3.5 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-[#6B7082] focus:border-[#4B7BFF] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={chatBusy || !chatInput.trim()}
                  className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-4 text-xs font-bold text-white hover:bg-[#3B6BEF] disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{chatBusy ? 'Thinking...' : 'Send'}</span>
                </button>
              </form>
            </div>
          )}

          {tab === 'veto_feed' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-700 dark:text-[#D6DAE6]">
                  Pre-Trade AI Veto &amp; Audit Feed (Latest 50)
                </div>
                <button
                  type="button"
                  onClick={() => void loadLogs()}
                  disabled={logsBusy}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-white/[0.04] px-3 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${logsBusy ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {logs.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#0D0F16] p-8 text-center text-xs text-slate-500 dark:text-[#848899]">
                  No AI Quant Agent logs recorded yet. Enable Pre-Trade Veto or run Copilot /
                  Optimizer to see live audit entries here.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {logs.map((item) => {
                    const isExpanded = expandedLogId === item.id;
                    const badgeClass =
                      item.decision === 'VETO'
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : item.decision === 'REDUCE_SIZE'
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300';
                    return (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0D0F16] p-3.5 text-xs space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${badgeClass}`}
                            >
                              {item.decision || item.action}
                            </span>
                            {item.symbol && (
                              <span className="font-mono font-bold text-slate-900 dark:text-white">
                                {item.symbol}
                              </span>
                            )}
                            <span className="font-mono text-[10px] text-slate-500 dark:text-[#7D8294]">
                              {item.action}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10.5px] text-slate-500 dark:text-[#7D8294]">
                              {formatTimeClock(item.createdAt)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setExpandedLogId(isExpanded ? null : item.id)}
                              className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-4 w-4" />
                              ) : (
                                <ChevronDown className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                        </div>
                        {item.summary && (
                          <p className="text-slate-700 dark:text-[#D6DAE6] leading-relaxed">
                            {item.summary}
                          </p>
                        )}
                        {isExpanded && item.payload && (
                          <pre className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#141722] p-2.5 font-mono text-[10px] text-slate-700 dark:text-[#B9C0D4]">
                            {JSON.stringify(item.payload, null, 2)}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'optimizer' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0D0F16] p-4 space-y-3">
                <label className="block text-xs font-bold text-slate-900 dark:text-white">
                  Select Strategy to Diagnose &amp; Optimize (260-Bar A/B Gate)
                </label>
                {strategies.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-[#848899]">
                    No strategies in your Strategy Arena library yet. Create or import a strategy
                    first, or ask Quant Copilot to generate one.
                  </p>
                ) : (
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <select
                      value={activeStrat?.id ?? ''}
                      onChange={(e) => {
                        setSelectedStratId(e.target.value);
                        setOptResult(null);
                      }}
                      className="h-11 flex-1 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#141722] px-3 text-xs text-slate-900 dark:text-white focus:border-[#4B7BFF] focus:outline-none"
                    >
                      {strategies.map((s) => {
                        const w = strategyWindows.find((win) => win.strategy.id === s.id);
                        return (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.marketMode.toUpperCase()} · {s.timeframe} ·{' '}
                            {w?.stats.closedCount ?? 0} closed)
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      disabled={optBusy || !activeStrat}
                      onClick={() => void handleRunOptimizer()}
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#4B7BFF] px-4 text-xs font-bold text-white hover:bg-[#3B6BEF] disabled:opacity-50"
                    >
                      <Sparkles className="h-4 w-4" />
                      <span>{optBusy ? 'Diagnosing...' : 'Run AI Diagnosis & Optimize'}</span>
                    </button>
                  </div>
                )}
                <p className="text-[11px] text-slate-500 dark:text-[#848899]">
                  Requires at least 5 closed trades to prevent overfitting. Every AI proposal is
                  validated via <code>validateStrategyConfigJson()</code> and A/B tested over 260
                  bars.
                </p>
              </div>

              {optResult && !optResult.ok && (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-800 dark:text-rose-200 space-y-1.5">
                  <div className="flex items-center gap-2 font-bold">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-rose-500" />
                    <span>{optResult.error}</span>
                  </div>
                  {optResult.validationErrors && optResult.validationErrors.length > 0 && (
                    <ul className="list-disc pl-5 space-y-0.5 font-mono text-[11px]">
                      {optResult.validationErrors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {optResult?.ok && optResult.proposedConfig && (
                <div className="space-y-4 rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-4 text-xs">
                  <div className="font-bold text-slate-900 dark:text-white">
                    {optResult.summary}
                  </div>

                  {optResult.diagnosis && optResult.diagnosis.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-700 dark:text-[#D6DAE6]">
                        Diagnosis:
                      </div>
                      <ul className="list-disc pl-5 space-y-0.5 text-slate-600 dark:text-[#9CA2B4]">
                        {optResult.diagnosis.map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {optResult.changesMade && optResult.changesMade.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-700 dark:text-[#D6DAE6]">
                        Proposed Changes:
                      </div>
                      <ul className="list-disc pl-5 space-y-0.5 text-slate-600 dark:text-[#9CA2B4]">
                        {optResult.changesMade.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {optResult.abBacktest && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      {[
                        { label: 'Original Config (260 Bars)', data: optResult.abBacktest.original },
                        { label: 'AI Proposed Config (260 Bars)', data: optResult.abBacktest.proposed },
                      ].map((card) => (
                        <div
                          key={card.label}
                          className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#141722] p-3 space-y-1.5 font-mono text-[11px]"
                        >
                          <div className="font-sans text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <TrendingUp className="h-3.5 w-3.5 text-[#4B7BFF]" />
                            <span>{card.label}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Win Rate:</span>
                            <span className="font-bold">{card.data.winRatePct.toFixed(1)}%</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Profit Factor:</span>
                            <span className="font-bold">{card.data.profitFactor.toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Net PnL:</span>
                            <span
                              className={`font-bold ${
                                card.data.netPnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'
                              }`}
                            >
                              ${card.data.netPnlUsd.toFixed(2)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-500">Max DD:</span>
                            <span className="font-bold">{card.data.maxDrawdownPct.toFixed(2)}%</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => handlePromoteStrategy(optResult.proposedConfig!, false)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Promote &amp; Update Strategy (v+1)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePromoteStrategy(optResult.proposedConfig!, true)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-blue-500/40 bg-blue-500/15 px-4 py-2 text-xs font-bold text-blue-800 dark:text-[#B4CAFF] hover:bg-blue-500/25"
                    >
                      <CopyPlus className="h-4 w-4" />
                      <span>Clone as New Shadow Strategy</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'brain_memory' && (
            <div className="space-y-4">
              {/* Brain 1: In-System Online Learning Algo */}
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0D0F16] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                      <Brain className="h-4 w-4 text-[#4B7BFF]" />
                      <span>Brain 1 — In-System Online Learning Algo (v{brainState?.version ?? 1})</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-[#848899] mt-0.5">
                      {brainState?.totalTradesLearned ?? 0} closed trades learned · decay 0.96 · min 4
                      samples/bucket
                    </p>
                  </div>
                  {onResetBrain && (
                    <button
                      type="button"
                      onClick={onResetBrain}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-500/20"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Reset Brain</span>
                    </button>
                  )}
                </div>

                {brainState && (() => {
                  const { strongest, weakest } = summarizeBrainStrengths(brainState);
                  if (strongest.length === 0 && weakest.length === 0) {
                    return (
                      <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#141722] p-3 text-[11px] text-slate-500 dark:text-[#848899]">
                        Warming up — close at least 4 trades in a Style, Regime, Session, or Coin
                        bucket to unlock learned edge weights.
                      </div>
                    );
                  }
                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                          Strongest Feature Buckets
                        </div>
                        {strongest.map((b) => (
                          <div
                            key={b.key}
                            className="rounded-lg border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#141722] p-2 text-[11px]"
                          >
                            <div className="flex justify-between font-mono mb-1">
                              <span className="truncate font-sans font-semibold">{b.label}</span>
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                {b.score}/100 ({b.rawCount}t)
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                              <div
                                className="h-full bg-emerald-500 rounded-full"
                                style={{ width: `${b.score}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                          Weakest Feature Buckets
                        </div>
                        {weakest.map((b) => (
                          <div
                            key={b.key}
                            className="rounded-lg border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#141722] p-2 text-[11px]"
                          >
                            <div className="flex justify-between font-mono mb-1">
                              <span className="truncate font-sans font-semibold">{b.label}</span>
                              <span className="font-bold text-rose-600 dark:text-rose-400">
                                {b.score}/100 ({b.rawCount}t)
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                              <div
                                className="h-full bg-rose-500 rounded-full"
                                style={{ width: `${b.score}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Brain 2: Persistent Learned Lessons Memory */}
              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0D0F16] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Brain 2 — Persistent Learned Lessons ({lessons.length})
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadLessons()}
                    disabled={lessonsBusy}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#141722] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-[#D6DAE6]"
                  >
                    <RefreshCw className={`h-3 w-3 ${lessonsBusy ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>

                {lessons.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#141722] p-4 text-center text-xs text-slate-500 dark:text-[#848899]">
                    No auto-learned lessons yet. When Auto-Diagnose Losses is ON, every closed
                    losing trade distills a persistent lesson here.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {lessons.map((l) => (
                      <div
                        key={l.id}
                        className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#141722] p-3 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-700 dark:text-[#A5C0FF]">
                              {l.category || 'GENERAL'}
                            </span>
                            {l.symbol && (
                              <span className="font-mono text-[10.5px] font-bold text-slate-800 dark:text-white">
                                {l.symbol}
                              </span>
                            )}
                            <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                              {(l.confidence * 100).toFixed(0)}% conf · {l.timesValidated}x
                            </span>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                await apiTogglePinAiLesson(l.id, !l.pinned);
                                void loadLessons();
                              }}
                              title={l.pinned ? 'Unpin lesson' : 'Pin lesson'}
                              className={`rounded p-1 ${
                                l.pinned
                                  ? 'text-amber-500 bg-amber-500/15'
                                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-white'
                              }`}
                            >
                              <Pin className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiDeleteAiLesson(l.id);
                                setLessons((prev) => prev.filter((x) => x.id !== l.id));
                              }}
                              title="Delete lesson"
                              className="rounded p-1 text-slate-400 hover:text-rose-500"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <p className="text-slate-700 dark:text-[#D6DAE6] leading-relaxed">
                          {l.lessonText}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {logs.some((lg) => lg.action === 'trade_autopsy') && (
                  <div className="pt-2 border-t border-slate-200 dark:border-white/[0.06] space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-700 dark:text-[#D6DAE6]">
                      Recent Auto Loss Autopsies
                    </div>
                    {logs
                      .filter((lg) => lg.action === 'trade_autopsy')
                      .slice(0, 5)
                      .map((lg) => (
                        <div
                          key={lg.id}
                          className="rounded-lg border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#141722] px-3 py-2 text-[11px]"
                        >
                          <div className="flex justify-between font-mono text-[10px] text-slate-500">
                            <span>
                              {lg.symbol} · {lg.decision}
                            </span>
                            <span>{formatTimeClock(lg.createdAt)}</span>
                          </div>
                          <div className="text-slate-700 dark:text-[#D6DAE6] mt-0.5">
                            {lg.summary}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
