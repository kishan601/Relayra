# F-05 — Ops/admin APIs unauthenticated (High)

- **Area:** Security
- **Defect:** `/api/conversations*`, `/api/admin/*`, `/api/metrics`, `/api/shipments` accepted anyone (takeover as any operator, operator replies, TMS polling, sandbox NDR creation).
- **Evidence:** all probes to those endpoints succeeded without credentials.
- **Root cause:** no auth layer for internal APIs in the pilot.
- **Fix:** optional shared token `OPS_API_TOKEN` enforced via `x-ops-token` on ops/admin/metrics/shipments/brands routes. `/api/eval/*` deliberately exempt to preserve the competition contract. Client stores the token locally and sends the header.
- **Regression:** checks "F-05 ops token enforced; evaluator endpoints exempt" (PASS: 401 without token, 200 with, eval start still 200).
- **Residual:** when the token is not configured, ops APIs remain open (documented; needed for the out-of-the-box demo). CORS stays open (F-15).
- **Status:** FIXED & VERIFIED (opt-in token).
