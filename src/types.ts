export type Lang = 'en' | 'hi' | 'hinglish' | 'ta';
export type Slot = 'morning' | 'afternoon' | 'evening';
export type ReasonCode =
  | 'CUSTOMER_NOT_REACHABLE'
  | 'ADDRESS_ISSUE'
  | 'FUTURE_DELIVERY_REQUESTED'
  | 'CUSTOMER_REFUSED'
  | 'COD_NOT_READY';

export type Intent =
  | 'RESCHEDULE_REQUESTED'
  | 'ADDRESS_CORRECTION_REQUESTED'
  | 'PREPAID_REQUESTED'
  | 'REFUSAL_CONFIRMED'
  | 'NEVER_ORDERED'
  | 'UNCLEAR'
  | 'HUMAN_HANDOFF'
  | 'OPT_OUT'
  | 'ABUSE'
  | 'DISCOUNT_DEMAND'
  | 'OFF_TOPIC'
  | 'CONFIRM_YES'
  | 'CONFIRM_NO'
  | 'GREETING'
  | 'STATUS_QUERY';

export interface AddressData {
  line1?: string;
  landmark?: string;
  city?: string;
  pincode?: string;
}

export interface ReattemptData {
  /** YYYY-MM-DD (IST) */
  date?: string;
  /** days from today (IST), e.g. 1 = tomorrow, 2 = day after tomorrow */
  dayOffset?: number;
  slot?: Slot;
}

export interface Interpretation {
  intent: Intent;
  language: Lang;
  confidence: number; // 0..1
  reattempt?: ReattemptData;
  address?: AddressData;
  paymentMode?: string;
  reasonNote?: string;
  needsHuman: boolean;
  missingFields: string[];
  source: 'llm' | 'deterministic' | 'mock';
}

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark?: string;
  attempt_no?: number;
  attempted_at?: string;
  payment_mode?: string;
  cod_amount?: number;
  customer?: { name?: string; phone?: string; preferred_language?: string | null };
  address?: { line1?: string; landmark?: string; city?: string; pincode?: string };
  items?: { sku?: string; name?: string; qty?: number }[];
  status?: string;
}

export interface ShipmentInfo {
  awb: string;
  brand?: string;
  status: string; // NDR | REATTEMPT_SCHEDULED | RTO_CONFIRMED | ...
  payment_mode?: string;
  cod_amount?: number;
  address?: { line1?: string; landmark?: string; city?: string; pincode?: string };
  next_attempt?: { date: string; slot: string } | null;
  opted_out?: boolean;
  payment_link?: string | null;
  timeline?: { at: string; event: string; detail?: string }[];
}

export type OperationType = 'REATTEMPT' | 'ADDRESS_UPDATE' | 'PAYMENT_MODE_PREPAID' | 'RTO_CONFIRM' | 'OPT_OUT';
export type OperationStatus = 'PENDING' | 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' | 'RECONCILIATION_REQUIRED';

export type ConversationState =
  | 'OPEN'
  | 'COLLECTING'
  | 'AWAITING_CONFIRMATION'
  | 'RESOLVED'
  | 'RTO_CONFIRMED'
  | 'OPTED_OUT'
  | 'CLOSED_POLITE'
  | 'HUMAN_HANDOFF'
  | 'UNRESPONSIVE'
  | 'TOO_MANY_INVALID';

export interface PendingAction {
  type: OperationType;
  reattempt?: ReattemptData;
  address?: AddressData;
  reason?: string;
}

export interface Conversation {
  id: string;
  awb: string;
  tmsKeyHash: string;
  /** raw key retained server-side only (never logged/returned). Empty in simulator-derived masked views. */
  tmsApiKey: string;
  brand: string;
  reasonCode: ReasonCode;
  language: Lang;
  state: ConversationState;
  pending: PendingAction | null;
  lastInterpretation: Interpretation | null;
  owner: string | null; // operator id when human-taken-over
  reminderSent: boolean;
  createdAt: number;
  updatedAt: number;
  lastCustomerAt: number | null;
  resolvedAt: number | null;
  invalidPinAttempts: number;
}

export interface Message {
  id: string;
  conversationId: string;
  role: 'customer' | 'agent' | 'operator';
  text: string;
  at: number;
  meta?: Record<string, unknown>;
}

export interface Operation {
  id: string;
  conversationId: string;
  awb: string;
  type: OperationType;
  idempotencyKey: string;
  status: OperationStatus;
  payload: Record<string, unknown>;
  attempts: number;
  lastError: string | null;
  externalStatus: string | null;
  createdAt: number;
  updatedAt: number;
}

/** Persisted brand-level configuration record (G11). */
export interface BrandRecord {
  name: string;
  tone: 'polite' | 'friendly' | 'formal';
  languages: string[];
  allowedActions: OperationType[];
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Persisted AI provider profile (credential field holds AES-256-GCM ciphertext). */
export interface StoredProviderProfile {
  id: string;
  name: string;
  type: string; // nvidia | lmstudio | custom
  baseUrl: string;
  apiKeyEnc: string | null;
  model: string;
  fallbackModel: string | null;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ActiveProviderSetting {
  profileId: string | null;
  model: string | null;
  updatedAt: number;
}

export interface TimelineEvent {
  id: string;
  conversationId: string;
  awb: string;
  event: string;
  detail: string;
  at: number;
}
