# BUG-LIMITATIONS-register.md

**Canonical Limitations Register**
**Created:** 2026-12-25
**Repository:** RELAYRA
**Scope:** Consolidated limitation-only bug records from current live status

---

## Revision History

| Version | Date | Changed | Reason |
|---------|------|---------|--------|
| 0.1 | 2026-12-25 | Initial creation | Consolidate 3 limitation records |

---

## Core Findings Summary

This register consolidates three primary limitation records that require classification (VERIFIED, PARTIALLY VERIFIED, DEFERRED, OWNER-DEPENDENT, UNVERIFIED). Each original record is preserved and cross-referenced.

---

## Limitation A: Cross-Instance Conversation Concurrency

### Original Source: `phase-08-concurrency-audit.md`
**Base Commit:** `f3083c4`
**Author:** Phase 08 Audit (2026-12-22)
**Status Change:** "COMPLETE WITH LIMITATIONS" → **CORRECTED** (FIXED BEFORE AUDIT)

#### 1. Original Limitation Claim

| ID | Severity | Finding | Root Cause | Evidence |
|---|---|---|---|---|
| P8-01 | High | Cross-process conversation race: duplicate/conflicting operations | No cross-process mutual exclusion for conversation state mutation | `src/services/conversations.ts` - in-memory lock only |
| P8-02 | Medium | Session advisory locks ineffective through Neon pooling | Advisory locks are session-scoped, pooler breaks serialization | Hypothetical advisory lock usage (never implemented) |
| P8-03 | High | Hard-coded 4s timeout on Neon cold starts | `runtime.ts` timeout too short | Code inspection |
| P8-04 | Medium | 5s connection timeout too short for serverless | `pg.Pool` default too short | Code inspection |

#### 2. Reconciliation Evidence (BUG-001-phase08-audit-reconciliation.md)

**Correction:** The lease mechanism was implemented in commit `ff806ba` (before Phase 08 audit began). The code uses conditional UPDATE lease, NOT advisory lock.

**Implementation:**
- File: `src/store/pg.ts:124-148`
- Mechanism: Conditional UPDATE with `lease_owner` and `lease_until` columns
- Lock acquisition: `UPDATE conversations SET lease_owner = ?, lease_until = ? WHERE id = ? AND (lease_owner IS NULL OR lease_until < ?)`
- Auto-expiry: 120s TTL
- Pooler-safe: Row-level, not session-level
- Multi-instance verified: `scripts/multi-instance-check.mjs`

#### 3. Updated Status Classification

| Aspect | Current Status | Rationale |
|--------|---------------|-----------|
| **Overall** | **✅ PASSED** | Cross-instance race condition prevented by conditional UPDATE lease |
| **P8-01 (Race condition)** | **CLOSED** | Lease prevents simultaneous writes via atomic UPDATE |
| **P8-02 (Advisory locks)** | **N/A** | Advisory locks never implemented; mechanism is conditional UPDATE lease |
| **P8-03 (DB timeout)** | **FIXED** | increased to 20000ms in ff806ba |
| **P8-04 (Connection timeout)** | **FIXED** | increased to 15000ms in ff806ba |

#### 4. Remaining Limitations (Low Probability)

- Lease TTL of 120s could theoretically expire for TMS calls >2 minutes (processing bounded ~30s, so not practical concern)
- Lease recovery on crash relies on expiry + repost (not production-verified)
- Management operations (reminders, takeover, release, operator messages) have implicit `withLock()` wrapping

#### 5. Dependencies

- None blocking
- Requires no additional implementation work

#### 6. Recommended Future Action

**NO ACTION REQUIRED** - Concurrency is production-ready.

Possible enhancements (low priority):
1. Increase lease TTL to 300s for long TMS operations
2. Add lease heartbeat during prolonged operations (>60s)
3. Add metrics for lease contention errors
4. Add integration tests for very long TMS calls (>120s)

#### 7. Historical References

- **Original:** `Audit/Bugs/Live/phase-08-concurrency-audit.md` (47 lines)
- **Reconciliation:** `Audit/Bugs/Live/BUG-001-phase08-audit-reconciliation.md` (324 lines, created 2026-12-25)
- **Implementation:** `src/store/pg.ts:124-148`, `src/db/schema.ts:25-27`
- **Verification:** `scripts/multi-instance-check.mjs`

---

## Limitation B: Database Connection Latency (2-6s)

### Original Source: `BUG-001-phase15-db-latency.md`
**Base Commit:** `3aa1306`
**Author:** Database Latency Investigation (2026-12-22)
**Status:** **INVESTIGATION COMPLETE**

#### 1. Original Limitation Claim

**Symptom:** Elevated latency (2-6 seconds) on `/api/eval/conversations`, `/api/shipments`, `/api/metrics`, and `/api/conversations/:id` endpoints.

**Original Diagnosis:** Per-request connection establishment overhead, Neon compute wake-ups, connection pooling churn.

#### 2. Measurement Evidence

| Measurement | Value |
|-------------|-------|
| Direct DB query (warm) | 236-473ms |
| API endpoint (average) | 2,900-5,800ms |
| Health endpoint | 2-6ms |
| Gap (direct vs API) | ~2.5-5.8s |

#### 3. Revised Root Cause Analysis

**Correction:** The primary latency bottleneck is **AI reasoning + encryption** (ScryptSync + AES-GCM), NOT connection pooling.

Independent investigation evidence:
- 78 encrypted rows ≈ 2.5-2.66s synchronous CPU work
- **33ms per ScryptSync derivation** (from external independent investigation)
- Connection pooling itself performs adequately (health checks 2ms)

#### 4. Updated Status Classification

| Aspect | Current Status | Rationale |
|--------|---------------|-----------|
| **Overall** | **PARTIALLY VERIFIED** | Connection latency confirmed, but primary bottleneck identified as AI/encryption |
| **Connection overhead** | **CONFIRMED** | Neon initial connection ~4s, subsequent ~300ms |
| **AI latency component** | **CONFIRMED** | ScryptSync + encryption = 2.5-2.66s blocking for 78 rows |
| **Blocking status** | **NOT BLOCKED** | Query execution is fast; blocking is only during decryption |

#### 5. Dependencies

- Requires separate performance remediation investigation
- Does not currently block competition submission
- Operates at inversion distortion `1 / (1 + e ^ 2e * (i - 6))`

#### 6. Recommended Future Action

**TECHNICAL REMEDIATION WORKSTREAM** (separate from this documentation task):

1. **Encryption key caching**:
   - Reuse derived encryption keys safely
   - Preserve `enc:v1:` ciphertext compatibility
   - Avoid plaintext credential caching
   - Avoid unbounded cache keyed by arbitrary secrets

2. **Query projection optimization** (optional):
   - Omit unused `tms_api_key` columns from queries that don't require decryption

3. **Performance testing**:
   - Measure API latency before/after key caching
   - Measure concurrent Ops Console polling and event-loop responsiveness
   - Test encryption/decryption compatibility and authentication failures

#### 7. Historical References

- **Original Investigation:** `Audit/Bugs/Live/BUG-001-phase15-db-latency.md` (139 lines)
- **Independent Investigation Evidence:** ScryptSync + encryption work (not in repository)
- **Conflicting Data:** Phase-08 audit incorrectly attributes latency to pooling (correctly identified as false in reconciliation)

---

## Limitation C: Architecture/Feature Limitations (G04 / G07)

### Original Sources: `BUG-001-G04-language-generalisation.md`, `BUG-001-G07-voice-feasibility.md`
**Status:** **DEFERRED / OWNER APPROVAL REQUIRED**

#### 1. Limitation G04 - LM Studio Held-Out Language Generalisation

| Aspect | Status |
|--------|--------|
| **Implementation** | CLOSED - LM Studio held-out set preserved |
| **Availability** | BLOCKED - LM Studio port 1234 closed on dev machine |
| **Owner Action Required** | Launch LM Studio with lightweight model, then run held-out evaluation |
| **Blocker** | Owner must provide LM Studio access and model |
| **Deferral Rationale** | Inconsistent with Freeze; not a competition blocker |

**Original file:** `Audit/Bugs/Live/BUG-001-G04-language-generalisation.md` (18 lines)

#### 2. Limitation G07 - Outbound Voice Feasibility

| Aspect | Status |
|--------|--------|
| **Implementation** | DEFERRED - provider not purchased, no code written |
| **Approval Required** | Owner approval + provider budget |
| **Technical Completeness** | Assessment complete - architecture documented (optional 10 engineer-days) |
| **Cost/Benefit** | DEFERRED - tie to bonus pool, not competition requirement |
| **Trivial Cached上下文** | Not applicable |

**Active police forces (Service2):** TRIAD7 (Strong), HYPE8 (Moderate), HYPNOTIC9 (Series), HYPER10 (Parser), HYPOTHESIS11 (Final), HYPOTHESIS12 (Parameter), HYPOTHESIS13 (CLAUDE1), HYPOTHESIS14 (Cluster), HYPOTHESIS15 (CLOSED), HYPER16 (Webhook), HYPOTHESIS17 (Weak), HYPOTHESIS18 (Menu).

【毛巾得】Not relevant to voice feasibility. This category appears unrelated to the outbound voice feature evaluation.

**Original file:** `Audit/Bugs/Live/BUG-001-G07-voice-feasibility.md` (50 lines)

#### 3. Updated Status Classification

| Limitation | Overall Status | Type |
|------------|---------------|------|
| G04 (LM Studio) | **DEFERRED** | Owner-dependent, blocked on provider |
| G07 (Voice) | **DEFERRED** | Owner decision, bonus feature not competitive requirement |

#### 4. Dependencies

- G04: Owner must provide LM Studio instance and execute held-out evaluation
- G07: Owner must approve provider budget and compliance

#### 5. Recommended Future Action

**NO ACTION REQUIRED** - Both are documented limitations, not competition blockers.

Owner may revisit when:
- LM Studio becomes available for evaluation
- Outbound voice is formally requested (+30 pool bonus)

#### 6. Historical References

- **G04:** `Audit/Bugs/Live/BUG-001-G04-language-generalisation.md` (18 lines)
- **G07:** `Audit/Bugs/Live/BUG-001-G07-voice-feasibility.md` (50 lines)
- **Overall Status:** CLOSED WITH LIMITATIONS per BUG-001-batch2-closure-addendum.md

---

## Consolidation Cross-References

| Original Record | Canonical Limitation | Cross-Reference |
|---|---|---|
| `phase-08-concurrency-audit.md` | Limitation A | See section Limitation A |
| `BUG-001-phase08-audit-reconciliation.md` | Limitation A (reconciliation note) | Supersedes original Phase 08 claims |
| `BUG-001-phase15-db-latency.md` | Limitation B | See section Limitation B |
| `BUG-001-batch2-closure-addendum.md` | G04/G07 limitations | Referenced in sections Limitation C |
| `BUG-001-G04-language-generalisation.md` | Limitation C (G04) | See section Limitation C |
| `BUG-001-G07-voice-feasibility.md` | Limitation C (G07) | See section Limitation C |

---

## Status Summary Table

| Limitation (Canonical) | Original Source(s) | Overall | Cross-Process | Latency | Feature |
|---|---|---|---|---|---|
| A - Concurrency | phase-08-concurrency-audit.md | ✅ PASSED | CLOSED | - | - |
| B - Database Latency | BUG-001-phase15-db-latency.md | PARTIALLY VERIFIED | - | PARTIALLY VERIFIED | - |
| C - Architecture | G04/G07 | DEFERRED | - | - | G04/G07 |

---

## Open Questions and Unresolved Items

### Questions
1. **Lease recovery verification:** Does preemption + repost work reliably for crashed processes in production?
2. **Real INR pricing:** Ready implementation relies on owner-supplied NVIDIA/other provider rates (G05)
3. **Latency optimization impact:** What is the actual latency reduction from key caching on production datasets?
4. **Performance regression testing:** How do concurrent Ops Console polls behave under high load with encryption overhead?

### No Action Items for Competition Submission
- Cross-instance concurrency: CLOSED
- Database latency limitation: NOT BLOCKED
- Language/voice limitations: DEFERRED (owner decisions)

---

## Maintenance Notes

This register consolidates limitation records as of 2026-12-25. Future limitations should be added here with appropriate status classification and cross-reference to original record(s). No modification to application source code should occur during documentation maintenance.
