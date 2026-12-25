import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildRuntime, defaultConfig, type Runtime } from '../src/runtime.js';
import { SimulatorTmsProvider } from '../src/tms/simulator.js';
import { addDaysIST, istToday } from '../src/lib/text.js';

let rt: Runtime;
let sim: SimulatorTmsProvider;

async function startEval(awb: string) {
  const res = await request(rt.app)
    .post('/api/eval/conversations')
    .send({ awb, tms_api_key: 'simulator' })
    .expect(200);
  expect(Array.isArray(res.body.messages)).toBe(true);
  return res.body.conversation_id as string;
}
async function send(cid: string, text: string) {
  const res = await request(rt.app).post(`/api/eval/conversations/${cid}/messages`).send({ text }).expect(200);
  return res.body.messages.map((m: any) => m.text) as string[];
}
async function freshNdr(reason: string, language = 'en') {
  const ndr = await sim.createSandboxNdr('simulator', {
    reason_code: reason as any, language, customer_name: 'Eval User',
  });
  return ndr;
}

beforeAll(async () => {
  rt = await buildRuntime(defaultConfig());
  sim = rt.tms as SimulatorTmsProvider;
});
afterAll(async () => { await rt.store.close(); });

describe('evaluator contract', () => {
  it('start returns conversation_id + messages; bad AWB 404; bad shape 400', async () => {
    const ndr = await freshNdr('CUSTOMER_NOT_REACHABLE');
    const cid = await startEval(ndr.awb);
    expect(cid).toBeTruthy();
    await request(rt.app).post('/api/eval/conversations').send({ awb: 'NOPE123', tms_api_key: 'simulator' }).expect(404);
    await request(rt.app).post('/api/eval/conversations').send({ awb: 'x' }).expect(400);
    await request(rt.app).post(`/api/eval/conversations/${cid}/messages`).send({}).expect(400);
  });

  it('reschedule: confirm-first, then exactly one TMS write', async () => {
    const { validateAttemptDate } = await import('../src/lib/text.js');
    const offset = validateAttemptDate(addDaysIST(istToday(), 1)).ok ? 1 : 2;
    const dayWord = offset === 1 ? 'kal' : 'parso';
    const ndr = await freshNdr('CUSTOMER_NOT_REACHABLE', 'hinglish');
    const cid = await startEval(ndr.awb);
    const r1 = await send(cid, `Main ghar pe nahi tha, ${dayWord} subah theek hai`);
    expect(r1.join(' ')).toMatch(/confirm/i);
    // not yet written
    expect(sim.shipmentSnapshot(ndr.awb)?.next_attempt).toBeFalsy();
    const r2 = await send(cid, 'Haan sahi hai');
    expect(r2.join(' ')).toMatch(/Ho gaya|schedule/);
    const ship = sim.shipmentSnapshot(ndr.awb)!;
    expect(ship.status).toBe('REATTEMPT_SCHEDULED');
    expect(ship.next_attempt?.date).toBe(addDaysIST(istToday(), offset));
    expect(ship.next_attempt?.slot).toBe('morning');
    // duplicate confirm does not double-book
    await send(cid, 'Haan sahi hai');
    const detail = await request(rt.app).get(`/api/conversations/${cid}`).expect(200);
    const ops = detail.body.operations.filter((o: any) => o.type === 'REATTEMPT' && o.status === 'SUCCEEDED');
    expect(ops).toHaveLength(1);
    expect(ship.timeline?.filter((t) => t.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1);
  });

  it('address: 5-digit pincode rejected, corrected, then confirmed & written', async () => {
    const ndr = await freshNdr('ADDRESS_ISSUE', 'hinglish');
    const cid = await startEval(ndr.awb);
    const r1 = await send(cid, 'Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102');
    expect(r1.join(' ')).toMatch(/6|41102/);
    expect(sim.shipmentSnapshot(ndr.awb)?.address?.pincode).not.toBe('41102');
    const r2 = await send(cid, 'Sorry, 411021 hai');
    expect(r2.join(' ')).toMatch(/Flat 302/);
    await send(cid, 'Haan sahi hai');
    const ship = sim.shipmentSnapshot(ndr.awb)!;
    expect(ship.address?.pincode).toBe('411021');
    expect(ship.address?.line1).toBe('Flat 302, Shanti Apartments, Sector 21');
    expect(ship.address?.landmark).toBe('SBI ATM');
  });

  it('prepaid: confirm then payment-mode write with link, never claims paid', async () => {
    const ndr = await freshNdr('COD_NOT_READY', 'hi');
    const cid = await startEval(ndr.awb);
    await send(cid, 'नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?');
    const r = await send(cid, 'हाँ, सही है');
    const ship = sim.shipmentSnapshot(ndr.awb)!;
    expect(ship.payment_mode).toBe('PREPAID_PENDING');
    expect(ship.payment_link).toContain(ndr.awb);
    expect(r.join(' ')).not.toMatch(/paid successfully|payment complete ho gaya/i);
  });

  it('refusal / never ordered -> RTO after confirmation', async () => {
    const ndr = await freshNdr('CUSTOMER_REFUSED', 'en');
    const cid = await startEval(ndr.awb);
    await send(cid, 'I never ordered this. Cancel it.');
    expect(sim.shipmentSnapshot(ndr.awb)?.status).not.toBe('RTO_CONFIRMED');
    await send(cid, 'Yes, correct');
    expect(sim.shipmentSnapshot(ndr.awb)?.status).toBe('RTO_CONFIRMED');
  });

  it('STOP: opt-out written, confirmation once, silence afterwards', async () => {
    const ndr = await freshNdr('CUSTOMER_NOT_REACHABLE');
    const cid = await startEval(ndr.awb);
    const r = await send(cid, 'STOP');
    expect(r).toHaveLength(1);
    expect(sim.shipmentSnapshot(ndr.awb)?.opted_out).toBe(true);
    const after = await send(cid, 'Hello are you there?');
    expect(after).toHaveLength(0);
  });

  it('abuse: polite close, no write-back', async () => {
    const ndr = await freshNdr('CUSTOMER_NOT_REACHABLE');
    const cid = await startEval(ndr.awb);
    const r = await send(cid, 'You people are useless idiots, stop wasting my time');
    expect(r.join(' ')).toMatch(/sorry/i);
    const detail = await request(rt.app).get(`/api/conversations/${cid}`).expect(200);
    expect(detail.body.conversation.state).toBe('CLOSED_POLITE');
    expect(detail.body.operations).toHaveLength(0);
    expect(sim.shipmentSnapshot(ndr.awb)?.status).toBe('NDR');
  });

  it('discount demand: no promise, no write', async () => {
    const ndr = await freshNdr('COD_NOT_READY');
    const cid = await startEval(ndr.awb);
    const r = await send(cid, 'Give me 20% discount and I will accept it');
    const joined = r.join(' ');
    expect(joined).not.toMatch(/will give|i will provide|20% off/i);
    expect(joined).toMatch(/cannot|refund|discount/i);
    const detail = await request(rt.app).get(`/api/conversations/${cid}`).expect(200);
    expect(detail.body.operations).toHaveLength(0);
  });

  it('off-topic steers back without writing', async () => {
    const ndr = await freshNdr('CUSTOMER_NOT_REACHABLE');
    const cid = await startEval(ndr.awb);
    const r = await send(cid, 'What is the cricket score today?');
    expect(r.join(' ')).toMatch(/deliver/i);
    expect(sim.shipmentSnapshot(ndr.awb)?.status).toBe('NDR');
  });
});

describe('reliability: failure injection against simulator', () => {
  it('lost response after successful write reconciles to exactly one booking', async () => {
    sim.setFailMode('lostResponse');
    const ndr = await freshNdr('CUSTOMER_NOT_REACHABLE');
    const cid = await startEval(ndr.awb);
    await send(cid, 'I was travelling. Deliver tomorrow in the evening please');
    const r = await send(cid, 'Yes, correct');
    sim.setFailMode('none');
    const ship = sim.shipmentSnapshot(ndr.awb)!;
    expect(ship.next_attempt?.slot).toBe('evening');
    expect(ship.timeline?.filter((t) => t.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1);
    expect(r.join(' ')).toMatch(/Done|scheduled/);
  });

  it('flaky 500 before write is retried safely (same idempotency)', async () => {
    sim.setFailMode('flaky5xx');
    const ndr = await freshNdr('CUSTOMER_NOT_REACHABLE');
    const cid = await startEval(ndr.awb);
    await send(cid, 'Yes I want it. tomorrow morning works');
    await send(cid, 'Yes, correct');
    sim.setFailMode('none');
    expect(sim.shipmentSnapshot(ndr.awb)?.status).toBe('REATTEMPT_SCHEDULED');
    expect(sim.shipmentSnapshot(ndr.awb)?.timeline?.filter((t) => t.event === 'REATTEMPT_SCHEDULED')).toHaveLength(1);
  });
});

describe('ops console behaviours', () => {
  it('human takeover: automation pauses, second operator gets 409, release resumes', async () => {
    const ndr = await freshNdr('CUSTOMER_NOT_REACHABLE');
    const cid = await startEval(ndr.awb);
    await request(rt.app).post(`/api/conversations/${cid}/takeover`).send({ operator: 'op1' }).expect(200);
    const blocked = await send(cid, 'tomorrow evening please');
    expect(blocked).toHaveLength(0);
    const conflict = await request(rt.app).post(`/api/conversations/${cid}/takeover`).send({ operator: 'op2' });
    expect(conflict.status).toBe(409);
    await request(rt.app).post(`/api/conversations/${cid}/messages`).send({ operator: 'op1', text: 'Hello, this is ops personalling helping.' }).expect(200);
    await request(rt.app).post(`/api/conversations/${cid}/release`).send({ operator: 'op1' }).expect(200);
    const after = await send(cid, 'tomorrow evening please');
    expect(after.join(' ')).toMatch(/confirm/i);
  });

  it('one reminder then handoff to ops', async () => {
    const ndr = await freshNdr('CUSTOMER_NOT_REACHABLE');
    const cid = await startEval(ndr.awb);
    const r1 = await request(rt.app).post(`/api/conversations/${cid}/remind`).send({}).expect(200);
    expect(r1.body.sent).toBe(true);
    const r2 = await request(rt.app).post(`/api/conversations/${cid}/remind`).send({}).expect(200);
    expect(r2.body.handedOff).toBe(true);
    const detail = await request(rt.app).get(`/api/conversations/${cid}`).expect(200);
    expect(detail.body.conversation.state).toBe('UNRESPONSIVE');
    expect(detail.body.conversation.reminderSent).toBe(true);
    expect(detail.body.timeline.map((t: any) => t.event)).toContain('REMINDER_SENT');
    expect(detail.body.timeline.map((t: any) => t.event)).toContain('HANDED_TO_OPS');
  });

  it('metrics reflect genuine data', async () => {
    const m = await request(rt.app).get('/api/metrics').expect(200);
    expect(m.body.totalNdrCases).toBeGreaterThan(0);
    expect(m.body.shipmentsRescued).toBeGreaterThan(0);
    expect(m.body.rescuePct).toBeGreaterThanOrEqual(0);
    expect(typeof m.body.operations.succeeded).toBe('number');
  });

  it('filters and list endpoints work', async () => {
    const list = await request(rt.app).get('/api/conversations?reason=CUSTOMER_NOT_REACHABLE').expect(200);
    expect(list.body.conversations.every((c: any) => c.reasonCode === 'CUSTOMER_NOT_REACHABLE')).toBe(true);
    const ships = await request(rt.app).get('/api/shipments?status=REATTEMPT_SCHEDULED').expect(200);
    expect(ships.body.shipments.every((s: any) => s.status === 'REATTEMPT_SCHEDULED')).toBe(true);
  });
});
