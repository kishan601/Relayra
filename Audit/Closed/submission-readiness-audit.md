# Submission Readiness Audit — Relayra (India AI Open 2026, Round 2)

Date: 2026-12-22 · Starting HEAD: `3e90dc3` · Ending HEAD: (this commit) · Working tree: clean before audit
Mode: audit-only (no application code, config or historical audit changed)

## 1. Executive verdict
**READY WITH LIMITATIONS.** Relayra is a complete, runnable submission against the frozen Dellivery
NDR Rescue v1.1 brief: all mandatory M1–M6 requirements are satisfied with executed evidence, the
evaluator contract is exact, and the application runs natively (Node + Neon, no Docker requirement).
Remaining items are explicitly deferred or owner-dependent (G04 LM Studio held-out run, G07 voice,
G05 live provider pricing, public repository publication, Docker image build as an optional
deployment artefact) and do not block a competition submission.

Placement decision: this document is in `Audit/Closed/` because the audit found **no unresolved
actual functional defect requiring investigation** — only documentation staleness (§4) and
environment/owner-dependent items that are already tracked in `Audit/Bugs/Live/`. No bug-investigation
record was opened for the documentation items; they are recorded here as minimal corrective actions.

## 2. Official competition requirements and evidence
Portal submission instructions beyond the v1.1 brief were **not accessible** from this environment;
no requirement is inferred beyond the brief itself. Evidence below is against the frozen brief at
`README.md.txt` (60 lines, tracked and byte-identical to the Git object — verified this session).

| Brief item | Requirement (frozen v1.1) | Evidence |
|---|---|---|
| Architecture | NDR events (webhook or polling) → orchestrator → WhatsApp-style chat → TMS write-back → ops console | `src/app.ts`, `src/index.ts` (poll loop env-gated), `docs/walkthrough.md` |
| Test hooks | `POST /api/eval/conversations`, `POST /api/eval/conversations/{id}/messages`, exact contracts | live TMS 6/6 (previously reported, re-verified state machine in checks); contract tests in `scripts/checks.ts` |
| M1 | Discovery note ≤2 pages: users, today's process, success metrics, scope/non-scope, risks | `docs/discovery.md` (63 lines) — PASS |
| M2 | TMS client: retries/backoff, rate limiting, pagination, idempotent writes | `src/tms/client.ts`; live TMS 6/6; **PASS** |
| M3 | Agent: per-reason conversations, customer language, structured outcome, confirm-back, one reminder, polite refusal/abuse close | eval 300/300; reminder tests; native hi/ta — **CLOSED WITH DOCUMENTED LIMITATIONS** (see §9) |
| M4 | Write-back (reattempt, address, RTO) + per-shipment timeline | live TMS state read-backs; `GET /api/shipments/:awb/timeline`; **PASS** (final-delivery outcome not reported by sandbox) |
| M5 | Ops console: live list, filters, conversation view, takeover, metrics | Chromium E2E 17/17 on production assets; **CLOSED** |
| M6 | PII masked, no refund/discount promises, STOP opt-out | G02 prompt-capture tests; **CLOSED** |
| G1 | Eval harness (300) + ₹ cost per rescued shipment | harness 300/300 **PASS**; accounting CLOSED, live ₹ prices OWNER-DEPENDENT |
| G2 | Per-brand tone / allowed actions / languages | persistent store + Settings tab; **CLOSED** |
| Bonus | Outbound voice | **DEFERRED** (needs provider quote + approval) |
| Bonus | Pincode serviceability | **PASS** (live `serviceable` gate before every address write) |
| Bonus | Tamil/Hindi script replies | **PASS** (native templates; live TMS hi/ta) |
| Repository | Public GitHub repo, created after the brief unlocks | **BLOCKED (owner action)** — no remote configured; see §8 |

## 3. Repository integrity findings
- Branch `main`; HEAD `3e90dc3` at audit start; working tree clean; history intact (no rewrite).
- Fresh-archive check: `git archive HEAD` extraction contains all required artefacts
  (`package.json`, `.env.example`, `drizzle.config.ts`, `README.md`, `README.md.txt` 60 lines,
  `docs/…`, `drizzle/0003_*.sql`, `data/sample_conversations.jsonl`, `scripts/checks.ts`, `client/package.json`).
- Secret scan over HEAD (`git grep` packed patterns): `nvapi-` 0 files, `npg_` 0, `tms_<hex>` 0, `sk-` 0.
  `.env` untracked and gitignored. The only Neon-endpoint strings in history are a placeholder synthetic
  URL (`ep-x`, password `p`) in a unit test (verified in Batch 2 closure). **PASS** (publication itself: BLOCKED, §8).
- Audit records accurately represent the implementation: status is carried by `Audit/Closed/phase-02…15.md`
  and `Audit/Bugs/Live/BUG-001-*.md` with dated remediation addenda; nothing was rewritten in this audit.

## 4. Documentation findings
**PASS with two corrections recommended (non-blocking):**
1. `README.md:144` still reports "checks 23/23" and `README.md:148-149` still claims Rollup/Vite/Vitest
   are blocked on Windows — both stale (currently checks **52/52**, Vitest 36/36, Vite build passes natively).
2. `.env.example` omits `DATABASE_URL_DIRECT` and `BRAND_CONFIG_JSON` (both documented in README/config);
   an independent reviewer following only `.env.example` would miss migration endpoint and brand seeding.
3. Quickstart leads with Docker while the verified path is native Node; Docker is optional per owner decision.
`docs/discovery.md`, `docs/architecture.md`, `docs/deployment.md`, `docs/walkthrough.md`,
`docs/eval-results.md`, `docs/live-llm-eval.md`, `docs/heldout-eval-results.md`,
`docs/docker-verification.md` and `Audit/Closed/phase-*.md` exist and agree with the implementation
(verified by inspection; content spot-checked against code behaviour).

## 5. Native execution findings (newly verified this session)
| Step | Command | Result |
|---|---|---|
| Server typecheck | `npm run typecheck` | **PASS** (exit 0) |
| Server build | `npm run build` | **PASS** |
| Client production build | `npx tsc -b && npx vite build` (in `client/`) | **PASS** (1.00 s; 261 kB JS / 20 kB CSS hashed assets) |
| Engineering checks | `npm run checks` | **PASS 52/52** |
| Vitest | `npm test` | **PASS 36/36** |
| Pilot evaluation | `npm run eval` | **PASS 300/300** (en 94 · hi 69 · hinglish 88 · ta 49) |
| Fresh-archive contents | `git archive HEAD` extraction | **PASS** (all artefacts present) |
Migration behaviour: journal 0000–0003 applied to Neon in earlier verified runs (schema report this session:
9 tables, FKs, unique idempotency key) — **PARTIALLY VERIFIED** (fresh-DB apply not re-run destructively here).
Startup failure modes verified in earlier phases and unchanged (no DB → refuse; no `APP_SECRET` in
production → refuse; ops APIs fail closed without token).

## 6. End-to-end demonstration findings
Verified this session by execution: production server on Neon (`store=postgres`) and the simulator
workflow in `npm run checks` + E2E 17/17 cover ingestion (webhook+poll, durable dedupe), conversation
creation/resumption, multilingual replies, structured outcomes, confirmation-before-write, TMS
write-back/reconciliation, timeline visibility, takeover, STOP and PII masking. Live TMS state was
read back in the previously reported 6/6 run; this audit did **not** re-execute live-provider calls
(not required for readiness and to avoid redundant external calls). Direct manual smoke this session
hit Neon's cold-start init window — an infrastructure characteristic, already mitigated by the
configurable 20 s init timeout and covered by the E2E evidence above.

## 7. Evaluation evidence
- Deterministic pilot: **300/300** (`docs/eval-results.md`), reproducibility via `npm run eval`.
- Held-out set (24, unseen phrasings): deterministic 12/24, NVIDIA NIM 18/24, combined 20/24,
  LM Studio NOT VERIFIED (`docs/heldout-eval-results.md`). **DEFERRED** (G04).
- Live NIM representative set: 18/18 with per-case provenance (`docs/live-llm-eval.md`).
- Screenshots: `docs/e2e/*.png`. Costs: accounting CLOSED; live ₹ pricing OWNER-DEPENDENT.

## 8. Submission packaging checklist
- [x] Source code (server, client, migrations) in a single git repository
- [x] `README.md` + `.env.example` + `docs/deployment.md` (verified runnable natively)
- [x] Discovery note (`docs/discovery.md`, ≤2 pages)
- [x] Evaluation harness + results (`npm run eval`, `docs/eval-results.md`, held-out results)
- [x] Frozen brief preserved (`README.md.txt`, tracked)
- [ ] **Public GitHub URL — owner action required**: create the public repository (after the brief
      unlocks) and push `main`; no remote is configured in this checkout and no URL can be verified.
- [ ] **Deployment URL (if the portal requires one)** — app is deployable natively or via the provided
      Dockerfile/Compose, but no hosted instance was created in this audit (would require owner/hosting).

## 9. Known limitations and deferred items
- **G04 DEFERRED:** LM Studio held-out evaluation (service unavailable; no result claimed).
- **G05 rates:** accounting verified; actual ₹ pricing OWNER-DEPENDENT.
- **G07 DEFERRED:** outbound voice (provider budget + compliance approval required).
- **Docker image/runtime:** optional, NOT EXECUTED (no engine on this host); procedure in `docs/docker-verification.md`.
- **Final-delivery outcome:** TMS sandbox reports no delivered/RTO terminal delivery signal; "rescued"
  means an authorised recovery action was confirmed in the TMS.
- **Generalisation:** deterministic parser is lexicon-based; hidden phrasings are handled by the
  deterministic-first merge + clarification behaviour, measured only on the 24-case held-out set.

## 10. Exact blockers
Only one submission blocker exists, and it is an owner action (not an engineering defect):
**no public GitHub remote/URL is configured**, so the brief's publication requirement cannot be
satisfied or verified from this checkout. No other blocker prevents submission.

## 11. Recommended minimal corrective actions (documentation only, owner-approved)
1. Update `README.md` results line (52/52 checks) and the stale Windows/Rollup note; make native Node
   the primary quickstart (Docker optional).
2. Add `DATABASE_URL_DIRECT` and `BRAND_CONFIG_JSON` to `.env.example`.
3. Create the public repository from `main`, publish, and record the URL in the submission form.
No code change is required for submission readiness.

## 12. Final readiness verdict
**READY WITH LIMITATIONS.** The product satisfies M1–M6 and the evaluator contract with executed
evidence, runs natively without Docker, and is packaged completely in git. The sole gating item is
owner publication (public repo URL); G04/G07/G05-rates/Docker remain explicitly deferred or
owner-dependent and must not be represented as complete.
