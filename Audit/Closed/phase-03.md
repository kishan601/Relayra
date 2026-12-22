# Phase 03 — Neon PostgreSQL Integration & Deployment Readiness

Auditor: Natasha · Date: 2026-12-22 · Previous phase: 02 (archived in `Audit/Closed/2026-12-22-phase2/`)

## 1. Objective and scope
Move Relayra from local Postgres testing to Neon PostgreSQL as the primary durable store; verify
migrations, restart persistence, idempotency and production fail-safe behaviour against the actual
Neon database. In scope: Neon connectivity/TLS, migration verification, APP_SECRET handling,
operation-claim concurrency, regressions. Out of scope: architecture redesign, ORM replacement,
frontend rework, unrelated Phase 2 issues.

## 2. Initial repository and database state
- Branch `main`, HEAD `f0f88b3`, working tree clean at start; all Phase 2 commits preserved.
- A Neon connection string had been placed in the working tree copy of `.env.example`
  (a tracked file, **uncommitted**; `git log -p -- .env.example` shows no Neon URL in history).
  It was moved to the git-ignored `.env` and the template restored to placeholders.
- Neon database: PostgreSQL **18.7** (aarch64-unknown-linux-gnu), database `neondb`, **no tables**
  in `public` before migration. Connection string: `postgresql://***@<project>-pooler.<region>.aws.neon.tech/neondb?sslmode=require&channel_binding=require` (redacted).

## 3. Neon configuration
| Setting | Value | Notes |
|---|---|---|
| `DATABASE_URL` | Neon pooled endpoint (redacted) | used by the application |
| `DATABASE_URL_DIRECT` | **not provided** | migrations were run against the pooled URL and succeeded; no endpoint was guessed or constructed |
| TLS | `sslmode=require` in URL | `pg-connection-string` 2.7 treats `require` as `verify-full` (certificate verified against system CAs; connection succeeded). A future pg9 will weaken this semantics (warning observed); `DATABASE_SSL_CA` enables explicit verify-full |
| `APP_SECRET` | generated locally, stored only in `.env` | never printed or committed |
| `ALLOW_MEMORY_STORE` | `false` | production-safe default |

## 4. Implementation changes
- `src/store/pg.ts`: `poolConfig()` TLS policy (URL sslmode honoured; Neon host without sslmode
  still gets TLS; optional CA → verify-full with sslmode stripped); `claimOperation()` atomic SQL claim.
- `src/store/store.ts`: `claimOperation` on the Store interface + MemoryStore (synchronous CAS).
- `src/services/conversations.ts`: execution now claims the operation atomically; recovery of
  `UNKNOWN`/`RECONCILIATION_REQUIRED`/stale `IN_PROGRESS` happens *after* the claim; a claim loss
  never produces a false success/failure; recovered operations finalize correctly.
- `src/config.ts` / `src/runtime.ts`: `DATABASE_URL_DIRECT`, `DATABASE_SSL_CA`; production refuses to
  start with a Postgres URL and no `APP_SECRET` (before any network call).
- `drizzle.config.ts`: migrations prefer `DATABASE_URL_DIRECT`.
- `.env.example` / `README.md`: documented `DATABASE_URL_DIRECT`, `DATABASE_SSL_CA`, `APP_SECRET`
  (stability implications), `ALLOW_MEMORY_STORE`.
- Scripts: `db-connect-check.mjs`, `db-schema-report.mjs` (never print credentials);
  `persistence-check.mjs` made non-destructive (reset only with `PERSIST_RESET=true`) and extended
  with a cross-connection claim test; `checks.ts` extended with TLS-policy, production-safety and
  claim regressions.

## 5. Findings and defects
| ID | Severity | Finding |
|---|---|---|
| P3-01 | High | Production could store TMS bearer keys in plaintext if `APP_SECRET` was unset (residual of F-06) |
| P3-02 | Medium | Neon credential left in a tracked working-tree file (`.env.example`); not committed |
| P3-03 | Medium | Cross-instance execution race: a unique idempotency key alone did not stop two workers from both executing/reconciling an operation (F-14) |
| P3-04 | Low | Operations stuck in `IN_PROGRESS` after a crash had no recovery path |
| P3-05 | Low | `pg` warns that `sslmode=require` semantics will change in pg9 (documented, no action needed now) |
| P3-06 | Info | Migrations via the pooled endpoint succeeded; `DATABASE_URL_DIRECT` remains recommended and supported |

## 6. Remediation history
| Finding | Fix | Commit |
|---|---|---|
| P3-01 | Fail-fast `APP_SECRET` check in production | `5c2bee8` |
| P3-02 | Moved to `.env` (git-ignored), template restored; no commit contains it. Password rotation recommended since it was written in a plaintext file | `12d1057` (docs only) |
| P3-03 | Atomic `UPDATE … WHERE status = ANY(...)` claim; single winner verified across two connections | `5c2bee8` |
| P3-04 | Stale `IN_PROGRESS` reclaim (5 min) + reconcile-before-retry | `5c2bee8` |
| P3-05 | CA support + documentation | `5c2bee8` |
| Regressions | TLS/production/claim checks | `7debd25` |

## 7. Database migration verification (against actual Neon)
- Server version: PostgreSQL 18.7.
- `npx drizzle-kit migrate` ran twice: both "migrations applied successfully" (second run is a no-op) → idempotent, no destructive change, no reset.
- Schema inventory (`scripts/db-schema-report.mjs`): tables `conversations, messages, operations, shipment_cache, timeline_events`; primary keys on all five; foreign keys `messages→conversations`, `operations→conversations`, `timeline_events→conversations`; `UNIQUE(operations.idempotency_key)`; indexes `conv_awb_idx, conv_awb_key_idx, msg_conv_idx, ops_conv_idx, ops_awb_idx, tl_conv_idx`; migration journal: 1 entry.
- Application connected and performed normal reads/writes (see §8).

## 8. Persistence and restart testing (executed against Neon)
`DATABASE_URL=<Neon> APP_SECRET=<set> node scripts/persistence-check.mjs` → **16/16 passed**:
confirm-first before write · no TMS write before confirmation · pending action persisted · state
survives restart · message history survives restart · pending re-attempt payload survives restart ·
post-restart confirmation executes the write · exactly one TMS booking · ledger persisted
(`SUCCEEDED`) · duplicate confirm does not double-book · ledger survives a second restart ·
TMS key encrypted at rest (`enc:v1:…`, AES-256-GCM) · claim: first worker wins · claim: second worker
excluded · attempts incremented exactly once · stale `IN_PROGRESS` reclaimable.
(The same script previously passed 11/11 on local Postgres in Phase 2; the encrypted-key and claim
checks are new.)

## 9. Security and configuration verification
Startup probes (Neon endpoint, redacted output):
| Scenario | Result |
|---|---|
| Neon reachable | starts, `storeKind=postgres` |
| Invalid credentials, no opt-in | **refuses**: "Database unavailable (password authentication failed …). Refusing to start with a volatile store." |
| Invalid credentials + `ALLOW_MEMORY_STORE=true` | starts with `storeKind=memory` (explicit escape hatch only) |
| Production + Neon URL + no `APP_SECRET` | **refuses**: "APP_SECRET is required in production to encrypt TMS API keys at rest" |
| Production + no `DATABASE_URL` | **refuses**: "DATABASE_URL is not set and ALLOW_MEMORY_STORE is not true" |
- No credentials are present in any commit (pattern search over the repo → none; `.env` is git-ignored).
- API responses never expose the TMS key or its hash (Phase 2 probe, unchanged).
- `APP_SECRET` stability: changing it makes previously encrypted TMS keys undecryptable; conversations would fail TMS calls and must be restarted with a fresh key. Documented in `.env.example` and README.

## 10. Regression results
| Category | Check | Result |
|---|---|---|
| Local (memory/simulator) | `npm run typecheck` | PASS |
| Local | `npm run build` | PASS |
| Local (memory/simulator) | `npm run checks` | **26/26 PASS** |
| Local (simulator) | `npm run eval` | **300/300** (en 94, hi 69, hinglish 88, ta 49) |
| Live competition TMS (memory store) | `scripts/live-tms-check.mjs` | **6/6 PASS** |
| **Neon** | `scripts/persistence-check.mjs` | **16/16 PASS** |
| Client | `npx tsc -b` | PASS |
| Blocked (environment) | Vitest / Vite bundle (Rollup native binary blocked by Windows Application Control) | NOT EXECUTED here; Linux/Docker path |
| Not tested | Docker image build (no Docker on host) | NOT TESTED |

## 11. Remaining limitations
- No `DATABASE_URL_DIRECT` was supplied; migrations were verified over the pooled endpoint. When the direct endpoint is provided it is used automatically.
- Vitest/Vite cannot run on this Windows host; the client was verified by typecheck (browser tests remain untested).
- Docker build not executed on this host.
- Phase 2 accepted items remain: F-13 (no automated LLM-quality metric), F-15 (open CORS), F-16 (evaluation circularity). Cross-instance protection now covers operation execution, not conversation-level message races (in-process lock).
- Operation status update and conversation update are separate statements (no cross-table transaction); recovery is via reconciliation, verified by the restart tests.
- `APP_SECRET` rotation is not automated; it invalidates stored encrypted keys.

## 12. Final verdict
**COMPLETE WITH LIMITATIONS.** All ten completion criteria were met against the actual Neon database
(connection, idempotent migrations, fail-safe production startup, APP_SECRET enforcement, restart
persistence, DB-level idempotency/claim, passing regressions, documented commits). Environment
limitations (Vitest/Vite natively, Docker, pooled-only migration URL) are recorded above and do not
affect the evaluator contract or write safety.
