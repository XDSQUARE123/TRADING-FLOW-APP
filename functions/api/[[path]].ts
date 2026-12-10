import type { D1Database, Env, EventContext } from '../_lib/types';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  decryptBinanceCredentials,
  decryptSecretValue,
  encryptBinanceCredentials,
  encryptSecretValue,
  hashPasswordPbkdf2,
  maskApiKey,
  readCookie,
  SESSION_COOKIE_NAME,
  signBinanceQuery,
  signSessionJwt,
  verifyPasswordPbkdf2,
  verifySessionJwt,
  type JwtSessionPayload,
} from '../_lib/crypto';
import {
  buildPreTradeVetoCacheKey,
  callGeminiGenerateContent,
  clampAutoOptimizeInterval,
  clampHourlyCallLimit,
  discoverLiveGeminiModels,
  getCachedVetoResponse,
  normalizeGeminiModel,
  setCachedVetoResponse,
} from '../_lib/aiAgent';
import { isValidGeminiTextModelId } from '../../src/constants/geminiModels';

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...(extraHeaders ?? {}),
    },
  });
}

function getSecrets(env: Env): { jwtSecret: string; masterKey: string } | null {
  const jwtSecret = env.JWT_SECRET?.trim();
  const masterKey = env.ENCRYPTION_MASTER_KEY?.trim();
  if (!jwtSecret || jwtSecret.length < 16 || !masterKey || masterKey.length < 16) {
    return null;
  }
  return { jwtSecret, masterKey };
}

async function getAuthenticatedUser(
  request: Request,
  env: Env
): Promise<JwtSessionPayload | null> {
  const token = readCookie(request.headers.get('Cookie'), SESSION_COOKIE_NAME);
  if (!token) return null;
  const secrets = getSecrets(env);
  if (!secrets) return null;
  return verifySessionJwt(token, secrets.jwtSecret);
}

function resolveBinanceBaseUrl(
  marketMode: 'spot' | 'futures',
  isTestnet: boolean,
  proxyUrl?: string
): string {
  const trimmedProxy = proxyUrl?.trim().replace(/\/+$/, '');
  if (trimmedProxy) {
    // Support custom relay prefix while preserving market/env subpath
    const targetHost =
      marketMode === 'spot'
        ? isTestnet
          ? 'https://testnet.binance.vision'
          : 'https://api.binance.com'
        : isTestnet
          ? 'https://testnet.binancefuture.com'
          : 'https://fapi.binance.com';
    return `${trimmedProxy}/${encodeURIComponent(targetHost)}`;
  }

  if (marketMode === 'spot') {
    return isTestnet ? 'https://testnet.binance.vision' : 'https://api.binance.com';
  }
  return isTestnet ? 'https://testnet.binancefuture.com' : 'https://fapi.binance.com';
}

async function binanceSignedRequest(params: {
  baseUrl: string;
  path: string;
  method: 'GET' | 'POST' | 'DELETE';
  queryParams: Record<string, string | number | boolean | undefined>;
  apiKey: string;
  apiSecret: string;
}): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params.queryParams)) {
    if (v !== undefined && v !== null && v !== '') {
      search.append(k, String(v));
    }
  }
  search.set('timestamp', String(Date.now()));
  search.set('recvWindow', '6000');

  const qs = search.toString();
  const signature = await signBinanceQuery(qs, params.apiSecret);
  const signedUrl = `${params.baseUrl}${params.path}?${qs}&signature=${signature}`;

  const res = await fetch(signedUrl, {
    method: params.method,
    headers: {
      'X-MBX-APIKEY': params.apiKey,
      Accept: 'application/json',
    },
  });

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = { msg: `HTTP ${res.status}` };
  }

  return { ok: res.ok, status: res.status, data };
}

function formatGeoBlockMessage(status: number, fallbackMsg: string): string {
  if (status === 451) {
    return 'Binance returned HTTP 451 (Region Restricted) for this edge location. Switch to Binance Testnet or configure BINANCE_PROXY_URL in your Cloudflare Worker settings to route through a non-restricted region.';
  }
  return fallbackMsg;
}

async function ensureSchemaBootstrapped(db: D1Database): Promise<void> {
  // Lightweight idempotent check so fresh local `wrangler pages dev` works even before manual migration
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS user_settings (
        user_id TEXT PRIMARY KEY,
        default_market TEXT NOT NULL DEFAULT 'spot',
        alert_sound INTEGER NOT NULL DEFAULT 0,
        active_money_plan_json TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS user_api_keys (
        user_id TEXT PRIMARY KEY,
        binance_api_key_enc TEXT NOT NULL,
        binance_api_secret_enc TEXT NOT NULL,
        iv TEXT NOT NULL,
        is_testnet INTEGER NOT NULL DEFAULT 1,
        permissions_json TEXT NOT NULL DEFAULT '{"spot":true,"futures":true}',
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS user_strategies (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        config_json TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS user_ai_config (
        user_id TEXT PRIMARY KEY,
        gemini_api_key_enc TEXT,
        gemini_api_key_iv TEXT,
        model TEXT NOT NULL DEFAULT 'gemini-3.8-flash',
        enabled INTEGER NOT NULL DEFAULT 0,
        pre_trade_veto INTEGER NOT NULL DEFAULT 0,
        auto_optimize_interval INTEGER NOT NULL DEFAULT 10,
        hourly_call_limit INTEGER NOT NULL DEFAULT 0,
        auto_diagnose_losses INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare('ALTER TABLE user_ai_config ADD COLUMN auto_diagnose_losses INTEGER DEFAULT 1')
    .run()
    .catch(() => null);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS ai_agent_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        symbol TEXT,
        decision TEXT,
        summary TEXT,
        payload_json TEXT,
        created_at INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_ai_agent_logs_user_created ON ai_agent_logs(user_id, created_at DESC)`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS ai_learned_lessons (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        source_trade_id TEXT,
        symbol TEXT,
        market_mode TEXT,
        category TEXT,
        lesson_text TEXT NOT NULL,
        root_cause TEXT,
        confidence REAL NOT NULL DEFAULT 0.6,
        times_validated INTEGER NOT NULL DEFAULT 1,
        pinned INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_ai_learned_lessons_user_active ON ai_learned_lessons(user_id, active, pinned DESC, confidence DESC, updated_at DESC)`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS ai_brain_state (
        user_id TEXT PRIMARY KEY,
        weights_json TEXT NOT NULL,
        total_trades_learned INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
}

const rateLimitBuckets = new Map<string, number[]>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (rateLimitBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= maxRequests) {
    rateLimitBuckets.set(key, hits);
    return false;
  }
  hits.push(now);
  rateLimitBuckets.set(key, hits);
  return true;
}

function verifyCsrfOrigin(request: Request, requestUrl: URL): boolean {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      return new URL(origin).origin === requestUrl.origin;
    } catch {
      return false;
    }
  }
  const secFetchSite = request.headers.get('Sec-Fetch-Site');
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  return true;
}

export const onRequest = async (context: EventContext): Promise<Response> => {
  const { request, env } = context;
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  const method = request.method.toUpperCase();

  if (!verifyCsrfOrigin(request, url)) {
    return jsonResponse(
      { ok: false, error: 'CSRF origin verification failed.' },
      403
    );
  }

  if (route === 'health' && method === 'GET') {
    return jsonResponse({
      ok: true,
      d1Bound: Boolean(env.DB),
      timestamp: Date.now(),
    });
  }

  const db = env.DB;
  if (!db) {
    return jsonResponse(
      {
        ok: false,
        code: 'D1_NOT_BOUND',
        error: 'Cloudflare D1 binding (DB) is not attached in this runtime.',
      },
      503
    );
  }

  await ensureSchemaBootstrapped(db);
  const secrets = getSecrets(env);
  if (!secrets) {
    return jsonResponse(
      {
        ok: false,
        code: 'SERVER_MISCONFIGURED',
        error: 'Server cryptographic secrets (JWT_SECRET and ENCRYPTION_MASTER_KEY) are not configured.',
      },
      503
    );
  }
  const { jwtSecret, masterKey } = secrets;

  // =========================================================================
  // AUTHENTICATION ROUTES
  // =========================================================================
  if (route === 'auth/register' && method === 'POST') {
    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!checkRateLimit(`register:${clientIp}`, 10, 60_000)) {
      return jsonResponse(
        { ok: false, error: 'Too Many Requests. Please wait a minute before registering.' },
        429,
        { 'Retry-After': '60' }
      );
    }
    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      password?: string;
      name?: string;
    };
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';
    const name = (body.name ?? '').trim() || email.split('@')[0] || 'Trader';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ ok: false, error: 'Please enter a valid email address.' }, 400);
    }
    if (password.length < 8) {
      return jsonResponse(
        { ok: false, error: 'Password must be at least 8 characters long.' },
        400
      );
    }

    const existing = await db
      .prepare('SELECT id FROM users WHERE email = ?')
      .bind(email)
      .first<{ id: string }>();
    if (existing) {
      return jsonResponse(
        { ok: false, error: 'An account with this email already exists. Please sign in.' },
        409
      );
    }

    const userId = `usr_${crypto.randomUUID().replace(/-/g, '')}`;
    const now = Date.now();
    const { hash, salt } = await hashPasswordPbkdf2(password);

    await db
      .prepare(
        'INSERT INTO users (id, email, name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(userId, email, name.slice(0, 64), hash, salt, now)
      .run();

    await db
      .prepare(
        'INSERT INTO user_settings (user_id, default_market, alert_sound, active_money_plan_json, updated_at) VALUES (?, ?, ?, ?, ?)'
      )
      .bind(userId, 'spot', 0, '{}', now)
      .run();

    const token = await signSessionJwt({ sub: userId, email, name: name.slice(0, 64) }, jwtSecret);
    return jsonResponse(
      {
        ok: true,
        user: { id: userId, email, name: name.slice(0, 64), createdAt: now },
      },
      201,
      { 'Set-Cookie': buildSessionCookie(token, request.url) }
    );
  }

  if (route === 'auth/login' && method === 'POST') {
    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!checkRateLimit(`login:${clientIp}`, 15, 60_000)) {
      return jsonResponse(
        { ok: false, error: 'Too Many Requests. Please wait before retrying login.' },
        429,
        { 'Retry-After': '60' }
      );
    }
    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      password?: string;
    };
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';

    const userRow = await db
      .prepare(
        'SELECT id, email, name, password_hash, password_salt, created_at FROM users WHERE email = ?'
      )
      .bind(email)
      .first<{
        id: string;
        email: string;
        name: string;
        password_hash: string;
        password_salt: string;
        created_at: number;
      }>();

    if (!userRow) {
      return jsonResponse({ ok: false, error: 'Invalid email or password.' }, 401);
    }

    const valid = await verifyPasswordPbkdf2(
      password,
      userRow.password_hash,
      userRow.password_salt
    );
    if (!valid) {
      return jsonResponse({ ok: false, error: 'Invalid email or password.' }, 401);
    }

    const token = await signSessionJwt(
      { sub: userRow.id, email: userRow.email, name: userRow.name },
      jwtSecret
    );
    return jsonResponse(
      {
        ok: true,
        user: {
          id: userRow.id,
          email: userRow.email,
          name: userRow.name,
          createdAt: userRow.created_at,
        },
      },
      200,
      { 'Set-Cookie': buildSessionCookie(token, request.url) }
    );
  }

  if (route === 'auth/logout' && method === 'POST') {
    return jsonResponse({ ok: true }, 200, {
      'Set-Cookie': buildClearSessionCookie(request.url),
    });
  }

  if (route === 'auth/me' && method === 'GET') {
    const session = await getAuthenticatedUser(request, env);
    if (!session) {
      return jsonResponse({ ok: true, authenticated: false, user: null });
    }

    const userRow = await db
      .prepare('SELECT id, email, name, created_at FROM users WHERE id = ?')
      .bind(session.sub)
      .first<{ id: string; email: string; name: string; created_at: number }>();

    if (!userRow) {
      return jsonResponse({ ok: true, authenticated: false, user: null }, 200, {
        'Set-Cookie': buildClearSessionCookie(request.url),
      });
    }

    const settingsRow = await db
      .prepare(
        'SELECT default_market, alert_sound, active_money_plan_json FROM user_settings WHERE user_id = ?'
      )
      .bind(userRow.id)
      .first<{
        default_market: string;
        alert_sound: number;
        active_money_plan_json: string;
      }>();

    const keyRow = await db
      .prepare(
        'SELECT binance_api_key_enc, binance_api_secret_enc, iv, is_testnet, permissions_json, updated_at FROM user_api_keys WHERE user_id = ?'
      )
      .bind(userRow.id)
      .first<{
        binance_api_key_enc: string;
        binance_api_secret_enc: string;
        iv: string;
        is_testnet: number;
        permissions_json: string;
        updated_at: number;
      }>();

    let apiKeySummary: {
      connected: boolean;
      maskedApiKey: string | null;
      isTestnet: boolean;
      updatedAt: number | null;
    } = {
      connected: false,
      maskedApiKey: null,
      isTestnet: true,
      updatedAt: null,
    };

    if (keyRow) {
      try {
        const decrypted = await decryptBinanceCredentials(
          keyRow.binance_api_key_enc,
          keyRow.binance_api_secret_enc,
          keyRow.iv,
          masterKey
        );
        apiKeySummary = {
          connected: true,
          maskedApiKey: maskApiKey(decrypted.apiKey),
          isTestnet: Boolean(keyRow.is_testnet),
          updatedAt: keyRow.updated_at,
        };
      } catch {
        apiKeySummary = {
          connected: false,
          maskedApiKey: null,
          isTestnet: Boolean(keyRow.is_testnet),
          updatedAt: null,
        };
      }
    }

    return jsonResponse({
      ok: true,
      authenticated: true,
      user: {
        id: userRow.id,
        email: userRow.email,
        name: userRow.name,
        createdAt: userRow.created_at,
      },
      settings: {
        defaultMarket: settingsRow?.default_market === 'futures' ? 'futures' : 'spot',
        alertSound: Boolean(settingsRow?.alert_sound),
        activeMoneyPlanJson: settingsRow?.active_money_plan_json ?? '{}',
      },
      binanceKey: apiKeySummary,
    });
  }

  // Require authentication for all remaining routes
  const session = await getAuthenticatedUser(request, env);
  if (!session) {
    return jsonResponse({ ok: false, error: 'Authentication required. Please sign in.' }, 401);
  }

  if (route === 'auth/profile' && method === 'PUT') {
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      currentPassword?: string;
      newPassword?: string;
    };

    const userRow = await db
      .prepare('SELECT id, email, name, password_hash, password_salt FROM users WHERE id = ?')
      .bind(session.sub)
      .first<{
        id: string;
        email: string;
        name: string;
        password_hash: string;
        password_salt: string;
      }>();

    if (!userRow) {
      return jsonResponse({ ok: false, error: 'User not found.' }, 404);
    }

    const nextName = body.name?.trim() ? body.name.trim().slice(0, 64) : userRow.name;

    if (body.newPassword) {
      if (body.newPassword.length < 8) {
        return jsonResponse(
          { ok: false, error: 'New password must be at least 8 characters.' },
          400
        );
      }
      const curValid = await verifyPasswordPbkdf2(
        body.currentPassword ?? '',
        userRow.password_hash,
        userRow.password_salt
      );
      if (!curValid) {
        return jsonResponse({ ok: false, error: 'Current password is incorrect.' }, 400);
      }
      const { hash, salt } = await hashPasswordPbkdf2(body.newPassword);
      await db
        .prepare('UPDATE users SET name = ?, password_hash = ?, password_salt = ? WHERE id = ?')
        .bind(nextName, hash, salt, userRow.id)
        .run();
    } else {
      await db.prepare('UPDATE users SET name = ? WHERE id = ?').bind(nextName, userRow.id).run();
    }

    const refreshedToken = await signSessionJwt(
      { sub: userRow.id, email: userRow.email, name: nextName },
      jwtSecret
    );
    return jsonResponse(
      { ok: true, user: { id: userRow.id, email: userRow.email, name: nextName } },
      200,
      { 'Set-Cookie': buildSessionCookie(refreshedToken, request.url) }
    );
  }

  // =========================================================================
  // USER SETTINGS & CLOUD STRATEGIES
  // =========================================================================
  if (route === 'settings' && method === 'PUT') {
    const body = (await request.json().catch(() => ({}))) as {
      defaultMarket?: string;
      alertSound?: boolean;
      activeMoneyPlanJson?: string;
    };
    const existing = await db
      .prepare(
        'SELECT default_market, alert_sound, active_money_plan_json FROM user_settings WHERE user_id = ?'
      )
      .bind(session.sub)
      .first<{
        default_market: string;
        alert_sound: number;
        active_money_plan_json: string;
      }>();

    const defaultMarket =
      body.defaultMarket === 'futures'
        ? 'futures'
        : body.defaultMarket === 'spot'
          ? 'spot'
          : existing?.default_market ?? 'spot';
    const alertSound =
      body.alertSound !== undefined ? (body.alertSound ? 1 : 0) : existing?.alert_sound ?? 0;
    const planJson = body.activeMoneyPlanJson ?? existing?.active_money_plan_json ?? '{}';

    await db
      .prepare(
        `INSERT INTO user_settings (user_id, default_market, alert_sound, active_money_plan_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           default_market = excluded.default_market,
           alert_sound = excluded.alert_sound,
           active_money_plan_json = excluded.active_money_plan_json,
           updated_at = excluded.updated_at`
      )
      .bind(session.sub, defaultMarket, alertSound, planJson, Date.now())
      .run();

    return jsonResponse({ ok: true });
  }

  if (route === 'strategies' && method === 'GET') {
    const rows = await db
      .prepare('SELECT config_json FROM user_strategies WHERE user_id = ? ORDER BY updated_at DESC')
      .bind(session.sub)
      .all<{ config_json: string }>();

    const strategies = (rows.results ?? [])
      .map((r) => {
        try {
          return JSON.parse(r.config_json) as unknown;
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    return jsonResponse({ ok: true, strategies });
  }

  if (route === 'strategies' && method === 'PUT') {
    const body = (await request.json().catch(() => ({}))) as {
      strategies?: Array<{ id: string; name: string } & Record<string, unknown>>;
    };
    const list = Array.isArray(body.strategies) ? body.strategies.slice(0, 30) : [];
    const now = Date.now();

    for (const strat of list) {
      if (!strat?.id || !strat?.name) continue;
      await db
        .prepare(
          `INSERT INTO user_strategies (id, user_id, name, config_json, is_active, updated_at)
           VALUES (?, ?, ?, ?, 1, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             config_json = excluded.config_json,
             updated_at = excluded.updated_at
           WHERE user_id = excluded.user_id`
        )
        .bind(
          `${session.sub}:${strat.id}`,
          session.sub,
          String(strat.name).slice(0, 80),
          JSON.stringify(strat),
          now
        )
        .run();
    }

    return jsonResponse({ ok: true, syncedCount: list.length, updatedAt: now });
  }

  // =========================================================================
  // ZERO-TRUST BINANCE API VAULT & MANUAL EXECUTION
  // =========================================================================
  if (route === 'binance/keys' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      apiKey?: string;
      apiSecret?: string;
      isTestnet?: boolean;
    };
    const apiKey = (body.apiKey ?? '').trim();
    const apiSecret = (body.apiSecret ?? '').trim();
    const isTestnet = body.isTestnet !== false;

    if (apiKey.length < 12 || apiSecret.length < 12) {
      return jsonResponse(
        { ok: false, error: 'Please provide valid Binance API Key and Secret strings.' },
        400
      );
    }

    const encrypted = await encryptBinanceCredentials(apiKey, apiSecret, masterKey);
    const now = Date.now();

    await db
      .prepare(
        `INSERT INTO user_api_keys (user_id, binance_api_key_enc, binance_api_secret_enc, iv, is_testnet, permissions_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           binance_api_key_enc = excluded.binance_api_key_enc,
           binance_api_secret_enc = excluded.binance_api_secret_enc,
           iv = excluded.iv,
           is_testnet = excluded.is_testnet,
           updated_at = excluded.updated_at`
      )
      .bind(
        session.sub,
        encrypted.apiKeyEnc,
        encrypted.apiSecretEnc,
        encrypted.iv,
        isTestnet ? 1 : 0,
        JSON.stringify({ spot: true, futures: true }),
        now
      )
      .run();

    return jsonResponse({
      ok: true,
      binanceKey: {
        connected: true,
        maskedApiKey: maskApiKey(apiKey),
        isTestnet,
        updatedAt: now,
      },
    });
  }

  if (route === 'binance/keys' && method === 'DELETE') {
    await db.prepare('DELETE FROM user_api_keys WHERE user_id = ?').bind(session.sub).run();
    return jsonResponse({ ok: true });
  }

  if (route === 'binance/test' && method === 'POST') {
    const keyRow = await db
      .prepare(
        'SELECT binance_api_key_enc, binance_api_secret_enc, iv, is_testnet FROM user_api_keys WHERE user_id = ?'
      )
      .bind(session.sub)
      .first<{
        binance_api_key_enc: string;
        binance_api_secret_enc: string;
        iv: string;
        is_testnet: number;
      }>();

    if (!keyRow) {
      return jsonResponse(
        { ok: false, error: 'No Binance API key saved. Save your API key first.' },
        400
      );
    }

    const isTestnet = Boolean(keyRow.is_testnet);
    const { apiKey, apiSecret } = await decryptBinanceCredentials(
      keyRow.binance_api_key_enc,
      keyRow.binance_api_secret_enc,
      keyRow.iv,
      masterKey
    );

    const spotBase = resolveBinanceBaseUrl('spot', isTestnet, env.BINANCE_PROXY_URL);
    const futBase = resolveBinanceBaseUrl('futures', isTestnet, env.BINANCE_PROXY_URL);

    const [spotRes, futRes] = await Promise.allSettled([
      binanceSignedRequest({
        baseUrl: spotBase,
        path: '/api/v3/account',
        method: 'GET',
        queryParams: {},
        apiKey,
        apiSecret,
      }),
      binanceSignedRequest({
        baseUrl: futBase,
        path: '/fapi/v2/account',
        method: 'GET',
        queryParams: {},
        apiKey,
        apiSecret,
      }),
    ]);

    let spotUsdt: number | null = null;
    let futuresUsdt: number | null = null;
    let spotOk = false;
    let futuresOk = false;
    let errorDetail = '';

    if (spotRes.status === 'fulfilled') {
      if (spotRes.value.status === 451) {
        return jsonResponse(
          {
            ok: false,
            geoBlocked: true,
            error: formatGeoBlockMessage(451, ''),
          },
          451
        );
      }
      if (spotRes.value.ok) {
        spotOk = true;
        const balances = Array.isArray(spotRes.value.data.balances)
          ? (spotRes.value.data.balances as Array<{ asset: string; free: string }>)
          : [];
        const usdtRow = balances.find((b) => b.asset === 'USDT');
        spotUsdt = usdtRow ? Number(usdtRow.free) || 0 : 0;
      } else {
        errorDetail = String(spotRes.value.data.msg || `Spot HTTP ${spotRes.value.status}`);
      }
    }

    if (futRes.status === 'fulfilled') {
      if (futRes.value.status === 451 && !spotOk) {
        return jsonResponse(
          {
            ok: false,
            geoBlocked: true,
            error: formatGeoBlockMessage(451, ''),
          },
          451
        );
      }
      if (futRes.value.ok) {
        futuresOk = true;
        const assets = Array.isArray(futRes.value.data.assets)
          ? (futRes.value.data.assets as Array<{ asset: string; availableBalance: string }>)
          : [];
        const usdtAsset = assets.find((a) => a.asset === 'USDT');
        futuresUsdt = usdtAsset ? Number(usdtAsset.availableBalance) || 0 : 0;
      } else if (!spotOk) {
        errorDetail = String(futRes.value.data.msg || `Futures HTTP ${futRes.value.status}`);
      }
    }

    if (!spotOk && !futuresOk) {
      return jsonResponse(
        {
          ok: false,
          error:
            errorDetail ||
            'Binance rejected the API key/secret or key does not match selected environment (Testnet vs Mainnet).',
        },
        400
      );
    }

    return jsonResponse({
      ok: true,
      isTestnet,
      spotConnected: spotOk,
      futuresConnected: futuresOk,
      spotUsdtBalance: spotUsdt,
      futuresUsdtBalance: futuresUsdt,
    });
  }

  if (route === 'binance/execute' && method === 'POST') {
    if (!checkRateLimit(`execute:${session.sub}`, 20, 60_000)) {
      return jsonResponse(
        { ok: false, error: 'Too Many Requests. Execution rate limit exceeded.' },
        429,
        { 'Retry-After': '60' }
      );
    }
    const keyRow = await db
      .prepare(
        'SELECT binance_api_key_enc, binance_api_secret_enc, iv, is_testnet FROM user_api_keys WHERE user_id = ?'
      )
      .bind(session.sub)
      .first<{
        binance_api_key_enc: string;
        binance_api_secret_enc: string;
        iv: string;
        is_testnet: number;
      }>();

    if (!keyRow) {
      return jsonResponse(
        { ok: false, error: 'Connect your Binance API key in Settings before executing.' },
        400
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      marketMode?: 'spot' | 'futures';
      symbol?: string;
      direction?: 'LONG' | 'SHORT';
      orderType?: 'MARKET' | 'LIMIT' | 'POST_ONLY' | 'STOP_LIMIT';
      quantity?: number;
      quoteOrderUsd?: number;
      price?: number;
      stopPrice?: number;
      leverage?: number;
      marginMode?: 'ISOLATED' | 'CROSS';
      reduceOnly?: boolean;
      attachTpSl?: boolean;
      stopLossPrice?: number;
      takeProfitPrice?: number;
      tpSplits?: number[];
    };

    const marketMode = body.marketMode === 'futures' ? 'futures' : 'spot';
    const symbol = (body.symbol ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const direction = body.direction === 'SHORT' ? 'SHORT' : 'LONG';
    const orderType = body.orderType ?? 'LIMIT';

    if (!symbol.endsWith('USDT')) {
      return jsonResponse({ ok: false, error: 'Invalid USDT trading pair symbol.' }, 400);
    }

    // BINANCE MIN_NOTIONAL GUARD ($10 Spot / $5 USD-M Futures) + Partial TP Leg Check
    const minNotionalUsd = marketMode === 'spot' ? 10 : 5;
    const rawQty = Number(body.quantity) || 0;
    const estPrice = Math.max(0, Number(body.price) || Number(body.stopPrice) || 0);
    const useQuoteOrderQty =
      marketMode === 'spot' &&
      orderType === 'MARKET' &&
      direction === 'LONG' &&
      Number(body.quoteOrderUsd) > 0;
    const estNotionalUsd = useQuoteOrderQty
      ? Number(body.quoteOrderUsd)
      : estPrice > 0 && rawQty > 0
        ? estPrice * rawQty
        : Number(body.quoteOrderUsd) > 0 && orderType === 'MARKET'
          ? Number(body.quoteOrderUsd)
          : 0;

    if (estNotionalUsd <= 0 || estNotionalUsd + 1e-6 < minNotionalUsd) {
      return jsonResponse(
        {
          ok: false,
          error: `MIN_NOTIONAL Guard: Order value ($${estNotionalUsd.toFixed(
            2
          )} USDT) is below Binance ${
            marketMode === 'spot' ? 'Spot' : 'USD-M Futures'
          } minimum ($${minNotionalUsd.toFixed(2)} USDT).`,
        },
        400
      );
    }

    if (estNotionalUsd > 0 && Array.isArray(body.tpSplits) && body.tpSplits.length > 1) {
      const subMinLeg = body.tpSplits.find(
        (pct) => Number(pct) > 0 && estNotionalUsd * (Number(pct) / 100) + 1e-6 < minNotionalUsd
      );
      if (subMinLeg !== undefined) {
        return jsonResponse(
          {
            ok: false,
            error: `MIN_NOTIONAL Partial TP Guard: A ${subMinLeg}% partial TP leg ($${(
              estNotionalUsd *
              (Number(subMinLeg) / 100)
            ).toFixed(
              2
            )} USDT) is below Binance's $${minNotionalUsd} USDT minimum. Consolidate into a single Close-Position TP or increase notional.`,
          },
          400
        );
      }
    }

    // STRICT SPOT ISOLATION RULE: Never permit Short orders on Spot
    if (marketMode === 'spot' && direction === 'SHORT') {
      return jsonResponse(
        { ok: false, error: 'Spot short selling / margin borrowing is strictly disabled.' },
        400
      );
    }

    const isTestnet = Boolean(keyRow.is_testnet);
    const { apiKey, apiSecret } = await decryptBinanceCredentials(
      keyRow.binance_api_key_enc,
      keyRow.binance_api_secret_enc,
      keyRow.iv,
      masterKey
    );

    const baseUrl = resolveBinanceBaseUrl(marketMode, isTestnet, env.BINANCE_PROXY_URL);
    const side = direction === 'LONG' ? 'BUY' : 'SELL';
    const closeSide = side === 'BUY' ? 'SELL' : 'BUY';

    // Format quantity cleanly to avoid LOT_SIZE precision errors on standard pairs
    const formattedQty =
      rawQty >= 100
        ? Math.floor(rawQty).toString()
        : rawQty >= 1
          ? rawQty.toFixed(2)
          : rawQty.toFixed(4);

    if (marketMode === 'spot') {
      const spotQuery: Record<string, string | number | boolean | undefined> = {
        symbol,
        side,
      };

      if (orderType === 'MARKET') {
        spotQuery.type = 'MARKET';
        if (side === 'BUY' && body.quoteOrderUsd && body.quoteOrderUsd >= 5) {
          spotQuery.quoteOrderQty = Number(body.quoteOrderUsd).toFixed(2);
        } else {
          spotQuery.quantity = formattedQty;
        }
      } else if (orderType === 'POST_ONLY') {
        spotQuery.type = 'LIMIT_MAKER';
        spotQuery.quantity = formattedQty;
        spotQuery.price = Number(body.price).toString();
      } else if (orderType === 'STOP_LIMIT') {
        spotQuery.type = 'STOP_LOSS_LIMIT';
        spotQuery.timeInForce = 'GTC';
        spotQuery.quantity = formattedQty;
        spotQuery.price = Number(body.price).toString();
        spotQuery.stopPrice = Number(body.stopPrice || body.price).toString();
      } else {
        spotQuery.type = 'LIMIT';
        spotQuery.timeInForce = 'GTC';
        spotQuery.quantity = formattedQty;
        spotQuery.price = Number(body.price).toString();
      }

      const orderRes = await binanceSignedRequest({
        baseUrl,
        path: '/api/v3/order',
        method: 'POST',
        queryParams: spotQuery,
        apiKey,
        apiSecret,
      });

      if (orderRes.status === 451) {
        return jsonResponse(
          { ok: false, geoBlocked: true, error: formatGeoBlockMessage(451, '') },
          451
        );
      }
      if (!orderRes.ok) {
        return jsonResponse(
          {
            ok: false,
            error: String(orderRes.data.msg || `Binance Spot error (${orderRes.status})`),
          },
          400
        );
      }

      return jsonResponse({
        ok: true,
        isTestnet,
        marketMode: 'spot',
        orderId: String(orderRes.data.orderId ?? ''),
        status: String(orderRes.data.status ?? 'NEW'),
        executedQty: Number(orderRes.data.executedQty ?? formattedQty),
        price: Number(orderRes.data.price || body.price || 0),
        slOrderId: null,
        tpOrderId: null,
      });
    }

    // USD-M FUTURES EXECUTION FLOW:
    // 1. Sync Margin Type (ISOLATED / CROSSED) — ignore "No need to change margin type" (-4046)
    const futuresMarginType = body.marginMode === 'CROSS' ? 'CROSSED' : 'ISOLATED';
    await binanceSignedRequest({
      baseUrl,
      path: '/fapi/v1/marginType',
      method: 'POST',
      queryParams: { symbol, marginType: futuresMarginType },
      apiKey,
      apiSecret,
    }).catch(() => null);

    // 2. Sync Leverage (1x–125x)
    const leverage = Math.max(1, Math.min(125, Math.round(Number(body.leverage) || 5)));
    const levRes = await binanceSignedRequest({
      baseUrl,
      path: '/fapi/v1/leverage',
      method: 'POST',
      queryParams: { symbol, leverage },
      apiKey,
      apiSecret,
    });

    if (levRes.status === 451) {
      return jsonResponse(
        { ok: false, geoBlocked: true, error: formatGeoBlockMessage(451, '') },
        451
      );
    }

    // 3. Submit Primary Futures Order
    const futQuery: Record<string, string | number | boolean | undefined> = {
      symbol,
      side,
      quantity: formattedQty,
    };
    if (body.reduceOnly) {
      futQuery.reduceOnly = 'true';
    }

    if (orderType === 'MARKET') {
      futQuery.type = 'MARKET';
    } else if (orderType === 'POST_ONLY') {
      futQuery.type = 'LIMIT';
      futQuery.timeInForce = 'GTX'; // Binance Futures Post-Only
      futQuery.price = Number(body.price).toString();
    } else if (orderType === 'STOP_LIMIT') {
      futQuery.type = 'STOP';
      futQuery.timeInForce = 'GTC';
      futQuery.price = Number(body.price).toString();
      futQuery.stopPrice = Number(body.stopPrice || body.price).toString();
    } else {
      futQuery.type = 'LIMIT';
      futQuery.timeInForce = 'GTC';
      futQuery.price = Number(body.price).toString();
    }

    const orderRes = await binanceSignedRequest({
      baseUrl,
      path: '/fapi/v1/order',
      method: 'POST',
      queryParams: futQuery,
      apiKey,
      apiSecret,
    });

    if (!orderRes.ok) {
      return jsonResponse(
        {
          ok: false,
          error: String(orderRes.data.msg || `Binance Futures error (${orderRes.status})`),
        },
        400
      );
    }

    // 4. Optional Attached Stop Loss / Take Profit Close-Position Orders
    let slOrderId: string | null = null;
    let tpOrderId: string | null = null;

    if (body.attachTpSl) {
      if (body.stopLossPrice && body.stopLossPrice > 0) {
        const slRes = await binanceSignedRequest({
          baseUrl,
          path: '/fapi/v1/order',
          method: 'POST',
          queryParams: {
            symbol,
            side: closeSide,
            type: 'STOP_MARKET',
            stopPrice: Number(body.stopLossPrice).toString(),
            closePosition: 'true',
            workingType: 'MARK_PRICE',
          },
          apiKey,
          apiSecret,
        }).catch(() => null);
        if (slRes?.ok) slOrderId = String(slRes.data.orderId ?? '');
      }

      if (body.takeProfitPrice && body.takeProfitPrice > 0) {
        const tpRes = await binanceSignedRequest({
          baseUrl,
          path: '/fapi/v1/order',
          method: 'POST',
          queryParams: {
            symbol,
            side: closeSide,
            type: 'TAKE_PROFIT_MARKET',
            stopPrice: Number(body.takeProfitPrice).toString(),
            closePosition: 'true',
            workingType: 'MARK_PRICE',
          },
          apiKey,
          apiSecret,
        }).catch(() => null);
        if (tpRes?.ok) tpOrderId = String(tpRes.data.orderId ?? '');
      }
    }

    return jsonResponse({
      ok: true,
      isTestnet,
      marketMode: 'futures',
      orderId: String(orderRes.data.orderId ?? ''),
      status: String(orderRes.data.status ?? 'NEW'),
      executedQty: Number(orderRes.data.executedQty ?? formattedQty),
      price: Number(orderRes.data.avgPrice || orderRes.data.price || body.price || 0),
      slOrderId,
      tpOrderId,
    });
  }

  // =========================================================================
  // GEMINI AI QUANT AGENT VAULT & QUOTA-SAFE PROXY (/api/ai/*)
  // =========================================================================
  if (route === 'ai/config' && method === 'GET') {
    const row = await db
      .prepare(
        `SELECT gemini_api_key_enc, gemini_api_key_iv, model, enabled, pre_trade_veto, auto_optimize_interval, hourly_call_limit, auto_diagnose_losses
         FROM user_ai_config WHERE user_id = ?`
      )
      .bind(session.sub)
      .first<{
        gemini_api_key_enc: string | null;
        gemini_api_key_iv: string | null;
        model: string;
        enabled: number;
        pre_trade_veto: number;
        auto_optimize_interval: number;
        hourly_call_limit: number;
        auto_diagnose_losses: number | null;
      }>();

    let hasKey = false;
    let maskedKey: string | null = null;
    if (row?.gemini_api_key_enc && row?.gemini_api_key_iv) {
      try {
        const plain = await decryptSecretValue(
          row.gemini_api_key_enc,
          row.gemini_api_key_iv,
          masterKey
        );
        hasKey = Boolean(plain);
        maskedKey = plain ? maskApiKey(plain) : null;
      } catch {
        hasKey = false;
        maskedKey = null;
      }
    }

    const oneHourAgo = Date.now() - 3_600_000;
    const countRow = await db
      .prepare(
        'SELECT COUNT(*) AS cnt FROM ai_agent_logs WHERE user_id = ? AND created_at >= ?'
      )
      .bind(session.sub, oneHourAgo)
      .first<{ cnt: number }>();

    return jsonResponse({
      ok: true,
      hasKey,
      maskedKey,
      model: normalizeGeminiModel(row?.model),
      enabled: Boolean(row?.enabled),
      preTradeVeto: Boolean(row?.pre_trade_veto),
      autoOptimizeInterval: clampAutoOptimizeInterval(row?.auto_optimize_interval),
      hourlyCallLimit: clampHourlyCallLimit(row?.hourly_call_limit),
      autoDiagnoseLosses: row?.auto_diagnose_losses === undefined || row?.auto_diagnose_losses === null ? true : Boolean(row.auto_diagnose_losses),
      callsUsedLastHour: Number(countRow?.cnt ?? 0),
    });
  }

  if (route === 'ai/config' && method === 'PUT') {
    const body = (await request.json().catch(() => ({}))) as {
      geminiApiKey?: string;
      model?: string;
      enabled?: boolean;
      preTradeVeto?: boolean;
      autoOptimizeInterval?: number;
      hourlyCallLimit?: number;
      autoDiagnoseLosses?: boolean;
    };

    const existing = await db
      .prepare(
        `SELECT gemini_api_key_enc, gemini_api_key_iv, model, enabled, pre_trade_veto, auto_optimize_interval, hourly_call_limit, auto_diagnose_losses
         FROM user_ai_config WHERE user_id = ?`
      )
      .bind(session.sub)
      .first<{
        gemini_api_key_enc: string | null;
        gemini_api_key_iv: string | null;
        model: string;
        enabled: number;
        pre_trade_veto: number;
        auto_optimize_interval: number;
        hourly_call_limit: number;
        auto_diagnose_losses: number | null;
      }>();

    let keyEnc = existing?.gemini_api_key_enc ?? null;
    let keyIv = existing?.gemini_api_key_iv ?? null;

    if (typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim().length > 0) {
      const trimmedKey = body.geminiApiKey.trim();
      if (trimmedKey.length < 20) {
        return jsonResponse(
          { ok: false, error: 'Please provide a valid Gemini API key (min 20 characters).' },
          400
        );
      }
      const enc = await encryptSecretValue(trimmedKey, masterKey);
      keyEnc = enc.cipherText;
      keyIv = enc.iv;
    }

    const nextModel = body.model !== undefined ? normalizeGeminiModel(body.model) : normalizeGeminiModel(existing?.model);
    const nextEnabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing?.enabled ?? 0;
    const nextPreTradeVeto =
      body.preTradeVeto !== undefined ? (body.preTradeVeto ? 1 : 0) : existing?.pre_trade_veto ?? 0;
    const nextInterval =
      body.autoOptimizeInterval !== undefined
        ? clampAutoOptimizeInterval(body.autoOptimizeInterval)
        : clampAutoOptimizeInterval(existing?.auto_optimize_interval);
    const nextLimit =
      body.hourlyCallLimit !== undefined
        ? clampHourlyCallLimit(body.hourlyCallLimit)
        : existing?.hourly_call_limit !== undefined
          ? clampHourlyCallLimit(existing.hourly_call_limit)
          : 0;
    const nextAutoDiagnose =
      body.autoDiagnoseLosses !== undefined
        ? body.autoDiagnoseLosses
          ? 1
          : 0
        : existing?.auto_diagnose_losses ?? 1;
    const now = Date.now();

    await db
      .prepare(
        `INSERT INTO user_ai_config (
           user_id, gemini_api_key_enc, gemini_api_key_iv, model, enabled, pre_trade_veto, auto_optimize_interval, hourly_call_limit, auto_diagnose_losses, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           gemini_api_key_enc = excluded.gemini_api_key_enc,
           gemini_api_key_iv = excluded.gemini_api_key_iv,
           model = excluded.model,
           enabled = excluded.enabled,
           pre_trade_veto = excluded.pre_trade_veto,
           auto_optimize_interval = excluded.auto_optimize_interval,
           hourly_call_limit = excluded.hourly_call_limit,
           auto_diagnose_losses = excluded.auto_diagnose_losses,
           updated_at = excluded.updated_at`
      )
      .bind(
        session.sub,
        keyEnc,
        keyIv,
        nextModel,
        nextEnabled,
        nextPreTradeVeto,
        nextInterval,
        nextLimit,
        nextAutoDiagnose,
        now
      )
      .run();

    let maskedKey: string | null = null;
    if (keyEnc && keyIv) {
      try {
        const plain = await decryptSecretValue(keyEnc, keyIv, masterKey);
        maskedKey = plain ? maskApiKey(plain) : null;
      } catch {
        maskedKey = null;
      }
    }

    const oneHourAgo = now - 3_600_000;
    const countRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_agent_logs WHERE user_id = ? AND created_at >= ?')
      .bind(session.sub, oneHourAgo)
      .first<{ cnt: number }>();

    return jsonResponse({
      ok: true,
      config: {
        hasKey: Boolean(keyEnc && keyIv),
        maskedKey,
        model: nextModel,
        enabled: Boolean(nextEnabled),
        preTradeVeto: Boolean(nextPreTradeVeto),
        autoOptimizeInterval: nextInterval,
        hourlyCallLimit: nextLimit,
        autoDiagnoseLosses: Boolean(nextAutoDiagnose),
        callsUsedLastHour: Number(countRow?.cnt ?? 0),
      },
    });
  }

  if (route === 'ai/key' && method === 'DELETE') {
    await db
      .prepare(
        'UPDATE user_ai_config SET gemini_api_key_enc = NULL, gemini_api_key_iv = NULL, enabled = 0, updated_at = ? WHERE user_id = ?'
      )
      .bind(Date.now(), session.sub)
      .run();
    return jsonResponse({ ok: true });
  }

  if (route === 'ai/models' && method === 'GET') {
    const forceRefresh = url.searchParams.get('refresh') === '1';
    const row = await db
      .prepare('SELECT gemini_api_key_enc, gemini_api_key_iv FROM user_ai_config WHERE user_id = ?')
      .bind(session.sub)
      .first<{ gemini_api_key_enc: string | null; gemini_api_key_iv: string | null }>();

    let apiKey: string | null = null;
    if (row?.gemini_api_key_enc && row?.gemini_api_key_iv) {
      try {
        apiKey = await decryptSecretValue(row.gemini_api_key_enc, row.gemini_api_key_iv, masterKey);
      } catch {
        apiKey = null;
      }
    }

    const discovered = await discoverLiveGeminiModels({
      apiKey,
      cacheScope: session.sub,
      forceRefresh,
    });
    return jsonResponse({
      ok: true,
      source: discovered.source,
      models: discovered.models,
    });
  }

  if (route === 'ai/brain-state' && method === 'GET') {
    const row = await db
      .prepare(
        'SELECT weights_json, total_trades_learned, version, updated_at FROM ai_brain_state WHERE user_id = ?'
      )
      .bind(session.sub)
      .first<{
        weights_json: string;
        total_trades_learned: number;
        version: number;
        updated_at: number;
      }>();

    let state: unknown = null;
    if (row?.weights_json) {
      try {
        state = JSON.parse(row.weights_json);
      } catch {
        state = null;
      }
    }
    return jsonResponse({
      ok: true,
      state,
      totalTradesLearned: Number(row?.total_trades_learned ?? 0),
      version: Number(row?.version ?? 1),
      updatedAt: row?.updated_at ?? null,
    });
  }

  if (route === 'ai/brain-state' && method === 'PUT') {
    const body = (await request.json().catch(() => ({}))) as {
      state?: Record<string, unknown>;
      totalTradesLearned?: number;
      version?: number;
    };
    if (!body.state || typeof body.state !== 'object') {
      return jsonResponse({ ok: false, error: 'Brain state payload required.' }, 400);
    }
    const now = Date.now();
    await db
      .prepare(
        `INSERT INTO ai_brain_state (user_id, weights_json, total_trades_learned, version, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           weights_json = excluded.weights_json,
           total_trades_learned = excluded.total_trades_learned,
           version = excluded.version,
           updated_at = excluded.updated_at`
      )
      .bind(
        session.sub,
        JSON.stringify(body.state),
        Math.max(0, Math.round(Number(body.totalTradesLearned) || 0)),
        Math.max(1, Math.round(Number(body.version) || 1)),
        now
      )
      .run();
    return jsonResponse({ ok: true, updatedAt: now });
  }

  if (route === 'ai/lessons' && method === 'GET') {
    const rows = await db
      .prepare(
        `SELECT id, source_trade_id, symbol, market_mode, category, lesson_text, root_cause, confidence, times_validated, pinned, active, created_at, updated_at
         FROM ai_learned_lessons
         WHERE user_id = ? AND active = 1
         ORDER BY pinned DESC, confidence DESC, updated_at DESC
         LIMIT 50`
      )
      .bind(session.sub)
      .all<{
        id: string;
        source_trade_id: string | null;
        symbol: string | null;
        market_mode: string | null;
        category: string | null;
        lesson_text: string;
        root_cause: string | null;
        confidence: number;
        times_validated: number;
        pinned: number;
        active: number;
        created_at: number;
        updated_at: number;
      }>();

    const lessons = (rows.results ?? []).map((r) => ({
      id: r.id,
      sourceTradeId: r.source_trade_id,
      symbol: r.symbol,
      marketMode: r.market_mode,
      category: r.category,
      lessonText: r.lesson_text,
      rootCause: r.root_cause,
      confidence: r.confidence,
      timesValidated: r.times_validated,
      pinned: Boolean(r.pinned),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    return jsonResponse({ ok: true, lessons });
  }

  if (route.startsWith('ai/lessons/') && method === 'PATCH') {
    const lessonId = route.slice('ai/lessons/'.length).trim();
    const body = (await request.json().catch(() => ({}))) as { pinned?: boolean };
    await db
      .prepare('UPDATE ai_learned_lessons SET pinned = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .bind(body.pinned ? 1 : 0, Date.now(), lessonId, session.sub)
      .run();
    return jsonResponse({ ok: true });
  }

  if (route.startsWith('ai/lessons/') && method === 'DELETE') {
    const lessonId = route.slice('ai/lessons/'.length).trim();
    await db
      .prepare('UPDATE ai_learned_lessons SET active = 0, updated_at = ? WHERE id = ? AND user_id = ?')
      .bind(Date.now(), lessonId, session.sub)
      .run();
    return jsonResponse({ ok: true });
  }

  if (route === 'ai/logs' && method === 'GET') {
    const rows = await db
      .prepare(
        `SELECT id, action, symbol, decision, summary, payload_json, created_at
         FROM ai_agent_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
      )
      .bind(session.sub)
      .all<{
        id: string;
        action: string;
        symbol: string | null;
        decision: string | null;
        summary: string | null;
        payload_json: string | null;
        created_at: number;
      }>();

    const logs = (rows.results ?? []).map((r) => {
      let payload: unknown = null;
      if (r.payload_json) {
        try {
          payload = JSON.parse(r.payload_json);
        } catch {
          payload = null;
        }
      }
      return {
        id: r.id,
        action: r.action,
        symbol: r.symbol,
        decision: r.decision,
        summary: r.summary,
        payload,
        createdAt: r.created_at,
      };
    });

    return jsonResponse({ ok: true, logs });
  }

  if (route === 'ai/agent' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      action?: 'pre_trade_veto' | 'optimize_strategy' | 'copilot_chat' | 'trade_autopsy';
      symbol?: string;
      marketMode?: string;
      side?: string;
      tradeId?: string;
      candleCloseTime?: number | string;
      systemInstruction?: string;
      prompt?: string;
      contents?: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
      modelOverride?: string;
      autoFallback?: boolean;
    };

    const action = body.action;
    if (
      action !== 'pre_trade_veto' &&
      action !== 'optimize_strategy' &&
      action !== 'copilot_chat' &&
      action !== 'trade_autopsy'
    ) {
      return jsonResponse({ ok: false, error: 'Invalid AI agent action.' }, 400);
    }
    if (!body.prompt || typeof body.prompt !== 'string' || body.prompt.trim().length === 0) {
      return jsonResponse({ ok: false, error: 'Prompt is required.' }, 400);
    }

    const row = await db
      .prepare(
        `SELECT gemini_api_key_enc, gemini_api_key_iv, model, enabled, pre_trade_veto, hourly_call_limit
         FROM user_ai_config WHERE user_id = ?`
      )
      .bind(session.sub)
      .first<{
        gemini_api_key_enc: string | null;
        gemini_api_key_iv: string | null;
        model: string;
        enabled: number;
        pre_trade_veto: number;
        hourly_call_limit: number;
      }>();

    if (!row || !row.gemini_api_key_enc || !row.gemini_api_key_iv) {
      return jsonResponse(
        { ok: false, code: 'AI_KEY_MISSING', error: 'No Gemini API key configured in Settings.' },
        400
      );
    }
    if (!row.enabled) {
      return jsonResponse(
        { ok: false, code: 'AI_AGENT_DISABLED', error: 'Gemini AI Quant Agent is currently turned OFF.' },
        400
      );
    }

    const now = Date.now();

    // Duplicate-call guard ONLY for automated background trade_autopsy keyed by tradeId
    const autopsyLogId =
      action === 'trade_autopsy' && body.tradeId
        ? `autopsy_${session.sub}_${String(body.tradeId).replace(/[^a-zA-Z0-9_\-]/g, '')}`
        : null;

    if (autopsyLogId) {
      const existingAutopsy = await db
        .prepare('SELECT id, payload_json FROM ai_agent_logs WHERE id = ? AND user_id = ?')
        .bind(autopsyLogId, session.sub)
        .first<{ id: string; payload_json: string | null }>();
      if (existingAutopsy) {
        let parsedExisting: Record<string, unknown> | null = null;
        if (existingAutopsy.payload_json) {
          try {
            parsedExisting = JSON.parse(existingAutopsy.payload_json) as Record<string, unknown>;
          } catch {
            parsedExisting = null;
          }
        }
        return jsonResponse({
          ok: true,
          action,
          deduplicated: true,
          logId: existingAutopsy.id,
          data: parsedExisting,
        });
      }
    }

    let cacheKey: string | null = null;
    if (action === 'pre_trade_veto' && body.symbol && body.side) {
      cacheKey = buildPreTradeVetoCacheKey({
        userId: session.sub,
        marketMode: body.marketMode || 'futures',
        symbol: body.symbol,
        side: body.side,
        candleCloseTime: body.candleCloseTime ?? Math.floor(now / 60_000),
      });
      const cached = getCachedVetoResponse(cacheKey, now);
      if (cached) {
        return jsonResponse({ ...cached, cached: true });
      }
    }

    const limit = clampHourlyCallLimit(row.hourly_call_limit);
    const oneHourAgo = now - 3_600_000;
    const countRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_agent_logs WHERE user_id = ? AND created_at >= ?')
      .bind(session.sub, oneHourAgo)
      .first<{ cnt: number }>();

    const used = Number(countRow?.cnt ?? 0);
    // Bypass hourly block completely when hourly_call_limit <= 0 (Unlimited mode)
    if (limit > 0 && used >= limit) {
      return jsonResponse(
        {
          ok: false,
          code: 'AI_QUOTA_GUARD',
          error: `Hourly AI call limit reached (${used}/${limit}).`,
          callsUsedLastHour: used,
          hourlyCallLimit: limit,
        },
        429,
        { 'Retry-After': '300' }
      );
    }

    let apiKey = '';
    try {
      apiKey = await decryptSecretValue(row.gemini_api_key_enc, row.gemini_api_key_iv, masterKey);
    } catch {
      return jsonResponse(
        { ok: false, code: 'AI_KEY_DECRYPT_FAILED', error: 'Stored Gemini key could not be decrypted.' },
        500
      );
    }

    // Inject Top 12 active learned lessons + Brain 1 summary into copilot_chat / pre_trade_veto / optimize_strategy
    let memoryContext = '';
    if (action !== 'trade_autopsy') {
      const [lessonsRes, brainRes] = await Promise.all([
        db
          .prepare(
            `SELECT symbol, category, lesson_text, confidence, times_validated
             FROM ai_learned_lessons
             WHERE user_id = ? AND active = 1
             ORDER BY pinned DESC, confidence DESC, updated_at DESC
             LIMIT 12`
          )
          .bind(session.sub)
          .all<{
            symbol: string | null;
            category: string | null;
            lesson_text: string;
            confidence: number;
            times_validated: number;
          }>()
          .catch(() => ({ results: [] })),
        db
          .prepare('SELECT total_trades_learned, weights_json FROM ai_brain_state WHERE user_id = ?')
          .bind(session.sub)
          .first<{ total_trades_learned: number; weights_json: string }>()
          .catch(() => null),
      ]);

      const lessonsList = lessonsRes.results ?? [];
      if (lessonsList.length > 0) {
        memoryContext += `\n\n[PERSISTENT LEARNED LESSONS FROM PAST TRADES (${lessonsList.length})]:\n${lessonsList
          .map(
            (l, idx) =>
              `${idx + 1}. [${l.category || 'GENERAL'}${l.symbol ? ` · ${l.symbol}` : ''} · ${(
                l.confidence * 100
              ).toFixed(0)}% conf · ${l.times_validated}x] ${l.lesson_text}`
          )
          .join('\n')}`;
      }
      if (brainRes && brainRes.total_trades_learned > 0) {
        memoryContext += `\n\n[BRAIN 1 ONLINE ALGO LEARNED TRADES]: ${brainRes.total_trades_learned} trades.`;
      }
    }

    const expectJson = action !== 'copilot_chat';
    const canOverride = action === 'copilot_chat' || action === 'optimize_strategy';
    let targetModel = normalizeGeminiModel(row.model);
    if (canOverride && body.modelOverride && body.modelOverride.trim().length > 0) {
      if (!isValidGeminiTextModelId(body.modelOverride)) {
        return jsonResponse(
          { ok: false, code: 'INVALID_MODEL_ID', error: 'Unsupported or non-text Gemini model ID.' },
          400
        );
      }
      targetModel = normalizeGeminiModel(body.modelOverride);
    }

    const baseInstruction =
      body.systemInstruction?.slice(0, 6000) ||
      'You are DepthFlow Institutional Quant AI. Respond concisely and strictly follow requested schemas.';

    const geminiRes = await callGeminiGenerateContent({
      apiKey,
      model: targetModel,
      systemInstruction: `${baseInstruction}${memoryContext}`.slice(0, 10_000),
      userPrompt: body.prompt.slice(0, 18_000),
      contents: action === 'copilot_chat' && Array.isArray(body.contents) ? body.contents.slice(-10) : undefined,
      expectJson,
      autoFallback: body.autoFallback,
      timeoutMs: 15_000,
    });

    if (!geminiRes.ok) {
      return jsonResponse(
        {
          ok: false,
          code: geminiRes.code,
          error: geminiRes.error,
        },
        geminiRes.status
      );
    }

    let parsedJson: Record<string, unknown> | null = null;
    if (expectJson) {
      try {
        parsedJson = JSON.parse(geminiRes.text) as Record<string, unknown>;
      } catch {
        parsedJson = null;
      }
    }

    const decisionStr =
      action === 'pre_trade_veto' && parsedJson && typeof parsedJson.decision === 'string'
        ? parsedJson.decision
        : action === 'optimize_strategy'
          ? 'PROPOSAL'
          : action === 'trade_autopsy'
            ? String(parsedJson?.category || 'AUTOPSY')
            : 'REPLY';

    const summaryStr =
      parsedJson && typeof parsedJson.rationale === 'string'
        ? parsedJson.rationale.slice(0, 240)
        : parsedJson && typeof parsedJson.actionableLesson === 'string'
          ? parsedJson.actionableLesson.slice(0, 240)
          : parsedJson && typeof parsedJson.summary === 'string'
            ? parsedJson.summary.slice(0, 240)
            : geminiRes.text.slice(0, 240);

    const logId = autopsyLogId || `ai_${crypto.randomUUID().replace(/-/g, '')}`;
    await db
      .prepare(
        `INSERT INTO ai_agent_logs (id, user_id, action, symbol, decision, summary, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        logId,
        session.sub,
        action,
        body.symbol ? String(body.symbol).toUpperCase().slice(0, 24) : null,
        decisionStr.slice(0, 32),
        summaryStr,
        JSON.stringify(parsedJson ?? { text: geminiRes.text.slice(0, 2000) }),
        now
      )
      .run();

    // Upsert/merge distilled lesson into ai_learned_lessons on trade_autopsy
    if (action === 'trade_autopsy' && parsedJson && typeof parsedJson.actionableLesson === 'string') {
      const lessonText = parsedJson.actionableLesson.trim().slice(0, 400);
      const category = String(parsedJson.category || 'GENERAL').toUpperCase().slice(0, 40);
      const rootCause =
        typeof parsedJson.rootCauseTitle === 'string'
          ? parsedJson.rootCauseTitle.trim().slice(0, 140)
          : null;
      const sym = body.symbol ? String(body.symbol).toUpperCase().slice(0, 24) : null;
      const marketMode = body.marketMode === 'spot' ? 'spot' : 'futures';
      const conf = Math.max(0.4, Math.min(0.95, Number(parsedJson.confidence) || 0.65));

      const existingLesson = await db
        .prepare(
          `SELECT id, confidence, times_validated FROM ai_learned_lessons
           WHERE user_id = ? AND active = 1 AND category = ? AND COALESCE(symbol, '') = COALESCE(?, '')
           LIMIT 1`
        )
        .bind(session.sub, category, sym)
        .first<{ id: string; confidence: number; times_validated: number }>();

      if (existingLesson) {
        const nextConf = Math.min(0.98, Math.max(existingLesson.confidence, conf) + 0.06);
        await db
          .prepare(
            `UPDATE ai_learned_lessons
             SET lesson_text = ?, root_cause = COALESCE(?, root_cause), confidence = ?, times_validated = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
          .bind(
            lessonText,
            rootCause,
            nextConf,
            existingLesson.times_validated + 1,
            now,
            existingLesson.id,
            session.sub
          )
          .run();
      } else {
        const lessonId = `les_${crypto.randomUUID().replace(/-/g, '')}`;
        await db
          .prepare(
            `INSERT INTO ai_learned_lessons (
               id, user_id, source_trade_id, symbol, market_mode, category, lesson_text, root_cause, confidence, times_validated, pinned, active, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 1, ?, ?)`
          )
          .bind(
            lessonId,
            session.sub,
            body.tradeId ? String(body.tradeId).slice(0, 80) : null,
            sym,
            marketMode,
            category,
            lessonText,
            rootCause,
            conf,
            now,
            now
          )
          .run();

        // Cap active unpinned lessons at top 25 by confidence + recency
        await db
          .prepare(
            `UPDATE ai_learned_lessons SET active = 0
             WHERE user_id = ? AND active = 1 AND pinned = 0
               AND id NOT IN (
                 SELECT id FROM ai_learned_lessons
                 WHERE user_id = ? AND active = 1
                 ORDER BY pinned DESC, confidence DESC, updated_at DESC
                 LIMIT 25
               )`
          )
          .bind(session.sub, session.sub)
          .run()
          .catch(() => null);
      }
    }

    const responsePayload: Record<string, unknown> = {
      ok: true,
      action,
      modelUsed: geminiRes.modelUsed,
      usedFallback: geminiRes.usedFallback,
      text: geminiRes.text,
      data: parsedJson,
      logId,
      cached: false,
      callsUsedLastHour: used + 1,
      hourlyCallLimit: limit,
    };

    if (cacheKey && parsedJson) {
      setCachedVetoResponse(cacheKey, responsePayload, now);
    }

    return jsonResponse(responsePayload);
  }

  return jsonResponse({ ok: false, error: `Unknown API route: /api/${route}` }, 404);
};
