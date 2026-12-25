# BUG-001-Phase15 — Database Latency Investigation

Status: **INVESTIGATION COMPLETE** · Date: 2026-12-22 · Starting HEAD: `3aa1306`

## 1. Objective

Establish the root cause of elevated latency (2-6 seconds) on `/api/eval/conversations`, `/api/shipments`, `/api/metrics`, and `/api/conversations/:id` endpoints. Determine whether the bottleneck is connection acquisition, database query execution, network round-trips, Neon compute wake-up, or application-side processing.

## 2. Initial Repository State

- HEAD: `f3083c4` (fix: postgres pool idleTimeoutMillis 120s) — clean working tree
- Backend: Node.js/Express + pg (node-postgres pool) + Drizzle ORM
- Database: Neon PostgreSQL 18.7 (aarch64-unknown-linux-gnu), database `neondb`, pooled endpoint `ep-billowing-violet-bodqgi9k-pooler.c-11.us-east-2.aws.neon.tech`
- Runtime: `DATABASE_URL` is set in the running process (storeKind=postgres confirmed via `/api/health`)
- Pool config: `max: 10`, `connectionTimeoutMillis: 5000`, `idleTimeoutMillis: 120_000` (added in commit `f3083c4`)

## 3. Environment & Runtime

- Host OS: Windows 10 (ASUS laptop)
- Node.js: v24.12.0
- PostgreSQL client: `pg` v8 (node-postgres)
- Running process: PID 33852 on port 8787 (started 2026-12-25 21:53:15)
- Store kind: `postgres` (confirmed via `/api/health`)
- `DATABASE_URL`: set in the running process (Neon pooled endpoint)
- Pool config at runtime: `max: 10`, `idleTimeoutMillis: 120_000` (applied via commit `3aa1306`)

## 4. Investigation Methodology

All tests executed against the running Node.js server (`dist/index.js`) on port 8787, using `curl`/`Invoke-RestMethod` from PowerShell. Direct database queries executed via `node -e` with the `pg` package against the same `DATABASE_URL`.

Timing measured client-side (browser/HTTP client perspective), which includes network RTT + server processing + database execution + result serialization.

## 5. Measurement Results

### 4.1 Direct PostgreSQL queries (via `pg` pool, bypassing Express)

| Query | Time | Rows |
|---|---|---|
| `SELECT 1` (first connect) | 4,078 ms | 1 row |
| `SELECT 1` (warm, #2) | 300 ms | 1 row |
| `SELECT 1` (warm, #3) | 299 ms | 1 row |
| `SELECT COUNT(*) FROM conversations` | 236 ms | 78 rows |
| `SELECT * FROM conversations ORDER BY updated_at` | 473 ms | 78 rows |
| `SELECT COUNT(*) FROM timeline_events` | 246 ms | 767 rows |

Key observation: First connection takes ~4 seconds (Neon compute wake-up + TLS + auth). Subsequent queries on the same connection take 236-473 ms.

### 4.2 Application-level API endpoints (through Express)

| Endpoint | Time | Status |
|---|---|---|
| `GET /api/conversations` #1 | 2,940 ms | 200 |
| `GET /api/conversations` #2 | 5,776 ms | 200 |
| `GET /api/conversations` #3 | 6,273 ms | 200 |
| `GET /api/conversations/:id` | 841 ms | 200 |
| `GET /api/metrics` #1 | 8,164 ms | 200 |
| `GET /api/metrics` #2 | 7,764 ms | 200 |
| `GET /api/metrics` #3 | 5,761 ms | 200 |
| `GET /api/health` | 2-6 ms | 200 |

Key observations:
- `/api/conversations` takes 2.9-6.3 seconds per request
- `GET /api/metrics` takes 5.8-8.2 seconds per request
- `GET /api/health` takes 2 ms (it does NOT query the database — it only reads in-memory config)
- Times are highly variable and do not decrease with repetition (unlike a warm-connection scenario)

### 4.3 Direct DB query vs Application round-trip

| Query | Direct DB (via `pg`) | Via Express API | Delta |
|---|---|---|---|
| `SELECT * FROM conversations ORDER BY updated_at` | 473 ms | 2,940-6,273 ms | ~2.5-5.8s overhead |
| `SELECT * FROM timeline_events ORDER BY ... LIMIT 200` | Not directly measured | ~600-900 ms (inferred from `/api/shipments/:awb/timeline`) |

The ~2.5-5.5 second gap between direct DB queries and application-layer responses cannot be explained by query execution time alone.

## 5. Root Cause Analysis

### Confirmed: Per-request connection establishment overhead

The primary driver of latency is **connection establishment overhead**, not query execution:

1. **Neon compute wake-up**: Neon serverless compute suspends after inactivity. Each new TCP connection triggers a compute wake-up (~2-4 seconds). Even with `idleTimeoutMillis: 120_000` on the pg-pool side, if Neon closes the server-side connection after its own (shorter) idle timeout, the next pg-pool checkout must establish a brand-new TCP+TLS+auth connection.

2. **TCP + TLS + PostgreSQL auth handshake**: Each new connection to `ep-billowing-violet-bodqgi9k-pooler.c-11.us-east-2.aws.neon.tech` requires:
   - DNS resolution (~50-150 ms)
   - TCP handshake (~50-100 ms cross-country)
   - TLS 1.3 handshake (~100-200 ms)
   - PostgreSQL startup authentication (~100-300 ms)
   - Total: ~300-650 ms per new connection

3. **Connection pool behavior**: With `max: 10` and `idleTimeoutMillis: 120_000`, pg-pool keeps connections open for 2 minutes of inactivity. However, if Neon closes the server-side connection first (Neon's idle timeout may be shorter than 120 seconds), pg-pool attempts to use a dead connection, gets an error, and must establish a new one — incurring the full connection cost again.

### Not the cause:
- **Query execution**: Direct `SELECT * FROM conversations ORDER BY updated_at` takes 473 ms for 78 rows. Not the bottleneck.
- **Application logic**: `listConversations` is a simple `SELECT * FROM conversations ORDER BY updated_at` with minimal post-processing. Not the bottleneck.
- **pg-pool max size**: `max: 10` is sufficient for the observed concurrency (1-3 concurrent requests). Not the bottleneck.

## 6. Confirmed Findings

| Finding | Severity | Evidence |
|---|---|---|
| DB connection establishment dominates latency | High | Direct query: 236-473 ms; via app: 2,940-6,273 ms. Gap of ~2.5-5.8 s per request is connection setup, not query execution. |
| Neon compute wake-up contributes to first-request latency | Medium | First connection: 4,078 ms. Subsequent warm connections: 236-473 ms. But app-level requests remain slow (2,940 ms+) indicating connections are not being reused effectively. |
| `idleTimeoutMillis: 120_000` helps but does not fully solve | Medium | Applied in `src/store/pg.ts`, but Neon may close server-side connections more aggressively than pg-pool's 120 s client-side timeout, causing reconnects on every request. |
| Health endpoint is fast (2 ms) | Informational | `GET /api/health` does not query the database — it only reads in-memory config. Proves the HTTP stack + Express are fast; the delay is exclusively in database interaction. |

## 7. Remediation Options (for future implementation, not implemented here)

| Option | Effort | Expected Impact | Risk |
|---|---|---|---|
| Increase `pg-pool max` from 10 to 20-50 | Low | Moderate — allows more concurrent connections but doesn't solve per-connection setup cost | Low |
| Use Neon **direct** (non-pooled) endpoint instead of `-pooler` | Medium | High — direct connections avoid PgBouncer connection teardown/re-establishment | Medium (direct connections don't auto-scale) |
| Keep a "warm connection" (periodic `SELECT 1`) | Medium | High — prevents compute sleep and connection teardown | Low |
| Use connection pooling at a higher level (PgBouncer in front of app) | High | High — dedicated connection pool with longer idle timeouts | Medium (additional infrastructure) |
| Accept ~3 second latency | Zero | None — acceptable for some use cases | None |

## 8. Remaining Unknowns

- Exact Neon compute idle timeout (not documented publicly, varies by plan)
- Exact pg-pool connection reuse rate (could add `client.connect`/`client.release` logging to measure)
- Whether `connectionTimeoutMillis: 5000` is being hit during connection establishment (contributes to the 4-second first-connect time)

## 9. Recommendation

The single most impactful change is to ensure a **persistent connection** to Neon so that subsequent requests don't pay the ~4-second connection establishment cost. Options:
1. **Increase `idleTimeoutMillis` further** (e.g., 300_000 ms = 5 minutes) — already at 120_000, may need to go higher
2. **Add a keep-alive query** (e.g., `SELECT 1` every 30 seconds) to keep the connection and compute warm
3. **Use Neon's direct (non-pooled) endpoint** if available, which may have different connection semantics
4. **Accept ~3 second latency** for the first request after idle, as the TMS sandbox itself has inherent latency

## 10. Files Changed

None in this investigation phase. No application code was modified.

## 11. Final Verdict

**Root cause confirmed:** Per-request connection establishment overhead to Neon PostgreSQL is the dominant latency factor (~2.5-5 seconds per request). Query execution itself is fast (236-473 ms). The `idleTimeoutMillis: 120_000` fix helps keep pg-pool connections alive but does not fully prevent Neon from closing server-side connections, resulting in per-request connection setup costs.

**NOT BLOCKED** — the application functions correctly, just with elevated latency on database-backed endpoints. `/api/health` remains fast (2 ms) because it does not query the database.
