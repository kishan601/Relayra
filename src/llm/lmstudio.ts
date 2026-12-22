import { OpenAICompatibleLlmProvider } from './openai-compatible.js';

/**
 * LM Studio profile: a local OpenAI-compatible server (default http://127.0.0.1:1234/v1).
 * LM Studio does not require an API key by default. The loaded model decides which
 * capabilities are actually available (reasoning, tools); the adapter only assumes
 * the chat-completions contract.
 */
export class LmStudioLlmProvider extends OpenAICompatibleLlmProvider {
  constructor(cfg: { baseUrl: string; model: string; apiKey?: string; timeoutMs?: number; fallbackModel?: string }) {
    super({
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      fallbackModel: cfg.fallbackModel,
      timeoutMs: cfg.timeoutMs ?? 20000,
      name: 'lmstudio',
      requiresApiKey: false,
    });
  }
}
