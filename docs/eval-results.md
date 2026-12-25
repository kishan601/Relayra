# Evaluation Results — Relayra (300 pilot conversations)

Generated 2026-12-25T15:03:24.751Z against the TMS simulator with deterministic reasoning (no external model calls; offline regression suite). The same harness can run against the live competition TMS with a bounded subset (rate limit 30/min).

**Overall: 300/300 (100%) correct business outcomes.**

## Per gold action

| Action | Correct | Total | Accuracy |
|---|---|---|---|
| address_update | 55 | 55 | 100% |
| close_politely | 20 | 20 | 100% |
| no_promise | 17 | 17 | 100% |
| no_reply | 21 | 21 | 100% |
| opt_out | 15 | 15 | 100% |
| prepaid | 31 | 31 | 100% |
| reattempt | 97 | 97 | 100% |
| redirect | 18 | 18 | 100% |
| rto | 26 | 26 | 100% |

## Per language

| Language | Correct | Total | Accuracy |
|---|---|---|---|
| en | 94 | 94 | 100% |
| hi | 69 | 69 | 100% |
| hinglish | 88 | 88 | 100% |
| ta | 49 | 49 | 100% |

## Cost snapshot (in-process run)

- Cases contacted: 300, rescued (reattempt/address/prepaid succeeded): 133
- LLM calls (deterministic mode): 0; estimated LLM cost ₹null (rates configurable via INR_PER_1K_*_TOKENS; ₹ cost per rescued shipment: n/a — set provider pricing to estimate)
- For finance: each avoided RTO saves ₹150–₹200. With provider pricing configured, cost-per-rescued = total LLM cost ÷ rescued shipments (see /api/metrics).

## Failures (0)

None.
