# Findings Register

| ID | Severity | Area | Summary | Status |
|---|---|---|---|---|
| F-01 | Critical (P0) | Persistence | Silent in-memory fallback can conceal DB failure and lose the ledger | FIXED & VERIFIED |
| F-02 | Critical (P0) | Safety | STOP ignored after resolution / during human takeover | FIXED & VERIFIED |
| F-03 | High (P1) | API | Malformed JSON body returned 500 | FIXED & VERIFIED |
| F-04 | High (P1) | AI | LLM language label could override script detection (force hi/ta on Latin text) | FIXED & VERIFIED |
| F-05 | High (P1) | Security | Ops/admin APIs unauthenticated | FIXED & VERIFIED (opt-in token) |
| F-06 | High (P1) | Security | TMS API key persisted in plaintext | FIXED & VERIFIED (AES-GCM when APP_SECRET set) |
| F-07 | Medium (P2) | AI | No per-response model provenance; empty reasoning content not repaired | FIXED & VERIFIED |
| F-08 | Medium (P2) | AI | Circuit breaker never recovered | FIXED & VERIFIED |
| F-09 | Medium (P2) | Orchestration | Already-succeeded pending op left stale conversation state | FIXED & VERIFIED |
| F-10 | Medium (P2) | Orchestration | Invalid-pincode attempts never escalated | FIXED & VERIFIED |
| F-11 | Medium (P2) | Orchestration | Reminder on already-handed-off case duplicated timeline | FIXED & VERIFIED |
| F-12 | Low (P3) | API | Unknown /api route returned non-JSON 404 | FIXED & VERIFIED |
| F-13 | Medium (P2) | Testing | No automated assertion on NVIDIA-path quality (manual novel check only) | ACCEPTED LIMITATION |
| F-14 | Medium (P2) | Concurrency | In-process locks; multi-instance execution guarded only by TMS idem key + DB unique | ACCEPTED LIMITATION (documented) |
| F-15 | Low (P3) | Security | CORS allows all origins | ACCEPTED LIMITATION (documented) |
| F-16 | Medium (P2) | Evaluation | 300-case set overlaps the parser lexicon (circularity) | ACCEPTED LIMITATION (documented; novel-phrase guard) |

Evidence for every FIXED item is in `Audit/.../final-report.md` (checks 23/23,
persistence 12/12, live TMS 6/6, eval 300/300).
