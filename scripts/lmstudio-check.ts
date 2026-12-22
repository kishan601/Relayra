/**
 * Live LM Studio verification (P14-A): connectivity, inference probe, 4-language
 * interpretation through the real adapter, and one NDR conversation through the
 * evaluator API with LM Studio as the active provider profile.
 * Requires LM Studio running locally (OpenAI-compatible server) and a loaded model.
 * Usage: npx tsx scripts/lmstudio-check.ts
 * Env: LMSTUDIO_BASE_URL (default http://127.0.0.1:1234/v1), LMSTUDIO_MODEL (default: discovered)
 */
import request from 'supertest';
import { buildRuntime, defaultConfig } from '../src/runtime.js';
import { LmStudioLlmProvider } from '../src/llm/lmstudio.js';
import { ReasoningService } from '../src/llm/reasoning.js';
import { SimulatorTmsProvider } from '../src/tms/simulator.js';

const BASE = process.env.LMSTUDIO_BASE_URL || 'http://127.0.0.1:1234/v1';
let passed = 0, failed = 0;
const check = (name: string, cond: boolean, extra = '') => {
  if (cond) { passed++; console.log(`PASS ${name}`); } else { failed++; console.log(`FAIL ${name} ${extra}`); }
};

async function main() {
  // 1-2. connectivity + model discovery
  const discovery = new LmStudioLlmProvider({ baseUrl: BASE, model: 'discovery', timeoutMs: 30000 });
  const ping = await discovery.ping();
  console.log(`endpoint reachable=${ping.ok} latency=${ping.latencyMs}ms models=[${ping.models.join(', ')}]${ping.error ? ` error=${ping.error}` : ''}`);
  check('LM Studio reachable and lists models', ping.ok && ping.models.length > 0, ping.error || '');
  if (!ping.ok) { console.log('\nLM Studio not reachable - is the local server running?'); process.exit(1); }

  const model = process.env.LMSTUDIO_MODEL || ping.models[0];
  console.log(`using model: ${model}`);
  const provider = new LmStudioLlmProvider({ baseUrl: BASE, model, timeoutMs: 60000 });

  // 3. real inference probe (records provenance)
  const probe = await provider.inferenceProbe();
  console.log(`inference probe ok=${probe.ok} model=${probe.model} latency=${probe.latencyMs}ms${probe.error ? ` error=${probe.error}` : ''}`);
  check('real inference succeeds', probe.ok, probe.error || '');
  check('provenance records the served model', !!provider.stats.lastModel, JSON.stringify(provider.stats.modelsUsed));

  // 4. multilingual structured interpretation through the actual adapter
  const svc = new ReasoningService(provider, { alwaysCallLlm: true });
  const cases: { text: string; lang: string }[] = [
    { text: 'Please deliver tomorrow in the evening instead', lang: 'en' },
    { text: 'कल शाम को भेज दीजिए', lang: 'hi' },
    { text: 'parso dopahar mein aa jao bhaiya', lang: 'hinglish' },
    { text: 'நாளை காலை வாருங்கள்', lang: 'ta' },
  ];
  for (const c of cases) {
    const out = await svc.interpret({ text: c.text, history: [], context: { language: c.lang as any } });
    const okLang = out.intent === 'RESCHEDULE_REQUESTED' && !!out.reattempt?.slot;
    console.log(`  [${c.lang}] "${c.text}" -> intent=${out.intent} slot=${out.reattempt?.slot ?? '-'} src=${out.source} model=${provider.stats.lastModel}`);
    check(`structured interpretation [${c.lang}]`, okLang, JSON.stringify(out));
  }

  // 5. NDR conversation through the evaluator API with the LM Studio profile active
  const rt = await buildRuntime(defaultConfig({ llmProvider: 'nvidia' }));
  try {
    const now = Date.now();
    const profileId = `lmstudio-live-${now}`;
    await rt.store.upsertProviderProfile({
      id: profileId, name: 'LM Studio Live', type: 'lmstudio', baseUrl: BASE,
      apiKeyEnc: null, model, fallbackModel: null, enabled: true, createdAt: now, updatedAt: now,
    });
    await rt.store.setActiveProvider(profileId, model);
    await rt.router!.invalidate();
    const desc = await rt.router!.describe();
    check('router resolves the LM Studio profile', desc.profileId === profileId && desc.type === 'lmstudio');

    const ndr = await rt.tms.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'hinglish' });
    const start = await request(rt.app).post('/api/eval/conversations').send({ awb: ndr.awb, tms_api_key: 'simulator' });
    check('evaluator start works with LM Studio active', start.status === 200 && !!start.body.conversation_id);
    const cid = start.body.conversation_id;
    // low-confidence phrasing so the LLM is consulted inside the real pipeline
    const msg = await request(rt.app).post(`/api/eval/conversations/${cid}/messages`).send({ text: 'parso aa jao' });
    const reply = (msg.body.messages || []).map((m: any) => m.text).join(' ');
    console.log(`  pipeline reply: ${reply.slice(0, 120)}`);
    check('NDR conversation processed with LM Studio active', msg.status === 200 && reply.length > 0);
    const metrics = await request(rt.app).get('/api/metrics');
    check('LM Studio model appears in provenance', !!metrics.body.llm?.modelsUsed?.[model], JSON.stringify(metrics.body.llm?.modelsUsed));
    check('TMS not written before confirmation', (rt.tms as SimulatorTmsProvider).shipmentSnapshot(ndr.awb)?.next_attempt == null);
  } finally {
    await rt.store.close();
  }

  // 6. unavailable provider behaviour (dead endpoint -> adapter error, no crash)
  const dead = new LmStudioLlmProvider({ baseUrl: 'http://127.0.0.1:9/v1', model, timeoutMs: 3000 });
  const deadPing = await dead.ping();
  check('unavailable endpoint reports failure safely', deadPing.ok === false);

  console.log(`\nLM Studio live check: ${passed} passed, ${failed} failed.`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exit(2); });
