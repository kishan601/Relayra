import type { AppConfig } from './config.js';
import { CompetitionTmsProvider, type TmsProvider } from './tms/client.js';
import { SimulatorTmsProvider } from './tms/simulator.js';
import { MockLlmProvider, NvidiaLlmProvider, type LlmProvider } from './llm/nvidia.js';
import { ReasoningService } from './llm/reasoning.js';
import { ProviderRouter, RoutingLlmProvider } from './llm/router.js';
import { ProviderService } from './llm/provider-store.js';
import { BrandConfigService } from './services/brand-config.js';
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
  providers?: ProviderService;
  router?: ProviderRouter;
  brands?: BrandConfigService;
}

export function defaultConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 8787,
    tmsProvider: 'simulator',
    tmsBaseUrl: 'https://d2fx6o52qv8n2b.cloudfront.net',
    tmsApiKey: '',
    nvidiaApiKey: '',
    nvidiaBaseUrl: 'https://integrate.api.nvidia.com/v1',
    nvidiaModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    nvidiaFallbackModel: 'qwen/qwen4-35b-a3b',
    llmProvider: 'deterministic',
    llmTimeoutMs: 20000,
    databaseUrl: '',
    databaseUrlDirect: '',
    databaseSslCa: '',
    dbInitTimeoutMs: 20000,
    allowMemoryStore: true,
    opsApiToken: '',
    corsOrigin: '',
    aiAllowedHosts: [],
    aiProviderCacheTtlMs: 5000,
    appSecret: '',
    llmPrimaryCooldownMs: 10 * 60_000,
    enableEvalApi: true,
    reminderAfterMinutes: 30,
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

/** Environment-configured default provider (used when no AI profile is active). */
export function buildEnvProvider(config: AppConfig): LlmProvider | null {
  if (config.llmProvider === 'deterministic') return null;
  if (config.llmProvider === 'mock') return new MockLlmProvider();
  return new NvidiaLlmProvider({
    apiKey: config.nvidiaApiKey,
    baseUrl: config.nvidiaBaseUrl,
    model: config.nvidiaModel,
    fallbackModel: config.nvidiaFallbackModel,
    timeoutMs: config.llmTimeoutMs,
    cooldownMs: config.llmPrimaryCooldownMs,
  });
}

export async function buildRuntime(config: AppConfig): Promise<Runtime> {
  let store: Store;
  // Fail before touching the network when a production DB deployment lacks key encryption.
  if (process.env.NODE_ENV === 'production' && config.databaseUrl && !config.appSecret) {
    throw new Error('APP_SECRET is required in production to encrypt TMS API keys at rest (AES-256-GCM). Set it and keep it stable across restarts.');
  }
  if (config.databaseUrl) {
    const pg = new PgStore(config.databaseUrl, config.appSecret, config.databaseSslCa);
    let connected = false;
    try {
      await Promise.race([
        pg.init(),
        new Promise((_, rej) => setTimeout(() => rej(new Error(`db init timeout after ${config.dbInitTimeoutMs}ms`)), config.dbInitTimeoutMs)),
      ]);
      connected = true;
    } catch (e) {
      await pg.close().catch(() => undefined);
      // Never silently lose the operation ledger / conversation state in deployment.
      if (!config.allowMemoryStore) {
        throw new Error(
          `Database unavailable (${(e as Error).message}). Refusing to start with a volatile store. ` +
          'Fix DATABASE_URL or set ALLOW_MEMORY_STORE=true for a demo/dev run.',
        );
      }
      console.warn(`[relayra] Database unavailable (${(e as Error).message}); ALLOW_MEMORY_STORE=true → in-memory store (state is lost on restart)`);
    }
    if (connected) {
      if (!config.appSecret) {
        console.warn('[relayra] APP_SECRET not set: TMS API keys are stored unencrypted (development only)');
      }
      store = pg;
      console.log('[relayra] store=postgres');
    } else {
      store = new MemoryStore();
    }
  } else {
    if (!config.allowMemoryStore && process.env.NODE_ENV === 'production') {
      throw new Error('DATABASE_URL is not set and ALLOW_MEMORY_STORE is not true. Refusing to start with a volatile store in production.');
    }
    if (!config.allowMemoryStore) {
      console.warn('[relayra] DATABASE_URL not set → in-memory store (dev mode; set ALLOW_MEMORY_STORE=true to silence)');
    }
    store = new MemoryStore();
  }
  const tms = buildTms(config);
  const envProvider = buildEnvProvider(config);
  let router: ProviderRouter | undefined;
  let providers: ProviderService | undefined;
  let reasoning: ReasoningService;
  if (envProvider) {
    router = new ProviderRouter({
      store,
      appSecret: config.appSecret,
      ttlMs: config.aiProviderCacheTtlMs,
      envDefault: envProvider,
      timeoutMs: config.llmTimeoutMs,
      cooldownMs: config.llmPrimaryCooldownMs,
      allowedHosts: config.aiAllowedHosts,
    });
    providers = new ProviderService(store, {
      appSecret: config.appSecret,
      allowedHosts: config.aiAllowedHosts,
      timeoutMs: config.llmTimeoutMs,
      cooldownMs: config.llmPrimaryCooldownMs,
    });
    reasoning = new ReasoningService(new RoutingLlmProvider(router));
  } else {
    reasoning = new ReasoningService(null);
  }
  const brands = new BrandConfigService(store);
  const service = new ConversationService(store, tms, reasoning, {
    inrPer1kInputTokens: config.inrPer1kInputTokens,
    inrPer1kOutputTokens: config.inrPer1kOutputTokens,
  }, brands);
  const app = createApp({ config, store, tms, service, providers, router, brands });
  return { app, config, store, tms, service, providers, router, brands };
}
