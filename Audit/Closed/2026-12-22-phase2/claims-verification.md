# Claims Verification

Each claim by the previous implementation agent was re-tested independently in this session.

## Claim 0 — "Built, tested, committed locally; clean tree"
- Method: `git branch --show-current`, `git log --oneline`, `git status --short`.
- Evidence: `main`, 4 commits ending `10dc44a`, clean tree.
- **Result: VERIFIED.**

## Claim 1 — 300/300 pilot evaluation (en 94, hi 69, hinglish 88, ta 49)
- Method: re-ran `npm run eval` (real evaluator API against the TMS simulator; no external calls).
- Evidence: `Overall: 300/300 (100%)` · `en 94/94 · hi 69/69 · hinglish 88/88 · ta 49/49`,
  regenerated `docs/eval-results.md`.
- Assertion quality reviewed: each case's *simulator shipment state* (next_attempt date/slot,
  address fields, payment mode, RTO status, opted_out, state) and the operation ledger are
  checked, not just the aggregate. The harness plays the gold `customer_turns` and compares to
  gold outcomes; it does not inject gold into prompts.
- Caveat (see evaluation-audit.md): the deterministic parser's lexicon was informed by the same
  pilot data, so 100% here measures consistency with dataset patterns; the LLM path was checked
  separately on novel phrasings.
- **Result: VERIFIED (with documented validity caveat).**

## Claim 2 — 14/14 application checks
- Method: re-ran `npm run checks`; inspected each assertion in `scripts/checks.ts`.
- Evidence: all 14 PASS (contract 404/400, confirm-first, no double-book, 5-digit pincode
  reject→correct→write, prepaid, RTO, STOP, abuse, discount no-promise, lost-response
  reconcile, flaky-500 retry, takeover 409, reminder→handoff, metrics).
- Findings: assertions are genuine TMS-state checks. Gap discovered separately (STOP after
  resolution / during takeover) was **not covered** by these checks → F-02.
- **Result: VERIFIED as claimed; coverage gaps found (F-02, F-03).**

## Claim 3 — 6/6 live competition TMS tests
- Method: started the server with `TMS_PROVIDER=competition` and re-ran
  `scripts/live-tms-check.mjs` (creates a fresh sandbox tenant, new sandbox NDRs, plays
  conversations through `/api/eval/*`, then reads each shipment back from the real TMS).
- Evidence: 6/6 PASS (Hinglish +2 morning re-attempt → `REATTEMPT_SCHEDULED`;
  English address w/ 5-digit pincode correction → address 411021; Hindi prepaid →
  `PREPAID_PENDING` + link; never-ordered → `RTO_CONFIRMED`; STOP → `opted_out=true`;
  Tamil +1 evening → `REATTEMPT_SCHEDULED`).
- Note: each run creates a new tenant; keys are printed only transiently by the TMS and are
  not recorded in this audit.
- **Result: VERIFIED.**

## Claim 4 — 4/4 NVIDIA inference tests
- Method: inspected `scripts/llm-novel-check.ts` and re-ran it; then probed the NIM API directly
  with the mandated model.
- Evidence (re-run): 4/4 novel phrases PASS; `LLM stats {"calls":4,"errors":0,
  "primaryUnavailable":false,"fallbackModelUsed":false,...}`.
- Direct probe: `nvidia/nemotron-3-ultra-550b-a55b` responded with `model=nvidia/nemotron-3-ultra-550b-a55b`,
  `content=[{"ok":true}]`, `reasoning_content` present, ~20 completion tokens (18 reasoning). At
  `max_tokens=30` the model returned **empty content** (all budget spent reasoning).
- Provenance caveat: an earlier run (previous session) had `primaryUnavailable=true,
  fallbackModelUsed=true`; the provider does not record which model answered each call → F-07.
- **Result: PARTIALLY VERIFIED** (inference works; per-response provenance not distinguishable).

## Claim 5 — Builds and smoke tests
- Method: `npm run typecheck` (exit 0), `npm run build` (exit 0), client `npx tsc -b` (exit 0);
  ran compiled `dist/index.js`, hit `/api/health`; served an esbuild smoke bundle of the client
  through the SPA fallback (`GET /` 200, bundle 200, `?chat=` fallback 200).
- Limitation: real Vite production build cannot run on this host (Rollup native binary blocked
  by Application Control); it is built in the Docker image on Linux.
- **Result: VERIFIED for typecheck/build/serve on this host; Vite bundle itself NOT TESTED here (BLOCKED by environment).**

## Summary table

| Verification | Previous claim | Audit result |
|---|---|---|
| Git state | 4 commits, clean | VERIFIED |
| Pilot evaluation | 300/300 | VERIFIED (validity caveat) |
| English | 94/94 | VERIFIED |
| Hindi | 69/69 | VERIFIED |
| Hinglish | 88/88 | VERIFIED |
| Tamil | 49/49 | VERIFIED |
| App checks | 14/14 | VERIFIED (gaps found) |
| Live TMS | 6/6 | VERIFIED |
| NVIDIA novel | 4/4 | PARTIALLY VERIFIED |
| Backend TS | pass | VERIFIED |
| Frontend TS | pass | VERIFIED |
| Compiled smoke | pass | VERIFIED |
| Vite production bundle | (not claimed here) | BLOCKED (host) / built in Docker |
| Postgres migrations | (previously "generated") | VERIFIED this session (drizzle-kit migrate applied; restart persistence 11/11) |
