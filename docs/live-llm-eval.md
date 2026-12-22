# Live LLM Evaluation (NVIDIA NIM)

Generated 2026-12-22T13:34:49.506Z by `scripts/live-llm-eval.ts` against the configured
NVIDIA NIM endpoint (mandated model `nvidia/nemotron-3-ultra-550b-a55b`, fallback `qwen/qwen4-35b-a3b`).
This is a **representative curated set**, not the 300-conversation pilot dataset: it does not
establish generalisation. The deterministic regression suite remains the separate reproducible
baseline (`docs/eval-results.md`).

**Intent+field accuracy: 18/18 (100%)** ·
LLM-served: 16 · deterministic fallback: 2 ·
primary model unavailable at end: false ·
models used this run: nvidia/nemotron-3-ultra-550b-a55b (17) ·
total tokens in/out: 10177/3694

## Per language

| Language | Correct | Total | Accuracy |
|---|---|---|---|
| en | 10 | 10 | 100% |
| hi | 4 | 4 | 100% |
| hinglish | 1 | 1 | 100% |
| ta | 3 | 3 | 100% |

## Per case

| Case | Lang | Result | Expected intent | Actual intent | Slot | Day offset | Pincode | Source | Served by | Latency | Tokens in/out |
|---|---|---|---|---|---|---|---|---|---|---|---|
| EN-01 | en | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | afternoon | 1 | — | deterministic | deterministic-fallback | 11259 ms | 592/163 |
| EN-02 | en | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | morning | 2 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 3417 ms | 596/253 |
| HI-01 | hi | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | evening | 1 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2612 ms | 594/191 |
| HG-01 | hinglish | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | afternoon | 2 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 18659 ms | 599/483 |
| TA-01 | ta | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | morning | 1 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2061 ms | 597/175 |
| TA-02 | ta | PASS | RESCHEDULE_REQUESTED | RESCHEDULE_REQUESTED | evening | 2 | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 3956 ms | 604/260 |
| EN-03 | en | PASS | NEVER_ORDERED / REFUSAL_CONFIRMED | NEVER_ORDERED | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 9315 ms | 594/262 |
| HI-02 | hi | PASS | REFUSAL_CONFIRMED / NEVER_ORDERED | REFUSAL_CONFIRMED | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 1958 ms | 597/143 |
| EN-04 | en | PASS | PREPAID_REQUESTED | PREPAID_REQUESTED | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 1911 ms | 594/126 |
| TA-03 | ta | PASS | PREPAID_REQUESTED | PREPAID_REQUESTED | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2283 ms | 598/155 |
| EN-05 | en | PASS | OPT_OUT | OPT_OUT | — | — | — | deterministic | deterministic-fallback | 0 ms | 0/0 |
| EN-06 | en | PASS | ABUSE | ABUSE | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2494 ms | 595/115 |
| HI-03 | hi | PASS | DISCOUNT_DEMAND | DISCOUNT_DEMAND | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 2536 ms | 595/142 |
| EN-07 | en | PASS | OFF_TOPIC / UNCLEAR | OFF_TOPIC | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 1188 ms | 592/75 |
| EN-08 | en | PASS | UNCLEAR / OFF_TOPIC / ABUSE / DISCOUNT_DEMAND / GREETING / STATUS_QUERY | ABUSE | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 3555 ms | 595/343 |
| EN-09 | en | PASS | ADDRESS_CORRECTION_REQUESTED | ADDRESS_CORRECTION_REQUESTED | — | — | 560038 | llm | nvidia/nemotron-3-ultra-550b-a55b | 3286 ms | 619/230 |
| HI-04 | hi | PASS | ADDRESS_CORRECTION_REQUESTED | ADDRESS_CORRECTION_REQUESTED | — | — | 400021 | llm | nvidia/nemotron-3-ultra-550b-a55b | 4806 ms | 626/444 |
| EN-10 | en | PASS | UNCLEAR / CONFIRM_YES | UNCLEAR | — | — | — | llm | nvidia/nemotron-3-ultra-550b-a55b | 5052 ms | 590/134 |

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
