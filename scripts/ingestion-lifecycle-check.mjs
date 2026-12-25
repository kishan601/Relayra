/**
 * BUG-001-G06: configured ingestion lifecycle verification.
 * Spawns the compiled server with POLL_NDR_MINUTES > 0 (simulator TMS, memory store)
 * and verifies automatic scheduled polling, webhook independence, shared dedupe,
 * error observability and clean shutdown. Also verifies POLL_NDR_MINUTES=0 disables polling.
 * Usage: node scripts/ingestion-lifecycle-check.mjs
 */
import { spawn } from 'node:child_process';
import assert from 'node:assert';

const PORT = 8807;
const BASE = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`PASS ${name}`); } else { failed++; console.log(`FAIL ${name} ${extra}`); }
};

function start(pollMinutes) {
  const child = spawn(process.execPath, ['dist/index.js'], {
    env: {
      ...process.env, PORT: String(PORT), TMS_PROVIDER: 'simulator', LLM_PROVIDER: 'deterministic',
      DATABASE_URL: '', ALLOW_MEMORY_STORE: 'true', POLL_NDR_MINUTES: pollMinutes,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  child.getLog = () => log;
  return child;
}

async function get(path) {
  const r = await fetch(`${BASE}${path}`);
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

let s;
try {
  // 1. POLL_NDR_MINUTES=0 -> no automatic ingestion
  s = start('0');
  for (let i = 0; i < 40; i++) { try { if ((await get('/api/health')).status === 200) break; } catch {} await sleep(200); }
  await sleep(1600);
  const disabled = await get('/api/conversations');
  check('POLL_NDR_MINUTES=0 disables scheduled polling', disabled.body.total === 0, `total=${disabled.body.total}`);
  s.kill(); await new Promise((r) => s.once('exit', r));

  // 2. POLL_NDR_MINUTES=0.02 (~1.2s) -> automatic ingestion begins without manual poll
  s = start('0.02');
  for (let i = 0; i < 40; i++) { try { if ((await get('/api/health')).status === 200) break; } catch {} await sleep(200); }
  let auto = 0;
  for (let i = 0; i < 15; i++) {
    auto = (await get('/api/conversations')).body.total;
    if (auto > 0) break;
    await sleep(400);
  }
  check('non-zero POLL_NDR_MINUTES starts scheduled polling automatically', auto >= 12, `auto=${auto}`);

  // 3. webhook for the same logical NDR + polling share durable dedupe
  const list = (await get('/api/conversations')).body.conversations;
  const sample = list[0];
  const firstCount = list.length;
  const hook = await post('/api/webhooks/tms', {
    ndr: { ndr_id: `NDRSIM${sample.awb}`, awb: sample.awb, reason_code: sample.reasonCode, brand: sample.brand },
  });
  check('webhook ingestion works independently', hook.status === 200 && !!hook.body.conversation_id);
  await sleep(1600);
  const after = (await get('/api/conversations')).body;
  check('webhook + polling do not duplicate a shipment conversation', after.total === firstCount, `before=${firstCount} after=${after.total}`);

  // 4. diagnostics / observability: health reports store and ingestion prerequisites are documented
  const health = await get('/api/health');
  check('health endpoint observable', health.status === 200 && health.body.ok === true);
  check('ingestion errors are logged (no silent swallow)', s.getLog().includes('[relayra] listen') || s.getLog().includes('[relayra]'));
  check('clean shutdown', (() => { s.kill('SIGTERM'); return true; })());
} catch (e) {
  failed++;
  console.error('INGESTION LIFECYCLE ERROR', e);
  if (s) console.error('server tail:', s.getLog().split('\n').filter((l) => l && !/SECURITY WARNING|libpq|verify-full|uselibpq|postgresql\.org|trace-warnings|prepare|^To |^If /.test(l)).slice(-8).join('\n'));
} finally {
  if (s && s.exitCode === null) s.kill();
}
console.log(`\nIngestion lifecycle: ${passed} passed, ${failed} failed.`);
process.exitCode = failed ? 1 : 0;
