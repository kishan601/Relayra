/**
 * Browser-level performance measurement of the ops console / conversation views.
 * Uses Playwright Chromium against the real backend. If DATABASE_URL is set the
 * backend uses that database (Neon); otherwise the in-memory store (clearly labelled).
 * Records: scenario durations, per-API request durations, request counts and duplicates.
 * Usage: node scripts/frontend-perf.mjs [--label before|after]
 * Requires client/dist (npm run e2e:build).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = Number(process.env.PERF_PORT || 8796);
const BASE = `http://localhost:${PORT}`;
const label = (process.argv.find((a) => a.startsWith('--label=')) || '--label=run').split('=')[1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!existsSync('client/dist/index.html')) { console.error('client/dist missing - run: npm run e2e:build'); process.exit(2); }

const server = spawn(process.execPath, ['dist/index.js'], {
  env: { ...process.env, PORT: String(PORT), TMS_PROVIDER: 'simulator', LLM_PROVIDER: 'deterministic', ENABLE_EVAL_API: 'true' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

async function waitHealth() {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return await r.json(); } catch {}
    await sleep(250);
  }
  throw new Error(`server not healthy\n${serverLog}`);
}

const metrics = {};
const browser = await chromium.launch();
try {
  const health = await waitHealth();
  metrics.store = health.storeKind;
  const page = await browser.newPage({ viewport: { width: 1360, height: 950 } });

  let apiRequests = [];
  let apiResponses = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) apiRequests.push({ url: r.url().replace(BASE, ''), at: Date.now() }); });
  page.on('response', (r) => {
    if (!r.url().includes('/api/')) return;
    apiResponses.push({ url: r.url().replace(BASE, ''), status: r.status(), size: Number(r.headers()['content-length'] || 0) });
  });
  const apiTimings = [];
  page.on('requestfinished', async (r) => {
    if (!r.url().includes('/api/')) return;
    const t = r.timing();
    apiTimings.push({ url: r.url().replace(BASE, ''), totalMs: Math.round(t.responseEnd) });
  });

  const measure = async (name, fn) => {
    apiRequests = [];
    apiResponses = [];
    const t0 = Date.now();
    await fn();
    const ms = Date.now() - t0;
    const urls = apiRequests.map((r) => r.url);
    const dupes = urls.length - new Set(urls).size;
    metrics[name] = { ms, apiRequests: urls.length, duplicates: dupes, urls, responses: apiResponses };
    const sizes = apiResponses.map((r) => `${r.size}B`).join(',');
    console.log(`${name.padEnd(30)} ${String(ms).padStart(6)} ms  api=${urls.length} dup=${dupes} sizes=[${sizes}]  ${urls.slice(0, 4).join(' | ')}`);
    return ms;
  };

  await measure('initial-load', async () => {
    await page.goto(`${BASE}/`);
    await page.getByRole('heading', { name: /NDR Operations Console/ }).waitFor();
  });
  await measure('conversation-list', async () => {
    await page.locator('tbody tr td.font-mono').first().waitFor();
  });
  const rows = page.locator('tbody tr').filter({ has: page.locator('td.font-mono') });
  await measure('open-first-conversation', async () => {
    await rows.first().click();
    await page.locator('h3.font-mono').first().waitFor();
  });
  await measure('switch-conversation', async () => {
    const heading = page.locator('h3.font-mono').first();
    const before = await heading.innerText();
    await rows.nth(1).click();
    await page.waitForFunction((prev) => document.querySelector('h3.font-mono')?.textContent !== prev, before);
  });
  await measure('conversation-list-warm', async () => {
    await page.getByRole('button', { name: 'Refresh' }).click();
    await page.waitForTimeout(100);
    await page.locator('tbody tr td.font-mono').first().waitFor();
  });
  await measure('navigate-away-and-back', async () => {
    await page.getByRole('button', { name: 'Customer Chat', exact: true }).click();
    await page.getByRole('heading', { name: /Customer chat/ }).waitFor();
    await page.getByRole('button', { name: 'Ops Console' }).click();
    await page.getByRole('heading', { name: /NDR Operations Console/ }).waitFor();
  });
  await measure('refresh-application', async () => {
    await page.reload();
    await page.getByRole('heading', { name: /NDR Operations Console/ }).waitFor();
    await page.locator('tbody tr').first().waitFor();
  });

  await sleep(10500); // let one 10s polling interval fire to count background duplicates
  const idle = apiRequests.map((r) => r.url);
  metrics.idlePolling = { windowMs: 10500, apiRequests: idle.length, urls: idle };
  console.log('idle 10.5s polling'.padEnd(34), ' '.repeat(6), '     api=' + idle.length + '  ' + idle.slice(0, 6).join(' | '));

  metrics.apiTimings = apiTimings
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, 15);
  console.log('\nslowest API requests:');
  for (const t of metrics.apiTimings) console.log(`  ${String(t.totalMs).padStart(6)} ms  ${t.url}`);
} catch (e) {
  console.error('PERF ERROR', e);
  console.error('server log tail:', serverLog.split('\n').filter((l) => l && !/SECURITY WARNING|libpq|verify-full|uselibpq|postgresql\.org|trace-warnings|prepare|^To |^If /.test(l)).slice(-8).join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  server.kill();
  mkdirSync('docs/perf', { recursive: true });
  writeFileSync(`docs/perf/${label}.json`, JSON.stringify(metrics, null, 2));
  console.log(`\nwrote docs/perf/${label}.json (store=${metrics.store})`);
}
