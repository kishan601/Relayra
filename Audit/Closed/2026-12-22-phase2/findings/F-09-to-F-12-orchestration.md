# F-09 … F-12 — Orchestration and API polish (Medium/Low)

- **F-09 (P2):** when a pending operation had already `SUCCEEDED` (e.g. confirmed before a restart) the early return did not update local state or tailor the reply. Fixed: pending cleared, state set to `RESOLVED`/`RTO_CONFIRMED`, reply matches the action type.
- **F-10 (P2):** `invalidPinAttempts` was incremented but no consumer existed (`TOO_MANY_INVALID` state unused) → customers could loop forever on bad pincodes. Fixed: after 3 invalid/underserviceable pincodes the case is handed to a human.
- **F-11 (P2):** calling the reminder endpoint on an already `UNRESPONSIVE` case appended another `HANDED_TO_OPS` timeline entry. Fixed: idempotent return.
- **F-12 (P3):** unknown `/api/*` routes returned Express' non-JSON 404. Fixed: JSON 404 middleware.
- **Evidence:** code inspection; regressions "F-11 reminder/handoff idempotent" and "F-12 JSON 404 for unknown API routes" PASS; F-09/F-10 covered by typecheck + flow (F-10 path exercised by the pincode-rejection scenario).
- **Status:** FIXED & VERIFIED (F-09/F-10 by code-level verification + related flows; F-11/F-12 by executed assertions).
