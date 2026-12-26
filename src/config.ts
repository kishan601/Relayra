import 'dotenv/config';

export interface AppConfig {
  port: number;
  tmsProvider: 'competition' | 'simulator';
  tmsBaseUrl: string;
  tmsApiKey: string;
  nvidiaApiKey: string;
  nvidiaBaseUrl: string;
  nvidiaModel: string;
  nvidiaFallbackModel: string;
  llmProvider: 'nvidia' | 'deterministic' | 'mock';
  llmTimeoutMs: number;
  databaseUrl: string;
  /** Direct (non-pooled) connection used for migrations when the runtime URL is pooled. */
  databaseUrlDirect: string;
  /** Optional CA certificate (PEM) for verify-full TLS against the database. */
  databaseSslCa: string;
  /** Bounded wait for the first database connection (Neon cold starts can exceed 10 s). */
  dbInitTimeoutMs: number;
  /** Explicit opt-in for the in-memory store (dev/demo/tests). Required when no DB is configured in production. */
  allowMemoryStore: boolean;
  /** Optional shared token protecting ops/admin APIs (evaluator endpoints stay open). */
  opsApiToken: string;
  /** Comma-separated allowed origins for CORS. Empty = allow all (pilot default). */
  corsOrigin: string;
  /** Hosts that custom AI provider endpoints may target (beyond https public hosts). */
  aiAllowedHosts: string[];
  /** How long an instance caches the active AI provider before re-reading the DB. */
  aiProviderCacheTtlMs: number;
  /** Secret for encrypting TMS keys at rest (AES-256-GCM). */
  appSecret: string;
  /** Cooldown before retrying the primary model after a 404 (circuit breaker recovery). */
  llmPrimaryCooldownMs: number;
  enableEvalApi: boolean;
  reminderAfterMinutes: number;
  pollNdrMinutes: number;
  publicBaseUrl: string;
  // Configurable pricing for ₹ cost-per-rescued-shipment estimates (INR per 1k tokens). 0 = not configured.
  inrPer1kInputTokens: number;
  inrPer1kOutputTokens: number;
}

function num(name: string, dflt: number): number {
  const v = process.env[name];
  if (!v) return dflt;
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}

export function loadConfig(): AppConfig {
  return {
    port: num('PORT', 8787),
    tmsProvider: process.env.TMS_PROVIDER === 'simulator' ? 'simulator' : 'competition',
    tmsBaseUrl: (process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/+$/, ''),
    tmsApiKey: process.env.TMS_API_KEY || '',
    nvidiaApiKey: process.env.NVIDIA_API_KEY || '',
    nvidiaBaseUrl: (process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1').replace(/\/+$/, ''),
    nvidiaModel: process.env.NVIDIA_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b',
    nvidiaFallbackModel: process.env.NVIDIA_FALLBACK_MODEL || 'qwen/qwen4-35b-a3b',
    llmProvider: (['nvidia', 'deterministic', 'mock'].includes(process.env.LLM_PROVIDER || '')
      ? (process.env.LLM_PROVIDER as AppConfig['llmProvider'])
      : 'nvidia'),
    llmTimeoutMs: num('LLM_TIMEOUT_MS', 20000),
    databaseUrl: process.env.DATABASE_URL || '',
    databaseUrlDirect: process.env.DATABASE_URL_DIRECT || '',
    databaseSslCa: process.env.DATABASE_SSL_CA || '',
    dbInitTimeoutMs: num('DB_INIT_TIMEOUT_MS', 20000),
    allowMemoryStore: process.env.ALLOW_MEMORY_STORE === 'true',
    opsApiToken: process.env.OPS_API_TOKEN || '',
    corsOrigin: process.env.CORS_ORIGIN || '',
    aiAllowedHosts: (process.env.AI_ALLOWED_HOSTS || '').split(',').map((s) => s.trim()).filter(Boolean),
    aiProviderCacheTtlMs: num('AI_PROVIDER_CACHE_TTL_MS', 5000),
    appSecret: process.env.APP_SECRET || '',
    llmPrimaryCooldownMs: num('LLM_PRIMARY_COOLDOWN_MS', 10 * 60_000),
    enableEvalApi: process.env.ENABLE_EVAL_API !== 'false',
    reminderAfterMinutes: num('REMINDER_AFTER_MINUTES', 30),
    pollNdrMinutes: num('POLL_NDR_MINUTES', 0),
    publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, ''),
    // Pricing must be non-negative; invalid/negative values are treated as unconfigured, never negative cost.
    inrPer1kInputTokens: Math.max(0, num('INR_PER_1K_INPUT_TOKENS', 0)),
    inrPer1kOutputTokens: Math.max(0, num('INR_PER_1K_OUTPUT_TOKENS', 0)),
  };
}
