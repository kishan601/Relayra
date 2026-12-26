# Relayra Deployment Guide

## Prerequisites
- Node.js ≥ 20 (verified on 24).
- A PostgreSQL database (Neon or any Postgres). For the competition evaluator, the TMS key is
  supplied per request, so no TMS key is required server-side unless you enable polling/webhooks.
- Optional: an NVIDIA NIM API key (`NVIDIA_API_KEY`) for model-backed reasoning.

## Install and build
```bash
npm ci
npm run build            # server: tsc -> dist/
cd client && npm ci && npm run build   # client: Vite -> client/dist (Linux/Docker; see note)
```
The server serves `client/dist` automatically when it exists (`/` → SPA, `/api/*` → API).

> Note: on hosts where Rollup's native binary is blocked, run the client build in Docker/CI.

## Environment
Copy `.env.example` to `.env` (never commit it):
```ini
PORT=8787
DATABASE_URL=postgresql://...        # pooled Neon endpoint for the app
DATABASE_URL_DIRECT=postgresql://... # direct endpoint for migrations (optional; falls back to DATABASE_URL)
APP_SECRET=<long random string>      # REQUIRED in production; encrypts TMS keys at rest
ALLOW_MEMORY_STORE=false            # never true in production
OPS_API_TOKEN=<optional shared token for the ops console APIs>
NVIDIA_API_KEY=<key>
NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
TMS_PROVIDER=competition
TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net
TMS_API_KEY=<only needed for polling/webhooks>
ENABLE_EVAL_API=true
```

## Database
```bash
npx drizzle-kit migrate   # applies drizzle/ migrations (safe to re-run)
node scripts/db-schema-report.mjs   # optional: inspect tables/constraints (never prints credentials)
```
The app also creates missing tables defensively at startup, but migrations are the source of truth.

## Run
```bash
npm start          # tsx src/index.ts
# or after build:
node dist/index.js
```
Health: `GET /api/health` → `{ ok, storeKind, tmsKind, llmProvider }`.
UIs/APIs: `/` ops console + customer chat (`/?chat=<conversationId>`), `/api/eval/*` evaluator contract.

## Production checklist
- `DATABASE_URL` set and reachable; `APP_SECRET` set and kept **stable across deployments**
  (changing it makes previously encrypted TMS keys unreadable).
- `ALLOW_MEMORY_STORE` unset/false. Without a database the process refuses to start in production.
- `OPS_API_TOKEN` set if the ops console is exposed publicly (evaluator endpoints stay open).
- `PUBLIC_BASE_URL` set if webhook registration is wanted.
- **Automatic NDR ingestion (production prerequisites):** by default `POLL_NDR_MINUTES=0`,
  so no background ingestion runs (only the evaluator endpoints and manual
  `POST /api/admin/poll`). To enable scheduled polling set `POLL_NDR_MINUTES` > 0
  (e.g. `1`) **and** `TMS_API_KEY` (a valid competition tenant key). To enable
  webhooks set `TMS_API_KEY` **and** `PUBLIC_BASE_URL` (an HTTPS URL reachable by
  the TMS); webhook registration is best-effort, so keep polling enabled as the
  fallback. Both paths share durable `ingested_ndr_events` deduplication.
  Poll errors are logged (`[relayra] poll error (will retry next interval)`) and
  retried on the next interval; on restart, missed events are recovered on the
  next poll. Verify with `node scripts/ingestion-lifecycle-check.mjs`.
- Put the app behind an HTTPS terminator.

## Shutdown and recovery
- `SIGTERM`/`SIGINT` stop accepting requests, then close the DB pool (graceful shutdown).
  On Windows, SIGTERM delivery cannot be exercised; use Ctrl+C or Docker stop on Linux.
- Restart recovery: conversation state, pending actions and the operation ledger are durable in
  Postgres; operations left `IN_PROGRESS` by a crash are reclaimed after 5 minutes and reconciled
  against the TMS before any retry (never a duplicate booking).

## Docker (optional, never required)
`docker compose up --build` starts the app (:8787) plus PostgreSQL 16. Set `NVIDIA_API_KEY`,
`APP_SECRET` and (optionally) `OPS_API_TOKEN` in `.env` first.

## Common failure modes
| Symptom | Cause | Action |
|---|---|---|
| "Refusing to start with a volatile store" | DB unreachable and no opt-in | fix `DATABASE_URL` (or `ALLOW_MEMORY_STORE=true` for a demo only) |
| "APP_SECRET is required in production" | missing key encryption secret | set `APP_SECRET` |
| decrypt error on conversation start | `APP_SECRET` changed | restore the old secret; conversations must otherwise restart with a fresh TMS key |
| 401 on ops APIs | `OPS_API_TOKEN` set | send `x-ops-token` (the console has an input) |
| 429 from TMS | 30 req/min per key | the client paces and retries automatically |
