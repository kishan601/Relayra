/**
 * P14-B verification: switching the active AI provider on one backend process
 * takes effect on a second, independent backend process without a restart.
 * Requires DATABASE_URL, APP_SECRET and a built dist/. Uses two local mock
 * OpenAI-compatible servers (no external model calls) and the TMS simulator.
 * Usage: node scripts/provider-multi-instance-check.mjs
 */
import { spawn } from 'node:child_process';
import http from 'node:http';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) { console.error('DATABASE_URL required'); process.exit(2); }
const OPS = 'p14b-ops-token';
const PORT_A = 8801;
const PORT_B = 8802;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startMock(modelName) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if ((req.url || '').endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: modelName }] }));
        return;
      }
      if ((req.url || '').endsWith('/chat/completions')) {
        calls.push(JSON.parse(body || '{}'));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          model: modelName,
          choices: [{ message: { content: '{"intent":"UNCLEAR","language":"en","confidence":0.5}' } }],
          usage: { prompt_tokens: 5, completion_tokens: 5 },
        }));
        return;
      }
      res.writeHead(404); res.end('{}');
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port, calls }));
  });
}

function startServer(port) {
  const child = spawn(process.execPath, ['dist/index.js'], {
    env: {
      ...process.env, PORT: String(port), DATABASE_URL, ALLOW_MEMORY_STORE: 'false',
      TMS_PROVIDER: 'simulator', LLM_PROVIDER: 'nvidia', OPS_API_TOKEN: OPS,
      AI_PROVIDER_CACHE_TTL_MS: '5000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  child.getLog = () => log;
  return child;
}

async function api(base, path, init = {}, token) {
  const res = await fetch(`${base}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(token ? { 'x-ops-token': token } : {}) },
    ...init,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${base}${path} -> ${res.status} ${JSON.stringify(json).slice(0, 180)}`);
  return json;
}

let passed = 0, failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`PASS ${name}`); } else { failed++; console.log(`FAIL ${name} ${extra}`); }
};

let A, B, mock1, mock2;
try {
  mock1 = await startMock('mock-model-one');
  mock2 = await startMock('mock-model-two');
  A = startServer(PORT_A);
  B = startServer(PORT_B);
  for (const base of [`http://localhost:${PORT_A}`, `http://localhost:${PORT_B}`]) {
    for (let i = 0; i < 60; i++) {
      try { const h = await api(base, '/api/health'); if (h.storeKind === 'postgres') break; } catch {}
      await sleep(300);
    }
  }
  const BASE_A = `http://localhost:${PORT_A}`;
  const BASE_B = `http://localhost:${PORT_B}`;

  // profile 1 -> mock1, activated on instance A
  const p1 = await api(BASE_A, '/api/admin/ai-providers', {
    method: 'POST',
    body: JSON.stringify({ name: `Mock One ${Date.now()}`, type: 'lmstudio', baseUrl: `http://127.0.0.1:${mock1.port}/v1`, model: 'mock-model-one' }),
  }, OPS);
  await api(BASE_A, `/api/admin/ai-providers/${p1.id}/activate`, { method: 'POST', body: '{}' }, OPS);

  // conversation handled by instance B
  const ndr = await api(BASE_B, '/api/admin/sandbox-ndr', {
    method: 'POST', body: JSON.stringify({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en' }),
  }, OPS);
  const start = await api(BASE_B, '/api/eval/conversations', {
    method: 'POST', body: JSON.stringify({ awb: ndr.ndr.awb, tms_api_key: 'simulator' }),
  });
  const cid = start.conversation_id;
  const hits1 = mock1.calls.length;
  await api(BASE_B, `/api/eval/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ text: 'hmm okay' }) });
  check('instance B uses the profile activated on instance A', mock1.calls.length > hits1, `mock1=${mock1.calls.length}`);

  // switch to mock2 on A; B must adopt without restart
  const p2 = await api(BASE_A, '/api/admin/ai-providers', {
    method: 'POST',
    body: JSON.stringify({ name: `Mock Two ${Date.now()}`, type: 'lmstudio', baseUrl: `http://127.0.0.1:${mock2.port}/v1`, model: 'mock-model-two' }),
  }, OPS);
  await api(BASE_A, `/api/admin/ai-providers/${p2.id}/activate`, { method: 'POST', body: '{}' }, OPS);
  const m1Before = mock1.calls.length;
  const m2Before = mock2.calls.length;
  await sleep(150); // no restart; TTL is the upper bound, key change is immediate
  await api(BASE_B, `/api/eval/conversations/${cid}/messages`, { method: 'POST', body: JSON.stringify({ text: 'hmm okay' }) });
  check('instance B switches to the newly activated provider', mock2.calls.length > m2Before, `mock2=${mock2.calls.length}`);
  check('previous provider is no longer used', mock1.calls.length === m1Before, `mock1=${mock1.calls.length} was ${m1Before}`);
  check('no backend restart occurred', A.exitCode === null && B.exitCode === null);

  // credential redaction from the API of the other instance
  const listB = await api(BASE_B, '/api/admin/ai-providers', {}, OPS);
  const raw = JSON.stringify(listB);
  check('provider list never exposes credentials or ciphertext',
    !raw.includes('apiKeyEnc') && listB.profiles.every((p) => !('apiKey' in p)));

  // cleanup: deactivate (direct DB reset for the test), delete profiles
  const pg = (await import('pg')).default;
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  await pool.query("UPDATE ai_runtime_settings SET active_profile_id = NULL, active_model = NULL WHERE id = 'active'");
  await pool.end();
  await api(BASE_A, `/api/admin/ai-providers/${p1.id}`, { method: 'DELETE' }, OPS);
  await api(BASE_A, `/api/admin/ai-providers/${p2.id}`, { method: 'DELETE' }, OPS);
} catch (e) {
  failed++;
  console.error('PROVIDER MULTI-INSTANCE ERROR', e);
  if (A) console.error('A tail:', A.getLog().split('\n').filter((l) => l && !/SECURITY WARNING|libpq|verify-full|uselibpq|postgresql\.org|trace-warnings|prepare|^To |^If /.test(l)).slice(-6).join('\n'));
  if (B) console.error('B tail:', B.getLog().split('\n').filter((l) => l && !/SECURITY WARNING|libpq|verify-full|uselibpq|postgresql\.org|trace-warnings|prepare|^To |^If /.test(l)).slice(-6).join('\n'));
} finally {
  for (const x of [A, B]) x?.kill();
  mock1?.srv.close(); mock2?.srv.close();
}
console.log(`\nProvider multi-instance: ${passed} passed, ${failed} failed.`);
process.exitCode = failed ? 1 : 0;
