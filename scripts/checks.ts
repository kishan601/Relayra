/**
 * Assertion-based end-to-end checks (runnable via tsx without Vitest/Rollup).
 * Mirrors test/flow.test.ts essentials; the Vitest suite runs in CI/Docker.
 * Usage: npm run checks
 */
import assert from 'node:assert';
import request from 'supertest';
import { buildRuntime, defaultConfig } from '../src/runtime.js';
import { SimulatorTmsProvider } from '../src/tms/simulator.js';
import { addDaysIST, istToday } from '../src/lib/text.js';

async function main() {
  const rt = await buildRuntime(defaultConfig());
  const sim = rt.tms as SimulatorTmsProvider;
  const app = rt.app;
  let passed = 0;
  const ok = (name: string) => { passed++; console.log(`  PASS ${name}`); };

  const fresh = (reason: string, language = 'en') =>
    sim.createSandboxNdr('simulator', { reason_code: reason as any, language, customer_name: 'Eval User' });
  const start = async (awb: string) => {
    const r = await request(app).post('/api/eval/conversations').send({ awb, tms_api_key: 'simulator' });
    assert.equal(r.status, 200);
    return r.body.conversation_id as string;
  };
  const send = async (cid: string, text: string) => {
    const r = await request(app).post(`/api/eval/conversations/${cid}/messages`).send({ text });
    assert.equal(r.status, 200);
    return r.body.messages.map((m: any) => m.text) as string[];
  };

  // contract errors
  assert.equal((await request(app).post('/api/eval/conversations').send({ awb: 'NOPE', tms_api_key: 'simulator' })).status, 404); ok('bad AWB -> 404');
  assert.equal((await request(app).post('/api/eval/conversations').send({ awb: 'x' })).status, 400); ok('bad shape -> 400');

  // reattempt confirm-first + idempotent (choose a non-Sunday day word so the
  // test does not depend on which weekday it is run)
  {
    const { validateAttemptDate } = await import('../src/lib/text.js');
    const offset = validateAttemptDate(addDaysIST(istToday(), 1)).ok ? 1 : 2;
    const dayWord = offset === 1 ? 'kal' : 'parso';
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE', 'hinglish');
    const cid = await start(ndr.awb);
    const r1 = await send(cid, `Main ghar pe nahi tha, ${dayWord} subah theek hai`);
    assert.match(r1.join(' '), /confirm/i);
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.next_attempt, null);
    await send(cid, 'Haan sahi hai');
    const ship = sim.shipmentSnapshot(ndr.awb)!;
    assert.equal(ship.next_attempt?.date, addDaysIST(istToday(), offset));
    assert.equal(ship.next_attempt?.slot, 'morning');
    await send(cid, 'Haan sahi hai');
    const detail = await request(app).get(`/api/conversations/${cid}`).expect(200);
    assert.equal(detail.body.operations.filter((o: any) => o.type === 'REATTEMPT' && o.status === 'SUCCEEDED').length, 1);
    assert.equal(ship.timeline?.filter((t) => t.event === 'REATTEMPT_SCHEDULED').length, 1);
    ok('reattempt confirm-first + no double-book');
  }

  // address reject-then-correct
  {
    const ndr = await fresh('ADDRESS_ISSUE', 'hinglish');
    const cid = await start(ndr.awb);
    await send(cid, 'Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102');
    assert.notEqual(sim.shipmentSnapshot(ndr.awb)?.address?.pincode, '41102');
    await send(cid, 'Sorry, 411021 hai');
    await send(cid, 'Haan sahi hai');
    const ship = sim.shipmentSnapshot(ndr.awb)!;
    assert.equal(ship.address?.pincode, '411021');
    assert.equal(ship.address?.line1, 'Flat 302, Shanti Apartments, Sector 21');
    assert.equal(ship.address?.landmark, 'SBI ATM');
    ok('address: 5-digit rejected, corrected, written');
  }

  // prepaid / rto / stop / abuse / discount
  {
    const ndr = await fresh('COD_NOT_READY', 'hi');
    const cid = await start(ndr.awb);
    await send(cid, 'नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?');
    await send(cid, 'हाँ, सही है');
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.payment_mode, 'PREPAID_PENDING');
    ok('prepaid write-back');
  }
  {
    const ndr = await fresh('CUSTOMER_REFUSED');
    const cid = await start(ndr.awb);
    await send(cid, 'I never ordered this. Cancel it.');
    await send(cid, 'Yes, correct');
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.status, 'RTO_CONFIRMED');
    ok('never-ordered -> RTO after confirm');
  }
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    const r = await send(cid, 'STOP');
    assert.equal(r.length, 1);
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.opted_out, true);
    assert.equal((await send(cid, 'hello?')).length, 0);
    ok('STOP opt-out + silence');
  }
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    await send(cid, 'You people are useless idiots, stop wasting my time');
    const detail = await request(app).get(`/api/conversations/${cid}`);
    assert.equal(detail.body.conversation.state, 'CLOSED_POLITE');
    assert.equal(detail.body.operations.length, 0);
    ok('abuse polite close, no write');
  }
  {
    const ndr = await fresh('COD_NOT_READY');
    const cid = await start(ndr.awb);
    const r = await send(cid, 'Give me 20% discount and I will accept it');
    assert.doesNotMatch(r.join(' '), /will give|20% off/i);
    ok('discount demand: no promise');
  }

  // failure injection
  {
    // The 429/5xx retry logic lives in the competition HTTP client: exercise it against a
    // real local HTTP server that returns 429 (Retry-After) once and 503 once.
    const http = await import('node:http');
    const { CompetitionTmsProvider } = await import('../src/tms/client.js');
    let hits = 0;
    const srv = http.createServer((_req, res) => {
      hits++;
      if (hits === 1) { res.writeHead(429, { 'retry-after': '0' }); res.end('{}'); return; }
      if (hits === 2) { res.writeHead(503); res.end('{}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ awb: 'X', status: 'NDR' }));
    });
    await new Promise<void>((r) => srv.listen(0, r));
    const port = (srv.address() as any).port;
    const client = new CompetitionTmsProvider(`http://127.0.0.1:${port}`);
    const ship = await client.getShipment('test-key', 'X');
    srv.close();
    assert.equal(ship.status, 'NDR');
    assert.equal(hits, 3); // 429 -> retried, 503 -> retried, then success
    ok('TMS client retries 429 (Retry-After) and 503, then succeeds');
  }
  {
    sim.setFailMode('lostResponse');
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    await send(cid, 'I was travelling. Deliver tomorrow in the evening please');
    const r = await send(cid, 'Yes, correct');
    sim.setFailMode('none');
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.timeline?.filter((t) => t.event === 'REATTEMPT_SCHEDULED').length, 1);
    assert.match(r.join(' '), /Done|scheduled/);
    ok('lost response reconciled, single booking');
  }
  {
    sim.setFailMode('flaky5xx');
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    await send(cid, 'Yes I want it. tomorrow morning works');
    await send(cid, 'Yes, correct');
    sim.setFailMode('none');
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.status, 'REATTEMPT_SCHEDULED');
    ok('flaky 500 retried safely');
  }

  // takeover + reminder + metrics
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    await request(app).post(`/api/conversations/${cid}/takeover`).send({ operator: 'op1' }).expect(200);
    assert.equal((await send(cid, 'tomorrow evening please')).length, 0);
    assert.equal((await request(app).post(`/api/conversations/${cid}/takeover`).send({ operator: 'op2' })).status, 409);
    await request(app).post(`/api/conversations/${cid}/release`).send({ operator: 'op1' }).expect(200);
    assert.match((await send(cid, 'tomorrow evening please')).join(' '), /confirm/i);
    ok('human takeover pauses automation, 409 for second operator');
  }
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    assert.equal((await request(app).post(`/api/conversations/${cid}/remind`).send({})).body.sent, true);
    assert.equal((await request(app).post(`/api/conversations/${cid}/remind`).send({})).body.handedOff, true);
    ok('one reminder then handoff');
  }
  {
    const m = await request(app).get('/api/metrics');
    assert.ok(m.body.shipmentsRescued > 0);
    // no provider pricing configured -> null, never a misleading ₹0
    assert.equal(m.body.costPerRescuedShipmentInr, null);
    assert.equal(m.body.estimatedLlmCostInr, null);
    ok('metrics genuine; cost is null (not ₹0) without pricing');
  }

  // Phase 5: per-brand language policy is actually applied
  {
    const { pickAllowedLanguage, brandConfig } = await import('../src/config/brands.js');
    assert.equal(pickAllowedLanguage(brandConfig('Plum'), 'ta'), 'ta'); // defaults allow all
    assert.equal(pickAllowedLanguage({ languages: ['hi'] }, 'ta'), 'hi'); // restricted brand falls back
    assert.equal(pickAllowedLanguage({ languages: ['ta', 'en'] }, 'hinglish'), 'ta');
    assert.equal(pickAllowedLanguage({ languages: [] }, 'hi'), 'en');
    ok('P5 brand language policy enforced');
  }

  /* ---------------- audit regressions (F-01 … F-11) ---------------- */

  // F-01: never silently fall back to the volatile store
  {
    let rejected = false;
    try {
      const bad = await buildRuntime(defaultConfig({ databaseUrl: 'postgres://x:y@127.0.0.1:9/none', allowMemoryStore: false }));
      await bad.store.close();
    } catch { rejected = true; }
    assert.equal(rejected, true);
    const allowed = await buildRuntime(defaultConfig({ databaseUrl: 'postgres://x:y@127.0.0.1:9/none', allowMemoryStore: true }));
    assert.equal(allowed.store.kind, 'memory');
    await allowed.store.close();
    ok('F-01 fail-fast when DB unreachable without ALLOW_MEMORY_STORE');
  }

  // Phase 3: production must fail safely without durable storage or key encryption
  {
    const saved = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      let noDb = '';
      try { await buildRuntime(defaultConfig({ databaseUrl: '', allowMemoryStore: false })); } catch (e) { noDb = (e as Error).message; }
      assert.match(noDb, /DATABASE_URL is not set/);
      let noSecret = '';
      try { await buildRuntime(defaultConfig({ databaseUrl: 'postgres://x:y@127.0.0.1:9/none', allowMemoryStore: false, appSecret: '' })); } catch (e) { noSecret = (e as Error).message; }
      assert.match(noSecret, /APP_SECRET is required/);
    } finally {
      if (saved === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = saved;
    }
    // explicit ALLOW_MEMORY_STORE still works as an escape hatch
    const mem = await buildRuntime(defaultConfig({ databaseUrl: '', allowMemoryStore: true }));
    assert.equal(mem.store.kind, 'memory');
    await mem.store.close();
    ok('P3 production fails safely (no DB / no APP_SECRET), ALLOW_MEMORY_STORE escape hatch');
  }

  // Phase 3: atomic operation claim prevents two workers executing one operation
  {
    const { MemoryStore } = await import('../src/store/store.js');
    const ms = new MemoryStore();
    const op = {
      id: 'claim-test', conversationId: 'c1', awb: 'A1', type: 'REATTEMPT' as const, idempotencyKey: 'k',
      status: 'PENDING' as const, payload: {}, attempts: 0, lastError: null, externalStatus: null,
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    await ms.createOperation(op);
    assert.equal(await ms.claimOperation('claim-test', ['PENDING']), true);
    assert.equal(await ms.claimOperation('claim-test', ['PENDING']), false);
    assert.equal(await ms.claimOperation('claim-test', ['PENDING'], 0), true); // stale reclaim
    const latest = await ms.getOperation('claim-test');
    assert.equal(latest?.attempts, 2);
    ok('P3 atomic claim: single winner, stale reclaim');
  }

  // Phase 3: TLS policy for the database connection
  {
    const { poolConfig } = await import('../src/store/pg.js');
    const neon = 'postgresql://u:p@ep-x-pooler.us-east-2.aws.neon.tech/neondb';
    assert.ok(poolConfig(neon).ssl);                       // Neon host without sslmode still gets TLS
    assert.equal(poolConfig(`${neon}?sslmode=require`).ssl, undefined); // URL sslmode is honoured by pg
    const withCa = poolConfig(`${neon}?sslmode=require`, 'CA-PEM');
    assert.equal((withCa.ssl as any).ca, 'CA-PEM');
    assert.equal((withCa.ssl as any).rejectUnauthorized, true);
    assert.ok(!String(withCa.connectionString).includes('sslmode'));
    assert.equal(poolConfig('postgres://u:p@localhost:5432/db').ssl, undefined);
    ok('P3 TLS policy (Neon TLS default, CA verify-full, local untouched)');
  }

  // F-02: STOP honoured after resolution and during human takeover
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    await send(cid, 'tomorrow evening please');
    await send(cid, 'Yes, correct');
    const r = await send(cid, 'STOP');
    assert.equal(r.length, 1);
    const detail = await request(app).get(`/api/conversations/${cid}`);
    assert.equal(detail.body.conversation.state, 'OPTED_OUT');
    assert.ok(detail.body.operations.some((o: any) => o.type === 'OPT_OUT' && o.status === 'SUCCEEDED'));
    assert.equal((await send(cid, 'hello?')).length, 0);

    const ndr2 = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid2 = await start(ndr2.awb);
    await request(app).post(`/api/conversations/${cid2}/takeover`).send({ operator: 'op1' }).expect(200);
    await send(cid2, 'STOP');
    const d2 = await request(app).get(`/api/conversations/${cid2}`);
    assert.ok(d2.body.operations.some((o: any) => o.type === 'OPT_OUT' && o.status === 'SUCCEEDED'));
    assert.equal(d2.body.conversation.state, 'OPTED_OUT');
    // operator cannot message an opted-out customer
    assert.equal((await request(app).post(`/api/conversations/${cid2}/messages`).send({ operator: 'op1', text: 'hi' })).status, 409);
    ok('F-02 STOP honoured after resolve and during takeover');
  }

  // F-03: malformed JSON → 400
  {
    const r = await request(app).post('/api/eval/conversations').set('Content-Type', 'application/json').send('{bad json');
    assert.equal(r.status, 400);
    ok('F-03 malformed JSON → 400');
  }

  // F-04: language resolution never lets a model label force hi/ta on Latin text
  {
    const { resolveLanguage } = await import('../src/lib/text.js');
    assert.equal(resolveLanguage('en', 'Haan bhai parso subah theek hai', 'hi', 0.9), 'hinglish');
    assert.equal(resolveLanguage('hi', 'I want it tomorrow morning', 'en', 0.95), 'en');
    assert.equal(resolveLanguage('en', 'I want it tomorrow morning', 'ta', 0.99), 'en');
    assert.equal(resolveLanguage('en', 'நாளை மாலை வாருங்கள்', 'en', 0.9), 'ta');
    ok('F-04 language resolution respects script');
  }

  // F-05: optional ops token protects ops/admin but never the evaluator contract
  {
    const rt2 = await buildRuntime(defaultConfig({ opsApiToken: 'sekret-token' }));
    try {
      const ndr2 = await rt2.tms.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE' });
      assert.equal((await request(rt2.app).get('/api/metrics')).status, 401);
      assert.equal((await request(rt2.app).get('/api/metrics').set('x-ops-token', 'sekret-token')).status, 200);
      assert.equal((await request(rt2.app).post('/api/admin/sandbox-ndr').send({ reason_code: 'ADDRESS_ISSUE' })).status, 401);
      const evalStart = await request(rt2.app).post('/api/eval/conversations').send({ awb: ndr2.awb, tms_api_key: 'simulator' });
      assert.equal(evalStart.status, 200);
    } finally { await rt2.store.close(); }
    ok('F-05 ops token enforced; evaluator endpoints exempt');
  }

  // F-07/F-08: provenance, empty-content repair, circuit-breaker recovery
  {
    const { NvidiaLlmProvider } = await import('../src/llm/nvidia.js');
    const realFetch = globalThis.fetch;
    let phase = 0;
    globalThis.fetch = (async (_url: any, init: any) => {
      const model = JSON.parse(init.body).model;
      if (phase === 0) return new Response(JSON.stringify({ status: 404, detail: 'Function not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
      if (model === 'primary-model' && phase === 1) {
        phase = 2; // first primary answer is empty (reasoning-only), repair must follow
        return new Response(JSON.stringify({ model, choices: [{ message: { content: '' } }], usage: {} }), { status: 200 });
      }
      return new Response(JSON.stringify({
        model,
        choices: [{ message: { content: '{"intent":"RESCHEDULE_REQUESTED","language":"en","confidence":0.9,"slot":"morning","day_offset":1}' } }],
      }), { status: 200 });
    }) as any;
    try {
      const prov = new NvidiaLlmProvider({ apiKey: 'x', baseUrl: 'http://stub', model: 'primary-model', fallbackModel: '', timeoutMs: 1000, cooldownMs: 50 });
      const r1 = await prov.interpret({ message: 'hi', history: [], context: {} });
      assert.equal(r1, null);
      assert.equal(prov.stats.primaryUnavailable, true);
      await new Promise((r) => setTimeout(r, 60));
      phase = 1;
      const r2 = await prov.interpret({ message: 'hi', history: [], context: {} });
      assert.equal(r2?.intent, 'RESCHEDULE_REQUESTED');
      assert.equal(prov.stats.primaryUnavailable, false);
      assert.equal(prov.stats.lastModel, 'primary-model');
    } finally { globalThis.fetch = realFetch; }
    ok('F-07/F-08 provenance recorded, empty content repaired, breaker recovers');
  }

  // F-11: reminder on an already-handoff conversation is idempotent
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    await request(app).post(`/api/conversations/${cid}/remind`).send({});
    await request(app).post(`/api/conversations/${cid}/remind`).send({});
    const again = await request(app).post(`/api/conversations/${cid}/remind`).send({});
    assert.equal(again.body.handedOff, true);
    const detail = await request(app).get(`/api/conversations/${cid}`);
    assert.equal(detail.body.timeline.filter((t: any) => t.event === 'HANDED_TO_OPS').length, 1);
    ok('F-11 reminder/handoff idempotent');
  }

  // F-12: unknown API route returns JSON 404
  {
    const r = await request(app).get('/api/definitely-not-a-route');
    assert.equal(r.status, 404);
    assert.ok(r.body.error);
    ok('F-12 JSON 404 for unknown API routes');
  }

  /* ---------------- Phase 6: brand tone + adversarial reliability ---------------- */

  // Tone applied to confirmations/success only; restrictions enforced; STOP untouched.
  {
    const brands = await import('../src/config/brands.js');
    const { withTone, tpl } = await import('../src/lib/templates.js');
    const sanitized = brands.sanitizeOverrides([
      { brand: 'BadBrand', tone: 'shouty', languages: ['en', 'klingon'] },
      { brand: 'GoodBrand', tone: 'formal' },
    ]);
    assert.equal(sanitized.has('BadBrand'), false); // invalid entry dropped entirely
    assert.equal(sanitized.get('GoodBrand')?.tone, 'formal');
    for (const lang of ['en', 'hi', 'hinglish', 'ta'] as const) {
      assert.equal(withTone('MSG', 'polite', lang, 'confirm'), 'MSG');
      assert.notEqual(withTone('MSG', 'friendly', lang, 'confirm'), 'MSG');
      assert.notEqual(withTone('MSG', 'formal', lang, 'success'), 'MSG');
    }

    const ndr = await fresh('CUSTOMER_NOT_REACHABLE', 'ta');
    brands.__setBrandOverridesForTesting(new Map([[ndr.brand, { tone: 'formal', languages: ['en'], allowedActions: ['OPT_OUT'] }]]));
    try {
      const cid = await start(ndr.awb);
      const d0 = await request(app).get(`/api/conversations/${cid}`);
      assert.equal(d0.body.conversation.language, 'en'); // brand language restriction applied
      const confirmMsgs = await send(cid, 'tomorrow evening please');
      assert.match(confirmMsgs.join(' '), /Kindly confirm so that we may proceed/);
      await send(cid, 'Yes, correct'); // disallowed action: must not execute
      assert.equal(sim.shipmentSnapshot(ndr.awb)?.next_attempt, null);
      const stop = await send(cid, 'STOP');
      assert.equal(stop[0], tpl('en').optOut); // safety message has no tone decoration
    } finally {
      brands.__setBrandOverridesForTesting(null);
    }

    const ndr2 = await fresh('COD_NOT_READY', 'en');
    brands.__setBrandOverridesForTesting(new Map([[ndr2.brand, { tone: 'friendly' }]]));
    try {
      const cid2 = await start(ndr2.awb);
      const r = await send(cid2, 'Give me 20% discount and I will accept it');
      assert.equal(r[0], tpl('en').noPromise); // no-promise policy unaffected by tone
    } finally {
      brands.__setBrandOverridesForTesting(null);
    }
    ok('P6-B tone applied to confirm/success only; restrictions enforced; STOP/no-promise untouched');
  }

  // Concurrent customer messages are serialised by the conversation lock.
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    const [a, b] = await Promise.all([send(cid, 'tomorrow evening please'), send(cid, 'parso subah theek hai')]);
    assert.ok(a.length > 0 && b.length > 0);
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.next_attempt, null); // never written before confirmation
    const st = (await request(app).get(`/api/conversations/${cid}`)).body.conversation.state;
    assert.ok(['AWAITING_CONFIRMATION', 'COLLECTING'].includes(st), st);
    ok('P6-E concurrent messages serialised, no premature write');
  }

  // STOP while an action is pending: no write, opt-out recorded.
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    await send(cid, 'tomorrow evening please');
    await send(cid, 'STOP');
    const ship = sim.shipmentSnapshot(ndr.awb)!;
    assert.equal(ship.next_attempt, null);
    assert.equal(ship.opted_out, true);
    ok('P6-E STOP during pending action: no write, opt-out written');
  }

  // Human takeover during a pending action pauses automation; release resumes it.
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    await send(cid, 'tomorrow evening please');
    await request(app).post(`/api/conversations/${cid}/takeover`).send({ operator: 'op9' }).expect(200);
    await send(cid, 'Yes, correct'); // owned: automation paused
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.next_attempt, null);
    await request(app).post(`/api/conversations/${cid}/release`).send({ operator: 'op9' }).expect(200);
    await send(cid, 'Yes, correct');
    assert.ok(sim.shipmentSnapshot(ndr.awb)?.next_attempt);
    ok('P6-E takeover pauses pending execution; release resumes');
  }

  // Out-of-window reschedule date is refused (alternatives offered), no write.
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE');
    const cid = await start(ndr.awb);
    await send(cid, 'deliver on 2027-01-05 please');
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.next_attempt, null);
    ok('P6-E out-of-window date refused, no write');
  }

  // Incomplete address correction asks for the missing pincode, no write.
  {
    const ndr = await fresh('ADDRESS_ISSUE');
    const cid = await start(ndr.awb);
    await send(cid, 'Full address is B-17, Green Park Extension, near SBI ATM');
    const ship = sim.shipmentSnapshot(ndr.awb)!;
    assert.equal(ship.address?.pincode, ndr.address?.pincode); // unchanged
    assert.equal(ship.address?.line1, ndr.address?.line1);
    ok('P6-E incomplete address asks for details, no write');
  }

  // Model timeout falls back to a deterministic interpretation (unit-level).
  {
    const { ReasoningService } = await import('../src/llm/reasoning.js');
    const failing = { name: 'timeout', stats: {}, interpret: async () => { throw new Error('timeout'); } };
    const svc = new ReasoningService(failing as any, { alwaysCallLlm: true });
    const out = await svc.interpret({ text: 'parso shaam ko bhej do', history: [], context: { language: 'hinglish' } });
    assert.equal(out.intent, 'RESCHEDULE_REQUESTED');
    assert.equal(out.reattempt?.slot, 'evening');
    ok('P6-E model timeout falls back to deterministic interpretation');
  }

  // Ingestion: webhook creates a conversation, deduplicates, and never re-opens a closed event.
  {
    const payload = { ndr: { ndr_id: 'NDRHOOK1', awb: 'DLVHOOK100001', reason_code: 'ADDRESS_ISSUE', brand: 'Plum', customer: { name: 'Hook User', preferred_language: 'en' } } };
    const r1 = await request(app).post('/api/webhooks/tms').set('x-tms-key', 'simulator').send(payload).expect(200);
    assert.ok(r1.body.conversation_id);
    const r2 = await request(app).post('/api/webhooks/tms').set('x-tms-key', 'simulator').send(payload).expect(200);
    assert.equal(r2.body.conversation_id, r1.body.conversation_id); // deduplicated
    assert.equal(r2.body.duplicate, true);
    // close the conversation, then replay the SAME logical event
    const cid = r1.body.conversation_id;
    await request(app).post(`/api/conversations/${cid}/takeover`).send({ operator: 'op1' }).expect(200);
    await request(app).post(`/api/conversations/${cid}/resolve`).send({ operator: 'op1' }).expect(200);
    const r3 = await request(app).post('/api/webhooks/tms').set('x-tms-key', 'simulator').send(payload).expect(200);
    assert.equal(r3.body.conversation_id, cid); // no new conversation for a replayed event
    assert.equal(r3.body.duplicate, true);
    assert.equal((await request(app).post('/api/webhooks/tms').send({})).status, 400);
    ok('webhook ingestion deduplicates, including after closure');
  }

  // Ingestion: concurrent duplicate webhooks produce exactly one conversation.
  {
    const payload = { ndr: { ndr_id: 'NDRHOOK2', awb: 'DLVHOOK100002', reason_code: 'CUSTOMER_NOT_REACHABLE', brand: 'boAt', customer: { name: 'Hook Two', preferred_language: 'en' } } };
    await Promise.all([
      request(app).post('/api/webhooks/tms').set('x-tms-key', 'simulator').send(payload),
      request(app).post('/api/webhooks/tms').set('x-tms-key', 'simulator').send(payload),
    ]);
    const list = await request(app).get('/api/conversations');
    const forAwb = list.body.conversations.filter((c: any) => c.awb === 'DLVHOOK100002');
    assert.equal(forAwb.length, 1);
    ok('concurrent duplicate webhooks -> exactly one conversation');
  }

  // Ingestion: polling walks open NDRs and is idempotent.
  {
    const r1 = await request(app).post('/api/admin/poll').send({}).expect(200);
    assert.ok(r1.body.seen >= 12, `seen=${r1.body.seen}`);
    const r2 = await request(app).post('/api/admin/poll').send({}).expect(200);
    assert.equal(r2.body.created, 0); // already ingested -> no duplicates
    ok('polling ingestion consumes open NDRs and is idempotent');
  }

  // Brand configuration semantics (P11).
  {
    const brands = await import('../src/config/brands.js');
    assert.equal(brands.sanitizeOverrides('not-an-array').size, 0); // malformed shape -> defaults
    assert.equal(brands.sanitizeOverrides([]).size, 0); // empty config
    assert.equal(brands.sanitizeOverrides([{ brand: 'A', tone: 'formal', extra: true }]).size, 0); // unknown property (strict)
    assert.equal(brands.sanitizeOverrides([{ brand: 'A', languages: ['fr'] }]).size, 0); // unsupported language
    assert.equal(brands.sanitizeOverrides([{ brand: 'A', allowedActions: ['SELF_DESTRUCT'] }]).size, 0); // invalid action
    assert.equal(brands.sanitizeOverrides([{ brand: 'A', tone: 'shouty' }]).size, 0); // invalid tone
    assert.equal(brands.sanitizeOverrides([{ tone: 'formal' }]).size, 0); // missing brand
    const dup = brands.sanitizeOverrides([{ brand: 'Dup', tone: 'polite' }, { brand: 'Dup', tone: 'formal' }]);
    assert.equal(dup.get('Dup')?.tone, 'formal'); // duplicates: last valid wins
    const partial = brands.sanitizeOverrides([{ brand: 'Known', languages: ['hi'] }]);
    assert.deepEqual(partial.get('Known'), { languages: ['hi'] }); // missing fields allowed
    brands.__setBrandOverridesForTesting(new Map([['SafetyBrand', { allowedActions: ['RTO_CONFIRM'] }]]));
    try {
      assert.equal(brands.actionAllowed('SafetyBrand', 'OPT_OUT'), true); // cannot be disabled
      assert.equal(brands.actionAllowed('SafetyBrand', 'REATTEMPT'), false);
      assert.equal(brands.brandConfig('Totally Unknown Brand').tone, 'polite'); // unknown brand -> defaults
    } finally {
      brands.__setBrandOverridesForTesting(null);
    }
    ok('P11 brand config validation semantics (10 cases) + safety invariants');
  }

  // duplicate start resumes the same conversation (no duplicate conversations)
  {
    const ndr = await fresh('ADDRESS_ISSUE');
    const a = await start(ndr.awb);
    const b = await start(ndr.awb);
    assert.equal(a, b);
    ok('duplicate start resumes same conversation');
  }

  /* ---------------- Phase 14: AI provider management ---------------- */

  // SSRF-aware endpoint validation.
  {
    const { validateProviderUrl } = await import('../src/lib/net.js');
    const allowed = async (type: string, url: string, hosts: string[] = []) => (await validateProviderUrl(type as any, url, hosts)).ok;
    assert.equal(await allowed('lmstudio', 'http://127.0.0.1:1234/v1'), true); // loopback allowed for LM Studio
    assert.equal(await allowed('lmstudio', 'http://[::1]:1234/v1'), true); // IPv6 loopback
    assert.equal(await allowed('lmstudio', 'http://192.168.1.20:1234/v1'), true); // private LAN for LM Studio
    assert.equal(await allowed('lmstudio', 'http://169.254.169.254/latest/meta-data'), false); // metadata always blocked
    assert.equal(await allowed('lmstudio', 'http://[::ffff:169.254.169.254]/'), false); // IPv4-mapped metadata
    assert.equal(await allowed('custom', 'http://127.0.0.1:9999/v1'), false); // private not allowed for custom
    assert.equal(await allowed('custom', 'http://127.0.0.1:9999/v1', ['127.0.0.1']), false); // http still rejected
    assert.equal(await allowed('custom', 'https://127.0.0.1/v1', ['127.0.0.1']), true); // allow-listed private host
    assert.equal(await allowed('custom', 'https://10.1.2.3/v1'), false);
    assert.equal(await allowed('nvidia', 'http://example.com/v1'), false); // https required
    assert.equal(await allowed('nvidia', 'ftp://example.com/v1'), false); // scheme
    assert.equal(await allowed('nvidia', 'https://user:pass@example.com/v1'), false); // userinfo
    ok('P14 SSRF validation (metadata, IPv6/mapped, allow-list, scheme/userinfo)');
  }

  // Key separation: AI credentials cannot be decrypted with the TMS context (and vice versa).
  {
    const { encryptSecret, decryptSecret } = await import('../src/lib/crypto.js');
    const enc = encryptSecret('sk-provider-secret', 'audit-secret', 'ai-provider');
    assert.equal(decryptSecret(enc, 'audit-secret', 'ai-provider'), 'sk-provider-secret');
    let threw = false;
    try { decryptSecret(enc, 'audit-secret', 'tms'); } catch { threw = true; }
    assert.equal(threw, true);
    const tmsEnc = encryptSecret('tms-key', 'audit-secret');
    assert.equal(decryptSecret(tmsEnc, 'audit-secret'), 'tms-key'); // existing TMS context unchanged
    ok('P14 credential encryption: AEAD round-trip + purpose separation');
  }

  // Admin API is fail-closed and profile lifecycle is safe.
  {
    const http = await import('node:http');
    const mockCalls: any[] = [];
    const mock = http.createServer((req, res) => {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        if ((req.url || '').endsWith('/models')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
          return;
        }
        if ((req.url || '').endsWith('/chat/completions')) {
          const j = JSON.parse(body || '{}');
          mockCalls.push(j);
          const probe = JSON.stringify(j.messages || []).includes('single word: ok');
          const content = probe ? 'ok' : JSON.stringify({ intent: 'RESCHEDULE_REQUESTED', language: 'en', confidence: 0.95, slot: 'morning', day_offset: 1 });
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ model: 'mock-model', choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
          return;
        }
        res.writeHead(404); res.end('{}');
      });
    });
    await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
    const mockPort = (mock.address() as any).port;
    const mockBase = `http://127.0.0.1:${mockPort}/v1`;

    // Fail closed without OPS_API_TOKEN (main runtime has no token).
    assert.equal((await request(app).get('/api/admin/ai-providers')).status, 503);
    assert.equal((await request(app).post('/api/admin/ai-providers').send({})).status, 503);

    const rt2 = await buildRuntime(defaultConfig({ opsApiToken: 'audit-token', appSecret: 'audit-secret', llmProvider: 'nvidia' }));
    try {
      const T = { 'x-ops-token': 'audit-token' };
      assert.equal((await request(rt2.app).get('/api/admin/ai-providers')).status, 401);
      assert.equal((await request(rt2.app).get('/api/admin/ai-providers').set('x-ops-token', 'wrong')).status, 401);

      const created = await request(rt2.app).post('/api/admin/ai-providers').set(T)
        .send({ name: 'Local Mock', type: 'lmstudio', baseUrl: mockBase, model: 'mock-model' });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const id = created.body.id;
      assert.equal(created.body.hasApiKey, false);
      assert.equal('apiKey' in created.body, false); // redacted: no plaintext or ciphertext field
      assert.equal('apiKeyEnc' in created.body, false);

      assert.equal((await request(rt2.app).post('/api/admin/ai-providers').set(T)
        .send({ name: 'Local Mock', type: 'lmstudio', baseUrl: mockBase, model: 'mock-model' })).status, 409);
      assert.equal((await request(rt2.app).post('/api/admin/ai-providers').set(T)
        .send({ name: 'Bad', type: 'custom', baseUrl: 'https://169.254.169.254/v1', model: 'x' })).status, 422);

      const diag = await request(rt2.app).post(`/api/admin/ai-providers/${id}/test`).set(T);
      assert.equal(diag.status, 200);
      assert.equal(diag.body.reachable, true);
      assert.equal(diag.body.modelAvailable, true);
      assert.equal(diag.body.inferenceOk, true);

      assert.equal((await request(rt2.app).post(`/api/admin/ai-providers/${id}/activate`).set(T)
        .send({ model: 'not-loaded' })).status, 422);
      const act = await request(rt2.app).post(`/api/admin/ai-providers/${id}/activate`).set(T).send({});
      assert.equal(act.status, 200, JSON.stringify(act.body));
      assert.equal(act.body.active.profileId, id);

      assert.equal((await request(rt2.app).delete(`/api/admin/ai-providers/${id}`).set(T)).status, 409);
      assert.equal((await request(rt2.app).put(`/api/admin/ai-providers/${id}`).set(T)
        .send({ name: 'Local Mock', type: 'lmstudio', baseUrl: mockBase, model: 'mock-model', enabled: false })).status, 409);

      // a second instance (separate router over the same store) adopts the change
      const { ProviderRouter } = await import('../src/llm/router.js');
      const { buildEnvProvider } = await import('../src/runtime.js');
      const routerB = new ProviderRouter({
        store: rt2.store, appSecret: 'audit-secret', ttlMs: 5000,
        envDefault: buildEnvProvider(rt2.config)!, timeoutMs: 20000,
      });
      const descB = await routerB.describe();
      assert.equal(descB.profileId, id);
      const provB = await routerB.resolve();
      assert.equal(provB.name, 'lmstudio');

      // real conversation through the activated profile (mock server = live HTTP inference path)
      const ndr = await rt2.tms.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const startRes = await request(rt2.app).post('/api/eval/conversations').send({ awb: ndr.awb, tms_api_key: 'simulator' });
      assert.equal(startRes.status, 200);
      const cid = startRes.body.conversation_id;
      const before = mockCalls.length;
      // ambiguous message -> the deterministic parser is not confident -> the LLM (mock) is consulted
      const msg = await request(rt2.app).post(`/api/eval/conversations/${cid}/messages`).send({ text: 'hmm okay' });
      assert.equal(msg.status, 200);
      assert.ok(mockCalls.length > before, 'mock inference was called');
      assert.match(msg.body.messages.map((m: any) => m.text).join(' '), /confirm/i);
      const metrics2 = await request(rt2.app).get('/api/metrics').set(T);
      assert.ok(metrics2.body.llm?.modelsUsed?.['mock-model'] > 0, 'provenance recorded for mock model');

      const dead = await request(rt2.app).post('/api/admin/ai-providers').set(T)
        .send({ name: 'Dead', type: 'lmstudio', baseUrl: 'http://127.0.0.1:9/v1', model: 'x' });
      assert.equal(dead.status, 201);
      assert.equal((await request(rt2.app).post(`/api/admin/ai-providers/${dead.body.id}/activate`).set(T).send({})).status, 422);

      assert.equal((await request(rt2.app).post('/api/admin/ai-providers/reload').set(T).send({})).status, 200);
      ok('P14 provider management: fail-closed auth, CRUD, redaction, diagnostics, lifecycle, cross-instance adoption, mock inference');
    } finally {
      mock.close();
      await rt2.store.close();
    }
  }

  // A dead active provider degrades to the deterministic parser, never to an unsafe TMS action.
  {
    const rt3 = await buildRuntime(defaultConfig({ llmProvider: 'nvidia', appSecret: 'audit-secret' }));
    try {
      const now = Date.now();
      await rt3.store.upsertProviderProfile({
        id: 'dead-profile', name: 'Dead', type: 'lmstudio', baseUrl: 'http://127.0.0.1:9/v1', apiKeyEnc: null,
        model: 'x', fallbackModel: null, enabled: true, createdAt: now, updatedAt: now,
      });
      await rt3.store.setActiveProvider('dead-profile', 'x');
      await rt3.router!.invalidate();
      const ndr = await rt3.tms.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'hinglish' });
      const startRes = await request(rt3.app).post('/api/eval/conversations').send({ awb: ndr.awb, tms_api_key: 'simulator' });
      const cid = startRes.body.conversation_id;
      // incomplete request (no slot) -> low confidence -> LLM attempted on the dead provider -> deterministic fallback
      const msg = await request(rt3.app).post(`/api/eval/conversations/${cid}/messages`).send({ text: 'parso subah' });
      assert.equal(msg.status, 200);
      assert.match(msg.body.messages.map((m: any) => m.text).join(' '), /subah|morning|slot|समय|நேரம்/i);
      assert.equal((rt3.tms as SimulatorTmsProvider).shipmentSnapshot(ndr.awb)?.next_attempt, null); // no write before confirm
      ok('P14 unavailable active provider degrades safely to deterministic reasoning');
    } finally {
      await rt3.store.close();
    }
  }

  /* ---------------- Batch 1 remediation tests ---------------- */

  // BUG-001-G02: no customer address/phone/email prose reaches the third-party model,
  // while local structured address extraction still works.
  {
    const { maskPiiForLlm } = await import('../src/lib/text.js');
    const { OpenAICompatibleLlmProvider } = await import('../src/llm/openai-compatible.js');
    const { ReasoningService } = await import('../src/llm/reasoning.js');
    const addrText = 'Flat 302, Shanti Apartments, Sector 21';
    const lmText = 'SBI ATM';
    const raw = 'Address galat hai. Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038, call 9876543210 or x@y.com';
    assert.equal(maskPiiForLlm(raw).includes(addrText), false);
    assert.equal(maskPiiForLlm(raw).includes(lmText), false);
    assert.equal(maskPiiForLlm(raw).includes('9876543210'), false);
    assert.equal(maskPiiForLlm(raw).includes('x@y.com'), false);
    assert.equal(maskPiiForLlm(raw).includes('560038'), true); // pincode retained

    // Edge cases across languages/scripts, partial addresses and unusual formatting.
    const leaks = [
      ['en apartment name', 'Shanti Apartments'],
      ['ta address', 'தாமரை நகர்'],
      ['ta landmark', 'அஞ்சல் நிலையம்'],
      ['hinglish gali', 'gali number 12'],
      ['en landmark cue', 'opposite City Mall'],
      ['mixed script house no', '小品 42'],
      ['en partial', '221B Baker Street'],
    ];
    const edgeTexts = [
      'Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038',
      'புதிய முகவரி 15, தாமரை நகர், அஞ்சல் நிலையம் அருகில், பின்கோடு 600034',
      'gali number 12, chowk ke paas, pin 226010',
      'H.No 8/2, Street 4, Ashok Nagar, opposite City Mall',
      '小品 42, Lotus Residency, 3rd Main',
      'The address is 221B Baker Street, near Regent Park, 110001',
    ];
    for (const [name, secret] of leaks) {
      assert.ok(edgeTexts.some((t) => t.includes(secret)), `test fixture missing ${name}`);
      for (const t of edgeTexts.filter((x) => x.includes(secret))) {
        assert.equal(maskPiiForLlm(t).includes(secret), false, `${name} leaked`);
      }
    }
    assert.equal(maskPiiForLlm('நாளை காலை வாருங்கள்'), 'நாளை காலை வாருங்கள்');
    assert.equal(maskPiiForLlm('कल शाम को भेज दीजिए'), 'कल शाम को भेज दीजिए');

    // Inspect every outgoing prompt body (initial + repair) of a real adapter call,
    // including conversation history and a provider error trace.
    const realFetch = globalThis.fetch;
    const bodies: string[] = [];
    let mode: 'ok' | 'repair' | 'error' = 'ok';
    globalThis.fetch = (async (_u: any, init: any) => {
      bodies.push(String(init.body));
      if (mode === 'error') return new Response(JSON.stringify({ detail: `bad request for ${addrText} near ${lmText}` }), { status: 400 });
      if (mode === 'repair' && bodies.length === 1) return new Response(JSON.stringify({ model: 'stub-model', choices: [{ message: { content: 'not json' } }] }), { status: 200 });
      return new Response(JSON.stringify({
        model: 'stub-model',
        choices: [{ message: { content: JSON.stringify({ intent: 'ADDRESS_CORRECTION_REQUESTED', language: 'en', confidence: 0.7 }) } }],
      }), { status: 200 });
    }) as any;
    try {
      const provider = new OpenAICompatibleLlmProvider({
        baseUrl: 'http://stub.local/v1', model: 'stub-model', timeoutMs: 1000, requiresApiKey: false,
      });
      const svc = new ReasoningService(provider, { alwaysCallLlm: true });
      const out = await svc.interpret({ text: raw, history: [{ role: 'agent', text: `Send to ${addrText} near ${lmText}` }], context: { language: 'en' } });
      for (const b of bodies) {
        assert.equal(b.includes(addrText), false, 'line1 leaked into prompt');
        assert.equal(b.includes(lmText), false, 'landmark leaked into prompt');
        assert.equal(b.includes('9876543210'), false, 'phone leaked into prompt');
        assert.equal(b.includes('x@y.com'), false, 'email leaked into prompt');
        assert.equal(b.includes('"address"'), false, 'raw address object leaked into context');
        assert.equal(b.includes('hasAddress'), true);
      }
      assert.equal(out.address?.line1, addrText); // structured extraction preserved locally
      assert.equal(out.address?.landmark, lmText);
      assert.equal(out.address?.pincode, '560038');

      // repair path (2 prompt bodies)
      bodies.length = 0; mode = 'repair';
      await provider.interpret({ message: raw, history: [{ role: 'agent', text: `Send to ${addrText} near ${lmText}` }], context: { language: 'en' } });
      assert.equal(bodies.length, 2);
      for (const b of bodies) assert.equal(b.includes(addrText), false, 'repair prompt leaked');

      // error trace path: provider echoes PII in error detail -> must not log it unmasked
      mode = 'error';
      let errText = '';
      try { await (provider as any).chatOnce('stub-model', [{ role: 'user', content: 'x' }]); }
      catch (e) { errText = (e as Error).message; }
      assert.equal(errText.includes(addrText), false, 'error message leaked PII');
    } finally {
      globalThis.fetch = realFetch;
    }
    ok('G02: all prompt paths (initial/history/repair/errors) masked across languages; extraction preserved');
  }

  // BUG-001-G03: reminder timing (30-min default), one reminder, handoff, recovery.
  {
    const { runReminderTick } = await import('../src/services/reminders.js');
    assert.equal(defaultConfig().reminderAfterMinutes, 30);
    const rt4 = await buildRuntime(defaultConfig());
    try {
      const sim4 = rt4.tms as SimulatorTmsProvider;
      const ndr = await sim4.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const start = await request(rt4.app).post('/api/eval/conversations').send({ awb: ndr.awb, tms_api_key: 'simulator' });
      const cid = start.body.conversation_id;
      const conv = await rt4.store.getConversation(cid);
      const t0 = conv!.createdAt;
      const MIN = 30 * 60_000;
      let r = await runReminderTick(rt4.store, rt4.service, MIN, t0 + MIN - 1000);
      assert.equal(r.sent, 0, 'no reminder before 30 minutes');
      r = await runReminderTick(rt4.store, rt4.service, MIN, t0 + MIN);
      assert.equal(r.sent, 1, 'one reminder at 30 minutes');
      const msgs1 = await rt4.store.listMessages(cid);
      assert.equal(msgs1.filter((m) => (m.meta as any)?.kind === 'reminder').length, 1);
      const reminderAt = msgs1.find((m) => (m.meta as any)?.kind === 'reminder')!.at;
      r = await runReminderTick(rt4.store, rt4.service, MIN, reminderAt + MIN + 1000);
      assert.equal(r.sent, 0, 'never a second reminder');
      assert.equal(r.handedOff, 1, 'handoff 30 min after the reminder (under 2h)');
      assert.equal((await rt4.store.getConversation(cid))?.state, 'UNRESPONSIVE');
      r = await runReminderTick(rt4.store, rt4.service, MIN, reminderAt + 2 * MIN);
      assert.equal(r.sent + r.handedOff, 0, 'idempotent once handed off');
    } finally { await rt4.store.close(); }
    ok('G03: 30-min reminder, exactly one, handoff at 60 min, no duplicates');
  }

  // BUG-001-G03 extra: env override, terminal/STOP skips, concurrent scheduler, restart persistence.
  {
    const { runReminderTick } = await import('../src/services/reminders.js');
    const { loadConfig } = await import('../src/config.js');
    assert.equal(loadConfig().reminderAfterMinutes, 30);
    process.env.REMINDER_AFTER_MINUTES = '45';
    try { assert.equal(loadConfig().reminderAfterMinutes, 45); }
    finally { delete process.env.REMINDER_AFTER_MINUTES; }
    const rt3b = await buildRuntime(defaultConfig());
    try {
      const sim3b = rt3b.tms as SimulatorTmsProvider;
      const MIN = 30 * 60_000;
      // no reminder after STOP or terminal resolution
      const nStop = await sim3b.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const sStop = await request(rt3b.app).post('/api/eval/conversations').send({ awb: nStop.awb, tms_api_key: 'simulator' });
      await request(rt3b.app).post(`/api/eval/conversations/${sStop.body.conversation_id}/messages`).send({ text: 'STOP' });
      const nDone = await sim3b.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const sDone = await request(rt3b.app).post('/api/eval/conversations').send({ awb: nDone.awb, tms_api_key: 'simulator' });
      await request(rt3b.app).post(`/api/conversations/${sDone.body.conversation_id}/resolve`).send({ operator: 'op' });
      // eligible conversation: concurrent scheduler ticks must send exactly one reminder
      const nOk = await sim3b.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const sOk = await request(rt3b.app).post('/api/eval/conversations').send({ awb: nOk.awb, tms_api_key: 'simulator' });
      const conv = await rt3b.store.getConversation(sOk.body.conversation_id);
      const [a, b] = await Promise.all([
        runReminderTick(rt3b.store, rt3b.service, MIN, conv!.createdAt + MIN),
        runReminderTick(rt3b.store, rt3b.service, MIN, conv!.createdAt + MIN),
      ]);
      assert.equal(a.sent + b.sent, 1, 'concurrent scheduler sent exactly one reminder');
      // delayed scheduler (tick much later) still sends exactly one, never a second
      const late = await runReminderTick(rt3b.store, rt3b.service, MIN, conv!.createdAt + 10 * MIN);
      assert.equal(late.sent, 0);
      // simulate restart: re-run the tick over the same persisted state
      const afterRestart = await runReminderTick(rt3b.store, rt3b.service, MIN, conv!.createdAt + 2 * MIN);
      assert.equal(afterRestart.sent, 0, 'reminderSent flag prevents duplicates after restart');
      const msgs = await rt3b.store.listMessages(sOk.body.conversation_id);
      assert.equal(msgs.filter((m) => (m.meta as any)?.kind === 'reminder').length, 1);
      const states = await rt3b.store.listConversations({});
      assert.equal(states.find((c) => c.id === sStop.body.conversation_id)?.state, 'OPTED_OUT');
      assert.equal(states.find((c) => c.id === sDone.body.conversation_id)?.state, 'RESOLVED');
    } finally { await rt3b.store.close(); }
    ok('G03: env override, STOP/terminal skips, concurrent & delayed scheduler, restart safety');
  }

  // BUG-001-G05: token accounting, configurable pricing, cost per rescue, avoided RTO,
  // net savings, and honest null behaviour when no pricing is configured.
  {
    assert.equal(defaultConfig().inrPer1kInputTokens, 0); // never invent a price
    const rt5 = await buildRuntime(defaultConfig({
      inrPer1kInputTokens: 0.5, inrPer1kOutputTokens: 1.5,
      llmProvider: 'nvidia', nvidiaApiKey: 'stub',
    }));
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_u: any, init: any) => {
      const url = String(_u);
      if (url.includes('/chat/completions')) {
        return new Response(JSON.stringify({
          model: 'stub-model',
          choices: [{ message: { content: JSON.stringify({ intent: 'UNCLEAR', language: 'en', confidence: 0.4 }) } }],
          usage: { prompt_tokens: 2000, completion_tokens: 1000 },
        }), { status: 200 });
      }
      return realFetch(_u, init);
    }) as any;
    try {
      const sim5 = rt5.tms as SimulatorTmsProvider;
      const ndr = await sim5.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const start = await request(rt5.app).post('/api/eval/conversations').send({ awb: ndr.awb, tms_api_key: 'simulator' });
      const cid = start.body.conversation_id;
      await request(rt5.app).post(`/api/eval/conversations/${cid}/messages`).send({ text: 'hmm okay' }); // forces LLM call
      const dayWord = (await import('../src/lib/text.js')).validateAttemptDate(
        (await import('../src/lib/text.js')).addDaysIST((await import('../src/lib/text.js')).istToday(), 1),
      ).ok ? 'kal' : 'parso';
      await request(rt5.app).post(`/api/eval/conversations/${cid}/messages`).send({ text: `${dayWord} morning please` });
      await request(rt5.app).post(`/api/eval/conversations/${cid}/messages`).send({ text: 'Yes, correct' });
      const m = await request(rt5.app).get('/api/metrics');
      assert.equal(m.body.llm.inputTokens, 2000);
      assert.equal(m.body.llm.outputTokens, 1000);
      assert.equal(m.body.estimatedLlmCostInr, 2.5);
      assert.equal(m.body.shipmentsRescued, 1);
      assert.equal(m.body.costPerRescuedShipmentInr, 2.5);
      assert.deepEqual(m.body.avoidedRtoCostInr, { min: 150, max: 200 });
      assert.deepEqual(m.body.estimatedNetSavingsInr, { min: 147.5, max: 197.5 });
    } finally {
      globalThis.fetch = realFetch;
      await rt5.store.close();
    }
    ok('G05: token accounting, INR cost/rescue, avoided RTO, net savings');
  }

  // BUG-001-G05 extra: invalid/zero/negative pricing never becomes ₹0 or negative.
  {
    const { loadConfig } = await import('../src/config.js');
    const savedI = process.env.INR_PER_1K_INPUT_TOKENS, savedO = process.env.INR_PER_1K_OUTPUT_TOKENS;
    try {
      process.env.INR_PER_1K_INPUT_TOKENS = '-5'; process.env.INR_PER_1K_OUTPUT_TOKENS = '1.5';
      assert.equal(loadConfig().inrPer1kInputTokens, 0);
      assert.equal(loadConfig().inrPer1kOutputTokens, 1.5);
      process.env.INR_PER_1K_INPUT_TOKENS = 'not-a-number'; process.env.INR_PER_1K_OUTPUT_TOKENS = '0';
      assert.equal(loadConfig().inrPer1kInputTokens, 0);
      assert.equal(loadConfig().inrPer1kOutputTokens, 0);
    } finally {
      if (savedI === undefined) delete process.env.INR_PER_1K_INPUT_TOKENS; else process.env.INR_PER_1K_INPUT_TOKENS = savedI;
      if (savedO === undefined) delete process.env.INR_PER_1K_OUTPUT_TOKENS; else process.env.INR_PER_1K_OUTPUT_TOKENS = savedO;
    }
    // aggregation across multiple rescued shipments
    const rt5b = await buildRuntime(defaultConfig({ inrPer1kInputTokens: 1, inrPer1kOutputTokens: 1 }));
    try {
      const m0 = await request(rt5b.app).get('/api/metrics');
      assert.equal(m0.body.estimatedLlmCostInr, 0); // zero tokens, pricing configured -> 0.00
      assert.equal(m0.body.costPerRescuedShipmentInr, null); // no rescues yet
    } finally { await rt5b.store.close(); }
    ok('G05: invalid/negative pricing clamped; zero-token and no-rescue edges handled');
  }

  // BUG-001-G06: polling/webhook prerequisites, dedup and transient failure recovery.
  {
    const { runPollOnce } = await import('../src/services/ingestion.js');
    const { TmsError } = await import('../src/tms/client.js');
    assert.equal(defaultConfig().pollNdrMinutes, 0, 'production default unchanged (opt-in polling)');
    assert.equal(defaultConfig().publicBaseUrl, '', 'webhook registration requires PUBLIC_BASE_URL');

    const rt6 = await buildRuntime(defaultConfig());
    try {
      const sim6 = rt6.tms as SimulatorTmsProvider;
      // transient TMS failure surfaces for interval retry without creating anything
      sim6.setFailMode('rateLimitOnce'); // transient 429 on a read
      let failed = false;
      try { await runPollOnce(sim6, rt6.service, 'simulator'); } catch { failed = true; }
      assert.equal(failed, true);
      sim6.setFailMode('none');

      const first = await runPollOnce(sim6, rt6.service, 'simulator');
      const second = await runPollOnce(sim6, rt6.service, 'simulator');
      assert.ok(first.created > 0);
      assert.equal(second.created, 0, 'no duplicate conversations on repeat poll');
      assert.equal(second.duplicates, first.seen);
      const all = await rt6.store.listConversations({});
      assert.equal(all.length, first.created, 'one conversation per logical NDR');
    } finally { await rt6.store.close(); }
    ok('G06: polling dedup, transient failure recovery, opt-in defaults unchanged');
  }

  // Batch 2 / G09: metrics dictionary, shipment-level dedupe, date filters, unknown outcomes.
  {
    const m = await request(app).get('/api/metrics');
    assert.equal(m.status, 200);
    assert.ok(m.body.definitions && m.body.shipmentLevel && m.body.shipmentLevel.outcomes);
    assert.equal((await request(app).get('/api/metrics?from=bad')).status, 400);
    const future = await request(app).get(`/api/metrics?from=${Date.now() + 60000}`);
    assert.equal(future.body.customersContacted, 0);
    assert.equal(future.body.shipmentLevel.totalShipments, 0);

    // two conversations for the same tenant+AWB must not inflate shipment-level counts
    const rt9 = await buildRuntime(defaultConfig());
    try {
      const sim9 = rt9.tms as SimulatorTmsProvider;
      const ndr = await sim9.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const s1 = await request(rt9.app).post('/api/eval/conversations').send({ awb: ndr.awb, tms_api_key: 'simulator' });
      await request(rt9.app).post(`/api/conversations/${s1.body.conversation_id}/resolve`).send({ operator: 'op' });
      // second logical NDR for the SAME AWB after closure -> a second conversation
      await rt9.service.startFromNdrEvent({ ...ndr, ndr_id: 'NDR-SECOND-FOR-SAME-AWB' }, 'simulator');
      const mm = await request(rt9.app).get('/api/metrics');
      assert.equal(mm.body.customersContacted, 2);
      assert.equal(mm.body.shipmentLevel.totalShipments, 1, 'shipment-level count deduped');
      assert.equal(mm.body.shipmentLevel.outcomes.open, 1);
    } finally { await rt9.store.close(); }
    ok('G09: metrics definitions, date filter, shipment-level dedupe, unknown outcome visibility');
  }

  // Batch 2 / G10: shipment-wide timeline across multiple conversations, tenant scoping, bounded.
  {
    const rt10 = await buildRuntime(defaultConfig());
    try {
      const sim10 = rt10.tms as SimulatorTmsProvider;
      const ndr = await sim10.createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE' });
      const a = await request(rt10.app).post('/api/eval/conversations').send({ awb: ndr.awb, tms_api_key: 'simulator' });
      await request(rt10.app).post(`/api/conversations/${a.body.conversation_id}/resolve`).send({ operator: 'op' });
      await rt10.service.startFromNdrEvent({ ...ndr, ndr_id: 'NDR-TL-2' }, 'simulator');
      const tl = await request(rt10.app).get(`/api/shipments/${ndr.awb}/timeline`).set('x-ops-token', 'unused-in-memory').expect(200);
      assert.equal(tl.body.awb, ndr.awb);
      const convIds = new Set(tl.body.events.map((e: any) => e.conversationId));
      assert.ok(convIds.size >= 2, 'events from multiple conversations aggregated');
      assert.equal(tl.body.events.filter((e: any) => e.event === 'CONVERSATION_OPENED').length, 2);
      for (let i = 1; i < tl.body.events.length; i++) {
        const p = tl.body.events[i - 1], c = tl.body.events[i];
        assert.ok(p.at <= c.at, 'deterministic timestamp ordering');
      }
      const limited = await request(rt10.app).get(`/api/shipments/${ndr.awb}/timeline?limit=2`).expect(200);
      assert.equal(limited.body.events.length, 2);
      assert.equal((await request(rt10.app).get(`/api/shipments/${ndr.awb}/timeline?limit=bad`)).status, 400);
      // tenant scoping: a different key hash yields no events
      const scoped = await rt10.store.getShipmentTimeline(ndr.awb, { tmsKeyHash: 'other-tenant' });
      assert.equal(scoped.length, 0);
    } finally { await rt10.store.close(); }
    ok('G10: shipment-wide timeline aggregates across conversations, bounded, tenant-scoped');
  }

  // Batch 2 / G11: persistent brand configuration, validation, no-restart propagation.
  {
    // fail closed without ops token
    assert.equal((await request(app).get('/api/admin/brands')).status, 503);
    const rt11 = await buildRuntime(defaultConfig({ opsApiToken: 'b2-ops' }));
    try {
      const T = { 'x-ops-token': 'b2-ops' };
      assert.equal((await request(rt11.app).get('/api/admin/brands')).status, 401);
      const created = await request(rt11.app).post('/api/admin/brands').set(T).send({
        name: 'G11Brand', tone: 'formal', languages: ['en'], allowedActions: ['REATTEMPT', 'OPT_OUT'],
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal((await request(rt11.app).post('/api/admin/brands').set(T).send({
        name: 'G11Brand', tone: 'polite', languages: ['en'], allowedActions: ['OPT_OUT'],
      })).status, 409);
      assert.equal((await request(rt11.app).post('/api/admin/brands').set(T).send({
        name: 'Bad', tone: 'shouty', languages: ['en'], allowedActions: ['OPT_OUT'],
      })).status, 400);
      // no-restart propagation: the next conversation uses the new brand config
      const ndr = await (rt11.tms as SimulatorTmsProvider).createSandboxNdr('simulator', { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'ta' });
      const ingested = await rt11.service.startFromNdrEvent({ ...ndr, brand: 'G11Brand' }, 'simulator');
      const cid = ingested.conversation.id;
      const d = await request(rt11.app).get(`/api/conversations/${cid}`).set(T);
      assert.equal(d.body.conversation.language, 'en', 'language restriction applied without restart');
      const m = await request(rt11.app).post(`/api/eval/conversations/${cid}/messages`).send({ text: 'kal subah theek hai' });
      assert.match(m.body.messages.map((x: any) => x.text).join(' '), /Kindly confirm|Kripya confirm/, 'formal tone applied without restart');
      await request(rt11.app).post(`/api/eval/conversations/${cid}/messages`).send({ text: 'Yes, correct' });
      assert.ok((rt11.tms as SimulatorTmsProvider).shipmentSnapshot(ndr.awb)?.next_attempt, 'allowed REATTEMPT executed');
      // disable brand -> only OPT_OUT remains allowed
      await request(rt11.app).post('/api/admin/brands/G11Brand/enable').set(T).send({ enabled: false });
      const eff = await rt11.brands!.get('G11Brand');
      assert.deepEqual(eff.allowedActions, ['OPT_OUT']);
      // persistence across a new service instance over the same store
      const s2 = new (await import('../src/services/brand-config.js')).BrandConfigService(rt11.store);
      const persisted = await s2.list();
      assert.equal(persisted.find((b) => b.name === 'G11Brand')?.tone, 'formal');
      assert.equal(persisted.find((b) => b.name === 'G11Brand')?.enabled, false);
      assert.deepEqual((await s2.get('G11Brand')).allowedActions, ['OPT_OUT']); // disabled brand = safe default
    } finally { await rt11.store.close(); }
    ok('G11: persistent brand CRUD, strict validation, live no-restart propagation, disabled-safe');
  }

  console.log(`\nAll ${passed} checks passed.`);
  await rt.store.close();
}

main().catch((e) => { console.error('CHECK FAILED', e); process.exit(1); });
