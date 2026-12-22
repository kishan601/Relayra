# Phase 12 Audit — Production Deployment Verification

Baseline: `main` @ `f7f5c48` · Date: 2026-12-22 · Auditor: Natasha

## 1. Objective
Verify that Relayra can operate reliably in its intended deployment environment (native Node + Neon),
and record exactly what is verified, what is blocked and what remains infrastructure-dependent.

## 2. Existing behaviour
Native startup, `APP_SECRET` enforcement, ops-token option, health endpoint, restart recovery and
Docker files existed from Phases 3/6/7. CORS was open to all origins. Pool/init timeouts were tuned for
a local DB. Graceful shutdown existed but its signal path was unverified on Windows.

## 3. Findings
| ID | Severity | Finding |
|---|---|---|
| P12-01 | High | Fixed 4 s DB-init timeout rejects Neon cold starts (folded into Phase 8, P8-03). |
| P12-02 | Medium | 5 s pool connect timeout too short for serverless Postgres (P8-04). |
| P12-03 | Medium | No allow-list option for CORS in production (F-15 remained open). |
| P12-04 | Informational | Docker image could not be built on this host (no Docker). |
| P12-05 | Informational | Graceful-shutdown signal delivery cannot be exercised on Windows. |

## 4. Evidence
Production-mode probe against Neon (see §10), `npm run checks` production-safety cases, `docs/deployment.md`,
`docker-compose.yml`.

## 5. Root cause
Defaults were tuned for a warm local database and a permissive pilot.

## 6. Owner requirements vs engineering decisions
- OWNER REQUIREMENT: documented deployment procedure; no in-memory fallback in production; secrets protected.
- ENGINEERING RECOMMENDATION: `DB_INIT_TIMEOUT_MS` (20 s), 15 s pool connect timeout, opt-in
  `CORS_ORIGIN` allow-list; graceful shutdown on SIGTERM/SIGINT/SIGBREAK.

## 7. Implemented changes
Configurable timeouts, `CORS_ORIGIN` config and middleware, deployment documentation, shutdown handler
(Phase 7, re-verified in code), `docs/deployment.md`.

## 8. Changed files
`src/config.ts`, `src/runtime.ts`, `src/store/pg.ts`, `src/app.ts`, `src/index.ts`, `.env.example`,
`docs/deployment.md`.

## 9. Commits
`ff806ba` (timeouts, CORS), `b8c39f5` (shutdown, earlier batch), `617ec9a` (deployment docs).

## 10. Tests executed
| Area | Test | Environment | Result |
|---|---|---|---|
| Startup | production server with Neon + APP_SECRET + OPS token | Actual Neon | PASS (`store=postgres`) |
| Startup | no DATABASE_URL in production | Local process | PASS (refuses) |
| Startup | Neon URL without APP_SECRET in production | Local process | PASS (refuses) |
| Startup | invalid credentials without opt-in | Actual Neon endpoint | PASS (refuses, no silent memory) |
| Startup | invalid credentials + ALLOW_MEMORY_STORE=true | Actual Neon endpoint | PASS (memory, explicit) |
| Ops security | `/api/metrics` without/with token | Production-mode server | PASS 401 / 200 |
| Evaluator | `/api/eval/conversations` without ops token | Production-mode server | PASS 200 |
| CORS | allowed origin / disallowed origin | Production-mode server with `CORS_ORIGIN` | PASS (header echoed / absent) |
| Database | restart persistence, ledger, encryption, claim | Actual Neon | PASS 16/16 |
| Shutdown | SIGTERM graceful close | Windows | NOT EXECUTED (signal delivery unsupported) |
| Docker | image build + run | Host | NOT EXECUTED (no Docker) |
| Deployment platform | deploy to real host | None available | NOT EXECUTED |

## 11. Actual results
Production-mode startup and security behaviour verified against Neon; all failure modes fail safely.

## 12. Limitations
- Docker and real-platform deployment unverified here (documented in `docs/deployment.md`).
- Graceful-shutdown signal path only code-verified; abrupt termination is safe because state is durable
  and operations reconcile on restart.
- Public deployment URL does not exist yet (owner action, Phase 7 P7-01).

## 13. Unresolved risks
Neon cold-start latency at first request; connection limits under high concurrency.

## 14. Final disposition
**COMPLETE WITH LIMITATIONS.**
