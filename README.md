# Relayra

**Every failed delivery deserves another chance.**

AI-powered Non-Delivery Report (NDR) resolution and delivery-rescue platform for
the India AI Open 2026 (Round 2, Forward Deployed Engineer · Build), built for
Dellivery. Relayra receives NDRs, talks to customers on a WhatsApp-style chat in
their language (English / Hindi / Hinglish / Tamil), validates the requested fix,
writes it back to Dellivery's TMS **idempotently**, verifies the result, and only
then confirms to the customer — while ops gets a live console with human takeover.

## Evaluator contract (exact, do not rename)

```
POST /api/eval/conversations            {"awb", "tms_api_key"}
  -> {"conversation_id", "messages":[{"text"}]}          (authenticates + reads NDR from the TMS with the supplied key; creates or resumes)

POST /api/eval/conversations/{id}/messages   {"text"}
  -> {"messages":[{"text"}]}                             (returns only after interpretation, validation, TMS write-back and reconciliation)
```

Confirmed live against the competition TMS sandbox (`scripts/live-tms-check.mjs`): **6/6 scenarios passed** (Hinglish re-attempt, English address with 5-digit pincode rejection → correction, Hindi prepaid, never-ordered → RTO, STOP opt-out, Tamil re-attempt).

## Quickstart

### Docker (recommended)

```bash
cp .env.example .env   # set DATABASE_URL, APP_SECRET (required in production), NVIDIA_API_KEY, and TMS_API_KEY if polling
docker compose up --build
# app: http://localhost:8787   (API + built client; Postgres on 5432)
```

### Native Node.js quickstart (no Docker required)

```bash
npm install
cp .env.example .env
# For an offline local run without Postgres or external keys, set in .env:
#   TMS_PROVIDER=simulator
#   LLM_PROVIDER=deterministic
#   DATABASE_URL=
#   ALLOW_MEMORY_STORE=true
npm run build          # compiles server to dist/
node dist/index.js     # compiled server -> http://localhost:8787 (API + built client); or npm run dev
# frontend dev server (optional, proxies /api):
cd client && npm install && npm run dev   # http://localhost:5173
```

`.env.example` defaults to `TMS_PROVIDER=competition`, `LLM_PROVIDER=nvidia`, local Postgres,
`ALLOW_MEMORY_STORE=false` and `POLL_NDR_MINUTES=0`; for persistent storage set `DATABASE_URL`
(Neon pooled endpoint) and `APP_SECRET` (`APP_SECRET` is required when `NODE_ENV=production`).

Simulator mode (`TMS_PROVIDER=simulator`) seeds demo NDRs and supports failure
injection (flaky 5xx / lost response / 429) — the competition provider is used
whenever `TMS_PROVIDER=competition`. The evaluator always supplies its own TMS
key per conversation, which the server uses for that conversation's TMS calls.

## Try it (2-minute walkthrough)

1. Open **Customer Chat**, create a demo NDR (*Customer not reachable*, Hinglish).
2. Send: `Main ghar pe nahi tha, parso subah theek hai`
3. Relayra summarises ("shall I schedule … tomorrow?") and asks to confirm — **nothing is written yet**.
4. Reply `Haan sahi hai` → one idempotent TMS write → verified → confirmation to customer.
5. In the **Ops Console**, open the case: state *Resolved*, operation ledger entry, full timeline.
   Then try a 5-digit pincode, `Give me 20% discount…`, abuse, human takeover, or `STOP`.

## Configuration (env)

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8787` | HTTP port |
| `TMS_PROVIDER` | `competition` | `competition` \| `simulator` |
| `TMS_BASE_URL` | `https://d2fx6o52qv8n2b.cloudfront.net` | Competition TMS |
| `TMS_API_KEY` | — | Server key for polling/webhooks (evaluator sends its own per conversation) |
| `NVIDIA_API_KEY` | — | Bearer token for NIM |
| `NVIDIA_BASE_URL` | `https://integrate.api.nvidia.com/v1` | OpenAI-compatible |
| `NVIDIA_MODEL` | `nvidia/nemotron-3-ultra-550b-a55b` | Mandated model (see note below) |
| `NVIDIA_FALLBACK_MODEL` | `qwen/qwen4-35b-a3b` | Used only if the primary model is unavailable for the account |
| `LLM_PROVIDER` | `nvidia` | `nvidia` \| `deterministic` \| `mock` |
| `DATABASE_URL` | — | Postgres/Neon (Drizzle), pooled connection string for the app |
| `DATABASE_URL_DIRECT` | — | Direct (non-pooled) endpoint used by migrations (`drizzle-kit`) |
| `DATABASE_SSL_CA` | — | Optional CA (PEM) for verify-full TLS; Neon URLs with `sslmode=require` already use TLS |
| `APP_SECRET` | — | Encrypts TMS keys at rest (AES-256-GCM). **Required in production**; changing it makes existing encrypted keys unreadable |
| `ALLOW_MEMORY_STORE` | `false` | Explicit opt-in for the volatile in-memory store (dev/demo only). Without it Relayra refuses to start when the DB is unavailable |
| `ENABLE_EVAL_API` | `true` | Keep enabled for evaluation |
| `REMINDER_AFTER_MINUTES` | `30` | One reminder, then hand to ops (60 min) |
| `POLL_NDR_MINUTES` | `0` | Set >0 (with `TMS_API_KEY`) to poll open NDRs |
| `BRAND_CONFIG_JSON` | — | Per-brand overrides: `[{brand,tone,languages,allowedActions}]` |
| `INR_PER_1K_INPUT_TOKENS` / `INR_PER_1K_OUTPUT_TOKENS` | `0` | Configurable pricing for ₹ cost-per-rescued-shipment |

> **NVIDIA model note (verified 2026-12-22):** `nvidia/nemotron-3-ultra-550b-a55b`
> is listed by `GET /v1/models`, but chat completions return
> `404 Function '…' not found for account …` for the provided key. Relayra
> therefore (1) defaults to the mandated model, (2) circuit-breaks to
> `NVIDIA_FALLBACK_MODEL` on that 404, and (3) always has a deterministic
> multilingual parser as final fallback. Reasoning is validated (Zod +
> bounded repair) and **never executes TMS writes itself**.

## How it works

```
NDR (webhook / poll / evaluator) ─► Orchestrator (deterministic TS state machine)
  └─► customer message ─► Reasoning (NVIDIA NIM → deterministic fallback, PII-masked)
        ─► validation (IST date window, no Sundays, 6-digit + live pincode serviceability, completeness)
        ─► customer confirms summary ─► operation ledger (stable Idempotency-Key)
        ─► TMS write ─► (lost response?) reconcile by re-reading shipment ─► verified success reply + timeline
```

Key reliability properties:

- **TMS client**: per-key token-bucket pacing (~30/min), `Retry-After` handling,
  bounded exponential backoff + jitter for 429/5xx/network, pagination.
- **Idempotency & reconciliation**: every logical write gets a stable key stored
  in the ledger before the first attempt. Ambiguous outcomes (timeout / lost
  response) are marked `UNKNOWN`, reconciled by reading the shipment, retried
  with the *same* key only if not applied, and never confirmed to the customer
  until verified.
- **Confirm-before-write**: complete actions are summarised and executed only
  after customer confirmation (matches the pilot gold conversations, incl. the
  5-digit pincode → correction → confirm flow).
- **Safety**: STOP opts out immediately (TMS opt-out + local suppression);
  discount/refund demands get a no-promise reply; abuse closes politely;
  phone/email are masked before prompts and logs; per-brand allowed actions.
- **Reminders**: exactly one reminder, then the case is handed to ops
  (`UNRESPONSIVE`), never spammed.

See [docs/architecture.md](docs/architecture.md), [docs/discovery.md](docs/discovery.md),
[docs/eval-results.md](docs/eval-results.md) and [docs/implementation-status.md](docs/implementation-status.md).

## Ops console API (summary)

`GET /api/health` · `GET /api/metrics` · `GET /api/brands` ·
`GET /api/conversations?reason=&state=&language=&human=&brand=` ·
`GET /api/shipments` · `GET /api/conversations/:id` (messages + operations + timeline) ·
`POST /api/conversations/:id/takeover|release|messages|remind|resolve` ·
`POST /api/admin/poll` · `POST /api/admin/sandbox-ndr` · `POST /api/webhooks/tms`

Metrics are computed from genuine store data (contacted / responded / resolved /
rescued / rescue % / RTO / avg time-to-resolve / human interventions / op ledger /
LLM tokens + ₹ estimates).

## Tests & evaluation

```bash
npm run checks    # assertion-based E2E checks (tsx): contract, flows, failure injection, takeover, reminders
npm test          # Vitest unit + API suites (test/) — runs in CI/Docker on Linux
npm run eval      # 300 pilot conversations through the evaluator API vs the simulator → docs/eval-results.md
npm run live-check    # needs Relayra running in competition mode with TMS_API_KEY: 6 live TMS scenarios
node -r dotenv/config scripts/persistence-check.mjs   # needs DATABASE_URL + TMS_API_KEY
npx tsx scripts/llm-novel-check.ts   # novel-phrasing check of the NVIDIA reasoning path
```

Current results: **eval harness 300/300 (100%)** — en 94/94, hi 69/69,
hinglish 88/88, ta 49/49; **checks 52/52** (Batch 2 baseline; on 2026-12-26 the
date-dependent "tomorrow" assertions fail because the next day is a Sunday with no
delivery slot — pre-existing, unrelated to application logic); **browser E2E 17/17**
on Vite production assets; **Vitest 36/36** in CI; **Neon persistence 20/20** and
**live TMS 6/6** (earlier dated runs; require `DATABASE_URL` and `TMS_API_KEY`).
The native Node.js production build (`npm run build`, `cd client && npx vite build`)
and evaluator endpoints run locally without Docker. An independent audit (findings,
remediation and evidence) lives under `Audit/`.

## Deployment

`Dockerfile` builds the server (`tsc`) and client (`vite build`) and serves both
from one process on `PORT`; `docker-compose.yml` adds Postgres 16. For the
competition deployment, run behind any HTTPS terminator, set `DATABASE_URL`
(Postgres/Neon pooled endpoint; migrations in `drizzle/`, tables also
auto-created on boot), `APP_SECRET` (required when `NODE_ENV=production`),
`PUBLIC_BASE_URL` (webhook registration), `TMS_API_KEY` (polling), and
`OPS_API_TOKEN` (admin/provider management). Without an available database the
server **fails fast** unless `ALLOW_MEMORY_STORE=true` is explicitly set for
dev/demo use.

## Repository layout

```
src/            server (config, lib, tms, llm, store, db, services, app, index)
client/         React + TS + Tailwind (ops console + customer chat)
test/           Vitest suites
scripts/        checks, eval harness, live TMS check, LLM novelty check
data/           pilot dataset copies used by the eval harness
drizzle/        generated Postgres migrations
docs/           discovery, architecture, eval results, implementation status
```

## Bonus coverage

Native Hindi/Tamil script replies ✓ · live pincode serviceability ✓ ·
per-brand config ✓ · outbound voice for non-responders: designed as the
"one reminder → UNRESPONSIVE → ops" escalation (voice provider is a deployment
integration, intentionally not faked in the pilot).

## Wrong-reschedule walkthrough (for the ops head)

If a customer is booked on the wrong slot: the timeline shows exactly which
message produced the interpretation, what was summarised, when they confirmed,
the ledger operation (idempotency key, payload, attempts) and the TMS response.
Because writes are confirm-first and idempotent, the fix is a single corrective
re-attempt call with a *new* logical key, after ops takes over the conversation —
no duplicate courier runs, and the customer is only told once the TMS confirms.
