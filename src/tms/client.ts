import type { NdrEvent, ReasonCode, ShipmentInfo } from '../types.js';
import { validateAttemptDate, istToday, isSixDigitPin } from '../lib/text.js';

export class TmsError extends Error {
  status?: number;
  ambiguous = false; // write may have been applied but response lost
  constructor(message: string, opts?: { status?: number; ambiguous?: boolean }) {
    super(message);
    this.name = 'TmsError';
    this.status = opts?.status;
    this.ambiguous = !!opts?.ambiguous;
  }
}

export interface TmsProvider {
  kind: 'competition' | 'simulator';
  getNdrByAwb(key: string, awb: string): Promise<NdrEvent | null>;
  listNdr(key: string, opts: { status?: string; page: number; perPage: number }): Promise<{ data: NdrEvent[]; total: number; nextPage: number | null }>;
  getShipment(key: string, awb: string): Promise<ShipmentInfo>;
  pincode(key: string, pin: string): Promise<{ valid: boolean; serviceable: boolean }>;
  reattempt(key: string, awb: string, body: { date: string; slot: string; note?: string }, idemKey: string): Promise<ShipmentInfo>;
  updateAddress(key: string, awb: string, body: { line1: string; landmark?: string; city?: string; pincode: string }, idemKey: string): Promise<ShipmentInfo>;
  setPaymentMode(key: string, awb: string, body: { mode: 'prepaid' }, idemKey: string): Promise<ShipmentInfo>;
  confirmRto(key: string, awb: string, body: { reason: string }, idemKey: string): Promise<ShipmentInfo>;
  optOut(key: string, awb: string, idemKey: string): Promise<ShipmentInfo>;
  createSandboxNdr(key: string, body: { reason_code: ReasonCode; language?: string; customer_name?: string }): Promise<NdrEvent>;
  registerWebhook(key: string, url: string): Promise<unknown>;
}

/* ---------------- rate limiter: token bucket per API key (30/min documented) ---------------- */
class TokenBucket {
  private buckets = new Map<string, { tokens: number; updated: number }>();
  constructor(private capacity = 28, private perSecond = 0.5) {}
  async acquire(keyId: string): Promise<void> {
    const now = Date.now();
    const id = keyId || 'anon';
    let b = this.buckets.get(id);
    if (!b) { b = { tokens: this.capacity, updated: now }; this.buckets.set(id, b); }
    const refill = ((now - b.updated) / 1000) * this.perSecond;
    b.tokens = Math.min(this.capacity, b.tokens + refill);
    b.updated = now;
    if (b.tokens >= 1) { b.tokens -= 1; return; }
    const waitMs = Math.ceil(((1 - b.tokens) / this.perSecond) * 1000);
    await sleep(Math.min(waitMs, 10000));
    return this.acquire(keyId);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function backoff(attempt: number): number {
  const base = Math.min(4000, 300 * Math.pow(2, attempt));
  return base + Math.random() * 250;
}

/* ---------------- Competition TMS provider ---------------- */
export class CompetitionTmsProvider implements TmsProvider {
  kind = 'competition' as const;
  private limiter = new TokenBucket();
  constructor(private baseUrl: string, private timeoutMs = 10000) {}

  private async request(
    key: string, method: string, path: string,
    opts: { body?: unknown; idemKey?: string; isWrite?: boolean; maxAttempts?: number } = {},
  ): Promise<any> {
    if (!key) throw new TmsError('Missing TMS API key', { status: 401 });
    const maxAttempts = opts.maxAttempts ?? (opts.isWrite ? 3 : 5);
    let lastErr: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await this.limiter.acquire(key.slice(-8));
      const headers: Record<string, string> = {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
      };
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      if (opts.idemKey) headers['Idempotency-Key'] = opts.idemKey;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
      try {
        const res = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        const text = await res.text();
        let json: any = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        if (res.ok) return json;
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('retry-after') || '2');
          lastErr = new TmsError(`TMS rate limited (429)`, { status: 429, ambiguous: !!opts.isWrite });
          if (attempt < maxAttempts - 1) { await sleep(Math.min(Math.max(retryAfter * 1000, 1000), 15000)); continue; }
          throw lastErr;
        }
        if (res.status >= 500) {
          lastErr = new TmsError(`TMS server error ${res.status}`, { status: res.status, ambiguous: !!opts.isWrite });
          if (attempt < maxAttempts - 1) { await sleep(backoff(attempt)); continue; }
          throw lastErr;
        }
        // 4xx (401/404/422...) — not retryable
        const detail = json?.detail || json?.message || json?.error || text?.slice(0, 200) || `HTTP ${res.status}`;
        throw new TmsError(`TMS ${res.status}: ${detail}`, { status: res.status });
      } catch (e) {
        clearTimeout(timer);
        if (e instanceof TmsError) throw e;
        // network error / abort / timeout: for writes the outcome is UNKNOWN
        lastErr = new TmsError(`TMS network/timeout: ${(e as Error)?.message || 'failed'}`, { ambiguous: !!opts.isWrite });
        if (attempt < maxAttempts - 1) { await sleep(backoff(attempt)); continue; }
        throw lastErr;
      }
    }
    throw lastErr instanceof Error ? lastErr : new TmsError('TMS request failed', { ambiguous: !!opts.isWrite });
  }

  async getNdrByAwb(key: string, awb: string): Promise<NdrEvent | null> {
    const r = await this.request(key, 'GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    const arr = r?.data || r?.ndr_events || [];
    return arr[0] || null;
  }

  async listNdr(key: string, opts: { status?: string; page: number; perPage: number }) {
    const params = new URLSearchParams({ page: String(opts.page), per_page: String(opts.perPage) });
    if (opts.status) params.set('status', opts.status);
    const r = await this.request(key, 'GET', `/v1/ndr?${params.toString()}`);
    return { data: (r.data || []) as NdrEvent[], total: Number(r.total ?? 0), nextPage: (r.next_page ?? null) as number | null };
  }

  async getShipment(key: string, awb: string): Promise<ShipmentInfo> {
    return this.request(key, 'GET', `/v1/shipments/${encodeURIComponent(awb)}`);
  }

  async pincode(key: string, pin: string): Promise<{ valid: boolean; serviceable: boolean }> {
    const r = await this.request(key, 'GET', `/v1/pincodes/${encodeURIComponent(pin)}`);
    return { valid: !!r.valid, serviceable: !!r.serviceable };
  }

  async reattempt(key: string, awb: string, body: { date: string; slot: string; note?: string }, idemKey: string): Promise<ShipmentInfo> {
    return this.request(key, 'POST', `/v1/shipments/${encodeURIComponent(awb)}/reattempt`, { body, idemKey, isWrite: true });
  }

  async updateAddress(key: string, awb: string, body: { line1: string; landmark?: string; city?: string; pincode: string }, idemKey: string): Promise<ShipmentInfo> {
    return this.request(key, 'POST', `/v1/shipments/${encodeURIComponent(awb)}/address`, { body, idemKey, isWrite: true });
  }

  async setPaymentMode(key: string, awb: string, body: { mode: 'prepaid' }, idemKey: string): Promise<ShipmentInfo> {
    return this.request(key, 'POST', `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`, { body, idemKey, isWrite: true });
  }

  async confirmRto(key: string, awb: string, body: { reason: string }, idemKey: string): Promise<ShipmentInfo> {
    return this.request(key, 'POST', `/v1/shipments/${encodeURIComponent(awb)}/rto`, { body, idemKey, isWrite: true });
  }

  async optOut(key: string, awb: string, idemKey: string): Promise<ShipmentInfo> {
    return this.request(key, 'POST', `/v1/shipments/${encodeURIComponent(awb)}/opt-out`, { body: {}, idemKey, isWrite: true });
  }

  async createSandboxNdr(key: string, body: { reason_code: ReasonCode; language?: string; customer_name?: string }): Promise<NdrEvent> {
    return this.request(key, 'POST', '/v1/sandbox/ndr', { body, isWrite: false, maxAttempts: 4 });
  }

  async registerWebhook(key: string, url: string): Promise<unknown> {
    return this.request(key, 'POST', '/v1/webhooks', { body: { url } });
  }
}

/* ---------------- shared validation used by simulator (mirrors documented rules) ---------------- */
export function assertValidReattempt(date: string, slot: string): void {
  if (!['morning', 'afternoon', 'evening'].includes(slot)) throw new TmsError('TMS 422: invalid slot', { status: 422 });
  const v = validateAttemptDate(date, istToday());
  if (!v.ok) throw new TmsError(`TMS 422: invalid reattempt date (${v.reason})`, { status: 422 });
}

export function assertValidPinServiceable(pin: string, serviceable: boolean): void {
  if (!isSixDigitPin(pin)) throw new TmsError('TMS 422: invalid pincode format', { status: 422 });
  if (!serviceable) throw new TmsError('TMS 422: pincode not serviceable', { status: 422 });
}
