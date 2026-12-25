# BUG-001-G10 — Shipment-Wide Timeline Aggregation (CLOSED)

Severity: Low (P3). Root cause: `timeline_events` was keyed by `conversation_id`, fragmenting a shipment's
history when multiple conversations existed.

Tenant identity verified: `conversations.tmsKeyHash` is the tenant scope; AWB is unique only within a
tenant. Therefore aggregation joins `timeline_events` → `conversations` and may optionally filter by
`tmsKeyHash`.

Implementation: `Store.getShipmentTimeline(awb, {tmsKeyHash?, limit?})` in memory and Postgres; SQL uses
`JOIN conversations ... WHERE t.awb=$1 AND ($2 IS NULL OR c.tms_key_hash=$2) ORDER BY t.at, t.event,
t.conversation_id, t.id LIMIT $3` (bounded, deterministic, no event duplication). API:
`GET /api/shipments/:awb/timeline` (ops-token protected), with `limit` and `tmsKeyHash` query params,
returning `{awb, events, total}` and preserving `conversationId` provenance per event.

Verification: `npm run checks` 52/52 including G10 assertions (aggregates across 2 conversations,
deterministic timestamp ordering, `limit=2`, `limit=bad` → 400, other-tenant hash → empty). Existing
conversation-specific `GET /api/conversations/:id` timeline unchanged. Query is a single indexed join,
no N+1. Commit `36f1106`. **Status: CLOSED.**
