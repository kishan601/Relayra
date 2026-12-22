# Baseline Report (preserved before any audit change)

Captured 2026-12-22 before modifications. Nothing was reset, rebased, amended or squashed.

## Git
- Branch: `main`
- HEAD: `10dc44a chore: ignore tsbuildinfo`
- Commits: `db7c6b6` backend · `494b62d` frontend · `cb3fa7d` tests/eval/docs/deploy · `10dc44a` gitignore
- Working tree: clean. Ignored/untracked: `node_modules/`, `client/node_modules/`, `dist/`, `client/tsconfig.tsbuildinfo`, plus the supplied competition assets (`1797841775583-dellivery_pack_v1.1/`, `TMS Sandbox/`, `README.md.txt`).

## Inventory
- Server: `src/{app,index,runtime,config,types}.ts`, `src/{config,db,lib,llm,services,store,tms}/`
- Client: `client/src/{App.tsx,api.ts,main.tsx,index.css}` (React 19, Vite 6, Tailwind 4)
- Tests: `test/deterministic.test.ts`, `test/flow.test.ts` (Vitest)
- Verification scripts: `scripts/{checks.ts,eval-harness.ts,live-tms-check.mjs,llm-novel-check.ts}`
- Docs: `docs/{discovery,architecture,eval-results,implementation-status}.md`
- Migrations: `drizzle/0000_bent_phil_sheldon.sql` + meta
- Deploy: `Dockerfile`, `docker-compose.yml`, `.dockerignore`

## Dependencies
Node v24.12.0 · npm 11.6.2 · TypeScript 5.7 · Express 4.21 · Drizzle ORM 0.38 / drizzle-kit 0.30 ·
pg 8.13 · Zod 3.24 · Vitest 2.1 · tsx 4.19 · supertest 7. Client: React 19, Vite 6, Tailwind 4.

## Commands
`npm run typecheck` · `npm run build` · `npm test` (Vitest) · `npm run checks` ·
`npm run eval` · `npm run live-check` · `npx tsx scripts/llm-novel-check.ts` ·
client: `npx tsc -b`, `npm run build` (Vite).

## Environment limitations
- No Docker on this host.
- Windows Application Control blocks Rollup's native binary (`rollup.win32-x64-msvc.node`,
  `ERR_DLOPEN_FAILED`) → Vitest and Vite builds cannot execute natively here; they are
  Linux/CI/Docker paths. Client TS typecheck (`tsc -b`) does run.
- Local Postgres service on `127.0.0.1:55432` requires an unknown scram password.
  A separate scratch cluster started directly via `postgres.exe` on port 55433 (trust auth,
  temp dir) was used for persistence testing. `pg_ctl`-based start failed with
  `0xC0000142` (spawn/DLL-init issue), but direct start works.
- NVIDIA key present in environment; the mandated Nemotron model was initially 404
  ("Function not found for account") and later responded (transient availability) —
  see ai-model-audit.md.
- No `.env` file in the repo; credentials only in the process environment.
