# Docker Verification Procedure (NOT EXECUTED on this host)

This host has no Docker engine, no Podman and no WSL distribution, so the Docker image build and
container startup are explicitly **BLOCKED** — not claimed as passed. Run the following on a
Docker-capable machine (Linux CI or a workstation with Docker Desktop).

## Prerequisites
- Docker Engine ≥ 24 (or Docker Desktop) and the Compose plugin.
- A `.env` file with `NVIDIA_API_KEY`, `APP_SECRET`, and optionally `OPS_API_TOKEN`, `TMS_API_KEY`.
- The container must reach a PostgreSQL instance (the compose file provides Postgres 16).

## Build and verify
```bash
# from the repository root
cp .env.example .env   # fill in secrets; never commit .env
docker compose build
docker compose up -d db
docker compose run --rm app sh -c "npx drizzle-kit migrate"
docker compose up -d app

# health and static asset checks
curl -fsS http://localhost:8787/api/health
curl -fsSI http://localhost:8787/ | head -n 5
curl -fsS http://localhost:8787/api/metrics

# graceful shutdown
docker compose stop app
docker compose down
```

## What this verifies
- Multi-stage build (server `tsc`, client `vite build`) succeeds and `npm ci --omit=dev` works.
- Compiled Node serves the built Vite assets (`/`, hashed `/assets/*`), SPA fallback and `/api/*`.
- Drizzle migrations apply against PostgreSQL 16 inside the Compose network.
- `/api/health` reports `storeKind=postgres`, `tmsKind=competition`.
- `APP_SECRET`, `ALLOW_MEMORY_STORE=false`, `OPS_API_TOKEN` and `DATABASE_URL` are honoured.

## Dockerfile / Compose review performed on this host (static only)
- `Dockerfile` stages: `node:22-alpine` server-build (`npm ci`, `tsc -p tsconfig.build.json`),
  client-build (`npm ci`, `vite build`), runtime (`npm ci --omit=dev`, `dist/`, `client/dist/`,
  `drizzle/`, `data/`, `EXPOSE 8787`, `CMD node dist/index.js`).
- `docker-compose.yml`: app depends on `db` healthcheck, sets `DATABASE_URL`, `APP_SECRET`,
  `NVIDIA_API_KEY`, `TMS_API_KEY`, `OPS_API_TOKEN`, `ENABLE_EVAL_API=true`, `ALLOW_MEMORY_STORE` defaults
  to not set (fail-safe in production), Postgres 16 volume + healthcheck.
- `.dockerignore` excludes `node_modules`, `dist`, `.env`, competition assets and local scratch data.
`client/dist` verified natively; the container image itself was not built here.
