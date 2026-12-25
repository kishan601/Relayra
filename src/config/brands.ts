import { z } from 'zod';
import type { Lang, OperationType } from '../types.js';

export type Tone = 'polite' | 'friendly' | 'formal';

export interface BrandConfig {
  brand: string;
  tone: Tone;
  languages: string[]; // subset of en/hi/hinglish/ta the brand enables
  allowedActions: OperationType[];
}

const TONES = ['polite', 'friendly', 'formal'] as const;
const LANGS = ['en', 'hi', 'hinglish', 'ta'] as const;
const ACTIONS = ['REATTEMPT', 'ADDRESS_UPDATE', 'PAYMENT_MODE_PREPAID', 'RTO_CONFIRM', 'OPT_OUT'] as const;

// Strict: unknown properties are rejected (typos must not be silently ignored).
const OverrideSchema = z.object({
  brand: z.string().min(1),
  tone: z.enum(TONES).optional(),
  languages: z.array(z.enum(LANGS)).optional(),
  allowedActions: z.array(z.enum(ACTIONS)).optional(),
}).strict();

/**
 * Configuration failure semantics (documented decision):
 * - malformed JSON          -> the whole configuration is ignored (defaults), with a warning.
 * - invalid/unknown-key entry -> that entry is dropped, with a warning.
 * - duplicate brand entries  -> the last valid entry wins, with a warning.
 * Invalid brand configuration can only *restrict* behaviour; it is never fatal and
 * can never widen safety boundaries (OPT_OUT is always allowed).
 */

/**
 * Validate untrusted brand overrides (e.g. from BRAND_CONFIG_JSON).
 * Invalid entries are dropped (never partially applied); unknown enum values
 * are rejected rather than silently accepted.
 */
export function sanitizeOverrides(raw: unknown): Map<string, Partial<BrandConfig>> {
  const map = new Map<string, Partial<BrandConfig>>();
  if (!Array.isArray(raw)) return map;
  for (const entry of raw) {
    const parsed = OverrideSchema.safeParse(entry);
    if (!parsed.success) {
      console.warn(`[relayra] ignoring invalid brand config entry: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
      continue;
    }
    const v = parsed.data;
    if (map.has(v.brand)) console.warn(`[relayra] duplicate brand config for '${v.brand}': last entry wins`);
    map.set(v.brand, {
      ...(v.tone ? { tone: v.tone } : {}),
      ...(v.languages?.length ? { languages: v.languages } : {}),
      ...(v.allowedActions?.length ? { allowedActions: v.allowedActions } : {}),
    });
  }
  return map;
}

export const DEFAULT_ACTIONS: OperationType[] = ['REATTEMPT', 'ADDRESS_UPDATE', 'PAYMENT_MODE_PREPAID', 'RTO_CONFIRM', 'OPT_OUT'];
export const DEFAULT_LANGUAGES = ['en', 'hi', 'hinglish', 'ta'];

/** Brand defaults for the pilot brands (dataset). Override via BRAND_CONFIG_JSON env (array). */
const PILOT_BRANDS = [
  'Wakefit', 'Plum', 'boAt', 'Bewakoof', 'Mamaearth', 'Snitch',
  'Sugar Cosmetics', 'Lenskart Lite', 'Bombay Shaving Co', 'The Souled Store',
];

function loadOverrides(): Map<string, Partial<BrandConfig>> {
  const raw = process.env.BRAND_CONFIG_JSON;
  if (!raw) return new Map();
  try {
    return sanitizeOverrides(JSON.parse(raw));
  } catch {
    console.warn('[relayra] BRAND_CONFIG_JSON is not valid JSON; using defaults');
    return new Map();
  }
}

let overrides = loadOverrides();

/** Test-only hook: inject brand overrides for the duration of a test (reset with null). */
let testingOverrides: Map<string, Partial<BrandConfig>> | null = null;
export function __setBrandOverridesForTesting(map: Map<string, Partial<BrandConfig>> | null): void {
  testingOverrides = map;
  overrides = map ?? loadOverrides();
}
export function __getBrandOverridesForTesting(): Map<string, Partial<BrandConfig>> | null {
  return testingOverrides;
}

export function brandConfig(brand: string): BrandConfig {
  const base: BrandConfig = {
    brand,
    tone: 'polite',
    languages: [...DEFAULT_LANGUAGES],
    allowedActions: [...DEFAULT_ACTIONS],
  };
  const o = overrides.get(brand);
  return {
    ...base,
    ...(o?.tone ? { tone: o.tone } : {}),
    ...(o?.languages?.length ? { languages: o.languages } : {}),
    ...(o?.allowedActions?.length ? { allowedActions: o.allowedActions } : {}),
  };
}

export function listBrandConfigs(): BrandConfig[] {
  const names = new Set<string>([...PILOT_BRANDS, ...overrides.keys()]);
  return [...names].map((b) => brandConfig(b));
}

export function actionAllowedFor(config: Pick<BrandConfig, 'allowedActions'>, type: OperationType): boolean {
  // OPT_OUT is a legal right, never brand-configurable.
  if (type === 'OPT_OUT') return true;
  return config.allowedActions.includes(type);
}

export function actionAllowed(brand: string, type: OperationType): boolean {
  return actionAllowedFor(brandConfig(brand), type);
}

/**
 * Brand language policy for agent-initiated messages: keep the requested
 * language when the brand enables it, otherwise use the brand's first enabled
 * language (English when none are configured). Customer-script detection during
 * the conversation is unaffected.
 */
export function pickAllowedLanguage(config: Pick<BrandConfig, 'languages'>, requested: Lang): Lang {
  if (config.languages.includes(requested)) return requested;
  const first = config.languages[0];
  return first === 'hi' || first === 'hinglish' || first === 'ta' ? first : 'en';
}
