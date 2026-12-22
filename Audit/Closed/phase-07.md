# Phase 07 Audit — Release and Competition Readiness

Status: **COMPLETE WITH LIMITATIONS** · Date: 2026-12-22 · Auditor: Natasha
Baseline at start of batch: `main` @ `9f01cc1`, clean tree.

## 1. Objective
Verify deployment readiness, repository-publication compliance, the demonstration walkthrough,
and reach a documented decision on the outbound-voice bonus.

## 2. Initial repository state
No remote configured; Docker unavailable on the host; no graceful-shutdown handling; no walkthrough
document; voice unimplemented.

## 3. Requirement-to-implementation matrix
| Item | Classification | Evidence |
|---|---|---|
| P7-A startup without Docker | **VERIFIED** | compiled `dist/index.js` run; `/api/health` OK |
| P7-A env documentation | **VERIFIED** | `.env.example`, `docs/deployment.md`, README |
| P7-A Postgres persistence | **VERIFIED** (Neon) | persistence 16/16 |
| P7-A APP_SECRET requirement | **VERIFIED** | production startup probe refuses without it (Phase 3); checks |
| P7-A OPS_API_TOKEN | **VERIFIED** (opt-in) | check 401/200; eval exempt |
| P7-A CORS | **KNOWN LIMITATION** | open CORS documented (F-15) |
| P7-A health check | **VERIFIED** | `/api/health` |
| P7-A graceful shutdown | **IMPLEMENTED, EXECUTION BLOCKED ON WINDOWS** | `src/index.ts`; signal delivery to a child process is not supported by Node on Windows |
| P7-A restart recovery | **VERIFIED** | persistence 16/16 across two restarts |
| P7-A production build | **VERIFIED (server)**; client build blocked on host | `npm run build`; Vite blocked by Application Control |
| P7-A Docker compatibility | **NOT EXECUTED** | no Docker on host; compose/Dockerfile inspected only |
| P7-B public GitHub repository | **BLOCKED (owner action)** | `git remote -v` → none; no public URL to verify |
| P7-B secret exposure in history | **VERIFIED clean** | pattern counts over `git log --all -p`: nvapi- 0, npg_ 0, tms_<hex> 0, APP_SECRET=<value> 0; the single Neon-endpoint match is a synthetic placeholder in a TLS unit test (`ep-x`, password `p`) |
| P7-B `.gitignore`, README | **VERIFIED** | `.env` and build outputs ignored; README present |
| P7-C walkthrough | **DELIVERED** | `docs/walkthrough.md` (workflow, role-play, metrics, cost, risks) |
| P7-D voice | **DEFERRED (researched)** | see findings |

## 4. Findings
| ID | Severity | Finding | Action | Commit |
|---|---|---|---|---|
| P7-01 | High (owner) | No public GitHub repository/remote exists, so the competition publication requirement cannot be verified | **Blocked** — owner must create the public repo (after the brief unlocks) and push | — |
| P7-02 | Low | No graceful shutdown: DB pool/sockets left on SIGTERM | **Fixed** (`src/index.ts`); signal-delivery test **BLOCKED** on Windows | `b8c39f5` |
| P7-03 | Informational | Docker image build not executed (no Docker on host) | Not executed | — |
| P7-04 | Informational | Voice bonus requires a paid telephony account and consent/DND handling; no credentials exist | Deferred | — |
| P7-05 | Informational | TMS webhook may drop events; polling is the documented fallback and both ingestion paths are verified against the simulator, sharing the live-verified TMS client | Verified (with note) | `26b2da8` |

## 5. Existing implementation assessment
Deployment configuration (Dockerfile, compose, env docs), health endpoint, metrics and the evaluator
contract already existed and were preserved. Only graceful shutdown and documentation were added.

## 6. Engineering decisions and rationale
- **No new infrastructure**: the app runs on native Node + Neon; Docker stays optional.
- **Graceful shutdown** closes the HTTP server and the DB pool; it is deliberately simple (no draining
  of in-flight operations beyond the server close, since operation execution is reconciled on restart).
- **Voice deferred** rather than faked: research shows real recurring costs and compliance duties
  (below), and an actual working call cannot be demonstrated without an account.
- **Publication is an owner action**: no remote exists, and creating a public repo/rewriting history
  is outside an agent's authority.

## 7. Changed files and components
`src/index.ts` (shutdown), `docs/deployment.md`, `docs/walkthrough.md`, `package.json`
(e2e/live-eval scripts).

## 8. Remediation details
Shutdown handler on SIGTERM/SIGINT/SIGBREAK clearing the reminder ticker, closing the HTTP server and
the store. Deployment and walkthrough documentation written from verified behaviour.

## 9. Regression tests
| Category | Result |
|---|---|
| Server typecheck/build | PASS |
| Checks | 36/36 |
| Eval | 300/300 |
| Browser E2E | 11/11 |
| Neon persistence | 16/16 |
| Live TMS | 6/6 |
| Graceful shutdown (signal) | NOT EXECUTED (Windows limitation) |
| Docker build | NOT EXECUTED |
| Public repository check | BLOCKED (no repository) |

## 10. Commit references
`b8c39f5` (shutdown) · `617ec9a` (deployment/walkthrough docs) · `26b2da8` (ingestion checks).

## 11. Evidence
`docs/deployment.md`, `docs/walkthrough.md`, `/api/health` output, persistence log, secret-history counts
(no values printed), `git remote -v` (empty).

## 12. Remaining limitations
- Public repository not created (owner action) → competition publication requirement unverified.
- Docker image not built here.
- Graceful-shutdown signal handling implemented but not executable on Windows.
- Voice not implemented.

## 13. Voice investigation (P7-D)
Researched from provider pages (2026): Twilio India outbound ≈ $0.0496/min (mobile) to $0.0699/min
(local/major cities), and Twilio notes outbound to India must originate from international numbers
with carrier blocking risk for high-volume short calls; Plivo lists ₹0.38/min with a 30-second pulse;
Exotel (India) sells plans (₹9,999–₹49,499) with credits and ExoPhones and does not publish a
per-minute rate; TRAI DND rules require consent records and proper transactional/service
classification. **Decision: DEFER.** Requires a paid provider account (owner approval), consent/DND
compliance workflow, and an Indian caller-ID; reminder-plus-human-escalation behaviour is retained.

## 14. Final verdict
**COMPLETE WITH LIMITATIONS.** Release documentation and robustness work are done and verified;
public-repository compliance is blocked on owner action, Docker and signal-handling execution are
environment-blocked, and voice is consciously deferred.
