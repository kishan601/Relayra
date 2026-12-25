# BUG-001-G06 — Automatic NDR Ingestion (CLOSED)

Severity: Medium (M2/ops). Root cause: polling/webhook activation and failure recovery lacked direct tests; simulator `listNdr` did not inject read failures.

Fix: extracted `runPollOnce` into `src/services/ingestion.ts`; `src/index.ts` calls it with error logging and retry on the next interval. Added `maybeFail(false)` to simulator `listNdr` for read-failure injection. Production defaults unchanged (`POLL_NDR_MINUTES=0`, webhook registration requires `TMS_API_KEY` + `PUBLIC_BASE_URL`).

Verification: `npm run checks` 47/47 including transient 429 recovery, durable dedupe across repeat polls, and one conversation per logical NDR.
