# Phase 09 Audit — Live LLM Failure Investigation

Baseline: Batch 2 result 17/18 · Date: 2026-12-22 · Auditor: Natasha

## 1. Objective
Identify the exact cause of the one failed live NVIDIA evaluation (Batch 2) across the whole
execution path before assuming a model-quality issue, and address it without weakening validation.

## 2. Existing behaviour
`docs/live-llm-eval.md` (Batch 2) recorded EN-10 `"hmm okay"` → actual `GREETING`, expected
`UNCLEAR|CONFIRM_YES`. All other 17 cases passed. The provider records provenance via
`stats.modelsUsed`/`lastModel` (per-model API `model` field).

## 3. Findings
| ID | Severity | Finding |
|---|---|---|
| P9-01 | Low | EN-10 failure is **intent classification** of an ambiguous acknowledgement by the model (`GREETING`), not extraction, JSON parsing, Zod validation, repair, fallback, orchestration or TMS execution. All those stages behaved correctly (valid structured output was produced and accepted). |
| P9-02 | Informational | The failure is benign in operation: `GREETING` triggers the reason-appropriate clarifying question; no state change, no TMS write, no false promise. |
| P9-03 | Informational | One Hinglish case was ultimately served by the deterministic fallback (recorded honestly as `deterministic-fallback`), not by the model. |
| P9-04 | Informational | Model classification is non-deterministic; one passing rerun does not prove general model reliability. |

## 4. Evidence
`docs/live-llm-eval.md` per-case table (source, served-by model, slot/offset/pincode, latency,
tokens) for both the Batch 2 and Batch 3 runs. EN-10 was the only failing case in Batch 2.

## 5. Root cause
The system prompt gave no rule for ambiguous acknowledgements, so the model could reasonably map
"hmm okay" to a greeting-like opener. This is a prompt/classification issue, not a software defect in
the deterministic pipeline.

## 6. Owner requirements vs engineering decisions
- OWNER REQUIREMENT: investigate the failure; do not weaken validation or safety to raise the score.
- ENGINEERING RECOMMENDATION: add an explicit classification rule to the prompt (GREETING only for an
  actual greeting; ambiguous acknowledgements are UNCLEAR; plain ok/yes after a confirmation question
  is CONFIRM_YES). No validation, schema or safety rule changed.

## 7. Implemented changes
`src/llm/nvidia.ts`: one sentence added to `SYSTEM_PROMPT`. Expectation sets were **not** modified.

## 8. Changed files
`src/llm/nvidia.ts`, `docs/live-llm-eval.md` (regenerated).

## 9. Commits
`ac5eda4`.

## 10. Tests executed
| Test | Environment | Result |
|---|---|---|
| Full representative live set (18 cases, forced LLM) | Actual NVIDIA NIM endpoint | 18/18 this run (EN-10 → UNCLEAR) |
| Deterministic regression (300) | Simulator, no model | PASS 300/300 |
| Provider fallback/repair/timeout regressions | Stubbed transport | PASS (`npm run checks`) |

## 11. Actual results
`Accuracy: 18/18` in the rerun; EN-10 now `UNCLEAR` served by `nvidia/nemotron-3-ultra-550b-a55b`.
Usage/cost are recorded in `docs/live-llm-eval.md` (token totals per case); the run made 18 inference
calls on the owner's NVIDIA key.

## 12. Limitations
- Representative curated set, not a generalisation benchmark (the 300-set was deliberately not run live:
  token cost/quota uncertainty and dataset circularity).
- Model output is non-deterministic; the same case could classify differently in another run.
- The deterministic parser remains the guaranteed fallback; live quality of Hindi/Tamil is sampled, not exhaustive.

## 13. Unresolved risks
Occasional benign misclassification of ambiguous messages; mitigated by asking for clarification
instead of acting when uncertain.

## 14. Final disposition
**COMPLETE WITH LIMITATIONS.**
