import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { D1Database, D1PreparedStatement, Env, EventContext } from '../../functions/_lib/types';
import {
  buildSessionCookie,
  decryptBinanceCredentials,
  encryptBinanceCredentials,
  hashPasswordPbkdf2,
  maskApiKey,
  signSessionJwt,
  verifyPasswordPbkdf2,
  verifySessionJwt,
} from '../../functions/_lib/crypto';
import { onRequest } from '../../functions/api/[[path]]';

import type {
  AggressorFlowState,
  CandleBar,
  FullTradeSignal,
  MarketMode,
  MarketPair,
  MoneyPlanTpTarget,
  OrderBookSnapshot,
  PaperPortfolioSettings,
  PaperTrade,
} from '../types/market';

import {
  buildTechnicalAnalysisReport,
  computeATRSeries,
  computeBollingerSeries,
  computeEMASeries,
  computeMACDSeries,
  computeRSISeries,
  computeVWAPSeries,
} from '../utils/technicalIndicators';
import {
  analyzeOrderBook,
  appendAggTrades,
  computeOverviewStats,
} from '../utils/scannerEngine';
import {
  calculateLiquidationPrice,
  calculateSmartPositionSizing,
  evaluateDrawdownHealth,
  MONEY_MANAGEMENT_PLANS,
  validateBinanceMinNotional,
} from '../utils/moneyManagement';
import {
  computePortfolioStats,
  createPaperTradeFromSignal,
  DEFAULT_FUTURES_SETTINGS,
  DEFAULT_SPOT_SETTINGS,
  evaluatePaperTradeTick,
  evaluatePortfolioTick,
  reconcileTradeWithCandles,
} from '../utils/paperTradingEngine';
import {
  computeMinRequiredCandles,
  computeStrategyMetricSnapshots,
  createBlankStrategyConfig,
  evaluateStrategyOnSymbolWithDiagnostics,
  run200CandleBacktestPreview,
  STRATEGY_METRICS,
  validateStrategyConfigJson,
} from '../utils/strategyEngine';
import { generateCoinTradeSignals } from '../utils/tradeSignalEngine';
import { formatPrice } from '../utils/format';

// ---------------------------------------------------------------------------
// Helpers: In-memory mock Cloudflare D1 + EventContext for defensive API tests
// ---------------------------------------------------------------------------

interface MockUserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  password_salt: string;
  created_at: number;
}

interface MockApiKeyRow {
  user_id: string;
  binance_api_key_enc: string;
  binance_api_secret_enc: string;
  iv: string;
  is_testnet: number;
  permissions_json: string;
  updated_at: number;
}

interface MockStrategyRow {
  id: string;
  user_id: string;
  name: string;
  config_json: string;
  is_active: number;
  updated_at: number;
}

function makeSettings(mode: MarketMode): PaperPortfolioSettings {
  return mode === 'spot'
    ? { ...DEFAULT_SPOT_SETTINGS, tpSplits: [...DEFAULT_SPOT_SETTINGS.tpSplits] }
    : { ...DEFAULT_FUTURES_SETTINGS, tpSplits: [...DEFAULT_FUTURES_SETTINGS.tpSplits] };
}

function createMockD1() {
  const users = new Map<string, MockUserRow>();
  const apiKeys = new Map<string, MockApiKeyRow>();
  const strategies = new Map<string, MockStrategyRow>();
  const settings = new Map<string, Record<string, unknown>>();
  const executedSql: Array<{ sql: string; params: unknown[] }> = [];

  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async first<T = Record<string, unknown>>() {
      executedSql.push({ sql, params });
      const norm = sql.replace(/\s+/g, ' ').trim();

      if (/^SELECT .* FROM users WHERE email = \?/i.test(norm)) {
        const target = String(params[0] ?? '').toLowerCase();
        for (const u of users.values()) {
          if (u.email.toLowerCase() === target) return u as unknown as T;
        }
        return null;
      }
      if (/^SELECT .* FROM users WHERE id = \?/i.test(norm)) {
        const u = users.get(String(params[0] ?? ''));
        return (u ?? null) as unknown as T;
      }
      if (/^SELECT .* FROM user_api_keys WHERE user_id = \?/i.test(norm)) {
        const row = apiKeys.get(String(params[0] ?? ''));
        return (row ?? null) as unknown as T;
      }
      if (/^SELECT .* FROM user_settings WHERE user_id = \?/i.test(norm)) {
        const row = settings.get(String(params[0] ?? ''));
        return (row ?? null) as unknown as T;
      }
      return null;
    },
    async run() {
      executedSql.push({ sql, params });
      const norm = sql.replace(/\s+/g, ' ').trim();

      if (/^INSERT INTO users /i.test(norm)) {
        const row: MockUserRow = {
          id: String(params[0]),
          email: String(params[1]),
          name: String(params[2]),
          password_hash: String(params[3]),
          password_salt: String(params[4]),
          created_at: Number(params[5]),
        };
        users.set(row.id, row);
      } else if (/^INSERT INTO user_settings /i.test(norm)) {
        settings.set(String(params[0]), {
          user_id: String(params[0]),
          default_market: 'spot',
          alert_sound: 0,
          active_money_plan_json: '{}',
          updated_at: Number(params[1] ?? Date.now()),
        });
      } else if (/^INSERT INTO user_api_keys /i.test(norm)) {
        const row: MockApiKeyRow = {
          user_id: String(params[0]),
          binance_api_key_enc: String(params[1]),
          binance_api_secret_enc: String(params[2]),
          iv: String(params[3]),
          is_testnet: Number(params[4]),
          permissions_json: String(params[5]),
          updated_at: Number(params[6]),
        };
        apiKeys.set(row.user_id, row);
      } else if (/^DELETE FROM user_api_keys WHERE user_id = \?/i.test(norm)) {
        apiKeys.delete(String(params[0]));
      } else if (/^INSERT INTO user_strategies /i.test(norm)) {
        const row: MockStrategyRow = {
          id: String(params[0]),
          user_id: String(params[1]),
          name: String(params[2]),
          config_json: String(params[3]),
          is_active: Number(params[4]),
          updated_at: Number(params[5]),
        };
        strategies.set(row.id, row);
      } else if (/^DELETE FROM user_strategies WHERE id = \? AND user_id = \?/i.test(norm)) {
        const existing = strategies.get(String(params[0]));
        if (existing && existing.user_id === String(params[1])) {
          strategies.delete(String(params[0]));
        }
      }

      return { success: true };
    },
    async all<T = Record<string, unknown>>() {
      executedSql.push({ sql, params });
      const norm = sql.replace(/\s+/g, ' ').trim();
      if (/^SELECT .* FROM user_strategies WHERE user_id = \?/i.test(norm)) {
        const uid = String(params[0]);
        const list = [...strategies.values()].filter((s) => s.user_id === uid);
        return { results: list as unknown as T[], success: true };
      }
      return { results: [], success: true };
    },
  });

  const db: D1Database = {
    prepare: (query: string) => makeStmt(query, []),
    async batch<T = unknown>(stmts: D1PreparedStatement[]) {
      const out: T[] = [];
      for (const s of stmts) {
        out.push((await s.run()) as unknown as T);
      }
      return out;
    },
  };

  return { db, users, apiKeys, strategies, settings, executedSql };
}

function makeContext(url: string, init: RequestInit, env: Env): EventContext {
  return {
    request: new Request(url, init),
    env,
    params: {},
    waitUntil: () => {},
  };
}

function makeCandles(closes: number[], startSec = 1_700_000_000, stepSec = 900): CandleBar[] {
  return closes.map((c, i) => {
    const prev = i === 0 ? c : closes[i - 1];
    const open = prev;
    const high = Math.max(open, c) * 1.004;
    const low = Math.min(open, c) * 0.996;
    return {
      time: startSec + i * stepSec,
      open,
      high,
      low,
      close: c,
      volume: 1000 + (i % 7) * 150,
    };
  });
}

function makePair(symbol: string, price: number): MarketPair {
  return {
    symbol,
    baseAsset: symbol.replace(/USDT$/, ''),
    price,
    prevPrice: price,
    change24hPct: 2.1,
    change1mPct: 0.45,
    quoteVolume24h: 150_000_000,
    volumeSurgeRatio: 1.4,
    high24h: price * 1.05,
    low24h: price * 0.95,
    bestBid: price * 0.9999,
    bestBidQty: 10,
    bestAsk: price * 1.0001,
    bestAskQty: 10,
    bidPressurePct: 58,
    trades24h: 100_000,
    updatedAt: Date.now(),
  };
}

function makeSimpleSignal(overrides: Partial<FullTradeSignal> = {}): FullTradeSignal {
  const now = Date.now();
  const entry = overrides.entryPrice ?? 100;
  const sl = overrides.stopLoss ?? 98;
  const tp1 = overrides.tp1 ?? 102;
  const tp2 = overrides.tp2 ?? 104;
  const tp3 = overrides.tp3 ?? 106;
  return {
    id: `sig-${Math.random().toString(36).slice(2, 8)}`,
    symbol: 'SOLUSDT',
    baseAsset: 'SOL',
    marketMode: 'futures',
    direction: 'LONG',
    style: 'INTRADAY',
    timeframeLabel: '15m',
    confidencePct: 82,
    referencePrice: entry,
    entryPrice: entry,
    stopLoss: sl,
    tp1,
    tp2,
    tp3,
    riskPct: (Math.abs(entry - sl) / entry) * 100,
    tp1Pct: (Math.abs(tp1 - entry) / entry) * 100,
    tp2Pct: (Math.abs(tp2 - entry) / entry) * 100,
    tp3Pct: (Math.abs(tp3 - entry) / entry) * 100,
    riskRewardRatio: 2.0,
    recommendedLeverage: 10,
    recommendedMarginMode: 'ISOLATED',
    suggestedOrderType: 'LIMIT',
    suggestedOrderLabel: 'Limit Order',
    estimatedLiqPrice: 90.4,
    tp1RoePct: 20,
    tp2RoePct: 40,
    tp3RoePct: 60,
    trailingStopSuggestion: {
      triggerAfter: 'TP1',
      callbackRatePct: 0.6,
      label: 'Trail 0.6% after TP1',
    },
    reasoning: ['Test signal reason 1', 'Test signal reason 2'],
    createdAt: now,
    expiresAt: now + 3_600_000,
    ...overrides,
  };
}

// ===========================================================================
// PILLAR 1: SECURITY AUDIT
// ===========================================================================

describe('Pillar 1 — Security Audit', () => {
  test('1.1 PBKDF2 password hashing uses unique random salts and verifies accurately', async () => {
    const a = await hashPasswordPbkdf2('StrongPass!2026');
    const b = await hashPasswordPbkdf2('StrongPass!2026');
    assert.notEqual(a.salt, b.salt, 'Each user password hash must generate a unique random salt');
    assert.notEqual(a.hash, b.hash, 'Identical passwords must produce different hashes');
    assert.equal(await verifyPasswordPbkdf2('StrongPass!2026', a.hash, a.salt), true);
    assert.equal(await verifyPasswordPbkdf2('WrongPass!2026', a.hash, a.salt), false);
  });

  test('1.2 Session JWT enforces expiration and rejects tampered signatures', async () => {
    const secret = 'audit-jwt-secret-32-bytes-minimum-entropy!!';
    const valid = await signSessionJwt(
      { sub: 'u1', email: 'a@example.com', name: 'Alice' },
      secret,
      3600
    );
    const decoded = await verifySessionJwt(valid, secret);
    assert.equal(decoded?.sub, 'u1');

    const expired = await signSessionJwt(
      { sub: 'u1', email: 'a@example.com', name: 'Alice' },
      secret,
      -10
    );
    assert.equal(await verifySessionJwt(expired, secret), null, 'Expired JWT must be rejected');

    const parts = valid.split('.');
    const fakePayload = Buffer.from(
      JSON.stringify({ sub: 'admin', email: 'a@example.com', name: 'Admin', iat: 1, exp: 9999999999 })
    ).toString('base64url');
    assert.equal(
      await verifySessionJwt(`${parts[0]}.${fakePayload}.${parts[2]}`, secret),
      null,
      'Tampered JWT payload must fail HMAC verification'
    );
  });

  test('1.3 [CRITICAL] Backend MUST fail closed if JWT_SECRET or ENCRYPTION_MASTER_KEY is unset (no hardcoded fallback secret)', async () => {
    const mock = createMockD1();
    const envWithoutSecrets: Env = { DB: mock.db };

    const regRes = await onRequest(
      makeContext(
        'https://depthflow.pages.dev/api/auth/register',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'sec@example.com',
            password: 'Password123!',
            name: 'SecUser',
          }),
        },
        envWithoutSecrets
      )
    );

    assert.ok(
      regRes.status >= 500,
      `Expected fail-closed 5xx when JWT_SECRET/ENCRYPTION_MASTER_KEY are missing, got HTTP ${regRes.status} (hardcoded dev secret fallback is active!)`
    );
  });

  test('1.4 AES-256-GCM vault generates fresh random IVs on every write and prevents IV reuse across key/secret', async () => {
    const master = 'audit-master-key-256-bit-random-secret-key';
    const e1 = await encryptBinanceCredentials('APIKEY_ONE_1234567890', 'SECRET_ONE_1234567890', master);
    const e2 = await encryptBinanceCredentials('APIKEY_ONE_1234567890', 'SECRET_ONE_1234567890', master);

    const [iv1k, iv1s] = e1.iv.split(':');
    const [iv2k, iv2s] = e2.iv.split(':');

    assert.ok(iv1k && iv1s && iv1k !== iv1s, 'apiKey and apiSecret must not share an IV');
    assert.notEqual(iv1k, iv2k, 'Consecutive writes must generate fresh random IV for apiKey');
    assert.notEqual(iv1s, iv2s, 'Consecutive writes must generate fresh random IV for apiSecret');
    assert.notEqual(e1.apiSecretEnc, e2.apiSecretEnc, 'Fresh IV must yield distinct ciphertext');

    const dec = await decryptBinanceCredentials(e1.apiKeyEnc, e1.apiSecretEnc, e1.iv, master);
    assert.equal(dec.apiKey, 'APIKEY_ONE_1234567890');
    assert.equal(dec.apiSecret, 'SECRET_ONE_1234567890');
    assert.equal(maskApiKey('APIKEY_ONE_1234567890'), 'APIK...7890');
  });

  test('1.5 API vault never exposes decrypted apiSecret in responses & enforces cross-user IDOR isolation', async () => {
    const mock = createMockD1();
    const env: Env = {
      DB: mock.db,
      JWT_SECRET: 'prod-secret-jwt-32-chars-minimum-123456',
      ENCRYPTION_MASTER_KEY: 'prod-master-key-32-chars-minimum-123456',
    };

    const regA = await onRequest(
      makeContext(
        'https://depthflow.pages.dev/api/auth/register',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'usera@example.com', password: 'PasswordA123!', name: 'User A' }),
        },
        env
      )
    );
    const cookieA = regA.headers.get('Set-Cookie')?.split(';')[0] ?? '';

    const regB = await onRequest(
      makeContext(
        'https://depthflow.pages.dev/api/auth/register',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'userb@example.com', password: 'PasswordB123!', name: 'User B' }),
        },
        env
      )
    );
    const cookieB = regB.headers.get('Set-Cookie')?.split(';')[0] ?? '';

    const secretA = 'SUPER_SECRET_BINANCE_KEY_USER_A_NEVER_LEAK';
    const saveRes = await onRequest(
      makeContext(
        'https://depthflow.pages.dev/api/binance/keys',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookieA },
          body: JSON.stringify({
            apiKey: 'BINANCE_KEY_USER_A_12345678',
            apiSecret: secretA,
            isTestnet: true,
          }),
        },
        env
      )
    );
    const saveText = await saveRes.text();
    assert.equal(saveRes.status, 200);
    assert.ok(!saveText.includes(secretA), 'POST /api/binance/keys must never return apiSecret');

    const getA = await onRequest(
      makeContext('https://depthflow.pages.dev/api/auth/me', { method: 'GET', headers: { Cookie: cookieA } }, env)
    );
    const getAText = await getA.text();
    assert.ok(!getAText.includes(secretA), 'GET /api/auth/me must never return apiSecret');
    assert.ok(getAText.includes('BINA...5678'), 'GET /api/auth/me must return masked API key for User A');

    const getB = await onRequest(
      makeContext('https://depthflow.pages.dev/api/auth/me', { method: 'GET', headers: { Cookie: cookieB } }, env)
    );
    const getBJson = (await getB.json()) as { binanceKey: { connected: boolean } | null };
    assert.equal(Boolean(getBJson.binanceKey?.connected), false, 'User B must not see User A API keys');

    for (const q of mock.executedSql) {
      assert.ok(!q.sql.includes('usera@example.com'), 'SQL must not interpolate email literals');
      assert.ok(!q.sql.includes(secretA), 'SQL must not interpolate secret literals');
    }
  });

  test('1.6 Service Worker bypasses /api/* and never caches API responses or credentials', () => {
    const swSrc = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf-8');
    assert.ok(swSrc.includes("url.pathname.startsWith('/api/')"), 'sw.js must explicitly bypass /api/*');
    assert.ok(swSrc.includes('url.origin !== self.location.origin'), 'sw.js must bypass cross-origin Binance endpoints');
  });

  test('1.7 HMAC-SHA256 signing endpoint allowlist contains zero withdrawal/transfer endpoints', () => {
    const workerSrc = readFileSync(resolve(process.cwd(), 'functions/api/[[path]].ts'), 'utf-8');
    assert.equal(/\/sapi\/|withdraw|transfer|universalTransfer/i.test(workerSrc), false, 'No withdrawal/transfer SAPI endpoints allowed');
    assert.ok(workerSrc.includes("search.set('recvWindow', '6000')"), 'recvWindow must be set');
  });

  test('1.8 [HIGH] Backend Spot Isolation guard must block ALL Spot SHORT orders (including MARKET & LIMIT)', async () => {
    const mock = createMockD1();
    const env: Env = {
      DB: mock.db,
      JWT_SECRET: 'prod-secret-jwt-32-chars-minimum-123456',
      ENCRYPTION_MASTER_KEY: 'prod-master-key-32-chars-minimum-123456',
    };

    const reg = await onRequest(
      makeContext(
        'https://depthflow.pages.dev/api/auth/register',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'spot@example.com', password: 'Password123!', name: 'Spot' }),
        },
        env
      )
    );
    const cookie = reg.headers.get('Set-Cookie')?.split(';')[0] ?? '';

    await onRequest(
      makeContext(
        'https://depthflow.pages.dev/api/binance/keys',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            apiKey: 'TEST_SPOT_KEY_1234567890',
            apiSecret: 'TEST_SPOT_SECRET_1234567890',
            isTestnet: true,
          }),
        },
        env
      )
    );

    const origFetch = globalThis.fetch;
    let binanceCalled = false;
    globalThis.fetch = (async () => {
      binanceCalled = true;
      return new Response(JSON.stringify({ orderId: 999, status: 'NEW' }), { status: 200 });
    }) as typeof fetch;

    try {
      const execRes = await onRequest(
        makeContext(
          'https://depthflow.pages.dev/api/binance/execute',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({
              symbol: 'BTCUSDT',
              marketMode: 'spot',
              direction: 'SHORT',
              orderType: 'MARKET',
              quoteOrderUsd: 50,
            }),
          },
          env
        )
      );
      assert.equal(
        execRes.status,
        400,
        `Spot SHORT MARKET order should be rejected with HTTP 400 (got ${execRes.status}, binanceCalled=${binanceCalled})`
      );
      assert.equal(binanceCalled, false, 'Spot SHORT order must never reach Binance API');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('1.9 [CRITICAL] apiClient local fallback must NOT activate in production or store decryptable apiSecret in localStorage', () => {
    const clientSrc = readFileSync(resolve(process.cwd(), 'src/services/apiClient.ts'), 'utf-8');
    const gatedToDevOnly = /import\.meta\.env\.DEV/.test(clientSrc);
    const storesSecretInLocalStorage = /LOCAL_DB_STORAGE_KEY/.test(clientSrc) && /binanceApiSecretEnc/.test(clientSrc);
    const derivesKeyFromUserId = /depthflow-local-vault:\$\{userId\}/.test(clientSrc);

    assert.equal(
      gatedToDevOnly && !(storesSecretInLocalStorage && derivesKeyFromUserId),
      true,
      'apiClient.ts leaks local fallback into production (no import.meta.env.DEV gate) and encrypts apiSecret in localStorage using a key deterministically derived from userId also stored in localStorage'
    );
  });

  test('1.10 [HIGH] Mutating cookie-authenticated endpoints must enforce CSRF Origin verification & auth/execute rate limiting', () => {
    const workerSrc = readFileSync(resolve(process.cwd(), 'functions/api/[[path]].ts'), 'utf-8');
    const hasOriginCheck = /headers\.get\(['"]Origin['"]\)|Sec-Fetch-Site/i.test(workerSrc);
    const hasRateLimiting = /rateLimit|429|Too Many Requests/i.test(workerSrc);
    assert.ok(hasOriginCheck, 'Missing CSRF Origin/Sec-Fetch-Site verification on POST/PUT/DELETE endpoints');
    assert.ok(hasRateLimiting, 'Missing rate limiting / brute-force protection on /api/auth/login and /api/binance/execute');
  });

  test('1.11 [MEDIUM] Cookie Secure flag & NewsFeed external URL sanitization check', () => {
    const httpCookie = buildSessionCookie('tok', 'http://localhost:3000/api/auth/login', 3600);
    const httpsCookie = buildSessionCookie('tok', 'https://depthflow.pages.dev/api/auth/login', 3600);
    assert.ok(httpsCookie.includes('HttpOnly') && httpsCookie.includes('SameSite=Lax') && httpsCookie.includes('Secure'));
    assert.ok(httpCookie.includes('HttpOnly') && httpCookie.includes('SameSite=Lax'));

    const newsSrc = readFileSync(resolve(process.cwd(), 'src/components/NewsFeed.tsx'), 'utf-8');
    const validatesProtocol = /startsWith\(['"]https?:\/\//i.test(newsSrc) || /new URL\(/.test(newsSrc);
    assert.ok(
      validatesProtocol,
      'NewsFeed.tsx renders <a href={article.url}> without validating http:/https: protocol'
    );
  });
});

// ===========================================================================
// PILLAR 2A: INDICATOR MATH & TRADINGVIEW PARITY
// ===========================================================================

describe('Pillar 2A — Indicator Math & TradingView Parity', () => {
  test('2A.1 EMA(9, 21, 50, 200) uses exact SMA seed for first N bars + k = 2/(N+1)', () => {
    const candles = makeCandles([10, 12, 14, 16, 18, 20, 22]);
    const ema5 = computeEMASeries(candles, 5);
    assert.equal(ema5.length, 3);
    assert.ok(Math.abs(ema5[0].value - 14) < 1e-10);
    assert.ok(Math.abs(ema5[1].value - 16) < 1e-10);
    assert.ok(Math.abs(ema5[2].value - 18) < 1e-10);

    const longCloses = Array.from({ length: 220 }, (_, i) => 100 + i * 0.5);
    const longCandles = makeCandles(longCloses);
    assert.equal(computeEMASeries(longCandles, 9).length, 212);
    assert.equal(computeEMASeries(longCandles, 21).length, 200);
    assert.equal(computeEMASeries(longCandles, 50).length, 171);
    assert.equal(computeEMASeries(longCandles, 200).length, 21);
    assert.ok(Math.abs(computeEMASeries(longCandles, 200)[0].value - 149.75) < 1e-9);
  });

  test('2A.2 RSI(14) matches exact Wilder RMA (not SMA) and handles flat candles', () => {
    const wilderCloses = [
      44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08,
      45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64,
    ];
    const rsi = computeRSISeries(makeCandles(wilderCloses), 14);
    assert.ok(Math.abs(rsi[0].value - 70.464135) < 1e-4, `Expected RSI[0]=70.4641, got ${rsi[0].value}`);
    assert.ok(Math.abs(rsi[1].value - 66.2496) < 1e-3, `Expected RSI[1]=66.2496, got ${rsi[1].value}`);

    const flat = makeCandles(Array(20).fill(50));
    const flatRsi = computeRSISeries(flat, 14);
    assert.equal(flatRsi[flatRsi.length - 1].value, 50);
  });

  test('2A.3 ATR(14) uses exact True Range (including gap) + Wilder RMA', () => {
    const bars: CandleBar[] = Array.from({ length: 17 }, (_, i) => ({
      time: 1_700_000_000 + i * 3600,
      open: 100,
      high: 102,
      low: 98,
      close: 100,
      volume: 500,
    }));
    bars[15] = { time: 1_700_000_000 + 15 * 3600, open: 109, high: 112, low: 108, close: 110, volume: 500 };
    const atr = computeATRSeries(bars, 14);
    assert.ok(Math.abs(atr[0].value - 4.0) < 1e-10);
    assert.ok(Math.abs(atr[1].value - 4.0) < 1e-10);
    assert.ok(Math.abs(atr[2].value - 64 / 14) < 1e-10);
  });

  test('2A.4 Bollinger Bands (20,2) & (30,2) use Population StdDev (divide by N, NOT N-1)', () => {
    const alternating20 = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 98 : 102));
    const bb20 = computeBollingerSeries(makeCandles(alternating20), 20, 2);
    assert.equal(bb20.length, 1);
    assert.ok(Math.abs(bb20[0].middle - 100) < 1e-10);
    assert.ok(Math.abs(bb20[0].upper - 104) < 1e-10, `Expected PopStdDev upper=104, got ${bb20[0].upper}`);
    assert.ok(Math.abs(bb20[0].lower - 96) < 1e-10);

    const alternating30 = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 97 : 103));
    const bb30 = computeBollingerSeries(makeCandles(alternating30), 30, 2);
    assert.equal(bb30.length, 1);
    assert.ok(Math.abs(bb30[0].upper - 106) < 1e-10);
    assert.ok(Math.abs(bb30[0].lower - 94) < 1e-10);
  });

  test('2A.5 [BUG] MACD(12,26,9) warm-up length off-by-1 at 34 bars (26+9-1)', () => {
    const bars34 = makeCandles(Array.from({ length: 34 }, (_, i) => 100 + Math.sin(i / 3) * 5 + i * 0.2));
    const macd34 = computeMACDSeries(bars34, 12, 26, 9);
    assert.equal(
      macd34.length,
      1,
      `MACD(12,26,9) should produce 1 point at length=34 (26+9-1), got ${macd34.length} due to strict < slow+signal check`
    );
  });

  test('2A.6 [BUG] VWAP should reset at UTC 00:00 daily session boundary to match TradingView Session VWAP', () => {
    const day1Sec = Math.floor(Date.UTC(2025, 0, 1, 23, 0, 0) / 1000);
    const day2Sec = Math.floor(Date.UTC(2025, 0, 2, 0, 0, 0) / 1000);
    const bars: CandleBar[] = [
      { time: day1Sec, open: 100, high: 100, low: 100, close: 100, volume: 10000 },
      { time: day2Sec, open: 200, high: 200, low: 200, close: 200, volume: 100 },
    ];
    const vwap = computeVWAPSeries(bars);
    assert.ok(
      Math.abs(vwap[1].value - 200) < 1e-6,
      `Expected UTC session-reset VWAP=200.0 on new day, got ${vwap[1].value.toFixed(4)} (cumulative rolling VWAP without daily reset)`
    );
  });

  test('2A.7 VWAP handles zero-volume candles safely without NaN/Infinity', () => {
    const bars: CandleBar[] = [
      { time: 1_700_000_000, open: 10, high: 12, low: 8, close: 10, volume: 0 },
      { time: 1_700_000_900, open: 10, high: 13, low: 9, close: 11, volume: 0 },
    ];
    const vwap = computeVWAPSeries(bars);
    assert.equal(vwap.length, 2);
    assert.ok(Number.isFinite(vwap[0].value) && vwap[0].value === 10);
    assert.ok(Number.isFinite(vwap[1].value));
  });

  test('2A.8 [MISSING] Stochastic RSI (STOCH_RSI_K, STOCH_RSI_D) TradingView (3,3,14,14) must be implemented', () => {
    const tiSrc = readFileSync(resolve(process.cwd(), 'src/utils/technicalIndicators.ts'), 'utf-8');
    const metricIds = STRATEGY_METRICS.map((m) => m.id as string);
    assert.ok(
      /computeStochRsi|STOCH_RSI_K/i.test(tiSrc) &&
        metricIds.includes('STOCH_RSI_K') &&
        metricIds.includes('STOCH_RSI_D'),
      'STOCH_RSI_K and STOCH_RSI_D are NOT implemented in technicalIndicators.ts or strategyEngine.ts'
    );
  });

  test('2A.9 [MISSING] Supertrend indicator must be implemented', () => {
    const tiSrc = readFileSync(resolve(process.cwd(), 'src/utils/technicalIndicators.ts'), 'utf-8');
    assert.ok(
      /supertrend/i.test(tiSrc),
      'Supertrend indicator is NOT implemented in technicalIndicators.ts'
    );
  });

  test('2A.10 Order Book Imbalance formula is accurate; [BUG] appendAggTrades must not mutate caller input array', () => {
    const book = analyzeOrderBook(
      'BTCUSDT',
      [['100', '30'], ['99', '10']],
      [['101', '10'], ['102', '10']],
      3,
      {},
      Date.now()
    );
    const expectedBidPct = (3990 / (3990 + 2030)) * 100;
    assert.ok(Math.abs(book.bidPressurePct - expectedBidPct) < 1e-6);

    const initial: AggressorFlowState = {
      symbol: 'BTCUSDT',
      trades: [],
      cvdUsd: 0,
      buyVolumeUsd: 0,
      sellVolumeUsd: 0,
      buyRatioPct: 50,
      tradeCount: 0,
      cvdSeries: [],
    };
    const incoming = [
      { id: '1', price: 100, qty: 1, notionalUsd: 100, isBuy: true, timestamp: 1000 },
      { id: '2', price: 101, qty: 2, notionalUsd: 202, isBuy: false, timestamp: 2000 },
    ];
    const firstIdBefore = incoming[0].id;
    const next = appendAggTrades(initial, incoming);
    assert.equal(next.cvdUsd, 100 - 202);
    assert.equal(
      incoming[0].id,
      firstIdBefore,
      'appendAggTrades mutated caller incoming array in-place via incoming.reverse()'
    );
  });
});

// ===========================================================================
// PILLAR 2B: TRADING, PNL & MONEY MANAGEMENT MATH
// ===========================================================================

describe('Pillar 2B — Trading, PnL & Money Management Math', () => {
  test('2B.1 [BUG] Fixed % of Equity risk sizing must size qty = riskUsd / |entry - sl| without arbitrary 12% buying-power truncation', () => {
    const spotSettings = makeSettings('spot');
    spotSettings.startingBalance = 10_000;
    spotSettings.sizingMode = 'risk_pct';
    spotSettings.riskPerTradePct = 1.5;

    const sig = makeSimpleSignal({
      marketMode: 'spot',
      direction: 'LONG',
      entryPrice: 100,
      stopLoss: 95,
      tp1: 105,
      tp2: 110,
      tp3: 115,
      recommendedLeverage: 1,
    });
    const trade = createPaperTradeFromSignal(sig, spotSettings, 10_000);
    assert.ok(
      Math.abs(trade.notionalUsd - 3000) < 1,
      `Expected notional=$3,000 (risk=$150), got $${trade.notionalUsd.toFixed(2)} (risk=$${trade.initialRiskUsd.toFixed(2)}) due to hardcoded 12% buying-power cap`
    );
  });

  test('2B.2 Leverage invariance: changing Futures leverage must NOT inflate dollar risk beyond configured risk amount', () => {
    const calc5x = calculateSmartPositionSizing({
      accountEquityUsd: 10_000,
      riskPct: 1.0,
      direction: 'LONG',
      entryPrice: 100,
      stopLoss: 98,
      tp1: 102,
      tp2: 104,
      tp3: 106,
      leverage: 5,
      marginMode: 'ISOLATED',
      marketMode: 'futures',
    });
    const calc20x = calculateSmartPositionSizing({
      accountEquityUsd: 10_000,
      riskPct: 1.0,
      direction: 'LONG',
      entryPrice: 100,
      stopLoss: 98,
      tp1: 102,
      tp2: 104,
      tp3: 106,
      leverage: 20,
      marginMode: 'ISOLATED',
      marketMode: 'futures',
    });
    assert.equal(calc5x.dollarRiskUsd, 100);
    assert.equal(calc20x.dollarRiskUsd, 100);
    assert.ok(Math.abs(calc5x.notionalUsd - calc20x.notionalUsd) < 1e-6);
    assert.ok(Math.abs(calc5x.coinQty - calc20x.coinQty) < 1e-6);
    assert.ok(Math.abs(calc5x.requiredMarginUsd - 4 * calc20x.requiredMarginUsd) < 1e-6);
  });

  test('2B.3 [BUG] Spot calculateSmartPositionSizing must cap notional at Spot available equity (1x cash)', () => {
    const spotCalc = calculateSmartPositionSizing({
      accountEquityUsd: 10_000,
      riskPct: 2.0,
      direction: 'LONG',
      entryPrice: 100,
      stopLoss: 99.5,
      tp1: 101,
      tp2: 102,
      tp3: 103,
      leverage: 10,
      marginMode: 'CROSS',
      marketMode: 'spot',
    });
    assert.equal(spotCalc.estimatedLiqPrice, 0, 'Spot must have zero liquidation');
    assert.ok(
      spotCalc.notionalUsd <= 10_000,
      `Spot position notional ($${spotCalc.notionalUsd}) exceeds 1x Spot cash ($10,000)!`
    );
  });

  test('2B.4 Spot lock (1x, zero liquidation) & [BUG] Futures Isolated Liquidation Price vs exact Binance MMR formula', () => {
    const spotLiq = calculateLiquidationPrice({
      entryPrice: 50_000,
      direction: 'LONG',
      leverage: 20,
      marginMode: 'ISOLATED',
      notionalUsd: 10_000,
      marketMode: 'spot',
    });
    assert.equal(spotLiq.liqPrice, 0);
    assert.equal(spotLiq.mmr, 0);

    const futLong = calculateLiquidationPrice({
      entryPrice: 100_000,
      direction: 'LONG',
      leverage: 10,
      marginMode: 'ISOLATED',
      notionalUsd: 10_000,
      marketMode: 'futures',
    });
    const exactBinanceLong = (100_000 * (1 - 1 / 10)) / (1 - 0.004);
    assert.ok(
      Math.abs(futLong.liqPrice - exactBinanceLong) < 1.0,
      `Futures 10x LONG liq mismatch: exact Binance=${exactBinanceLong.toFixed(2)}, DepthFlow=${futLong.liqPrice.toFixed(2)}`
    );
  });

  test('2B.5 [BUG] Cross-margin liquidation price must NOT double-count a trade’s own unrealized loss in shared buffer', () => {
    const settings = makeSettings('futures');
    settings.startingBalance = 1000;
    settings.marginMode = 'CROSS';
    settings.leverage = 10;
    settings.makerFeeRatePct = 0;
    settings.takerFeeRatePct = 0;
    settings.slippageRatePct = 0;

    const trade: PaperTrade = {
      ...createPaperTradeFromSignal(
        makeSimpleSignal({ entryPrice: 100, stopLoss: 50, tp1: 150, tp2: 180, tp3: 200, recommendedLeverage: 10 }),
        settings,
        1000
      ),
      status: 'ACTIVE',
      marginMode: 'CROSS',
      leverage: 10,
      entryPrice: 100,
      avgEntryPrice: 100,
      currentPrice: 100,
      notionalUsd: 1000,
      marginUsd: 100,
      initialQty: 10,
      filledQty: 10,
      remainingQty: 10,
      remainingPct: 100,
      currentStopLoss: 5,
      initialStopLoss: 5,
    };

    const at100 = evaluatePortfolioTick([trade], { SOLUSDT: 100 }, Date.now(), settings);
    const at70 = evaluatePortfolioTick(at100.updatedTrades, { SOLUSDT: 70 }, Date.now() + 1000, settings);

    const liqAt100 = at100.updatedTrades[0].liquidationPrice;
    const liqAt70 = at70.updatedTrades[0].liquidationPrice;
    assert.ok(
      Math.abs(liqAt100 - liqAt70) < 0.5,
      `Cross liquidation price drifted from $${liqAt100.toFixed(2)} (at $100) to $${liqAt70.toFixed(2)} (at $70) because crossSharedPoolUsd double-counts the trade's own unrealized loss`
    );
  });

  test('2B.6 Multi-TP step-by-step (TP1 -> TP2 -> TP3) partial closes, SL shifts, fees & equity conservation', () => {
    const settings = makeSettings('futures');
    settings.startingBalance = 10_000;
    settings.makerFeeRatePct = 0.02;
    settings.takerFeeRatePct = 0.05;
    settings.slippageRatePct = 0;

    const tpTargets: MoneyPlanTpTarget[] = [
      { level: 1, triggerMode: 'RR_MULTIPLE', triggerValue: 1, closePct: 40, slAction: 'MOVE_TO_BREAKEVEN' },
      { level: 2, triggerMode: 'RR_MULTIPLE', triggerValue: 2, closePct: 35, slAction: 'MOVE_TO_PREV_TP' },
      { level: 3, triggerMode: 'RR_MULTIPLE', triggerValue: 3, closePct: 25, slAction: 'KEEP_CURRENT_SL' },
    ];
    settings.tpTargetsConfig = tpTargets;
    settings.tpSplits = [40, 35, 25];

    const baseTrade: PaperTrade = {
      ...createPaperTradeFromSignal(
        makeSimpleSignal({ entryPrice: 100, stopLoss: 98, tp1: 102, tp2: 104, tp3: 106, recommendedLeverage: 10 }),
        settings,
        10_000
      ),
      status: 'ACTIVE',
      entryPrice: 100,
      avgEntryPrice: 100,
      currentPrice: 100,
      notionalUsd: 1000,
      marginUsd: 100,
      initialQty: 10,
      filledQty: 10,
      remainingQty: 10,
      remainingPct: 100,
      initialStopLoss: 98,
      currentStopLoss: 98,
      tp1: 102,
      tp2: 104,
      tp3: 106,
      feesPaidUsd: 0.2,
      realizedPnlUsd: -0.2,
      tpTargets: [
        { level: 1, price: 102, closePct: 40, slAction: 'MOVE_TO_BREAKEVEN', hit: false },
        { level: 2, price: 104, closePct: 35, slAction: 'MOVE_TO_PREV_TP', hit: false },
        { level: 3, price: 106, closePct: 25, slAction: 'KEEP_CURRENT_SL', hit: false },
      ],
    };

    const afterTp1 = evaluatePaperTradeTick(baseTrade, 102, Date.now() + 1000, settings);
    assert.equal(afterTp1.status, 'TP1_HIT');
    assert.ok(Math.abs(afterTp1.remainingQty - 6) < 1e-8);
    assert.equal(afterTp1.currentStopLoss, 100, 'SL must shift to breakeven on TP1');
    const expAfterTp1Realized = -0.2 + (102 - 100) * 4 - 4 * 102 * 0.0002;
    assert.ok(Math.abs(afterTp1.realizedPnlUsd - expAfterTp1Realized) < 1e-6);

    const at103 = evaluatePaperTradeTick(afterTp1, 103, Date.now() + 2000, settings);
    const statsMid = computePortfolioStats([at103], settings, { SOLUSDT: 103 });
    assert.ok(
      Math.abs((statsMid.equityUsd - settings.startingBalance) - (at103.realizedPnlUsd + at103.unrealizedPnlUsd)) < 1e-6,
      'Equity delta must equal realizedPnlUsd + unrealizedPnlUsd'
    );

    const afterTp2 = evaluatePaperTradeTick(at103, 104, Date.now() + 3000, settings);
    assert.equal(afterTp2.status, 'TP2_HIT');
    assert.ok(Math.abs(afterTp2.remainingQty - 2.5) < 1e-8);
    assert.equal(afterTp2.currentStopLoss, 102, 'SL must shift to previous TP1 price ($102) on TP2');

    const afterTp3 = evaluatePaperTradeTick(afterTp2, 106, Date.now() + 4000, settings);
    assert.equal(afterTp3.status, 'CLOSED_WIN');
    assert.equal(afterTp3.remainingQty, 0);
    const totalGross = (102 - 100) * 4 + (104 - 100) * 3.5 + (106 - 100) * 2.5;
    const totalFees = 0.2 + (4 * 102 + 3.5 * 104 + 2.5 * 106) * 0.0002;
    assert.ok(Math.abs(afterTp3.realizedPnlUsd - (totalGross - totalFees)) < 1e-5);
    assert.ok(Math.abs(afterTp3.feesPaidUsd - totalFees) < 1e-5);
  });

  test('2B.7 Multi-TP SL shifts: MOVE_TO_ENTRY_BUFFER & ACTIVATE_TRAILING_STOP tighten accurately', () => {
    const settings = makeSettings('futures');
    settings.makerFeeRatePct = 0;
    settings.takerFeeRatePct = 0;
    settings.slippageRatePct = 0;

    const trade: PaperTrade = {
      ...createPaperTradeFromSignal(makeSimpleSignal({ entryPrice: 100, stopLoss: 98, tp1: 102, tp2: 104, tp3: 108 }), settings, 10_000),
      status: 'ACTIVE',
      entryPrice: 100,
      avgEntryPrice: 100,
      currentPrice: 100,
      notionalUsd: 1000,
      marginUsd: 100,
      initialQty: 10,
      filledQty: 10,
      remainingQty: 10,
      remainingPct: 100,
      initialStopLoss: 98,
      currentStopLoss: 98,
      feesPaidUsd: 0,
      realizedPnlUsd: 0,
      tpTargets: [
        { level: 1, price: 102, closePct: 30, slAction: 'MOVE_TO_ENTRY_BUFFER', slBufferPct: 0.5, hit: false },
        { level: 2, price: 104, closePct: 30, slAction: 'ACTIVATE_TRAILING_STOP', trailingCallbackPct: 1.0, hit: false },
        { level: 3, price: 110, closePct: 40, slAction: 'KEEP_CURRENT_SL', hit: false },
      ],
    };

    const t1 = evaluatePaperTradeTick(trade, 102, Date.now() + 1000, settings);
    assert.ok(Math.abs(t1.currentStopLoss - 100.5) < 1e-6, 'SL must move to entry + 0.5% buffer = 100.5');

    const t2 = evaluatePaperTradeTick(t1, 104, Date.now() + 2000, settings);
    assert.equal(t2.trailingActivated, true);

    const t3 = evaluatePaperTradeTick(t2, 108, Date.now() + 3000, settings);
    assert.ok(
      Math.abs((t3.trailingStopTriggerPrice ?? 0) - 106.92) < 1e-6,
      `trailingStopTriggerPrice should tighten to 106.92, got ${t3.trailingStopTriggerPrice}`
    );
  });

  test('2B.7b [BUG] Active Trailing Stop updates trailingStopTriggerPrice (106.92) but leaves currentStopLoss stale at activation level (102.96)', () => {
    const settings = makeSettings('futures');
    settings.makerFeeRatePct = 0;
    settings.takerFeeRatePct = 0;
    settings.slippageRatePct = 0;

    const trade: PaperTrade = {
      ...createPaperTradeFromSignal(makeSimpleSignal({ entryPrice: 100, stopLoss: 98, tp1: 102, tp2: 104, tp3: 108 }), settings, 10_000),
      status: 'ACTIVE',
      entryPrice: 100,
      avgEntryPrice: 100,
      currentPrice: 100,
      notionalUsd: 1000,
      marginUsd: 100,
      initialQty: 10,
      filledQty: 10,
      remainingQty: 10,
      remainingPct: 100,
      initialStopLoss: 98,
      currentStopLoss: 98,
      feesPaidUsd: 0,
      realizedPnlUsd: 0,
      tpTargets: [
        { level: 1, price: 102, closePct: 30, slAction: 'MOVE_TO_ENTRY_BUFFER', slBufferPct: 0.5, hit: false },
        { level: 2, price: 104, closePct: 30, slAction: 'ACTIVATE_TRAILING_STOP', trailingCallbackPct: 1.0, hit: false },
        { level: 3, price: 110, closePct: 40, slAction: 'KEEP_CURRENT_SL', hit: false },
      ],
    };

    const t1 = evaluatePaperTradeTick(trade, 102, Date.now() + 1000, settings);
    const t2 = evaluatePaperTradeTick(t1, 104, Date.now() + 2000, settings);
    const t3 = evaluatePaperTradeTick(t2, 108, Date.now() + 3000, settings);
    assert.ok(
      Math.abs(t3.currentStopLoss - 106.92) < 1e-6,
      `currentStopLoss remained stale at $${t3.currentStopLoss.toFixed(2)} instead of syncing with trailingStopTriggerPrice ($${t3.trailingStopTriggerPrice?.toFixed(2)})`
    );
  });

  test('2B.8 [BUG] Simultaneous SL + TP inside same 1m candle during reconcileTradeWithCandles must assume conservative worst-case (SL first)', () => {
    const settings = makeSettings('futures');
    settings.makerFeeRatePct = 0;
    settings.takerFeeRatePct = 0;
    settings.slippageRatePct = 0;

    const trade: PaperTrade = {
      ...createPaperTradeFromSignal(makeSimpleSignal({ entryPrice: 100, stopLoss: 95, tp1: 102, tp2: 104, tp3: 106 }), settings, 10_000),
      status: 'ACTIVE',
      filledAt: 1_700_000_000_000,
      lastCheckedAt: 1_700_000_000_000,
      entryPrice: 100,
      avgEntryPrice: 100,
      currentPrice: 100,
      initialStopLoss: 95,
      currentStopLoss: 95,
      tp1: 102,
      tp2: 104,
      tp3: 106,
      tpTargets: undefined,
    };

    const ambiguousCandle: CandleBar = {
      time: 1_700_000_060,
      open: 101,
      high: 103,
      low: 94,
      close: 96,
      volume: 1000,
    };

    const res = reconcileTradeWithCandles(trade, [ambiguousCandle], settings);
    assert.equal(
      res.status,
      'CLOSED_LOSS',
      `Simultaneous SL+TP in same candle should conservatively hit SL first (CLOSED_LOSS), got ${res.status}`
    );
  });

  test('2B.9 Portfolio stats: Win Rate, Profit Factor, Max Drawdown & Daily Loss Circuit Breaker', () => {
    const settings = makeSettings('futures');
    settings.startingBalance = 10_000;
    const now = Date.now();
    const mkClosed = (status: 'CLOSED_WIN' | 'CLOSED_LOSS', pnl: number, closedAt: number): PaperTrade => ({
      ...createPaperTradeFromSignal(makeSimpleSignal(), settings, 10_000),
      status,
      realizedPnlUsd: pnl,
      unrealizedPnlUsd: 0,
      initialRiskUsd: 100,
      closedAt,
      filledAt: closedAt - 60_000,
      createdAt: closedAt - 120_000,
    });

    const trades = [
      mkClosed('CLOSED_WIN', 300, now - 4000),
      mkClosed('CLOSED_LOSS', -515, now - 3000),
      mkClosed('CLOSED_WIN', 100, now - 2000),
    ];
    const stats = computePortfolioStats(trades, settings);
    assert.ok(Math.abs(stats.winRatePct - (2 / 3) * 100) < 1e-6);
    assert.ok(Math.abs(stats.profitFactor - 400 / 515) < 1e-6);

    const healthMid = evaluateDrawdownHealth({
      trades,
      stats,
      plan: MONEY_MANAGEMENT_PLANS.PLAN_A,
      now,
    });
    assert.ok(
      Math.abs(healthMid.overallDrawdownPct - (415 / 10300) * 100) < 1e-6,
      `Expected overall drawdown from peak $10,300 to $9,885 = 4.0291%, got ${healthMid.overallDrawdownPct}`
    );

    const lossTrades = [mkClosed('CLOSED_LOSS', -400, now - 1000)];
    const lossStats = computePortfolioStats(lossTrades, settings);
    const health = evaluateDrawdownHealth({
      trades: lossTrades,
      stats: lossStats,
      plan: MONEY_MANAGEMENT_PLANS.PLAN_A,
      now,
    });
    assert.equal(health.dailyLimitBreached, true, '4% daily loss must trip Plan A 2.5% daily circuit breaker');
  });

  test('2B.10 Binance MIN_NOTIONAL validation ($5 Futures / $10 Spot per partial leg)', () => {
    const futFail = validateBinanceMinNotional({
      marketMode: 'futures',
      totalNotionalUsd: 10,
      tpSplits: [30, 70], // TP1 = $3 < $5
    });
    assert.equal(futFail.minNotionalUsd, 5);
    assert.equal(futFail.hasSubMinPartialTpLeg, true);

    const spotFail = validateBinanceMinNotional({
      marketMode: 'spot',
      totalNotionalUsd: 20,
      tpSplits: [40, 60], // TP1 = $8 < $10
    });
    assert.equal(spotFail.minNotionalUsd, 10);
    assert.equal(spotFail.hasSubMinPartialTpLeg, true);

    const spotPass = validateBinanceMinNotional({
      marketMode: 'spot',
      totalNotionalUsd: 50,
      tpSplits: [40, 60], // TP1 = $20 >= $10, TP2 = $30 >= $10
    });
    assert.equal(spotPass.primaryOrderValid, true);
    assert.equal(spotPass.hasSubMinPartialTpLeg, false);
  });
});

// ===========================================================================
// PILLAR 3: STRATEGY ENGINE & IMPLEMENTATION INTEGRITY
// ===========================================================================

describe('Pillar 3 — Strategy Engine & Implementation Integrity', () => {
  test('3.1 Standard EMA/BB/RSI StrategyConfig v1.0 JSON imports cleanly and triggers in SPOT & FUTURES', () => {
    const standardJson = JSON.stringify({
      schemaVersion: '1.0',
      id: 'std-ema-bb-rsi',
      name: 'Standard EMA BB RSI',
      description: 'Valid DepthFlow v1.0 strategy',
      marketMode: 'futures',
      universeMode: 'SINGLE_PAIR',
      symbols: ['BTCUSDT'],
      timeframe: '15m',
      directionMode: 'BOTH',
      longEntry: {
        logic: 'AND',
        conditions: [
          { id: 'c1', metric: 'EMA_9_VS_21_PCT', comparator: '>', value: 0.05, enabled: true },
          { id: 'c2', metric: 'RSI_14', comparator: '>=', value: 50, enabled: true },
          { id: 'c3', metric: 'BB_POS_PCT', comparator: '<=', value: 110, enabled: true },
        ],
      },
      shortEntry: {
        logic: 'AND',
        conditions: [{ id: 's1', metric: 'RSI_14', comparator: '<=', value: 30, enabled: true }],
      },
      execution: {
        style: 'INTRADAY',
        orderType: 'MARKET',
        entryOffsetPct: 0,
        slAtrMult: 1.5,
        tp1AtrMult: 1.8,
        tp2AtrMult: 3.0,
        tp3AtrMult: 4.5,
      },
      risk: {
        startingCapitalUsd: 10_000,
        riskPerTradePct: 1,
        leverage: 5,
        marginMode: 'ISOLATED',
        maxConcurrentTrades: 2,
        cooldownSec: 60,
        autoPaperTrade: true,
      },
    });

    const parsed = validateStrategyConfigJson(standardJson);
    assert.equal(parsed.valid, true);
    assert.ok(parsed.normalized);

    const baseSec = 1_700_000_000;
    const rising = makeCandles(
      Array.from({ length: 60 }, (_, i) => 100 + i * 0.6),
      baseSec,
      900
    );
    const lastCloseMs = (rising[rising.length - 1].time + 900) * 1000;

    const futEval = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: parsed.normalized,
      symbol: 'BTCUSDT',
      candles: rising,
      pair: makePair('BTCUSDT', rising[rising.length - 1].close),
      orderBook: null,
      aggressorFlow: null,
      cooldownMap: {},
      now: lastCloseMs + 5_000,
      activatedAt: lastCloseMs - 60_000,
      enforceClosedCandleGate: true,
    });
    assert.equal(futEval.status, 'TRIGGERED');
    assert.equal(futEval.signal?.direction, 'LONG');
    assert.equal(futEval.signal?.marketMode, 'futures');

    const spotParsed = validateStrategyConfigJson(
      JSON.stringify({ ...JSON.parse(standardJson), marketMode: 'spot', directionMode: 'BOTH' })
    );
    assert.equal(spotParsed.valid, true);
    assert.equal(spotParsed.normalized?.directionMode, 'LONG_ONLY');
    assert.equal(spotParsed.normalized?.risk.leverage, 1);
  });

  test('3.2 [CRITICAL] Importing unsupported STOCH_RSI_K/STOCH_RSI_D + CROSS_ABOVE JSON MUST reject with error instead of silently mutating rules into RSI_14 >= 50', () => {
    const stochRsiJson = JSON.stringify({
      schemaVersion: '1.0',
      name: 'StochRSI + EMA 200 Pullback',
      marketMode: 'futures',
      timeframe: '15m',
      directionMode: 'LONG_ONLY',
      symbols: ['BTCUSDT'],
      longEntry: {
        logic: 'ALL',
        conditions: [
          { id: 'st1', metric: 'STOCH_RSI_K', comparator: 'CROSS_ABOVE', value: 20, enabled: true },
          { id: 'st2', metric: 'STOCH_RSI_D', comparator: 'LT', value: 25, enabled: true },
          { id: 'e200', metric: 'EMA_200', comparator: 'LT', value: 90000, enabled: true },
        ],
      },
      shortEntry: { logic: 'AND', conditions: [] },
    });

    const result = validateStrategyConfigJson(stochRsiJson);
    const silentlyCorrupted =
      result.valid &&
      Boolean(
        result.normalized?.longEntry.conditions.some(
          (c) => c.metric === 'RSI_14' && c.comparator === '>='
        )
      );
    assert.equal(
      silentlyCorrupted,
      false,
      `SILENT RULE CORRUPTION: validateStrategyConfigJson returned valid=true and silently rewrote STOCH_RSI_K/D+EMA_200 into: ${JSON.stringify(result.normalized?.longEntry.conditions)}`
    );
  });

  test('3.3 Closed-candle stripping & New-Candle-Only activation gate prevent premature or duplicate triggers', () => {
    const startSec = 1_700_000_000;
    const candles = makeCandles(Array.from({ length: 60 }, (_, i) => 100 + i * 0.5), startSec, 900);
    const prevClosedBar = candles[candles.length - 2];
    const prevClosedCloseMs = (prevClosedBar.time + 900) * 1000 - 1;
    const lastBar = candles[candles.length - 1];
    const lastCloseMs = (lastBar.time + 900) * 1000 - 1;

    const strat = createBlankStrategyConfig('futures');
    strat.timeframe = '15m';
    strat.longEntry = {
      logic: 'AND',
      conditions: [{ id: 'r1', metric: 'RSI_14', comparator: '>=', value: 50, enabled: true }],
    };

    const midFormingEval = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: strat,
      symbol: 'BTCUSDT',
      candles,
      pair: makePair('BTCUSDT', lastBar.close),
      orderBook: null,
      aggressorFlow: null,
      cooldownMap: {},
      now: lastBar.time * 1000 + 300_000, // 5 min into 15m candle (unclosed)
      activatedAt: 0,
      enforceClosedCandleGate: true,
    });
    assert.equal(
      midFormingEval.latestClosedCandleCloseMs,
      prevClosedCloseMs,
      'Unclosed forming candle must be stripped so evaluation uses the prior closed candle'
    );

    const waiting = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: strat,
      symbol: 'BTCUSDT',
      candles,
      pair: makePair('BTCUSDT', lastBar.close),
      orderBook: null,
      aggressorFlow: null,
      cooldownMap: {},
      now: lastCloseMs + 10_000,
      activatedAt: lastCloseMs + 5_000,
      enforceClosedCandleGate: true,
    });
    assert.equal(waiting.status, 'WAITING_NEXT_CLOSE');

    const deduped = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: strat,
      symbol: 'BTCUSDT',
      candles,
      pair: makePair('BTCUSDT', lastBar.close),
      orderBook: null,
      aggressorFlow: null,
      cooldownMap: {},
      now: lastCloseMs + 10_000,
      activatedAt: lastCloseMs - 60_000,
      lastEvaluatedCandleCloseMs: lastCloseMs,
      enforceClosedCandleGate: true,
    });
    assert.equal(deduped.status, 'ALREADY_EVALUATED_BAR');
  });

  test('3.4 [BUG] OR rule group must match when Condition 1 passes even if Condition 2 has null/unavailable operand (e.g. non-selected symbol CVD)', () => {
    const strat = createBlankStrategyConfig('futures');
    strat.timeframe = '15m';
    strat.longEntry = {
      logic: 'OR',
      conditions: [
        { id: 'pass1', metric: 'RSI_14', comparator: '>=', value: 50, enabled: true },
        { id: 'missing2', metric: 'CVD_BUY_RATIO_PCT', comparator: '>=', value: 60, enabled: true },
      ],
    };

    const candles = makeCandles(Array.from({ length: 60 }, (_, i) => 100 + i * 0.6));
    const evalRes = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: strat,
      symbol: 'ETHUSDT',
      candles,
      pair: makePair('ETHUSDT', candles[candles.length - 1].close),
      orderBook: null,
      aggressorFlow: null,
      cooldownMap: {},
      now: (candles[candles.length - 1].time + 900) * 1000 + 1000,
      activatedAt: 0,
      enforceClosedCandleGate: true,
    });
    assert.equal(
      evalRes.status,
      'TRIGGERED',
      `OR group should match when Condition 1 passes, got ${evalRes.status} (${evalRes.reason})`
    );
  });

  test('3.5 [BUG] CROSSES_ABOVE / CROSSES_BELOW on non-candle metrics (BID_PRESSURE_PCT / CVD_BUY_RATIO_PCT) can never evaluate true because prev === curr', () => {
    const candles = makeCandles(Array.from({ length: 60 }, (_, i) => 100 + i * 0.2));
    const pair = makePair('BTCUSDT', 112);
    pair.bidPressurePct = 70;
    const snaps = computeStrategyMetricSnapshots({
      candles,
      pair,
      orderBook: null,
      aggressorFlow: {
        symbol: 'BTCUSDT',
        trades: [],
        cvdUsd: 50_000,
        buyVolumeUsd: 80_000,
        sellVolumeUsd: 30_000,
        buyRatioPct: 72.7,
        tradeCount: 25,
        cvdSeries: [10_000, 50_000],
      },
    });
    assert.ok(snaps, 'Snapshots should compute on 60 candles');
    const sameLiveSnapshot =
      snaps.current.BID_PRESSURE_PCT === snaps.previous.BID_PRESSURE_PCT &&
      snaps.current.CVD_BUY_RATIO_PCT === snaps.previous.CVD_BUY_RATIO_PCT;
    assert.equal(
      sameLiveSnapshot,
      false,
      'computeStrategyMetricSnapshots assigns identical live BID_PRESSURE_PCT and CVD_BUY_RATIO_PCT to both current and previous snapshots, making CROSSES_ABOVE/CROSSES_BELOW mathematically impossible on those metrics'
    );
  });

  test('3.6 Spot mode strictly blocks shortEntry rules even when short conditions would match', () => {
    const strat = createBlankStrategyConfig('spot');
    strat.directionMode = 'LONG_ONLY';
    strat.longEntry = {
      logic: 'AND',
      conditions: [{ id: 'l1', metric: 'RSI_14', comparator: '>=', value: 90, enabled: true }],
    };
    strat.shortEntry = {
      logic: 'AND',
      conditions: [{ id: 's1', metric: 'RSI_14', comparator: '<=', value: 99, enabled: true }],
    };

    const falling = makeCandles(Array.from({ length: 60 }, (_, i) => 200 - i * 0.5));
    const res = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: strat,
      symbol: 'SOLUSDT',
      candles: falling,
      pair: makePair('SOLUSDT', falling[falling.length - 1].close),
      orderBook: null,
      aggressorFlow: null,
      cooldownMap: {},
      now: (falling[falling.length - 1].time + 900) * 1000 + 1000,
      activatedAt: 0,
      enforceClosedCandleGate: true,
    });
    assert.equal(res.signal, null, 'Spot strategy must never emit a SHORT signal');
  });

  test('3.7 Cooldown enforcement prevents repeated firing inside cooldownSec window', () => {
    const strat = createBlankStrategyConfig('futures');
    strat.risk.cooldownSec = 300;
    strat.longEntry = {
      logic: 'AND',
      conditions: [{ id: 'r1', metric: 'RSI_14', comparator: '>=', value: 50, enabled: true }],
    };

    const rising = makeCandles(Array.from({ length: 60 }, (_, i) => 100 + i * 0.5));
    const closeMs = (rising[rising.length - 1].time + 900) * 1000;

    const blocked = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: strat,
      symbol: 'BTCUSDT',
      candles: rising,
      pair: makePair('BTCUSDT', rising[rising.length - 1].close),
      orderBook: null,
      aggressorFlow: null,
      cooldownMap: { 'BTCUSDT:LONG': closeMs - 10_000 },
      now: closeMs + 1_000,
      activatedAt: 0,
      enforceClosedCandleGate: true,
    });
    assert.equal(blocked.status, 'COOLDOWN');
    assert.equal(blocked.signal, null);
  });

  test('3.8 [CRITICAL] 200-Candle Backtest Preview MUST deduct MARKET entry fees to match Live Strategy Runner', () => {
    const stratEngineSrc = readFileSync(resolve(process.cwd(), 'src/utils/strategyEngine.ts'), 'utf-8');
    const backtestBlock = stratEngineSrc.slice(stratEngineSrc.indexOf('export function run200CandleBacktestPreview'));
    const deductsMarketEntryFee = /marketEntryFee|takerFeeRatePct/.test(backtestBlock);
    assert.equal(
      deductsMarketEntryFee,
      true,
      'run200CandleBacktestPreview opens MARKET trades with feesPaidUsd=0 & realizedPnlUsd=0 (zero entry fee), diverging from live Strategy Runner which charges takerFeeRatePct'
    );
  });

  test('3.9 [CRITICAL] 200-Candle Backtest Preview can NEVER fire EMA_50_VS_200_PCT strategies (window capped at 206 bars < 210 minRequired)', () => {
    const strat = createBlankStrategyConfig('futures');
    strat.timeframe = '15m';
    strat.execution.orderType = 'MARKET';
    strat.longEntry = {
      logic: 'AND',
      conditions: [{ id: 'e200', metric: 'EMA_50_VS_200_PCT', comparator: '>', value: 0.1, enabled: true }],
    };

    assert.equal(computeMinRequiredCandles(strat), 210);

    const candles = makeCandles(Array.from({ length: 260 }, (_, i) => 100 + i * 1.2));
    const bt = run200CandleBacktestPreview({
      strategy: strat,
      symbol: 'BTCUSDT',
      candles,
    });
    assert.ok(
      bt.tradesCount > 0,
      `EMA 200 backtest produced 0 trades on 260 rising bars because run200CandleBacktestPreview slices max 206 bars (i - 205..i) while computeMinRequiredCandles requires 210!`
    );
  });

  test('3.10 [HIGH] Strategy Engine must support HTF indicators, candleOffset, and exitLong/exitShort rule groups (spec gap check)', () => {
    const stratTypesSrc = readFileSync(resolve(process.cwd(), 'src/types/strategy.ts'), 'utf-8');
    const hasHtf = /htfTimeframe|htf/i.test(stratTypesSrc);
    const hasOffset = /candleOffset/i.test(stratTypesSrc);
    const hasExitRules = /exitLong|exitShort/i.test(stratTypesSrc);
    assert.ok(
      hasHtf && hasOffset && hasExitRules,
      `Strategy schema missing spec fields: htfTimeframe=${hasHtf}, candleOffset=${hasOffset}, exitRules=${hasExitRules}`
    );
  });

  test('3.11 [HIGH] strategyKlineQueue must NOT silently pass synthetic fallback candles to Strategy Arena evaluation', () => {
    const queueSrc = readFileSync(resolve(process.cwd(), 'src/services/strategyKlineQueue.ts'), 'utf-8');
    const checksFallback = /isFallback/.test(queueSrc);
    assert.ok(
      checksFallback,
      'strategyKlineQueue.ts discards res.isFallback from fetchBinanceKlines, allowing Strategy Arena to trade on synthetic fallback candles during Binance rate-limiting/outages'
    );
  });
});

// ===========================================================================
// PILLAR 4: UI VALUES, PRECISION & DATA INTEGRITY
// ===========================================================================

describe('Pillar 4 — UI Values, Precision & Data Integrity', () => {
  test('4.1 formatPrice handles DOGEUSDT, 1000PEPEUSDT, PEPEUSDT, SHIBUSDT with full precision', () => {
    assert.equal(formatPrice(0.15234), '0.15234');
    assert.equal(formatPrice(0.008542), '0.008542');
    assert.equal(formatPrice(0.00002385), '0.00002385');
    assert.equal(formatPrice(0.0000185), '0.00001850');
  });

  test('4.2 [HIGH] Low-price coin precision (PEPEUSDT / SHIBUSDT) must NOT be truncated to 6 decimals in Signal/Strategy price rounding', () => {
    const pepeCandles = makeCandles(
      Array.from({ length: 65 }, (_, i) => 0.00002100 + i * 0.000000045)
    );
    const strat = createBlankStrategyConfig('futures');
    strat.timeframe = '15m';
    strat.execution.orderType = 'MARKET';
    strat.longEntry = {
      logic: 'AND',
      conditions: [{ id: 'r1', metric: 'RSI_14', comparator: '>=', value: 50, enabled: true }],
    };

    const rawClose = pepeCandles[pepeCandles.length - 1].close;
    const pepePair = makePair('PEPEUSDT', rawClose);
    pepePair.bestBid = rawClose;
    pepePair.bestAsk = rawClose;

    const res = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: strat,
      symbol: 'PEPEUSDT',
      candles: pepeCandles,
      pair: pepePair,
      orderBook: null,
      aggressorFlow: null,
      cooldownMap: {},
      now: (pepeCandles[pepeCandles.length - 1].time + 900) * 1000 + 1000,
      activatedAt: 0,
      enforceClosedCandleGate: true,
    });

    assert.equal(
      res.status,
      'TRIGGERED',
      `PEPEUSDT ($${rawClose.toFixed(8)}) signal was silently dropped as ${res.status} because 6-decimal roundPx() collapses entryPrice, stopLoss, and tp1 to identical 0.000024 values and fails validateTradeLevels()`
    );
    const entryErrorPct = (Math.abs((res.signal?.entryPrice ?? 0) - rawClose) / rawClose) * 100;
    assert.ok(
      entryErrorPct < 0.05,
      `PEPEUSDT entryPrice distorted by ${entryErrorPct.toFixed(3)}% (raw=${rawClose.toFixed(8)}, rounded=${res.signal?.entryPrice}) due to 6-decimal roundPx cap`
    );
  });

  test('4.3 [MEDIUM] TriggerAuditCollapsible must visually differentiate passed vs failed rule checks', () => {
    const auditSrc = readFileSync(resolve(process.cwd(), 'src/components/TriggerAuditCollapsible.tsx'), 'utf-8');
    const checksPassedField = /r\.passed/.test(auditSrc);
    assert.ok(
      checksPassedField,
      'TriggerAuditCollapsible.tsx never inspects r.passed — failing rules in OR groups or [FLOW] checks render with green CheckCircle2 emerald styling!'
    );
  });

  test('4.4 [MEDIUM] PaperTradingPage must NOT render duplicate TriggerAuditCollapsible components per row', () => {
    const pageSrc = readFileSync(resolve(process.cwd(), 'src/components/PaperTradingPage.tsx'), 'utf-8');
    const occurrences = (pageSrc.match(/<TriggerAuditCollapsible/g) ?? []).length;
    assert.ok(
      occurrences <= 3,
      `PaperTradingPage.tsx renders ${occurrences} <TriggerAuditCollapsible /> tags across 3 tabs (duplicate audit blocks on Open Orders and Closed History rows!)`
    );
  });

  test('4.5 Strategy triggerSnapshot indicator values accurately match the closed candle that fired the trade', () => {
    const candles = makeCandles(Array.from({ length: 65 }, (_, i) => 100 + i * 0.6), 1_700_000_000, 900);
    const closedRsi = computeRSISeries(candles, 14).at(-1)?.value ?? null;
    const closedClose = candles[candles.length - 1].close;

    const strat = createBlankStrategyConfig('futures');
    strat.timeframe = '15m';
    strat.longEntry = {
      logic: 'AND',
      conditions: [{ id: 'r1', metric: 'RSI_14', comparator: '>=', value: 50, enabled: true }],
    };

    const res = evaluateStrategyOnSymbolWithDiagnostics({
      strategy: strat,
      symbol: 'BTCUSDT',
      candles,
      pair: makePair('BTCUSDT', closedClose),
      orderBook: null,
      aggressorFlow: null,
      cooldownMap: {},
      now: (candles[candles.length - 1].time + 900) * 1000 + 2000,
      activatedAt: 0,
      enforceClosedCandleGate: true,
    });

    assert.equal(res.status, 'TRIGGERED');
    assert.ok(res.signal?.triggerSnapshot);
    assert.equal(res.signal?.triggerSnapshot?.referencePrice, closedClose);
    assert.ok(
      closedRsi !== null &&
        Math.abs((res.signal?.triggerSnapshot?.indicators.rsi14 ?? 0) - closedRsi) < 1e-6,
      'triggerSnapshot.indicators.rsi14 must match exact closed-candle Wilder RSI(14)'
    );
  });

  test('4.6 [MEDIUM] SummaryCards whale counter (computeOverviewStats) must NOT double-count active whale walls already in recent signals', () => {
    const pairs = [makePair('BTCUSDT', 95_000)];
    const now = Date.now();
    const book: OrderBookSnapshot = analyzeOrderBook(
      'BTCUSDT',
      [['94990', '50'], ['94980', '1'], ['94970', '1'], ['94960', '1']],
      [['95010', '1'], ['95020', '1'], ['95030', '1'], ['95040', '1']],
      3,
      {},
      now
    );
    assert.equal(book.whaleWalls.length, 1);

    const stats = computeOverviewStats(
      pairs,
      [
        {
          id: 'sig-w1',
          symbol: 'BTCUSDT',
          baseAsset: 'BTC',
          type: 'WHALE_BID_WALL',
          direction: 'bullish',
          label: 'Whale Bid Wall',
          metricText: '1 wall',
          price: 94990,
          change1mPct: 0.1,
          change24hPct: 1,
          quoteVolume24h: 100_000_000,
          bidPressurePct: 90,
          conviction: 'high',
          timestamp: now,
        },
      ],
      book.whaleWalls.length
    );

    assert.equal(
      stats.whaleAndImbalanceCount,
      1,
      `Expected 1 whale event, got ${stats.whaleAndImbalanceCount} (double-counted activeWhaleCount + historical WHALE_BID_WALL signal)`
    );
  });

  test('4.7 TechnicalAnalysisReport & generateCoinTradeSignals produce valid non-NaN R:R and coherent indicator values', () => {
    const c5m = makeCandles(Array.from({ length: 80 }, (_, i) => 200 + i * 0.4), 1_700_000_000, 300);
    const c15m = makeCandles(Array.from({ length: 80 }, (_, i) => 200 + i * 0.4), 1_700_000_000, 900);
    const c1h = makeCandles(Array.from({ length: 80 }, (_, i) => 200 + i * 0.4), 1_700_000_000, 3600);
    const c4h = makeCandles(Array.from({ length: 80 }, (_, i) => 200 + i * 0.4), 1_700_000_000, 14400);

    const ta = buildTechnicalAnalysisReport({
      symbol: 'SOLUSDT',
      candles15m: c15m,
      candles1h: c1h,
      candles4h: c4h,
    });
    assert.ok(Number.isFinite(ta.compositeScore));
    assert.ok(ta.numericSummary && ta.numericSummary.rsi14 !== null && Number.isFinite(ta.numericSummary.rsi14));

    const sigs = generateCoinTradeSignals({
      symbol: 'SOLUSDT',
      marketMode: 'futures',
      candles5m: c5m,
      candles15m: c15m,
      candles1h: c1h,
      candles4h: c4h,
      orderBook: null,
      aggressorFlow: null,
      livePrice: c1h[c1h.length - 1].close,
    });
    assert.ok(sigs.length > 0);
    for (const s of sigs) {
      assert.ok(Number.isFinite(s.riskRewardRatio) && s.riskRewardRatio > 0);
      assert.ok(Number.isFinite(s.entryPrice) && Number.isFinite(s.stopLoss) && s.entryPrice !== s.stopLoss);
    }
  });
});
