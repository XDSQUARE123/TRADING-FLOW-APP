export type GeminiModelGroup =
  | 'Gemini 4 (Flagship)'
  | 'Gemini 3 (Flash & Lite)'
  | 'Legacy Active'
  | 'More From Your API Key';

export type GeminiModelTierBadge = 'Paid' | 'Free / Paid';

export interface GeminiModelCatalogEntry {
  id: string;
  label: string;
  group: GeminiModelGroup;
  tierBadge: GeminiModelTierBadge;
  description: string;
  paidOnly?: boolean;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

export const RESILIENT_FREE_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
] as const;

export const CURATED_GEMINI_MODELS: GeminiModelCatalogEntry[] = [
  // Gemini 4 (Flagship)
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    group: 'Gemini 4 (Flagship)',
    tierBadge: 'Paid',
    description: 'Deepest Quant Reasoning',
    paidOnly: true,
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    group: 'Gemini 4 (Flagship)',
    tierBadge: 'Paid',
    description: 'Frontier Fast Reasoning',
    paidOnly: true,
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    group: 'Gemini 4 (Flagship)',
    tierBadge: 'Free / Paid',
    description: 'Latest Gen-4 Fast Agent',
  },
  // Gemini 3 (Flash & Lite)
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    group: 'Gemini 3 (Flash & Lite)',
    tierBadge: 'Free / Paid',
    description: 'Top Gen-3 Agentic',
  },
  {
    id: 'gemini-3.6-flash',
    label: 'Gemini 3.6 Flash',
    group: 'Gemini 3 (Flash & Lite)',
    tierBadge: 'Free / Paid',
    description: 'Balanced Fast Flash',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    group: 'Gemini 3 (Flash & Lite)',
    tierBadge: 'Free / Paid',
    description: 'High-Quota Low-Latency',
  },
  {
    id: 'gemini-3.1-flash-lite-preview',
    label: 'Gemini 3.1 Flash-Lite Preview',
    group: 'Gemini 3 (Flash & Lite)',
    tierBadge: 'Free / Paid',
    description: 'Ultra-Fast Lightweight',
  },
  // Legacy Active
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash-Lite',
    group: 'Legacy Active',
    tierBadge: 'Free / Paid',
    description: 'Stable Legacy Fallback',
  },
];

const CURATED_BY_ID = new Map(CURATED_GEMINI_MODELS.map((m) => [m.id, m]));

const EXCLUDED_MODEL_SUBSTRINGS = [
  'embedding',
  'imagen',
  'veo',
  'lyria',
  'tts',
  'image',
  'live',
  'aqa',
  'robotics',
  'computer-use',
];

export function isValidGeminiTextModelId(modelId: unknown): modelId is string {
  if (typeof modelId !== 'string') return false;
  const trimmed = modelId.trim();
  if (!/^gemini-[a-z0-9.\-]+$/i.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  return !EXCLUDED_MODEL_SUBSTRINGS.some((sub) => lower.includes(sub));
}

export function isPaidOnlyGeminiModel(modelId: string): boolean {
  return Boolean(CURATED_BY_ID.get(modelId)?.paidOnly);
}

export function isGemini3Or4Model(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return lower.startsWith('gemini-3') || lower.startsWith('gemini-4');
}

export function mergeLiveGeminiModels(
  rawApiModels: Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }>
): GeminiModelCatalogEntry[] {
  const merged = [...CURATED_GEMINI_MODELS];
  const seen = new Set(CURATED_GEMINI_MODELS.map((m) => m.id));

  for (const item of rawApiModels) {
    const methods = item.supportedGenerationMethods ?? [];
    if (!methods.includes('generateContent')) continue;
    const rawName = (item.name ?? '').replace(/^models\//i, '').trim();
    if (!isValidGeminiTextModelId(rawName)) continue;
    if (seen.has(rawName)) continue;
    seen.add(rawName);
    merged.push({
      id: rawName,
      label: item.displayName?.trim() || rawName,
      group: 'More From Your API Key',
      tierBadge: 'Free / Paid',
      description: 'Discovered from API Key',
    });
  }

  return merged;
}
