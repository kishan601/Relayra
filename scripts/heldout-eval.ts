/**
 * Held-out multilingual evaluation (BUG-001-G04).
 * Evaluates unseen phrasings (data/heldout_conversations.jsonl) against:
 *   1. deterministic parser (local, no inference)
 *   2. NVIDIA NIM (live inference, primary model)
 *   3. LM Studio (live local inference, if reachable)
 *   4. combined runtime merge (ReasoningService deterministic-first)
 * The held-out set was authored after the parser/prompts and is NOT used to tune them.
 * Writes docs/heldout-eval-results.md. Usage: npx tsx scripts/heldout-eval.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from '../src/config.js';
import { parseDeterministic } from '../src/llm/deterministic.js';
import { NvidiaLlmProvider } from '../src/llm/nvidia.js';
import { LmStudioLlmProvider } from '../src/llm/lmstudio.js';
import { ReasoningService } from '../src/llm/reasoning.js';
import type { Intent, Interpretation, Lang } from '../src/types.js';

interface Case {
  id: string; language: Lang; text: string; gold_intent: Intent;
  slot?: string; day_offset?: number; pincode?: string; category: string;
}

const cases: Case[] = readFileSync(resolve('data/heldout_conversations.jsonl'), 'utf-8')
  .trim().split('\n').map((l) => JSON.parse(l));

interface Row { id: string; lang: Lang; category: string; gold: string; got: string; fieldsOk: boolean; pass: boolean; provenance: string; error?: string }

function grade(c: Case, out: Pick<Interpretation, 'intent' | 'reattempt' | 'address'>, provenance: string, error?: string): Row {
  let fieldsOk = true;
  if (c.slot && out.reattempt?.slot !== c.slot) fieldsOk = false;
  if (c.day_offset !== undefined && out.reattempt?.dayOffset !== c.day_offset) fieldsOk = false;
  if (c.pincode && out.address?.pincode !== c.pincode) fieldsOk = false;
  const pass = !error && out.intent === c.gold_intent && fieldsOk;
  return { id: c.id, lang: c.language, category: c.category, gold: c.gold_intent, got: error ? `ERROR:${error}` : out.intent, fieldsOk, pass, provenance };
}

async function main() {
  const cfg = loadConfig();
  const nvidia = new NvidiaLlmProvider({
    apiKey: cfg.nvidiaApiKey, baseUrl: cfg.nvidiaBaseUrl, model: cfg.nvidiaModel,
    fallbackModel: cfg.nvidiaFallbackModel, timeoutMs: cfg.llmTimeoutMs, cooldownMs: cfg.llmPrimaryCooldownMs,
  });
  const lm = new LmStudioLlmProvider({ baseUrl: 'http://127.0.0.1:1234/v1', model: process.env.LMSTUDIO_MODEL || 'qwen/qwen3-vl-4b', timeoutMs: 60000 });
  const lmPing = await lm.ping();
  console.log(`LM Studio reachable=${lmPing.ok} models=${lmPing.models.length}`);

  const detRows: Row[] = [], nvRows: Row[] = [], lmRows: Row[] = [], mergeRows: Row[] = [];
  const mergeSvc = new ReasoningService(nvidia, { alwaysCallLlm: true });

  for (const c of cases) {
    const det = parseDeterministic(c.text, { preferredLanguage: c.language });
    detRows.push(grade(c, det, 'deterministic'));

    let nvOut: Awaited<ReturnType<typeof nvidia.interpret>> = null;
    let nvErr: string | undefined;
    try { nvOut = await nvidia.interpret({ message: c.text, history: [], context: { language: c.language } }); }
    catch (e) { nvErr = (e as Error).message; }
    const nvProv = nvOut ? (nvidia.stats.lastModel || 'nvidia') : 'no-output';
    nvRows.push(grade(c, nvOut || { intent: 'UNCLEAR' }, nvProv, nvErr));

    let lmOut: Awaited<ReturnType<typeof lm.interpret>> = null;
    let lmErr: string | undefined;
    if (lmPing.ok) {
      try { lmOut = await lm.interpret({ message: c.text, history: [], context: { language: c.language } }); }
      catch (e) { lmErr = (e as Error).message; }
    } else lmErr = 'unreachable';
    lmRows.push(grade(c, lmOut || { intent: 'UNCLEAR' }, lmOut ? (lm.stats.lastModel || 'lmstudio') : 'no-output', lmErr));

    const merged = await mergeSvc.interpret({ text: c.text, history: [], context: { language: c.language } });
    mergeRows.push(grade(c, merged, merged.source));

    console.log(`${c.id} [${c.language}/${c.category}] gold=${c.gold_intent} det=${detRows.at(-1)!.got}(${detRows.at(-1)!.pass ? 'OK' : 'X'}) nv=${nvRows.at(-1)!.got}(${nvRows.at(-1)!.pass ? 'OK' : 'X'}) lm=${lmRows.at(-1)!.got}(${lmRows.at(-1)!.pass ? 'OK' : 'X'})`);
  }

  const pct = (rows: Row[]) => `${rows.filter((r) => r.pass).length}/${rows.length} (${Math.round(rows.filter((r) => r.pass).length / rows.length * 1000) / 10}%)`;
  const byLang = (rows: Row[]) => (['en', 'hi', 'hinglish', 'ta'] as const).map((l) => `${l}: ${pct(rows.filter((r) => r.lang === l))}`).join(' · ');
  const failures = (rows: Row[]) => rows.filter((r) => !r.pass).map((r) => `- ${r.id} [${r.lang}/${r.category}] gold=${r.gold} got=${r.got} fieldsOk=${r.fieldsOk} prov=${r.provenance}`).join('\n') || 'None.';

  const md = `# Held-out Multilingual Evaluation (BUG-001-G04)

Generated ${new Date().toISOString()} by \`scripts/heldout-eval.ts\` on \`data/heldout_conversations.jsonl\`
(${cases.length} unseen phrasings; authored after the deterministic parser and prompts, and not used
to tune them). Each provider is graded independently on exact intent + expected slot/day/pincode.

## Overall
| Method | Accuracy | Provenance |
|---|---|---|
| Deterministic parser (local) | ${pct(detRows)} | no external inference |
| NVIDIA NIM (live model) | ${pct(nvRows)} | ${[...new Set(nvRows.map((r) => r.provenance))].join(', ')} |
| LM Studio (live local) | ${pct(lmRows)} | ${[...new Set(lmRows.map((r) => r.provenance))].join(', ')} |
| Combined runtime (deterministic-first merge) | ${pct(mergeRows)} | deterministic + NVIDIA |

## Per language
- Deterministic: ${byLang(detRows)}
- NVIDIA NIM: ${byLang(nvRows)}
- LM Studio: ${byLang(lmRows)}
- Combined runtime: ${byLang(mergeRows)}

## Failure categories (exact intent + fields)
| Method | Failures |
|---|---|
| Deterministic | ${detRows.filter((r) => !r.pass).length} |
| NVIDIA NIM | ${nvRows.filter((r) => !r.pass).length} |
| LM Studio | ${lmRows.filter((r) => !r.pass).length} |
| Combined runtime | ${mergeRows.filter((r) => !r.pass).length} |

### Deterministic failures
${failures(detRows)}

### NVIDIA NIM failures
${failures(nvRows)}

### LM Studio failures
${failures(lmRows)}

### Combined runtime failures
${failures(mergeRows)}

## Token usage / provenance
- NVIDIA NIM: input=${nvidia.stats.inputTokens}, output=${nvidia.stats.outputTokens}, calls=${nvidia.stats.calls}, modelsUsed=${JSON.stringify(nvidia.stats.modelsUsed)}
- LM Studio: input=${lm.stats.inputTokens}, output=${lm.stats.outputTokens}, calls=${lm.stats.calls}, modelsUsed=${JSON.stringify(lm.stats.modelsUsed)}

## Limitations
- Small curated held-out set (${cases.length} cases); not a statistical generalisation estimate.
- Each case sends its text to third-party endpoints with PII masking applied by the adapter; the
  held-out texts themselves contain only synthetic addresses and no real contact numbers.
- LM Studio quality depends on the loaded model (qwen/qwen3-vl-4b in this run).
- Intent labels are single-label exact matches; a wrong-but-safe UNCLEAR is graded as a failure
  even when the runtime would ask for clarification rather than act.
`;
  writeFileSync(resolve('docs/heldout-eval-results.md'), md, 'utf-8');
  console.log(`\nDeterministic ${pct(detRows)} | NVIDIA ${pct(nvRows)} | LM Studio ${pct(lmRows)} | Combined ${pct(mergeRows)}`);
  console.log('wrote docs/heldout-eval-results.md');
}

main().catch((e) => { console.error(e); process.exit(1); });
