# Persistence Audit

## Configuration & migrations
- Drizzle schema: 5 tables (conversations, messages, operations, timeline_events, shipment_cache)
  with FKs, indexes and a unique constraint on `operations.idempotency_key`.
- `npx drizzle-kit migrate` against a scratch Postgres 19 cluster (port 55433, temp data dir):
  **migrations applied successfully**.

## Restart-safety test (`scripts/persistence-check.mjs`, real Postgres + real competition TMS)
| Check | Result |
|---|---|
| Server uses Postgres store (not memory) | PASS |
| Confirm-first prompt before write | PASS |
| No TMS write before confirmation | PASS |
| Pending validated action persisted before restart | PASS |
| Conversation state survives restart | PASS |
| Message history survives restart | PASS |
| Pending re-attempt payload survives restart | PASS |
| Post-restart confirmation executes the write | PASS |
| Exactly one TMS booking after restart | PASS |
| Operation ledger persisted (`SUCCEEDED`) | PASS |
| Duplicate confirm after restart does not double-book | PASS |
| Ledger survives a second restart | PASS |

**11/11 passed.** The earlier "PG unavailable" limitation was resolved: the local service requires
an unknown password, but a scratch cluster started directly with `postgres.exe` works.

## Defect found (Critical)
`buildRuntime` silently falls back to the in-memory store whenever `DATABASE_URL` is unset or
unreachable (`catch → MemoryStore`). In a deployment that forgets to configure the DB, the service
reports healthy while every conversation and the idempotency ledger are lost on restart → F-01.
The fallback can therefore conceal a persistence failure (it did not in this test because Postgres
was reachable, but nothing in the code distinguishes the two situations).

## Other notes
- Sensitive data: `conversations.tms_api_key` is stored in plaintext (F-06).
- Retention: no purge policy for messages/timeline (P3; pilot data volume is small).
- Concurrent updates across processes are not locked (F-14).
