# BUG-001 — Problem Statement Closure Audit (Dellivery NDR Rescue v1.1)

Status: **OPEN (evidence-gathering complete; remediation not started)** · Date: 2026-12-22
Auditor: Natasha · Starting Git HEAD: `9f7d3b6`, working tree clean (before creating this file).
Mode: READ-ONLY investigation. No application behaviour was modified.

## 1. Authoritative sources inspected directly
| Source | Path / origin | Used for |
|---|---|---|
| Frozen v1.1 competition brief (60 lines; "Core requirements — Mandatory M1–M6, Good-to-have G1/G2, Bonus, Evaluation checklist, Test hooks") | Root `README.md.txt`, inspected verbatim at the start of this engagement (turn 1). **Note:** no longer present on disk and never committed (it was gitignored) — see BUG-001-G01. | M1–M6, G1, G2, Bonus, evaluator contract |
| Pilot pack v1.1 `client_brief.md` | `1797841775583-dellivery_pack_v1.1/client_brief.md` | Business problem, pilot goals, constraints, success targets |
| Pilot pack v1.1 `kickoff_transcript.md` | same directory | Operational nuances (languages, abuse, "never ordered", pincode, prepaid, one reminder, STOP, cost story) |
| Pilot pack v1.1 `README.md` & datasets | same directory (`ndr_events.jsonl` 2,000, `sample_conversations.jsonl` 300) | Dataset facts, gold outcomes |
| TMS sandbox docs | `TMS Sandbox/README.md.txt` | Exact API surface, rate limit, idempotency, date rules |

Verbatim mandatory criteria from the frozen v1.1 brief:
- **M1** Discovery note (`docs/discovery.md`, max 2 pages): users, today's process, success metrics (RTO rate, re-attempt success), scope and non-scope, risks.
- **M2** TMS integration: retries/backoff, rate limiting, pagination, idempotent write-backs (no double reschedules).
- **M3** Conversation agent: starts the right conversation for each failure reason, replies in the customer's language, collects a structured outcome (new slot, corrected address with pincode check, landmark, switch to prepaid), confirms it back, one reminder if no reply, closes politely on refusal or abuse.
- **M4** Write-back and timeline: outcomes update the TMS (re-attempt scheduled, address updated, RTO confirmed), per-shipment timeline of every event.
- **M5** Ops console: live list with filters, conversation view, human takeover, metrics (contacted, resolved, rescued %, time to resolve).
- **M6** Safety: PII masked in LLM prompts and logs, never promises refunds/discounts, STOP opts the customer out.
- **G1** Eval harness on the 300 sample conversations (outcome accuracy) + ₹ cost per rescued shipment.
- **G2** Config per brand: tone, allowed actions, languages.
- **Bonus** Outbound voice for non-responders; pincode serviceability check; replies in Tamil or Hindi script.
- **Test hooks** `POST /api/eval/conversations` and `POST /api/eval/conversations/{id}/messages` (exact contracts).

## 2. Classification definitions
CLOSED = satisfied with sufficient evidence · PARTIAL = implemented but incomplete/limited/insufficiently verified ·
OPEN = missing or demonstrated defect · NOT VERIFIED = insufficient evidence · NOT APPLICABLE = genuinely does not apply.

Evidence tiers (kept strictly separate): **implemented** (source inspection), **automated-test verified**,
**integration verified** (simulator/mock HTTP), **live-system verified** (real TMS / Neon / NVIDIA NIM / LM Studio),
**browser verified** (Chromium E2E), **production/deployment verified**.

## 3. Mandatory requirement assessment

### M1 — Discovery note
- **Classification: CLOSED** (against v1.1 M1).
- Source: `docs/discovery.md` (63 lines ≈ 1–2 pages).
- Behaviour: Users (3), Today's process, Proposed automated process, Success metrics (contact/response/resolution/reattempt success/rescue/RTO rate/median time/human intervention/cost), Scope, Non-scope, Risks & mitigations. Distinct metrics preserved; reattempt success vs RTO rate are not conflated.
- Evidence tiers: implemented + source inspection. Automated tests: none required by M1.
- Limitations: lacks a dedicated "Assumptions and limitations" heading (added in later internal briefs, **not** part of v1.1 M1); stated "contacted" metric is derived from opened conversations (see GAP M5-02). No blocking defect.

### M2 — TMS integration
- **Classification: CLOSED** (integration client), with a documented ingestion-activation limitation (GAP M2-01).
- Sources: `src/tms/client.ts` (Bearer auth, token bucket ~30/min, Retry-After, bounded backoff+jitter, `next_page` pagination, `Idempotency-Key`, ambiguous-write error classification), `src/services/conversations.ts` (`callWithReconcile`, atomic claim `claimOperation`), `src/store/pg.ts`.
- Behaviour: all documented endpoints implemented; lost responses reconciled by re-reading `/v1/shipments/{awb}` before any retry or customer confirmation.
- Evidence tiers: automated-test verified (`npm run checks` 43/43 incl. HTTP-server 429/503 retry + lost-response reconcile); integration verified (simulator + controlled HTTP server); **live-system verified** (real competition TMS `scripts/live-tms-check.mjs` 6/6 with shipment state read back; Neon persistence 20/20 incl. cross-connection claim exclusion; multi-instance 8/8).
- Limitations: automatic polling/webhook ingestion is **not active by default** (`POLL_NDR_MINUTES=0`, webhook registration needs `PUBLIC_BASE_URL` + `TMS_API_KEY`); manual `POST /api/admin/poll` works. Not a defect in the TMS client, but an operational gap (GAP M2-01).

### M3 — Multilingual conversational agent
- **Classification: CLOSED WITH DOCUMENTED LIMITATIONS** (owner correction, 2026-12-22; see §13). The mandatory M3 behaviours are verified (300/300 pilot eval, live TMS across EN/HI/Hinglish/TA, native-script replies, deterministic-first safeguards, one reminder per G03). Held-out generalisation beyond the pilot dataset is a separate, deferred evaluation (G04) and is **not** an M3 blocker.
- Sources: `src/llm/{deterministic,openai-compatible,nvidia,lmstudio,reasoning,router,provider-store}.ts`, `src/lib/templates.ts`, `src/services/conversations.ts`.
- Behaviour: 5 reason-specific opening messages; EN/HI/Hinglish/TA detection and native-script templates; structured outcomes (slot, address + landmark + pincode, prepaid, refusal/never-ordered); confirmation before write; one reminder (`sendReminder` + ticker); polite close on abuse; STOP opt-out.
- Evidence tiers: automated-test verified (`npm run checks` 43/43; `npm run eval` 300/300 — en 94, hi 69, hinglish 88, ta 49); integration verified (evaluator API on simulator); **live-system verified** (real TMS 6/6 across hinglish/hi/en/ta; live NVIDIA NIM 18/18 representative; live LM Studio `qwen/qwen3-vl-4b` 12/13); browser verified (customer chat Hinglish flow in E2E 16/16).
- Known limitations / gaps:
  - **GAP M3-01 (Medium):** Reminder ticker default `REMINDER_AFTER_MINUTES=120`, so an unresponsive case waits **2 hours** before the one reminder and another 2 h before ops handoff. This conflicts with the client brief's "reach every NDR customer within 30 minutes" and "median time to resolve under 2 hours" targets. No automated reminder occurs in a short evaluator session (only `POST /api/conversations/:id/remind`).
  - **GAP M3-02 (Low):** Deterministic parser is lexicon-based (informed by the 300 pilot turns); the live 4B LM Studio model mislabels some Tamil intents (P14-A P14-08; deterministic-first merge keeps the correct outcome). Generalisation to hidden phrasings is NOT VERIFIED.

### M4 — TMS write-back and timeline
- **Classification: PARTIAL** (write-back CLOSED; timeline scoping limitation).
- Sources: `src/services/conversations.ts` (`executePending`, operation ledger, timeline events), `src/tms/client.ts`, `src/store/pg.ts` (`operations`, `timeline_events`).
- Behaviour: REATTEMPT / ADDRESS_UPDATE / PAYMENT_MODE_PREPAID / RTO_CONFIRM / OPT_OUT executed only after validated customer confirmation; success message only after TMS confirmation or reconciliation; timeline records NDR received, opened, contacted, replied, intent, invalid date/pincode, operation requested/confirmed, customer informed, reminder, handoff, opt-out, RTO.
- Evidence tiers: automated-test verified (43/43, incl. exactly-one-write, no-write-before-confirm); integration verified (simulator); **live-system verified** (real TMS 6/6 with state read back; Neon persistence 20/20 across two restarts); browser verified (ops console timeline + detail in E2E).
- Known limitation: **GAP M4-01 (Low):** timeline is keyed by `conversation_id`, not `awb`. There is no API to fetch a unified per-shipment timeline across multiple conversations for the same AWB (currently 1 conversation per AWB, so no observed inconsistency).

### M5 — Operations console
- **Classification: PARTIAL** (features satisfied; one metrics-semantics limitation).
- Sources: `client/src/App.tsx`, `client/src/api.ts`, `src/app.ts`, `src/services/conversations.ts` (`metrics`).
- Behaviour: live list with reason/state/brand/language/human/search filters; conversation view (messages, detected intent, pending action, operations, timeline); human takeover/release with 409 ownership conflict; operator messages; metrics (total, contacted, responded, resolved, rescued, rescue %, RTO, avg resolve time, human interventions).
- Evidence tiers: automated-test verified (filters/takeover/metrics checks); **browser verified** (Chromium E2E 16/16 with screenshots `docs/e2e/*.png`); performance verified against Neon.
- Known limitations:
  - **GAP M5-01 (Medium, deployment):** the browser E2E ran against an esbuild + Tailwind-CLI bundle, **not** the Vite production build (Rollup native binary blocked by Windows Application Control). Docker image build also not executed (no Docker). Production/deployment verification of the built frontend is BLOCKED on this host.
  - **GAP M5-02 (Low):** "customersContacted" equals the number of opened conversations, not a confirmed successful customer contact; "rescuePct" uses opened cases as denominator. Documented, no false claim of delivery success.

### M6 — Safety
- **Classification: PARTIAL** (a real PII-masking defect against the legal constraint).
- Sources: `src/lib/text.ts` (`maskPii`), `src/llm/openai-compatible.ts` (prompt construction), `src/services/conversations.ts` (STOP, abuse, no-promise, tone allow-list), `src/config/brands.ts`, `src/store/pg.ts` (encrypted TMS keys).
- Behaviour verified: STOP honoured in every state (after resolution, during takeover, while pending) + TMS opt-out; no refund/discount promises (incl. prompt-injection probes); abuse closes politely; tone cannot override safety; no fabricated TMS confirmations; TMS keys encrypted at rest; `APP_SECRET` required in production.
- Evidence tiers: automated-test verified (checks 43/43); integration/live verified (real TMS opt-out, live NIM), browser verified (E2E no-promise/STOP/settings redaction).
- **GAP M6-01 (High, OPEN):** `maskPii` masks emails and long digit runs (phone numbers) but **does not mask street addresses** inside customer message history passed as `history` to the third-party LLM (`nvidia.ts`/`openai-compatible.ts` → `maskPii(m.text)`). The client brief legal constraint states "no customer phone numbers or addresses in third-party AI logs", and `docs/discovery.md` claims "Phone/email masking pre-prompt". A customer typing their corrected address in a low-confidence message would be forwarded to the model unmasked (structured address fields are required for the outcome, so masking must be applied carefully to the interpretation prompt rather than dropping data). Reproduce: send a low-confidence message containing a full street address; inspect the outgoing prompt. **No automated test currently asserts address masking.**

### Evaluator contract (test hooks)
- **Classification: CLOSED.**
- Exact paths/fields preserved; live-system verified through `scripts/live-tms-check.mjs` 6/6 and `scripts/checks.ts` (404/400/503 paths). Response returns only after TMS write-back/reconciliation.

## 4. Good-to-have assessment

### G1 — Eval harness + ₹ cost per rescued shipment
- **Classification: PARTIAL.**
- Harness: `scripts/eval-harness.ts` → `docs/eval-results.md` **300/300** (deterministic, simulator). CLOSED for outcome accuracy on the pilot set (with documented circularity caveat F-16).
- ₹ cost: `ConversationService.metrics()` computes token × configurable `INR_PER_1K_INPUT_TOKENS`/`INR_PER_1K_OUTPUT_TOKENS`, reports `costPerRescuedShipmentInr`, `avoidedRtoCostInr` (₹150–200), `estimatedNetSavingsInr`.
- **GAP G1-01 (Medium):** with no provider pricing configured (correctly refusing to invent prices), `estimatedLlmCostInr` and `costPerRescuedShipmentInr` are `null`, so the competition's "₹ cost per rescued shipment" and the client brief's "what it costs per rescued shipment (≤₹10 story for finance)" are **not produced as an actual number**. Owner-supplied NVIDIA/LM Studio pricing is required. Automated-test verified that null is returned instead of ₹0.

### G2 — Config per brand (tone, allowed actions, languages)
- **Classification: PARTIAL.**
- Sources: `src/config/brands.ts` (`sanitizeOverrides`, `actionAllowed`, `pickAllowedLanguage`), `src/lib/templates.ts` (`withTone`), `src/services/conversations.ts`, `GET /api/brands`.
- Evidence: automated-test verified (43/43 incl. 10-case config matrix); browser-verified brand language/action/tone in Phase 6 checks.
- **GAP G2-01 (Low):** configuration enters via `BRAND_CONFIG_JSON` env at module load → requires a process restart to change; no UI. Not exposed in Settings → AI Providers (which is provider management only).

## 5. Bonus assessment
| Bonus | Classification | Evidence |
|---|---|---|
| Outbound voice for non-responders | **OPEN (deferred)** | No provider/credentials; researched in `Audit/Closed/phase-07.md` §13 (Twilio $0.0496–0.0699/min, Plivo ₹0.38/min, Exotel plans; TRAI DND/consent). Owner approval for paid service required. |
| Pincode serviceability check | **CLOSED** | `GET /v1/pincodes/{pin}` in `handleAddress`, rejects invalid/underserviceable, 5-digit reject → confirm flow, 3-attempt escalation; live TMS 6/6 address scenario. |
| Native Hindi and Tamil script replies | **CLOSED** | `src/lib/templates.ts` native hi/ta; eval hi 69/69, ta 49/49; live TMS Hindi prepaid + Tamil reattempt; live LM Studio hi/ta structured extraction. |

## 6. Gap register (prioritised)

### Mandatory requirement gaps
| ID | Req | Finding / root cause | Severity | Business impact | Evidence | Reproduction | Priority | Dependencies | Proposed resolution |
|---|---|---|---|---|---|---|---|---|---|
| BUG-001-G01 | Governance | Frozen v1.1 brief root `README.md.txt` is missing from the working tree and was never committed (gitignored) | Medium | Loss of authoritative requirements source; audit relies on verbatim text inspected at engagement start + pilot pack | `git log --all -- README.md.txt` empty; `.gitignore` lists `README.md.txt` | inspect root for `README.md.txt` | P2 | Owner confirmation of brief text | Preserve an authoritative copy of the frozen brief in the repo as an auditable reference (no rewrite of requirements) |
| BUG-001-G02 | M6 | `maskPii` does not mask street addresses in customer message history sent to the LLM | **High** | Potential breach of the legal constraint "no customer phone numbers or addresses in third-party AI logs" | `src/lib/text.ts` `maskPii`; prompt history in `openai-compatible.ts` | low-confidence message containing a full address; inspect outgoing prompt | **P0/P1** | Decide whether address fields must be extracted by LLM or can be masked in the history copy | Mask address-like spans in the history copy while keeping the latest structured extraction path explicit; add regression test |
| BUG-001-G03 | M3 | One reminder only fires after 120 min (ticker) and handoff another 120 min later | Medium | Misses "reach within 30 minutes" and "median resolve <2h" operational targets | `src/config.ts` `reminderAfterMinutes=120`, `src/index.ts` ticker | leave a case with no reply >120 min | P1 | Owner decision on reminder cadence (avoid spam policy) | Configure a shorter default (e.g. 30 min) or document as an owner-configured parameter; add ticker test |
| BUG-001-G04 | M3 | Generalisation beyond pilot phrasing not verified; 4B local model mislabels some Tamil intents | Low | Hidden evaluator phrasings may be misclassified | `docs/live-llm-eval.md`, P14-A P14-08, `docs/eval-results.md` circularity F-16 | run novel Tamil/ambiguous cases against 4B model | P2 | Access to held-out set | Improve prompt/parser; deterministic-first merge already prevents unsafe writes |

### Optional / product-maturity gaps
| ID | Req | Finding | Severity | Impact | Evidence | Priority | Dependencies |
|---|---|---|---|---|---|---|---|
| BUG-001-G05 | G1 | ₹ cost per rescued shipment is `null` without configured provider pricing | Medium | Competition "cost per rescued" not reported as a number | `src/services/conversations.ts` `pricingConfigured` | P2 | Owner-supplied NVIDIA/LM Studio ₹ rates |
| BUG-001-G06 | M2 / ops | Automatic polling disabled by default (`POLL_NDR_MINUTES=0`); webhook registration needs public URL + key | Medium | No automatic NDR ingestion on a fresh deployment | `src/index.ts`, `src/config.ts` | P2 | Deployment config (public URL, TMS key) |
| BUG-001-G07 | Bonus | Outbound voice deferred | Low | Missing one bonus (+30 pool) | `Audit/Closed/phase-07.md` §13 | P3 | Owner approval for paid provider + DND/consent compliance |
| BUG-001-G08 | M5 / deploy | Vite production build & Docker image not executed on this Windows host | Medium | Built frontend/delivery image unverified | Rollup `ERR_DLOPEN_FAILED`, no Docker | P2 | Linux CI or Docker host |
| BUG-001-G09 | M5 | "contacted"/"rescue %" denominators are opened conversations, not confirmed contact | Low | Potential metric interpretation drift | `ConversationService.metrics()` | P3 | Owner metric definition |
| BUG-001-G10 | M4 | Timeline keyed per conversation, not aggregated by shipment | Low | Multiple conversations on one AWB would split the timeline | `timeline_events` schema | P3 | — |
| BUG-001-G11 | G2 | Brand config requires restart; no UI | Low | Operational friction | `src/config/brands.ts` module-load `overrides` | P3 | — |

## 7. Cross-reference to historical audits (untouched)
- `Audit/Closed/phase-02.md` — initial forensic audit (F-01…F-16, all closed/accepted).
- `phase-03.md` Neon · `phase-04.md` M1–M6 · `phase-05.md` G1/G2/bonus · `phase-06.md` browser/tone/live LLM · `phase-07.md` deployment/voice · `phase-08.md` concurrency · `phase-09.md` live LLM · `phase-10.md` ingestion · `phase-11.md` brand config · `phase-12.md` deployment · `phase-13.md` evaluator acceptance · `phase-14.md` P14-A/B provider management · `phase-15.md` performance.

## 8. Executive verdict
**PARTIAL COMPLIANCE — not fully closed.** Of the mandatory criteria: **M2, Evaluator contract = CLOSED**;
**M1 = CLOSED**; **M3, M4, M5, M6 = PARTIAL**, with **one High-severity open defect (BUG-001-G02: address PII in LLM prompt history)** and medium operational gaps (reminder cadence, automatic ingestion activation, production frontend build verification). Good-to-haves G1/G2 are PARTIAL (pricing input, restart-based config). Pincode serviceability and native Hindi/Tamil bonuses are CLOSED; outbound voice is OPEN/deferred.

Evidence strength: backend/TMS/safety verified on real Neon and real competition TMS; UI verified in Chromium; live inference verified on NVIDIA NIM and LM Studio. NOT VERIFIED: Vite production build, Docker image, deployed URL, held-out language generalisation, actual ₹ cost number.

## 9. Completion status of this audit
- New directory structure created: `Audit/Bugs/{Live,Closed}/`.
- Frozen brief inspected directly; M1–M6, G1, G2, bonus individually assessed with evidence tiers.
- Prioritised gap register established.
- No application source was modified; existing phase audits and Git history preserved.

Ending Git status: clean apart from this new audit file and directory.

---

## 10. Dated remediation results — Batch 1 (P0/P1/P2), 2026-12-22

| ID | Before | After | Evidence | Record |
|---|---|---|---|---|
| G02 (High) | OPEN — raw address/landmark in LLM prompt history | **CLOSED** | outgoing-prompt assertion in `npm run checks` 47/47; structured extraction preserved | `Audit/Bugs/Closed/BUG-001-G02-pii-masking.md` |
| G03 (Medium) | PARTIAL — 120 min reminder | **CLOSED** — 30 min default, one reminder + 60 min handoff | `npm run checks` 47/47 timing tests | `BUG-001-G03-reminder-cadence.md` |
| G01 (Medium) | OPEN — brief missing | **CLOSED** — exact 60-line `README.md.txt` restored & unignored | line count + `git check-ignore` | `BUG-001-G01-requirements-preservation.md` |
| G05 (Medium) | PARTIAL — untested pricing | **CLOSED (owner blocker: real rates)** | priced cost test in `npm run checks` 47/47 | `BUG-001-G05-inr-cost.md` |
| G06 (Medium) | PARTIAL — ingestion untested | **CLOSED** — dedup + 429 recovery, defaults unchanged | `npm run checks` 47/47 | `BUG-001-G06-automatic-ingestion.md` |
| G04 (Low) | PARTIAL — no held-out set | **CLOSED (limitations)** — 24 unseen cases: det 50%, NIM 75%, combined 83.3%, LM Studio unreachable | `docs/heldout-eval-results.md` | `BUG-001-G04-language-generalisation.md` |
| G08 (Medium) | PARTIAL/BLOCKED | **PARTIAL — Vite production build & E2E verified; Docker BLOCKED** | `npx vite build`, `npm test` 36/36, E2E 16/16 on Vite assets; no Docker/WSL distro | `Audit/Bugs/Live/BUG-001-G08-production-verification.md` |

### Updated compliance matrix (after Batch 1)
| Criterion | Before | After |
|---|---|---|
| M1 | CLOSED | CLOSED |
| M2 | CLOSED | CLOSED (G06 ingestion verified) |
| M3 | PARTIAL | **PARTIAL** (G03 closed; G04 generalisation limitations documented) |
| M4 | PARTIAL | PARTIAL (Batch 2 G10) |
| M5 | PARTIAL | **PARTIAL** (G08 Vite production verified; Docker remains blocked; Batch 2 G09) |
| M6 | PARTIAL | **CLOSED** (G02 high-severity PII defect fixed and verified) |
| Evaluator contract | CLOSED | CLOSED |
| G1 | PARTIAL | PARTIAL (G05 math verified; real ₹ number awaits owner pricing) |
| G2 | PARTIAL | PARTIAL (Batch 2 G11) |
| Bonus pincode / hi+ta | CLOSED | CLOSED |
| Bonus voice | OPEN (deferred) | OPEN (Batch 2 G07) |

Regression suite after Batch 1: `npm run checks` 47/47 · `npm test` (Vitest) 36/36 · `npm run eval` 300/300 · browser E2E 16/16 (Vite production assets) · Neon persistence 20/20 · live competition TMS 6/6 · server/client TypeScript + Vite build PASS · held-out eval (deterministic 12/24, NVIDIA 18/24, combined 20/24; LM Studio unreachable).

No mandatory requirement remains partially classified due to a High-severity defect; remaining PARTIAL items are Batch 2 P3 items and owner/environment blockers.

---

## 11. Dated final closure verification — 2026-12-22

| ID | Final status | Additional evidence |
|---|---|---|
| G02 | **CLOSED** | strengthened `maskPiiForLlm` (segment-wise EN/HI/Hinglish/TA/CJK, apartment/landmark cues, error-detail masking); 7 edge fixtures + all prompt paths (initial/history/repair/error) captured; `checks` 49/49 |
| G03 | **CLOSED** | env override, terminal/STOP skips, concurrent/delayed scheduler, restart safety; `checks` 49/49 |
| G01 | **CLOSED** | 60-line file tracked, byte-identical to Git object |
| G05 | **CLOSED (accounting) / OWNER-DEPENDENT (live prices)** | negative/invalid pricing clamped, null when unpriced, aggregation edges; `checks` 49/49 |
| G06 | **CLOSED** | real defect in `src/index.ts` fixed (simulator polling no longer requires a key); scheduled ingestion lifecycle 7/7 via `scripts/ingestion-lifecycle-check.mjs`; prerequisites in `docs/deployment.md` |
| G04 | **PARTIAL / BLOCKED (reopened from Closed)** | LM Studio not installed/running; held-out LM Studio evaluation not executable; prior 24-case baseline preserved; NIM spot check timed out |
| G08 | **PARTIAL / BLOCKED (Live)** | Vite build + Vitest 36/36 + E2E 16/16 on production assets PASS; Docker engine/WSL absent; `docs/docker-verification.md` provides the procedure |

Regression gate: `checks` 49/49 · `npm test` 36/36 · `eval` 300/300 · ingestion lifecycle 7/7 ·
browser E2E 16/16 (Vite production assets) · Neon persistence 20/20 · live competition TMS 6/6 ·
server/client TypeScript + Vite build PASS.

### Updated compliance matrix (final closure)
| Criterion | Status |
|---|---|
| M1 | CLOSED |
| M2 | CLOSED |
| M3 | PARTIAL (G04 held-out generalisation — LM Studio BLOCKED; 24-case sample limitations) |
| M4 | PARTIAL (Batch 2 G10) |
| M5 | PARTIAL (G08 Docker BLOCKED; Batch 2 G09) |
| M6 | CLOSED |
| Evaluator contract | CLOSED |
| G1 | PARTIAL (real provider pricing owner-dependent) |
| G2 | PARTIAL (Batch 2 G11) |
| Bonus pincode / native hi+ta | CLOSED |
| Bonus voice | OPEN (deferred, Batch 2 G07) |

**Batch 1 verdict: COMPLETE WITH LIMITATIONS (not FULLY CLOSED).** All actionable engineering defects are fixed and verified. Two conditions remain BLOCKED on external infrastructure/pricing (G04 LM Studio run, G08 Docker build) and one is OWNER-DEPENDENT (G05 actual rates). Batch 2 is not started pending review.

---

## 12. Batch 2 results — G09, G10, G11, G07 (2026-12-22)

| ID | Status | Evidence | Record |
|---|---|---|---|
| G09 | **CLOSED** | metrics dictionary, date filters, shipment-level dedupe, unknown outcomes visible; `checks` 52/52 | `Audit/Bugs/Closed/BUG-001-G09-metrics-dictionary.md` |
| G10 | **CLOSED** | `GET /api/shipments/:awb/timeline` aggregates across conversations, bounded, tenant-scoped; `checks` 52/52 | `BUG-001-G10-shipment-timeline.md` |
| G11 | **CLOSED** | `brand_configs` + migration 0003, `BrandConfigService`, ops-authenticated CRUD, Settings → Brands UI, no-restart propagation; `checks` 52/52, E2E 17/17 | `BUG-001-G11-persistent-brand-config.md` |
| G07 | **DEFERRED (assessment complete)** | provider pricing/compliance/language report, no implementation or paid service | `Audit/Bugs/Live/BUG-001-G07-voice-feasibility.md` |

### Updated compliance matrix (after Batch 2)
| Criterion | Status |
|---|---|
| M1 | CLOSED |
| M2 | CLOSED |
| M3 | PARTIAL (G04 held-out generalisation — LM Studio BLOCKED) |
| M4 | PARTIAL (shipment-wide timeline now available via API; final delivery outcome not reported by TMS sandbox) |
| M5 | PARTIAL (G08 Docker BLOCKED; metrics semantics corrected) |
| M6 | CLOSED |
| Evaluator contract | CLOSED |
| G1 | PARTIAL (G05 accounting CLOSED; real ₹ prices OWNER-DEPENDENT) |
| G2 | CLOSED (persistent tone/actions/languages, managed via Settings) |
| Bonus pincode / native hi+ta | CLOSED |
| Bonus voice | DEFERRED (owner approval required) |

Regression gate: `checks` 52/52 · `npm test` 36/36 · `eval` 300/300 · ingestion lifecycle 7/7 ·
browser E2E 17/17 (Vite production assets) · Neon persistence 20/20 · live TMS 6/6 · server/client
TypeScript + Vite build PASS. Commits: `36f1106`, `f393025`, `2b56321`.

---

## 13. Batch 2 closure addendum — 2026-12-22 (authoritative; see `BUG-001-batch2-closure-addendum.md`)

- **G11 migration numbering:** no conflict. Exactly one `0003` exists (`drizzle/0003_spicy_living_lightning.sql`,
  `CREATE TABLE IF NOT EXISTS` ×3), journal 0000–0003 sequential, applied to Neon (journal = 4). Chronology:
  P14-A created provider tables at runtime (no migration file yet, despite forward references to "0003");
  Batch 2 generation declared them plus `brand_configs` as 0003. Historical migration files were not rewritten.
- **G11 isolation:** brand names are global (PK `name`); tenants are TMS-key hashes on conversations.
  G2's per-brand requirement is satisfied application-wide; no tenant-specific brand storage exists or is
  required by v1.1. Limitation documented. **G11 CLOSED.**
- **G08 (owner decision):** competition production verification **CLOSED** (Vite build + compiled server +
  E2E 17/17); Docker is OPTIONAL and not a competition blocker.
- **M5:** reassessed per capability (list/filters/view/takeover/metrics) against browser evidence → **CLOSED**.
- **G04:** LM Studio held-out evaluation **DEFERRED** (service unavailable); baseline preserved unchanged.
- **G05:** accounting implementation **CLOSED**; actual provider pricing **OWNER-DEPENDENT**.
- **G10:** shipment timeline **CLOSED**; final-delivery outcome limitation (TMS sandbox) preserved.

Updated matrix: M1, M2, M4, M5, M6, evaluator contract, G2, bonus pincode/hi+ta = CLOSED ·
M3 = CLOSED WITH DOCUMENTED LIMITATIONS · G1 = PARTIAL (live pricing owner-dependent) · voice = DEFERRED.

**Batch 2 verdict: CLOSED WITH LIMITATIONS.** Batch 3 is not started.

### Owner correction (2026-12-22, recorded after review)
M3's classification is superseded by this note: **CLOSED WITH DOCUMENTED LIMITATIONS**, not PARTIAL.
The mandatory M3 behaviours are verified (correct per-reason conversations, customer-language replies,
structured outcomes, confirmation before write, one reminder, polite refusal/abuse handling; 300/300 pilot
evaluation; live TMS across English/Hindi/Hinglish/Tamil; native-script replies; deterministic-first
safeguards). The 24-example held-out set is additional model-quality evidence only; generalisation against
unseen phrasings is not itself an explicit M3 deliverable and is therefore tracked separately as
**G04 DEFERRED: additional held-out language-generalisation evaluation, including LM Studio verification**.
This removes the last classification inconsistency in the register; no application code was changed for it.
