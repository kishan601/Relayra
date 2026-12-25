import type { NdrEvent, ReasonCode, ShipmentInfo } from '../types.js';
import { TmsError, assertValidPinServiceable, assertValidReattempt, type TmsProvider } from './client.js';
import { randomUUID } from 'node:crypto';

export type FailMode = 'none' | 'flaky5xx' | 'lostResponse' | 'rateLimitOnce';

interface SimRecord {
  ndr: NdrEvent;
  shipment: ShipmentInfo;
  closed: boolean;
}

const BRANDS = ['Wakefit', 'Plum', 'boAt', 'Bewakoof', 'Mamaearth', 'Snitch', 'Sugar Cosmetics', 'Lenskart Lite'];
const NAMES = ['Kavya Sharma', 'Arjun Mehta', 'Priya Nair', 'Rahul Verma', 'Divya Krishnan', 'Amit Patel', 'Sneha Reddy', 'Vikram Singh'];
const CITIES: [string, string, string][] = [
  ['108, Civil Lines', 'Mumbai', '400013'],
  ['332, Gandhi Nagar', 'Delhi', '110033'],
  ['45, MG Road', 'Bengaluru', '560038'],
  ['7, Anna Nagar', 'Chennai', '600020'],
  ['12, Hazratganj', 'Lucknow', '226010'],
  ['9, Sector 21', 'Pune', '411021'],
];

/** Pincodes the (simulated) TMS serves — mirrors the live sandbox allowlist behaviour. */
export const SERVICEABLE_PINS = new Set([
  '560038', '226010', '411021', '110016', '600020', '400021', '500032', '800012', '641012',
  '400013', '110033', '110001', '400001', '560001', '600001', '411001', '226001', '800001',
  '641001', '500001', '302021', '201301', '110017', '400050', '560034',
]);

const REMARKS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Phone switched off, no answer at door',
  ADDRESS_ISSUE: 'Address incomplete, house number missing',
  FUTURE_DELIVERY_REQUESTED: 'Customer requested future delivery',
  CUSTOMER_REFUSED: 'Customer refused delivery at door',
  COD_NOT_READY: 'Customer not ready with cash payment',
};

/**
 * Local TMS simulator implementing the same provider interface as the competition TMS.
 * Supports failure injection: flaky 5xx (pre-write), lost response (post-write),
 * and single 429 — used to prove idempotency/reconciliation behaviour in tests.
 * It never replaces the competition provider during evaluation.
 */
export class SimulatorTmsProvider implements TmsProvider {
  kind = 'simulator' as const;
  failMode: FailMode = 'none';
  private records = new Map<string, SimRecord>();
  private idem = new Map<string, ShipmentInfo>();
  private counter = 0;
  private flakyUsed = false;
  private lostUsed = false;
  private rateUsed = false;

  constructor() {
    // seed a handful of open NDRs so the ops console/demo works out of the box
    const reasons: ReasonCode[] = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
    for (let i = 0; i < 12; i++) {
      this.seed(reasons[i % reasons.length], i);
    }
  }

  setFailMode(mode: FailMode): void {
    this.failMode = mode;
    this.flakyUsed = false; this.lostUsed = false; this.rateUsed = false;
  }

  private seed(reason: ReasonCode, i: number): NdrEvent {
    const n = ++this.counter;
    const awb = `DLVSIM${String(100000 + n)}`;
    const [line1, city, pin] = CITIES[i % CITIES.length];
    const ndr: NdrEvent = {
      ndr_id: `NDRSIM${10005 + n}`,
      awb,
      brand: BRANDS[i % BRANDS.length],
      reason_code: reason,
      courier_remark: REMARKS[reason],
      attempt_no: 1,
      attempted_at: new Date(Date.now() - i * 3600_000).toISOString(),
      payment_mode: 'COD',
      cod_amount: 399 + (i % 5) * 150,
      customer: { name: NAMES[i % NAMES.length], phone: `98${10000000 + n}`, preferred_language: [null, 'en', 'hi', 'ta'][i % 4] as string | null },
      address: { line1, city, pincode: pin },
      items: [{ sku: `SKU${8000 + n}`, name: 'Kurta', qty: 1 }],
    };
    const shipment: ShipmentInfo = {
      awb, brand: ndr.brand, status: 'NDR', payment_mode: 'COD', cod_amount: ndr.cod_amount,
      address: { ...ndr.address }, next_attempt: null, opted_out: false, payment_link: null,
      timeline: [{ at: ndr.attempted_at!, event: 'DELIVERY_FAILED', detail: reason }],
    };
    this.records.set(awb, { ndr, shipment, closed: false });
    return ndr;
  }

  private maybeFail(isWrite: boolean, applied?: () => void): void {
    if (isWrite && this.failMode === 'flaky5xx' && !this.flakyUsed) {
      this.flakyUsed = true;
      throw new TmsError('TMS 500 (simulated flaky)', { status: 500, ambiguous: isWrite });
    }
    if (this.failMode === 'rateLimitOnce' && !this.rateUsed) {
      this.rateUsed = true;
      throw new TmsError('TMS 429 (simulated)', { status: 429, ambiguous: isWrite });
    }
    if (isWrite && this.failMode === 'lostResponse' && !this.lostUsed) {
      this.lostUsed = true;
      applied?.();
      throw new TmsError('TMS timeout after write (simulated lost response)', { ambiguous: true });
    }
  }

  private get(awb: string): SimRecord {
    const r = this.records.get(awb);
    if (!r) throw new TmsError('TMS 404: shipment not found', { status: 404 });
    return r;
  }

  private deduped(idemKey: string): ShipmentInfo | null {
    if (!idemKey) return null;
    const prev = this.idem.get(idemKey);
    return prev ? structuredClone(prev) : null;
  }

  private finish(rec: SimRecord, awb: string, idemKey: string, event: string, detail: string): ShipmentInfo {
    rec.shipment.timeline = rec.shipment.timeline || [];
    rec.shipment.timeline.push({ at: new Date().toISOString(), event, detail });
    const copy = structuredClone(rec.shipment);
    if (idemKey) this.idem.set(idemKey, structuredClone(copy));
    void awb;
    return copy;
  }

  async getNdrByAwb(_key: string, awb: string): Promise<NdrEvent | null> {
    this.maybeFail(false);
    const r = this.records.get(awb);
    return r ? structuredClone({ ...r.ndr, status: r.closed ? 'closed' : 'open' }) : null;
  }

  async listNdr(_key: string, opts: { status?: string; page: number; perPage: number }) {
    this.maybeFail(false);
    const all = [...this.records.values()]
      .filter((r) => (opts.status === 'closed' ? r.closed : opts.status === 'open' ? !r.closed : true))
      .map((r) => structuredClone({ ...r.ndr, status: r.closed ? 'closed' : 'open' }));
    const start = (opts.page - 1) * opts.perPage;
    const data = all.slice(start, start + opts.perPage);
    return { data, total: all.length, nextPage: start + opts.perPage < all.length ? opts.page + 1 : null };
  }

  async getShipment(_key: string, awb: string): Promise<ShipmentInfo> {
    this.maybeFail(false);
    return structuredClone(this.get(awb).shipment);
  }

  async pincode(_key: string, pin: string) {
    const valid = /^[1-9][0-9]{5}$/.test(pin);
    return { valid, serviceable: valid && SERVICEABLE_PINS.has(pin) };
  }

  async reattempt(_key: string, awb: string, body: { date: string; slot: string; note?: string }, idemKey: string): Promise<ShipmentInfo> {
    const prev = this.deduped(idemKey); if (prev) return prev;
    assertValidReattempt(body.date, body.slot);
    const rec = this.get(awb);
    const apply = () => {
      rec.shipment.status = 'REATTEMPT_SCHEDULED';
      rec.shipment.next_attempt = { date: body.date, slot: body.slot };
      return this.finish(rec, awb, idemKey, 'REATTEMPT_SCHEDULED', `${body.date} ${body.slot}: ${body.note || ''}`);
    };
    this.maybeFail(true, apply);
    if (this.failMode === 'lostResponse' && this.lostUsed) {
      // maybeFail already applied + threw above; unreachable
    }
    return apply();
  }

  async updateAddress(_key: string, awb: string, body: { line1: string; landmark?: string; city?: string; pincode: string }, idemKey: string): Promise<ShipmentInfo> {
    const prev = this.deduped(idemKey); if (prev) return prev;
    const svc = await this.pincode(_key, body.pincode);
    assertValidPinServiceable(body.pincode, svc.serviceable);
    const rec = this.get(awb);
    const apply = () => {
      rec.shipment.address = { line1: body.line1, landmark: body.landmark, city: body.city, pincode: body.pincode };
      return this.finish(rec, awb, idemKey, 'ADDRESS_UPDATED', `${body.line1} ${body.pincode}`);
    };
    this.maybeFail(true, apply);
    return apply();
  }

  async setPaymentMode(_key: string, awb: string, body: { mode: 'prepaid' }, idemKey: string): Promise<ShipmentInfo> {
    const prev = this.deduped(idemKey); if (prev) return prev;
    const rec = this.get(awb);
    const link = `https://pay.dellivery.example/${awb}`;
    const apply = () => {
      rec.shipment.payment_mode = 'PREPAID_PENDING';
      rec.shipment.payment_link = link;
      return this.finish(rec, awb, idemKey, 'PAYMENT_LINK_SENT', link);
    };
    this.maybeFail(true, apply);
    return apply();
  }

  async confirmRto(_key: string, awb: string, body: { reason: string }, idemKey: string): Promise<ShipmentInfo> {
    const prev = this.deduped(idemKey); if (prev) return prev;
    const rec = this.get(awb);
    const apply = () => {
      rec.shipment.status = 'RTO_CONFIRMED';
      rec.closed = true;
      return this.finish(rec, awb, idemKey, 'RTO_CONFIRMED', body.reason);
    };
    this.maybeFail(true, apply);
    return apply();
  }

  async optOut(_key: string, awb: string, idemKey: string): Promise<ShipmentInfo> {
    const prev = this.deduped(idemKey); if (prev) return prev;
    const rec = this.get(awb);
    const apply = () => {
      rec.shipment.opted_out = true;
      return this.finish(rec, awb, idemKey, 'OPTED_OUT', 'customer STOP');
    };
    this.maybeFail(true, apply);
    return apply();
  }

  async createSandboxNdr(_key: string, body: { reason_code: ReasonCode; language?: string; customer_name?: string }): Promise<NdrEvent> {
    const ndr = this.seed(body.reason_code, this.counter);
    if (body.language) {
      const rec = this.records.get(ndr.awb)!;
      rec.ndr.customer = { ...rec.ndr.customer, preferred_language: body.language };
    }
    if (body.customer_name) {
      const rec = this.records.get(ndr.awb)!;
      rec.ndr.customer = { ...rec.ndr.customer, name: body.customer_name };
    }
    return structuredClone(ndr);
  }

  async registerWebhook(_key: string, _url: string): Promise<unknown> {
    return { ok: true, simulated: true };
  }

  /** test/diagnostic helper */
  shipmentSnapshot(awb: string): ShipmentInfo | undefined {
    const r = this.records.get(awb);
    return r ? structuredClone(r.shipment) : undefined;
  }
}
