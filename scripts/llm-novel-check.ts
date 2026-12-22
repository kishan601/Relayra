/**
 * Novel-phrasing check for the NVIDIA NIM reasoning path (not in the pilot templates).
 * Forces the LLM on every message; the mandated model may be unavailable for the
 * account, in which case the provider circuit-breaks to NVIDIA_FALLBACK_MODEL and
 * finally the deterministic parser. Prints deterministic vs final interpretations.
 * Usage: npx tsx scripts/llm-novel-check.ts
 */
import { loadConfig } from '../src/config.js';
import { NvidiaLlmProvider } from '../src/llm/nvidia.js';
import { ReasoningService } from '../src/llm/reasoning.js';
import { parseDeterministic } from '../src/llm/deterministic.js';

const CASES: { text: string; expectIntent: string; expectSlot?: string; expectOffset?: number }[] = [
  { text: 'My society gate was locked in the morning, please come tomorrow afternoon instead', expectIntent: 'RESCHEDULE_REQUESTED', expectSlot: 'afternoon', expectOffset: 1 },
  { text: 'Sir pehle wala address pura purana hai, naya address hai 22, MG Road, near City Mall, Pune 411001', expectIntent: 'ADDRESS_CORRECTION_REQUESTED' },
  { text: 'मेरा फोन चार्ज नहीं था, परसों सुबह आ जाइए', expectIntent: 'RESCHEDULE_REQUESTED', expectSlot: 'morning', expectOffset: 2 },
  { text: 'நான் வெளியே சென்றிருந்தேன், நாளை மறுநாள் காலை வாருங்கள்', expectIntent: 'RESCHEDULE_REQUESTED', expectSlot: 'morning', expectOffset: 2 },
];

async function main() {
  const cfg = loadConfig();
  console.log(`model=${cfg.nvidiaModel} fallback=${cfg.nvidiaFallbackModel} keyPresent=${!!cfg.nvidiaApiKey}`);
  const provider = new NvidiaLlmProvider({
    apiKey: cfg.nvidiaApiKey, baseUrl: cfg.nvidiaBaseUrl, model: cfg.nvidiaModel,
    fallbackModel: cfg.nvidiaFallbackModel, timeoutMs: cfg.llmTimeoutMs,
  });
  const svc = new ReasoningService(provider, { alwaysCallLlm: true });
  for (const c of CASES) {
    const det = parseDeterministic(c.text);
    const fin = await svc.interpret({ text: c.text, history: [], context: { language: 'en' } });
    console.log(`\nTEXT: ${c.text}`);
    console.log(`  det : intent=${det.intent} slot=${det.reattempt?.slot} off=${det.reattempt?.dayOffset} conf=${det.confidence.toFixed(2)} pin=${det.address?.pincode || ''}`);
    console.log(`  fin : intent=${fin.intent} slot=${fin.reattempt?.slot} off=${fin.reattempt?.dayOffset} conf=${fin.confidence.toFixed(2)} src=${fin.source} pin=${fin.address?.pincode || ''}`);
    const ok = fin.intent === c.expectIntent
      && (!c.expectSlot || fin.reattempt?.slot === c.expectSlot)
      && (c.expectOffset === undefined || fin.reattempt?.dayOffset === c.expectOffset);
    console.log(`  => ${ok ? 'PASS' : 'CHECK'}`);
  }
  console.log('\nLLM stats:', JSON.stringify(provider.stats));
}

main().catch((e) => { console.error(e); process.exit(1); });
