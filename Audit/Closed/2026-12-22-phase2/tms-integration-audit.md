# TMS Integration Audit

## Code review (`src/tms/client.ts`, `src/tms/simulator.ts`)
| Requirement | Implementation | Verdict |
|---|---|---|
| Bearer auth | `Authorization: Bearer <key>` per request; missing key → 401 error | OK |
| Pagination | `page`/`per_page`, follows `next_page` until null (poll loop bounded at page 500) | OK |
| Rate limit (30/min/key) | Token bucket, capacity 28, 0.5 refill/s, keyed by key suffix | OK |
| Retry-After | 429 reads header, capped 15 s, retried | OK |
| Exponential backoff + jitter | `300ms·2^n` capped 4 s + random 0–250 ms for 429/5xx/network | OK |
| Bounded retries | writes 3 attempts, reads 5 | OK |
| Idempotency-Key | stable per logical operation, generated before first attempt and persisted in the ledger | OK |
| Lost response | ambiguous (timeout/network/5xx/429 on write) → op UNKNOWN → re-read shipment, compare expected post-state, retry with same key only if not applied | OK |
| Reconciliation | `matchesExpected` compares next_attempt/address/pincode/payment/status/opts | OK |
| Error classification | 401/404/422 surfaced; 429/5xx retried; timeouts ambiguous | OK |
| Timeouts | AbortController, 10 s default | OK |
| Request validation | date window/slot and pincode serviceability validated before write | OK |

## Live verification (real competition TMS)
- 6/6 scenario script passed end-to-end through `/api/eval/*`, with shipment state read back directly.
- Persistence check (real TMS + Postgres): pending action survived a process restart, then a single
  confirmation produced exactly **one** `REATTEMPT_SCHEDULED` timeline entry; a duplicate confirm
  after restart did not create a second booking.
- Probes confirmed: bad AWB → 404; bad key → 401; invalid date/slot/pin → 422; same Idempotency-Key
  reattempt is deduplicated by the TMS.

## Weaknesses
- 429 on a write is treated as ambiguous (conservative). Safe (reconcile first) but may add an
  extra shipment read; no duplication risk.
- Remaining UNKNOWN cannot be distinguished when the TMS read itself keeps failing: the operation
  is left `RECONCILIATION_REQUIRED` and the customer is told we are verifying (never false success/failure).
- Cross-process duplicate execution relies on the TMS idempotency key + DB unique constraint (F-14).
