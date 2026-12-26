# BDR-002 — Encryption Performance Remediation (Revised Proposal)

**Status:** IMPLEMENTED (Option A) — VERIFIED WITH DOCUMENTED LIMITATIONS (see §13)  
**Date:** 2026-12-25 (proposal) · 2026-12-26 (implementation & verification)  
**Starting HEAD:** `3ff4f6dcb4568a51d097f183a3d14bd674b246c2` (docs commit `985264d6b771fb67fe8c1120071acd52237e19fa` preceded implementation)  
**Supersedes:** `docs/BD-dr02-enicrytion-key-caching-proposal.md` (Solution C LRU proposal rejected; original file preserved untouched)  
**Scope:** Eliminate redundant synchronous `scryptSync` key derivation while preserving the existing cryptographic format, synchronous API surface, and security guarantees.

---

## 1. Repository State Prior to Investigation

- **HEAD:** `3ff4f6dcb4568a51d097f183a3d14bd674b246c2`
- **`git status --short`:**
  - `?? docs/BD-dr02-enicrytion-key-caching-proposal.md`
- **Build state:** `dist/` includes `idleTimeoutMillis: 120_000` (`dist/store/pg.js`) and per-call `scryptSync` (`dist/lib/crypto.js`).
- **No application code, dependencies, database state, migrations, or historical audit files were modified.**

---

## 2. Verified Current Implementation

### 2.1 Cryptographic Module — `src/lib/crypto.ts`

```ts
const PREFIX = 'enc:v1:';

function deriveKey(secret: string, context = 'tms'): Buffer {
  const salt = context === 'tms' ? 'relayra-at-rest' : `relayra-at-rest:${context}`;
  return scryptSync(secret, salt, 32);
}

export function encryptSecret(plain: string, secret: string, context = 'tms'): string {
  if (!secret || !plain || plain.startsWith(PREFIX)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret, context), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
}

export function decryptSecret(value: string, secret: string, context = 'tms'): string {
  if (!value || !value.startsWith(PREFIX)) return value;
  if (!secret) throw new Error('Encrypted value present but APP_SECRET is not configured');
  const [ivB64, tagB64, ctB64] = value.slice(PREFIX.length).split(':');
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret, context), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
}
```

### 2.2 Live Ciphertext Format Inspection (Structure Only — No Secret Values Read or Logged)

Querying `conversations.tms_api_key` in the live Neon database verified:

```json
{
  "total": 78,
  "encCount": 78,
  "formatOk": 78,
  "ivBytes": [12],
  "tagBytes": [16],
  "ctBytesRange": [9, 40]
}
```

Every record matches `enc:v1:<base64 12-byte IV>:<base64 16-byte GCM tag>:<base64 ciphertext>`. **No scrypt salt is stored inside any record.**

### 2.3 All Callers of `encryptSecret()`, `decryptSecret()`, and `deriveKey()`

| File | Function / Line | Context | Sync / Async Context |
|---|---|---|---|
| `src/store/pg.ts` | `PgStore.convRow()` (L153) | `'tms'` (default) | Synchronous method |
| `src/store/pg.ts` | `PgStore.fromRow()` (L163) | `'tms'` (default) | Synchronous method (called per row in `listConversations`, `getConversation`, `getConversationByAwb`) |
| `src/llm/provider-store.ts` | `ProviderService.create()` (L58), `update()` (L83), `buildProvider()` (L102) | `'ai-provider'` | Inside async methods, called synchronously without `await` |
| `src/llm/router.ts` | `ProviderRouter.resolve()` (L59) | `'ai-provider'` | Inside async method, called synchronously without `await` |
| `scripts/checks.ts` | Key-separation test (L590–L596) | `'ai-provider'` and `'tms'` (with `'audit-secret'`) | Synchronous calls without `await` |
| `scripts/persistence-check.mjs` | Provider encryption check (L160, L174) | `'ai-provider'` | Synchronous calls without `await` |

`deriveKey()` is module-private and not called outside `src/lib/crypto.ts`.

### 2.4 Application Lifecycle & `APP_SECRET` Loading

- `src/config.ts:74` reads `process.env.APP_SECRET || ''` once inside `loadConfig()`.
- `src/runtime.ts:82–84` rejects startup when `NODE_ENV === 'production' && config.databaseUrl && !config.appSecret`.
- `src/runtime.ts:86,131,139` passes the immutable `config.appSecret` string to `PgStore`, `ProviderRouter`, and `ProviderService`.
- There is no hot-reload, admin endpoint, or runtime mutation path for `APP_SECRET`.
- `src/index.ts:21–24` runs `runReminderTick()` every 60 s, which calls `store.listConversations({})` (`src/services/reminders.ts:16`) — meaning even **without** Ops Console polling, `fromRow()` triggers 78 synchronous `scryptSync` calls every minute.

---

## 3. Exact Derivation Model (Verified Answers to All 10 Questions)

| # | Question | Verified Answer | Source Evidence |
|---|---|---|---|
| 1 | Is `APP_SECRET` constant throughout a process lifetime? | **Yes.** Read once by `loadConfig()` and passed as a string value to `PgStore`, `ProviderRouter`, and `ProviderService`. No runtime mutation path exists. | `src/config.ts:74`, `src/runtime.ts:86,131,139` |
| 2 | Is the scrypt salt fixed or generated per encrypted record? | **Fixed per context.** `'relayra-at-rest'` for `'tms'`; `'relayra-at-rest:<context>'` otherwise. Never generated per record or stored in ciphertext. | `src/lib/crypto.ts:15–17`; live format check (`iv=12B, tag=16B, ct=9–40B`) |
| 3 | Is the derivation context identical for all records? | **No — there are exactly 2 contexts:** `'tms'` (conversations) and `'ai-provider'` (AI provider profiles). | `git grep` across `src/` |
| 4 | Does every encrypted field use the same master secret? | **Yes.** Both contexts use `config.appSecret` (`process.env.APP_SECRET`). | `src/runtime.ts:86,131,139` |
| 5 | Are there multiple contexts requiring different derived keys? | **Yes (2).** Purpose separation is explicitly enforced by `scripts/checks.ts:588–598` (decrypting an `'ai-provider'` ciphertext with `'tms'` must throw). | `src/lib/crypto.ts:15–17`, `scripts/checks.ts:588–598` |
| 6 | Does encryption and decryption derive the same key? | **Yes.** Both invoke `deriveKey(secret, context)`. | `src/lib/crypto.ts:23,33` |
| 7 | Are any callers dependent on synchronous crypto APIs? | **Yes — all of them.** `PgStore.fromRow()` and `PgStore.convRow()` are synchronous, and every caller (including `scripts/checks.ts` and `scripts/persistence-check.mjs`) invokes `encryptSecret`/`decryptSecret` without `await`. | `src/store/pg.ts:153,163`, `scripts/checks.ts:590–596`, `scripts/persistence-check.mjs:160,174` |
| 8 | Can the derived key be safely retained in process memory? | **Yes.** A 32-byte derived key in process memory has the same exposure boundary as `APP_SECRET`, which is already retained in plaintext in `process.env.APP_SECRET`, `PgStore.appSecret`, `ProviderRouter.deps.appSecret`, and `ProviderService.deps.appSecret`. No plaintext TMS or provider credential is cached. | `src/store/pg.ts:103`, `src/llm/router.ts:31`, `src/llm/provider-store.ts:34` |
| 9 | What happens if `APP_SECRET` changes during runtime? | Existing runtime instances continue using the string captured at startup. However, if a caller (e.g., tests or a rotation helper) calls `encryptSecret`/`decryptSecret` with a different `secret` argument, a `(context, secret)`-keyed cache will derive and use the new key cleanly without returning a stale key. | `src/lib/crypto.ts:20,29` |
| 10 | Are any decrypted credentials retained in memory longer than necessary? | **Yes (scoped to request/TTL):** `listConversations()` allocates decrypted `tmsApiKey` strings on every `Conversation` object during `/api/conversations`, `/api/metrics`, `/api/shipments`, and `runReminderTick()` (never serialized by `publicConversation()`, but held on heap until GC). `ProviderRouter.cache` holds the constructed `LlmProvider` (with its decrypted API key) for `aiProviderCacheTtlMs` (default 5,000 ms). No global TMS credential cache exists. | `src/app.ts:19–27`, `src/llm/router.ts:26,45–66` |

---

## 4. Why the Original LRU Proposal (`Solution C`) Was Rejected

The original proposal (`docs/BD-dr02-enicrytion-key-caching-proposal.md`) is rejected for concrete technical and factual reasons:

1. **Wrong derivation model:** It claimed *"the encrypted `tms_api_key` contains the salt"* and proposed caching by ciphertext hash (`hashDecrypted(decrypted)`). In reality, the salt is **fixed per context** — all 78 rows derive the exact same single 32-byte key.
2. **Unnecessary subsystem & dependency:** A 10,000-entry `lru-cache` (5-minute TTL, new npm dependency not in `package.json`), separate `crypto-cache.ts` module, and database-driven key warming (`SELECT sha256(salt) FROM uncrypted_keys`) solve a problem that does not exist here. Production needs **at most 2 derived keys total** (64 bytes of key material).
3. **Breaking async API change:** Converting `decryptSecret()` to `async` breaks synchronous callers (`PgStore.fromRow()`, `PgStore.convRow()`, `scripts/checks.ts`, `scripts/persistence-check.mjs`).
4. **Invalid/uncompilable pseudo-code & factual errors:** Contains non-existent paths (`source/persistenc/hybrid`), non-existent tables (`uncrypted_keys`), syntax corruption (`const derived =八方`), env typo (`ALLOW_ENCRYPTION_CAHCE`), wrong derivation order (`deriveKey(decrypted, appSecret)`), and a benchmark querying `SELECT * FROM messages LIMIT 20` (which never invokes `decryptSecret()`).
5. **Missed `runReminderTick()` and `'ai-provider'` context:** Overlooked both the 60 s background `listConversations()` scan and the second derivation context.

---

## 5. Recommended Architecture

### 5.1 Preferred Option (Option A): Bounded In-Process Key Memoization Inside `src/lib/crypto.ts`

Keep the exact exported signatures of `encryptSecret()` and `decryptSecret()` synchronous and unchanged. Memoize the derived 32-byte `Buffer` inside `deriveKey()` keyed by `SHA-256(context + '\0' + secret)` in a tiny bounded `Map<string, Buffer>`:

```ts
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';

const PREFIX = 'enc:v1:';
const MAX_DERIVED_KEYS = 16; // Production uses 2 entries ('tms' and 'ai-provider').
const derivedKeyCache = new Map<string, Buffer>();

function deriveKey(secret: string, context = 'tms'): Buffer {
  const cacheKey = createHash('sha256').update(context).update('\0').update(secret).digest('hex');
  const cached = derivedKeyCache.get(cacheKey);
  if (cached) return cached;

  const salt = context === 'tms' ? 'relayra-at-rest' : `relayra-at-rest:${context}`;
  const key = scryptSync(secret, salt, 32);
  if (derivedKeyCache.size >= MAX_DERIVED_KEYS) {
    // Evict oldest entry (Map preserves insertion order) rather than growing unboundedly.
    const oldest = derivedKeyCache.keys().next().value;
    if (oldest !== undefined) derivedKeyCache.delete(oldest);
  }
  derivedKeyCache.set(cacheKey, key);
  return key;
}
```

**Why this design fits Relayra precisely:**
- **1 file changed** (`src/lib/crypto.ts`, ~12 lines added).
- **0 new dependencies**, **0 async changes**, **0 config/env changes**, **0 DB/migration changes**.
- **2 entries (64 bytes)** in production (`'tms'` and `'ai-provider'`).
- **Length-prefixed / null-delimited SHA-256 map key** avoids storing raw `APP_SECRET` as a JS string key and prevents cross-context collisions (`'tms'` vs `'ai-provider'` cannot collide).
- **Automatically covers** `PgStore`, `ProviderService`, `ProviderRouter`, `scripts/checks.ts`, and `scripts/persistence-check.mjs`.
- **Handles runtime secret changes & tests** cleanly: calling with a different `secret` produces a different `cacheKey` and derives the right key.
- **Note on callers:** `encryptSecret` and `decryptSecret` must not mutate the returned `Buffer`; `createCipheriv` / `createDecipheriv` only read it. If future code ever exports `deriveKey`, it should return a copy or keep it module-private as today.

> **Alternative considered (Option B): Instance-scoped key in `PgStore` / `ProviderRouter` / `ProviderService`.**  
> Deriving one `Buffer` inside each class constructor avoids module-level state entirely and allows zeroing on `close()`. Trade-off: touches 3–4 files instead of 1, adds 33 ms to each constructor even when no encrypted row is read (e.g., unused `ProviderService`), and does not help direct callers/tests. Option A is recommended unless strict zero-module-state policy is required.

> **If salt were per-record (not true today):** Key memoization would **not** apply to a unique per-record salt. In that hypothetical case, the right fix would be envelope encryption (a per-process/KMS-derived KEK wrapping random per-record DEKs with fast AES-GCM) or moving `scrypt` off the main thread / using a fast KDF for high-entropy random secrets (`HKDF-SHA256` instead of `scrypt`, since `APP_SECRET` is a machine secret, not a user password). That format change is **not** needed or authorized here.

---

## 6. Security Implications & Compatibility Requirements

### 6.1 Security Properties Preserved
- **Ciphertext format unchanged:** `enc:v1:<12B iv b64>:<16B tag b64>:<ciphertext b64>`.
- **AES-256-GCM AEAD intact:** Fresh random 12-byte IV on every `encryptSecret()` call; GCM auth tag verified on every `decryptSecret()` call; tampered ciphertext or tag still throws.
- **Purpose separation intact:** `'tms'` and `'ai-provider'` derive independent 32-byte keys (`relayra-at-rest` vs `relayra-at-rest:ai-provider`).
- **No plaintext credential caching:** Only the 32-byte derived symmetric key is retained — never plaintext `tmsApiKey` or provider API keys.
- **No secret logging:** Derived keys and `APP_SECRET` are never logged or exposed.
- **Failure behavior preserved:**
  - Encrypted value with empty `secret` → throws `'Encrypted value present but APP_SECRET is not configured'`.
  - Wrong `secret` or wrong `context` → GCM auth failure throws.
  - Corrupted ciphertext/tag/IV → throws.
  - Plaintext (non-`enc:v1:`) value → returned as-is (dev compatibility unchanged).
- **Subtle security note on `Map` eviction:** If a process calls `encryptSecret`/`decryptSecret` with >16 distinct `(context, secret)` pairs, FIFO eviction drops the oldest entry (zero memory leak). Calling `.fill(0)` on an evicted `Buffer` is possible, though JS/OpenSSL copies cannot be strictly guaranteed zeroed across GC. Note that `APP_SECRET` itself remains resident in memory.
- **Note on `MAX_DERIVED_KEYS`:** Because production uses only 2 keys (`'tms'` and `'ai-provider'`), FIFO eviction will never trigger in production. In tests with >16 distinct secrets, it only causes harmless re-derivation.

---

## 7. Separate Query Projection Investigation (NOT Part of Key-Reuse Change)

Inspected every caller of `store.listConversations()` and `conv.tmsApiKey` across `src/`:

| Caller / Endpoint | Uses `tmsApiKey`? | Current Behavior |
|---|---|---|
| `GET /api/conversations` (`src/services/conversations.ts:750`) | **No** (`publicConversation()` omits it) | Fetches `SELECT *` incl. `tms_api_key` and decrypts all 78 rows |
| `GET /api/metrics` (`src/services/conversations.ts:768`) | **No** | Fetches `SELECT *` incl. `tms_api_key` and decrypts all 78 rows |
| `GET /api/shipments` (`src/app.ts:130`) | **No** | Fetches `SELECT *` incl. `tms_api_key` sequentially and decrypts all 78 rows |
| `GET /api/conversations/:id` (`src/app.ts:159`) | **No** (`publicConversation()` omits it) | Fetches `SELECT *` and decrypts 1 row |
| `runReminderTick()` (`src/services/reminders.ts:16`) | **No** (calls `service.sendReminder(conv.id)` which re-reads under lock) | Fetches `SELECT *` and decrypts all 78 rows every 60 s |
| `ConversationService.processMessageLocked()` (`src/services/conversations.ts:290,385,409,471,513,549,623–636`) | **Yes** (calls external TMS API) | Calls `getConversation(id)` (1 row) |
| `createOrResume()` / `startFromNdrEvent()` | Writes only (encrypts incoming key) | Does not decrypt |

**Finding:** None of the list/metrics/shipments/reminder paths need `tms_api_key`. A future, separate workstream could introduce a lightweight summary query/mapper (e.g., `listConversationSummaries()` omitting `tms_api_key` in SQL `SELECT`) as defense-in-depth to prevent unnecessary plaintext allocation on heap and shrink payload size. **Keep this strictly separate from BDR-002** — once key derivation is reused, the CPU cost of decrypting 78 rows drops from **2,395 ms** to **~1.3–1.6 ms**, so projection is a cleanliness/security-hardening follow-up rather than an urgent latency fix.

*(Also noted separately and out of scope for BDR-002: `GET /api/shipments` runs its 2 queries sequentially instead of `Promise.all`, and `GET /api/health` runs a DB query via `router.describe()` when `LLM_PROVIDER=nvidia`.)*

---

## 8. Before/After Benchmark Methodology & Actual Results

Executed against the **real Neon database** (`neondb`, 78/78 encrypted rows), **exact `.env` configuration** (`LLM_PROVIDER=nvidia`, `APP_SECRET` set), and **real `dist/` Express server** (`buildRuntime()`) on Node `v24.12.0` (`pg` `8.23.1`) via scratch script `bdr002-bench.mjs` (outside the repository).

- **Suite A (Baseline):** Unmodified `dist/lib/crypto.js` `decryptSecret()` called per row.
- **Suite B (Proposed Key Reuse):** Same `dist/` runtime, DB, pool, dataset, and endpoints; `PgStore.prototype.fromRow` substituted the decryption call with the exact Option A memoized `deriveKey()` implementation.
- **Equivalence verification:** SHA-256 digest of all 78 decrypted credentials computed in Suite A and Suite B and compared.
- **Disclosed caveat:** Suite B simulates Option A via `PgStore.prototype.fromRow` rather than editing `src/lib/crypto.ts`, because no repo modifications are authorized. Re-run the exact same script against the edited `dist/` after implementation.

### 8.1 Side-by-Side Actual Measurements

| Workload | Metric | Suite A: Baseline (per-row `scryptSync`) | Suite B: Key Reuse (Option A) |
|---|---|---|---|
| **Entire suite** | Total `scryptSync` derivations | **2,504** | **1** (`cacheSize = 1`) |
| **Equivalence** | SHA-256 of 78 decrypted keys | Reference | **Exact match (`true`)** |
| **`GET /api/conversations/:id`** (`n=8`) | HTTP median / p95 (min–max) | 524.5 / 629.5 ms (522.7–629.5) | 501.1 / 596.7 ms (496.8–596.7) |
| | `acqSum` median / `sqlMax` median | 1.6 ms / 244.7 ms | 1.3 ms / 249.3 ms |
| | `fromRow` median / p95 | 32.1 / 32.7 ms | **0.2 / 37.4 ms** *(p95 = 1st cold derive)* |
| | Decrypt CPU median / p95 | 31.0 / 32.0 ms | **0.0 / 32.0 ms** |
| | `scrypt` derivations | 8 | **1** |
| | Event-loop p50 / p95 / max | 15.9 / 21.2 / 48.2 ms | 15.8 / 18.5 / 49.4 ms |
| **`GET /api/conversations`** (`n=8`) | HTTP median / p95 (min–max) | **2,881.2 / 2,965.7 ms** (2,869.7–2,965.7) | **251.5 / 509.2 ms** (250.4–509.2) |
| | `acqSum` median / `sqlMax` median | 0.2 ms / 480.5 ms | 0.2 ms / 247.9 ms *(p95=505 ms on run #1)* |
| | `fromRow` median / p95 | **2,395.4 / 2,422.8 ms** | **1.6 / 2.5 ms** |
| | Decrypt CPU median / p95 | **2,391.0 / 2,438.0 ms** | **0.0 / 0.0 ms** |
| | `scrypt` derivations | **624** | **0** |
| | Event-loop p50 / p95 / max | 15.7 / 19.1 / **2,441.1 ms** | 15.6 / 16.6 / **24.2 ms** |
| **`GET /api/metrics`** (`n=8`) | HTTP median / p95 (min–max) | **2,875.8 / 2,932.5 ms** (2,839.0–2,932.5) | **250.2 / 484.6 ms** (249.7–484.6) |
| | `acqSum` median / `sqlMax` median | 0.3 ms / 480.2 ms | 0.2 ms / 247.4 ms *(p95=482.4 ms on run #1)* |
| | `fromRow` median / p95 | **2,393.0 / 2,450.1 ms** | **1.3 / 1.8 ms** |
| | Decrypt CPU median / p95 | **2,390.0 / 2,438.0 ms** | **0.0 / 0.0 ms** |
| | `scrypt` derivations | **624** | **0** |
| | Event-loop p50 / p95 / max | 15.8 / 22.2 / **2,462.1 ms** | 16.2 / 18.9 / **22.0 ms** |
| **`GET /api/shipments`** (`n=6`) | HTTP median / p95 (min–max) | **3,086.0 / 3,201.9 ms** (3,064.7–3,201.9) | **498.1 / 500.6 ms** (497.3–500.6) |
| | `acqSum` median / `sqlMax` median | 0.1 ms / 480.5 ms | 0.1 ms / 247.9 ms *(2 sequential queries)* |
| | `fromRow` median / p95 | **2,356.8 / 2,444.5 ms** | **1.3 / 1.5 ms** |
| | Decrypt CPU median / p95 | **2,343.0 / 2,421.0 ms** | **0.0 / 0.0 ms** |
| | `scrypt` derivations | **468** | **0** |
| | Event-loop p50 / p95 / max | 15.9 / 18.9 / **2,447.4 ms** | 15.8 / 18.5 / **28.3 ms** |
| **Ops Console Burst** (`metrics` + `convs` + `health@+50ms`, `n=5`) | Wall median / p95 (min–max) | **5,191.4 / 5,302.9 ms** (5,163.5–5,302.9) | **506.8 / 655.6 ms** (483.8–655.6) |
| | `metrics` median / p95 | 5,191.4 / 5,302.0 ms | 483.8 / 580.0 ms |
| | `conversations` median / p95 | 5,190.9 / 5,302.8 ms | 490.6 / 655.5 ms |
| | `health@+50ms` median / p95 | 233.8 / 242.3 ms* | 287.3 / 314.3 ms |
| | `fromRow` median / p95 | **4,696.4 / 4,785.6 ms** | **2.6 / 3.0 ms** |
| | Decrypt CPU median / p95 | **4,673.0 / 4,734.0 ms** | **0.0 / 0.0 ms** |
| | `scrypt` derivations | **780** | **0** |
| | Event-loop p50 / p95 / max | 16.1 / **2,350.9** / **2,405.4 ms** | 15.7 / **17.9** / **20.5 ms** |
| **Pool counts** | `connects / removes / errors` | `5 / 0 / 0` (`total=5, idle=5`) | `5 / 0 / 0` (`total=5, idle=5`) |
| **Memory (MB)** | End RSS / Heap (delta Heap) | 79.2 / 20.6 (+5.2 MB) | 84.8 / 17.5 (−4.2 MB) |

*\*In the 2-way burst, `health@+50ms` slipped in while `metrics`/`conversations` waited on Neon SQL (~480 ms) before entering `fromRow()`. Under heavier overlap (earlier 6-way burst), baseline `GET /api/health` stalled to **9,797 ms** and `GET /api/shipments/:awb/timeline` stalled to **10,625 ms** because `fromRow()` blocked the event loop for 8,032 ms.*

*(Note: `process.cpuUsage()` reports in OS tick granularity, so sub-millisecond decrypt CPU prints as `0 ms` in Suite B.)*

---

## 9. Test Plan (Post-Approval)

1. **Unit & compatibility tests (add to `scripts/checks.ts` or `test/`):**
   - Encrypt with `encryptSecret` → decrypt with `decryptSecret` round-trip for both `'tms'` and `'ai-provider'`.
   - Backward compatibility: decrypt a known pre-generated `enc:v1:` ciphertext string produced before the change.
   - Purpose separation: ciphertext encrypted with `'ai-provider'` throws when decrypted with `'tms'` (and vice versa).
   - Wrong secret: throws GCM auth error.
   - Tampered ciphertext / IV / auth tag: throws GCM auth error.
   - Missing `APP_SECRET` with `enc:v1:` value: throws `'Encrypted value present but APP_SECRET is not configured'`.
   - Plaintext (non-`enc:v1:`) pass-through unchanged.
   - Distinct secrets with same context do not share cached keys.
   - FIFO bound: calling with >16 distinct secrets succeeds without error or unbounded growth.
   - Fresh IV uniqueness: encrypting the same plaintext twice yields distinct ciphertexts.
2. **Existing verification suites:**
   - `npm run typecheck`
   - `npm run build`
   - `npm run checks` (confirm P14 credential encryption + purpose separation check passes)
   - `scripts/persistence-check.mjs` against real Neon (confirm live `enc:v1:` round-trip + provider credential check pass)
3. **Post-implementation benchmark:**
   - Re-run `bdr002-bench.mjs` against the real modified `dist/` (no prototype patch) and verify `GET /api/conversations`, `GET /api/metrics`, `GET /api/shipments`, concurrent burst wall time, event-loop p95, and zero regressions on `pool.removes` / `pool.errors`.

---

## 10. Rollback Strategy

- Single-file code change (`src/lib/crypto.ts`); no DB migration, ciphertext format change, env variable, or dependency change.
- Rollback is a single command: `git revert <commit>` followed by `npm run build` and process restart.
- Records encrypted before, during, and after the change are **100% mutually compatible**.

---

## 11. Anticipated Changed Files

- **Required (1 file):** [src/lib/crypto.ts](file:///d:/Others/My_Projects/RELAYRA/src/lib/crypto.ts) — **implemented** (see §13).
- **Recommended test addition (1 file):** `scripts/checks.ts` (expand existing P14 crypto block to cover tampered tag, wrong secret, and >16 distinct secret eviction) — not added; equivalent security checks executed via scratch harness (§13.2).
- **No other application files changed.**

---

## 12. Explicit Limitations & Unresolved Questions

- **Benchmarks ran over ~248 ms RTT (India → Neon `us-east-2`):** The remaining ~250 ms on `/api/conversations` and `/api/metrics` (and ~498 ms on `/api/shipments`) is pure network RTT. Co-located in `us-east-2`, latency would drop further.
- **Suite B used in-process simulation:** Until `src/lib/crypto.ts` is edited, Suite B substitutes `PgStore.prototype.fromRow` instead of executing the edited module directly.
- **Write-path and `ai-provider` decryption load not benchmarked:** `ProviderRouter.resolve()` only runs on LLM calls with a 5 s TTL cache, and write paths decrypt 1 row per request (`~33 ms` → `~0.01 ms`).
- **Idle timeout > 24 s remains unverified:** Separate infrastructure question outside BDR-002.
- **Unresolved owner decisions:**
  1. Confirm **Option A** (bounded `Map` inside `src/lib/crypto.ts`, 1 file) vs **Option B** (instance-scoped `Buffer` on `PgStore` / `ProviderRouter` / `ProviderService`, zero module state, 3–4 files).
  2. Decide whether to schedule the separate **query projection** follow-up (`listConversationSummaries()` omitting `tms_api_key`) after BDR-002 lands.
  3. Decide whether to leave `GET /api/health` querying `ai_runtime_settings` under default `LLM_PROVIDER=nvidia` or handle it in a separate ticket.

---

## 13. Implementation & Verification Results (2026-12-26)

### 13.1 Actual Change (Option A, 1 file)
`src/lib/crypto.ts` only: added `createHash` import, `MAX_DERIVED_KEYS = 16`, module-private `derivedKeyCache = new Map<string, Buffer>()`, and memoization inside `deriveKey()`:
- `cacheKey = SHA-256(context + '\0' + secret)` (hex digest; raw `APP_SECRET` is not used as a JS map key).
- Cache hit returns `Buffer.from(cached)` — a defensive copy, so no caller can mutate cached key material.
- Cache miss derives via `scryptSync(secret, salt, 32)`, FIFO-evicts the oldest entry when `size >= 16`, stores `Buffer.from(key)`, and returns the freshly derived `key` (not the cached reference).
- Exported signatures remain synchronous; `enc:v1:` format, salt policy, and purpose separation unchanged; zero new dependencies, config, DB, migration or schema changes.

### 13.2 Encryption & Security Verification — 13/13 PASS
Executed against the **actual compiled `dist/lib/crypto.js`** with `scryptSync` / `createCipheriv` / `createDecipheriv` instrumented via the CJS crypto object before dynamic import; no plaintext credentials logged.

| Check | Result |
|---|---|
| Pre-change ciphertext decryption (`tms` and `ai-provider`, baseline-generated `enc:v1:`) | PASS |
| New encrypt/decrypt round trips (`tms` and `ai-provider`), 12B IV / 16B GCM tag / `enc:v1:` prefix | PASS |
| Cross-context isolation (both directions throw GCM auth error) | PASS |
| Tampered IV, tag and ciphertext | PASS 3/3 rejected |
| Missing `APP_SECRET` (exact error `'Encrypted value present but APP_SECRET is not configured'`) and wrong secret | PASS |
| Plaintext pass-through / empty-secret encrypt | PASS |
| Key reuse: 40 calls with same secret/context after warm → 0 new derivations | PASS |
| Two contexts with same secret → 2 distinct derivations | PASS |
| Cached Buffer mutation protection: zeroing the key Buffer handed to `createDecipheriv` fails that live call but leaves the cached key intact (subsequent decrypt succeeds) | PASS |
| FIFO bound: within-16 hits; 17th distinct `(context, secret)` evicts oldest and re-derives on reuse | PASS |
| Live Neon ciphertext compatibility: all **78/78** `enc:v1:` rows decrypted; SHA-256 of decrypted set identical to independent pre-change baseline (`f86e2a9cf019b331…`) | PASS |

### 13.3 Performance Benchmark — Actual Compiled Application
Scratch harness (outside the repository) started the **real `dist/` Express runtime** via `buildRuntime(loadConfig())` on an ephemeral loopback port, with exact `.env`, `LLM_PROVIDER=nvidia`, `APP_SECRET` set, real Neon `neondb`, 78/78 encrypted rows, Node `v24.12.0`, `pg` `8.23.1`. `PgStore.prototype.fromRow` was wrapped only for timing (no decryption substitution); `scryptSync` was counted via CJS instrumentation; event-loop delay via `perf_hooks.monitorEventLoopDelay`. Suite A used a **compiled baseline `dist/` copy** with the exact pre-change `crypto.js`; Suite B used the **actual modified `dist/`**. Both runs used identical workloads, dataset and connection settings.

**Derivation count:** `2,504` → **`0`** across all benchmark suites (1 cold derivation per process for `'tms'` during warm-up `listConversations({})`; `scryptSync` CPU `~20,922 ms` → `0 ms` in the conversations suite). SHA-256 of all 78 decrypted credentials matched across Suite A and Suite B.

| Workload | Metric | Suite A (baseline compiled `dist/`) | Suite B (actual modified `dist/`) |
|---|---|---|---|
| `GET /api/conversations/:id` (`n=8`) | HTTP median / p95 | 916.2 / 2502.4 ms | 757.2 / 1834.2 ms |
| | `fromRow` median / p95 | 33.2 / 37.1 ms | **0.1 / 0.2 ms** |
| | `scrypt` derivations | 8 | 0 |
| | Event-loop max | 52.2 ms | 21.6 ms |
| `GET /api/conversations` (`n=8`) | HTTP median / p95 | **7045.0 / 10016.7 ms** | **2574.2 / 3842.1 ms** |
| | `fromRow` median / p95 (total, 624 rows) | 33.0 / 37.8 ms (20,922.4 ms) | **0.0 / 0.1 ms (16.7 ms)** |
| | `scrypt` derivations | 624 | 0 |
| | Event-loop p95 / max | 16.2 / 2686.5 ms | 16.1 / 30.1 ms |
| `GET /api/metrics` (`n=8`) | HTTP median / p95 | **3798.9 / 4430.8 ms** | **2411.0 / 3281.3 ms** |
| | `fromRow` median / p95 (624 rows) | 33.1 / 37.2 ms (20,889.8 ms) | **0.0 / 0.0 ms (10.7 ms)** |
| | `scrypt` derivations | 624 | 0 |
| | Event-loop p95 / max | 16.2 / 2669.7 ms | 16.1 / 19.2 ms |
| `GET /api/shipments` (`n=6`) | HTTP median / p95 | **3705.5 / 4196.7 ms** | **1529.9 / 2292.4 ms** |
| | `fromRow` median / p95 (468 rows) | 33.3 / 37.4 ms (15,742.0 ms) | **0.0 / 0.0 ms (7.3 ms)** |
| | `scrypt` derivations | 468 | 0 |
| | Event-loop p95 / max | 16.1 / 2692.7 ms | 16.2 / 16.5 ms |
| Ops Console burst (`metrics` + `convs` + `health@+50ms`, `n=5`) | Wall median / p95 | **6501.7 / 10806.2 ms** | **1748.3 / 2335.8 ms** |
| | `fromRow` median / p95 (780 rows) | 33.5 / 41.5 ms (26,850.1 ms) | **0.0 / 0.0 ms (12.4 ms)** |
| | `scrypt` derivations | 780 | 0 |
| | Event-loop p95 / max | 16.2 / 2887.8 ms | 16.1 / 18.1 ms |

**Memory:** end RSS `85.2` → `84.2 MB`; end heap `18.0` → `18.6 MB` (negligible; only 2 × 32-byte derived keys in production).
**Pool:** baseline `connects=1, removes=1, errors=0`; modified `connects=0, removes=0, errors=0`; both `totalCount=5, idleCount=5`.

*Measurement-window caveat:* absolute HTTP medians are higher than the §8.1 recorded baseline (e.g. `GET /api/conversations` 2,881.2 ms then vs 7,045.0 ms now) because Neon RTT was elevated during this run (`SELECT 1` warm 383–589 ms; `SELECT * FROM conversations` 1,864 ms vs ~236–480 ms in §8.1). The A/B comparison above was run back-to-back under the same conditions and isolates the crypto change; the residual ~1.5–2.6 s is SQL/network RTT (untouched out-of-scope work).

### 13.4 Regression & Integration Evidence
- `npm run typecheck` — **PASS**
- `npm run build` — **PASS**
- `npm test` (Vitest) — **33 passed, 3 failed**. The 3 failures in `test/flow.test.ts` are pre-existing date-dependent simulator tests (today is Saturday 26 Dec 2026; "tomorrow" = Sunday, no delivery slot). Re-ran with a temporary Vitest config aliasing `src/lib/crypto.ts` to the pre-change compiled `crypto.js`: **identical 3 failures (33/36)**, confirming no crypto regression.
- `npm run checks` — aborts at `scripts/checks.ts:146` (`lost response reconciled, single booking`) on the same date-dependent Sunday slot assertion; re-ran with pre-change `src/lib/crypto.ts` temporarily restored: **identical failure at line 146**. A date-adjusted temporary copy of `checks.ts` (outside the repo) passed 41 checks through **`P14 credential encryption: AEAD round-trip + purpose separation`** before hitting another pre-existing date-dependent assertion at line 676 (mock-model confirm message).
- `npm run eval` — **300/300 (100%) PASS** (en 94, hi 69, hinglish 88, ta 49). Generated `docs/eval-results.md` was restored to its committed contents (timestamp/rescued-count only) and excluded from the implementation commit.
- `scripts/ingestion-lifecycle-check.mjs` — **7 passed, 0 failed**.
- `scripts/persistence-check.mjs` and `scripts/live-tms-check.mjs` — **BLOCKED (external credential)**: `TMS_API_KEY` is not configured in `.env`; live competition TMS returns `401 UNAUTHORIZED`. `scripts/multi-instance-check.mjs` likewise failed to start against the live TMS. Live DMS/Neon ciphertext compatibility was instead verified directly against the 78 encrypted Neon rows in §13.2.

### 13.5 Limitations & Out-of-Scope Items
- Cache holds at most 16 × 32-byte derived keys in process memory (2 in production: `'tms'`, `'ai-provider'`); exposure boundary equals `APP_SECRET`, which is already retained in process memory. No plaintext `tmsApiKey` or provider credential is cached.
- >16 distinct `(context, secret)` pairs trigger FIFO eviction and harmless re-derivation (production uses 2).
- Live competition TMS integration checks (`persistence-check.mjs`, `live-tms-check.mjs`, `multi-instance-check.mjs`) remain unexecuted until a valid `TMS_API_KEY` is supplied.
- Pre-existing date-dependent failures in `npm test` (3) and `npm run checks` (1+ on date-adjusted copy) were not modified (strict scope boundary).
- Explicitly **not implemented** (separate/deferred): `tms_api_key` query projection, `GET /api/health` optimisation, Docker, polling, UI and other refactoring.

### 13.6 Final Status
**IMPLEMENTED — VERIFIED (WITH DOCUMENTED LIMITATIONS).** Option A is live in `src/lib/crypto.ts`; `enc:v1` compatibility and security checks pass; actual compiled-app benchmark confirms elimination of per-row `scryptSync` blocking with identical decrypted output; no regressions attributable to this change were observed.
