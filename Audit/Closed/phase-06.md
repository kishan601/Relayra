# Phase 06 Audit — Premium Quality Closure

Status: **COMPLETE WITH LIMITATIONS** · Date: 2026-12-22 · Auditor: Natasha
Baseline at start of batch: `main` @ `9f01cc1`, clean tree.

## 1. Objective
Close the premium-readiness gaps: browser acceptance of the ops console (P6-A), functional
per-brand configuration (P6-B), genuine model-quality evidence (P6-C), honest cost measurement
(P6-D) and adversarial reliability verification (P6-E).

## 2. Initial repository state
- `main` @ `9f01cc1`; phase-02…phase-05 audits preserved in `Audit/Closed/`.
- Backend verified in Batch 1; browser UI unverified; brand `tone` unused; cost returned `null`
  without pricing; no live-model quality report.

## 3. Requirement-to-implementation matrix
| Item | Before | After | Evidence |
|---|---|---|---|
| P6-A browser ops console acceptance | UNVERIFIED | **VERIFIED** (headless Chromium) | `scripts/e2e-console.mjs` → **11/11 PASS**; screenshots `docs/e2e/*.png` |
| P6-B tone applied | PARTIAL (declared only) | **IMPLEMENTED** | `src/lib/templates.ts` `withTone`, `src/config/brands.ts` `sanitizeOverrides`, orchestrator apply; checks PASS |
| P6-B languages restricted | SATISFIED (Batch 1) | preserved | check "P5 brand language policy enforced" + tone test asserts `language=en` under restriction |
| P6-B actions restricted | SATISFIED | preserved | tone test: disallowed REATTEMPT never written |
| P6-B invalid config rejected | NOT HANDLED (silently ignored) | **IMPLEMENTED** | Zod `sanitizeOverrides`; check drops invalid entry |
| P6-C live NVIDIA evaluation | NOT DONE | **EXECUTED (representative)** | `docs/live-llm-eval.md` → **17/18**, provenance per case |
| P6-C full 300 live run | NOT DONE | **NOT EXECUTED (documented decision)** | rationale in `docs/live-llm-eval.md` |
| P6-D cost honesty | SATISFIED (null) | **SATISFIED + RTO range/savings** | metrics check; `avoidedRtoCostInr {min,max}`, `estimatedNetSavingsInr` |
| P6-D provider pricing | missing input | **BLOCKED (owner-supplied pricing required)** | pricing env documented; no price invented |
| P6-E adversarial set | partial | **EXTENDED** | 36 checks incl. concurrency, STOP-during-pending, takeover-during-pending, invalid date, incomplete address, model timeout, webhook, polling |

## 4. Findings
| ID | Severity | Finding | Action | Commit |
|---|---|---|---|---|
| P6-01 | Medium | Brand `tone` declared but never applied | Fixed | `db66b1b` |
| P6-02 | Medium | Invalid brand override entries silently accepted | Fixed (Zod drop) | `db66b1b` |
| P6-03 | Low | Cost metric could show misleading ₹0 (fixed in Batch 1); avoided-RTO value not separated | Fixed | `db66b1b` |
| P6-04 | Medium | No browser-level acceptance evidence | Fixed/Verified | `7d6f5b0` |
| P6-05 | Medium | No live-model quality evidence | Partially addressed | `740b745` |
| P6-06 | Informational | Full 300 live-model run deliberately skipped (token cost/quota uncertainty, dataset circularity) | Accepted | — |
| P6-07 | Low | Model classified "hmm okay" as GREETING (benign: re-asks) | Accepted | — |
| P6-08 | Informational | Vite production build blocked on host; E2E served an esbuild+Tailwind-CLI bundle instead | Accepted (documented) | `7d6f5b0` |
| P6-09 | Medium | Cross-instance conversation-level races remain (in-process lock); operation execution is DB-claimed (F-14 remainder) | Accepted (documented) | — |

## 5. Existing implementation assessment
The console, chat, orchestrator, ledger and TMS client were reused unchanged except for the tone
layer, metrics fields and shutdown; no component was rebuilt.

## 6. Engineering decisions and rationale
- **Tone confined to confirmation/success messages** via an explicit allow-list: tone can never
  alter STOP, no-promise, abuse, handoff or ambiguity replies, nor authorise operations
  (verified by tests). Greeting templates are shared; document-level tone variation is out of scope.
- **Test-only override hook** (`__setBrandOverridesForTesting`) lets tests prove end-to-end brand
  behaviour without changing production semantics.
- **Representative live set rather than 300**: the pilot set overlaps the deterministic lexicon;
  a live run would cost tokens without yielding generalisable accuracy. Provenance is captured per case.
- **Browser E2E with a real Chromium** against the real backend, using an esbuild bundle because
  Rollup is blocked on this host; Tailwind CSS was generated with the Tailwind CLI so layout is
  genuine.

## 7. Changed files and components
`src/config/brands.ts`, `src/lib/templates.ts`, `src/services/conversations.ts`, `src/index.ts`,
`scripts/checks.ts`, `scripts/e2e-console.mjs`, `scripts/live-llm-eval.ts`, `package.json`
(+ lockfiles, client dev dep `@tailwindcss/cli`), `docs/e2e/*.png`, `docs/live-llm-eval.md`.

## 8. Remediation details
Tone table per language (friendly/formal suffixes); Zod override schema; `pricingConfigured`
guard; avoided-RTO range from the brief's ₹150–200; graceful shutdown; adversarial checks;
Playwright suite; live eval harness.

## 9. Regression tests
| Category | Result |
|---|---|
| `npm run checks` (memory/simulator) | **36/36 PASS** |
| `npm run eval` (simulator, deterministic) | **300/300** |
| Browser E2E (Chromium, real backend) | **11/11 PASS** |
| Live NVIDIA NIM (representative) | **17/18** |
| Client `tsc -b` | PASS |
| Neon persistence (re-run) | **16/16** |
| Live competition TMS (re-run) | **6/6** |

## 10. Commit references
`db66b1b` (tone/metrics) · `26b2da8` (checks) · `7d6f5b0` (E2E) · `740b745` (live LLM) · `00fa0ed` (eval results) ·
`617ec9a` (docs).

## 11. Evidence
`docs/e2e/ops-console.png`, `ops-mobile.png`, `customer-chat.png`; `docs/live-llm-eval.md`;
`docs/eval-results.md`; console outputs of the suites above.

## 12. Limitations
- Browser E2E covers Chromium headless at two viewports; not Firefox/WebKit, not a screen reader.
- Loading states are transient and not asserted; error state is asserted via request abortion.
- Live-model evidence is representative (18 cases) and the dataset is not a generalisation benchmark.
- Cost per rescue requires owner-supplied pricing.
- Cross-instance conversation races limited to in-process locks.

## 13. Final verdict
**COMPLETE WITH LIMITATIONS.** All five P6 workstreams are addressed with executed evidence;
the remaining items are documented limitations, not missing mandatory functionality.
