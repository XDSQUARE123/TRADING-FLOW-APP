import type { LiveExecutionPayload, MarketMode } from '../types/market';
import type { StrategyConfig } from '../types/strategy';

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

async function deriveLocalVaultKey(userId: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`depthflow-local-vault:${userId}`)
  );
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function toB64(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function maskKey(k: string): string {
  const c = k.trim();
  return c.length <= 8 ? '****' : `${c.slice(0, 4)}...${c.slice(-4)}`;
}

let workerBackendDetected: boolean | null = null;

async function tryWorkerFetch<T>(
  path: string,
  init?: RequestInit
): Promise<{ workerHandled: true; status: number; data: T } | { workerHandled: false }> {
  if (workerBackendDetected === false) {
    return { workerHandled: false };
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
      return { workerHandled: false };
    }
    const json = (await res.json()) as T & { code?: string };
    if (res.status === 503 && json?.code === 'D1_NOT_BOUND') {
      workerBackendDetected = false;
      return { workerHandled: false };
    }
    workerBackendDetected = true;
    return { workerHandled: true, status: res.status, data: json };
  } catch {
    workerBackendDetected = false;
    return { workerHandled: false };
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

  let maskedApiKey: string | null = null;
  if (rec.apiKeyEnc && rec.iv) {
    try {
      const aes = await deriveLocalVaultKey(rec.id);
      const [ivK] = rec.iv.split(':');
      const pt = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromB64(ivK) as BufferSource },
        aes,
        fromB64(rec.apiKeyEnc) as BufferSource
      );
      maskedApiKey = maskKey(new TextDecoder().decode(pt));
    } catch {
      maskedApiKey = null;
    }
  }

  return {
    authenticated: true,
    user: { id: rec.id, email: rec.email, name: rec.name, createdAt: rec.createdAt },
    settings: rec.settings,
    binanceKey: {
      connected: Boolean(maskedApiKey),
      maskedApiKey,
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

  if (params.apiKey.trim().length < 12 || params.apiSecret.trim().length < 12) {
    return { ok: false, error: 'Please provide valid Binance API Key and Secret strings.' };
  }
  const uid = localStorage.getItem(LOCAL_SESSION_KEY);
  const db = readLocalDb();
  const rec = Object.values(db).find((u) => u.id === uid);
  if (!rec) return { ok: false, error: 'Please sign in first.' };

  const aes = await deriveLocalVaultKey(rec.id);
  const ivK = crypto.getRandomValues(new Uint8Array(12));
  const ivS = crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder();
  const ctK = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: ivK },
    aes,
    enc.encode(params.apiKey.trim())
  );
  const ctS = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: ivS },
    aes,
    enc.encode(params.apiSecret.trim())
  );
  rec.apiKeyEnc = toB64(new Uint8Array(ctK));
  rec.apiSecretEnc = toB64(new Uint8Array(ctS));
  rec.iv = `${toB64(ivK)}:${toB64(ivS)}`;
  rec.isTestnet = params.isTestnet;
  rec.keyUpdatedAt = Date.now();
  db[rec.email] = rec;
  writeLocalDb(db);

  return {
    ok: true,
    binanceKey: {
      connected: true,
      maskedApiKey: maskKey(params.apiKey),
      isTestnet: params.isTestnet,
      updatedAt: rec.keyUpdatedAt,
    },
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
