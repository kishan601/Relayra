/**
 * Browser-level acceptance test for the ops console and customer chat (Playwright + Chromium).
 * Runs the compiled server with the simulator and a memory store, serves the client bundle
 * from client/dist (built by scripts in npm run e2e:build), drives a real headless browser,
 * and saves screenshots to docs/e2e/.
 * Usage: npm run e2e   (requires `npm run e2e:build` first)
 */
import { spawn } from 'node:child_process';
import assert from 'node:assert';
import { existsSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import { chromium } from 'playwright';

const OPS = { 'x-ops-token': 'e2e-ops-token' };

let mock = null;
const PORT = Number(process.env.E2E_PORT || 8797);
const BASE = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const passed = [];
const ok = (name) => { passed.push(name); console.log(`PASS ${name}`); };

if (!existsSync('client/dist/index.html')) {
  console.error('client/dist missing - run: npm run e2e:build');
  process.exit(2);
}

const server = spawn(process.execPath, ['dist/index.js'], {
  env: { ...process.env, PORT: String(PORT), TMS_PROVIDER: 'simulator', LLM_PROVIDER: 'nvidia', DATABASE_URL: '', ENABLE_EVAL_API: 'true', OPS_API_TOKEN: 'e2e-ops-token' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* not up */ }
    await sleep(250);
  }
  throw new Error(`server not healthy. log:\n${serverLog}`);
}

const browser = await chromium.launch();
let failed = 0;
try {
  await waitHealth();
  const page = await browser.newPage({ viewport: { width: 1360, height: 950 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  // --- ops console loads with an empty state ---
  await page.goto(`${BASE}/`);
  // ops APIs are token-protected in this run; the header input persists it locally
  await page.getByPlaceholder('(if configured)').fill('e2e-ops-token');
  await page.getByRole('heading', { name: /NDR Operations Console/ }).waitFor();
  await page.getByText(/No cases yet/).waitFor();
  ok('ops console renders (empty state)');

  // --- seed an NDR through the API, refresh, row appears ---
  const seed = await (await fetch(`${BASE}/api/admin/sandbox-ndr`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...OPS },
    body: JSON.stringify({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'E2E User' }),
  })).json();
  const awb = seed.ndr.awb;
  const cid = seed.conversation_id;
  await page.getByRole('button', { name: 'Refresh' }).click();
  const row = page.locator('tbody tr', { hasText: awb });
  await row.waitFor();
  ok('NDR list renders a live case');

  // --- filters ---
  const reasonSelect = page.locator('select').first();
  await reasonSelect.selectOption('ADDRESS_ISSUE');
  await page.getByText(/No cases yet/).waitFor();
  await reasonSelect.selectOption('CUSTOMER_NOT_REACHABLE');
  await row.waitFor();
  await reasonSelect.selectOption('');
  ok('reason filter includes/excludes cases');

  // --- error state when the API is unreachable ---
  await page.route('**/api/conversations*', (route) => route.abort());
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.locator('.bg-rose-100').first().waitFor();
  await page.unroute('**/api/conversations*');
  ok('error state shown when API fails');

  // --- conversation inspection + takeover + manual reply + release ---
  await page.getByRole('button', { name: 'Refresh' }).click();
  await row.click();
  await page.getByRole('heading', { name: awb }).waitFor();
  await page.getByRole('button', { name: /Take over/ }).click();
  await page.getByRole('button', { name: /Return to automation/ }).waitFor();
  ok('human takeover switches ownership in the UI');

  await page.getByPlaceholder(/Message the customer as operator/).fill('Hello from ops (E2E)');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText('Hello from ops (E2E)').waitFor();
  ok('manual operator response appears in the conversation');

  await page.getByRole('button', { name: /Return to automation/ }).click();
  await page.getByRole('button', { name: /Take over/ }).waitFor();
  ok('release returns the conversation to automation');

  // --- metrics cards come from the API ---
  await page.getByText('Shipments rescued').waitFor();
  const metricValue = await page.locator('div', { hasText: /^Total NDR cases$/ }).first().locator('..').innerText();
  assert.match(metricValue, /\d/);
  ok('metrics rendered from real API data');

  // --- customer chat: multilingual flow ending in a verified TMS write ---
  await page.goto(`${BASE}/?chat=${cid}`);
  await page.getByRole('heading', { name: /Customer chat/ }).waitFor();
  // pick a non-Sunday day word so the test is date-independent
  const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [yy, mm, dd] = todayIst.split('-').map(Number);
  const tomorrowDow = new Date(Date.UTC(yy, mm - 1, dd + 1)).getUTCDay();
  const dayWord = tomorrowDow !== 0 ? 'kal' : 'parso';
  const chatInput2 = page.getByPlaceholder(/Type a message/);
  await chatInput2.fill(`Main ghar pe nahi tha, ${dayWord} subah theek hai`);
  await chatInput2.press('Enter');
  await page.getByText(/Confirm karne ke liye/).first().waitFor();
  const chatInput = page.getByPlaceholder(/Type a message/);
  await chatInput.fill('Haan sahi hai');
  await chatInput.press('Enter');
  await page.getByText(/Ho gaya/).first().waitFor();
  const detail = await (await fetch(`${BASE}/api/conversations/${cid}`, { headers: OPS })).json();
  assert.equal(detail.conversation.state, 'RESOLVED');
  assert.ok(detail.operations.some((o) => o.status === 'SUCCEEDED'));
  ok('customer chat: Hinglish reattempt confirmed and written (state RESOLVED)');

  // --- Settings â†’ AI Providers (P14-B) ---
  const mockCalls = [];
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if ((req.url || '').startsWith('/expired')) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid api key' }));
        return;
      }
      if ((req.url || '').endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-model' }, { id: 'mock-model-small' }] }));
        return;
      }
      if ((req.url || '').endsWith('/chat/completions')) {
        mockCalls.push(JSON.parse(body || '{}'));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ model: 'mock-model', choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
        return;
      }
      res.writeHead(404); res.end('{}');
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const mockBase = `http://127.0.0.1:${mock.address().port}/v1`;

  await page.goto(`${BASE}/`);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();

  await page.getByRole('button', { name: 'Add provider' }).click();
  await page.getByLabel('Profile name').fill('E2E Local');
  await page.getByLabel('Base URL').fill(mockBase);
  await page.getByPlaceholder('e.g. qwen/qwen3-vl-4b').fill('mock-model');
  await page.getByRole('button', { name: 'Create profile' }).click();
  const localCard = page.locator('div.rounded-xl.bg-white', { hasText: 'E2E Local' }).first();
  await localCard.getByText('E2E Local').waitFor();

  await localCard.getByRole('button', { name: 'Test connection' }).click();
  await localCard.getByText(/reachable: true/).waitFor();
  await localCard.getByText(/Discovered models/).waitFor();
  await localCard.getByRole('button', { name: 'Activate' }).click();
  await localCard.getByText('ACTIVE').waitFor();
  ok('settings: create, test and activate a provider profile');

  // failed connection test cannot activate
  await page.getByRole('button', { name: 'Add provider' }).click();
  await page.getByLabel('Profile name').fill('E2E Dead');
  await page.getByLabel('Base URL').fill('http://127.0.0.1:9/v1');
  await page.getByPlaceholder('e.g. qwen/qwen3-vl-4b').fill('dead-model');
  await page.getByRole('button', { name: 'Create profile' }).click();
  const deadCard = page.locator('div.rounded-xl.bg-white', { hasText: 'E2E Dead' }).first();
  await deadCard.getByRole('button', { name: 'Activate' }).click();
  await deadCard.getByText(/Connection test failed|ECONNREFUSED|fetch failed/i).waitFor();
  await localCard.getByText('ACTIVE').waitFor(); // active profile unchanged
  ok('settings: failed connection test cannot activate a profile');

  // expired credentials surface as a diagnostic error (and cannot activate)
  await page.getByRole('button', { name: 'Add provider' }).click();
  await page.getByLabel('Profile name').fill('E2E Expired');
  await page.getByLabel('Base URL').fill(`http://127.0.0.1:${mock.address().port}/expired/v1`);
  await page.getByPlaceholder('e.g. qwen/qwen3-vl-4b').fill('expired-model');
  await page.getByRole('button', { name: 'Create profile' }).click();
  const expiredCard = page.locator('div.rounded-xl.bg-white', { hasText: 'E2E Expired' }).first();
  await expiredCard.getByRole('button', { name: 'Test connection' }).click();
  await expiredCard.getByText(/HTTP 401/).waitFor();
  await expiredCard.getByRole('button', { name: 'Activate' }).click();
  await expiredCard.getByText(/Connection test failed/).waitFor();
  ok('settings: expired credentials shown as diagnostic error');

  // deleting the active profile is refused
  page.once('dialog', (d) => d.accept());
  await localCard.getByRole('button', { name: 'Delete' }).click();
  await localCard.getByText(/Cannot delete the active profile/).waitFor();
  ok('settings: active profile cannot be deleted (409 shown)');

  // credentials are never rendered
  await page.getByRole('button', { name: 'Add provider' }).click();
  await page.getByLabel('Profile name').fill('E2E Secret');
  await page.getByLabel('Provider type').selectOption('custom');
  await page.getByLabel('Base URL').fill('https://example.com/v1');
  await page.getByLabel('API key').fill('sk-e2e-ultra-secret');
  await page.getByPlaceholder('e.g. qwen/qwen3-vl-4b').fill('x');
  await page.getByRole('button', { name: 'Create profile' }).click();
  await page.getByText('E2E Secret').first().waitFor();
  assert.equal((await page.content()).includes('sk-e2e-ultra-secret'), false);
  ok('settings: credential never rendered in the UI');
  await page.screenshot({ path: 'docs/e2e/settings-providers.png', fullPage: true });

  // --- Settings → Brands (G11) ---
  await page.getByRole('button', { name: 'Brands', exact: true }).click();
  await page.getByRole('button', { name: 'Add brand' }).click();
  await page.getByLabel('Brand name').fill('E2E Brand');
  await page.getByLabel('Tone').selectOption('formal');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('E2E Brand').first().waitFor();
  await page.getByText('Saved to PostgreSQL').waitFor();
  ok('settings/brands: create a persistent brand configuration');
  await page.screenshot({ path: 'docs/e2e/settings-brands.png', fullPage: true });
  mock.close();

  // --- screenshots (desktop + mobile) ---
  mkdirSync('docs/e2e', { recursive: true });
  await page.screenshot({ path: 'docs/e2e/customer-chat.png', fullPage: true });
  await page.goto(`${BASE}/`);
  await page.locator('tbody tr', { hasText: awb }).click();
  await page.screenshot({ path: 'docs/e2e/ops-console.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.getByRole('heading', { name: /NDR Operations Console/ }).waitFor();
  await page.screenshot({ path: 'docs/e2e/ops-mobile.png', fullPage: true });
  ok('responsive render at 390px (mobile screenshot captured)');

  assert.deepEqual(pageErrors, [], `browser page errors: ${pageErrors.join('; ')}`);
  ok('no uncaught browser errors');
} catch (e) {
  failed = 1;
  console.error('E2E FAILED:', e);
  console.error('server log tail:', serverLog.split('\n').slice(-6).join('\n'));
} finally {
  await browser.close().catch(() => {});
  server.kill();
  if (mock) mock.close();
}
console.log(`\nBrowser E2E: ${passed.length} passed, ${failed} failed.`);
process.exitCode = failed ? 1 : 0;
