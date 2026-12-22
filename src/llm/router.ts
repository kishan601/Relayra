import type { Store } from '../store/store.js';
import type { StoredProviderProfile } from '../types.js';
import { decryptSecret } from '../lib/crypto.js';
import { validateProviderUrl } from '../lib/net.js';
import type { LlmProvider, LlmRaw, LlmStats } from './provider.js';
import { createLlmProvider } from './registry.js';

export interface RouterDescription {
  profileId: string | null;
  profileName: string | null;
  type: string | null;
  model: string | null;
  source: 'profile' | 'environment';
}

/**
 * Resolves the active provider/model from the shared store.
 *
 * Multi-instance synchronisation: the active selection is a Postgres row
 * (`ai_runtime_settings`), and every instance re-resolves it at most every
 * `ttlMs` (default 5 s) or immediately when the row's `updated_at` changes.
 * There is no push callback, so propagation is bounded by the TTL, requires no
 * restart, and works through a pooled connection. `invalidate()` only clears
 * this instance's cache.
 */
export class ProviderRouter {
  private cache: { key: string; provider: LlmProvider; profile: StoredProviderProfile | null; resolvedAt: number } | null = null;

  constructor(private deps: {
    store: Store;
    appSecret: string;
    ttlMs: number;
    envDefault: LlmProvider;
    timeoutMs: number;
    cooldownMs?: number;
    allowedHosts?: string[];
  }) {}

  async resolve(): Promise<LlmProvider> {
    try {
      const active = await this.deps.store.getActiveProvider();
      if (!active.profileId) return this.deps.envDefault;
      const key = `${active.profileId}:${active.model || ''}:${active.updatedAt}`;
      if (this.cache && this.cache.key === key && Date.now() - this.cache.resolvedAt < this.deps.ttlMs) {
        return this.cache.provider;
      }
      const profile = await this.deps.store.getProviderProfile(active.profileId);
      if (!profile || !profile.enabled) {
        console.warn(`[relayra] active AI profile ${active.profileId} is missing or disabled; using environment default`);
        return this.deps.envDefault;
      }
      // Defence in depth: re-validate the endpoint on every (TTL-bounded) resolution,
      // so a tampered/legacy row cannot bypass SSRF rules or DNS changes.
      const v = await validateProviderUrl(profile.type as any, profile.baseUrl, this.deps.allowedHosts || []);
      if (!v.ok) {
        console.warn(`[relayra] active AI profile endpoint rejected (${v.reason}); using environment default`);
        return this.deps.envDefault;
      }
      const apiKey = profile.apiKeyEnc ? decryptSecret(profile.apiKeyEnc, this.deps.appSecret, 'ai-provider') : null;
      const provider = createLlmProvider(
        { ...profile, model: active.model || profile.model },
        apiKey,
        { timeoutMs: this.deps.timeoutMs, cooldownMs: this.deps.cooldownMs },
      );
      this.cache = { key, provider, profile, resolvedAt: Date.now() };
      return provider;
    } catch (e) {
      console.warn(`[relayra] provider resolution failed (${(e as Error).message}); using environment default`);
      return this.deps.envDefault;
    }
  }

  invalidate(): void { this.cache = null; }

  async describe(): Promise<RouterDescription> {
    try {
      const active = await this.deps.store.getActiveProvider();
      if (active.profileId) {
        const p = await this.deps.store.getProviderProfile(active.profileId);
        if (p) return { profileId: p.id, profileName: p.name, type: p.type, model: active.model || p.model, source: 'profile' };
      }
    } catch { /* store unavailable */ }
    return { profileId: null, profileName: null, type: null, model: null, source: 'environment' };
  }
}

/** LlmProvider facade over the router; aggregates stats across the providers it uses. */
export class RoutingLlmProvider implements LlmProvider {
  readonly name = 'router';
  readonly stats: LlmStats = {
    calls: 0, errors: 0, primaryUnavailable: false, fallbackModelUsed: false,
    lastLatencyMs: 0, inputTokens: 0, outputTokens: 0, lastModel: null, modelsUsed: {},
  };

  constructor(private router: ProviderRouter) {}

  async interpret(req: { message: string; history: { role: string; text: string }[]; context: Record<string, unknown> }): Promise<LlmRaw | null> {
    const p = await this.router.resolve();
    const snap = {
      calls: p.stats.calls, errors: p.stats.errors,
      i: p.stats.inputTokens, o: p.stats.outputTokens, models: { ...p.stats.modelsUsed },
    };
    const out = await p.interpret(req);
    const s = this.stats;
    s.calls += p.stats.calls - snap.calls;
    s.errors += p.stats.errors - snap.errors;
    s.inputTokens += p.stats.inputTokens - snap.i;
    s.outputTokens += p.stats.outputTokens - snap.o;
    for (const [m, n] of Object.entries(p.stats.modelsUsed)) {
      s.modelsUsed[m] = (s.modelsUsed[m] || 0) + (n - (snap.models[m] || 0));
    }
    s.lastModel = p.stats.lastModel;
    s.lastLatencyMs = p.stats.lastLatencyMs;
    s.primaryUnavailable = p.stats.primaryUnavailable;
    s.fallbackModelUsed = p.stats.fallbackModelUsed;
    return out;
  }
}
