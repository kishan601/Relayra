# Phase 14 Audit — AI Provider Management & Runtime Independence (P14-A)

Status: **P14-A COMPLETE WITH LIMITATIONS · P14-B NOT STARTED** · Date: 2026-12-22 · Auditor: Natasha
Baseline: `main` @ `d286f10`, clean tree. History preserved (no reset/rebase/amend).

## 1. Objective and owner requirements
Give Relayra a second, independently controllable inference provider (LM Studio) and a
provider-neutral architecture, without removing NVIDIA NIM and without changing business logic,
evaluator contracts or TMS safety. P14-B (Settings → AI Providers UI) is explicitly a later phase.

OWNER REQUIREMENTS: provider independence; manual switching (no automatic failover); NVIDIA remains
selectable; Postgres is the persistent source of truth; P14-B must reuse the same storage; fail-closed
admin APIs; SSRF protection; credential encryption; no temporary configuration architecture.
ENGINEERING RECOMMENDATIONS: one OpenAI-compatible adapter with capability flags; TTL-based
multi-instance propagation; lease/claim unchanged.
AGENT CHOICES: profile tables `ai_provider_profiles` / `ai_runtime_settings`; 5 s provider cache TTL;
credential replacement only when explicitly supplied.

## 2. Existing behaviour
`src/llm/nvidia.ts` held both the `LlmProvider` interface and the only implementation; configuration
was environment-only; no profile persistence, no switching, no diagnostics; the orchestrator already
consumed `ReasoningService` rather than the NVIDIA class.

## 3. Findings
| ID | Severity | Finding | Root cause | Action |
|---|---|---|---|---|
| P14-01 | High | Inference layer was provider-coupled (types + factory + naming inside `nvidia.ts`; `LLM_PROVIDER` typed to NVIDIA values) | Single-provider design | Fixed |
| P14-02 | High | Provider-management endpoints would have been exposed without authentication | Ops auth was optional globally | Fixed (fail-closed: 503 without `OPS_API_TOKEN`, 401 on mismatch) |
| P14-03 | High | SSRF bypass: IPv4-mapped IPv6 metadata address `::ffff:169.254.169.254` (normalised by Node to `::ffff:a9fe:a9fe`) was not recognised | IPv4-mapped handling only matched dotted form | Fixed (full IPv6 expansion + mapped extraction) |
| P14-04 | High | Provider API credentials had no at-rest protection or key separation | No provider storage existed | Fixed (AES-256-GCM, purpose-separated KDF) |
| P14-05 | Medium | No lifecycle rules for active profiles / failed tests / model changes | No management layer | Fixed (409/422 semantics) |
| P14-06 | Medium | Multi-instance provider switching had no defined propagation | Provider built once at startup | Fixed (DB row + TTL router, no restart) |
| P14-07 | Medium | Endpoint URLs configurable without validation (arbitrary internal targets) | No validation | Fixed (DNS/IP checks, redirects disabled) |
| P14-08 | Informational | LM Studio 4B model mislabels a Tamil intent (`GREETING` for "நாளை காலை வாருங்கள்") while extracting day/slot/language correctly; in the default merge the deterministic parser supplies the correct intent | Lightweight model capability | Accepted (documented) |
| P14-09 | Informational | Streaming and tool calling are not implemented anywhere; capability flags declare them unsupported rather than assuming parity | Existing interface is request/response | Documented |
| P14-10 | Informational | No P14-B Settings UI yet (dedicated page is an explicit non-negotiable for P14-B) | Phase split | Pending |

## 4. Owner requirements vs engineering decisions
See §1. No recommendation was presented as a competition requirement. No automatic failover was added.

## 5. Implemented changes
- `src/llm/provider.ts`: neutral `LlmProvider`, `LlmStats`, `LlmRaw`, `MockLlmProvider`, capability type.
- `src/llm/openai-compatible.ts`: generic adapter (optional key, extra headers, `redirect: 'error'`,
  model listing, `ping()`, `inferenceProbe()`, provenance, Zod + repair, breaker).
- `src/llm/nvidia.ts`: NVIDIA profile (backward-compatible class); `src/llm/lmstudio.ts`: LM Studio profile.
- `src/llm/registry.py`→`.ts`: input schema, capabilities, provider factory, public redaction.
- `src/llm/provider-store.ts`: CRUD, encrypted credentials, SSRF validation, diagnostics, activation rules.
- `src/llm/router.ts`: active-profile resolution with TTL + `updatedAt` key, aggregate stats; no failover.
- `src/lib/net.ts`: SSRF validation (IPv4/IPv6/mapped, metadata, allow-list, scheme/userinfo).
- `src/lib/crypto.ts`: purpose-separated key derivation (TMS context unchanged).
- `src/store/{store,pg}.ts`, `src/db/schema.ts`, migration `0003`: profile + runtime settings tables.
- `src/config.ts`, `src/runtime.ts`, `src/app.ts`, `.env.example`: config, wiring, fail-closed admin API,
  health description (no secrets).

## 6. Changed files
`src/llm/{provider,openai-compatible,nvidia,lmstudio,registry,provider-store,router}.ts`,
`src/lib/{net,crypto}.ts`, `src/{types,config,runtime,app}.ts`,
`src/store/{store,pg}.ts`, `src/db/schema.ts`, `drizzle/0003_*.sql`, `.env.example`,
`scripts/{checks,lmstudio-check}.ts`, `scripts/persistence-check.mjs`, `docs/eval-results.md`,
`docs/e2e/*.png`.

## 7. Commits
`f1280a8` (implementation) · `827a969` (tests) · `e644fa3` (refreshed evidence).

## 8. Tests executed and results
| Test | Environment | Result |
|---|---|---|
| Provider/SSRF/key-separation/lifecycle/mock-inference checks | In-process, mock HTTP provider | **PASS 43/43** |
| LM Studio live check (`scripts/lmstudio-check.ts`) | **Actual LM Studio** `http://127.0.0.1:1234/v1`, model `qwen/qwen3-vl-4b` | **12/13** (Tamil intent label; see P14-08) |
| Provider-profile persistence + encrypted credential at rest | **Actual Neon** | **PASS 20/20** overall persistence |
| Deterministic evaluation | Simulator | **PASS 300/300** |
| Browser E2E | Chromium | **PASS 11/11** |
| Live competition TMS | Actual TMS | **PASS 6/6** |
| Client/server TypeScript + build | Static | PASS |

What these prove: LM Studio works end-to-end through the real adapter and pipeline; profiles persist
in Neon with encrypted credentials; NVIDIA remains selectable; a dead provider degrades to the
deterministic parser without any TMS write. What they do not prove: multi-process switching
propagation was verified across two router instances sharing the store (not two OS processes),
model quality generalisation, or P14-B UI behaviour.

## 9. Multi-instance synchronisation
Active provider/model is a single Postgres row; each instance caches for `AI_PROVIDER_CACHE_TTL_MS`
(5 s) keyed on `profileId:model:updatedAt`, so a change is picked up on the next request after the
row changes (immediately when `updatedAt` differs, at most TTL later otherwise). No restart, no
callback, pooler-safe. Verified in-process with two independent routers over the same store.

## 10. Limitations
- P14-B Settings UI not implemented; configuration is currently via the authenticated admin API.
- Multi-process provider switching not executed (router logic verified across two router instances).
- DNS rebinding not fully eliminated (validation per TTL + redirects disabled + allow-list).
- Lease/advisory limitations from earlier phases unchanged.
- LM Studio model quality varies by loaded model; capability flags are declarations, not guarantees.

## 11. Unresolved risks
Lightweight local models may misclassify intents (mitigated by deterministic-first merging and
clarifying questions, never by executing speculative actions). Provider credentials in the database
depend on `APP_SECRET` secrecy and stability.

## 12. Final disposition
**P14-A: COMPLETE WITH LIMITATIONS.** P14 overall remains **IN PROGRESS** (P14-B pending), so this
document stays in `Audit/Live/` until P14-B is delivered and verified.
