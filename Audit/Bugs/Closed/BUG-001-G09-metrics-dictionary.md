# BUG-001-G09 — Metrics Semantics & Denominator Correctness (CLOSED)

Severity: Low (P3). Root cause: metrics counted conversations as customers and shipments; no date filter,
no documented definitions, and no shipment-level dedupe.

## Metrics dictionary (implemented in `src/services/conversations.ts` `metrics()`)
| Field | Business meaning | Numerator / calculation | Denominator | Inclusion / exclusion | Source |
|---|---|---|---|---|---|
| `totalNdrCases`, `customersContacted` | conversations opened in range (one opening message each; **not** a confirmed contact) | count of conversations in range | — | excludes nothing in range | `conversations` |
| `customersResponded` | conversations with ≥1 customer message | `lastCustomerAt != null` | — | in range | `conversations` |
| `casesResolved` | conversations with a terminal resolved state | state in `RESOLVED`/`RTO_CONFIRMED` or `resolvedAt` set | — | in range | `conversations` |
| `shipmentsRescued` | distinct conversations with a SUCCEEDED recovery operation (authorised recovery action, **not** final delivery) | distinct conversationIds | — | types REATTEMPT/ADDRESS_UPDATE/PAYMENT_MODE_PREPAID; excludes UNKNOWN/RECONCILIATION_REQUIRED | `operations` |
| `rescuePct` | conversation-level rescue rate | `shipmentsRescued` | `customersContacted` | — | derived |
| `shipmentLevel.totalShipments` | distinct tenant+AWB NDR shipments | distinct `(tmsKeyHash, awb)` | — | dedupes multiple conversations | `conversations` |
| `shipmentLevel.rescuePct` | shipment-level rescue action rate | distinct rescued shipment keys | `totalShipments` | — | derived |
| `shipmentLevel.rtoPctOfNdr` | confirmed RTO share of NDR shipments | distinct RTO shipment keys | `totalShipments` | — | derived |
| `rtoConfirmations` | conversations in `RTO_CONFIRMED` | count | — | shipment-level equivalent in `shipmentLevel.rtoConfirmed` | `conversations` |
| `avgTimeToResolveSec` | mean resolution duration | mean `(resolvedAt - createdAt)` | conversations with `resolvedAt` | excludes unresolved | `conversations` |
| `humanInterventions` | conversations touched by a human | owner set or `HUMAN_HANDOFF` | — | — | `conversations` |
| `operations` | ledger counts by status | total/succeeded/failed/unknown/reconciliationRequired | — | scoped to range conversations | `operations` |
| `estimatedLlmCostInr`, `costPerRescuedShipmentInr`, `avoidedRtoCostInr`, `estimatedNetSavingsInr` | token-based inference cost and ₹150–200 RTO range | see `definitions` in API | rescued shipments | `null` when pricing unconfigured | provider stats + config |

`from`/`to` epoch-ms query filters applied to conversation `createdAt`; invalid values → 400. Period/aggregation
boundary: all-time when unfiltered. Unknown outcomes remain in `operations.unknown` / `reconciliationRequired`
and are never counted as rescued or failed.

## Verification
`npm run checks` 52/52 including G09 assertions (definitions present, `from=bad` → 400, future range → 0,
two conversations on one tenant+AWB deduped to one shipment). Commit `36f1106`. Preserved all existing
dashboard fields and label compatibility. **Status: CLOSED.**
