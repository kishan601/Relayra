import { z } from 'zod';
import type { StoredProviderProfile } from '../types.js';
import type { LlmProvider, ProviderCapabilities } from './provider.js';
import { NvidiaLlmProvider } from './nvidia.js';
import { LmStudioLlmProvider } from './lmstudio.js';
import { OpenAICompatibleLlmProvider } from './openai-compatible.js';

export const PROVIDER_TYPES = ['nvidia', 'lmstudio', 'custom'] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];

/** Untrusted input for creating/updating a provider profile (API body). */
export const ProviderProfileInput = z.object({
  name: z.string().min(1).max(80),
  type: z.enum(PROVIDER_TYPES),
  baseUrl: z.string().url(),
  /** Write-only. Omitted on update = keep the stored credential. */
  apiKey: z.string().min(1).max(4096).optional(),
  model: z.string().min(1).max(200),
  fallbackModel: z.string().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
}).strict();
export type ProviderProfileInput = z.infer<typeof ProviderProfileInput>;

/**
 * Capabilities are declared per provider *type*, but the loaded model decides what
 * actually works (e.g. a lightweight local model may not support tools or reliable
 * JSON). Relayra's prompts are JSON-instructed, so structuredJson means "asked to
 * produce JSON and validated", not a native schema guarantee.
 */
export const CAPABILITIES: Record<ProviderType, ProviderCapabilities> = {
  nvidia: { structuredJson: true, tools: false, streaming: false },
  lmstudio: { structuredJson: true, tools: false, streaming: false },
  custom: { structuredJson: true, tools: false, streaming: false },
};

export function createLlmProvider(
  profile: StoredProviderProfile,
  apiKey: string | null,
  opts: { timeoutMs: number; cooldownMs?: number },
): LlmProvider {
  switch (profile.type) {
    case 'nvidia':
      return new NvidiaLlmProvider({
        apiKey: apiKey || '', baseUrl: profile.baseUrl, model: profile.model,
        fallbackModel: profile.fallbackModel || undefined, timeoutMs: opts.timeoutMs, cooldownMs: opts.cooldownMs,
      });
    case 'lmstudio':
      return new LmStudioLlmProvider({
        baseUrl: profile.baseUrl, model: profile.model, apiKey: apiKey || undefined,
        timeoutMs: opts.timeoutMs, fallbackModel: profile.fallbackModel || undefined,
      });
    default:
      return new OpenAICompatibleLlmProvider({
        apiKey: apiKey || undefined, baseUrl: profile.baseUrl, model: profile.model,
        fallbackModel: profile.fallbackModel || undefined, timeoutMs: opts.timeoutMs,
        name: 'custom', requiresApiKey: true,
      });
  }
}

/** Public (secret-free) representation returned by the API. */
export interface PublicProviderProfile {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  model: string;
  fallbackModel: string | null;
  enabled: boolean;
  hasApiKey: boolean;
  capabilities: ProviderCapabilities;
  createdAt: number;
  updatedAt: number;
}

export function toPublicProfile(p: StoredProviderProfile): PublicProviderProfile {
  return {
    id: p.id, name: p.name, type: p.type as ProviderType, baseUrl: p.baseUrl, model: p.model,
    fallbackModel: p.fallbackModel, enabled: p.enabled, hasApiKey: !!p.apiKeyEnc,
    capabilities: CAPABILITIES[p.type as ProviderType] || CAPABILITIES.custom,
    createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}
