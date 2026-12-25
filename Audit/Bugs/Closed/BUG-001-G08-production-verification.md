# BUG-001-G08 — Production Verification (PARTIAL / BLOCKED — remains Live)

Severity: Medium (M5/deploy). Root cause: previously Rollup native binary was blocked by Windows Application Control and Docker was absent.

Progress: on this host the restriction lifted — `npx vite build` now succeeds natively (hashed assets ~261 kB JS / 20 kB CSS), `npm test` (Vitest) now runs 36/36, and browser E2E 16/16 passed against the **real Vite production build** served by the compiled Node server (hashed asset 200, health 200 on Neon). Dockerfile/compose inspected statically.

BLOCKED: Docker image build and container startup (no Docker engine and no WSL distro installed). Not claimed as PASS. Owner/environment dependency: a Docker-capable or Linux CI host.

## Dated addendum — 2026-12-22 (Final Closure Verification)
Re-ran `npx tsc -b` + `npx vite build` in `client/` (built in 764 ms; hashed 261 kB JS / 20 kB CSS),
`npm test` (Vitest) 36/36, and browser E2E 16/16 against the real Vite production assets served by
the compiled Node server (SPA `/`, hashed `/assets/*`, `/api/*`, health, Neon store).
Docker engine, Podman and WSL distributions are still absent; no Docker Desktop installation found.
**Docker image build and container runtime remain BLOCKED.** Reproducible verification procedure
documented in `docs/docker-verification.md`. **Status: PARTIAL / BLOCKED.**

## Dated closure note — 2026-12-22 (Batch 2 Closure Addendum)
Per owner decision, Docker is not a competition requirement. Competition production verification
(Vite production build, compiled-server asset serving, SPA/API routing, browser E2E 17/17, Vitest 36/36)
is verified and this record is closed for competition purposes. Docker image/runtime verification is
optional, was not executed (no Docker engine on this host), and is tracked separately via
`docs/docker-verification.md`. See `Audit/Bugs/Live/BUG-001-batch2-closure-addendum.md` §A/G08.
