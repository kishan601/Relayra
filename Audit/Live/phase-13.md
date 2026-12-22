# Phase 13 Audit — Final Competition Evaluator Acceptance

Baseline: `main` @ `f7f5c48` · Date: 2026-12-22 · Auditor: Natasha

## 1. Objective
Final integration gate: confirm the frozen Dellivery NDR Rescue v1.1 evaluator contract and the required
shipment behaviour across all acceptance scenarios, with limitations recorded.

## 2. Existing behaviour
`POST /api/eval/conversations` and `POST /api/eval/conversations/{id}/messages` implemented exactly as
specified; responses return only after write-back/reconciliation. TMS is the source of truth.

## 3. Findings
| ID | Severity | Finding |
|---|---|---|
| P13-01 | Informational | No contract regression found in this batch; the endpoints and response shapes are unchanged. |
| P13-02 | Informational | A real *deployed* evaluator run is not possible without deployment infrastructure (owner action); a production-mode local instance against Neon was used instead. |

## 4. Evidence
Suites below; `docs/eval-results.md`, `docs/live-llm-eval.md`, `docs/e2e/*.png`.

## 5. Root cause
Not applicable (acceptance verification).

## 6. Owner requirements vs engineering decisions
- OWNER REQUIREMENT: exact evaluator contract; actual TMS state checked for every write.
- ENGINEERING DECISION: verify against real TMS where safe, simulator for failure injection, and
  distinguish every environment.

## 7. Implemented changes
No product code changed for Phase 13; the TMS-429 client retry regression was added (`ff806ba`).

## 8. Changed files
`scripts/checks.ts` (429/503 client retry test).

## 9. Commits
`ff806ba`; evidence refreshed in `59e4006`.

## 10. Tests executed (environment separated)
| # | Scenario | Evidence | Environment | Result |
|---|---|---|---|---|
| 1 | English conversation | checks/eval en 94/94; live TMS address/RTO | Simulator + actual TMS | PASS |
| 2 | Hindi conversation | eval hi 69/69; live TMS prepaid | Simulator + actual TMS | PASS |
| 3 | Hinglish conversation | eval hinglish 88/88; live TMS reattempt | Simulator + actual TMS | PASS |
| 4 | Tamil conversation | eval ta 49/49; live TMS reattempt | Simulator + actual TMS | PASS |
| 5 | Rescheduling | checks; live TMS (hinglish/ta); E2E | all | PASS |
| 6 | Address correction | checks; live TMS address | Simulator + actual TMS | PASS |
| 7 | Pincode validation | checks 5-digit reject; live TMS correction 41102→411021 | Simulator + actual TMS | PASS |
| 8 | Prepaid conversion | checks; live TMS | Simulator + actual TMS | PASS |
| 9 | RTO confirmation | checks; live TMS | Simulator + actual TMS | PASS |
| 10 | Customer refusal | checks; live TMS never-ordered→RTO | Simulator + actual TMS | PASS |
| 11 | STOP and opt-out | checks (incl. after resolve/takeover); live TMS opted_out=true | Simulator + actual TMS | PASS |
| 12 | Abusive / off-topic | checks | Simulator | PASS |
| 13 | Human takeover | checks 409; browser E2E | Simulator + Chromium | PASS |
| 14 | Duplicate messages | multi-instance 8/8; checks | Actual Neon + 2 processes | PASS |
| 15 | Concurrent messages | multi-instance 8/8; checks | Actual Neon + 2 processes | PASS |
| 16 | Lost TMS write responses | checks lost-response; Neon persistence | Simulator + actual Neon/TMS | PASS |
| 17 | TMS 429 | client retry test (429 + 503 then success) | Controlled HTTP server | PASS |
| 18 | TMS transient 500 | checks flaky-500; client retry test | Simulator + controlled server | PASS |
| 19 | Restart during operation | Neon persistence 16/16 (stale claim, reconcile) | Actual Neon | PASS |
| 20 | Timeline consistency | multi-instance (single open event); checks | Actual Neon + simulator | PASS |
| — | Deployed evaluator run | none available | Deployment | NOT EXECUTED |

## 11. Actual results
| Suite | Result |
|---|---|
| Engineering checks | **39/39** |
| Deterministic evaluation | **300/300** |
| Neon persistence | **16/16** |
| Live competition TMS | **6/6** |
| Browser E2E (Chromium) | **11/11** |
| Live NVIDIA NIM (representative) | **18/18** |
| Multi-instance concurrency | **8/8** |
| Client TypeScript | PASS |

## 12. Limitations
- A deployed evaluator run (real URL, real platform) remains blocked; the local production-mode instance
  against Neon is the closest executed substitute.
- Hidden evaluator conversations can only be approximated (novel phrasings in the live LLM set).
- Browser tests cover Chromium at two viewports only.

## 13. Unresolved risks
Hidden-test phrasing variance; model non-determinism; deployment infrastructure still owner-dependent.

## 14. Final disposition
**COMPLETE WITH LIMITATIONS.**
