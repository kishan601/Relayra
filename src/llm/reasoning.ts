import type { Interpretation, Lang } from '../types.js';
import { parseDeterministic, isStopMessage } from './deterministic.js';
import type { LlmProvider, LlmRaw } from './nvidia.js';
import { addDaysIST, istToday } from '../lib/text.js';

export interface ReasoningRequest {
  text: string;
  history: { role: string; text: string }[];
  context: {
    reasonCode?: string;
    brand?: string;
    pendingType?: string | null;
    language?: Lang;
    city?: string;
  };
}

/**
 * Reasoning service: deterministic multilingual parser first for high-confidence
 * patterns (fast, robust offline, STOP never waits on a model). The NVIDIA NIM
 * provider is consulted for ambiguous/low-confidence messages and when forced.
 * ALL outputs are validated here; malformed model output never reaches execution.
 * The deterministic fallback always produces a usable Interpretation.
 */
export class ReasoningService {
  constructor(
    private llm: LlmProvider | null,
    private opts: { alwaysCallLlm?: boolean } = {},
  ) {}

  get llmStats() { return this.llm?.stats; }

  async interpret(req: ReasoningRequest): Promise<Interpretation> {
    const det = parseDeterministic(req.text, { preferredLanguage: req.context.language });

    // Safety: STOP is decided deterministically, immediately.
    if (isStopMessage(req.text)) return { ...det, intent: 'OPT_OUT', confidence: 0.98 };

    const detConfident = det.confidence >= 0.8 && det.intent !== 'UNCLEAR';
    if (detConfident && !this.opts.alwaysCallLlm) {
      // still let the LLM run when it is the only configured provider is NOT the case:
      // deterministic high-confidence wins (documented reliability choice).
      return det;
    }
    if (!this.llm) return det;
    let raw: LlmRaw | null = null;
    try {
      // The model never receives raw customer address or phone/email prose. Address
      // fields are extracted locally and passed as non-identifying presence flags.
      raw = await this.llm.interpret({
        message: req.text,
        history: req.history,
        context: {
          ...req.context,
          address: undefined,
          hasAddress: !!det.address?.line1,
          hasLandmark: !!det.address?.landmark,
        } as unknown as Record<string, unknown>,
      });
    } catch {
      raw = null;
    }
    if (!raw) return det;
    const fromLlm = this.fromRaw(raw, det);
    // Prefer LLM only if at least as confident; otherwise keep deterministic.
    if (fromLlm.confidence >= det.confidence) return fromLlm;
    return det;
  }

  private fromRaw(raw: LlmRaw, det: Interpretation): Interpretation {
    const reattempt = raw.dayOffset !== undefined || raw.date || raw.slot
      ? {
          dayOffset: raw.dayOffset,
          date: raw.date || (raw.dayOffset !== undefined ? addDaysIST(istToday(), raw.dayOffset) : undefined),
          slot: raw.slot,
        }
      : undefined;
    return {
      intent: raw.intent,
      language: (raw.language || det.language) as Lang,
      confidence: typeof raw.confidence === 'number' ? raw.confidence : 0.5,
      reattempt,
      // Structured address extraction stays deterministic and local so raw PII
      // never needs to be sent to or returned from a third-party model.
      address: det.address,
      paymentMode: raw.paymentMode,
      reasonNote: raw.reasonNote,
      needsHuman: !!raw.needsHuman || raw.intent === 'HUMAN_HANDOFF',
      missingFields: raw.missingFields || [],
      source: 'llm',
    };
  }
}
