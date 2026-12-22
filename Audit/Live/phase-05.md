# Phase 05 Audit

Status: **COMPLETE WITH LIMITATIONS** · Date: 2026-12-22 · Auditor: Natasha

> Supersedes the earlier BLOCKED record in this file (preserved in Git at `f79f43b`): the owner
> established the Phase 5 scope from the competition statement's good-to-have and bonus items.

## 1. Objective and competition requirements
Evaluate and improve the scoring opportunities without compromising mandatory requirements:
- Good-to-have: G1 evaluation harness + reproducible quality metrics, G1 cost-per-rescue in ₹, G2 per-brand configuration.
- Bonus: outbound voice, pincode serviceability, native Hindi/Tamil handling.

## 2. Initial repository state
Branch `main`, HEAD `f79f43b`, tree clean. Existing related work: `scripts/eval-harness.ts`,
`docs/eval-results.md`, `src/config/brands.ts`, pincode validation in `handleAddress`, bilingual/
quadrilingual templates. No pricing environment variables documented.

## 3. Requirement-to-implementation matrix
| Item | Before | Classification | After |
|---|---|---|---|
| G1 Eval harness + quality metrics | `scripts/eval-harness.ts`: 300 conversations, per-action and per-language accuracy, shipment-state assertions, writes `docs/eval-results.md` | **SATISFIED** | unchanged |
| G1 ₹ cost per rescued shipment | `metrics()` computes tokens × configurable INR rates; rates were undocumented and an unset rate produced a misleading ₹0 | **PARTIALLY SATISFIED** | **fixed**: null when unconfigured; `INR_PER_1K_*` documented in `.env.example` (`bfb4e7e`) |
| G2 Per-brand config (tone, actions, languages) | `allowedActions` enforced; `languages` and `tone` declared but unused | **PARTIALLY SATISFIED** | `languages` now enforced at conversation creation via `pickAllowedLanguage` (`bfb4e7e`); `tone` remains config-only (documented limitation) |
| Bonus: outbound voice | not implemented | **DEFERRED** | requires a telephony provider, credentials and per-call cost approval; README documents the reminder→ops escalation instead |
| Bonus: pincode serviceability | `GET /v1/pincodes/{pin}` used before every address write; invalid/underserviceable rejected and escalated after 3 attempts | **SATISFIED** | unchanged |
| Bonus: native Hindi/Tamil | Native-script templates for hi/ta; eval covers hi/ta; live TMS check includes Tamil reattempt | **SATISFIED** | unchanged |

## 4. Findings and severity
| ID | Severity | Finding | Evidence | Action |
|---|---|---|---|---|
| P5-01 | Medium | Brand `languages` policy was configurable but never applied, so a restricted brand could still be messaged in a disabled language | `src/config/brands.ts` (only `actionAllowed` used), `grep languages` in orchestrator → none | **Fixed** `bfb4e7e` |
| P5-02 | Low | Cost-per-rescue displayed `₹0` when no pricing was configured, which could be mistaken for a real measurement | `metrics()` `estCostInr` with zero rates | **Fixed** `bfb4e7e` (null) |
| P5-03 | Low | Pricing inputs (`INR_PER_1K_*`) were undocumented | `.env.example` had no entry | **Fixed** `bfb4e7e` |
| P5-04 | Informational | Brand `tone` is exposed in config but not applied to message templates | `tone` unused in `src/lib/templates.ts` | **Accepted** (documented) |
| P5-05 | Informational | Outbound voice deferred: needs telephony provider + credentials + owner cost approval | none in repo | **Deferred** |
| P5-06 | Informational | Brand config is read at module load; env changes need a process restart | `brands.ts` `loadOverrides()` at import | **Accepted** (documented) |

## 5. Implementation changes
- `src/config/brands.ts`: added pure `pickAllowedLanguage(config, requested)`.
- `src/services/conversations.ts`: conversation creation (both evaluator start and NDR ingestion) now applies the brand language policy; cost metrics return `null` instead of `₹0` when pricing is unconfigured.
- `.env.example`: documented `INR_PER_1K_INPUT_TOKENS` / `INR_PER_1K_OUTPUT_TOKENS`.
- `scripts/checks.ts`: regressions for brand language policy and null-cost behaviour.
No mandatory-requirement behaviour changed (default brands allow all four languages).

## 6. Remediation history and commits
| Finding | Commit |
|---|---|
| P5-01, P5-02, P5-03 + regressions | `bfb4e7e` |
Earlier preserved Phase 2/3 commits remain untouched.

## 7. Test evidence
| Category | Command | Result |
|---|---|---|
| Regression | `npm run checks` | **27/27 PASS** (includes new P5 assertions) |
| Evaluation | `npm run eval` | **300/300** (en 94, hi 69, hinglish 88, ta 49) |
| Neon persistence | `scripts/persistence-check.mjs` | **16/16 PASS** |
| TMS integration | `scripts/live-tms-check.mjs` | **6/6 PASS** |
| Typecheck/build | `npm run typecheck`, `npm run build`, client `tsc -b` | PASS |
| Blocked | Vitest/Vite natively; browser E2E; Docker build | NOT EXECUTED on this host |

## 8. Remaining limitations
- Tone configuration is not applied to message wording; voice calls are not implemented.
- ₹ cost is only meaningful once real provider pricing is supplied; no prices were invented.
- Browser UI and Docker image remain unverified on this host.

## 9. Final verdict
**COMPLETE WITH LIMITATIONS.** All worthwhile scoring opportunities were evaluated; the two functional gaps (brand language policy, cost reporting) were fixed and verified; voice is explicitly deferred with its dependency and cost approval recorded, and tone is an accepted, documented limitation.
