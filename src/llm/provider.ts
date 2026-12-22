import type { Intent, Lang } from '../types.js';

/** Provider-neutral inference contract consumed by the reasoning layer. */
export interface LlmRaw {
  intent: Intent;
  language: Lang;
  confidence: number;
  dayOffset?: number;
  date?: string;
  slot?: 'morning' | 'afternoon' | 'evening';
  address?: { line1?: string; landmark?: string; city?: string; pincode?: string };
  paymentMode?: string;
  needsHuman?: boolean;
  missingFields?: string[];
  reasonNote?: string;
}

export interface LlmStats {
  calls: number;
  errors: number;
  primaryUnavailable: boolean;
  fallbackModelUsed: boolean;
  lastLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  /** Model identifier that produced the most recent successful response (provenance). */
  lastModel: string | null;
  /** Per-model response counts for this process. */
  modelsUsed: Record<string, number>;
}

export interface LlmProvider {
  readonly name: string;
  readonly stats: LlmStats;
  interpret(req: {
    message: string;
    history: { role: string; text: string }[];
    context: Record<string, unknown>;
  }): Promise<LlmRaw | null>;
  /** Optional diagnostics (implemented by HTTP-backed providers). */
  listModels?(): Promise<string[]>;
  ping?(): Promise<{ ok: boolean; latencyMs: number; models: string[]; error?: string }>;
  inferenceProbe?(): Promise<{ ok: boolean; latencyMs: number; model: string | null; error?: string }>;
}

/** Declared capabilities of a provider/model combination. */
export interface ProviderCapabilities {
  structuredJson: boolean;
  tools: boolean;
  streaming: boolean;
}

/** Scripted provider for tests: returns queued raw interpretations. */
export class MockLlmProvider implements LlmProvider {
  readonly name = 'mock';
  readonly stats: LlmStats = {
    calls: 0, errors: 0, primaryUnavailable: false, fallbackModelUsed: false,
    lastLatencyMs: 0, inputTokens: 0, outputTokens: 0, lastModel: 'mock', modelsUsed: {},
  };
  constructor(private queue: LlmRaw[] = []) {}
  push(item: LlmRaw) { this.queue.push(item); }
  async interpret(): Promise<LlmRaw | null> {
    this.stats.calls += 1;
    return this.queue.shift() || null;
  }
}
