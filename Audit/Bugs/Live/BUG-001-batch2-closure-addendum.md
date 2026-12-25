# BUG-001 — Batch 2 Closure Addendum (dated 2026-12-22)

Starting HEAD: `ec0c39e` · Working tree: clean before this addendum · Scope: audit + classification only
(no application behaviour changed).

> **Superseded By:** See `BUG-LIMITATIONS-register.md` for consolidated limitation classification across Batch 2 scope.
>
> **Note:** This addendum provides individual closure statuses for G04/G07. See Limitations Register for unified view.

## A. Verification results

### G11 — Migration numbering & database history
**Finding.** Two phase reports mention migration `0003`. Direct inspection:
- Single migration file `drizzle/0003_spicy_living_lightning.sql`; journal entries `0000, 0001, 0002, 0003` (sequential, no duplicates).
- Chronology from Git: `0000` in `db7c6b6`, `0001`/`0002` in `ff806ba`, `0003` generated in `f393025` (Batch 2).
- P14-A (`f1280a8`) added `ai_provider_profiles` + `ai_runtime_settings` to the Drizzle schema and created
  them via idempotent runtime DDL in `PgStore.init()` (`CREATE TABLE IF NOT EXISTS`); no migration file was
  generated at that time, although `Audit/Closed/phase-14.md` described the tables as "migration 0003".
- `0003` declares all three tables with `CREATE TABLE IF NOT EXISTS`; applied to Neon successfully
  (Neon journal = 4 entries; schema report shows all 9 tables with expected columns/constraints/indexes).
- Fresh DB: 0000→0003 creates everything in order. Existing DB upgrade: verified live (0003 is a no-op for
  the two pre-existing provider tables, creates `brand_configs`).

**Root cause of the apparent discrepancy:** documentation anticipated migration number 0003 in P14-A, but the
file was generated later (Batch 2) when `db:generate` reconciled the full post-P14-A schema. This is a
documentation chronology issue, not a numbering conflict.
**Action:** no historical migration rewritten (per instructions). This addendum is the correction of record.
**Status: VERIFIED — no conflict.** Smallest safe correction is documentation only (this section); the applied
migration and runtime DDL are consistent and idempotent.

### G11 — Brand configuration isolation
- **Tenant representation:** TMS tenant ⇔ SHA-256 hash of its API key (`conversations.tms_key_hash`).
- **Brand identifier:** `brand_configs.name` is a global primary key. Two tenants cannot hold different
  configurations for the same brand name (brand names are global in this system).
- **Retrieval/update boundaries:** `/api/admin/brands` is fail-closed behind `OPS_API_TOKEN`; brand config
  itself contains no tenant secret. Brand config is application-wide, matching G2's "per brand" requirement.
- **Requirement check:** the frozen v1.1 brief requires per-brand tone/allowed actions/languages — satisfied.
  Tenant-specific brand storage is **not** required by v1.1.
- **Status: CLOSED** with documented limitation: brand names are global identifiers; a future enterprise
  multi-tenant deployment needing per-tenant brand overrides would require `(tenant_id, name)` keys.
  No cross-tenant exposure exists today (no per-tenant brand data is stored at all).

### G08 — Docker classification (owner decision)
- Competition-related production verification: **PASS** — Vite production build succeeds (`161 kB` gzip CSS+JS ≈ previous run shapes), compiled Node server serves hashed assets, SPA + `/api/*` routing verified, browser E2E 17/17, Vitest 36/36, checks 52/52.
- Docker image/runtime: **OPTIONAL, NOT A COMPETITION BLOCKER** (reclassified per owner decision). Container
  build was not executed (no Docker engine). Reproducible procedure remains in `docs/docker-verification.md`.
- **Status: CLOSED for competition purposes; Docker tracked separately as optional deployment verification.**

### M5 — Operations console reassessment (per-capability)
| Capability | Evidence | Status |
|---|---|---|
| Live operations list | `GET /api/conversations`, `GET /api/shipments`; E2E list render | PASS |
| Filters | reason/state/brand/language/human/search (API + UI); checks + E2E filter test | PASS |
| Conversation view | messages, intent, pending, operations, timeline; E2E detail inspection | PASS |
| Human takeover | takeover/release + 409 ownership; E2E; checks | PASS |
| Metrics + definitions | `GET /api/metrics` with G09 dictionary (documented numerators/denominators) | PASS |
- **Status: CLOSED** (reclassified from PARTIAL; the previous Docker-related caveat no longer applies).

### G04 — LM Studio held-out evaluation
- Baseline preserved unchanged: deterministic 12/24, NVIDIA NIM 18/24, combined runtime 20/24.
- LM Studio: **DEFERRED** (owner decision). The service was unavailable (not installed/running on this
  host during the Batch 2 run); no baseline was modified and no LM Studio result is claimed.
- Status: **NOT CLOSED / DEFERRED** (record remains in `Audit/Bugs/Live/`). Non-blocking for competition readiness.

### G05 — INR cost accounting
- **Accounting implementation: CLOSED.** Token counts flow from provider `usage` into `metrics()`;
  pricing is configurable (`INR_PER_1K_INPUT_TOKENS`, `INR_PER_1K_OUTPUT_TOKENS`, clamped ≥ 0);
  unconfigured pricing returns `null` (never ₹0); aggregation, avoided-RTO (₹150–200 range from the
  brief) and net savings are tested with clearly-labelled sample rates.
- **Actual provider INR pricing: OWNER-DEPENDENT.** No real NVIDIA/LM Studio rates are asserted.
- Status: split accordingly (implementation CLOSED; live ₹ reporting pending owner-supplied rates).

### G10 — Shipment timeline verification
- `GET /api/shipments/:awb/timeline` exists, aggregates across conversations for the shipment's tenant,
  retains `conversationId` provenance, deterministic ordering (`at, event, conversationId, id`),
  bounded `limit`, tenant-scopable via `tms_key_hash`.
- **Limitation preserved:** a successful recovery TMS write-back does **not** prove ultimate delivery;
  the competition TMS sandbox does not report a final delivery outcome. Timeline authenticity is
  therefore about recorded events, not delivered status.
- Status: **CLOSED (timeline functionality)**, limitation documented.

## C. Updated requirements matrix
| Criterion | Implementation status | Verification status |
|---|---|---|
| M1 Discovery note | Implemented | **CLOSED** |
| M2 TMS integration | Implemented | **CLOSED** (live TMS 6/6; Neon persistence; multi-instance 8/8) |
| M3 Multilingual agent | Implemented | **PARTIAL → verified on pilot + live sets**; held-out generalisation DEFERRED (G04) |
| M4 Write-back & timeline | Implemented | **CLOSED** (G10 limitation: sandbox has no final-delivery signal) |
| M5 Ops console | Implemented | **CLOSED** (corroborated by Chromium E2E 17/17 on production assets) |
| M6 Safety | Implemented | **CLOSED** (G02 verified; STOP/no-promise/encryption) |
| Evaluator contract (`/api/eval/*`) | Implemented | **CLOSED** (exact shapes; live TMS 6/6) |
| G1 Eval harness + ₹ cost | Implemented | **PARTIAL** (harness CLOSED 300/300; live ₹ pricing OWNER-DEPENDENT) |
| G2 Brand config | Implemented | **CLOSED** (persistent, managed; global-brand limitation documented) |
| Bonus pincode serviceability | Implemented | **CLOSED** |
| Bonus native Hindi/Tamil | Implemented | **CLOSED** |
| Bonus outbound voice | Not implemented | **DEFERRED** (G07) |
| Production verification (competition scope) | Implemented | **CLOSED** (Vite build + served assets; Docker OPTIONAL) |

## D. Remaining conditions
- **Functional gaps:** none outstanding against M1–M6/G1–G2 as classified above.
- **Deferred:** G04 LM Studio held-out run; G07 outbound voice (owner approval + provider budget).
- **Owner-dependent:** provider INR pricing (G05 live rates); deployment/public repository (owner action from Phase 7).
- **External integration limitations:** TMS sandbox has no final-delivery outcome signal; webhook delivery
  not guaranteed by TMS (polling fallback documented).
- **Optional deployment work:** Docker image build/runtime verification (non-blocking).

## E. Verdict
**Batch 2: CLOSED WITH LIMITATIONS.** G09, G10, G11 verified closed; G07 deferred by decision; G08
competition production verification closed with Docker explicitly optional; M5 closed on per-capability
browser evidence. G04 remains deferred (LM Studio unavailable) and G05 live pricing remains
owner-dependent — neither blocks competition readiness, and neither is misrepresented as complete.
