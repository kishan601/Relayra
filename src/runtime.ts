import type { AppConfig } from './config.js';
import { CompetitionTmsProvider, type TmsProvider } from './tms/client.js';
import { SimulatorTmsProvider } from './tms/simulator.js';
import { MockLlmProvider, NvidiaLlmProvider } from './llm/nvidia.js';
import { ReasoningService } from './llm/reasoning.js';
import { MemoryStore, type Store } from './store/store.js';
import { PgStore } from './store/pg.js';
import { ConversationService } from './services/conversations.js';
import { createApp } from './app.js';
import type { Express } from 'express';

export interface Runtime {
  app: Express;
  config: AppConfig;
  store: Store;
  tms: TmsProvider;
  service: ConversationService;
}

export function defaultConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 8787,
    tmsProvider: 'simulator',
    tmsBaseUrl: 'https://d2fx6o52qv8n2b.cloudfront.net',
    tmsApiKey: '',
    nvidiaApiKey: '',
    nvidiaBaseUrl: 'https://integrate.api.nvidia.com/v1',
    nvidiaModel: 'nvidia/nemotron-3-ultra-550b-a55b',
    nvidiaFallbackModel: 'qwen/qwen4-35b-a3b',
    llmProvider: 'deterministic',
    llmTimeoutMs: 20000,
    databaseUrl: '',
    enableEvalApi: true,
    reminderAfterMinutes: 120,
    pollNdrMinutes: 0,
    publicBaseUrl: '',
    inrPer1kInputTokens: 0,
    inrPer1kOutputTokens: 0,
    ...overrides,
  };
}

export function buildTms(config: AppConfig): TmsProvider {
  return config.tmsProvider === 'simulator'
    ? new SimulatorTmsProvider()
    : new CompetitionTmsProvider(config.tmsBaseUrl);
}

export function buildReasoning(config: AppConfig): ReasoningService {
  if (config.llmProvider === 'deterministic') return new ReasoningService(null);
  if (config.llmProvider === 'mock') return new ReasoningService(new MockLlmProvider());
  const provider = new NvidiaLlmProvider({
    apiKey: config.nvidiaApiKey,
    baseUrl: config.nvidiaBaseUrl,
    model: config.nvidiaModel,
    fallbackModel: config.nvidiaFallbackModel,
    timeoutMs: config.llmTimeoutMs,
  });
  return new ReasoningService(provider);
}

export async function buildRuntime(config: AppConfig): Promise<Runtime> {
  let store: Store = new MemoryStore();
  if (config.databaseUrl) {
    const pg = new PgStore(config.databaseUrl);
    try {
      await Promise.race([
        pg.init(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('db init timeout')), 4000)),
      ]);
      store = pg;
      console.log('[relayra] store=postgres');
    } catch (e) {
      console.warn(`[relayra] Postgres unavailable (${(e as Error).message}); falling back to in-memory store`);
      await pg.close().catch(() => undefined);
      store = new MemoryStore();
    }
  }
  const tms = buildTms(config);
  const reasoning = buildReasoning(config);
  const service = new ConversationService(store, tms, reasoning, {
    inrPer1kInputTokens: config.inrPer1kInputTokens,
    inrPer1kOutputTokens: config.inrPer1kOutputTokens,
  });
  const app = createApp({ config, store, tms, service });
  return { app, config, store, tms, service };
}
