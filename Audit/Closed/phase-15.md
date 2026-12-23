# Phase 15 Audit — Frontend Performance & Lifecycle

Status: **COMPLETE WITH LIMITATIONS** · Date: 2026-12-22 · Auditor: Natasha
Baseline: `main` @ `788e9e4`, clean tree. No historical commit rewritten; Phase 14 records untouched.

## 1. Objective
Find and fix the source of the reported ~12.9 s load for conversation lists and messages, with
measured before/after evidence, and without weakening correctness, security or the evaluator contract.

## 2. Existing behaviour (measured first)
- Browser harness (`scripts/frontend-perf.mjs`, Chromium against the real backend on Neon):
  - first data load of the ops console: list response took **18,284 ms** server-observed
    (`GET /api/conversations 200 18284ms`), reproducing the reported 12.9 s class of delay;
  - `GET /api/metrics` 2.1–2.6 s cold, `GET /api/conversations/:id` ~0.8 s;
  - warm list after the first load: ~50 ms.
- Streaming: the application has no streaming implementation at all (grep: 0 hits for `stream`,
  SSE, `response_format`, tool calling), so streaming is **not** the cause.
- No external inference on the list/message paths.

## 3. Findings
| ID | Severity | Finding | Evidence |
|---|---|---|---|
| PF-01 | High | **N+1 queries**: `listWithCache` fetched the shipment cache with one round trip per conversation (44 sequential queries for 43 cases) | server log 18,284 ms; measured Neon round trip **274 ms avg** (10 warm `select 1`) → 44 × 274 ms ≈ 12 s |
| PF-02 | Medium | The ops console polls every 10 s while a slow request is still running → overlapping requests pile up | code inspection (`setInterval` without in-flight guard); a request taking 18 s overlaps each 10 s tick |
| PF-03 | Medium | Switching conversations quickly could render a stale detail response over the newly selected one | `refreshDetail` had no sequence guard |
| PF-04 | Medium | Database connectivity errors (e.g. transient `ENOTFOUND` to Neon) surfaced as an unhandled **500** with a stack trace | `GET /api/conversations 500` + `[relayra] unhandled Error: getaddrinfo ENOTFOUND …` |
| PF-05 | Low | `getConversationByAwb` selected every row for an AWB and filtered the key in JS instead of using the existing `(awb, tms_key_hash)` index | `src/store/pg.ts` |
| PF-06 | Low | Conversation detail ran the shipment-cache lookup as a 4th round trip after the parallel batch | `src/app.ts` |
| PF-07 | Low | Metrics ran its two list queries sequentially | `src/services/conversations.ts` |
| PF-08 | Informational | One-time cold cost (Neon compute wake + DNS/TLS ~1.8 s first connect) remains for the very first request | `docs/perf/after2.json`; DNS lookup 1.6 s cold vs ~100 ms warm |
| PF-09 | Informational | The dev bundle keeps React StrictMode, which double-invokes mount effects → one duplicate request on mount in *development only* (the production Vite build does not) | `navigate-away-and-back api=3 dup=1` |
| PF-10 | Informational | No pagination on the conversation list: payload grows with case count (22.7 KB for 43 cases) | `docs/perf/after2.json` response sizes |

Root cause of the reported latency: **PF-01** (network round-trip amplification to a hosted database with
~274 ms RTT), amplified by PF-02.

## 4. Owner requirements vs engineering decisions
- OWNER REQUIREMENT: resolve the loading latency; do not fabricate results; preserve functionality,
  security, TMS integration and evaluator contracts.
- ENGINEERING RECOMMENDATION: make DB access a constant number of queries per request; pre-warm the
  connection pool; parallelise independent reads; map infrastructure errors to 503; guard overlapping
  and stale frontend requests.
- AGENT CHOICES: keep the 10 s polling cadence with an in-flight guard; pre-warm 5 connections at
  startup; no pagination yet (documented).

## 5. Implementation changes
- `src/services/conversations.ts`: `listWithCache` now performs two queries in parallel and joins in
  memory; metrics queries run in parallel.
- `src/store/pg.ts`: `getConversationByAwb` uses an indexed parameterised query; `init()` pre-warms up
  to 5 pooled connections.
- `src/app.ts`: conversation-detail reads (messages, operations, timeline, cache) run in one parallel
  batch; DB connectivity failures map to **503** (`retryable: true`) instead of 500.
- `client/src/App.tsx`: in-flight guard for list refreshes; monotonic sequence guard so stale detail
  responses are dropped.
- `scripts/frontend-perf.mjs`: reproducible browser measurement harness writing `docs/perf/*.json`.

## 6. Before / after
| Metric | Before | After |
|---|---|---|
| Conversation list (first data load, cold) | 18,284 ms (server-observed) | **3,369 ms** (browser, cold) |
| Conversation list (warm) | ~50 ms (single request) | **137 ms** (metrics + list) |
| Message loading (open conversation) | ~802–860 ms | **531–841 ms** |
| Conversation switching | 860 ms | **609 ms** |
| Initial application shell load | 96 ms | **91 ms** |
| Application reload to full data | not captured | **43 ms** (warm) |
| Duplicate API requests (idle 10 s) | overlap possible (slow request > interval) | **3 requests / 10 s, no pile-up** (metrics, list, health) |
| Backend list processing | 18,284 ms (44 sequential round trips) | ~0.3–0.5 s warm (2 round trips) |
| Backend detail processing | 4 round trips | 1 round trip |

Cold vs warm is reported separately: the cold figure is dominated by Neon compute wake and DNS/TLS
(PF-08), not by application code; the warm target (<2 s) is met by a wide margin.

## 7. Regression results
| Suite | Environment | Result |
|---|---|---|
| `npm run checks` | In-process/simulator | **PASS 43/43** |
| `npm run eval` | Simulator | **PASS 300/300** |
| Browser E2E | Chromium, real backend | **PASS 16/16** |
| `scripts/persistence-check.mjs` | **Actual Neon** | **PASS 20/20** |
| Live competition TMS | Actual TMS | **PASS 6/6** |
| Client TypeScript (`tsc -b`) | Static | PASS |
| Vitest natively | Windows App Control blocks Rollup | BLOCKED (unchanged) |

## 8. Remaining risks / limitations
- First request after a long idle period still pays Neon wake-up (~3.4 s browser-observed); subsequent
  interactions are 43–841 ms. A managed always-warm compute or app-level keepalive would remove it at a
  cost (not introduced without owner approval).
- No pagination on the conversation list; at 2,000 NDRs the payload and render cost grow. Recommended
  next step if the console is used at full volume.
- Dev-mode StrictMode duplicate request is a harness artifact, not a production duplicate.
- `ENOTFOUND` was transient in this environment; the 503 mapping is verified by unit-level behaviour
  and code path, not by forcing DNS failure end-to-end (PARTIALLY VERIFIED).

## 9. Commits
`perf(api/ui): eliminate N+1 list queries, pre-warm pool, parallelise reads, 503 on DB outage, guard
overlapping/stale frontend requests` and `test(perf): reproducible browser measurement harness`
(hashes recorded below/after commit).

## 10. Final verdict
**COMPLETE WITH LIMITATIONS.** Root cause identified with evidence and fixed; warm-path latency is far
below the 2 s target; cold-start latency is an infrastructure characteristic documented rather than
hidden.
