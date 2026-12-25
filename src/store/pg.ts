import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from '../db/schema.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import type { Conversation, Message, Operation, OperationStatus, TimelineEvent } from '../types.js';
import type { ConversationFilter, ShipmentCache, Store } from './store.js';

/**
 * TLS policy for the database connection:
 * - URL `sslmode`/`sslrootcert` parameters are honoured by pg as-is (Neon URLs include sslmode=require).
 * - If a CA is supplied, it is used for strict verification (the sslmode parameter is dropped so the CA applies).
 * - A Neon host without any sslmode still gets TLS (Neon requires it) rather than a silent plaintext attempt.
 */
export function poolConfig(databaseUrl: string, sslCa = '', connectTimeoutMs = 15000): pg.PoolConfig {
  const base: pg.PoolConfig = { connectionString: databaseUrl, connectionTimeoutMillis: connectTimeoutMs, max: 10, idleTimeoutMillis: 120_000 };
  let hostname = '';
  let hasSslmode = false;
  try {
    const u = new URL(databaseUrl);
    hostname = u.hostname;
    hasSslmode = u.searchParams.has('sslmode') || u.searchParams.has('sslrootcert');
  } catch { /* unparsable URL: let pg report it */ }
  if (sslCa) {
    const u = new URL(databaseUrl);
    u.searchParams.delete('sslmode');
    u.searchParams.delete('sslrootcert');
    return { ...base, connectionString: u.toString(), ssl: { ca: sslCa, rejectUnauthorized: true } };
  }
  if (!hasSslmode && /(^|\.)neon\.tech$/i.test(hostname)) {
    return { ...base, ssl: {} };
  }
  return base;
}

function mapBrandRow(r: any): import('../types.js').BrandRecord {
  return {
    name: r.name, tone: r.tone, languages: r.languages, allowedActions: r.allowed_actions,
    enabled: !!r.enabled, createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  };
}

function mapProviderRow(r: any): import('../types.js').StoredProviderProfile {
  return {
    id: r.id, name: r.name, type: r.type, baseUrl: r.base_url, apiKeyEnc: r.api_key_enc ?? null,
    model: r.model, fallbackModel: r.fallback_model ?? null, enabled: !!r.enabled,
    createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  };
}

const DDL = `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, awb TEXT NOT NULL, tms_key_hash TEXT NOT NULL, tms_api_key TEXT NOT NULL,
  brand TEXT NOT NULL, reason_code TEXT NOT NULL, language TEXT NOT NULL, state TEXT NOT NULL,
  pending JSONB, last_interpretation JSONB, owner TEXT, reminder_sent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, last_customer_at BIGINT, resolved_at BIGINT,
  invalid_pin_attempts BIGINT NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS conv_awb_idx ON conversations(awb);
CREATE INDEX IF NOT EXISTS conv_awb_key_idx ON conversations(awb, tms_key_hash);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS lease_owner TEXT;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS lease_until BIGINT;
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id),
  role TEXT NOT NULL, text TEXT NOT NULL, at BIGINT NOT NULL, meta JSONB);
CREATE INDEX IF NOT EXISTS msg_conv_idx ON messages(conversation_id);
CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id),
  awb TEXT NOT NULL, type TEXT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
  payload JSONB NOT NULL, attempts BIGINT NOT NULL DEFAULT 0, last_error TEXT, external_status TEXT,
  created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS ops_conv_idx ON operations(conversation_id);
CREATE INDEX IF NOT EXISTS ops_awb_idx ON operations(awb);
CREATE TABLE IF NOT EXISTS timeline_events (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id),
  awb TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL, at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS tl_conv_idx ON timeline_events(conversation_id);
CREATE TABLE IF NOT EXISTS shipment_cache (
  awb TEXT PRIMARY KEY, brand TEXT NOT NULL, reason_code TEXT NOT NULL, status TEXT NOT NULL,
  payment_mode TEXT NOT NULL, language TEXT NOT NULL, updated_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS ingested_ndr_events (
  ndr_id TEXT PRIMARY KEY, awb TEXT NOT NULL, ingested_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS ingested_awb_idx ON ingested_ndr_events(awb);
CREATE TABLE IF NOT EXISTS brand_configs (
  name TEXT PRIMARY KEY, tone TEXT NOT NULL DEFAULT 'polite', languages JSONB NOT NULL,
  allowed_actions JSONB NOT NULL, enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_provider_profiles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, base_url TEXT NOT NULL,
  api_key_enc TEXT, model TEXT NOT NULL, fallback_model TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS ai_provider_name_idx ON ai_provider_profiles(name);
CREATE TABLE IF NOT EXISTS ai_runtime_settings (
  id TEXT PRIMARY KEY, active_profile_id TEXT, active_model TEXT, updated_at BIGINT NOT NULL);
`;

/** PostgreSQL store (Drizzle). Falls back gracefully: caller catches init errors and uses MemoryStore. */
export class PgStore implements Store {
  kind = 'postgres' as const;
  private pool: pg.Pool;
  private db: NodePgDatabase<typeof schema>;

  constructor(databaseUrl: string, private appSecret = '', sslCa = '', connectTimeoutMs = 15000) {
    this.pool = new pg.Pool(poolConfig(databaseUrl, sslCa, connectTimeoutMs));
    this.db = drizzle(this.pool, { schema });
  }

  async init(): Promise<void> {
    await this.pool.query('SELECT 1');
    await this.pool.query(DDL);
    // Pre-warm a few pooled connections so the first user request does not pay
    // DNS + TLS handshake latency for every concurrent query.
    const warm = Math.min(5, this.pool.options.max ?? 10);
    await Promise.all(Array.from({ length: warm }, () => this.pool.query('SELECT 1').catch(() => undefined)));
  }

  /**
   * Cross-instance mutual exclusion for one conversation via a lease on the
   * conversation row. Session advisory locks are NOT reliable through a
   * transaction-pooling endpoint (e.g. Neon's pooled URL) - verified empirically -
   * whereas a conditional UPDATE lease is pooler-safe and crash-safe (expires).
   * Lease TTL bounds a crashed holder; processing is bounded by TMS timeouts.
   */
  async withConversationLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const owner = randomUUID();
    const leaseTtlMs = 120_000;
    const deadline = Date.now() + 60_000;
    for (;;) {
      const now = Date.now();
      const r = await this.pool.query(
        `UPDATE conversations SET lease_owner = $2, lease_until = $3
         WHERE id = $1 AND (lease_owner IS NULL OR lease_until < $4)
         RETURNING id`,
        [id, owner, now + leaseTtlMs, now],
      );
      if ((r.rowCount ?? 0) > 0) break;
      if (Date.now() > deadline) throw new Error('conversation busy: could not acquire lease');
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    try {
      return await fn();
    } finally {
      await this.pool.query(
        'UPDATE conversations SET lease_owner = NULL, lease_until = NULL WHERE id = $1 AND lease_owner = $2',
        [id, owner],
      ).catch(() => undefined);
    }
  }

  private convRow(c: Conversation) {
    return {
      id: c.id, awb: c.awb, tmsKeyHash: c.tmsKeyHash,
      tmsApiKey: encryptSecret(c.tmsApiKey, this.appSecret), brand: c.brand,
      reasonCode: c.reasonCode, language: c.language, state: c.state,
      pending: c.pending ?? null, lastInterpretation: c.lastInterpretation ?? null,
      owner: c.owner, reminderSent: c.reminderSent, createdAt: c.createdAt, updatedAt: c.updatedAt,
      lastCustomerAt: c.lastCustomerAt, resolvedAt: c.resolvedAt, invalidPinAttempts: c.invalidPinAttempts,
    };
  }
  private fromRow(r: any): Conversation {
    return {
      id: r.id, awb: r.awb, tmsKeyHash: r.tmsKeyHash,
      tmsApiKey: decryptSecret(r.tmsApiKey, this.appSecret), brand: r.brand,
      reasonCode: r.reasonCode, language: r.language, state: r.state,
      pending: r.pending ?? null, lastInterpretation: r.lastInterpretation ?? null,
      owner: r.owner ?? null, reminderSent: !!r.reminderSent, createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt), lastCustomerAt: r.lastCustomerAt ? Number(r.lastCustomerAt) : null,
      resolvedAt: r.resolvedAt ? Number(r.resolvedAt) : null, invalidPinAttempts: Number(r.invalidPinAttempts || 0),
    };
  }

  async createConversation(c: Conversation) {
    await this.db.insert(schema.conversations).values(this.convRow(c));
    return c;
  }
  async getConversation(id: string) {
    const rows = await this.db.select().from(schema.conversations).where(eq(schema.conversations.id, id));
    return rows[0] ? this.fromRow(rows[0]) : null;
  }
  async getConversationByAwb(awb: string, keyHash: string) {
    // Indexed lookup on (awb, tms_key_hash) instead of scanning every row for the AWB.
    const r = await this.pool.query(
      'SELECT * FROM conversations WHERE awb = $1 AND tms_key_hash = $2 ORDER BY created_at DESC LIMIT 1',
      [awb, keyHash],
    );
    return r.rows[0] ? this.fromRow(r.rows[0]) : null;
  }
  async getOpenConversationByAwb(awb: string, keyHash: string) {
    const c = await this.getConversationByAwb(awb, keyHash);
    if (!c) return null;
    return ['RESOLVED', 'RTO_CONFIRMED', 'OPTED_OUT', 'CLOSED_POLITE'].includes(c.state) ? null : c;
  }
  async updateConversation(c: Conversation) {
    await this.db.update(schema.conversations).set(this.convRow(c)).where(eq(schema.conversations.id, c.id));
  }
  async listConversations(_f: ConversationFilter = {}) {
    const rows = await this.db.select().from(schema.conversations).orderBy(schema.conversations.updatedAt);
    let arr = rows.map((r) => this.fromRow(r));
    if (_f.reason) arr = arr.filter((c) => c.reasonCode === _f.reason);
    if (_f.state) arr = arr.filter((c) => c.state === _f.state);
    if (_f.brand) arr = arr.filter((c) => c.brand.toLowerCase().includes(_f.brand!.toLowerCase()));
    if (_f.language) arr = arr.filter((c) => c.language === _f.language);
    if (_f.human) arr = arr.filter((c) => !!c.owner || c.state === 'HUMAN_HANDOFF');
    return arr;
  }
  async addMessage(m: Message) {
    await this.db.insert(schema.messages).values({ id: m.id, conversationId: m.conversationId, role: m.role, text: m.text, at: m.at, meta: m.meta ?? null });
    return m;
  }
  async listMessages(conversationId: string) {
    const rows = await this.db.select().from(schema.messages).where(eq(schema.messages.conversationId, conversationId)).orderBy(schema.messages.at);
    return rows.map((r) => ({ id: r.id, conversationId: r.conversationId, role: r.role as Message['role'], text: r.text, at: Number(r.at), meta: (r.meta as any) ?? undefined }));
  }
  async createOperation(op: Operation) {
    await this.db.insert(schema.operations).values({
      id: op.id, conversationId: op.conversationId, awb: op.awb, type: op.type, idempotencyKey: op.idempotencyKey,
      status: op.status, payload: op.payload, attempts: op.attempts, lastError: op.lastError,
      externalStatus: op.externalStatus, createdAt: op.createdAt, updatedAt: op.updatedAt,
    });
    return op;
  }
  async updateOperation(op: Operation) {
    await this.db.update(schema.operations).set({
      type: op.type, status: op.status, payload: op.payload, attempts: op.attempts,
      lastError: op.lastError, externalStatus: op.externalStatus, updatedAt: op.updatedAt,
    }).where(eq(schema.operations.id, op.id));
  }
  async getOperation(id: string) {
    const rows = await this.db.select().from(schema.operations).where(eq(schema.operations.id, id));
    return rows[0] ? this.fromOp(rows[0]) : null;
  }
  async claimOperation(id: string, from: OperationStatus[], staleInProgressMs = 5 * 60_000) {
    const now = Date.now();
    const r = await this.pool.query(
      `UPDATE operations SET status = 'IN_PROGRESS', attempts = attempts + 1, updated_at = $3
       WHERE id = $1 AND (status = ANY($2::text[]) OR (status = 'IN_PROGRESS' AND updated_at <= $4))
       RETURNING id`,
      [id, from, now, now - staleInProgressMs],
    );
    return (r.rowCount ?? 0) > 0;
  }
  private fromOp(r: any): Operation {
    return {
      id: r.id, conversationId: r.conversationId, awb: r.awb, type: r.type, idempotencyKey: r.idempotencyKey,
      status: r.status, payload: r.payload, attempts: Number(r.attempts || 0), lastError: r.lastError ?? null,
      externalStatus: r.externalStatus ?? null, createdAt: Number(r.createdAt), updatedAt: Number(r.updatedAt),
    };
  }
  async findOperationByIdempotencyKey(key: string) {
    const rows = await this.db.select().from(schema.operations).where(eq(schema.operations.idempotencyKey, key));
    return rows[0] ? this.fromOp(rows[0]) : null;
  }
  async listOperations(conversationId?: string) {
    const rows = conversationId
      ? await this.db.select().from(schema.operations).where(eq(schema.operations.conversationId, conversationId)).orderBy(schema.operations.createdAt)
      : await this.db.select().from(schema.operations).orderBy(schema.operations.createdAt);
    return rows.map((r) => this.fromOp(r));
  }
  async markNdrIngested(ndrId: string, awb: string) {
    const r = await this.pool.query(
      'INSERT INTO ingested_ndr_events (ndr_id, awb, ingested_at) VALUES ($1, $2, $3) ON CONFLICT (ndr_id) DO NOTHING RETURNING ndr_id',
      [ndrId, awb, Date.now()],
    );
    return (r.rowCount ?? 0) > 0;
  }
  async addTimeline(e: TimelineEvent) {
    await this.db.insert(schema.timelineEvents).values({ id: e.id, conversationId: e.conversationId, awb: e.awb, event: e.event, detail: e.detail, at: e.at });
    return e;
  }
  async listTimeline(conversationId: string) {
    const rows = await this.db.select().from(schema.timelineEvents).where(eq(schema.timelineEvents.conversationId, conversationId)).orderBy(schema.timelineEvents.at);
    return rows.map((r) => ({ id: r.id, conversationId: r.conversationId, awb: r.awb, event: r.event, detail: r.detail, at: Number(r.at) }));
  }
  async getShipmentTimeline(awb: string, opts: { tmsKeyHash?: string; limit?: number } = {}) {
    const limit = Math.min(Math.max(1, opts.limit ?? 200), 1000);
    const r = await this.pool.query(
      `SELECT t.id, t.conversation_id, t.awb, t.event, t.detail, t.at
       FROM timeline_events t JOIN conversations c ON c.id = t.conversation_id
       WHERE t.awb = $1 AND ($2::text IS NULL OR c.tms_key_hash = $2)
       ORDER BY t.at ASC, t.event ASC, t.conversation_id ASC, t.id ASC LIMIT $3`,
      [awb, opts.tmsKeyHash || null, limit],
    );
    return r.rows.map((x) => ({
      id: x.id, conversationId: x.conversation_id, awb: x.awb, event: x.event, detail: x.detail, at: Number(x.at),
    }));
  }
  async upsertShipmentCache(c: ShipmentCache) {
    await this.db.insert(schema.shipmentCache).values({
      awb: c.awb, brand: c.brand, reasonCode: c.reasonCode, status: c.status,
      paymentMode: c.paymentMode, language: c.language, updatedAt: c.updatedAt,
    }).onConflictDoUpdate({
      target: schema.shipmentCache.awb,
      set: { brand: c.brand, reasonCode: c.reasonCode, status: c.status, paymentMode: c.paymentMode, language: c.language, updatedAt: c.updatedAt },
    });
  }
  async getShipmentCache(awb: string) {
    const rows = await this.db.select().from(schema.shipmentCache).where(eq(schema.shipmentCache.awb, awb));
    const r = rows[0];
    return r ? { awb: r.awb, brand: r.brand, reasonCode: r.reasonCode, status: r.status, paymentMode: r.paymentMode, language: r.language, updatedAt: Number(r.updatedAt) } : null;
  }
  async listShipmentCaches() {
    const rows = await this.db.select().from(schema.shipmentCache).orderBy(schema.shipmentCache.updatedAt);
    return rows.map((r) => ({ awb: r.awb, brand: r.brand, reasonCode: r.reasonCode, status: r.status, paymentMode: r.paymentMode, language: r.language, updatedAt: Number(r.updatedAt) }));
  }
  async listProviderProfiles() {
    const r = await this.pool.query('SELECT * FROM ai_provider_profiles ORDER BY created_at');
    return r.rows.map(mapProviderRow);
  }
  async getProviderProfile(id: string) {
    const r = await this.pool.query('SELECT * FROM ai_provider_profiles WHERE id = $1', [id]);
    return r.rows[0] ? mapProviderRow(r.rows[0]) : null;
  }
  async upsertProviderProfile(p: import('../types.js').StoredProviderProfile) {
    await this.pool.query(
      `INSERT INTO ai_provider_profiles (id, name, type, base_url, api_key_enc, model, fallback_model, enabled, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET name=$2, type=$3, base_url=$4, api_key_enc=$5, model=$6,
         fallback_model=$7, enabled=$8, updated_at=$10`,
      [p.id, p.name, p.type, p.baseUrl, p.apiKeyEnc, p.model, p.fallbackModel, p.enabled, p.createdAt, p.updatedAt],
    );
  }
  async deleteProviderProfile(id: string) {
    await this.pool.query('DELETE FROM ai_provider_profiles WHERE id = $1', [id]);
  }
  async getActiveProvider() {
    const r = await this.pool.query("SELECT active_profile_id, active_model, updated_at FROM ai_runtime_settings WHERE id = 'active'");
    const row = r.rows[0];
    return { profileId: row?.active_profile_id ?? null, model: row?.active_model ?? null, updatedAt: Number(row?.updated_at ?? 0) };
  }
  async setActiveProvider(profileId: string | null, model: string | null) {
    await this.pool.query(
      `INSERT INTO ai_runtime_settings (id, active_profile_id, active_model, updated_at) VALUES ('active',$1,$2,$3)
       ON CONFLICT (id) DO UPDATE SET active_profile_id=$1, active_model=$2, updated_at=$3`,
      [profileId, model, Date.now()],
    );
  }
  async listBrandConfigs() {
    const r = await this.pool.query('SELECT * FROM brand_configs ORDER BY name');
    return r.rows.map(mapBrandRow);
  }
  async getBrandConfig(name: string) {
    const r = await this.pool.query('SELECT * FROM brand_configs WHERE name = $1', [name]);
    return r.rows[0] ? mapBrandRow(r.rows[0]) : null;
  }
  async upsertBrandConfig(b: import('../types.js').BrandRecord) {
    await this.pool.query(
      `INSERT INTO brand_configs (name, tone, languages, allowed_actions, enabled, created_at, updated_at)
       VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7)
       ON CONFLICT (name) DO UPDATE SET tone=$2, languages=$3::jsonb, allowed_actions=$4::jsonb, enabled=$5, updated_at=$7`,
      [b.name, b.tone, JSON.stringify(b.languages), JSON.stringify(b.allowedActions), b.enabled, b.createdAt, b.updatedAt],
    );
  }
  async deleteBrandConfig(name: string) {
    await this.pool.query('DELETE FROM brand_configs WHERE name = $1', [name]);
  }
  async close() { await this.pool.end().catch(() => undefined); }
}
