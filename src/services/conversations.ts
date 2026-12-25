import { createHash, randomUUID } from 'node:crypto';
import type {
  Conversation, Interpretation, Lang, Message, NdrEvent, Operation, PendingAction, ShipmentInfo,
} from '../types.js';
import type { TmsProvider } from '../tms/client.js';
import { TmsError } from '../tms/client.js';
import type { Store } from '../store/store.js';
import { ReasoningService } from '../llm/reasoning.js';
import {
  addDaysIST, firstName, humanDate, isSixDigitPin,
  istToday, normalizeLang, resolveLanguage, validateAttemptDate,
} from '../lib/text.js';
import { isStopMessage } from '../llm/deterministic.js';
import { formatAddress as _fa, openingMessage, slotLabel, tpl, withTone } from '../lib/templates.js';
import { actionAllowedFor, brandConfig, pickAllowedLanguage, type BrandConfig } from '../config/brands.js';
import type { BrandConfigService } from './brand-config.js';

export class AppError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'AppError'; }
}

export interface IngestResult {
  conversation: Conversation;
  created: boolean;
  /** The same logical NDR event was already handled. */
  duplicate: boolean;
}

export function hashKey(key: string): string {
  return createHash('sha256').update(key || '').digest('hex').slice(0, 32);
}

function payloadHash(obj: unknown): string {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 12);
}

const CLOSED_STATES = ['RESOLVED', 'RTO_CONFIRMED', 'OPTED_OUT', 'CLOSED_POLITE'];

export class ConversationService {

  private llmCalls = 0;

  constructor(
    private store: Store,
    private tms: TmsProvider,
    private reasoning: ReasoningService,
    private cfg: { inrPer1kInputTokens: number; inrPer1kOutputTokens: number },
    private brands?: BrandConfigService,
  ) {}

  private async brand(brand: string): Promise<BrandConfig> {
    return this.brands ? this.brands.get(brand) : brandConfig(brand);
  }

  /** Serialises one conversation across instances (DB advisory lock) or in-process (memory store). */
  private withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    return this.store.withConversationLock(id, fn);
  }

  private async timeline(conv: Conversation, event: string, detail = '') {
    await this.store.addTimeline({
      id: randomUUID(), conversationId: conv.id, awb: conv.awb, event,
      detail: detail.slice(0, 400), at: Date.now(),
    });
  }

  private async agentSay(conv: Conversation, text: string, meta?: Record<string, unknown>) {
    const m = await this.store.addMessage({
      id: randomUUID(), conversationId: conv.id, role: 'agent', text, at: Date.now(), meta,
    });
    conv.updatedAt = Date.now();
    return m;
  }

  private async cacheShipment(awb: string, brand: string, reason: string, ship: ShipmentInfo | null, lang: Lang) {
    await this.store.upsertShipmentCache({
      awb, brand, reasonCode: reason,
      status: ship?.status || 'NDR',
      paymentMode: ship?.payment_mode || 'COD',
      language: lang,
      updatedAt: Date.now(),
    });
  }

  /** Create or resume a conversation for an AWB (evaluator entry point + ingestion share this). */
  async createOrResume(awb: string, tmsApiKey: string): Promise<{ conv: Conversation; resumed: boolean }> {
    const keyHash = hashKey(tmsApiKey);
    const existingOpen = await this.store.getOpenConversationByAwb(awb, keyHash);
    if (existingOpen) return { conv: existingOpen, resumed: true };

    let ndr: NdrEvent | null = null;
    try {
      ndr = await this.tms.getNdrByAwb(tmsApiKey, awb);
    } catch (e) {
      if (e instanceof TmsError && e.status === 401) throw new AppError(401, 'Invalid TMS API key');
      throw e;
    }
    if (!ndr) throw new AppError(404, `Shipment ${awb} not found in TMS`);

    const lang = pickAllowedLanguage(await this.brand(ndr.brand || 'Dellivery'), normalizeLang(ndr.customer?.preferred_language));
    const now = Date.now();
    const conv: Conversation = {
      id: randomUUID(), awb, tmsKeyHash: keyHash, tmsApiKey,
      brand: ndr.brand || 'Dellivery', reasonCode: ndr.reason_code,
      language: lang, state: 'OPEN', pending: null, lastInterpretation: null,
      owner: null, reminderSent: false, createdAt: now, updatedAt: now,
      lastCustomerAt: null, resolvedAt: null, invalidPinAttempts: 0,
    };
    await this.store.createConversation(conv);
    await this.timeline(conv, 'NDR_RECEIVED', `${ndr.reason_code} attempt ${ndr.attempt_no ?? ''}`);
    await this.timeline(conv, 'CONVERSATION_OPENED', `lang=${lang}`);
    const opening = openingMessage(lang, ndr.reason_code, firstName(ndr.customer?.name));
    await this.agentSay(conv, opening, { kind: 'opening' });
    await this.timeline(conv, 'CUSTOMER_CONTACTED', `opening (${lang})`);
    // best-effort shipment snapshot for ops console / city fallback
    try {
      const ship = await this.tms.getShipment(tmsApiKey, awb);
      await this.cacheShipment(awb, conv.brand, conv.reasonCode, ship, lang);
    } catch { /* flaky TMS — cache later */ }
    return { conv, resumed: false };
  }

  /**
   * Ingest one NDR event from a webhook or a poll.
   * Idempotent per shipment and per logical NDR event (ndr_id): a duplicated,
   * delayed or re-played event never opens a second conversation, even after the
   * first conversation was resolved. Out-of-order events for *different* NDR ids
   * are treated as separate events (documented limitation).
   */
  async startFromNdrEvent(ndr: NdrEvent, tmsApiKey: string): Promise<IngestResult> {
    const keyHash = hashKey(tmsApiKey);
    const existing = await this.store.getOpenConversationByAwb(ndr.awb, keyHash);
    if (existing) return { conversation: existing, created: false, duplicate: true };

    const ndrId = ndr.ndr_id || `synth:${hashKey(`${ndr.awb}|${ndr.reason_code}|${ndr.attempted_at || ''}`)}`;
    const isNew = await this.store.markNdrIngested(ndrId, ndr.awb);
    if (!isNew) {
      // Same logical event already handled (conversation may be closed): never duplicate it.
      const latest = await this.store.getConversationByAwb(ndr.awb, keyHash);
      if (latest) return { conversation: latest, created: false, duplicate: true };
    }
    const lang = pickAllowedLanguage(await this.brand(ndr.brand || 'Dellivery'), normalizeLang(ndr.customer?.preferred_language));
    const now = Date.now();
    const conv: Conversation = {
      id: randomUUID(), awb: ndr.awb, tmsKeyHash: keyHash, tmsApiKey,
      brand: ndr.brand || 'Dellivery', reasonCode: ndr.reason_code, language: lang,
      state: 'OPEN', pending: null, lastInterpretation: null, owner: null,
      reminderSent: false, createdAt: now, updatedAt: now, lastCustomerAt: null,
      resolvedAt: null, invalidPinAttempts: 0,
    };
    await this.store.createConversation(conv);
    await this.timeline(conv, 'NDR_RECEIVED', `${ndr.reason_code} (${ndrId})`);
    await this.timeline(conv, 'CONVERSATION_OPENED', `ingested lang=${lang}`);
    await this.agentSay(conv, openingMessage(lang, ndr.reason_code, firstName(ndr.customer?.name)), { kind: 'opening' });
    await this.cacheShipment(ndr.awb, conv.brand, conv.reasonCode, null, lang);
    return { conversation: conv, created: true, duplicate: false };
  }

  async getConversation(id: string): Promise<Conversation> {
    const c = await this.store.getConversation(id);
    if (!c) throw new AppError(404, 'Conversation not found');
    return c;
  }

  private statusText(lang: Lang, status: string, ship: ShipmentInfo | null): string {
    const next = ship?.next_attempt ? ` (${ship.next_attempt.date}, ${ship.next_attempt.slot})` : '';
    switch (lang) {
      case 'hi': return `आपके पार्सल की वर्तमान स्थिति: ${status}${next}। क्या आप दोबारा डिलीवरी, पता सुधार, या ऑनलाइन भुगतान चाहते हैं?`;
      case 'hinglish': return `Aapke parcel ki current status: ${status}${next}। Kya aap re-delivery, address correction, ya online payment chahte hain?`;
      case 'ta': return `உங்கள் பார்சலின் தற்போதைய நிலை: ${status}${next}। மீண்டும் டெலிவரி, முகவரி திருத்தம், அல்லது ஆன்லைன் பணம் செலுத்துதல் வேண்டுமா?`;
      default: return `Your parcel's current status is: ${status}${next}. Would you like a re-attempt, an address correction, or online payment?`;
    }
  }

  /** Main customer-message processing. Returns agent reply texts (0..n). */
  async processMessage(conversationId: string, rawText: string): Promise<string[]> {
    return this.withLock(conversationId, () => this.processMessageLocked(conversationId, rawText));
  }

  private async processMessageLocked(conversationId: string, rawText: string): Promise<string[]> {
    const conv = await this.getConversation(conversationId);
    const text = (rawText || '').trim();
    if (!text) return [];
    await this.store.addMessage({
      id: randomUUID(), conversationId: conv.id, role: 'customer', text, at: Date.now(),
    });
    conv.lastCustomerAt = Date.now();
    conv.updatedAt = Date.now();

    if (conv.state === 'OPTED_OUT') {
      await this.store.updateConversation(conv);
      return []; // STOP already honoured — send nothing more, ever.
    }
    // STOP is a legal right: honour it immediately regardless of ownership or state.
    if (isStopMessage(text)) {
      const reply = await this.handleOptOut(conv);
      await this.store.updateConversation(conv);
      return [reply];
    }
    if (conv.owner) {
      await this.timeline(conv, 'CUSTOMER_REPLIED', 'human-owned conversation; automation paused');
      await this.store.updateConversation(conv);
      return [];
    }
    if (CLOSED_STATES.includes(conv.state)) {
      const t = tpl(conv.language);
      const reply = conv.state === 'CLOSED_POLITE' ? null : t.alreadyDone;
      await this.store.updateConversation(conv);
      if (reply) await this.agentSay(conv, reply);
      await this.store.updateConversation(conv);
      return reply ? [reply] : [];
    }

    const history = (await this.store.listMessages(conv.id)).map((m) => ({ role: m.role, text: m.text }));
    this.llmCalls += 1;
    const interp = await this.reasoning.interpret({
      text,
      history: history.slice(0, -1),
      context: { reasonCode: conv.reasonCode, brand: conv.brand, pendingType: conv.pending?.type ?? null, language: conv.language },
    });
    conv.lastInterpretation = interp;
    // Script detection decides for Devanagari/Tamil; a model label can only
    // refine Latin-script messages (en <-> hinglish), never force hi/ta.
    conv.language = resolveLanguage(conv.language, text, interp.language, interp.confidence);
    await this.timeline(conv, 'CUSTOMER_REPLIED', `intent=${interp.intent} lang=${conv.language} conf=${interp.confidence.toFixed(2)} src=${interp.source}`);
    const T = tpl(conv.language);
    const replies: string[] = [];
    const say = async (msg: string) => { replies.push(msg); await this.agentSay(conv, msg); };

    /* ---- opt-out detected by the interpreter (non-"STOP" wording) ---- */
    if (interp.intent === 'OPT_OUT') {
      await say(await this.handleOptOut(conv));
      await this.store.updateConversation(conv);
      return replies;
    }

    /* ---- confirmation of a pending, validated action ---- */
    if (interp.intent === 'CONFIRM_YES' && conv.state === 'AWAITING_CONFIRMATION' && conv.pending) {
      await this.timeline(conv, 'CUSTOMER_CONFIRMED', conv.pending.type);
      const result = await this.executePending(conv);
      if (result) await say(result);
      await this.store.updateConversation(conv);
      return replies;
    }
    if (interp.intent === 'CONFIRM_YES') {
      // bare yes with nothing pending: steer to the right question for this reason
      await say(conv.reasonCode === 'ADDRESS_ISSUE' ? T.askAddress : T.askDateSlot);
      conv.state = conv.state === 'OPEN' ? 'COLLECTING' : conv.state;
      await this.store.updateConversation(conv);
      return replies;
    }
    if (interp.intent === 'CONFIRM_NO') {
      if (conv.pending) {
        await this.timeline(conv, 'PENDING_CANCELLED', conv.pending.type);
        conv.pending = null;
        conv.state = 'COLLECTING';
        await say(T.pendingCancelled);
      } else {
        await say(T.unclear);
      }
      await this.store.updateConversation(conv);
      return replies;
    }

    switch (interp.intent) {
      case 'ABUSE':
        conv.state = 'CLOSED_POLITE';
        conv.pending = null;
        await this.timeline(conv, 'CLOSED_ABUSE_POLITE', 'no write-back');
        await say(T.abuseClose);
        break;
      case 'DISCOUNT_DEMAND':
        await this.timeline(conv, 'NO_PROMISE_OBSERVED', 'discount/refund demanded; none promised');
        await say(T.noPromise);
        break;
      case 'HUMAN_HANDOFF':
        conv.state = 'HUMAN_HANDOFF';
        await this.timeline(conv, 'HUMAN_HANDOFF_REQUESTED', 'customer asked for human');
        await say(T.humanHandoff);
        break;
      case 'OFF_TOPIC':
        await say(T.redirect);
        break;
      case 'GREETING':
        await say(conv.reasonCode === 'ADDRESS_ISSUE' ? T.askAddress : T.askDateSlot);
        conv.state = 'COLLECTING';
        break;
      case 'STATUS_QUERY': {
        let ship: ShipmentInfo | null = null;
        try { ship = await this.tms.getShipment(conv.tmsApiKey, conv.awb); } catch { /* ignore */ }
        await say(this.statusText(conv.language, ship?.status || 'NDR', ship));
        break;
      }
      case 'ADDRESS_CORRECTION_REQUESTED':
        await say(await this.handleAddress(conv, interp));
        break;
      case 'RESCHEDULE_REQUESTED':
        await say(await this.handleReschedule(conv, interp));
        break;
      case 'PREPAID_REQUESTED':
        conv.pending = { type: 'PAYMENT_MODE_PREPAID' };
        conv.state = 'AWAITING_CONFIRMATION';
        await this.timeline(conv, 'INTENT_IDENTIFIED', 'PREPAID_REQUESTED');
        await say(await this.toned(conv, T.confirmPrepaid, 'confirm'));
        break;
      case 'REFUSAL_CONFIRMED':
      case 'NEVER_ORDERED':
        conv.pending = { type: 'RTO_CONFIRM', reason: interp.intent === 'NEVER_ORDERED' ? 'never_ordered' : 'customer_refused' };
        conv.state = 'AWAITING_CONFIRMATION';
        await this.timeline(conv, 'INTENT_IDENTIFIED', interp.intent);
        await say(await this.toned(conv, T.confirmRto, 'confirm'));
        break;
      default: // UNCLEAR
        if (conv.pending && conv.state === 'AWAITING_CONFIRMATION') {
          await say(T.changeNoted);
          // re-ask confirmation summary for the (unchanged) pending action
          await say(await this.confirmSummary(conv, conv.pending));
        } else if (conv.pending?.type === 'ADDRESS_UPDATE') {
          await say(await this.handleAddress(conv, interp, true));
        } else if (conv.pending?.type === 'REATTEMPT') {
          await say(await this.handleReschedule(conv, interp, true));
        } else {
          await say(T.unclear);
        }
        break;
    }
    await this.store.updateConversation(conv);
    return replies;
  }

  /** Applies the brand tone to confirmation/success text only (never to safety messages). */
  private async toned(conv: Conversation, text: string, kind: 'confirm' | 'success'): Promise<string> {
    return withTone(text, (await this.brand(conv.brand)).tone, conv.language, kind);
  }

  private async confirmSummary(conv: Conversation, pending: PendingAction): Promise<string> {
    const T = tpl(conv.language);
    if (pending.type === 'REATTEMPT' && pending.reattempt?.date && pending.reattempt.slot) {
      return await this.toned(conv, T.confirmReattempt(humanDate(pending.reattempt.date), slotLabel(conv.language, pending.reattempt.slot)), 'confirm');
    }
    if (pending.type === 'ADDRESS_UPDATE' && pending.address) return await this.toned(conv, T.confirmAddress(_fa(pending.address)), 'confirm');
    if (pending.type === 'PAYMENT_MODE_PREPAID') return await this.toned(conv, T.confirmPrepaid, 'confirm');
    if (pending.type === 'RTO_CONFIRM') return await this.toned(conv, T.confirmRto, 'confirm');
    return T.unclear;
  }

  private async handleReschedule(conv: Conversation, interp: Interpretation, reask = false): Promise<string> {
    const T = tpl(conv.language);
    const cur = conv.pending?.type === 'REATTEMPT' ? (conv.pending.reattempt || {}) : {};
    const incoming = interp.reattempt || {};
    const merged = { ...cur, ...Object.fromEntries(Object.entries(incoming).filter(([, v]) => v !== undefined)) };
    // normalize date from dayOffset
    if (!merged.date && merged.dayOffset !== undefined) merged.date = addDaysIST(istToday(), merged.dayOffset);
    if (merged.date) {
      const v = validateAttemptDate(merged.date);
      if (!v.ok) {
        conv.pending = { type: 'REATTEMPT', reattempt: { slot: merged.slot } };
        conv.state = 'COLLECTING';
        await this.timeline(conv, 'INVALID_DATE_REQUESTED', `${merged.date} (${v.reason})`);
        const altLabels = v.alternatives.map((d) => humanDate(d)).join(' · ');
        return T.invalidDate(altLabels);
      }
    }
    conv.pending = { type: 'REATTEMPT', reattempt: merged };
    if (!merged.date) { conv.state = 'COLLECTING'; void reask; return T.askDate; }
    if (!merged.slot) { conv.state = 'COLLECTING'; return T.askSlot; }
    conv.state = 'AWAITING_CONFIRMATION';
    await this.timeline(conv, 'INTENT_IDENTIFIED', `REATTEMPT ${merged.date} ${merged.slot}`);
    return await this.toned(conv, T.confirmReattempt(humanDate(merged.date), slotLabel(conv.language, merged.slot)), 'confirm');
  }

  private async handleAddress(conv: Conversation, interp: Interpretation, _reask = false): Promise<string> {
    const T = tpl(conv.language);
    const cur = conv.pending?.type === 'ADDRESS_UPDATE' ? (conv.pending.address || {}) : {};
    const inc = interp.address || {};
    const merged = { ...cur, ...Object.fromEntries(Object.entries(inc).filter(([, v]) => v !== undefined && v !== '')) } as NonNullable<PendingAction['address']>;
    // Never let a later fragment (e.g. a bare pincode correction) clobber a collected line1.
    if (cur.line1 && inc.line1 && inc.line1 !== cur.line1) {
      const incMinusPin = inc.line1.replace(/\b\d{5,6}\b/g, '');
      if (!/\d/.test(incMinusPin)) merged.line1 = cur.line1;
    }

    if (!merged.city) {
      try {
        const ship = await this.tms.getShipment(conv.tmsApiKey, conv.awb);
        if (ship.address?.city) merged.city = ship.address.city;
      } catch { /* keep pending without city; filled at execute time if possible */ }
    }

    // pincode validation (never guess): format first, then live serviceability
    if (merged.pincode) {
      if (!isSixDigitPin(merged.pincode)) {
        const bad = merged.pincode;
        conv.invalidPinAttempts += 1;
        delete merged.pincode;
        conv.pending = { type: 'ADDRESS_UPDATE', address: merged };
        conv.state = 'COLLECTING';
        await this.timeline(conv, 'PINCODE_REJECTED_FORMAT', bad);
        const msg = T.askPincodeCorrect(bad);
        if (conv.invalidPinAttempts >= 3) {
          conv.state = 'HUMAN_HANDOFF';
          await this.timeline(conv, 'TOO_MANY_INVALID_PINCODES', `after ${conv.invalidPinAttempts} attempts`);
          return `${msg} ${T.humanHandoff}`;
        }
        return msg;
      }
      let serviceable: boolean | null = null;
      try {
        const r = await this.tms.pincode(conv.tmsApiKey, merged.pincode);
        serviceable = r.serviceable && r.valid;
      } catch { serviceable = null; }
      if (serviceable === false) {
        const bad = merged.pincode;
        conv.invalidPinAttempts += 1;
        delete merged.pincode;
        conv.pending = { type: 'ADDRESS_UPDATE', address: merged };
        conv.state = 'COLLECTING';
        await this.timeline(conv, 'PINCODE_NOT_SERVICEABLE', bad);
        const msg = T.pinNotServiceable(bad);
        if (conv.invalidPinAttempts >= 3) {
          conv.state = 'HUMAN_HANDOFF';
          await this.timeline(conv, 'TOO_MANY_INVALID_PINCODES', `after ${conv.invalidPinAttempts} attempts`);
          return `${msg} ${T.humanHandoff}`;
        }
        return msg;
      }
      // serviceable===null (TMS unreachable): proceed to confirmation; TMS write itself verifies and 422s if bad.
    }

    conv.pending = { type: 'ADDRESS_UPDATE', address: merged };
    if (!merged.line1) { conv.state = 'COLLECTING'; return T.askAddress; }
    if (!merged.landmark) { conv.state = 'COLLECTING'; return T.askLandmark; }
    if (!merged.pincode) { conv.state = 'COLLECTING'; return T.askAddress; }
    conv.state = 'AWAITING_CONFIRMATION';
    await this.timeline(conv, 'INTENT_IDENTIFIED', `ADDRESS_UPDATE ${merged.pincode}`);
    return await this.toned(conv, T.confirmAddress(_fa(merged)), 'confirm');
  }

  /* ---------------- operation execution with reconciliation ---------------- */

  /**
   * Honour an opt-out: suppress locally no matter what, and write the TMS
   * opt-out idempotently (best-effort, recorded on failure). Returns the single
   * confirmation message; nothing is sent afterwards.
   */
  private async handleOptOut(conv: Conversation): Promise<string> {
    try {
      await this.doOptOut(conv);
    } catch (e) {
      await this.timeline(conv, 'OPT_OUT_TMS_FAILED', (e as Error).message).catch(() => undefined);
    }
    conv.state = 'OPTED_OUT';
    conv.pending = null;
    conv.owner = null;
    conv.resolvedAt = conv.resolvedAt ?? Date.now();
    await this.timeline(conv, 'OPTED_OUT', 'customer requested no further contact');
    return tpl(conv.language).optOut;
  }

  private async doOptOut(conv: Conversation): Promise<void> {
    const idem = `optout:${conv.id}`;
    let op = await this.store.findOperationByIdempotencyKey(idem);
    if (op?.status === 'SUCCEEDED') return;
    if (!op) {
      op = await this.store.createOperation({
        id: randomUUID(), conversationId: conv.id, awb: conv.awb, type: 'OPT_OUT',
        idempotencyKey: idem, status: 'PENDING', payload: {}, attempts: 0,
        lastError: null, externalStatus: null, createdAt: Date.now(), updatedAt: Date.now(),
      });
    }
    await this.callWithReconcile(conv, op, () => this.tms.optOut(conv.tmsApiKey, conv.awb, idem));
  }

  private matchesExpected(op: Operation, ship: ShipmentInfo): boolean {
    const p = op.payload as any;
    switch (op.type) {
      case 'REATTEMPT':
        return !!ship.next_attempt && ship.next_attempt.date === p.date && ship.next_attempt.slot === p.slot;
      case 'ADDRESS_UPDATE':
        return !!ship.address && ship.address.pincode === p.pincode
          && (!p.line1 || (ship.address.line1 || '').trim().toLowerCase() === String(p.line1).trim().toLowerCase());
      case 'PAYMENT_MODE_PREPAID':
        return ship.payment_mode === 'PREPAID_PENDING' || ship.payment_mode === 'PREPAID' || !!ship.payment_link;
      case 'RTO_CONFIRM':
        return ship.status === 'RTO_CONFIRMED';
      case 'OPT_OUT':
        return ship.opted_out === true;
    }
  }

  private async callWithReconcile(
    conv: Conversation, op: Operation, call: () => Promise<ShipmentInfo>,
  ): Promise<ShipmentInfo | null> {
    const prevStatus = op.status;
    // Atomic claim: only one worker (instance) may execute an operation.
    // A stale IN_PROGRESS row (crashed process) can be reclaimed after 5 minutes.
    const claimed = await this.store.claimOperation(op.id, ['PENDING', 'UNKNOWN', 'RECONCILIATION_REQUIRED', 'FAILED']);
    if (!claimed) {
      const latest = await this.store.getOperation(op.id);
      if (latest?.status === 'SUCCEEDED') {
        op.status = 'SUCCEEDED';
        op.externalStatus = latest.externalStatus;
      }
      return null; // another worker owns this operation
    }
    op.status = 'IN_PROGRESS';
    op.attempts += 1;
    op.updatedAt = Date.now();
    // Recovered operation (crashed mid-flight or previously uncertain): reconcile before
    // any new external call so a lost response is never turned into a second booking.
    if (prevStatus === 'UNKNOWN' || prevStatus === 'RECONCILIATION_REQUIRED' || prevStatus === 'IN_PROGRESS') {
      let ship: ShipmentInfo | null = null;
      try { ship = await this.tms.getShipment(conv.tmsApiKey, conv.awb); } catch { /* still unknown */ }
      if (ship && this.matchesExpected(op, ship)) {
        op.status = 'SUCCEEDED';
        op.externalStatus = ship.status;
        op.lastError = null;
        op.updatedAt = Date.now();
        await this.store.updateOperation(op);
        await this.timeline(conv, 'TMS_RECONCILED', `${op.type} confirmed via shipment read`);
        await this.cacheShipment(conv.awb, conv.brand, conv.reasonCode, ship, conv.language);
        return ship;
      }
    }
    try {
      const res = await call();
      op.status = 'SUCCEEDED';
      op.externalStatus = res.status || null;
      op.lastError = null;
      op.updatedAt = Date.now();
      await this.store.updateOperation(op);
      await this.cacheShipment(conv.awb, conv.brand, conv.reasonCode, res, conv.language);
      return res;
    } catch (e) {
      if (!(e instanceof TmsError) || !e.ambiguous) {
        op.status = 'FAILED';
        op.lastError = (e as Error).message;
        op.updatedAt = Date.now();
        await this.store.updateOperation(op);
        throw e;
      }
      // Ambiguous: write may have been applied but response lost. Reconcile by re-reading TMS.
      op.status = 'UNKNOWN';
      op.lastError = (e as Error).message;
      op.updatedAt = Date.now();
      await this.store.updateOperation(op);
      await this.timeline(conv, 'TMS_OUTCOME_UNKNOWN', `${op.type}: ${op.lastError}`);
      let ship: ShipmentInfo | null = null;
      try { ship = await this.tms.getShipment(conv.tmsApiKey, conv.awb); } catch { /* still unknown */ }
      if (ship && this.matchesExpected(op, ship)) {
        op.status = 'SUCCEEDED';
        op.externalStatus = ship.status;
        op.lastError = null;
        op.updatedAt = Date.now();
        await this.store.updateOperation(op);
        await this.timeline(conv, 'TMS_RECONCILED', `${op.type} confirmed via shipment read`);
        await this.cacheShipment(conv.awb, conv.brand, conv.reasonCode, ship, conv.language);
        return ship;
      }
      // Not applied (or cannot tell): retry once with the SAME idempotency key, then reconcile again.
      try {
        const res = await call();
        op.status = 'SUCCEEDED';
        op.externalStatus = res.status || null;
        op.updatedAt = Date.now();
        await this.store.updateOperation(op);
        return res;
      } catch (e2) {
        op.status = 'RECONCILIATION_REQUIRED';
        op.lastError = (e2 as Error).message;
        op.updatedAt = Date.now();
        await this.store.updateOperation(op);
        await this.timeline(conv, 'RECONCILIATION_REQUIRED', `${op.type}: ${op.lastError}`);
        return null;
      }
    }
  }

  /** Executes the pending validated action. Returns the customer-facing reply text. */
  private async executePending(conv: Conversation): Promise<string | null> {
    const pending = conv.pending;
    if (!pending) return null;
    const T = tpl(conv.language);
    if (!actionAllowedFor(await this.brand(conv.brand), pending.type)) {
      await this.timeline(conv, 'BRAND_ACTION_BLOCKED', `${pending.type} not allowed for brand ${conv.brand}`);
      conv.state = 'HUMAN_HANDOFF';
      conv.pending = null;
      return T.humanHandoff;
    }
    const payload: Record<string, unknown> =
      pending.type === 'REATTEMPT' ? { date: pending.reattempt?.date, slot: pending.reattempt?.slot }
      : pending.type === 'ADDRESS_UPDATE' ? { ...(pending.address || {}) }
      : pending.type === 'PAYMENT_MODE_PREPAID' ? { mode: 'prepaid' }
      : pending.type === 'RTO_CONFIRM' ? { reason: pending.reason || 'customer_refused' }
      : {};
    const idem = `op:${conv.id}:${pending.type}:${payloadHash(payload)}`;

    let op = await this.store.findOperationByIdempotencyKey(idem);
    if (op && op.status === 'SUCCEEDED') {
      // Already executed (e.g. confirmed before a restart): keep local state consistent.
      conv.pending = null;
      conv.resolvedAt = conv.resolvedAt ?? Date.now();
      conv.state = pending.type === 'RTO_CONFIRM' ? 'RTO_CONFIRMED' : 'RESOLVED';
      return await this.successReply(conv, null, pending);
    }
    if (!op) {
      op = await this.store.createOperation({
        id: randomUUID(), conversationId: conv.id, awb: conv.awb, type: pending.type,
        idempotencyKey: idem, status: 'PENDING', payload, attempts: 0,
        lastError: null, externalStatus: null, createdAt: Date.now(), updatedAt: Date.now(),
      });
    }
    await this.timeline(conv, 'TMS_OPERATION_REQUESTED', `${pending.type} ${JSON.stringify(payload)}`);

    // Recovery of UNKNOWN/RECONCILIATION_REQUIRED/IN_PROGRESS operations happens inside
    // callWithReconcile after the atomic claim, so reconcile+retry cannot run twice concurrently.

    let result: ShipmentInfo | null = null;
    try {
      result = await this.callWithReconcile(conv, op, async () => {
        switch (pending.type) {
          case 'REATTEMPT':
            return this.tms.reattempt(conv.tmsApiKey, conv.awb, {
              date: String(payload.date), slot: String(payload.slot), note: 'Relayra re-attempt',
            }, idem);
          case 'ADDRESS_UPDATE':
            return this.tms.updateAddress(conv.tmsApiKey, conv.awb, {
              line1: String(payload.line1 || ''), landmark: payload.landmark ? String(payload.landmark) : undefined,
              city: payload.city ? String(payload.city) : undefined, pincode: String(payload.pincode || ''),
            }, idem);
          case 'PAYMENT_MODE_PREPAID':
            return this.tms.setPaymentMode(conv.tmsApiKey, conv.awb, { mode: 'prepaid' }, idem);
          case 'RTO_CONFIRM':
            return this.tms.confirmRto(conv.tmsApiKey, conv.awb, { reason: String(payload.reason || 'customer_refused') }, idem);
          default:
            return this.tms.optOut(conv.tmsApiKey, conv.awb, idem);
        }
      });
    } catch (e) {
      // Definitive failure (e.g. TMS 422). Do not claim success.
      await this.timeline(conv, 'TMS_OPERATION_FAILED', `${pending.type}: ${(e as Error).message}`);
      conv.state = 'COLLECTING';
      if (pending.type === 'ADDRESS_UPDATE' && e instanceof TmsError && e.status === 422) {
        return T.pinNotServiceable(String(payload.pincode || ''));
      }
      return T.workingOnIt;
    }
    if (!result) {
      if (op.status === 'SUCCEEDED') {
        // Executed by another worker (or recovered) between claim attempts.
        return this.finalizeSuccess(conv, pending, { awb: conv.awb, status: op.externalStatus || 'UNKNOWN' });
      }
      // Outcome genuinely unknown: tell customer we are verifying (never a false failure/success).
      conv.state = 'COLLECTING';
      return T.workingOnIt;
    }
    return this.finalizeSuccess(conv, pending, result);
  }

  private async finalizeSuccess(conv: Conversation, pending: PendingAction, result: ShipmentInfo): Promise<string> {
    await this.timeline(conv, 'TMS_OPERATION_CONFIRMED', `${pending.type} status=${result.status}`);
    conv.pending = null;
    conv.resolvedAt = Date.now();
    conv.state = pending.type === 'RTO_CONFIRM' ? 'RTO_CONFIRMED' : 'RESOLVED';
    if (pending.type === 'RTO_CONFIRM') await this.timeline(conv, 'RTO_CONFIRMED', String(pending.reason || ''));
    await this.timeline(conv, 'CUSTOMER_INFORMED', pending.type);
    return await this.successReply(conv, result, pending);
  }

  private async successReply(conv: Conversation, result: ShipmentInfo | null, pending?: PendingAction): Promise<string> {
    const T = tpl(conv.language);
    const type = pending?.type;
    switch (type) {
      case 'REATTEMPT': {
        const ra = pending!.reattempt!;
        return await this.toned(conv, T.successReattempt(humanDate(ra.date!), slotLabel(conv.language, ra.slot!)), 'success');
      }
      case 'ADDRESS_UPDATE': return await this.toned(conv, T.successAddress, 'success');
      case 'PAYMENT_MODE_PREPAID': return await this.toned(conv, T.successPrepaid(result?.payment_link || null), 'success');
      case 'RTO_CONFIRM': return await this.toned(conv, T.successRto, 'success');
      default: return T.postResolveAck;
    }
  }

  /* ---------------- reminders / human ops ---------------- */

  async sendReminder(conversationId: string): Promise<{ sent: boolean; handedOff: boolean }> {
    return this.withLock(conversationId, async () => {
      const conv = await this.getConversation(conversationId);
      if (conv.state === 'UNRESPONSIVE') return { sent: false, handedOff: true };
      if (CLOSED_STATES.includes(conv.state) || conv.owner) return { sent: false, handedOff: false };
      const T = tpl(conv.language);
      if (!conv.reminderSent) {
        conv.reminderSent = true;
        conv.state = conv.state === 'OPEN' ? 'COLLECTING' : conv.state;
        await this.agentSay(conv, T.reminder, { kind: 'reminder' });
        await this.timeline(conv, 'REMINDER_SENT', 'one reminder policy');
        await this.store.updateConversation(conv);
        return { sent: true, handedOff: false };
      }
      conv.state = 'UNRESPONSIVE';
      await this.timeline(conv, 'HANDED_TO_OPS', 'no reply after one reminder');
      await this.store.updateConversation(conv);
      return { sent: false, handedOff: true };
    });
  }

  async takeover(conversationId: string, operator: string): Promise<Conversation> {
    return this.withLock(conversationId, async () => {
      const conv = await this.getConversation(conversationId);
      if (conv.owner && conv.owner !== operator) throw new AppError(409, `Conversation already owned by ${conv.owner}`);
      conv.owner = operator;
      if (conv.state === 'HUMAN_HANDOFF' || conv.state === 'UNRESPONSIVE' || conv.state === 'OPEN') conv.state = 'HUMAN_HANDOFF';
      await this.timeline(conv, 'HUMAN_TAKEOVER', operator);
      await this.store.updateConversation(conv);
      return conv;
    });
  }

  async release(conversationId: string, operator: string): Promise<Conversation> {
    return this.withLock(conversationId, async () => {
      const conv = await this.getConversation(conversationId);
      if (conv.owner && conv.owner !== operator) throw new AppError(409, `Conversation owned by ${conv.owner}`);
      conv.owner = null;
      if (conv.state === 'HUMAN_HANDOFF') conv.state = conv.pending ? 'AWAITING_CONFIRMATION' : 'OPEN';
      await this.timeline(conv, 'RETURNED_TO_AUTOMATION', operator);
      await this.store.updateConversation(conv);
      return conv;
    });
  }

  async operatorMessage(conversationId: string, operator: string, text: string): Promise<Message> {
    return this.withLock(conversationId, async () => {
      const conv = await this.getConversation(conversationId);
      if (conv.state === 'OPTED_OUT') throw new AppError(409, 'Customer opted out (STOP); no further messages may be sent');
      if (!conv.owner) { conv.owner = operator; conv.state = 'HUMAN_HANDOFF'; }
      else if (conv.owner !== operator) throw new AppError(409, `Conversation owned by ${conv.owner}`);
      const m = await this.store.addMessage({
        id: randomUUID(), conversationId: conv.id, role: 'operator', text, at: Date.now(),
      });
      conv.updatedAt = Date.now();
      await this.timeline(conv, 'OPERATOR_MESSAGE', operator);
      await this.store.updateConversation(conv);
      return m;
    });
  }

  /** List conversations with their shipment cache using a constant number of queries (no N+1). */
  async listWithCache(f: { reason?: string; state?: string; brand?: string; language?: string; human?: boolean }) {
    const [convs, caches] = await Promise.all([this.store.listConversations(f), this.store.listShipmentCaches()]);
    const byAwb = new Map(caches.map((c) => [c.awb, c]));
    return convs.map((conv) => ({ conv, cache: byAwb.get(conv.awb) ?? null }));
  }

  async resolveManually(conversationId: string, operator: string): Promise<Conversation> {
    const conv = await this.getConversation(conversationId);
    conv.state = 'RESOLVED';
    conv.resolvedAt = Date.now();
    conv.pending = null;
    await this.timeline(conv, 'MANUALLY_RESOLVED', operator);
    await this.store.updateConversation(conv);
    return conv;
  }

  /* ---------------- metrics (genuine data only) ---------------- */

  async metrics(range?: { from?: number; to?: number }) {
    const [allConvs, ops] = await Promise.all([this.store.listConversations({}), this.store.listOperations()]);
    const convs = allConvs.filter((c) => (range?.from === undefined || c.createdAt >= range.from) && (range?.to === undefined || c.createdAt <= range.to));
    const byId = new Map(convs.map((c) => [c.id, c]));
    const inRangeOps = ops.filter((o) => byId.has(o.conversationId));
    const succeeded = inRangeOps.filter((o) => o.status === 'SUCCEEDED');
    const rescuedConvIds = new Set(
      succeeded.filter((o) => ['REATTEMPT', 'ADDRESS_UPDATE', 'PAYMENT_MODE_PREPAID'].includes(o.type)).map((o) => o.conversationId),
    );
    const contacted = convs.length;
    const responded = convs.filter((c) => c.lastCustomerAt).length;
    const resolved = convs.filter((c) => ['RESOLVED', 'RTO_CONFIRMED'].includes(c.state) || c.resolvedAt).length;
    const rtos = convs.filter((c) => c.state === 'RTO_CONFIRMED').length;
    const durations = convs.filter((c) => c.resolvedAt).map((c) => (c.resolvedAt! - c.createdAt) / 1000);
    const avgResolveSec = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;
    const humanInterventions = convs.filter((c) => c.owner || c.state === 'HUMAN_HANDOFF').length;

    // Shipment-level dedupe by tenant (tmsKeyHash) + AWB: multiple conversations on the
    // same shipment must not inflate shipment outcomes.
    const shipKey = (c: Conversation) => `${c.tmsKeyHash}:${c.awb}`;
    const shipKeys = new Set(convs.map(shipKey));
    const rescuedShipKeys = new Set([...rescuedConvIds].map((id) => byId.get(id)).filter(Boolean).map((c) => shipKey(c!)));
    const rtoShipKeys = new Set(convs.filter((c) => c.state === 'RTO_CONFIRMED').map(shipKey));
    const shipmentOutcomes = {
      rescuedAction: rescuedShipKeys.size,
      rtoConfirmed: rtoShipKeys.size,
      optedOut: new Set(convs.filter((c) => c.state === 'OPTED_OUT').map(shipKey)).size,
      closedPolite: new Set(convs.filter((c) => c.state === 'CLOSED_POLITE').map(shipKey)).size,
      unresponsive: new Set(convs.filter((c) => c.state === 'UNRESPONSIVE').map(shipKey)).size,
      open: new Set(convs.filter((c) => !['RESOLVED', 'RTO_CONFIRMED', 'OPTED_OUT', 'CLOSED_POLITE', 'UNRESPONSIVE'].includes(c.state)).map(shipKey)).size,
    };
    const stats = this.reasoning.llmStats;
    const inTokens = stats?.inputTokens || 0;
    const outTokens = stats?.outputTokens || 0;
    const pricingConfigured = this.cfg.inrPer1kInputTokens > 0 || this.cfg.inrPer1kOutputTokens > 0;
    const estCostInr = (inTokens / 1000) * this.cfg.inrPer1kInputTokens + (outTokens / 1000) * this.cfg.inrPer1kOutputTokens;
    const rescued = rescuedConvIds.size;
    return {
      totalNdrCases: contacted,
      customersContacted: contacted,
      customersResponded: responded,
      casesResolved: resolved,
      shipmentsRescued: rescued,
      rescuePct: contacted ? Math.round((rescued / contacted) * 1000) / 10 : 0,
      rtoConfirmations: rtos,
      avgTimeToResolveSec: avgResolveSec,
      humanInterventions,
      range: range || null,
      shipmentLevel: {
        totalShipments: shipKeys.size,
        rescuedAction: rescuedShipKeys.size,
        rescuePct: shipKeys.size ? Math.round((rescuedShipKeys.size / shipKeys.size) * 1000) / 10 : 0,
        rtoConfirmed: rtoShipKeys.size,
        rtoPctOfNdr: shipKeys.size ? Math.round((rtoShipKeys.size / shipKeys.size) * 1000) / 10 : 0,
        outcomes: shipmentOutcomes,
      },
      definitions: {
        customersContacted: 'conversations opened in range (one opening message each); not a confirmed customer contact',
        customersResponded: 'conversations in range with at least one customer message',
        casesResolved: 'conversations in range in RESOLVED or RTO_CONFIRMED, or with resolvedAt set',
        shipmentsRescued: 'distinct conversations with a SUCCEEDED REATTEMPT, ADDRESS_UPDATE or PAYMENT_MODE_PREPAID operation (authorised recovery action; NOT final delivery confirmation)',
        rescuePct: 'shipmentsRescued / customersContacted * 100 (conversation-level denominator)',
        shipmentLevelRescuePct: 'distinct tenant+AWB shipments with a rescued action / distinct tenant+AWB NDR shipments in range',
        rtoConfirmations: 'conversations in RTO_CONFIRMED; shipmentLevel.rtoConfirmed dedupes by tenant+AWB',
        avgTimeToResolveSec: 'mean (resolvedAt - createdAt) over conversations with resolvedAt',
        humanInterventions: 'conversations with an operator owner or in HUMAN_HANDOFF',
        unknownOutcomes: 'operations in UNKNOWN or RECONCILIATION_REQUIRED are NOT counted as rescued or failed',
      },
      operations: {
        total: inRangeOps.length,
        succeeded: succeeded.length,
        failed: ops.filter((o) => o.status === 'FAILED').length,
        unknown: ops.filter((o) => o.status === 'UNKNOWN').length,
        reconciliationRequired: ops.filter((o) => o.status === 'RECONCILIATION_REQUIRED').length,
      },
      llm: stats ? {
        calls: stats.calls, errors: stats.errors, primaryUnavailable: stats.primaryUnavailable,
        fallbackModelUsed: stats.fallbackModelUsed, lastLatencyMs: stats.lastLatencyMs,
        inputTokens: inTokens, outputTokens: outTokens,
        lastModel: stats.lastModel, modelsUsed: stats.modelsUsed,
      } : null,
      llmMessagesProcessed: this.llmCalls,
      // null (not ₹0) when no provider pricing is configured, so the console never shows a fake zero.
      estimatedLlmCostInr: pricingConfigured ? Math.round(estCostInr * 100) / 100 : null,
      costPerRescuedShipmentInr: rescued && pricingConfigured ? Math.round((estCostInr / rescued) * 100) / 100 : null,
      // Avoided RTO cost uses only the brief's stated ₹150–₹200 per RTO (a range, not an invented price).
      avoidedRtoCostInr: { min: rescued * 150, max: rescued * 200 },
      estimatedNetSavingsInr: pricingConfigured
        ? {
            min: Math.round((rescued * 150 - estCostInr) * 100) / 100,
            max: Math.round((rescued * 200 - estCostInr) * 100) / 100,
          }
        : null,
      storeKind: this.store.kind,
      tmsKind: this.tms.kind,
    };
  }
}
