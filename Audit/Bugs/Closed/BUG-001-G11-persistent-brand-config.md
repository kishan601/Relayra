# BUG-001-G11 — Persistent Brand Configuration (CLOSED)

Severity: Low (P3). Root cause: brand config came only from `BRAND_CONFIG_JSON` loaded at module import,
requiring a restart and lacking a management UI.

## Design and migration strategy
- New table `brand_configs(name PK, tone, languages jsonb, allowed_actions jsonb, enabled, created_at, updated_at)`
  plus migration `drizzle/0003_spicy_living_lightning.sql` (applied to Neon; uses `CREATE TABLE IF NOT EXISTS`
  for all three tables introduced since 0002 so it is idempotent).
- `BrandConfigService` (`src/services/brand-config.ts`) is the source of truth with a 5 s TTL snapshot cache
  (`AI_PROVIDER_CACHE_TTL_MS`-style propagation; writes invalidate locally, other instances adopt within TTL,
  no restart). `ConversationService` resolves brand config through it for tone, language and action checks.
- **Migration / precedence:** on first boot with an empty table, valid `BRAND_CONFIG_JSON` entries are seeded
  as persistent rows (existing config preserved, no destructive drop). Env config remains fallback/rollback.
  Persistent rows take precedence; invalid env entries are dropped with warnings; disabled brands permit only
  the legal `OPT_OUT` action.
- Security: `/api/admin/brands` CRUD fail-closed behind `OPS_API_TOKEN` (503 without config, 401 wrong token),
  Zod `.strict()` validation (unknown fields rejected), duplicate names → 409, no credentials stored.
- UI: Settings → Brands tab (`client/src/settings/BrandSettings.tsx`) for create/edit/enable/disable/delete,
  with tone, languages and allowed-actions checkboxes and explicit persistence confirmation.

## Verification
`npm run checks` 52/52 (G11: fail-closed auth, strict validation, 409 duplicate, live no-restart propagation of
language restriction + formal tone, allowed REATTEMPT execution, disabled-safe default, persistence across a
new service instance over the same store). Browser E2E 17/17 includes Settings → Brands create + save.
Client `tsc -b`, `vite build`, server `typecheck`/`build` PASS. Commits `f393025`, `2b56321`.
**Status: CLOSED.** Limitation: brand config is application-wide (no tenant-specific brand overrides); that
matches the existing architecture where brand settings were global.
