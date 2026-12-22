# F-01 — Silent in-memory fallback (Critical)

- **Area:** Persistence
- **Defect:** `buildRuntime` caught any Postgres failure and silently switched to `MemoryStore`. A deployment with a typo in `DATABASE_URL`, or no DB at all, would report healthy while losing conversations and the idempotency ledger on every restart (duplicate TMS operations after restart).
- **Evidence:** `src/runtime.ts` catch block; `/api/health` reported `storeKind: memory` in default runs; persistence test (real PG) showed all state is durable when PG *is* used.
- **Root cause:** Availability-first fallback without an explicit opt-in or any operator-visible failure.
- **Fix:** `ALLOW_MEMORY_STORE` explicit opt-in. Unreachable configured DB → refuse to start unless opted in. No DB configured → allowed only outside production, with a warning (or when opted in).
- **Regression:** checks "F-01 fail-fast when DB unreachable without ALLOW_MEMORY_STORE" (assertion-based, PASS); persistence-check confirms PG path 12/12.
- **Status:** FIXED & VERIFIED.
