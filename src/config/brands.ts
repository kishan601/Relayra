import type { OperationType } from '../types.js';

export interface BrandConfig {
  brand: string;
  tone: 'polite' | 'friendly' | 'formal';
  languages: string[]; // subset of en/hi/hinglish/ta the brand enables
  allowedActions: OperationType[];
}

const ALL: OperationType[] = ['REATTEMPT', 'ADDRESS_UPDATE', 'PAYMENT_MODE_PREPAID', 'RTO_CONFIRM', 'OPT_OUT'];
const DEFAULT_LANGUAGES = ['en', 'hi', 'hinglish', 'ta'];

/** Brand defaults for the pilot brands (dataset). Override via BRAND_CONFIG_JSON env (array). */
const PILOT_BRANDS = [
  'Wakefit', 'Plum', 'boAt', 'Bewakoof', 'Mamaearth', 'Snitch',
  'Sugar Cosmetics', 'Lenskart Lite', 'Bombay Shaving Co', 'The Souled Store',
];

function loadOverrides(): Map<string, Partial<BrandConfig>> {
  const raw = process.env.BRAND_CONFIG_JSON;
  const map = new Map<string, Partial<BrandConfig>>();
  if (!raw) return map;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const b of parsed) if (b?.brand) map.set(b.brand, b);
    }
  } catch { /* invalid override ignored */ }
  return map;
}

const overrides = loadOverrides();

export function brandConfig(brand: string): BrandConfig {
  const base: BrandConfig = {
    brand,
    tone: 'polite',
    languages: [...DEFAULT_LANGUAGES],
    allowedActions: [...ALL],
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

export function actionAllowed(brand: string, type: OperationType): boolean {
  // OPT_OUT is a legal right, never brand-configurable.
  if (type === 'OPT_OUT') return true;
  return brandConfig(brand).allowedActions.includes(type);
}
