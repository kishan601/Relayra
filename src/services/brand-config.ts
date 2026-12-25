import { z } from 'zod';
import type { Store } from '../store/store.js';
import type { BrandRecord } from '../types.js';
import {
  DEFAULT_ACTIONS, DEFAULT_LANGUAGES, __getBrandOverridesForTesting, sanitizeOverrides, type BrandConfig,
} from '../config/brands.js';

export class BrandConfigError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'BrandConfigError'; }
}

export const BrandInput = z.object({
  name: z.string().min(1).max(80),
  tone: z.enum(['polite', 'friendly', 'formal']),
  languages: z.array(z.enum(['en', 'hi', 'hinglish', 'ta'])).min(1),
  allowedActions: z.array(z.enum(['REATTEMPT', 'ADDRESS_UPDATE', 'PAYMENT_MODE_PREPAID', 'RTO_CONFIRM', 'OPT_OUT'])).min(1),
  enabled: z.boolean().optional(),
}).strict();
export type BrandInput = z.infer<typeof BrandInput>;

function toConfig(r: BrandRecord): BrandConfig {
  return { brand: r.name, tone: r.tone, languages: r.languages, allowedActions: r.allowedActions };
}

/**
 * Persistent brand configuration (G11). The database is the source of truth;
 * each instance caches a snapshot for `ttlMs` (default 5 s) to keep read
 * performance constant, and writes invalidate the local cache immediately.
 * Cross-instance changes propagate within the TTL without restart.
 */
export class BrandConfigService {
  private snapshot: Map<string, BrandRecord> | null = null;
  private loadedAt = 0;
  private readonly ttlMs: number;

  constructor(private store: Store, opts: { ttlMs?: number } = {}) {
    this.ttlMs = opts.ttlMs ?? 5000;
  }

  invalidate(): void { this.snapshot = null; }

  private async load(): Promise<Map<string, BrandRecord>> {
    if (this.snapshot && Date.now() - this.loadedAt < this.ttlMs) return this.snapshot;
    let rows = await this.store.listBrandConfigs();
    if (rows.length === 0) {
      // First-boot migration: preserve valid BRAND_CONFIG_JSON entries as persistent rows.
      const env = sanitizeOverrides(JSON.parse(process.env.BRAND_CONFIG_JSON || '[]'));
      const now = Date.now();
      for (const [name, o] of env.entries()) {
        await this.store.upsertBrandConfig({
          name, tone: o.tone || 'polite', languages: o.languages || [...DEFAULT_LANGUAGES],
          allowedActions: o.allowedActions || [...DEFAULT_ACTIONS], enabled: true, createdAt: now, updatedAt: now,
        });
      }
      rows = await this.store.listBrandConfigs();
    }
    this.snapshot = new Map(rows.map((r) => [r.name, r]));
    this.loadedAt = Date.now();
    return this.snapshot;
  }

  /** Resolves a brand's effective config; unknown/disabled brands get safe defaults. */
  async get(brand: string): Promise<BrandConfig> {
    // Test-only override hook takes precedence so injected brand policies are observable end-to-end.
    const test = __getBrandOverridesForTesting()?.get(brand);
    if (test) return {
      brand, tone: test.tone || 'polite', languages: test.languages || [...DEFAULT_LANGUAGES],
      allowedActions: test.allowedActions || [...DEFAULT_ACTIONS],
    };
    const snap = await this.load();
    const r = snap.get(brand);
    if (r && r.enabled) return toConfig(r);
    // Disabled brand: no recovery actions beyond the legal OPT_OUT right.
    if (r && !r.enabled) return { brand, tone: 'polite', languages: [...DEFAULT_LANGUAGES], allowedActions: ['OPT_OUT'] };
    const env = sanitizeOverrides(JSON.parse(process.env.BRAND_CONFIG_JSON || '[]')).get(brand);
    if (env) return {
      brand, tone: env.tone || 'polite', languages: env.languages || [...DEFAULT_LANGUAGES],
      allowedActions: env.allowedActions || [...DEFAULT_ACTIONS],
    };
    return { brand, tone: 'polite', languages: [...DEFAULT_LANGUAGES], allowedActions: [...DEFAULT_ACTIONS] };
  }

  async list(): Promise<BrandRecord[]> { await this.load(); return [...this.snapshot!.values()].sort((a, b) => a.name.localeCompare(b.name)); }

  async create(input: unknown): Promise<BrandRecord> {
    const data = BrandInput.parse(input);
    const snap = await this.load();
    if (snap.has(data.name)) throw new BrandConfigError(409, `Brand '${data.name}' already exists`);
    const now = Date.now();
    const rec: BrandRecord = {
      name: data.name, tone: data.tone, languages: data.languages,
      allowedActions: data.allowedActions, enabled: data.enabled ?? true, createdAt: now, updatedAt: now,
    };
    await this.store.upsertBrandConfig(rec);
    this.invalidate();
    return rec;
  }

  async update(name: string, input: unknown): Promise<BrandRecord> {
    const data = BrandInput.parse(input);
    const current = await this.store.getBrandConfig(name);
    if (!current) throw new BrandConfigError(404, 'Brand not found');
    const rec: BrandRecord = {
      ...current, tone: data.tone, languages: data.languages,
      allowedActions: data.allowedActions, enabled: data.enabled ?? current.enabled, updatedAt: Date.now(),
    };
    await this.store.upsertBrandConfig(rec);
    this.invalidate();
    return rec;
  }

  async setEnabled(name: string, enabled: boolean): Promise<BrandRecord> {
    const current = await this.store.getBrandConfig(name);
    if (!current) throw new BrandConfigError(404, 'Brand not found');
    const rec = { ...current, enabled, updatedAt: Date.now() };
    await this.store.upsertBrandConfig(rec);
    this.invalidate();
    return rec;
  }

  async remove(name: string): Promise<void> {
    await this.store.deleteBrandConfig(name);
    this.invalidate();
  }
}
