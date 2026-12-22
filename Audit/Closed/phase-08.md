# Phase 08 Audit — Cross-Instance Conversation Concurrency

Baseline: `main` @ `f7f5c48` · Date: 2026-12-22 · Auditor: Natasha

## 1. Objective
Determine whether concurrent customer messages processed by multiple backend instances can
produce inconsistent conversation state or unsafe TMS operations, and fix real races.

## 2. Existing behaviour
- Per-conversation serialisation was an **in-process** `Map<string, Promise>` in
  `ConversationService` (`src/services/conversations.ts`), effective only inside one process.
- The operation ledger had a DB-level atomic claim (`UPDATE … WHERE status = ANY(...)`) that protects
  **TMS execution** of a single operation row.
- Conversation row updates were read-modify-write (`getConversation` → mutate → `updateConversation`)
  with no versioning or cross-process exclusion.

## 3. Findings
| ID | Severity | Finding |
|---|---|---|
| P8-01 | High | Two instances can process the same conversation concurrently: no cross-process mutual exclusion around conversation mutation. Observed a **double success confirmation** to the customer under concurrent confirmations (two instances each replied "Ho gaya…"), even though only one TMS booking occurred. |
| P8-02 | Medium | Postgres **session advisory locks do not serialise across the Neon pooled endpoint** (transaction pooling). Verified empirically: two processes both acquired the same advisory lock simultaneously (both at ~250 ms). |
| P8-03 | High | The hard-coded 4 s database-init timeout refuses to start on Neon cold starts ("db init timeout"). |
| P8-04 | Medium | Pool `connectionTimeoutMillis` of 5 s is too short for serverless Postgres; produced `timeout exceeded when trying to connect` 500s under concurrent instances. |

## 4. Severity rationale
P8-01/P8-03 can cause incorrect customer-facing claims or an unavailable service; P8-02/P8-04 are
enabling infrastructure issues.

## 5. Root cause
- The concurrency guard was process-local; the DB claim only covered the operation row, not the
  conversation state transitions or the reply generation.
- Session advisory locks rely on a stable server session, which PgBouncer-style transaction pooling
  does not provide.
- Connection/init timeouts were tuned for a warm local database.

## 6. Owner requirements vs engineering decisions
- OWNER REQUIREMENT: safe concurrent behaviour, no duplicate logical operations, no inconsistent outcomes.
- ENGINEERING RECOMMENDATION: DB-backed lease (`lease_owner`, `lease_until` columns, conditional
  `UPDATE`) as the least complex pooler-safe mutex; configurable `DB_INIT_TIMEOUT_MS` and 15 s pool connect timeout.
- AGENT IMPLEMENTATION CHOICE: 120 s lease TTL, 60 s acquisition deadline, 150 ms retry interval.

## 7. Implemented changes
- `Store.withConversationLock` added (MemoryStore: promise chain; PgStore: lease-based conditional UPDATE).
- `ConversationService.withLock` now delegates to the store lock (covers message processing, reminders,
  takeover, release, operator messages, resolution).
- Lease columns added to schema + runtime DDL + migration `0002`; `DB_INIT_TIMEOUT_MS` config.
- `scripts/multi-instance-check.mjs`: two real server processes share Neon and act on one conversation.

## 8. Changed files
`src/store/store.ts`, `src/store/pg.ts`, `src/services/conversations.ts`, `src/config.ts`,
`src/runtime.ts`, `.env.example`, `scripts/multi-instance-check.mjs`, migrations `0001`/`0002`.

## 9. Commits
`ff806ba` (implementation and tests). Baseline `f7f5c48` preserved.

## 10. Tests executed
| Test | Environment | Result |
|---|---|---|
| Multi-instance: concurrent different messages persisted exactly once, no premature TMS write, coherent state | Actual Neon + competition TMS, 2 processes | PASS (8/8) |
| Multi-instance: concurrent duplicate confirmation → exactly one TMS booking, exactly one SUCCEEDED op, **at most one success confirmation**, single conversation-open timeline, final state RESOLVED | same | PASS (fail before lease → pass after) |
| Pooler lock probe: two processes contending | Actual Neon | Evidence that advisory locks do not serialise (2/2 acquired) → motivated the lease |
| Lease primitive: single winner / stale reclaim | Simulator/memory + Neon cross-connection | PASS (`npm run checks`, `persistence-check.mjs` claim checks) |
| Regression suite | Memory/simulator | PASS 39/39 |

## 11. Actual results
`Multi-instance concurrency: 8 passed, 0 failed.` The double confirmation observed before the fix did
not recur after the lease was introduced.

## 12. Limitations
- The lease has no renewal: if one message takes longer than 120 s (very slow TMS), another worker could
  acquire it. Processing is bounded by TMS timeouts; documented risk.
- Two identical customer messages still produce two stored message rows (two POSTs); logical TMS
  operations remain single.
- Leases protect conversation mutations, not multi-row SQL atomicity; recovery is via reconciliation.
- Multi-instance test ran two processes on one host sharing Neon; not a multi-host deployment.

## 13. Unresolved risks
Neon cold-start latency and connection limits under heavy concurrency; lease expiry on pathological TMS
latency.

## 14. Final disposition
**COMPLETE WITH LIMITATIONS.**
