/**
 * P8 verification: two independent Relayra server processes share one Postgres
 * (Neon) database and process the same conversation concurrently.
 * Requires DATABASE_URL, APP_SECRET and a built dist/. Uses the real competition TMS
 * to create a sandbox shipment (no destructive operations).
 * Usage: node scripts/multi-instance-check.mjs
 */
import { spawn } from 'node:child_process';
import pg from 'pg';

const TMS = 'https://d2fx6o52qv8n2b.cloudfront.net';
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) { console.error('DATABASE_URL required'); process.exit(2); }
const PORT_A = 8798;
const PORT_B = 8799;
const BASE_A = `http://localhost:${PORT_A}`;
const BASE_B = `http://localhost:${PORT_B}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tms(key, method, path, body, attempts = 8) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(`${TMS}${path}`, {
        method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json = null; try { json = JSON.parse(text); } catch {}
      if (res.ok) return json;
      if (res.status === 429 || res.status >= 500) { await sleep(3000); continue; }
      throw new Error(`TMS ${res.status} ${path} ${text.slice(0, 150)}`);
    } catch (e) { if (i === attempts - 1) throw e; await sleep(1500); }
  }
}

async function api(base, path, init) {
  const res = await fetch(`${base}${path}`, { headers: { 'Content-Type': 'application/json' }, ...init });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Relayra ${res.status} ${path} ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

function startServer(port) {
  const child = spawn(process.execPath, ['dist/index.js'], {
    env: { ...process.env, PORT: String(port), DATABASE_URL, ALLOW_MEMORY_STORE: 'false', TMS_PROVIDER: 'competition', LLM_PROVIDER: 'deterministic' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  child.getLog = () => log;
  return child;
}

async function waitHealth(base) {
  for (let i = 0; i < 60; i++) {
    try { const h = await api(base, '/api/health'); if (h.storeKind === 'postgres') return h; } catch {}
    await sleep(300);
  }
  throw new Error(`${base} not healthy with postgres store`);
}

const pool = new pg.Pool({ connectionString: DATABASE_URL });
let A, B;
let passed = 0, failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`PASS ${name}`); } else { failed++; console.log(`FAIL ${name} ${extra}`); }
};

try {
  A = startServer(PORT_A); B = startServer(PORT_B);
  await waitHealth(BASE_A); await waitHealth(BASE_B);
  console.log('two instances up, both store=postgres');

  const tenant = await (await fetch(`${TMS}/v1/sandbox/tenants`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'relayra-multi' }),
  })).json();
  const key = tenant.api_key;
  const ndr = await tms(key, 'POST', '/v1/sandbox/ndr', { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Multi Instance' });

  const start = await api(BASE_A, '/api/eval/conversations', { method: 'POST', body: JSON.stringify({ awb: ndr.awb, tms_api_key: key }) });
  const cid = start.conversation_id;

  // 1) concurrent different messages through two instances
  await Promise.all([
    api(BASE_A, `/api/eval/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ text: 'tomorrow evening please' }) }),
    api(BASE_B, `/api/eval/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ text: 'parso subah theek hai' }) }),
  ]);
  const d1 = await api(BASE_A, `/api/conversations/${cid}`);
  const texts = d1.messages.map((m) => m.text);
  check('both concurrent messages persisted exactly once',
    texts.filter((t) => t === 'tomorrow evening please').length === 1 && texts.filter((t) => t === 'parso subah theek hai').length === 1,
    JSON.stringify(texts));
  const shipBefore = await tms(key, 'GET', `/v1/shipments/${ndr.awb}`);
  check('no TMS write before confirmation', !shipBefore.next_attempt, JSON.stringify(shipBefore.next_attempt));
  check('conversation state is coherent (awaiting confirmation or collecting)',
    ['AWAITING_CONFIRMATION', 'COLLECTING'].includes(d1.conversation.state), d1.conversation.state);

  // 2) concurrent duplicate confirmation through two instances
  const replies = await Promise.all([
    api(BASE_A, `/api/eval/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ text: 'Yes, correct' }) }),
    api(BASE_B, `/api/eval/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ text: 'Yes, correct' }) }),
  ]);
  const shipAfter = await tms(key, 'GET', `/v1/shipments/${ndr.awb}`);
  const writes = (shipAfter.timeline || []).filter((t) => t.event === 'REATTEMPT_SCHEDULED').length;
  check('exactly one TMS booking under concurrent confirmation', writes === 1, `writes=${writes} next=${JSON.stringify(shipAfter.next_attempt)}`);

  const ops = await pool.query(`SELECT count(*)::int AS n FROM operations WHERE conversation_id = $1 AND status = 'SUCCEEDED'`, [cid]);
  check('exactly one SUCCEEDED operation row', ops.rows[0].n === 1, JSON.stringify(ops.rows[0]));
  const successReplies = replies.flatMap((r) => r.messages.map((m) => m.text)).filter((t) => /Ho gaya|scheduled/.test(t));
  check('at most one success confirmation sent to the customer', successReplies.length <= 1, JSON.stringify(successReplies));

  const d2 = await api(BASE_A, `/api/conversations/${cid}`);
  check('timeline has a single conversation-open event', d2.timeline.filter((t) => t.event === 'CONVERSATION_OPENED').length === 1);
  check('final state resolved', d2.conversation.state === 'RESOLVED', d2.conversation.state);
} catch (e) {
  failed++;
  console.error('MULTI-INSTANCE CHECK ERROR', e);
  if (A) console.error('A log tail:', A.getLog().split('\n').slice(-15).join('\n'));
  if (B) console.error('B log tail:', B.getLog().split('\n').slice(-15).join('\n'));
} finally {
  for (const s of [A, B]) if (s) { s.kill(); }
  await pool.end();
}
console.log(`\nMulti-instance concurrency: ${passed} passed, ${failed} failed.`);
process.exitCode = failed ? 1 : 0;

