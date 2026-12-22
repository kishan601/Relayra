# Architecture Audit

## Structure
Modular monolith confirmed: `src/app.ts` (HTTP wiring only) → `services/conversations.ts`
(orchestration, validation, ledger, timeline) → `tms/*` (provider interface + competition
client + simulator) and `llm/*` (provider interface + NVIDIA + deterministic + reasoning
merge) → `store/*` (interface + memory + Postgres/Drizzle). Dependency direction is
inward (services depend on interfaces, not concrete transports). `src/config.ts`
centralises environment; `src/config/brands.ts` holds per-brand policy.

## Observed quality
- Strict TypeScript (`strict: true`); no `TODO/FIXME/HACK` markers; no dead modules found.
- Route handlers are thin (`wrap(fn)` + Zod); no business logic in React; no TMS calls
  outside the provider layer; no model calls inside routes.
- Swallowed catches (7) are all deliberate best-effort reads (cache/shipment snapshot) or
  override parsing; none hide a write result.
- `any` usage limited to JSON boundary parsing (`nvidia.ts`, `pg.ts` row mappers, `client.ts` response bodies).

## Weaknesses found
1. **Orchestrator size**: `services/conversations.ts` (~650 lines) mixes conversation policy,
   execution, reminders, takeover and metrics. Acceptable for a 5-day build; splitting
   execution/metrics into separate services would improve testability (P3).
2. **In-process concurrency primitives**: per-conversation lock is a `Map<string, Promise>`
   (single process only). Multi-instance deployment would race on pending execution; the
   Postgres unique idempotency key is the only cross-process guard (F-14, documented limitation).
3. **Workflow state as free-text column** (`state TEXT`) rather than an enum type; no DB CHECK
   constraint. Application-level union type enforces it (P3).
4. **Language-resolution logic in the orchestrator was convoluted** and could override script
   detection with an LLM label (F-04, remediated by extracting `resolveLanguage`).
5. `Store` filter interface declares `status`/`resolution` fields that implementations ignore (dead
   fields, P3).

No redesign was performed; only defects were fixed.
