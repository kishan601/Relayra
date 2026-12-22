/**
 * Persistence audit: operation ledger + pending action must survive a process
 * restart (no duplicate TMS write after restart). Requires:
 *  - a reachable PostgreSQL at DATABASE_URL (migrations applied)
 *  - Relayra build (dist/) and TMS_PROVIDER=competition for the write leg
 * Usage: node scripts/persistence-check.mjs
 */
import { spawn } from 'node:child_process';
import pg from 'pg';

const TMS = 'https://d2fx6o52qv8n2b.cloudfront.net';
const PORT = process.env.PERSIST_PORT || '8791';
const BASE = `http://localhost:${PORT}`;
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) { console.error('DATABASE_URL required'); process.exit(2); }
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

async function api(path, init) {
  const res = await fetch(`${BASE}${path}`, { headers: { 'Content-Type': 'application/json' }, ...init });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Relayra ${res.status} ${path} ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

function startServer(extraEnv = {}) {
  const child = spawn(process.execPath, ['dist/index.js'], {
    env: {
      ...process.env, PORT, DATABASE_URL, TMS_PROVIDER: 'competition', LLM_PROVIDER: 'deterministic',
      ALLOW_MEMORY_STORE: 'false', ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  child.getLog = () => log;
  return child;
}

async function waitHealth(expectStore = 'postgres') {
  for (let i = 0; i < 40; i++) {
    try {
      const h = await api('/api/health');
      if (h.ok && h.storeKind === expectStore) return h;
      if (h.ok && expectStore === 'any') return h;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error(`server did not become healthy (expected store ${expectStore})`);
}

async function stop(child) {
  child.kill();
  await new Promise((r) => child.once('exit', r));
}

const pool = new pg.Pool({ connectionString: DATABASE_URL });
let server;
let passed = 0, failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${extra}`); }
};

try {
  // Only reset when explicitly requested (local scratch DB). NEVER destructive by default,
  // so this check is safe to run against a shared/Neon database.
  if (process.env.PERSIST_RESET === 'true') {
    await pool.query('DROP TABLE IF EXISTS timeline_events, messages, operations, shipment_cache, conversations CASCADE');
  }

  server = startServer();
  const h1 = await waitHealth('postgres');
  console.log(`server A up: store=${h1.storeKind}`);

  const tenant = await (await fetch(`${TMS}/v1/sandbox/tenants`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'relayra-persist' }),
  })).json();
  const key = tenant.api_key;
  const ndr = await tms(key, 'POST', '/v1/sandbox/ndr', { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Persist Check' });

  const start = await api('/api/eval/conversations', { method: 'POST', body: JSON.stringify({ awb: ndr.awb, tms_api_key: key }) });
  const cid = start.conversation_id;
  const r1 = await api(`/api/eval/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ text: 'I was travelling. Deliver tomorrow in the evening please' }) });
  check('confirm-first prompt before any write', /confirm/i.test(r1.messages.map((m) => m.text).join(' ')));
  const shipBefore = await tms(key, 'GET', `/v1/shipments/${ndr.awb}`);
  check('no TMS write before confirmation', !shipBefore.next_attempt, JSON.stringify(shipBefore.next_attempt));

  const convBefore = await pool.query('SELECT state, pending FROM conversations WHERE id = $1', [cid]);
  check('pending action persisted in Postgres before restart', convBefore.rows[0]?.state === 'AWAITING_CONFIRMATION' && !!convBefore.rows[0]?.pending);

  // ---- crash & restart ----
  await stop(server);
  server = startServer();
  const h2 = await waitHealth('postgres');
  console.log(`server B up after restart: store=${h2.storeKind}`);

  const detail = await api(`/api/conversations/${cid}`);
  check('conversation state survives restart', detail.conversation.state === 'AWAITING_CONFIRMATION', detail.conversation.state);
  check('message history survives restart', detail.messages.length >= 3, `messages=${detail.messages.length}`);
  check('pending reattempt payload survives restart', detail.conversation.pending?.type === 'REATTEMPT' && !!detail.conversation.pending?.reattempt?.date);

  const r2 = await api(`/api/eval/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ text: 'Yes, correct' }) });
  check('post-restart confirmation executes write', /Done|scheduled/i.test(r2.messages.map((m) => m.text).join(' ')), JSON.stringify(r2));

  const shipAfter = await tms(key, 'GET', `/v1/shipments/${ndr.awb}`);
  const writes = (shipAfter.timeline || []).filter((t) => t.event === 'REATTEMPT_SCHEDULED').length;
  check('exactly one TMS booking after restart', writes === 1, `writes=${writes} next=${JSON.stringify(shipAfter.next_attempt)}`);

  const ops = await pool.query('SELECT type, status, idempotency_key FROM operations WHERE conversation_id = $1', [cid]);
  check('operation ledger persisted (SUCCEEDED)', ops.rows.length === 1 && ops.rows[0].status === 'SUCCEEDED', JSON.stringify(ops.rows));

  // duplicate confirm on the same (now resolved) conversation must not write again
  await api(`/api/eval/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ text: 'Yes, correct' }) });
  const shipDup = await tms(key, 'GET', `/v1/shipments/${ndr.awb}`);
  check('duplicate confirm after restart does not double-book',
    (shipDup.timeline || []).filter((t) => t.event === 'REATTEMPT_SCHEDULED').length === 1);

  // a second restart must not lose the ledger
  await stop(server);
  server = startServer();
  await waitHealth('postgres');
  const ops2 = await pool.query('SELECT count(*)::int AS n FROM operations WHERE conversation_id = $1 AND status = $2', [cid, 'SUCCEEDED']);
  check('ledger survives a second restart', ops2.rows[0].n === 1, JSON.stringify(ops2.rows));

  if (process.env.APP_SECRET) {
    const row = await pool.query('SELECT tms_api_key FROM conversations WHERE id = $1', [cid]);
    const raw = String(row.rows[0]?.tms_api_key || '');
    check('TMS key encrypted at rest (AES-256-GCM), not plaintext', raw.startsWith('enc:v1:') && !raw.startsWith('tms_'));
  }

  // AI provider profile persistence (P14): stored in Postgres, credential encrypted at rest.
  {
    const { PgStore } = await import('../dist/store/pg.js');
    const { encryptSecret, decryptSecret } = await import('../dist/lib/crypto.js');
    const reader = new PgStore(DATABASE_URL, process.env.APP_SECRET || '');
    await reader.init();
    const profId = `audit-prof-${Date.now()}`;
    const now = Date.now();
    const secret = process.env.APP_SECRET || '';
    const keyPlain = 'audit-dummy-provider-key';
    await reader.upsertProviderProfile({
      id: profId, name: `Audit ${now}`, type: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1',
      apiKeyEnc: secret ? encryptSecret(keyPlain, secret, 'ai-provider') : null,
      model: 'audit-model', fallbackModel: null, enabled: true, createdAt: now, updatedAt: now,
    });
    await reader.setActiveProvider(profId, 'audit-model');
    const second = new PgStore(DATABASE_URL, process.env.APP_SECRET || '');
    await second.init();
    const back = await second.getProviderProfile(profId);
    check('provider profile survives a new connection', back?.name === `Audit ${now}` && back?.model === 'audit-model');
    const active = await second.getActiveProvider();
    check('active provider selection persisted', active.profileId === profId && active.model === 'audit-model');
    if (secret) {
      const rawRow = await pool.query('SELECT api_key_enc FROM ai_provider_profiles WHERE id = $1', [profId]);
      const raw = String(rawRow.rows[0]?.api_key_enc || '');
      check('provider credential encrypted at rest (purpose-separated)', raw.startsWith('enc:v1:') && !raw.includes(keyPlain));
      check('provider credential decrypts with APP_SECRET', decryptSecret(raw, secret, 'ai-provider') === keyPlain);
    }
    await reader.deleteProviderProfile(profId);
    await reader.setActiveProvider(null, null);
    await reader.close();
    await second.close();
  }

  // Cross-connection atomic claim: two independent DB connections (as two instances would be)
  // must never both execute the same operation.
  {
    const { PgStore } = await import('../dist/store/pg.js');
    const w1 = new PgStore(DATABASE_URL, process.env.APP_SECRET || '');
    const w2 = new PgStore(DATABASE_URL, process.env.APP_SECRET || '');
    await w1.init(); await w2.init();
    const opId = `audit-claim-${Date.now()}`;
    const now = Date.now();
    await pool.query(
      `INSERT INTO operations (id, conversation_id, awb, type, idempotency_key, status, payload, attempts, created_at, updated_at)
       VALUES ($1,$2,$3,'REATTEMPT',$1,'PENDING','{}'::jsonb,0,$4,$4)`, [opId, cid, ndr.awb, now]);
    check('claim: first worker wins', (await w1.claimOperation(opId, ['PENDING'])) === true);
    check('claim: second worker excluded', (await w2.claimOperation(opId, ['PENDING'])) === false);
    const row = await pool.query('SELECT status, attempts FROM operations WHERE id=$1', [opId]);
    check('claim: IN_PROGRESS with attempts incremented exactly once',
      row.rows[0]?.status === 'IN_PROGRESS' && Number(row.rows[0]?.attempts) === 1, JSON.stringify(row.rows[0]));
    check('claim: stale IN_PROGRESS can be reclaimed', (await w2.claimOperation(opId, ['PENDING'], 0)) === true);
    await pool.query('DELETE FROM operations WHERE id=$1', [opId]);
    await w1.close(); await w2.close();
  }
} catch (e) {
  failed++;
  console.error('PERSISTENCE CHECK ERROR', e);
} finally {
  if (server) await stop(server).catch(() => {});
  await pool.end();
}
console.log(`\nPersistence audit: ${passed} passed, ${failed} failed.`);
process.exitCode = failed ? 1 : 0;
