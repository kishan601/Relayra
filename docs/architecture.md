# Relayra Architecture

Modular monolith: one Node/Express process serves the API, the evaluator
endpoints, background reminder/polling tickers, and the built React client.
Postgres (Drizzle) is the store when `DATABASE_URL` is set; an in-memory store
with the identical interface is the fallback so the evaluator contract never
depends on DB availability.

## Modules

| Module | Responsibility |
|---|---|
| `src/tms/client.ts` | `TmsProvider` interface + competition provider: auth, per-key token-bucket pacing (~30/min), Retry-After, bounded backoff+jitter, Idempotency-Key on writes, ambiguous-write errors |
| `src/tms/simulator.ts` | Local simulator behind the same interface; seed NDRs, documented validation rules, failure injection (`flaky5xx`, `lostResponse`, `rateLimitOnce`), idempotency dedupe |
| `src/llm/deterministic.ts` | Multilingual (EN/HI/Hinglish/TA) rule parser: intents, dates/slots, address+pincode extraction, STOP/abuse/discount lexicons |
| `src/llm/nvidia.ts` | NVIDIA NIM provider (OpenAI-compatible `/chat/completions`), defensive JSON extraction, Zod schema, one bounded repair attempt, 404 circuit-break to fallback model |
| `src/llm/reasoning.ts` | Deterministic-first merging: high-confidence deterministic wins; LLM consulted for ambiguous messages; STOP decided before any model call |
| `src/services/conversations.ts` | Deterministic orchestrator: state machine (OPEN → COLLECTING → AWAITING_CONFIRMATION → RESOLVED/RTO/OPTED_OUT/…), validation, confirm-first execution, operation ledger, reconciliation, timeline, reminders, takeover, metrics |
| `src/store/*`, `src/db/schema.ts` | Store interface; memory + Postgres/Drizzle implementations; migrations in `drizzle/` |
| `src/app.ts` | `/api/eval/*` (exact competition contract), ops/customer APIs, webhook + polling ingestion, static client |
| `src/config/brands.ts` | Per-brand tone/languages/allowed-actions (OPT_OUT always allowed) |
| `client/` | React+TS+Tailwind ops console (metrics, filters, conversation view, takeover) and WhatsApp-style customer chat |

## State machine (per conversation)

`OPEN` (opening sent) → `COLLECTING` (missing fields requested) →
`AWAITING_CONFIRMATION` (validated summary presented) → customer confirms →
execute → `RESOLVED` | `RTO_CONFIRMED`. Side exits: `OPTED_OUT` (STOP),
`CLOSED_POLITE` (abuse), `HUMAN_HANDOFF` (customer/ops), `UNRESPONSIVE`
(no reply after one reminder). A per-conversation async lock serialises
message processing; takeover ownership is checked (409) to prevent two
operators acting on one case.

## Write path & reconciliation

Customer message → interpretation → application validation (IST today..+3,
no Sundays; 6-digit + live pincode serviceability; completeness) → summary
confirmation → operation ledger row (stable idempotency key derived from
conversation + type + payload hash) → TMS call → on ambiguous failure the
operation is `UNKNOWN`; the shipment is re-read and compared with the expected
post-state; only if not applied is the call retried (same key); still-ambiguous
→ `RECONCILIATION_REQUIRED` and the customer is told we are verifying — never a
false success or false failure. Successful required state match → `SUCCEEDED`.

## Data model

Local DB holds conversation state, messages, interpretation snapshots, pending
validated actions, the operation ledger, timeline events, and a shipment cache
for console lists. The external TMS remains authoritative for shipment state;
the cache is refreshed from TMS responses and is never written back as truth.

## Safety boundaries

Model output is untrusted: schema-validated, merged conservatively, and only
ever *proposes* intents/fields. Deterministic code owns permissions, date/
pincode rules, brand action allow-lists, idempotency, execution and final
customer wording for outcomes. PII (phone/email) is masked before prompts and
in logs; TMS keys are stored server-side only (hash used for scoping) and never
returned by APIs.
