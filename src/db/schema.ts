import { pgTable, text, bigint, boolean, jsonb, index } from 'drizzle-orm/pg-core';

/**
 * Domain model. Local DB records conversation/orchestration state only;
 * the external TMS remains the source of truth for shipment state.
 */
export const conversations = pgTable('conversations', {
  id: text('id').primaryKey(),
  awb: text('awb').notNull(),
  tmsKeyHash: text('tms_key_hash').notNull(),
  tmsApiKey: text('tms_api_key').notNull(), // server-side only; never returned/logged. Encrypt at rest in production.
  brand: text('brand').notNull(),
  reasonCode: text('reason_code').notNull(),
  language: text('language').notNull(),
  state: text('state').notNull(),
  pending: jsonb('pending'),
  lastInterpretation: jsonb('last_interpretation'),
  owner: text('owner'),
  reminderSent: boolean('reminder_sent').notNull().default(false),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  lastCustomerAt: bigint('last_customer_at', { mode: 'number' }),
  resolvedAt: bigint('resolved_at', { mode: 'number' }),
  invalidPinAttempts: bigint('invalid_pin_attempts', { mode: 'number' }).notNull().default(0),
  // Cross-instance processing lease (pooler-safe mutex); not part of the domain object.
  leaseOwner: text('lease_owner'),
  leaseUntil: bigint('lease_until', { mode: 'number' }),
}, (t) => [
  index('conv_awb_idx').on(t.awb),
  index('conv_awb_key_idx').on(t.awb, t.tmsKeyHash),
]);

export const messages = pgTable('messages', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id').notNull().references(() => conversations.id),
  role: text('role').notNull(),
  text: text('text').notNull(),
  at: bigint('at', { mode: 'number' }).notNull(),
  meta: jsonb('meta'),
}, (t) => [index('msg_conv_idx').on(t.conversationId)]);

export const operations = pgTable('operations', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id').notNull().references(() => conversations.id),
  awb: text('awb').notNull(),
  type: text('type').notNull(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  status: text('status').notNull(),
  payload: jsonb('payload').notNull(),
  attempts: bigint('attempts', { mode: 'number' }).notNull().default(0),
  lastError: text('last_error'),
  externalStatus: text('external_status'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
}, (t) => [index('ops_conv_idx').on(t.conversationId), index('ops_awb_idx').on(t.awb)]);

export const timelineEvents = pgTable('timeline_events', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id').notNull().references(() => conversations.id),
  awb: text('awb').notNull(),
  event: text('event').notNull(),
  detail: text('detail').notNull(),
  at: bigint('at', { mode: 'number' }).notNull(),
}, (t) => [index('tl_conv_idx').on(t.conversationId)]);

/** Persistent brand-level conversation/action configuration (G11). */
export const brandConfigs = pgTable('brand_configs', {
  name: text('name').primaryKey(),
  tone: text('tone').notNull().default('polite'),
  languages: jsonb('languages').notNull(),
  allowedActions: jsonb('allowed_actions').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});

/** AI provider profiles (credential field is AES-256-GCM ciphertext). */
export const aiProviderProfiles = pgTable('ai_provider_profiles', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  baseUrl: text('base_url').notNull(),
  apiKeyEnc: text('api_key_enc'),
  model: text('model').notNull(),
  fallbackModel: text('fallback_model'),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});

/** Active provider/model selection (single row, id = 'active'). */
export const aiRuntimeSettings = pgTable('ai_runtime_settings', {
  id: text('id').primaryKey(),
  activeProfileId: text('active_profile_id'),
  activeModel: text('active_model'),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});

/** Durable ingestion dedupe: one row per logical NDR event (webhook or poll). */
export const ingestedNdrEvents = pgTable('ingested_ndr_events', {
  ndrId: text('ndr_id').primaryKey(),
  awb: text('awb').notNull(),
  ingestedAt: bigint('ingested_at', { mode: 'number' }).notNull(),
}, (t) => [index('ingested_awb_idx').on(t.awb)]);

export const shipmentCache = pgTable('shipment_cache', {
  awb: text('awb').primaryKey(),
  brand: text('brand').notNull(),
  reasonCode: text('reason_code').notNull(),
  status: text('status').notNull(),
  paymentMode: text('payment_mode').notNull(),
  language: text('language').notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});
