import type {
  ActiveProviderSetting, BrandRecord, Conversation, Message, Operation, OperationStatus, StoredProviderProfile, TimelineEvent,
} from '../types.js';

export interface ShipmentCache {
  awb: string;
  brand: string;
  reasonCode: string;
  status: string;
  paymentMode: string;
  language: string;
  updatedAt: number;
}

export interface ConversationFilter {
  status?: string;
  reason?: string;
  state?: string;
  brand?: string;
  language?: string;
  human?: boolean;
  resolution?: string;
}

export interface Store {
  kind: 'memory' | 'postgres';
  /**
   * Serialises all mutations of one conversation across every application
   * instance (Postgres advisory lock) or within the process (memory).
   * The lock is released automatically if the holder crashes.
   */
  withConversationLock<T>(id: string, fn: () => Promise<T>): Promise<T>;
  createConversation(c: Conversation): Promise<Conversation>;
  getConversation(id: string): Promise<Conversation | null>;
  getConversationByAwb(awb: string, tmsKeyHash: string): Promise<Conversation | null>;
  getOpenConversationByAwb(awb: string, tmsKeyHash: string): Promise<Conversation | null>;
  updateConversation(c: Conversation): Promise<void>;
  listConversations(f?: ConversationFilter): Promise<Conversation[]>;
  addMessage(m: Message): Promise<Message>;
  listMessages(conversationId: string): Promise<Message[]>;
  createOperation(op: Operation): Promise<Operation>;
  updateOperation(op: Operation): Promise<void>;
  /**
   * Atomically move an operation to IN_PROGRESS if its status is in `from`
   * (or if an IN_PROGRESS row is stale, i.e. its worker crashed). Returns true
   * only for the single caller that won the claim across all instances.
   */
  claimOperation(id: string, from: OperationStatus[], staleInProgressMs?: number): Promise<boolean>;
  getOperation(id: string): Promise<Operation | null>;
  findOperationByIdempotencyKey(key: string): Promise<Operation | null>;
  listOperations(conversationId?: string): Promise<Operation[]>;
  /** Records an ingested NDR event id. Returns false when it was already ingested (atomic). */
  markNdrIngested(ndrId: string, awb: string): Promise<boolean>;
  addTimeline(e: TimelineEvent): Promise<TimelineEvent>;
  listTimeline(conversationId: string): Promise<TimelineEvent[]>;
  /** Bounded, deterministically ordered timeline across all conversations of a shipment (tenant-scoped when keyHash given). */
  getShipmentTimeline(awb: string, opts?: { tmsKeyHash?: string; limit?: number }): Promise<TimelineEvent[]>;
  upsertShipmentCache(c: ShipmentCache): Promise<void>;
  getShipmentCache(awb: string): Promise<ShipmentCache | null>;
  listShipmentCaches(): Promise<ShipmentCache[]>;
  // AI provider profiles (the single persistent source of truth for P14-A/B configuration)
  listProviderProfiles(): Promise<StoredProviderProfile[]>;
  getProviderProfile(id: string): Promise<StoredProviderProfile | null>;
  upsertProviderProfile(p: StoredProviderProfile): Promise<void>;
  deleteProviderProfile(id: string): Promise<void>;
  getActiveProvider(): Promise<ActiveProviderSetting>;
  setActiveProvider(profileId: string | null, model: string | null): Promise<void>;
  // Persistent brand configuration (G11)
  listBrandConfigs(): Promise<BrandRecord[]>;
  getBrandConfig(name: string): Promise<BrandRecord | null>;
  upsertBrandConfig(b: BrandRecord): Promise<void>;
  deleteBrandConfig(name: string): Promise<void>;
  close(): Promise<void>;
}

const clone = <T,>(v: T): T => structuredClone(v);

export class MemoryStore implements Store {
  kind = 'memory' as const;
  private locks = new Map<string, Promise<unknown>>();
  async withConversationLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) || Promise.resolve();
    const run = prev.then(fn, fn);
    this.locks.set(id, run.catch(() => undefined));
    return run;
  }
  private conversations = new Map<string, Conversation>();
  private messages = new Map<string, Message[]>();
  private operations = new Map<string, Operation>();
  private timeline = new Map<string, TimelineEvent[]>();
  private caches = new Map<string, ShipmentCache>();
  private providerProfiles = new Map<string, StoredProviderProfile>();
  private activeProvider: ActiveProviderSetting = { profileId: null, model: null, updatedAt: 0 };
  private brandConfigs = new Map<string, BrandRecord>();

  async createConversation(c: Conversation) {
    this.conversations.set(c.id, clone(c));
    if (!this.messages.has(c.id)) this.messages.set(c.id, []);
    if (!this.timeline.has(c.id)) this.timeline.set(c.id, []);
    return clone(c);
  }
  async getConversation(id: string) {
    const c = this.conversations.get(id);
    return c ? clone(c) : null;
  }
  async getConversationByAwb(awb: string, keyHash: string) {
    const found = [...this.conversations.values()]
      .filter((c) => c.awb === awb && c.tmsKeyHash === keyHash)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    return found ? clone(found) : null;
  }
  async getOpenConversationByAwb(awb: string, keyHash: string) {
    const found = [...this.conversations.values()]
      .filter((c) => c.awb === awb && c.tmsKeyHash === keyHash && !['RESOLVED', 'RTO_CONFIRMED', 'OPTED_OUT', 'CLOSED_POLITE'].includes(c.state))
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    return found ? clone(found) : null;
  }
  async updateConversation(c: Conversation) {
    this.conversations.set(c.id, clone(c));
  }
  async listConversations(f: ConversationFilter = {}) {
    let arr = [...this.conversations.values()];
    if (f.reason) arr = arr.filter((c) => c.reasonCode === f.reason);
    if (f.state) arr = arr.filter((c) => c.state === f.state);
    if (f.brand) arr = arr.filter((c) => c.brand.toLowerCase().includes(f.brand!.toLowerCase()));
    if (f.language) arr = arr.filter((c) => c.language === f.language);
    if (f.human) arr = arr.filter((c) => !!c.owner || c.state === 'HUMAN_HANDOFF');
    return arr.sort((a, b) => b.updatedAt - a.updatedAt).map(clone);
  }
  async addMessage(m: Message) {
    const arr = this.messages.get(m.conversationId) || [];
    arr.push(clone(m));
    this.messages.set(m.conversationId, arr);
    return clone(m);
  }
  async listMessages(conversationId: string) {
    return clone(this.messages.get(conversationId) || []);
  }
  async createOperation(op: Operation) {
    this.operations.set(op.id, clone(op));
    return clone(op);
  }
  async updateOperation(op: Operation) {
    this.operations.set(op.id, clone(op));
  }
  async claimOperation(id: string, from: OperationStatus[], staleInProgressMs = 5 * 60_000) {
    const o = this.operations.get(id);
    if (!o) return false;
    const stale = o.status === 'IN_PROGRESS' && Date.now() - o.updatedAt >= staleInProgressMs;
    if (!from.includes(o.status) && !stale) return false;
    o.status = 'IN_PROGRESS';
    o.attempts += 1;
    o.updatedAt = Date.now();
    return true; // synchronous check-and-set: atomic within the process
  }
  async getOperation(id: string) {
    const o = this.operations.get(id);
    return o ? clone(o) : null;
  }
  async findOperationByIdempotencyKey(key: string) {
    const o = [...this.operations.values()].find((x) => x.idempotencyKey === key);
    return o ? clone(o) : null;
  }
  async listOperations(conversationId?: string) {
    let arr = [...this.operations.values()];
    if (conversationId) arr = arr.filter((o) => o.conversationId === conversationId);
    return arr.sort((a, b) => a.createdAt - b.createdAt).map(clone);
  }
  private ingested = new Set<string>();
  async markNdrIngested(ndrId: string) {
    if (this.ingested.has(ndrId)) return false;
    this.ingested.add(ndrId);
    return true;
  }
  async addTimeline(e: TimelineEvent) {
    const arr = this.timeline.get(e.conversationId) || [];
    arr.push(clone(e));
    this.timeline.set(e.conversationId, arr);
    return clone(e);
  }
  async listTimeline(conversationId: string) {
    return clone(this.timeline.get(conversationId) || []);
  }
  async getShipmentTimeline(awb: string, opts: { tmsKeyHash?: string; limit?: number } = {}) {
    const ids = new Set(
      [...this.conversations.values()]
        .filter((c) => c.awb === awb && (!opts.tmsKeyHash || c.tmsKeyHash === opts.tmsKeyHash))
        .map((c) => c.id),
    );
    const out: TimelineEvent[] = [];
    for (const [cid, arr] of this.timeline.entries()) if (ids.has(cid)) out.push(...arr);
    out.sort((a, b) => a.at - b.at || a.event.localeCompare(b.event) || a.conversationId.localeCompare(b.conversationId) || a.id.localeCompare(b.id));
    return clone(out.slice(0, opts.limit ?? 200));
  }
  async upsertShipmentCache(c: ShipmentCache) {
    this.caches.set(c.awb, clone(c));
  }
  async getShipmentCache(awb: string) {
    const c = this.caches.get(awb);
    return c ? clone(c) : null;
  }
  async listShipmentCaches() {
    return [...this.caches.values()].map(clone).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async listProviderProfiles() {
    return [...this.providerProfiles.values()].map(clone).sort((a, b) => a.createdAt - b.createdAt);
  }
  async getProviderProfile(id: string) {
    const p = this.providerProfiles.get(id);
    return p ? clone(p) : null;
  }
  async upsertProviderProfile(p: StoredProviderProfile) {
    this.providerProfiles.set(p.id, clone(p));
  }
  async deleteProviderProfile(id: string) {
    this.providerProfiles.delete(id);
  }
  async getActiveProvider() {
    return clone(this.activeProvider);
  }
  async setActiveProvider(profileId: string | null, model: string | null) {
    this.activeProvider = { profileId, model, updatedAt: Date.now() };
  }
  async listBrandConfigs() { return [...this.brandConfigs.values()].map(clone).sort((a, b) => a.name.localeCompare(b.name)); }
  async getBrandConfig(name: string) { const b = this.brandConfigs.get(name); return b ? clone(b) : null; }
  async upsertBrandConfig(b: BrandRecord) { this.brandConfigs.set(b.name, clone(b)); }
  async deleteBrandConfig(name: string) { this.brandConfigs.delete(name); }
  async close() { /* nothing */ }
}
