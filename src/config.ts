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
    nvidiaModel: process.env.NVIDIA_MODEL || 'nvidia/nemotron-3-ultra-550b-a55b',
    nvidiaFallbackModel: process.env.NVIDIA_FALLBACK_MODEL || 'qwen/qwen4-35b-a3b',
    llmProvider: (['nvidia', 'deterministic', 'mock'].includes(process.env.LLM_PROVIDER || '')
      ? (process.env.LLM_PROVIDER as AppConfig['llmProvider'])
      : 'nvidia'),
    llmTimeoutMs: num('LLM_TIMEOUT_MS', 20000),
    databaseUrl: process.env.DATABASE_URL || '',
    enableEvalApi: process.env.ENABLE_EVAL_API !== 'false',
    reminderAfterMinutes: num('REMINDER_AFTER_MINUTES', 120),
    pollNdrMinutes: num('POLL_NDR_MINUTES', 0),
    publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, ''),
    inrPer1kInputTokens: num('INR_PER_1K_INPUT_TOKENS', 0),
    inrPer1kOutputTokens: num('INR_PER_1K_OUTPUT_TOKENS', 0),
  };
}
