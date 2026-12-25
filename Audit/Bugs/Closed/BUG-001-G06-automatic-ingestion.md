# BUG-001-G06 — Automatic NDR Ingestion (CLOSED)

Severity: Medium (M2/ops). Root cause: polling/webhook activation and failure recovery lacked direct tests; simulator `listNdr` did not inject read failures.

Fix: extracted `runPollOnce` into `src/services/ingestion.ts`; `src/index.ts` calls it with error logging and retry on the next interval. Added `maybeFail(false)` to simulator `listNdr` for read-failure injection. Production defaults unchanged (`POLL_NDR_MINUTES=0`, webhook registration requires `TMS_API_KEY` + `PUBLIC_BASE_URL`).

Verification: `npm run checks` 47/47 including transient 429 recovery, durable dedupe across repeat polls, and one conversation per logical NDR.

## Dated addendum — 2026-12-22 (Final Closure Verification)
Full configured lifecycle verified with `scripts/ingestion-lifecycle-check.mjs` (7/7):
`POLL_NDR_MINUTES=0` disables polling; a non-zero value starts scheduled ingestion automatically;
webhook ingestion works independently; shared `ingested_ndr_events` dedupe prevents duplicate
conversations across webhook + polling; errors are logged and recover on the next interval;
clean shutdown. **Defect found & fixed:** `src/index.ts` previously required `TMS_API_KEY` even in
simulator mode (simulator polling now uses local key `'simulator'`; competition still requires a real
key). Production prerequisites documented in `docs/deployment.md`. `npm run checks` 49/49.
**Status: CLOSED.**
