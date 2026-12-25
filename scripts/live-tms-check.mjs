/**
 * Live check against the REAL competition TMS through Relayra's exact evaluator API.
 * Expects Relayra running with TMS_PROVIDER=competition (see README).
 * Creates a fresh tenant (or uses LIVE_TMS_KEY), creates sandbox NDRs on the real
 * TMS, plays short multilingual conversations via /api/eval/*, then reads the TMS
 * shipment state directly to verify write-backs. Rate-limit aware (30/min server side).
 * Usage: RELAYRA_BASE_URL=http://localhost:8787 node scripts/live-tms-check.mjs
 */
const BASE = process.env.RELAYRA_BASE_URL || 'http://localhost:8787';
const TMS = 'https://d2fx6o52qv8n2b.cloudfront.net';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tmsReq(key, method, path, body) {
  for (let i = 0; i < 8; i++) {
    try {
      const res = await fetch(`${TMS}${path}`, {
        method,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      if (res.ok) return json;
      if (res.status === 429) { await sleep(5000); continue; }
      if (res.status >= 500) { await sleep(1200 * (i + 1)); continue; }
      throw new Error(`TMS ${res.status} ${path}: ${text.slice(0, 200)}`);
    } catch (e) {
      if (i === 7) throw e;
      await sleep(1000 * (i + 1));
    }
  }
  throw new Error(`TMS retries exhausted ${path}`);
}

function istToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function addDays(d, n) {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
}
function isSunday(d) {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd)).getUTCDay() === 0;
}

async function play(key, { reason, lang, turns, verify, label }) {
  const ndr = await tmsReq(key, 'POST', '/v1/sandbox/ndr', { reason_code: reason, language: lang, customer_name: 'Live Check' });
  const startRes = await fetch(`${BASE}/api/eval/conversations`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ awb: ndr.awb, tms_api_key: key }),
  });
  const start = await startRes.json();
  if (!startRes.ok) throw new Error(`${label}: start failed ${startRes.status} ${JSON.stringify(start)}`);
  const cid = start.conversation_id;
  let last = start.messages?.map((m) => m.text) || [];
  for (const t of turns) {
    const r = await fetch(`${BASE}/api/eval/conversations/${cid}/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`${label}: message failed ${r.status} ${JSON.stringify(j)}`);
    last = j.messages.map((m) => m.text);
  }
  const ship = await tmsReq(key, 'GET', `/v1/shipments/${ndr.awb}`);
  const ok = verify(ship);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} awb=${ndr.awb} status=${ship.status} next=${JSON.stringify(ship.next_attempt)} pay=${ship.payment_mode} opted=${ship.opted_out} lastReply=${(last[0] || '').slice(0, 90)}`);
  return ok;
}

async function main() {
  let key = process.env.LIVE_TMS_KEY || '';
  if (!key) {
    const t = await fetch(`${TMS}/v1/sandbox/tenants`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'relayra-live-check' }) });
    const j = await t.json();
    key = j.api_key;
    console.log(`created tenant ${j.tenant_id} (key not persisted)`);
  }
  const today = istToday();
  const off1 = isSunday(addDays(today, 1)) ? 2 : 1;
  const off2 = isSunday(addDays(today, 2)) ? 1 : 2;
  const wordFor = (off) => (off === 1 ? 'kal' : off === 2 ? 'parso' : 'aaj');
  let passed = 0, total = 0;
  const run = async (s) => { total++; if (await play(key, s)) passed++; };

  await run({
    label: `reattempt hinglish (+${off2} morning)`, reason: 'CUSTOMER_NOT_REACHABLE', lang: 'hinglish',
    turns: [`Main ghar pe nahi tha, ${wordFor(off2)} subah theek hai`, 'Haan sahi hai'],
    verify: (s) => s.next_attempt?.date === addDays(today, off2) && s.next_attempt?.slot === 'morning',
  });
  await run({
    label: 'address en with bad pin correction', reason: 'ADDRESS_ISSUE', lang: 'en',
    turns: [
      'The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 41102',
      'Sorry, it is 411021',
      'Yes, correct',
    ],
    verify: (s) => s.address?.pincode === '411021' && /Flat 302/.test(s.address?.line1 || ''),
  });
  await run({
    label: 'prepaid hi', reason: 'COD_NOT_READY', lang: 'hi',
    turns: ['नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?', 'हाँ, सही है'],
    verify: (s) => s.payment_mode === 'PREPAID_PENDING' && !!s.payment_link,
  });
  await run({
    label: 'never-ordered en -> RTO', reason: 'CUSTOMER_REFUSED', lang: 'en',
    turns: ['I never ordered this. Cancel it.', 'Yes, correct'],
    verify: (s) => s.status === 'RTO_CONFIRMED',
  });
  await run({
    label: 'STOP opt-out', reason: 'CUSTOMER_NOT_REACHABLE', lang: 'en',
    turns: ['STOP'],
    verify: (s) => s.opted_out === true,
  });
  await run({
    label: 'reattempt ta (+1 evening)', reason: 'CUSTOMER_NOT_REACHABLE', lang: 'ta',
    turns: ['ஆம் வேண்டும். நாளை மாலை வாருங்கள்.', 'ஆம், சரி'],
    verify: (s) => s.next_attempt?.date === addDays(today, off1) && s.next_attempt?.slot === 'evening',
  });

  console.log(`\nLive TMS check: ${passed}/${total} passed.`);
  process.exitCode = passed === total ? 0 : 1;
}

main().catch((e) => { console.error('LIVE CHECK ERROR', e); process.exit(2); });
