import { OpenAICompatibleLlmProvider } from './openai-compatible.js';

export type { LlmProvider, LlmRaw, LlmStats } from './provider.js';
export { MockLlmProvider } from './provider.js';

/**
 * NVIDIA NIM profile of the OpenAI-compatible adapter. Base URL/model/circuit-breaker
 * settings come from AppConfig; nothing provider-specific leaks into the orchestrator.
 */
export class NvidiaLlmProvider extends OpenAICompatibleLlmProvider {
  constructor(cfg: { apiKey: string; baseUrl: string; model: string; fallbackModel?: string; timeoutMs: number; cooldownMs?: number }) {
    super({ ...cfg, name: 'nvidia', requiresApiKey: true });
  }
}
