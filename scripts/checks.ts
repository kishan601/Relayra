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

  // reattempt confirm-first + idempotent
  {
    const ndr = await fresh('CUSTOMER_NOT_REACHABLE', 'hinglish');
    const cid = await start(ndr.awb);
    const r1 = await send(cid, 'Main ghar pe nahi tha, parso subah theek hai');
    assert.match(r1.join(' '), /confirm/i);
    assert.equal(sim.shipmentSnapshot(ndr.awb)?.next_attempt, null);
    await send(cid, 'Haan sahi hai');
    const ship = sim.shipmentSnapshot(ndr.awb)!;
    assert.equal(ship.next_attempt?.date, addDaysIST(istToday(), 2));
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
    ok('metrics genuine');
  }

  console.log(`\nAll ${passed} checks passed.`);
  await rt.store.close();
}

main().catch((e) => { console.error('CHECK FAILED', e); process.exit(1); });
