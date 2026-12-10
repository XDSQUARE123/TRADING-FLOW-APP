import {
  CURATED_GEMINI_MODELS,
  DEFAULT_GEMINI_MODEL,
  isGemini3Or4Model,
  isPaidOnlyGeminiModel,
  isValidGeminiTextModelId,
  mergeLiveGeminiModels,
  RESILIENT_FREE_FALLBACK_MODELS,
  type GeminiModelCatalogEntry,
} from '../../src/constants/geminiModels';

export type AllowedGeminiModel = string;

const RETIRED_MODEL_MAP: Record<string, string> = {
  'gemini-2.0-flash': DEFAULT_GEMINI_MODEL,
  'gemini-2.5-flash': DEFAULT_GEMINI_MODEL,
};

export function normalizeGeminiModel(raw?: unknown): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed in RETIRED_MODEL_MAP) {
      return RETIRED_MODEL_MAP[trimmed];
    }
    if (isValidGeminiTextModelId(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_GEMINI_MODEL;
}

export function clampHourlyCallLimit(raw?: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.min(60, n));
}

export function clampAutoOptimizeInterval(raw?: unknown): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return 10;
  return Math.max(5, Math.min(100, n));
}

export function buildPreTradeVetoCacheKey(params: {
  userId: string;
  marketMode: string;
  symbol: string;
  side: string;
  candleCloseTime: number | string;
}): string {
  return `${params.userId}:${params.marketMode}:${params.symbol.toUpperCase()}:${params.side.toUpperCase()}:${params.candleCloseTime}`;
}

interface VetoCacheEntry {
  expiresAt: number;
  response: Record<string, unknown>;
}

const VETO_CACHE_TTL_MS = 5 * 60 * 1000;
const vetoCache = new Map<string, VetoCacheEntry>();

export function getCachedVetoResponse(key: string, now = Date.now()): Record<string, unknown> | null {
  const hit = vetoCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= now) {
    vetoCache.delete(key);
    return null;
  }
  return hit.response;
}

export function setCachedVetoResponse(
  key: string,
  response: Record<string, unknown>,
  now = Date.now()
): void {
  if (vetoCache.size > 500) {
    for (const [k, v] of vetoCache.entries()) {
      if (v.expiresAt <= now) vetoCache.delete(k);
    }
  }
  vetoCache.set(key, {
    expiresAt: now + VETO_CACHE_TTL_MS,
    response,
  });
}

export interface GeminiContentTurn {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

export function buildGeminiRequestBody(params: {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  contents?: GeminiContentTurn[];
  expectJson: boolean;
}): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = {};
  // Gemini 3+ & Gemini 4 deprecate temperature/top_p/top_k; omit them to prevent HTTP 400
  if (!isGemini3Or4Model(params.model)) {
    generationConfig.temperature = params.expectJson ? 0.2 : 0.45;
  }
  if (params.expectJson) {
    generationConfig.responseMimeType = 'application/json';
  }

  const contentsPayload =
    Array.isArray(params.contents) && params.contents.length > 0
      ? params.contents
      : [
          {
            role: 'user',
            parts: [{ text: params.userPrompt }],
          },
        ];

  return {
    systemInstruction: {
      parts: [{ text: params.systemInstruction }],
    },
    contents: contentsPayload,
    ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
  };
}

function isPaidBillingOrQuotaError(status: number, message: string): boolean {
  if (status === 403) return true;
  if (status === 429 && /billing|paid|quota|tier|limit:\s*0/i.test(message)) {
    return true;
  }
  return /billing|requires.*paid|paid.*tier/i.test(message);
}

export async function callGeminiGenerateContent(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  contents?: GeminiContentTurn[];
  expectJson: boolean;
  autoFallback?: boolean;
  timeoutMs?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<
  | { ok: true; text: string; modelUsed: string; usedFallback: boolean }
  | { ok: false; status: number; code: string; error: string }
> {
  const fetchFn = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? 15_000;
  const autoFallback = params.autoFallback !== false;

  const invokeOnce = async (targetModel: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        targetModel
      )}:generateContent`;
      const body = buildGeminiRequestBody({
        model: targetModel,
        systemInstruction: params.systemInstruction,
        userPrompt: params.userPrompt,
        contents: params.contents,
        expectJson: params.expectJson,
      });

      const res = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': params.apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const data = (await res.json().catch(() => ({}))) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        error?: { message?: string; status?: string };
      };

      if (!res.ok) {
        return {
          ok: false as const,
          status: res.status,
          message: data.error?.message || `Gemini API HTTP ${res.status}`,
        };
      }

      const text =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? '')
          .join('')
          .trim() ?? '';

      if (!text) {
        return {
          ok: false as const,
          status: 502,
          message: 'Gemini returned an empty response.',
        };
      }

      return { ok: true as const, text, modelUsed: targetModel };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        ok: false as const,
        status: isAbort ? 504 : 502,
        message: isAbort
          ? 'Gemini API request timed out after 15s.'
          : err instanceof Error
            ? err.message
            : 'Network error calling Gemini API.',
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await invokeOnce(params.model);

  // Paid-only model check: return clear upgrade guidance instead of silent downgrade
  if (!res.ok && isPaidOnlyGeminiModel(params.model) && isPaidBillingOrQuotaError(res.status, res.message)) {
    return {
      ok: false,
      status: res.status === 403 ? 403 : 429,
      code: 'PAID_MODEL_REQUIRED',
      error:
        'This model requires a Paid Gemini API key — switch to Gemini 4 Hydrogen or 3.5 Flash-Lite, or enable Paid billing in Google AI Studio.',
    };
  }

  // On 503 UNAVAILABLE or 429 overload: 1 short jittered retry (~900ms)
  if (!res.ok && (res.status === 503 || res.status === 429)) {
    const delayMs = params.retryDelayMs ?? 750 + Math.floor(Math.random() * 300);
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    res = await invokeOnce(params.model);
  }

  // Cascade through resilient Free-tier fallback models on 404/503/429 if autoFallback is enabled
  if (!res.ok && autoFallback && (res.status === 404 || res.status === 503 || res.status === 429)) {
    const tried = new Set([params.model]);
    for (const candidate of RESILIENT_FREE_FALLBACK_MODELS) {
      if (tried.has(candidate)) continue;
      tried.add(candidate);
      const nextRes = await invokeOnce(candidate);
      if (nextRes.ok) {
        return {
          ok: true,
          text: nextRes.text,
          modelUsed: nextRes.modelUsed,
          usedFallback: true,
        };
      }
      res = nextRes;
    }
  }

  if (!res.ok) {
    const code =
      res.status === 429
        ? 'GEMINI_RATE_LIMIT'
        : res.status === 504
          ? 'GEMINI_TIMEOUT'
          : 'GEMINI_UPSTREAM_ERROR';
    return {
      ok: false,
      status: res.status,
      code,
      error: res.message,
    };
  }

  return {
    ok: true,
    text: res.text,
    modelUsed: res.modelUsed,
    usedFallback: res.modelUsed !== params.model,
  };
}

const MODEL_DISCOVERY_TTL_MS = 60 * 60 * 1000;
const modelDiscoveryCache = new Map<
  string,
  { expiresAt: number; models: GeminiModelCatalogEntry[]; source: 'live' | 'curated' }
>();

export async function discoverLiveGeminiModels(params: {
  apiKey?: string | null;
  cacheScope?: string;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ models: GeminiModelCatalogEntry[]; source: 'live' | 'curated' }> {
  const scope = params.cacheScope || 'default';
  const now = Date.now();

  if (!params.apiKey) {
    return { models: CURATED_GEMINI_MODELS, source: 'curated' };
  }

  if (!params.forceRefresh) {
    const cached = modelDiscoveryCache.get(scope);
    if (cached && cached.expiresAt > now) {
      return { models: cached.models, source: cached.source };
    }
  }

  const fetchFn = params.fetchImpl ?? fetch;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetchFn(
        'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
        {
          method: 'GET',
          headers: {
            'x-goog-api-key': params.apiKey,
            Accept: 'application/json',
          },
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        return { models: CURATED_GEMINI_MODELS, source: 'curated' };
      }
      const data = (await res.json().catch(() => ({}))) as {
        models?: Array<{
          name?: string;
          displayName?: string;
          supportedGenerationMethods?: string[];
        }>;
      };
      const merged = mergeLiveGeminiModels(Array.isArray(data.models) ? data.models : []);
      modelDiscoveryCache.set(scope, {
        expiresAt: now + MODEL_DISCOVERY_TTL_MS,
        models: merged,
        source: 'live',
      });
      return { models: merged, source: 'live' };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { models: CURATED_GEMINI_MODELS, source: 'curated' };
  }
}
