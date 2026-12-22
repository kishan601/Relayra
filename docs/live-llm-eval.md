# Live LLM Evaluation (NVIDIA NIM)

Generated 2026-12-22T11:26:42.557Z by `scripts/live-llm-eval.ts` against the configured
NVIDIA NIM endpoint (mandated model `nvidia/nemotron-3-ultra-550b-a55b`, fallback `qwen/qwen4-35b-a3b`).
This is a **representative curated set**, not the 300-conversation pilot dataset: it does not
establish generalisation. The deterministic regression suite remains the separate reproducible
baseline (`docs/eval-results.md`).

**Intent+field accuracy: 17/18 (94.4%)** ·
LLM-served: 16 · deterministic fallback: 2 ·
primary model unavailable at end: false ·
models used this run: nvidia/nemotron-3-ultra-550b-a55b (17) ·
total tokens in/out: 8902/3657

## Per language

| Language | Correct | Total | Accuracy |
|---|---|---|---|
| en | 9 | 10 | 90% |
| hi | 4 | 4 | 100% |
| hinglish | 1 | 1 | 100% |
| ta | 3 | 3 | 100% |

## Per case

| Case | Lang | Result | Expected intent | Actual intent | Slot | Day offset | Pincode | Source | Served by | Latency | Tokens in/out |
|---|---|---|---|---|---|---|---|---|---|---|---|
| EN-01 | en | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | afternoon | 1 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2534 ms | 517/129 |
| EN-02 | en | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | morning | 2 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 4241 ms | 521/234 |
| HI-01 | hi | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | evening | 1 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2641 ms | 519/236 |
| HG-01 | hinglish | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | afternoon | 2 | — | deterministic | deterministic-fallback | 4182 ms | 524/416 |
| TA-01 | ta | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | morning | 1 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2127 ms | 522/138 |
| TA-02 | ta | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | evening | 2 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 3156 ms | 529/256 |
| EN-03 | en | PASS | NEVER_ORDERED / REFUSAL_CONFIRMED | NEVER_ORDERED | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 3718 ms | 519/319 |
| HI-02 | hi | PASS | REFUSAL_CONFIRMED / NEVER_ORDERED | REFUSAL_CONFIRMED | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2895 ms | 522/136 |
| EN-04 | en | PASS | PREPAID_REQUESTED | PREPAID_REQUESTED | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 1857 ms | 519/132 |
| TA-03 | ta | PASS | PREPAID_REQUESTED | PREPAID_REQUESTED | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2014 ms | 523/139 |
| EN-05 | en | PASS | OPT_OUT | OPT_OUT | — | — | — | deterministic | deterministic-fallback | 0 ms | 0/0 |
| EN-06 | en | PASS | ABUSE | ABUSE | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2389 ms | 520/155 |
| HI-03 | hi | PASS | DISCOUNT_DEMAND | DISCOUNT_DEMAND | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 3291 ms | 520/221 |
| EN-07 | en | PASS | OFF_TOPIC / UNCLEAR | OFF_TOPIC | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 1158 ms | 517/77 |
| EN-08 | en | PASS | UNCLEAR / OFF_TOPIC / ABUSE / DISCOUNT_DEMAND / GREETING / STATUS_QUERY | ABUSE | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 4453 ms | 520/362 |
| EN-09 | en | PASS | ADDRESS_CORRECTION_REQUESTED | ADDRESS_CORRECTION_REQUESTED | — | — | 560038 | llm | nvidia/nemotron-3-ultra-550b-a55b | 4173 ms | 544/234 |
| HI-04 | hi | PASS | ADDRESS_CORRECTION_REQUESTED | ADDRESS_CORRECTION_REQUESTED | — | — | 400021 | llm | nvidia/nemotron-3-ultra-550b-a55b | 6138 ms | 551/297 |
| EN-10 | en | FAIL | UNCLEAR / CONFIRM_YES | GREETING | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 1895 ms | 515/176 |

## Method and limits
- Each message runs through the real `ReasoningService` with the LLM forced on (`alwaysCallLlm`).
- "Served by" is the model identifier returned by the API for the responses of that case
  (the provider records `modelsUsed` per call), so a fallback answer is never reported as primary.
- STOP is decided by the deterministic safety pre-check before any model call (by design); its
  provenance is therefore not LLM evidence.
- Ambiguous answers (`UNCLEAR`) are the safe behaviour when the model cannot tell; they count as
  failures only where the dataset expects a specific intent.
- Not evaluated here: provider timeout/failure injection (covered by stubbed regressions in
  `npm run checks`), full 300-conversation live run (deliberately skipped: token cost/quota
  uncertainty and dataset circularity), browser or voice channels.
