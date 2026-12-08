import type { D1Database, Env, EventContext } from '../_lib/types';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  decryptBinanceCredentials,
  encryptBinanceCredentials,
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

function getSecrets(env: Env): { jwtSecret: string; masterKey: string } {
  return {
    jwtSecret: env.JWT_SECRET || 'depthflow-dev-jwt-secret-change-in-production-32b',
    masterKey: env.ENCRYPTION_MASTER_KEY || 'depthflow-dev-master-key-change-in-production-32b',
  };
}

async function getAuthenticatedUser(
  request: Request,
  env: Env
): Promise<JwtSessionPayload | null> {
  const token = readCookie(request.headers.get('Cookie'), SESSION_COOKIE_NAME);
  if (!token) return null;
  const { jwtSecret } = getSecrets(env);
  return verifySessionJwt(token, jwtSecret);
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
}

export const onRequest = async (context: EventContext): Promise<Response> => {
  const { request, env } = context;
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  const method = request.method.toUpperCase();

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
  const { jwtSecret, masterKey } = getSecrets(env);

  // =========================================================================
  // AUTHENTICATION ROUTES
  // =========================================================================
  if (route === 'auth/register' && method === 'POST') {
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
    const estPrice = Math.max(0, Number(body.price) || Number(body.stopPrice) || 0);
    const estNotionalUsd =
      Number(body.quoteOrderUsd) > 0
        ? Number(body.quoteOrderUsd)
        : estPrice > 0 && Number(body.quantity) > 0
          ? estPrice * Number(body.quantity)
          : 0;

    if (estNotionalUsd > 0 && estNotionalUsd + 1e-6 < minNotionalUsd) {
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
    if (marketMode === 'spot' && direction === 'SHORT' && orderType !== 'MARKET' && orderType !== 'LIMIT') {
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
    const rawQty = Number(body.quantity) || 0;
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

  return jsonResponse({ ok: false, error: `Unknown API route: /api/${route}` }, 404);
};
