# BUG-001-G08 — Production Verification (PARTIAL / BLOCKED — remains Live)

Severity: Medium (M5/deploy). Root cause: previously Rollup native binary was blocked by Windows Application Control and Docker was absent.

Progress: on this host the restriction lifted — `npx vite build` now succeeds natively (hashed assets ~261 kB JS / 20 kB CSS), `npm test` (Vitest) now runs 36/36, and browser E2E 16/16 passed against the **real Vite production build** served by the compiled Node server (hashed asset 200, health 200 on Neon). Dockerfile/compose inspected statically.

BLOCKED: Docker image build and container startup (no Docker engine and no WSL distro installed). Not claimed as PASS. Owner/environment dependency: a Docker-capable or Linux CI host.
