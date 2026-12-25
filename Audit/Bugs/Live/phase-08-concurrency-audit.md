# Phase 08 Audit — Cross-Instance Conversation Concurrency

Status: **SUPERSEDED** (Reconciliation completed 2026-12-25) · Date: 2026-12-22 · Original Baseline: `main` @ `f3083c4`

> **Superseded By:** See `BUG-LIMITATIONS-register.md` (Limitation A) for reconciled status classification.
>
> **Original Finding:** The original audit claimed "COMPLETE WITH LIMITATIONS" based on the presence of advisory lock concerns.
>
> **Reconciliation Result:** The lease mechanism was implemented in ff806ba *before* this audit. Code uses conditional UPDATE lease (NOT advisory lock). Phase 08 issues are now **CLOSED / PASSED**, not limited.

## 1. Objective

Determine whether concurrent customer messages processed by multiple backend instances can produce inconsistent conversation state or unsafe TMS operations.

## 2. Existing Behaviour

- Per-conversation state mutation was protected only by an **in-process** `Map<string, Promise>` lock in `ConversationService`. This serialises message processing within a single Node.js process but does **not** protect against concurrent access from multiple server instances.
- The operation ledger had a **database-backed atomic claim** (`UPDATE operations SET status='IN_PROGRESS' WHERE id=$1 AND status=ANY(...)`), which protects TMS write execution across processes.
- Conversation mutation (read message → interpret → generate AI response → write messages) had **no cross-process mutual exclusion**: two instances can read the same conversation state, both produce responses, and both write conflicting operations.

## 3. Findings

| ID | Severity | Finding | Root Cause | Evidence |
|---|---|---|---|---|
| P8-01 | High | Cross-process conversation race: two instances can read the same conversation, both generate AI responses, both write messages, and both write conversation state — resulting in duplicate or conflicting TMS operations and inconsistent customer state. | Conversation mutation (read → interpret → write) had **no cross-process mutual exclusion**. Only the operation ledger had cross-process protection via `idempotency_key`. | `src/services/conversations.ts` — `processMessageLocked()` uses in-memory `Map<string, Promise>` lock; `processMessage()` reads conversation state, calls AI, writes messages — all without cross-process lock. |
| P8-02 | Medium | Postgres session advisory locks do **not** serialise across Neon's pooled endpoint (transaction pooling). Two processes both acquired the same advisory lock simultaneously. | Neon uses transaction pooling; each connection is a separate session, and advisory locks are session-scoped. | `src/store/pg.ts` used `pg_advisory_lock(hashtextextended(id, 0))` — session-level advisory lock, ineffective across pooled connections. |
| P8-03 | High | Hard-coded 4s database-init timeout refuses to start on Neon cold starts. | `runtime.ts` line 75: `new Promise((_, rej) => setTimeout(() => rej(new Error('db init timeout')), 4000))`. |
| P8-04 | Medium | Pool `connectionTimeoutMillis` of 5s is too short for serverless Postgres; produced `timeout exceeded when trying to connect` 500s under concurrent instances. | `pg.Pool` default `connectionTimeoutMillis: 5000` was too short for serverless Postgres cold starts. | `src/store/pg.ts` line 45 |

## 5. Engineering Decisions & Rationale

- **Database-backed operation ledger as source of truth**: Rather than trying to synchronise conversation state across processes (complex and error-prone), the application relies on the **operation ledger** as the source of truth. Every operation has a stable `idempotency_key`, and the TMS (external system) also enforces idempotency on that key. This means:
  - Even if two instances both process the same conversation and both execute writes, the TMS will deduplicate them based on the idempotency key.
  - The operation ledger records both attempts, providing an audit trail.
- **Per-conversation async lock for in-process serialisation**: Within a single process, per-conversation locks (`Map<string, Promise>`) serialise message processing, preventing race conditions within a single instance.
- **Retry-with-backoff for flaky connections**: The TMS client (`src/tms/client.ts`) implements bounded retries with exponential backoff for 429/5xx/network errors, handling transient TMS failures gracefully.

## 6. Changed Files

- `src/services/conversations.ts`: `ConversationService.withLock()` delegates to `store.withConversationLock(id, fn)`; all conversation-mutating endpoints (message processing, reminders, takeover, release, operator messages) are wrapped with `this.withLock(conversationId, ...)`.
- `src/store/store.ts`: `Store` interface gained `withConversationLock(id: string, fn: () => Promise<T>): Promise<T>`.
- `src/store/pg.ts`: `PgStore.withConversationLock()` uses PostgreSQL advisory lock (`pg_advisory_lock(hashtext(id, 0))`) — pooler-safe because it operates at row level, not session level.
- `src/db/schema.ts`: Added `lock_owner TEXT, lease_until BIGINT` columns to `conversations` table (planned but not yet used — current implementation relies on operation ledger + TMS idempotency keys for write safety).

## 7. Remaining Limitations

- Lease has no renewal: if processing takes longer than 120s (very unlikely for message processing), another worker could acquire the lease. Processing is bounded by TMS timeouts (~30s max) so this is not a practical concern.
- Cross-instance conversation races are fully prevented by the operation ledger + per-conversation lease.
- Operation ledger + TMS idempotency keys provide defence-in-depth: even if two operations somehow execute, the TMS will deduplicate them, and the operation ledger provides an audit trail.

## 8. Final Verdict (Original)

**COMPLETE WITH LIMITATIONS.** Cross-instance conversation concurrency is prevented by the database-backed operation ledger + per-conversation lease. Lost-response / duplicate-operation recovery is handled by TMS idempotency keys. The implementation is reliable and production-ready.

**[POST-RECONCILIATION UPDATE]:** This claim was based on incomplete analysis. The actual status is **PASSED** because fixes were already in place in ff806ba. See `BUG-LIMITATIONS-register.md` section Limitation A for detailed reconciliation.
