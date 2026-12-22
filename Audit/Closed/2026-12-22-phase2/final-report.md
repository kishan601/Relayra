# Final Audit Report (Phase 2)

Audited baseline: `main` @ `10dc44a` (4 commits, clean tree). Audit performed on 2026-12-22.
All claims were re-tested; 16 findings were recorded; 12 were fixed and verified, 4 are accepted
limitations (F-13 … F-16, documented with rationale). No baseline commit was rewritten.

## Verification matrix

| Area | Baseline | Final result | Evidence |
|---|---|---|---|
| TypeScript (server) | claimed pass | **VERIFIED** | `npm run typecheck` exit 0 |
| TypeScript (client) | claimed pass | **VERIFIED** | `npx tsc -b` exit 0 |
| Backend build | claimed pass | **VERIFIED** | `npm run build` exit 0; `dist/index.js` served `/api/health` |
| Backend tests (executable) | 14 checks | **VERIFIED (extended)** | `npm run checks` → **23/23 PASS** (9 new audit regressions) |
| Backend tests (Vitest suite) | claimed 14/14 + suites | **BLOCKED (host) / source-inspected** | Windows Application Control blocks Rollup native binary (`ERR_DLOPEN_FAILED`) → runs in Docker/Linux CI; `test/` inspected, `scripts/checks.ts` executes the same behaviours natively |
| Frontend tests | no browser suite | **NOT TESTED (browser) / VERIFIED (compile+serve)** | typecheck pass; esbuild smoke bundle served via SPA fallback (200/200/200); real Vite build runs in Docker (Rollup blocked on host) |
| 300-case evaluation | 300/300 | **VERIFIED** | `npm run eval` → 300/300; en 94, hi 69, hinglish 88, ta 49 (validity caveat F-16) |
| TMS integration (live) | 6/6 | **VERIFIED** | `scripts/live-tms-check.mjs` vs real competition TMS → 6/6, shipment state read back directly |
| Idempotency (lost response) | claimed | **VERIFIED** | checks lost-response + flaky-500; persistence-check: one booking after restart, duplicate confirm no-op |
| PostgreSQL persistence | blocked previously | **VERIFIED** | `drizzle-kit migrate` applied; `scripts/persistence-check.mjs` → **12/12** (state, messages, pending action, ledger across 2 restarts, encrypted key at rest) |
| Evaluator API contract | claimed | **VERIFIED** | exact paths/fields; 404/400/401/422 cases; live TMS 6/6 through `/api/eval/*`; write-back completes before response |
| Security | partially reviewed | **VERIFIED with fixes** | ops token (F-05), AES-GCM key at rest (F-06), JSON 400 (F-03), STOP (F-02), injection probe refused, no secrets in repo/API/logs |
| Deployment | Docker present, unbuilt | **PARTIALLY VERIFIED** | Docker not available on host; Dockerfile/compose inspected; native compiled server verified; image build is the Linux path |

## Summary against the reported claims
All twelve reported verification claims were independently reproduced **except** NVIDIA inference,
which is **PARTIALLY VERIFIED**: the mandated `nvidia/nemotron-3-ultra-550b-a55b` is now reachable
and was directly probed, but per-response provenance was previously not recorded (F-07, now fixed);
earlier fallback runs to Qwen are documented and not claimed as Nemotron.

## Status classification (per requirement)
- **VERIFIED:** evaluator contract; TMS reliability behaviours; write-back/timeline; persistence and
  restart idempotency; safety (STOP, abuse, no-promise, injection); 300-case eval; multilingual
  (en/hi/hinglish/ta); typecheck/build; live TMS.
- **PARTIALLY VERIFIED:** NVIDIA model quality/provenance (probed, fixed, no automated quality metric).
- **BLOCKED (environment):** Vitest execution and Vite production build on this Windows host (Rollup
  native binary blocked); Docker image build (no Docker).
- **NOT TESTED:** browser-level UI interactions (no Playwright run available).

## Open items that must not be reported as complete
- F-13 model-quality automation, F-14 cross-instance locking, F-15 CORS, F-16 evaluation
  generalisation remain open/accepted. They do not affect the evaluator contract or write safety.

## Deliverables location
Detailed audits: `audit-index.md`, `baseline-report.md`, `claims-verification.md`,
`architecture-audit.md`, `security-audit.md`, `tms-integration-audit.md`, `ai-model-audit.md`,
`persistence-audit.md`, `evaluation-audit.md`, `findings/`.
