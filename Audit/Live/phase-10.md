# Phase 10 Audit — Webhook and Polling Resilience

Baseline: `main` @ `f7f5c48` · Date: 2026-12-22 · Auditor: Natasha

## 1. Objective
Establish that NDR ingestion stays reliable when webhook events are duplicated, delayed, lost or
delivered out of order, and that polling recovery does not create duplicate conversations.

## 2. Existing behaviour
- Webhook: `POST /api/webhooks/tms` accepted `{ndr:{awb,reason_code,...}}` and called
  `startFromNdrEvent`, which returned an existing **open** conversation for the shipment or created one.
- Polling: `POST /api/admin/poll` (and the optional `POLL_NDR_MINUTES` loop) pages through open NDRs and
  calls the same function.
- Dedupe therefore relied on an *open conversation existing*. Once a conversation was resolved, a
  replayed event for the same NDR created a **new** conversation. There was no durable record of which
  logical NDR events had been ingested.

## 3. Findings
| ID | Severity | Finding |
|---|---|---|
| P10-01 | High | A replayed/duplicated NDR event after the first conversation closed created a second conversation (duplicate customer contact). |
| P10-02 | Medium | Webhook and polling had no shared durable dedupe; concurrent duplicate deliveries could both create conversations. |
| P10-03 | Low | Events for *different* NDR ids delivered out of order are treated as separate events (no attempted_at ordering). |
| P10-04 | Informational | The TMS webhook may drop events (client brief); polling is the recovery path. Both paths share the same verified TMS client. |

## 4. Evidence
Code inspection of `startFromNdrEvent` (no ndr_id tracking); checks reproducing duplicate-after-closure
(failed before the fix) and concurrent webhooks.

## 5. Root cause
Dedupe was derived from mutable conversation state instead of the identity of the logical event.

## 6. Owner requirements vs engineering decisions
- OWNER REQUIREMENT: webhook or polling ingestion; no duplicate logical customer conversations.
- ENGINEERING RECOMMENDATION: durable `ingested_ndr_events(ndr_id PRIMARY KEY)` with an atomic
  `INSERT … ON CONFLICT DO NOTHING RETURNING`, shared by both ingestion paths; a synthetic id
  (`awb|reason|attempted_at`) when the payload lacks `ndr_id`.
- AGENT IMPLEMENTATION CHOICE: on a duplicate, return the latest conversation for the shipment and
  mark the response `duplicate: true` rather than erroring.

## 7. Implemented changes
- `src/db/schema.ts`: `ingested_ndr_events` (+ index), migration `0001` applied to Neon.
- `src/store/{store,pg}.ts`: `markNdrIngested`.
- `src/services/conversations.ts`: `startFromNdrEvent` returns `IngestResult {conversation, created, duplicate}`.
- `src/app.ts`: webhook returns `duplicate`; poll counts `created`; sandbox seed uses the result.
- `scripts/checks.ts`: regressions.

## 8. Changed files
`src/db/schema.ts`, `src/store/store.ts`, `src/store/pg.ts`, `src/services/conversations.ts`,
`src/app.ts`, `drizzle/0001_fine_trish_tilby.sql` (+ meta), `scripts/checks.ts`.

## 9. Commits
`ff806ba` (implementation and tests).

## 10. Tests executed
| Test | Environment | Result |
|---|---|---|
| Webhook creates a conversation, duplicate returns the same id (`duplicate=true`) | Simulator | PASS |
| Replay of the same event after the conversation was resolved → same conversation, no new one | Simulator | PASS (failed before the fix) |
| Two concurrent identical webhooks → exactly one conversation | Simulator | PASS |
| Poll twice → second creates 0 duplicates | Simulator | PASS |
| Malformed webhook → 400 | Simulator | PASS |
| Regression suite | Simulator/memory | PASS 39/39 |

## 11. Actual results
All ingestion regressions pass; poll is idempotent; replay after closure no longer duplicates.

## 12. Limitations
- Out-of-order events with different NDR ids are not ordered against shipment state (P10-03).
- Webhook delivery itself is not authenticated beyond an optional `x-tms-key` header (pilot).
- Polling against the live TMS was not executed at full volume (2,000 NDRs, 30 req/min); the shared
  provider code is live-verified and the simulator path is exercised. The TMS only offers webhook
  registration plus polling; no delivery guarantees.
- `ingested_ndr_events` grows without pruning (no retention policy).

## 13. Unresolved risks
A stale event for a *new* NDR id could still re-open a shipment; TMS webhook drops are mitigated by polling only if polling is enabled.

## 14. Final disposition
**COMPLETE WITH LIMITATIONS.**
