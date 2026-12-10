import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decryptSecretValue,
  encryptSecretValue,
  signSessionJwt,
} from '../../functions/_lib/crypto';
import {
  buildGeminiRequestBody,
  buildPreTradeVetoCacheKey,
  callGeminiGenerateContent,
  getCachedVetoResponse,
  normalizeGeminiModel,
  setCachedVetoResponse,
} from '../../functions/_lib/aiAgent';
import { mergeLiveGeminiModels } from '../constants/geminiModels';
import { onRequest } from '../../functions/api/[[path]]';
import {
  askQuantCopilot,
  evaluatePreTradeVeto,
  extractValidatedStrategyFromMarkdown,
  optimizeStrategyWithAi,
} from '../services/aiQuantAgent';
import { createBlankStrategyConfig } from '../utils/strategyEngine';
import type { CandleBar } from '../types/market';

function makeCandles(count: number, startPrice = 100): CandleBar[] {
  const out: CandleBar[] = [];
  for (let i = 0; i < count; i++) {
    const close = startPrice + i * 0.4 + Math.sin(i / 4) * 0.8;
    out.push({
      time: 1_700_000_000 + i * 900,
      open: close - 0.2,
      high: close + 0.6,
      low: close - 0.6,
      close,
      volume: 1000 + i * 10,
    });
  }
  return out;
}

describe('Gemini AI Quant Agent — Vault, Quota, Fail-Safe & Safety Gates', () => {
  test('1. AES-256-GCM uses unique random IVs per save & GET /api/ai/config never exposes raw key', async () => {
    const masterKey = 'test-master-encryption-key-32-bytes-minimum';
    const jwtSecret = 'test-jwt-secret-key-32-bytes-minimum';
    const rawKey = 'AIzaSyTestSecretKeyValue1234567890';

    const enc1 = await encryptSecretValue(rawKey, masterKey);
    const enc2 = await encryptSecretValue(rawKey, masterKey);
    assert.notEqual(enc1.iv, enc2.iv, 'Each save must generate a fresh random 12-byte IV');
    assert.equal(await decryptSecretValue(enc1.cipherText, enc1.iv, masterKey), rawKey);

    const userId = 'usr_ai_test_1';
    const token = await signSessionJwt({ sub: userId, email: 'ai@depthflow.io', name: 'AI' }, jwtSecret);

    // Mock D1 database
    const mockDb = {
      prepare(sql: string) {
        let boundArgs: unknown[] = [];
        return {
          bind(...args: unknown[]) {
            boundArgs = args;
            return this;
          },
          async run() {
            return { success: true };
          },
          async first<T>() {
            if (sql.includes('FROM user_ai_config')) {
              return {
                gemini_api_key_enc: enc1.cipherText,
                gemini_api_key_iv: enc1.iv,
                model: 'gemini-2.5-flash',
                enabled: 1,
                pre_trade_veto: 1,
                auto_optimize_interval: 10,
                hourly_call_limit: 15,
              } as T;
            }
            if (sql.includes('COUNT(*)')) {
              assert.equal(boundArgs[0], userId);
              return { cnt: 3 } as T;
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
        };
      },
    };

    const res = await onRequest({
      request: new Request('https://depthflow.pages.dev/api/ai/config', {
        method: 'GET',
        headers: { Cookie: `df_session=${token}` },
      }),
      env: {
        DB: mockDb as unknown as import('../../functions/_lib/types').D1Database,
        JWT_SECRET: jwtSecret,
        ENCRYPTION_MASTER_KEY: masterKey,
      },
      params: {},
      waitUntil: () => {},
    });

    assert.equal(res.status, 200);
    const bodyText = await res.text();
    assert.equal(bodyText.includes(rawKey), false, 'Raw Gemini API key must NEVER appear in response');
    const json = JSON.parse(bodyText) as {
      hasKey: boolean;
      maskedKey: string;
      model: string;
      callsUsedLastHour: number;
    };
    assert.equal(json.hasKey, true);
    assert.equal(json.maskedKey, 'AIza...7890');
    assert.equal(json.model, 'gemini-3.8-flash');
    assert.equal(json.callsUsedLastHour, 3);
    assert.equal(normalizeGeminiModel('gemini-2.0-flash'), 'gemini-3.8-flash');
    assert.equal(normalizeGeminiModel('gemini-2.5-flash'), 'gemini-3.8-flash');
    assert.equal(normalizeGeminiModel('gemini-2.5-flash-lite'), 'gemini-2.5-flash-lite');
  });

  test('2. Hourly rate-limit enforcement (429 AI_QUOTA_GUARD) & 5-minute pre_trade_veto cache deduplication', async () => {
    const masterKey = 'test-master-encryption-key-32-bytes-minimum';
    const jwtSecret = 'test-jwt-secret-key-32-bytes-minimum';
    const enc = await encryptSecretValue('AIzaSyTestSecretKeyValue1234567890', masterKey);
    const userId = 'usr_quota_test';
    const token = await signSessionJwt({ sub: userId, email: 'q@depthflow.io', name: 'Q' }, jwtSecret);

    // 5-min TTL cache test
    const cacheKey = buildPreTradeVetoCacheKey({
      userId,
      marketMode: 'futures',
      symbol: 'SOLUSDT',
      side: 'LONG',
      candleCloseTime: 1_700_000_000_000,
    });
    const t0 = 1_700_000_100_000;
    setCachedVetoResponse(cacheKey, { ok: true, data: { decision: 'APPROVE' } }, t0);
    assert.ok(getCachedVetoResponse(cacheKey, t0 + 60_000), 'Cache hit expected within 5 minutes');
    assert.equal(
      getCachedVetoResponse(cacheKey, t0 + 5 * 60_000 + 1),
      null,
      'Cache must expire after 5 minutes'
    );

    // Hourly quota guard test (15/15 used -> 429 AI_QUOTA_GUARD)
    const mockDbAtLimit = {
      prepare(sql: string) {
        return {
          bind() {
            return this;
          },
          async run() {
            return { success: true };
          },
          async first<T>() {
            if (sql.includes('FROM user_ai_config')) {
              return {
                gemini_api_key_enc: enc.cipherText,
                gemini_api_key_iv: enc.iv,
                model: 'gemini-2.5-flash',
                enabled: 1,
                pre_trade_veto: 1,
                hourly_call_limit: 15,
              } as T;
            }
            if (sql.includes('COUNT(*)')) {
              return { cnt: 15 } as T;
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
        };
      },
    };

    const res = await onRequest({
      request: new Request('https://depthflow.pages.dev/api/ai/agent', {
        method: 'POST',
        headers: {
          Cookie: `df_session=${token}`,
          Origin: 'https://depthflow.pages.dev',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'copilot_chat',
          prompt: 'Analyze losses',
        }),
      }),
      env: {
        DB: mockDbAtLimit as unknown as import('../../functions/_lib/types').D1Database,
        JWT_SECRET: jwtSecret,
        ENCRYPTION_MASTER_KEY: masterKey,
      },
      params: {},
      waitUntil: () => {},
    });

    assert.equal(res.status, 429);
    const json = (await res.json()) as { ok: boolean; code: string };
    assert.equal(json.ok, false);
    assert.equal(json.code, 'AI_QUOTA_GUARD');
  });

  test('3. Fail-safe fallback returns APPROVE (fallback: true) on simulated Gemini 429 or timeout without throwing', async () => {
    const baseInput = {
      symbol: 'BTCUSDT',
      marketMode: 'futures' as const,
      side: 'LONG' as const,
      strategyName: 'Test Strat',
      entry: 90_000,
      sl: 88_000,
      tp1: 94_000,
      rrRatio: 2.0,
    };

    const on429 = await evaluatePreTradeVeto(baseInput, async () => ({
      ok: false,
      code: 'GEMINI_RATE_LIMIT',
      error: '429 Too Many Requests',
    }));
    assert.equal(on429.decision, 'APPROVE');
    assert.equal(on429.sizeMultiplier, 1);
    assert.equal(on429.fallback, true);

    const onTimeout = await evaluatePreTradeVeto(baseInput, async () => {
      throw new Error('AbortError: timeout');
    });
    assert.equal(onTimeout.decision, 'APPROVE');
    assert.equal(onTimeout.sizeMultiplier, 1);
    assert.equal(onTimeout.fallback, true);
  });

  test('4. Optimizer safety gate rejects invalid/hallucinated metrics and preserves Spot-only constraints', async () => {
    const spotStrat = createBlankStrategyConfig('spot');
    const candles = makeCandles(260);

    // 4a. Hallucinated metric must be rejected
    const badRes = await optimizeStrategyWithAi(
      {
        strategy: spotStrat,
        closedTradesCount: 8,
        performance: { winRatePct: 45, profitFactor: 0.9, maxDrawdownPct: 4, netPnlUsd: -120 },
        backtestCandles: candles,
      },
      async () => ({
        ok: true,
        data: {
          summary: 'Bad proposal',
          proposedConfig: {
            ...spotStrat,
            longEntry: {
              logic: 'AND',
              conditions: [
                { id: 'bad1', metric: 'HALLUCINATED_METRIC', comparator: '>', value: 50, enabled: true },
              ],
            },
          },
        },
      })
    );
    assert.equal(badRes.ok, false);
    assert.ok(badRes.validationErrors && badRes.validationErrors.length > 0);

    // 4b. Valid proposal on Spot must force-preserve leverage=1, LONG_ONLY, and empty shortEntry
    const goodRes = await optimizeStrategyWithAi(
      {
        strategy: spotStrat,
        closedTradesCount: 8,
        performance: { winRatePct: 45, profitFactor: 0.9, maxDrawdownPct: 4, netPnlUsd: -120 },
        backtestCandles: candles,
      },
      async () => ({
        ok: true,
        data: {
          summary: 'Tighten RSI entry',
          diagnosis: ['Choppy entries'],
          changesMade: ['Raise RSI threshold'],
          proposedConfig: {
            ...spotStrat,
            marketMode: 'futures', // AI tries to flip to futures
            directionMode: 'BOTH', // AI tries to enable shorts
            risk: { ...spotStrat.risk, leverage: 10 }, // AI tries 10x leverage
            shortEntry: {
              logic: 'AND',
              conditions: [{ id: 's1', metric: 'RSI_14', comparator: '<=', value: 30, enabled: true }],
            },
          },
        },
      })
    );
    assert.equal(goodRes.ok, true);
    assert.equal(goodRes.proposedConfig?.marketMode, 'spot');
    assert.equal(goodRes.proposedConfig?.directionMode, 'LONG_ONLY');
    assert.equal(goodRes.proposedConfig?.risk.leverage, 1);
    assert.equal(goodRes.proposedConfig?.shortEntry.conditions.length, 0);
    assert.ok(goodRes.abBacktest?.original && goodRes.abBacktest?.proposed);
  });

  test('5. Copilot JSON detector extracts valid StrategyConfig v1.0 blocks, rejects invalid ones, and SW bypasses /api/ai/*', () => {
    const validStrat = createBlankStrategyConfig('futures');
    const validMd = `Here is a safe strategy:\n\`\`\`json\n${JSON.stringify(validStrat, null, 2)}\n\`\`\``;
    const validExtracted = extractValidatedStrategyFromMarkdown(validMd);
    assert.ok(validExtracted.validStrategy);
    assert.equal(validExtracted.validationErrors.length, 0);

    const invalidMd = `Bad strategy:\n\`\`\`json\n${JSON.stringify({
      schemaVersion: '1.0',
      name: 'Invalid',
      longEntry: {
        logic: 'ALL',
        conditions: [{ id: 'x', metric: 'FAKE_IND', comparator: 'GT', value: 1, enabled: true }],
      },
    })}\n\`\`\``;
    const invalidExtracted = extractValidatedStrategyFromMarkdown(invalidMd);
    assert.equal(invalidExtracted.validStrategy, null);
    assert.ok(invalidExtracted.validationErrors.length > 0);

    const swSrc = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf-8');
    assert.ok(swSrc.includes("url.pathname.startsWith('/api/')"));
  });

  test('6. modelOverride routes to requested Gemini 4 / Gemini 3 model cleanly', async () => {
    let capturedOverride: string | undefined;
    const res = await askQuantCopilot(
      {
        userMessage: 'Check BTCUSDT',
        snapshot: { marketMode: 'futures', selectedSymbol: 'BTCUSDT' },
        modelOverride: 'gemini-4-hydrogen',
      },
      async (payload) => {
        capturedOverride = payload.modelOverride;
        return {
          ok: true,
          modelUsed: payload.modelOverride,
          usedFallback: false,
          text: 'BTCUSDT is trending.',
        };
      }
    );
    assert.equal(res.ok, true);
    assert.equal(capturedOverride, 'gemini-4-hydrogen');
    assert.equal(res.modelUsed, 'gemini-4-hydrogen');
  });

  test('7. Live model discovery filters out TTS/Image/Embedding/Live models and merges curated metadata', async () => {
    const merged = mergeLiveGeminiModels([
      { name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-4.5-pro-preview', displayName: 'Gemini 4.5 Pro Preview', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-live-2.5-flash', supportedGenerationMethods: ['bidiGenerateContent'] },
      { name: 'models/veo-3.0-generate', supportedGenerationMethods: ['generateContent'] },
    ]);

    const ids = merged.map((m) => m.id);
    assert.ok(ids.includes('gemini-4-carbon'));
    assert.ok(ids.includes('gemini-4.5-pro-preview'));
    assert.equal(ids.includes('gemini-2.5-flash-preview-tts'), false);
    assert.equal(ids.includes('gemini-2.5-flash-image'), false);
    assert.equal(ids.includes('gemini-embedding-001'), false);
    assert.equal(ids.includes('gemini-live-2.5-flash'), false);
    assert.equal(ids.includes('veo-3.0-generate'), false);

    const discovered = merged.find((m) => m.id === 'gemini-4.5-pro-preview');
    assert.equal(discovered?.group, 'More From Your API Key');
  });

  test('8. Deprecated sampling params are omitted on Gemini 3+/4 and Paid-only 403/429 returns clear upgrade hint', async () => {
    const g4Body = buildGeminiRequestBody({
      model: 'gemini-4-hydrogen',
      systemInstruction: 'sys',
      userPrompt: 'hi',
      expectJson: true,
    }) as { generationConfig?: Record<string, unknown> };
    assert.equal('temperature' in (g4Body.generationConfig ?? {}), false);
    assert.equal('topP' in (g4Body.generationConfig ?? {}), false);
    assert.equal('topK' in (g4Body.generationConfig ?? {}), false);
    assert.equal(g4Body.generationConfig?.responseMimeType, 'application/json');

    const g3Body = buildGeminiRequestBody({
      model: 'gemini-3.8-flash',
      systemInstruction: 'sys',
      userPrompt: 'hi',
      expectJson: false,
    }) as { generationConfig?: Record<string, unknown> };
    assert.equal(g3Body.generationConfig, undefined);

    const paidErr = await callGeminiGenerateContent({
      apiKey: 'AIzaFreeKey12345678901234567890',
      model: 'gemini-4-carbon',
      systemInstruction: 'sys',
      userPrompt: 'hi',
      expectJson: false,
      retryDelayMs: 0,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ error: { message: 'This model requires paid billing tier.' } }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )) as unknown as typeof fetch,
    });

    assert.equal(paidErr.ok, false);
    if (!paidErr.ok) {
      assert.equal(paidErr.code, 'PAID_MODEL_REQUIRED');
      assert.ok(paidErr.error.includes('Paid Gemini API key'));
    }
  });

  test('9. hourly_call_limit=0 allows unlimited calls, duplicate trade_autopsy is deduplicated, and Copilot suppresses unsolicited JSON', async () => {
    const masterKey = 'test-master-encryption-key-32-bytes-minimum';
    const jwtSecret = 'test-jwt-secret-key-32-bytes-minimum';
    const enc = await encryptSecretValue('AIzaSyTestSecretKeyValue1234567890', masterKey);
    const userId = 'usr_unlimited_test';
    const token = await signSessionJwt({ sub: userId, email: 'u@depthflow.io', name: 'U' }, jwtSecret);

    // 9a. hourly_call_limit=0 bypasses 429 AI_QUOTA_GUARD even when used count is high (e.g., 500)
    // and duplicate trade_autopsy on same tradeId returns deduplicated=true without calling Gemini
    const mockDbUnlimited = {
      prepare(sql: string) {
        return {
          bind() {
            return this;
          },
          async run() {
            return { success: true };
          },
          async first<T>() {
            if (sql.includes('FROM user_ai_config')) {
              return {
                gemini_api_key_enc: enc.cipherText,
                gemini_api_key_iv: enc.iv,
                model: 'gemini-3.8-flash',
                enabled: 1,
                pre_trade_veto: 1,
                hourly_call_limit: 0,
              } as T;
            }
            if (sql.includes('WHERE id = ? AND user_id = ?')) {
              return {
                id: `autopsy_${userId}_trade99`,
                payload_json: JSON.stringify({
                  rootCauseTitle: 'Stop Too Tight',
                  actionableLesson: 'Widen SL to 1.5x ATR',
                  category: 'SL_PLACEMENT',
                  confidence: 0.78,
                }),
              } as T;
            }
            if (sql.includes('COUNT(*)')) {
              return { cnt: 500 } as T;
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
        };
      },
    };

    const autopsyRes = await onRequest({
      request: new Request('https://depthflow.pages.dev/api/ai/agent', {
        method: 'POST',
        headers: {
          Cookie: `df_session=${token}`,
          Origin: 'https://depthflow.pages.dev',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'trade_autopsy',
          tradeId: 'trade99',
          symbol: 'SOLUSDT',
          prompt: '{"tradeId":"trade99"}',
        }),
      }),
      env: {
        DB: mockDbUnlimited as unknown as import('../../functions/_lib/types').D1Database,
        JWT_SECRET: jwtSecret,
        ENCRYPTION_MASTER_KEY: masterKey,
      },
      params: {},
      waitUntil: () => {},
    });

    assert.equal(autopsyRes.status, 200);
    const autopsyJson = (await autopsyRes.json()) as {
      ok: boolean;
      deduplicated?: boolean;
      data?: { category?: string };
    };
    assert.equal(autopsyJson.ok, true);
    assert.equal(autopsyJson.deduplicated, true);
    assert.equal(autopsyJson.data?.category, 'SL_PLACEMENT');

    // 9b. Copilot system instruction strictly suppresses unsolicited strategy JSON
    let capturedSystemInstruction = '';
    await askQuantCopilot(
      {
        userMessage: 'මගේ අන්තිම loss එක වුණේ ඇයි?',
        snapshot: { marketMode: 'futures', selectedSymbol: 'SOLUSDT' },
      },
      async (payload) => {
        capturedSystemInstruction = payload.systemInstruction ?? '';
        return { ok: true, text: 'SOLUSDT trade lost due to tight SL.' };
      }
    );
    assert.ok(capturedSystemInstruction.includes('NEVER output StrategyConfig v1.0 JSON'));
  });
});
