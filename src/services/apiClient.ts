import type { LiveExecutionPayload, MarketMode } from '../types/market';
import type { StrategyConfig } from '../types/strategy';
import {
  CURATED_GEMINI_MODELS,
  DEFAULT_GEMINI_MODEL,
  type GeminiModelCatalogEntry,
} from '../constants/geminiModels';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  createdAt: number;
}

export interface UserPreferences {
  defaultMarket: MarketMode;
  alertSound: boolean;
  activeMoneyPlanJson: string;
}

export interface BinanceKeyStatus {
  connected: boolean;
  maskedApiKey: string | null;
  isTestnet: boolean;
  updatedAt: number | null;
}

export interface SessionSnapshot {
  authenticated: boolean;
  user: AuthUser | null;
  settings: UserPreferences;
  binanceKey: BinanceKeyStatus;
  usingLocalFallback: boolean;
}

// ============================================================================
// SAFE LOCAL FALLBACK STORE (Used ONLY when Cloudflare Worker/D1 is absent
// during pure `npm run dev` / `vite preview`, while `wrangler pages dev` &
// Cloudflare Pages production always execute real D1 + Worker endpoints!)
// ============================================================================
const LOCAL_DB_KEY = 'depthflow_local_d1_fallback_v1';
const LOCAL_SESSION_KEY = 'depthflow_local_session_uid_v1';

interface LocalUserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  salt: string;
  createdAt: number;
  settings: UserPreferences;
  apiKeyEnc?: string;
  apiSecretEnc?: string;
  iv?: string;
  isTestnet: boolean;
  keyUpdatedAt: number | null;
  strategies: StrategyConfig[];
}

function readLocalDb(): Record<string, LocalUserRecord> {
  try {
    const raw = localStorage.getItem(LOCAL_DB_KEY);
    return raw ? (JSON.parse(raw) as Record<string, LocalUserRecord>) : {};
  } catch {
    return {};
  }
}

function writeLocalDb(db: Record<string, LocalUserRecord>): void {
  try {
    localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(db));
  } catch {
    // ignore
  }
}

async function browserHashPassword(password: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  const enc = new TextEncoder();
  const saltBytes = saltHex
    ? new Uint8Array(saltHex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const keyMat = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes as BufferSource, iterations: 100_000, hash: 'SHA-256' },
    keyMat,
    256
  );
  const toHex = (arr: Uint8Array) =>
    Array.from(arr)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  return { hash: toHex(new Uint8Array(bits)), salt: toHex(saltBytes) };
}

const IS_DEV_MODE = Boolean(import.meta.env && import.meta.env.DEV);

let workerBackendDetected: boolean | null = null;

async function tryWorkerFetch<T>(
  path: string,
  init?: RequestInit
): Promise<{ workerHandled: true; status: number; data: T } | { workerHandled: false }> {
  if (workerBackendDetected === false) {
    return IS_DEV_MODE
      ? { workerHandled: false }
      : { workerHandled: true, status: 503, data: { ok: false, error: 'Backend API unavailable.' } as unknown as T };
  }
  try {
    const res = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    const contentType = res.headers.get('content-type') || '';
    // In pure Vite dev without Wrangler, /api/* returns index.html (text/html) or 404/503 D1_NOT_BOUND
    if (!contentType.includes('application/json')) {
      workerBackendDetected = false;
      return IS_DEV_MODE
        ? { workerHandled: false }
        : { workerHandled: true, status: 503, data: { ok: false, error: 'Backend API unavailable.' } as unknown as T };
    }
    const json = (await res.json()) as T & { code?: string };
    if (res.status === 503 && json?.code === 'D1_NOT_BOUND') {
      workerBackendDetected = false;
      return IS_DEV_MODE
        ? { workerHandled: false }
        : { workerHandled: true, status: 503, data: json };
    }
    workerBackendDetected = true;
    return { workerHandled: true, status: res.status, data: json };
  } catch {
    workerBackendDetected = false;
    return IS_DEV_MODE
      ? { workerHandled: false }
      : { workerHandled: true, status: 503, data: { ok: false, error: 'Network error reaching backend API.' } as unknown as T };
  }
}

export async function apiGetSession(): Promise<SessionSnapshot> {
  const worker = await tryWorkerFetch<{
    ok: boolean;
    authenticated: boolean;
    user: AuthUser | null;
    settings?: UserPreferences;
    binanceKey?: BinanceKeyStatus;
  }>('/api/auth/me', { method: 'GET' });

  if (worker.workerHandled) {
    return {
      authenticated: Boolean(worker.data.authenticated && worker.data.user),
      user: worker.data.user ?? null,
      settings: worker.data.settings ?? {
        defaultMarket: 'spot',
        alertSound: false,
        activeMoneyPlanJson: '{}',
      },
      binanceKey: worker.data.binanceKey ?? {
        connected: false,
        maskedApiKey: null,
        isTestnet: true,
        updatedAt: null,
      },
      usingLocalFallback: false,
    };
  }

  // Local fallback mode for pure Vite dev
  const uid = localStorage.getItem(LOCAL_SESSION_KEY);
  const db = readLocalDb();
  const rec = uid ? Object.values(db).find((u) => u.id === uid) : undefined;
  if (!rec) {
    return {
      authenticated: false,
      user: null,
      settings: { defaultMarket: 'spot', alertSound: false, activeMoneyPlanJson: '{}' },
      binanceKey: { connected: false, maskedApiKey: null, isTestnet: true, updatedAt: null },
      usingLocalFallback: true,
    };
  }

  return {
    authenticated: true,
    user: { id: rec.id, email: rec.email, name: rec.name, createdAt: rec.createdAt },
    settings: rec.settings,
    binanceKey: {
      connected: false,
      maskedApiKey: null,
      isTestnet: rec.isTestnet,
      updatedAt: rec.keyUpdatedAt,
    },
    usingLocalFallback: true,
  };
}

export async function apiRegister(params: {
  name: string;
  email: string;
  password: string;
}): Promise<{ ok: boolean; error?: string }> {
  const email = params.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (params.password.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.' };
  }

  const worker = await tryWorkerFetch<{ ok: boolean; error?: string }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (worker.workerHandled) {
    return worker.data;
  }

  const db = readLocalDb();
  if (db[email]) {
    return { ok: false, error: 'An account with this email already exists. Please sign in.' };
  }
  const { hash, salt } = await browserHashPassword(params.password);
  const id = `usr_local_${Date.now().toString(36)}`;
  db[email] = {
    id,
    email,
    name: params.name.trim() || email.split('@')[0],
    passwordHash: hash,
    salt,
    createdAt: Date.now(),
    settings: { defaultMarket: 'spot', alertSound: false, activeMoneyPlanJson: '{}' },
    isTestnet: true,
    keyUpdatedAt: null,
    strategies: [],
  };
  writeLocalDb(db);
  localStorage.setItem(LOCAL_SESSION_KEY, id);
  return { ok: true };
}

export async function apiLogin(params: {
  email: string;
  password: string;
}): Promise<{ ok: boolean; error?: string }> {
  const email = params.email.trim().toLowerCase();
  const worker = await tryWorkerFetch<{ ok: boolean; error?: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: params.password }),
  });
  if (worker.workerHandled) {
    return worker.data;
  }

  const db = readLocalDb();
  const rec = db[email];
  if (!rec) {
    return { ok: false, error: 'Invalid email or password.' };
  }
  const { hash } = await browserHashPassword(params.password, rec.salt);
  if (hash !== rec.passwordHash) {
    return { ok: false, error: 'Invalid email or password.' };
  }
  localStorage.setItem(LOCAL_SESSION_KEY, rec.id);
  return { ok: true };
}

export async function apiLogout(): Promise<void> {
  const worker = await tryWorkerFetch('/api/auth/logout', { method: 'POST' });
  if (!worker.workerHandled) {
    localStorage.removeItem(LOCAL_SESSION_KEY);
  }
}

export async function apiUpdateProfile(params: {
  name: string;
  currentPassword?: string;
  newPassword?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const worker = await tryWorkerFetch<{ ok: boolean; error?: string }>('/api/auth/profile', {
    method: 'PUT',
    body: JSON.stringify(params),
  });
  if (worker.workerHandled) {
    return worker.data;
  }

  const uid = localStorage.getItem(LOCAL_SESSION_KEY);
  const db = readLocalDb();
  const rec = Object.values(db).find((u) => u.id === uid);
  if (!rec) return { ok: false, error: 'Not authenticated.' };

  if (params.newPassword) {
    if (params.newPassword.length < 8) {
      return { ok: false, error: 'New password must be at least 8 characters.' };
    }
    const { hash: curH } = await browserHashPassword(params.currentPassword ?? '', rec.salt);
    if (curH !== rec.passwordHash) {
      return { ok: false, error: 'Current password is incorrect.' };
    }
    const next = await browserHashPassword(params.newPassword);
    rec.passwordHash = next.hash;
    rec.salt = next.salt;
  }
  if (params.name.trim()) rec.name = params.name.trim();
  db[rec.email] = rec;
  writeLocalDb(db);
  return { ok: true };
}

export async function apiUpdateSettings(patch: Partial<UserPreferences>): Promise<void> {
  const worker = await tryWorkerFetch('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  if (worker.workerHandled) return;

  const uid = localStorage.getItem(LOCAL_SESSION_KEY);
  const db = readLocalDb();
  const rec = Object.values(db).find((u) => u.id === uid);
  if (!rec) return;
  rec.settings = { ...rec.settings, ...patch };
  db[rec.email] = rec;
  writeLocalDb(db);
}

export async function apiFetchCloudStrategies(): Promise<StrategyConfig[]> {
  const worker = await tryWorkerFetch<{ ok: boolean; strategies?: StrategyConfig[] }>(
    '/api/strategies',
    { method: 'GET' }
  );
  if (worker.workerHandled) {
    return Array.isArray(worker.data.strategies) ? worker.data.strategies : [];
  }
  const uid = localStorage.getItem(LOCAL_SESSION_KEY);
  const db = readLocalDb();
  const rec = Object.values(db).find((u) => u.id === uid);
  return rec?.strategies ?? [];
}

export async function apiSyncCloudStrategies(strategies: StrategyConfig[]): Promise<boolean> {
  const worker = await tryWorkerFetch<{ ok: boolean }>('/api/strategies', {
    method: 'PUT',
    body: JSON.stringify({ strategies }),
  });
  if (worker.workerHandled) return Boolean(worker.data.ok);

  const uid = localStorage.getItem(LOCAL_SESSION_KEY);
  const db = readLocalDb();
  const rec = Object.values(db).find((u) => u.id === uid);
  if (!rec) return false;
  rec.strategies = strategies;
  db[rec.email] = rec;
  writeLocalDb(db);
  return true;
}

export async function apiSaveBinanceKeys(params: {
  apiKey: string;
  apiSecret: string;
  isTestnet: boolean;
}): Promise<{ ok: boolean; error?: string; binanceKey?: BinanceKeyStatus }> {
  const worker = await tryWorkerFetch<{
    ok: boolean;
    error?: string;
    binanceKey?: BinanceKeyStatus;
  }>('/api/binance/keys', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (worker.workerHandled) return worker.data;

  return {
    ok: false,
    error:
      'Cloudflare Worker/D1 backend is required to store Binance API keys securely. API secrets are never stored in localStorage.',
  };
}

export async function apiDeleteBinanceKeys(): Promise<void> {
  const worker = await tryWorkerFetch('/api/binance/keys', { method: 'DELETE' });
  if (worker.workerHandled) return;

  const uid = localStorage.getItem(LOCAL_SESSION_KEY);
  const db = readLocalDb();
  const rec = Object.values(db).find((u) => u.id === uid);
  if (!rec) return;
  delete rec.apiKeyEnc;
  delete rec.apiSecretEnc;
  delete rec.iv;
  rec.keyUpdatedAt = null;
  db[rec.email] = rec;
  writeLocalDb(db);
}

export async function apiTestBinanceConnection(): Promise<{
  ok: boolean;
  isTestnet?: boolean;
  spotConnected?: boolean;
  futuresConnected?: boolean;
  spotUsdtBalance?: number | null;
  futuresUsdtBalance?: number | null;
  geoBlocked?: boolean;
  error?: string;
}> {
  const worker = await tryWorkerFetch<{
    ok: boolean;
    isTestnet?: boolean;
    spotConnected?: boolean;
    futuresConnected?: boolean;
    spotUsdtBalance?: number | null;
    futuresUsdtBalance?: number | null;
    geoBlocked?: boolean;
    error?: string;
  }>('/api/binance/test', { method: 'POST' });

  if (worker.workerHandled) return worker.data;

  return {
    ok: false,
    error:
      'Pure Vite preview mode detected (Cloudflare Worker signer offline). Run `npx wrangler pages dev dist` or deploy to Cloudflare Pages to execute server-signed Binance API calls without exposing secrets to CORS.',
  };
}

export interface AiAgentConfigStatus {
  hasKey: boolean;
  maskedKey: string | null;
  model: string;
  enabled: boolean;
  preTradeVeto: boolean;
  autoOptimizeInterval: number;
  hourlyCallLimit: number;
  autoDiagnoseLosses: boolean;
  callsUsedLastHour: number;
}

export interface AiLearnedLesson {
  id: string;
  sourceTradeId: string | null;
  symbol: string | null;
  marketMode: string | null;
  category: string | null;
  lessonText: string;
  rootCause: string | null;
  confidence: number;
  timesValidated: number;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AiAgentLogItem {
  id: string;
  action: 'pre_trade_veto' | 'optimize_strategy' | 'copilot_chat' | string;
  symbol: string | null;
  decision: string | null;
  summary: string | null;
  payload: Record<string, unknown> | null;
  createdAt: number;
}

const DEFAULT_AI_CONFIG: AiAgentConfigStatus = {
  hasKey: false,
  maskedKey: null,
  model: DEFAULT_GEMINI_MODEL,
  enabled: false,
  preTradeVeto: false,
  autoOptimizeInterval: 10,
  hourlyCallLimit: 0,
  autoDiagnoseLosses: true,
  callsUsedLastHour: 0,
};

const DEV_AI_CONFIG_KEY = 'depthflow_dev_ai_config_meta_v1';

export async function apiGetAiConfig(): Promise<{
  ok: boolean;
  config: AiAgentConfigStatus;
  usingLocalFallback?: boolean;
}> {
  const worker = await tryWorkerFetch<{ ok: boolean } & AiAgentConfigStatus>('/api/ai/config', {
    method: 'GET',
  });
  if (worker.workerHandled) {
    return {
      ok: Boolean(worker.data.ok),
      config: {
        hasKey: Boolean(worker.data.hasKey),
        maskedKey: worker.data.maskedKey ?? null,
        model: worker.data.model ?? DEFAULT_GEMINI_MODEL,
        enabled: Boolean(worker.data.enabled),
        preTradeVeto: Boolean(worker.data.preTradeVeto),
        autoOptimizeInterval: Number(worker.data.autoOptimizeInterval ?? 10),
        hourlyCallLimit: Number(worker.data.hourlyCallLimit ?? 0),
        autoDiagnoseLosses:
          worker.data.autoDiagnoseLosses === undefined ? true : Boolean(worker.data.autoDiagnoseLosses),
        callsUsedLastHour: Number(worker.data.callsUsedLastHour ?? 0),
      },
      usingLocalFallback: false,
    };
  }

  if (IS_DEV_MODE) {
    try {
      const raw = localStorage.getItem(DEV_AI_CONFIG_KEY);
      if (raw) {
        return {
          ok: true,
          config: { ...DEFAULT_AI_CONFIG, ...(JSON.parse(raw) as Partial<AiAgentConfigStatus>) },
          usingLocalFallback: true,
        };
      }
    } catch {
      // ignore
    }
  }

  return { ok: true, config: DEFAULT_AI_CONFIG, usingLocalFallback: IS_DEV_MODE };
}

export async function apiUpdateAiConfig(patch: {
  geminiApiKey?: string;
  model?: AiAgentConfigStatus['model'];
  enabled?: boolean;
  preTradeVeto?: boolean;
  autoOptimizeInterval?: number;
  hourlyCallLimit?: number;
  autoDiagnoseLosses?: boolean;
}): Promise<{ ok: boolean; error?: string; config?: AiAgentConfigStatus }> {
  const worker = await tryWorkerFetch<{
    ok: boolean;
    error?: string;
    config?: AiAgentConfigStatus;
  }>('/api/ai/config', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  if (worker.workerHandled) return worker.data;

  if (IS_DEV_MODE) {
    if (patch.geminiApiKey && patch.geminiApiKey.trim().length > 0) {
      return {
        ok: false,
        error:
          'Cloudflare Worker/D1 backend is required to encrypt and store your Gemini API key. Keys are never stored in localStorage.',
      };
    }
    const prev = (await apiGetAiConfig()).config;
    const next: AiAgentConfigStatus = {
      ...prev,
      model: patch.model ?? prev.model,
      enabled: patch.enabled ?? prev.enabled,
      preTradeVeto: patch.preTradeVeto ?? prev.preTradeVeto,
      autoOptimizeInterval: patch.autoOptimizeInterval ?? prev.autoOptimizeInterval,
      hourlyCallLimit: patch.hourlyCallLimit ?? prev.hourlyCallLimit,
      autoDiagnoseLosses: patch.autoDiagnoseLosses ?? prev.autoDiagnoseLosses,
    };
    try {
      localStorage.setItem(DEV_AI_CONFIG_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    return { ok: true, config: next };
  }

  return { ok: false, error: 'Backend API unavailable.' };
}

export async function apiDeleteAiKey(): Promise<{ ok: boolean; error?: string }> {
  const worker = await tryWorkerFetch<{ ok: boolean; error?: string }>('/api/ai/key', {
    method: 'DELETE',
  });
  if (worker.workerHandled) return worker.data;
  return { ok: true };
}

export async function apiGetAiLogs(): Promise<AiAgentLogItem[]> {
  const worker = await tryWorkerFetch<{ ok: boolean; logs?: AiAgentLogItem[] }>('/api/ai/logs', {
    method: 'GET',
  });
  if (worker.workerHandled && Array.isArray(worker.data.logs)) {
    return worker.data.logs;
  }
  return [];
}

export async function apiGetAiModels(forceRefresh = false): Promise<{
  ok: boolean;
  source: 'live' | 'curated';
  models: GeminiModelCatalogEntry[];
}> {
  const path = forceRefresh ? '/api/ai/models?refresh=1' : '/api/ai/models';
  const worker = await tryWorkerFetch<{
    ok: boolean;
    source?: 'live' | 'curated';
    models?: GeminiModelCatalogEntry[];
  }>(path, { method: 'GET' });
  if (worker.workerHandled && Array.isArray(worker.data.models) && worker.data.models.length > 0) {
    return {
      ok: Boolean(worker.data.ok),
      source: worker.data.source ?? 'live',
      models: worker.data.models,
    };
  }
  return {
    ok: true,
    source: 'curated',
    models: CURATED_GEMINI_MODELS,
  };
}

export async function apiGetAiBrainState(): Promise<{
  ok: boolean;
  state: Record<string, unknown> | null;
  totalTradesLearned: number;
  version: number;
}> {
  const worker = await tryWorkerFetch<{
    ok: boolean;
    state?: Record<string, unknown> | null;
    totalTradesLearned?: number;
    version?: number;
  }>('/api/ai/brain-state', { method: 'GET' });
  if (worker.workerHandled) {
    return {
      ok: Boolean(worker.data.ok),
      state: worker.data.state ?? null,
      totalTradesLearned: Number(worker.data.totalTradesLearned ?? 0),
      version: Number(worker.data.version ?? 1),
    };
  }
  return { ok: true, state: null, totalTradesLearned: 0, version: 1 };
}

export async function apiSaveAiBrainState(params: {
  state: Record<string, unknown>;
  totalTradesLearned: number;
  version: number;
}): Promise<boolean> {
  const worker = await tryWorkerFetch<{ ok: boolean }>('/api/ai/brain-state', {
    method: 'PUT',
    body: JSON.stringify(params),
  });
  return worker.workerHandled ? Boolean(worker.data.ok) : false;
}

export async function apiGetAiLessons(): Promise<AiLearnedLesson[]> {
  const worker = await tryWorkerFetch<{ ok: boolean; lessons?: AiLearnedLesson[] }>(
    '/api/ai/lessons',
    { method: 'GET' }
  );
  if (worker.workerHandled && Array.isArray(worker.data.lessons)) {
    return worker.data.lessons;
  }
  return [];
}

export async function apiTogglePinAiLesson(id: string, pinned: boolean): Promise<boolean> {
  const worker = await tryWorkerFetch<{ ok: boolean }>(`/api/ai/lessons/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ pinned }),
  });
  return worker.workerHandled ? Boolean(worker.data.ok) : false;
}

export async function apiDeleteAiLesson(id: string): Promise<boolean> {
  const worker = await tryWorkerFetch<{ ok: boolean }>(`/api/ai/lessons/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return worker.workerHandled ? Boolean(worker.data.ok) : false;
}

export async function apiInvokeAiAgent(payload: {
  action: 'pre_trade_veto' | 'optimize_strategy' | 'copilot_chat' | 'trade_autopsy';
  symbol?: string;
  marketMode?: string;
  side?: string;
  tradeId?: string;
  candleCloseTime?: number | string;
  systemInstruction?: string;
  prompt: string;
  contents?: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
  modelOverride?: string;
  autoFallback?: boolean;
}): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
  modelUsed?: string;
  usedFallback?: boolean;
  deduplicated?: boolean;
  text?: string;
  data?: Record<string, unknown> | null;
  logId?: string;
  cached?: boolean;
  callsUsedLastHour?: number;
  hourlyCallLimit?: number;
}> {
  const worker = await tryWorkerFetch<{
    ok: boolean;
    code?: string;
    error?: string;
    modelUsed?: string;
    usedFallback?: boolean;
    deduplicated?: boolean;
    text?: string;
    data?: Record<string, unknown> | null;
    logId?: string;
    cached?: boolean;
    callsUsedLastHour?: number;
    hourlyCallLimit?: number;
  }>('/api/ai/agent', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (worker.workerHandled) return worker.data;

  return {
    ok: false,
    code: 'WORKER_OFFLINE',
    error: 'Cloudflare Worker /api/ai/agent is offline in pure Vite dev mode.',
  };
}

export async function apiExecuteBinanceOrder(payload: LiveExecutionPayload): Promise<{
  ok: boolean;
  isTestnet?: boolean;
  marketMode?: MarketMode;
  orderId?: string;
  status?: string;
  executedQty?: number;
  price?: number;
  slOrderId?: string | null;
  tpOrderId?: string | null;
  geoBlocked?: boolean;
  error?: string;
}> {
  const worker = await tryWorkerFetch<{
    ok: boolean;
    isTestnet?: boolean;
    marketMode?: MarketMode;
    orderId?: string;
    status?: string;
    executedQty?: number;
    price?: number;
    slOrderId?: string | null;
    tpOrderId?: string | null;
    geoBlocked?: boolean;
    error?: string;
  }>('/api/binance/execute', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (worker.workerHandled) return worker.data;

  return {
    ok: false,
    error:
      'Server-side Cloudflare Worker signer is required for live Binance execution (`npx wrangler pages dev dist` or Cloudflare Pages deployment) so your API Secret never leaves the backend vault.',
  };
}
