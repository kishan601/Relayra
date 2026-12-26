# BUG-LIMITATIONS-register.md — Canonical Live Status & Superseded Audits Register

**Last Updated:** 2026-12-26  
**Repository:** `D:\Others\My_Projects\RELAYRA`  
**Base Commit:** `3ff4f6dcb4568a51d097f183a3d14bd674b246c2` · **BDR-002 Implementation Commit:** `506f19fbbefea4bc8bf6b5a12ed229f07984458b`  
**Purpose:** Single consolidated register replacing 7 superseded/unused audit files previously in `Audit/Bugs/Live/`. All verbatim originals remain preserved in Git history at commit `3ff4f6d` (see §5).  
**Active Remediation Audit (kept separate):** [BDR-002-encryption-performance-remediation.md](file:///d:/Others/My_Projects/RELAYRA/Audit/Bugs/Live/BDR-002-encryption-performance-remediation.md).

---

## 1. Executive Status Matrix

| ID / Area | Classification | Active Blocker? | Summary |
|---|---|---|---|
| **BDR-002 / Recurring API Latency (2.5–10.6 s)** | **IMPLEMENTED — VERIFIED WITH DOCUMENTED LIMITATIONS** (`506f19f`) | No | Option A bounded derived-key reuse implemented in `src/lib/crypto.ts`; root cause **verified** as synchronous per-row `scryptSync` (NOT Neon connection churn, NOT AI reasoning). Compiled-app benchmark: derivations `2,504 → 0`; conversations `7,045 → 2,574 ms`, metrics `3,799 → 2,411 ms`, shipments `3,706 → 1,530 ms`, burst `6,502 → 1,748 ms`, event-loop max `2,888 → 18 ms`. See `BDR-002-encryption-performance-remediation.md` §13. |
| **Neon pool idle timeout (`f3083c4`)** | **VERIFIED & RETAINED** | No | `idleTimeoutMillis: 120_000` retains connections cleanly across 12 s & 24 s idle gaps (`removes=0`, same backend PID). Behavior >24 s idle is unverified. |
| **Phase 08 — Cross-instance concurrency** | **CLOSED / PASSED** | No | Conditional `UPDATE` row-level lease (`lease_owner`, `lease_until`, 120 s TTL) added in `ff806ba` before the Phase 08 audit was written. Advisory locks were never used. |
| **G04 — LM Studio held-out language eval** | **DEFERRED (Owner/Env)** | No | 24-case baseline preserved (det 12/24, NIM 18/24, combined 20/24). LM Studio not installed/running on port `1234`. |
| **G07 — Outbound voice** | **DEFERRED (Owner Decision)** | No | Feasibility assessment complete (Twilio/Plivo/Exotel, TRAI/DND/opt-out compliance). No provider purchased or code written. |
| **G05 — Live INR provider pricing** | **CLOSED (Accounting) / OWNER-DEPENDENT (Rates)** | No | Token math, `null` when unpriced, non-negative clamping verified; real NVIDIA/LM Studio rates require owner input. |
| **G08 — Production verification / Docker** | **CLOSED (Competition) / OPTIONAL (Docker)** | No | Vite build + compiled server + E2E 17/17 PASS. Docker image build not executed (no Docker engine); procedure in `docs/docker-verification.md`. |
| **G10 — Shipment timeline** | **CLOSED (Limitation Documented)** | No | `GET /api/shipments/:awb/timeline` implemented and bounded. TMS sandbox has no final-delivery outcome signal. |
| **G11 — Persistent brand config** | **CLOSED (Limitation Documented)** | No | `brand_configs` + migration `0003` (no numbering conflict). `name` is global PK (not tenant-scoped). |
| **G06 — Automatic NDR ingestion** | **CLOSED (Config-gated)** | No | Polling disabled by default (`POLL_NDR_MINUTES=0`); webhook registration requires `PUBLIC_BASE_URL` + `TMS_API_KEY`. |
| **M1–M6, Evaluator Contract, G2, Bonus (pincode, hi/ta)** | **CLOSED** (`M3`: CLOSED WITH DOCUMENTED LIMITATIONS) | No | Verified in Batch 1 & Batch 2; see §4.4. |

---

## 2. Closed Workstream — BDR-002 (API Latency / `scryptSync`)

**Authoritative document:** `Audit/Bugs/Live/BDR-002-encryption-performance-remediation.md` (IMPLEMENTED in commit `506f19f`, 2026-12-26; verification results in §13).

### Corrections to Earlier Superseded Audits
Both `BUG-001-phase15-db-latency.md` and the prior draft of `BUG-LIMITATIONS-register.md` contained incorrect claims (and the prior draft of this register also contained corrupted/garbled text). Record of corrections:
1. **NOT connection churn:** Instrumented runtime runs showed `poolsCreated=1`, `newConn=0`, `removes=0`, `errors=0` across slow sequential and concurrent requests, and identical `pg_backend_pid()` across 12 s and 24 s idle gaps.
2. **NOT AI reasoning:** `GET /api/conversations`, `GET /api/metrics`, `GET /api/shipments`, and `GET /api/health` make **zero** LLM calls.
3. **ACTUAL verified root cause:** `src/lib/crypto.ts` calls `scryptSync(secret, salt, 32)` synchronously on every `decryptSecret()` call (~32–35 ms each). With **78/78** encrypted rows in `conversations`, every `listConversations()` call blocks the Node.js event loop for **~2.4–2.66 s** (concurrent Ops Console polls: **~5.2–5.5 s**; 6-way burst: **~8.0 s**, stalling `/api/health` to **9.8 s** and timeline to **10.6 s**).
4. **Salt is fixed per context** (`'relayra-at-rest'` for `'tms'`, `'relayra-at-rest:ai-provider'` for `'ai-provider'`), not stored per record (`enc:v1:<12B iv>:<16B tag>:<ct>`).
5. **Measured A/B impact** (real Neon, 78 encrypted rows, Option A memoized key reuse):
   - Total `scryptSync` derivations: `2,504` → **`1`**
   - `GET /api/conversations` median/p95: `2,881.2 / 2,965.7 ms` → **`251.5 / 509.2 ms`** (`fromRow` `2,395.4 ms` → **`1.6 ms`**)
   - `GET /api/metrics` median/p95: `2,875.8 / 2,932.5 ms` → **`250.2 / 484.6 ms`**
   - `GET /api/shipments` median/p95: `3,086.0 / 3,201.9 ms` → **`498.1 / 500.6 ms`** (remaining ~250 ms is sequential queries)
   - Ops Console burst wall median/p95: `5,191.4 / 5,302.9 ms` → **`506.8 / 655.6 ms`** (event-loop p95 `2,350.9 ms` → **`17.9 ms`**)
6. **Other factual corrections to `BUG-001-phase15-db-latency.md`:**
   - `connectionTimeoutMillis` default is **`15000`**, not `5000` (`src/store/pg.ts:16`).
   - `idleTimeoutMillis: 120_000` was applied in commit **`f3083c4`**, not `3aa1306` (`3aa1306` is the startup banner).
   - `GET /api/health` is 0.5–1.5 ms only when `LLM_PROVIDER=deterministic`; under the code default `LLM_PROVIDER=nvidia`, it awaits `router.describe()` (1 DB query, ~253 ms warm).
7. **Separate follow-up (not in BDR-002):** `GET /api/conversations`, `GET /api/metrics`, `GET /api/shipments`, `GET /api/conversations/:id`, and `runReminderTick()` never use `tmsApiKey`; omitting it via SQL projection can be scheduled separately.

### 2.8 Post-Implementation Verification (2026-12-26, commit `506f19f`)
- **Change:** `src/lib/crypto.ts` only — bounded `Map` (max 16) keyed by `SHA-256(context + '\0' + secret)` inside `deriveKey()`, returning defensive `Buffer` copies; synchronous API, `enc:v1:` format, salts and context isolation unchanged.
- **Security / compatibility:** 13/13 checks PASS against actual compiled `dist/lib/crypto.js`; all **78/78** live Neon `enc:v1:` rows decrypt identically to pre-change baseline (SHA-256 match, no plaintext logged).
- **Actual compiled-app A/B benchmark** (real `dist/` vs compiled pre-change `dist/` copy, identical Neon conditions and 78 rows): derivations `2,504 → 0`; `GET /api/conversations` median/p95 `7,045.0 / 10,016.7 → 2,574.2 / 3,842.1 ms`; `GET /api/metrics` `3,798.9 / 4,430.8 → 2,411.0 / 3,281.3 ms`; `GET /api/shipments` `3,705.5 / 4,196.7 → 1,529.9 / 2,292.4 ms`; Ops Console burst wall `6,501.7 / 10,806.2 → 1,748.3 / 2,335.8 ms`; event-loop max `2,887.8 → 18.1 ms`; pool `connects/removes/errors` `1/1/0 → 0/0/0`; end heap `18.0 → 18.6 MB`. Absolute latencies were higher than the §2.5 window due to elevated Neon RTT; the A/B isolation is valid.
- **Regression status (NOT complete verification):** `npm run typecheck`, `npm run build`, `npm run eval` (300/300) and `scripts/ingestion-lifecycle-check.mjs` (7/7) PASS. `npm test` 33/36 and `npm run checks` abort on **pre-existing date-dependent simulator failures** (Saturday 26 Dec 2026 → "tomorrow" = Sunday, no delivery slot), reproduced identically on pre-change crypto; a date-adjusted temp copy of `checks.ts` passed 41 checks including P14 credential encryption/purpose separation before another pre-existing date-dependent assertion. `scripts/persistence-check.mjs`, `scripts/live-tms-check.mjs` and `scripts/multi-instance-check.mjs` remain **BLOCKED** by missing `TMS_API_KEY` (live TMS 401). No regressions attributable to BDR-002 were observed.

---

## 3. Deferred & Owner-Dependent Limitations

### 3.1 G04 — Held-Out Language Generalisation (DEFERRED / BLOCKED on LM Studio)
- **Preserved baseline:** `data/heldout_conversations.jsonl` (24 unseen phrasings), `scripts/heldout-eval.ts`, `docs/heldout-eval-results.md`:
  - Deterministic: **12/24** (50.0%)
  - NVIDIA NIM: **18/24** (75.0%)
  - Combined runtime: **20/24** (83.3%)
  - LM Studio: **NOT VERIFIED**
- **Last check (2026-12-22):** Port `1234` closed; no LM Studio process or executable installed. A spot check against NVIDIA NIM timed out (~20 s/call). Deterministic-first runtime remains safe and functional. No tuning was done on held-out examples.
- **To close:** Launch LM Studio (OpenAI-compatible server on `127.0.0.1:1234`, e.g. `qwen/qwen3-vl-4b`), run `npx tsx scripts/heldout-eval.ts`, record exact model ID and per-case results in `docs/heldout-eval-results.md`. Expand held-out set beyond 24 cases before drawing generalisation conclusions.
- **Note:** Per 2026-12-22 owner decision, G04 is tracked separately and is **not** an M3 blocker.

### 3.2 G07 — Outbound Voice Feasibility (DEFERRED / Owner Decision)
- **Status:** Assessment complete (2026-12-22). No provider purchased, no credentials configured, no outbound calls made, no production voice code written.
- **Researched provider pricing & languages (point-in-time; re-confirm before purchase):**

| Provider | India Outbound Pricing | Languages / TTS | Notes |
|---|---|---|---|
| Twilio | $0.0496/min (mobile), $0.0699/min (local/major cities); outbound to India must originate from non-Indian numbers | `hi-IN`, `ta-IN`, `en-IN` via Google/Polly voices; no dedicated Hinglish voice | Carrier blocking risk for short high-volume calls; explicit consent under TRAI/DoT UCC rules |
| Plivo | ₹0.38/min to Indian mobiles, 30 s billing pulse (published 2026-11-15) | Hindi/Tamil/English built-in TTS; no native Hinglish voice | INR billing; 30 s pulse inflates short no-answer calls |
| Exotel | Plans ₹9,999 / ₹19,999 / ₹49,499 (5–11 months, incl. credits + ExoPhone rental + GST extra); no public per-minute rate | India-native; ExoPhone caller ID, Hindi/Tamil/English IVR & TTS | Request written per-minute mobile/landline rates, pulse vs per-second, ring vs answer billing start, 18% GST |

- **Sources:** `twilio.com/en-us/voice/pricing/in`, `twilio.com/en-us/guidelines/in/voice`, `exotel.com/blog/voice-call-api-in-india/`, `bananaflow.ai/blog/plivo-vs-twilio-vs-exotel/`, `bananaflow.ai/blog/exotel-pricing/`.
- **Compliance & consent requirements:**
  - **TRAI DND / UCC:** Transactional/service calls tied to an existing relationship permitted; promotional calls blocked on DND numbers (7-day scrubbing window). Consent records must be retained.
  - **DLT:** Required for commercial SMS/OTP fallbacks, not voice alone.
  - **Opt-out:** Voice worker must respect Relayra/TMS `opted_out` (`STOP`) before dialing.
  - **Recording / retention:** Disclosure, consent, and retention policy required (voice biometrics + PII).
- **Conceptual architecture (not implemented):** Channel feeding existing `ConversationService.processMessage()` (transcript in → reply out → TTS), adding provider adapter, call-state machine, consent/DND gate, transcript PII masking, and human escalation. Estimated effort: ~5–10 engineer-days + onboarding/legal/tuning.
- **Risks:** Low NDR answer rates; ring-start / 30 s pulse billing inflating cost per rescue vs ₹150–200 avoided RTO; uneven Hinglish ASR/TTS accuracy (confirm-before-write risk).
- **Decision:** **DEFER** (bonus +30 pool, non-blocking). Relayra retains **one reminder (30 min) → ops handoff (60 min)**.

### 3.3 G05 — Live Provider INR Pricing (OWNER-DEPENDENT)
- Accounting implementation is **CLOSED** (`INR_PER_1K_INPUT_TOKENS`, `INR_PER_1K_OUTPUT_TOKENS` clamped ≥ 0; returns `null` when unpriced, never fake `₹0`; avoided-RTO range ₹150–200 from brief; tested with labelled sample rates).
- Actual live `costPerRescuedShipmentInr` requires owner-supplied NVIDIA / provider pricing.

### 3.4 G08 — Docker Deployment Verification (OPTIONAL)
- Competition production verification is **CLOSED**: Vite production build, compiled Node server serving hashed assets, SPA + `/api/*` routing, browser E2E 17/17, Vitest 36/36, checks 52/52.
- Docker image build/runtime verification was **not executed** (no Docker engine / WSL distro). Reclassified as **OPTIONAL, non-blocking**; procedure preserved in `docs/docker-verification.md`.

### 3.5 External / Schema Limitations (Accepted & Documented)
- **G10 (TMS sandbox):** `GET /api/shipments/:awb/timeline` is deterministic, bounded, and tenant-scopable via `tms_key_hash`. Sandbox does not report a final delivery outcome; a successful recovery write-back does not prove final delivery.
- **G11 (Brand PK):** `brand_configs.name` is a global primary key (matches v1.1 G2). Per-tenant brand overrides would require `(tenant_id, name)` in a future multi-tenant deployment.
- **G06 (Ingestion activation):** Automatic polling defaults to `POLL_NDR_MINUTES=0`; webhook registration requires `PUBLIC_BASE_URL` + `TMS_API_KEY`.
- **TMS webhooks:** Delivery is not guaranteed by the TMS (polling fallback documented).
- **Deployment / public repository:** Owner action from Phase 7.

---

## 4. Closed & Reconciled Historical Audits

### 4.1 Phase 08 — Cross-Instance Conversation Concurrency (CLOSED / PASSED)
- **Commit implementing fix:** `ff806ba` (2026-12-22) — **before** `phase-08-concurrency-audit.md` was written.
- **Actual mechanism:** Conditional `UPDATE` row-level lease in `src/store/pg.ts:124–148` using `conversations.lease_owner` and `conversations.lease_until` (`src/db/schema.ts:25–27`), TTL `120_000 ms`, acquire deadline `60_000 ms`, poll interval `150 ms`. Pooler-safe (works through Neon transaction pooling). **PostgreSQL advisory locks (`pg_advisory_lock`) were never implemented**; the original audit mischaracterized the comment in `src/store/pg.ts:119–122`.
- **Protected mutation paths:** `processMessage()`, `sendReminder()`, `takeover()`, `release()`, and `operatorMessage()` all route through `ConversationService.withLock()`.
- **Timeouts:** `dbInitTimeoutMs = 20000` (`src/config.ts:68`), `connectTimeoutMillis = 15000` (`src/store/pg.ts:16`).
- **Verification:** `scripts/multi-instance-check.mjs` (8/8), Neon persistence check (20/20 incl. cross-connection atomic `claimOperation()`).
- **Minor residual notes (non-blocking):** No lease heartbeat (processing bounded ~30 s by TMS timeouts vs 120 s TTL); crash recovery relies on 120 s TTL expiry (logically sound, not chaos-tested in production); `src/store/pg.ts` comment phrasing mentioning advisory locks could be clarified in a future cleanup.

### 4.2 Phase 15 DB Latency Audit (`BUG-001-phase15-db-latency.md`) — DISPROVEN / SUPERSEDED
- Original claim that per-request Neon connection establishment caused recurring 2–6 s latency is **disproven** for warm/repeated requests by instrumented runtime evidence (see §2 and `BDR-002-encryption-performance-remediation.md`).
- The pool eviction fix from commit `f3083c4` (`idleTimeoutMillis: 120_000`) **remains valid and verified** for preventing 10 s idle-gap evictions, even though it did not remove the `scryptSync` CPU bottleneck.

### 4.3 Batch 2 Closure Addendum (`BUG-001-batch2-closure-addendum.md`) — CLOSED WITH LIMITATIONS
- **G11 migration chronology:** No numbering conflict. Single `drizzle/0003_spicy_living_lightning.sql` (`CREATE TABLE IF NOT EXISTS` ×3); journal `0000–0003` sequential (`0000` in `db7c6b6`, `0001`/`0002` in `ff806ba`, `0003` in `f393025`); applied to Neon (journal = 4). P14-A (`f1280a8`) added the two provider tables via runtime DDL while forward-referencing "0003".
- **G11 isolation:** Brand names are global PK (`name`); `/api/admin/brands` is fail-closed behind `OPS_API_TOKEN`; no tenant secrets stored in `brand_configs`.
- **G08:** Competition production verification CLOSED; Docker OPTIONAL.
- **M5:** Reassessed per capability (list, filters, conversation detail, human takeover/409, metrics dictionary) against Chromium E2E 17/17 → CLOSED.
- **G05:** Split into accounting CLOSED / live pricing OWNER-DEPENDENT.
- **G10:** Timeline API CLOSED; sandbox final-delivery limitation documented.

### 4.4 Authoritative Requirements Matrix (Consolidated from `BUG-001-problem-statement-closure-audit.md`)

*(Includes Batch 1, Batch 2, and 2026-12-22 owner correction on M3.)*

| Criterion | Final Classification | Key Evidence |
|---|---|---|
| M1 Discovery note | **CLOSED** | `docs/discovery.md` (63 lines) |
| M2 TMS integration | **CLOSED** | Retries/rate limit/idempotency/reconcile; live TMS 6/6; Neon persistence 20/20; multi-instance 8/8; G06 lifecycle 7/7 |
| M3 Multilingual agent | **CLOSED WITH DOCUMENTED LIMITATIONS** | 300/300 pilot eval; live TMS EN/HI/Hinglish/TA; native scripts; G03 30 min reminder / 60 min handoff; owner correction separates G04 |
| M4 Write-back & timeline | **CLOSED** | Operation ledger + confirm-before-write + G10 `GET /api/shipments/:awb/timeline` (sandbox final-delivery limitation) |
| M5 Ops console | **CLOSED** | Live list, filters, detail, takeover/409, G09 metrics dictionary; E2E 17/17 on Vite production assets |
| M6 Safety | **CLOSED** | G02 `maskPiiForLlm` fixed & verified (checks 49/49); STOP, abuse, no-promise, AES-256-GCM at rest |
| Evaluator contract (`/api/eval/*`) | **CLOSED** | Exact contracts; live TMS 6/6 |
| G1 Eval harness + ₹ cost | **PARTIAL** | Harness CLOSED (300/300); G05 accounting CLOSED; real ₹ rates OWNER-DEPENDENT |
| G2 Brand config | **CLOSED** | G11 persistent `brand_configs`, CRUD + Settings → Brands UI (global PK limitation) |
| Bonus: pincode serviceability | **CLOSED** | `GET /v1/pincodes/{pin}` + 3-attempt escalation; live TMS 6/6 |
| Bonus: native Hindi / Tamil | **CLOSED** | Templates + eval (hi 69/69, ta 49/49) + live TMS |
| Bonus: outbound voice | **DEFERRED** | G07 assessment complete; owner approval + budget required |
| Production verification (competition) | **CLOSED** | Vite build + compiled server + E2E 17/17; Docker OPTIONAL |

**Latest recorded regression gate (Batch 2):** `npm run checks` 52/52 · `npm test` (Vitest) 36/36 · `npm run eval` 300/300 · ingestion lifecycle 7/7 · browser E2E 17/17 (Vite production assets) · Neon persistence 20/20 · live competition TMS 6/6 · server/client TypeScript + Vite build PASS. Commits: `36f1106`, `f393025`, `2b56321`.

**Batch 1 Closed Items (records remain untouched in `Audit/Bugs/Closed/`):**
- G01 (`BUG-001-G01-requirements-preservation.md`), G02 (`BUG-001-G02-pii-masking.md`), G03 (`BUG-001-G03-reminder-cadence.md`), G05 (`BUG-001-G05-inr-cost.md`), G06 (`BUG-001-G06-automatic-ingestion.md`), G08 (`BUG-001-G08-production-verification.md`), G09 (`BUG-001-G09-metrics-dictionary.md`), G10 (`BUG-001-G10-shipment-timeline.md`), G11 (`BUG-001-G11-persistent-brand-config.md`).

---

## 5. Superseded Files Index (Removed from `Audit/Bugs/Live/`)

All 7 files below were consolidated into this register and removed from `Audit/Bugs/Live/`. Verbatim historical copies remain retrievable via `git show 3ff4f6d:Audit/Bugs/Live/<filename>`:

| Removed File | Reason Superseded | Where Captured Here |
|---|---|---|
| `phase-08-concurrency-audit.md` | Written against already-fixed repo (`ff806ba`); misidentified lease as advisory lock | §4.1 |
| `BUG-001-phase08-audit-reconciliation.md` | Reconciled Phase 08; §6 repeated incorrect "AI reasoning (ScryptSync)" latency claim | §2, §4.1 |
| `BUG-001-phase15-db-latency.md` | Diagnosis disproven by runtime instrumentation; factual errors (`5000 ms`, `3aa1306`, `/api/health`) | §2, §4.2 |
| `BUG-001-G04-language-generalisation.md` | Deferred/blocked limitation consolidated | §3.1 |
| `BUG-001-G07-voice-feasibility.md` | Deferred assessment consolidated | §3.2 |
| `BUG-001-batch2-closure-addendum.md` | Batch 2 closure record consolidated | §3.3–3.5, §4.3 |
| `BUG-001-problem-statement-closure-audit.md` | Master closure matrix consolidated (all Batch 1/2/owner corrections preserved) | §4.4 |

*Note:* Existing references in `Audit/Bugs/Closed/BUG-001-G08-production-verification.md` and `Audit/Closed/submission-readiness-audit.md` are left untouched to preserve closed/historical audit records.

---

## 6. Open Questions & Decisions Pending Owner

1. **BDR-002:** Option A implemented in `506f19f` and accepted; no approval pending. Remaining optional follow-ups are separate from BDR-002.
2. **Optional follow-ups (separate from BDR-002):**
   - Omit `tms_api_key` from list/metrics/shipments/reminder SQL projections (`listConversationSummaries()`).
   - Parallelize `GET /api/shipments` queries with `Promise.all`.
   - Decide whether `GET /api/health` should continue calling `router.describe()` under default `LLM_PROVIDER=nvidia`.
   - Verify Neon pooled idle behavior beyond 24 s (e.g., 60 s / 120 s / 300 s).
3. **Deferred owner items:** Real INR provider rates (G05), LM Studio held-out run (G04), outbound voice budget/compliance (G07), optional Docker verification (G08), and deployment/public repository.
