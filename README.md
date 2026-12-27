<div align="center">

# 🛰️ RELAYRA

### *Every failed delivery deserves another chance.*

**Autonomous NDR recovery & delivery-intelligence platform** — multilingual customer conversations, deterministic orchestration, idempotent TMS write-back, and a live operations console.

Built for **Dellivery NDR Rescue (India AI Open 2026 · Round 2, Forward Deployed Engineer)**.

`300/300` pilot eval · `78/78` encrypted rows compatible · `EN · HI · Hinglish · TA` · `Native Node.js / Docker`

[Evaluator contract](#evaluator-contract) · [Architecture](#architecture) · [Performance and evaluation](#performance-and-evaluation) · [Quickstart](#quickstart) · [Walkthrough](#demo-and-walkthrough)

</div>

---

## 🧭 Product overview

Every failed cash-on-delivery shipment is a race against return-to-origin. Roughly **18% of first attempts fail** — customer unreachable, address issue, "never ordered", or refusal — and each RTO costs the brand **₹150–₹200**. Today an ops team resolves those cases by hand.

**Relayra** turns that manual loop into a verifiable, closed-loop system:

1. **NDR arrives** from the TMS via webhook, polling, or the evaluator API.
2. **The customer conversation starts** in the customer's language on a WhatsApp-style web chat — no bot dead-ends, no premature promises.
3. **A deterministic state machine** interprets intent, validates the requested fix (IST delivery window, no Sundays, 6-digit pincode + live serviceability check), and **summarises before writing**.
4. **Only after customer confirmation** does the operation ledger record a stable `Idempotency-Key`, the TMS write executes, and an ambiguous response is reconciled by re-reading the shipment.
5. **The customer is confirmed** only when the TMS state is verified; ops gets the full timeline and can take over at any point.

Two complementary workflows share one source of truth:

| 👤 Customer channel | 🎛️ Operations console |
|---|---|
| Per-reason opening messages, native-script replies, confirm-before-write, one reminder then ops handoff, polite STOP / abuse / no-promise handling | Live filterable case list, conversation detail with operation ledger & timeline, human takeover with `409` ownership conflict, metrics dictionary, per-brand settings, AI provider management |

---

## ✨ Feature showcase

| Capability | What Relayra does |
|---|---|
| 🗣️ **Multilingual AI conversations** | English, Hindi, Hinglish and Tamil detection with native-script templates; optional NVIDIA NIM reasoning with Zod-validated, bounded repair; deterministic-first merge keeps unsafe model output from reaching the TMS. |
| 🔁 **Idempotent TMS write-back & reconciliation** | Stable `Idempotency-Key` recorded in the DB ledger before the first attempt; bounded backoff + jitter for 429/5xx/network; lost responses reconciled against `/v1/shipments/{awb}` before any retry or customer confirmation. |
| 🔒 **Distributed conversation locking** | Conditional `UPDATE` row-level lease (`lease_owner`, `lease_until`, 120 s TTL) in Postgres — pooler-safe through Neon transaction pooling, with no session advisory locks. Protected by `scripts/multi-instance-check.mjs` (8/8, inherited). |
| 🎛️ **Human takeover & ops console** | Takeover/release with `409` ownership conflicts, operator messages, one reminder (30 min) → 60 min ops handoff, and metrics computed from genuine store data. |
| 🤖 **AI provider independence** | Runtime-managed AI provider profiles (NVIDIA NIM, OpenAI-compatible, LM Studio) with SSRF allow-listing and a 5 s routing cache; mandated model defaults with circuit-break to fallback and deterministic parser. |
| 🛡️ **Pincode validation & safety controls** | `GET /v1/pincodes/{pin}` serviceability + 3-attempt escalation, PII masking before third-party prompts and logs (`maskPiiForLlm`), STOP opt-out in every state, no refund/discount promises, AES-256-GCM encryption at rest, per-brand action allow-lists. |

---

## 🏗️ Architecture

```mermaid
flowchart LR
    subgraph Ingress["📡 Ingress"]
        EVAL["Evaluator API<br/>/api/eval/*"]
        WEB["TMS webhook / polling"]
        CHAT["Customer web chat"]
    end

    subgraph Core["🧠 Deterministic orchestration (Node.js / Express)"]
        ORCH["ConversationService<br/>state machine · confirm-before-write"]
        LOCK["Row-level lease<br/>withConversationLock()"]
        REASON["Reasoning<br/>NVIDIA NIM → fallback → deterministic"]
        VALID["Validation<br/>IST window · pincode · completeness"]
        LEDGER["Operation ledger<br/>stable Idempotency-Key"]
    end

    subgraph Data["🗄️ Persistence & integrations"]
        PG[("Postgres / Neon<br/>AES-256-GCM keys")]
        TMS["Competition TMS<br/>retry · reconcile"]
        PROVIDER["AI provider profiles<br/>SSRF-guarded"]
    end

    subgraph Ops["🎛️ Interfaces"]
        CONSOLE["Ops console<br/>takeover · timeline · metrics"]
        API["Ops + admin API"]
    end

    EVAL --> ORCH
    WEB --> ORCH
    CHAT --> ORCH
    ORCH --> LOCK
    LOCK --> PG
    ORCH --> REASON --> PROVIDER
    ORCH --> VALID --> TMS
    ORCH --> LEDGER --> PG
    ORCH <-->|"confirm → write → verify"| TMS
    ORCH --> API --> CONSOLE
    PG --> API
```

See [docs/architecture.md](docs/architecture.md) for the detailed component and reliability design.

---

## 🧩 Technology stack

| Layer | Stack |
|---|---|
| **Runtime & API** | TypeScript · Node.js · Express · Zod · `pg` (node-postgres) · Drizzle ORM |
| **Data** | PostgreSQL / Neon (pooled + direct endpoints), generated migrations in `drizzle/` |
| **Client** | React · TypeScript · Vite · Tailwind CSS |
| **Security** | AES-256-GCM at rest · bounded `scrypt` derived-key reuse · PII masking · SSRF allow-lists · `OPS_API_TOKEN` |
| **AI** | NVIDIA NIM (`nvidia/nemotron-3.5-lightning-30b-a3b` + fallback) · OpenAI-compatible provider profiles · deterministic multilingual parser |
| **Verification** | Vitest · `scripts/checks.ts` · Playwright browser E2E · 300-case eval harness · Neon persistence & live TMS probes |

---

## ⚡ Performance and evaluation

### Evaluation

**`300/300` (100%) pilot outcome accuracy**, freshly verified 2026-12-26:
`en 94/94` · `hi 69/69` · `hinglish 88/88` · `ta 49/49` → [docs/eval-results.md](docs/eval-results.md)

### BDR-002 — encryption performance remediation ✅ CLOSED

Per-row synchronous `scryptSync` key derivation was replaced with bounded derived-key reuse in `src/lib/crypto.ts` (1 file, 0 dependencies, `enc:v1` format unchanged). Measured on the **actual compiled `dist/` app** against real Neon with **78/78 encrypted rows** (identical A/B conditions, SHA-256 of decrypted set identical):

| Workload (median / p95) | Before | After (Option A) |
|---|---|---|
| Derivations across suites | `2,504` | **`0`** (1 cold per process) |
| `GET /api/conversations` | `7,045 / 10,017 ms` | **`2,574 / 3,842 ms`** |
| `GET /api/metrics` | `3,799 / 4,431 ms` | **`2,411 / 3,281 ms`** |
| `GET /api/shipments` | `3,706 / 4,197 ms` | **`1,530 / 2,292 ms`** |
| Ops Console burst wall | `6,502 / 10,806 ms` | **`1,748 / 2,336 ms`** |
| Event-loop max stall | `2,888 ms` | **`18 ms`** |

Residual ~1.5–2.6 s is SQL/network RTT to Neon (India → `us-east-2`), documented as out of scope. Full evidence: [Audit/Bugs/Live/BDR-002-encryption-performance-remediation.md](Audit/Bugs/Live/BDR-002-encryption-performance-remediation.md) §13.

### Verification status (fresh vs inherited vs blocked)

| Status | Checks |
|---|---|
| 🟢 **Freshly executed (2026-12-26)** | `npm run typecheck`, `npm run build`, `cd client && npx vite build`, compiled-app startup + evaluator endpoint smoke, `npm run eval` **300/300**, `scripts/ingestion-lifecycle-check.mjs` **7/7**, BDR-002 security **13/13** + compiled benchmark above |
| 🟡 **Fresh failures (pre-existing, baseline-confirmed)** | `npm test` **33/36** and `npm run checks` abort at `scripts/checks.ts:146` — date-dependent "tomorrow" assertions fail on Saturday 26 Dec 2026 because the next day is a Sunday with no delivery slot; reproduced identically with pre-change crypto. A date-adjusted temporary copy passed 41 checks through `P14 credential encryption: AEAD round-trip + purpose separation` |
| 🔵 **Inherited evidence (earlier dated runs)** | `npm run checks` **52/52** (Batch 2 baseline), browser E2E **17/17** on Vite production assets, live competition TMS **6/6**, Neon persistence **20/20**, multi-instance locking **8/8** |
| ⛔ **Credential-blocked (not freshly verified)** | `scripts/persistence-check.mjs`, `scripts/live-tms-check.mjs`, `scripts/multi-instance-check.mjs` require `TMS_API_KEY` (live TMS returns `401 UNAUTHORIZED` when unset); Docker image build/runtime optional and not executed (no engine on host) |

Canonical status and deferred items: [Audit/Bugs/Live/BUG-LIMITATIONS-register.md](Audit/Bugs/Live/BUG-LIMITATIONS-register.md) · full readiness audit: [Audit/Closed/submission-readiness-audit.md](Audit/Closed/submission-readiness-audit.md).

---

## 🚀 Quickstart

### Native Node.js (primary, no Docker required)

```bash
npm install
cp .env.example .env
# Offline local run (no Postgres or external keys) — set in .env:
#   TMS_PROVIDER=simulator
#   LLM_PROVIDER=deterministic
#   DATABASE_URL=
#   ALLOW_MEMORY_STORE=true
npm run build          # compiles server to dist/
node dist/index.js     # http://localhost:8787  (API + built client)
# or: npm run dev      # tsx watch mode
# optional frontend dev server (proxies /api):
cd client && npm install && npm run dev   # http://localhost:5173
```

`.env.example` defaults to `TMS_PROVIDER=competition`, `LLM_PROVIDER=nvidia`, local Postgres, `ALLOW_MEMORY_STORE=false`, `POLL_NDR_MINUTES=0`. For persistent storage set `DATABASE_URL` (Neon pooled endpoint) and `APP_SECRET`; **`APP_SECRET` is required when `NODE_ENV=production`**.

### Docker (optional alternative)

```bash
cp .env.example .env   # set DATABASE_URL, APP_SECRET, NVIDIA_API_KEY, and TMS_API_KEY if polling
docker compose up --build
# app: http://localhost:8787   (API + built client; Postgres on 5432)
```

---

## IMPORTANT NOTE: AI PROVIDER CONFIGURATION REQUIRES MANUAL SETUP

**The public evaluation deployment deliberately omits `OPS_API_TOKEN`.** This is an intentional
security boundary, not an application failure.

- **Evaluator-facing functionality and the configured default AI provider remain fully
  operational without Ops authentication.** Relayra starts with the backend-configured
  environment provider (`LLM_PROVIDER=nvidia`, `NVIDIA_API_KEY`, default model
  `nvidia/nemotron-3.5-lightning-30b-a3b`). Check `GET /api/health` on your deployment:
  `llmProvider: "nvidia"` and `aiProvider.source: "environment"` confirm the environment
  provider is active. `POST /api/eval/conversations` and
  `POST /api/eval/conversations/{id}/messages` are intentionally open for the competition
  contract and need no Ops token.
- **Why provider management returns `503`:** `/api/admin/ai-providers` and `/api/admin/brands`
  are fail-closed (503 when `OPS_API_TOKEN` is absent, 401 on token mismatch). Publishing an
  admin token on the public site would expose provider-profile CRUD, brand configuration and
  TMS admin actions to anyone. The Settings → AI Providers and Brands pages explain this state
  explicitly; they do not indicate a broken application.
- **Complete local setup procedure** (to enable manual provider management):
  1. Clone the Relayra repository (`git clone https://github.com/kishan601/Relayra`) and install dependencies.
  2. Set `OPS_API_TOKEN=<long random token>` in the backend's local `.env` (never in frontend env vars; never commit it to Git).
  3. Restart the backend (`npm run build && node dist/index.js`, or `docker compose up --build`).
  4. Open **Settings → AI Providers** and enter the same token in the header **Ops token** field (paired in browser `localStorage`; persists across refreshes).
  5. Add or edit an AI provider (NVIDIA NIM or LM Studio), click **Test connection** to verify reachability and inference, then **Activate** the profile.
  6. The active provider is stored in Postgres and adopted by all instances within `AI_PROVIDER_CACHE_TTL_MS` (5 s) — no restart required. Manual switching only; no automatic failover.

---

## ⚙️ Configuration

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8787` | HTTP port |
| `TMS_PROVIDER` | `competition` | `competition` \| `simulator` |
| `TMS_BASE_URL` | `https://d2fx6o52qv8n2b.cloudfront.net` | Competition TMS |
| `TMS_API_KEY` | — | Server key for polling/webhooks (evaluator sends its own per conversation) |
| `NVIDIA_API_KEY` | — | Bearer token for NIM |
| `NVIDIA_BASE_URL` | `https://integrate.api.nvidia.com/v1` | OpenAI-compatible |
| `NVIDIA_MODEL` | `nvidia/nemotron-3.5-lightning-30b-a3b` | Current default (see note below) |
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
| `OPS_API_TOKEN` | — | Protects `/api/admin/brands` and AI provider management; intentionally unset on the public evaluation deployment — see [IMPORTANT NOTE](#important-note-ai-provider-configuration-requires-manual-setup) |
| `PUBLIC_BASE_URL` | — | Webhook registration base URL |

> **NVIDIA model note (updated 2026-12-26):** the default `NVIDIA_MODEL` is now
> `nvidia/nemotron-3.5-lightning-30b-a3b` (owner-selected). Historically, the
> competition-mandated `nvidia/nemotron-3-ultra-550b-a55b` was listed by
> `GET /v1/models`, but chat completions returned
> `404 Function '…' not found for account …` for the provided key (verified
> 2026-12-22). Relayra (1) defaults to `NVIDIA_MODEL`, (2) circuit-breaks to
> `NVIDIA_FALLBACK_MODEL` on a 404, and (3) always has a deterministic
> multilingual parser as final fallback. Reasoning is validated (Zod +
> bounded repair) and **never executes TMS writes itself**.

---

## 📡 Evaluator contract

Exact paths and request contracts — do not rename:

```text
POST /api/eval/conversations            {"awb", "tms_api_key"}
  -> {"conversation_id", "messages":[{"text"}]}
     (authenticates + reads NDR from the TMS with the supplied key; creates or resumes)

POST /api/eval/conversations/{id}/messages   {"text"}
  -> {"messages":[{"text"}]}
     (returns only after interpretation, validation, TMS write-back and reconciliation)
```

Confirmed against the competition TMS sandbox (`scripts/live-tms-check.mjs`): **6/6 scenarios passed** (inherited evidence; requires `TMS_API_KEY`: Hinglish re-attempt, English address with 5-digit pincode rejection → correction, Hindi prepaid, never-ordered → RTO, STOP opt-out, Tamil re-attempt).

### Ops console API (summary)

`GET /api/health` · `GET /api/metrics` · `GET /api/brands` ·
`GET /api/conversations?reason=&state=&language=&human=&brand=` ·
`GET /api/shipments` · `GET /api/conversations/:id` (messages + operations + timeline) ·
`GET /api/shipments/:awb/timeline` ·
`POST /api/conversations/:id/takeover|release|messages|remind|resolve` ·
`POST /api/admin/poll` · `POST /api/admin/sandbox-ndr` · `POST /api/webhooks/tms`

Metrics are computed from genuine store data (contacted / responded / resolved /
rescued / rescue % / RTO / avg time-to-resolve / human interventions / op ledger /
LLM tokens + ₹ estimates).

---

## 🛡️ Reliability & safety

- **TMS client**: per-key token-bucket pacing (~30/min), `Retry-After` handling, bounded exponential backoff + jitter for 429/5xx/network, pagination.
- **Idempotency & reconciliation**: every logical write gets a stable key stored in the ledger before the first attempt. Ambiguous outcomes (timeout / lost response) are marked `UNKNOWN`, reconciled by reading the shipment, retried with the *same* key only if not applied, and never confirmed to the customer until verified.
- **Confirm-before-write**: complete actions are summarised and executed only after customer confirmation (matches the pilot gold conversations, incl. the 5-digit pincode → correction → confirm flow).
- **Safety**: STOP opts out immediately (TMS opt-out + local suppression); discount/refund demands get a no-promise reply; abuse closes politely; phone/email/address prose are masked before third-party prompts and logs; per-brand allowed actions; AES-256-GCM encryption at rest.
- **Reminders**: exactly one reminder, then the case is handed to ops (`UNRESPONSIVE`), never spammed.

---

## 🧪 Tests & evaluation

```bash
npm run typecheck
npm run build
cd client && npx vite build
npm run checks      # assertion-based E2E checks (tsx): contract, flows, failure injection, takeover, reminders
npm test            # Vitest unit + API suites (test/)
npm run eval        # 300 pilot conversations through the evaluator API vs the simulator → docs/eval-results.md
npm run live-check  # needs Relayra running in competition mode with TMS_API_KEY: 6 live TMS scenarios
node -r dotenv/config scripts/persistence-check.mjs   # needs DATABASE_URL + TMS_API_KEY
npx tsx scripts/llm-novel-check.ts   # novel-phrasing check of the NVIDIA reasoning path
```

See the [verification status table](#verification-status-fresh-vs-inherited-vs-blocked) above for actual results and provenance.

---

## 🚢 Deployment

`Dockerfile` builds the server (`tsc`) and client (`vite build`) and serves both
from one process on `PORT`; `docker-compose.yml` adds Postgres 16. For the
competition deployment, run behind any HTTPS terminator, set `DATABASE_URL`
(Postgres/Neon pooled endpoint; migrations in `drizzle/`, tables also
auto-created on boot), `APP_SECRET` (required when `NODE_ENV=production`),
`PUBLIC_BASE_URL` (webhook registration), `TMS_API_KEY` (polling), and
`OPS_API_TOKEN` (admin/provider management). Without an available database the
server **fails fast** unless `ALLOW_MEMORY_STORE=true` is explicitly set for
dev/demo use. Procedure: [docs/deployment.md](docs/deployment.md) · [docs/docker-verification.md](docs/docker-verification.md).

---

## 🎬 Demo and walkthrough

### 2-minute walkthrough

1. Open **Customer Chat**, create a demo NDR (*Customer not reachable*, Hinglish).
2. Send: `Main ghar pe nahi tha, parso subah theek hai`
3. Relayra summarises and asks to confirm — **nothing is written yet**.
4. Reply `Haan sahi hai` → one idempotent TMS write → verified → confirmation to customer.
5. In the **Ops Console**, open the case: state *Resolved*, operation ledger entry, full timeline. Then try a 5-digit pincode, `Give me 20% discount…`, abuse, human takeover, or `STOP`.

<table>
  <tr>
    <td align="center"><b>Customer chat</b><br/><img src="docs/e2e/customer-chat.png" alt="Relayra customer chat" width="420"/></td>
    <td align="center"><b>Ops console</b><br/><img src="docs/e2e/ops-console.png" alt="Relayra ops console" width="420"/></td>
  </tr>
  <tr>
    <td align="center"><b>Mobile ops view</b><br/><img src="docs/e2e/ops-mobile.png" alt="Relayra mobile ops view" width="260"/></td>
    <td align="center"><b>Brand configuration</b><br/><img src="docs/e2e/settings-brands.png" alt="Relayra brand settings" width="260"/><br/><br/><b>AI provider management</b><br/><img src="docs/e2e/settings-providers.png" alt="Relayra provider settings" width="260"/></td>
  </tr>
</table>

### Wrong-reschedule walkthrough (for the ops head)

If a customer is booked on the wrong slot: the timeline shows exactly which
message produced the interpretation, what was summarised, when they confirmed,
the ledger operation (idempotency key, payload, attempts) and the TMS response.
Because writes are confirm-first and idempotent, the fix is a single corrective
re-attempt call with a *new* logical key, after ops takes over the conversation —
no duplicate courier runs, and the customer is only told once the TMS confirms.

More guides: [docs/walkthrough.md](docs/walkthrough.md), [docs/discovery.md](docs/discovery.md), [docs/eval-results.md](docs/eval-results.md), [docs/implementation-status.md](docs/implementation-status.md).

---

## 🧱 Bonus coverage & known limitations

- ✅ **Native Hindi / Tamil script replies** · ✅ **Live pincode serviceability** · ✅ **Per-brand persistent config**
- ⏸️ **Outbound voice (DEFERRED)**: designed as the verified *one reminder (30 min) → ops handoff (60 min)* escalation; no provider purchased or voice code written.
- ⏸️ **Other deferred / owner-dependent items**: LM Studio held-out evaluation (G04), actual ₹ provider pricing (G05), optional Docker image verification (G08), and the TMS sandbox's lack of a final-delivery outcome signal ("rescued" means an authorised recovery action was confirmed in the TMS).

---

## 📁 Repository layout

```text
src/            server (config, lib, tms, llm, store, db, services, app, index)
client/         React + TS + Tailwind (ops console + customer chat)
test/           Vitest suites
scripts/        checks, eval harness, live TMS check, persistence & lifecycle probes
data/           pilot dataset copies used by the eval harness
drizzle/        generated Postgres migrations
docs/           discovery, architecture, walkthrough, eval results, screenshots (docs/e2e/)
Audit/          phase audits, bug records & canonical limitations register
```

---

<p align="center">🛰️ <b>Relayra</b> · Every failed delivery deserves another chance. · Public repository: <a href="https://github.com/kishan601/relayra">github.com/kishan601/relayra</a></p>
