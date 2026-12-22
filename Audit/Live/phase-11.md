# Phase 11 Audit — Brand Configuration Correctness

Baseline: `main` @ `f7f5c48` · Date: 2026-12-22 · Auditor: Natasha

## 1. Objective
Establish precise validation and failure semantics for `BRAND_CONFIG_JSON` and verify that brand
configuration can only restrict behaviour, never bypass system safety boundaries.

## 2. Existing behaviour
Batch 2 introduced Zod entry validation (`sanitizeOverrides`): each entry must have a `brand`; `tone`,
`languages` and `allowedActions` are enum-checked; invalid entries are dropped with a warning;
malformed JSON falls back to defaults. Unknown properties were silently ignored (Zod default).
Duplicate entries silently kept the last one.

## 3. Findings
| ID | Severity | Finding |
|---|---|---|
| P11-01 | Low | Unknown configuration properties (typos such as `langauges`) were silently ignored instead of rejected. |
| P11-02 | Informational | Duplicate brand entries resolved silently to the last entry. |
| P11-03 | Informational | Failure semantics were not documented as one coherent policy. |

## 4. Evidence
`src/config/brands.ts` inspection; the new regression matrix in `scripts/checks.ts`.

## 5. Root cause
Zod objects are non-strict by default; duplicate handling was implicit in `Map.set`; semantics were not written down.

## 6. Owner requirements vs engineering decisions
- OWNER REQUIREMENT: predictable, documented semantics; configuration must never widen safety.
- ENGINEERING DECISION (documented in code): malformed JSON → whole config ignored (defaults) with a
  warning; invalid/unknown-key entry → that entry dropped with a warning; duplicate brand → last valid
  entry wins with a warning. Configuration is never fatal because it can only restrict behaviour.

## 7. Implemented changes
`.strict()` on the override schema; duplicate warning; documented policy comment; regression matrix.

## 8. Changed files
`src/config/brands.ts`, `scripts/checks.ts`.

## 9. Commits
`ff806ba`.

## 10. Tests executed (all via `npm run checks`, memory/simulator)
| Case | Result |
|---|---|
| 1. Malformed JSON / non-array → defaults | PASS (`sanitizeOverrides` → empty) |
| 2. Unknown brand IDs → accepted as config keys, defaults apply elsewhere | PASS |
| 3. Invalid tone (`shouty`) → entry dropped | PASS |
| 4. Unsupported language (`fr`) → entry dropped | PASS |
| 5. Invalid allowed action → entry dropped | PASS |
| 6. Empty configuration → defaults | PASS |
| 7. Missing optional fields → partial entry accepted | PASS |
| 8. Unknown configuration properties → entry rejected (strict) | PASS |
| 9. Invalid override entries mixed with valid → only valid kept | PASS |
| 10. Duplicate entries → last valid wins | PASS |
| Safety: OPT_OUT cannot be disabled | PASS |
| Safety: disallowed action blocked end-to-end (no TMS write) | PASS |
| Safety: STOP and no-promise replies are not tone-decorated | PASS |
| Safety: restricted language enforced; Tamil script still detected in conversation | PASS (Phase 6 checks) |

## 11. Actual results
`All 39 checks passed` (includes the 10-case brand matrix and the safety invariants).

## 12. Limitations
- Configuration is read at module load: changes require a process restart.
- Tone only decorates confirmation/success messages (documented decision).
- No admin API to modify brand configuration at runtime (env-based only).

## 13. Unresolved risks
An operator could set the same brand twice expecting a merge; the warning and "last wins" rule mitigate confusion.

## 14. Final disposition
**COMPLETE.**
