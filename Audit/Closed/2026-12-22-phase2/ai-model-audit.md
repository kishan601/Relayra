# AI Model Audit

## Configuration
- Provider: NVIDIA NIM, OpenAI-compatible `POST {NVIDIA_BASE_URL}/chat/completions`.
- Primary model: `nvidia/nemotron-3-ultra-550b-a55b` (mandated identifier, unchanged, default).
- Fallback model: `NVIDIA_FALLBACK_MODEL` (default `qwen/qwen4-35b-a3b`).
- Final fallback: deterministic multilingual parser (`src/llm/deterministic.ts`).
- Reasoning merge: high-confidence deterministic results win; the LLM is consulted for
  ambiguous messages; **STOP is decided before any model call**; all model output is
  Zod-validated with one bounded repair attempt.

## Entitlement investigation (required item)
| Question | Evidence | Conclusion |
|---|---|---|
| Is the mandated model configured correctly? | identifier exactly as specified, sent to `/chat/completions` | Yes |
| Nature of the earlier 404 | `{"status":404,"title":"Not Found","detail":"Function '8c5526a6…' not found for account 'ewdCbovxk…'"}` on repeated calls, while `GET /v1/models` lists it | Account/entitlement-level routing, not a wrong identifier (same id now succeeds) |
| Is it available now? | 3 consecutive direct calls returned `model=nvidia/nemotron-3-ultra-550b-a55b` with content | Yes, intermittently available |
| Is fallback implemented? | `nvidia.ts` on 404 sets `primaryUnavailable` and calls fallback model | Yes |
| Is fallback activation observable? | `stats.primaryUnavailable`, `stats.fallbackModelUsed` exposed in `/api/metrics.llm` | Partially — flags only, no per-response model |
| Can primary vs fallback success be distinguished? | No per-call model recorded | **No → F-07** |
| Can a fallback response be misreported as primary? | Since provenance is not recorded, the *source* is indistinguishable; `source` in interpretations only says `llm` | **Yes, weakly → F-07** |
| Circuit breaker recovery | `primaryUnavailable` latches for the process lifetime | **No recovery → F-08** |

## Reasoning-model behaviour (important)
`nvidia/nemotron-3-ultra-550b-a55b` is a reasoning model: responses include
`message.reasoning_content` alongside `content`, and reasoning tokens count toward
`completion_tokens`. With `max_tokens=30` the response had **empty `content`** (18–30 reasoning
tokens). The provider currently treats empty content as failure (`return null`) without the repair
attempt (F-07). At `max_tokens=1200` (the app's setting) content was returned correctly.

## Multilingual behaviour
- Script-based detection: Devanagari → hi, Tamil → ta, Roman → hinglish via a Hinglish lexicon,
  else en.
- Deterministic parser handles EN/HI/Hinglish/TA for dates, slots, address+landmark+pincode,
  prepaid, refusal, never-ordered, STOP, abuse and discount demands.
- Eval harness: 100% per language against the pilot set (see evaluation caveat). Tamil and Hindi
  are supported and were exercised in the live TMS check.
- Is the deterministic parser a "legitimate fallback or brittle keyword matches"? It is a
  lexicon/regex parser: robust for common phrasings, brittle for creative ones. That is exactly why
  the LLM path exists; when both fail the agent asks a clarifying question (`UNCLEAR`) instead of
  guessing. No speculative operations are ever triggered from ambiguity.
- Hindi/Tamil quality on the *mandated model* is not independently measured (no automated LLM
  quality harness); the 4 novel phrases (including Hindi/Tamil) passed via the LLM path.
