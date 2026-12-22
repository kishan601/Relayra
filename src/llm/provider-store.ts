import { randomUUID } from 'node:crypto';
import type { Store } from '../store/store.js';
import type { ActiveProviderSetting, StoredProviderProfile } from '../types.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { validateProviderUrl } from '../lib/net.js';
import {
  createLlmProvider, ProviderProfileInput, toPublicProfile, type PublicProviderProfile,
} from './registry.js';

export class ProviderError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'ProviderError'; }
}

export interface ProviderDiagnostics {
  profileId: string;
  reachable: boolean;
  authenticated: boolean | null;
  models: string[];
  modelAvailable: boolean | null;
  inferenceOk: boolean;
  latencyMs: number;
  errorClass: string | null;
  error: string | null;
}

/**
 * Provider-profile management: CRUD over the persistent store, credential
 * encryption (AES-256-GCM, purpose-separated), SSRF validation, activation
 * with connectivity verification, and diagnostics. All secrets stay server-side.
 */
export class ProviderService {
  constructor(
    private store: Store,
    private deps: { appSecret: string; allowedHosts: string[]; timeoutMs: number; cooldownMs?: number },
  ) {}

  private async validateEndpoint(type: string, baseUrl: string): Promise<void> {
    const v = await validateProviderUrl(type as any, baseUrl, this.deps.allowedHosts);
    if (!v.ok) throw new ProviderError(422, `Endpoint rejected: ${v.reason}`);
  }

  async list(): Promise<{ profiles: PublicProviderProfile[]; active: ActiveProviderSetting; activeProfile: PublicProviderProfile | null }> {
    const [profiles, active] = await Promise.all([this.store.listProviderProfiles(), this.store.getActiveProvider()]);
    const activeProfile = profiles.find((p) => p.id === active.profileId);
    return { profiles: profiles.map(toPublicProfile), active, activeProfile: activeProfile ? toPublicProfile(activeProfile) : null };
  }

  async create(input: unknown): Promise<PublicProviderProfile> {
    const data = ProviderProfileInput.parse(input);
    await this.validateEndpoint(data.type, data.baseUrl);
    const existing = await this.store.listProviderProfiles();
    if (existing.some((p) => p.name.toLowerCase() === data.name.toLowerCase())) {
      throw new ProviderError(409, `A profile named '${data.name}' already exists`);
    }
    const now = Date.now();
    const profile: StoredProviderProfile = {
      id: randomUUID(), name: data.name, type: data.type, baseUrl: data.baseUrl.replace(/\/+$/, ''),
      apiKeyEnc: data.apiKey ? encryptSecret(data.apiKey, this.deps.appSecret, 'ai-provider') : null,
      model: data.model, fallbackModel: data.fallbackModel || null,
      enabled: data.enabled ?? true, createdAt: now, updatedAt: now,
    };
    await this.store.upsertProviderProfile(profile);
    return toPublicProfile(profile);
  }

  async update(id: string, input: unknown): Promise<PublicProviderProfile> {
    const data = ProviderProfileInput.parse(input);
    const current = await this.store.getProviderProfile(id);
    if (!current) throw new ProviderError(404, 'Provider profile not found');
    await this.validateEndpoint(data.type, data.baseUrl);
    const others = (await this.store.listProviderProfiles()).filter((p) => p.id !== id);
    if (others.some((p) => p.name.toLowerCase() === data.name.toLowerCase())) {
      throw new ProviderError(409, `A profile named '${data.name}' already exists`);
    }
    const active = await this.store.getActiveProvider();
    if (active.profileId === id && data.enabled === false) {
      throw new ProviderError(409, 'Cannot disable the active profile; activate another profile first');
    }
    const profile: StoredProviderProfile = {
      ...current,
      name: data.name, type: data.type, baseUrl: data.baseUrl.replace(/\/+$/, ''),
      // Credential is preserved unless explicitly replaced.
      apiKeyEnc: data.apiKey ? encryptSecret(data.apiKey, this.deps.appSecret, 'ai-provider') : current.apiKeyEnc,
      model: data.model, fallbackModel: data.fallbackModel || null,
      enabled: data.enabled ?? current.enabled, updatedAt: Date.now(),
    };
    await this.store.upsertProviderProfile(profile);
    if (active.profileId === id) {
      // keep the active model valid when the profile's default model changes
      await this.store.setActiveProvider(id, active.model || profile.model);
    }
    return toPublicProfile(profile);
  }

  async remove(id: string): Promise<void> {
    const active = await this.store.getActiveProvider();
    if (active.profileId === id) throw new ProviderError(409, 'Cannot delete the active profile; activate another profile first');
    await this.store.deleteProviderProfile(id);
  }

  private async buildProvider(profile: StoredProviderProfile, model?: string) {
    const apiKey = profile.apiKeyEnc ? decryptSecret(profile.apiKeyEnc, this.deps.appSecret, 'ai-provider') : null;
    return createLlmProvider({ ...profile, model: model || profile.model }, apiKey, {
      timeoutMs: this.deps.timeoutMs, cooldownMs: this.deps.cooldownMs,
    });
  }

  async test(id: string): Promise<ProviderDiagnostics> {
    const profile = await this.store.getProviderProfile(id);
    if (!profile) throw new ProviderError(404, 'Provider profile not found');
    const provider = await this.buildProvider(profile);
    const ping = provider.ping
      ? await provider.ping()
      : { ok: false, latencyMs: 0, models: [] as string[], error: 'provider does not support diagnostics' };
    let inferenceOk = false;
    let inferenceError: string | null = null;
    if (ping.ok && provider.inferenceProbe) {
      const probe = await provider.inferenceProbe();
      inferenceOk = probe.ok;
      inferenceError = probe.error ?? null;
    }
    const modelAvailable = ping.models.length ? ping.models.includes(profile.model) : null;
    return {
      profileId: id,
      reachable: ping.ok,
      authenticated: ping.ok ? true : null,
      models: ping.models,
      modelAvailable,
      inferenceOk,
      latencyMs: ping.latencyMs,
      errorClass: ping.ok ? (inferenceOk ? null : 'inference') : 'connection',
      error: ping.error ?? inferenceError,
    };
  }

  async activate(id: string, model?: string): Promise<{ active: ActiveProviderSetting }> {
    const profile = await this.store.getProviderProfile(id);
    if (!profile) throw new ProviderError(404, 'Provider profile not found');
    if (!profile.enabled) throw new ProviderError(409, 'Profile is disabled');
    const targetModel = model || profile.model;
    const diag = await this.test(id);
    if (!diag.reachable) throw new ProviderError(422, `Connection test failed: ${diag.error || 'unreachable'}`);
    if (diag.models.length && !diag.models.includes(targetModel)) {
      throw new ProviderError(422, `Model '${targetModel}' is not available at this endpoint (found: ${diag.models.slice(0, 5).join(', ')})`);
    }
    await this.store.setActiveProvider(id, targetModel);
    return { active: await this.store.getActiveProvider() };
  }
}
