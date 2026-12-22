# F-07 / F-08 — AI provenance, empty reasoning content, breaker recovery (Medium)

- **Area:** AI model integration
- **Defects:**
  1. No per-response model provenance: stats only exposed `primaryUnavailable` / `fallbackModelUsed` flags, so a fallback answer could not be distinguished from a primary answer.
  2. Empty `content` (reasoning model exhausting its token budget on `reasoning_content`) returned `null` immediately, skipping the bounded repair attempt.
  3. The 404 circuit breaker latched for the whole process lifetime, never retrying the primary model.
- **Evidence:** direct NIM probe: `content=[]`, `completion_tokens_details.reasoning_tokens=30` at `max_tokens=30`; `message.reasoning_content` present at 1200 tokens with valid content; `nvidia.ts` code.
- **Fix:** `stats.lastModel` + `stats.modelsUsed` record the model that actually served each response (from the API's `model` field); empty content is treated as a parse failure and triggers the single repair call; the breaker stores `primaryUnavailableUntil` (default 10 min, configurable `LLM_PRIMARY_COOLDOWN_MS`) and re-probes the primary after cooldown, clearing the flag on success.
- **Regression:** checks "F-07/F-08 provenance recorded, empty content repaired, breaker recovers" (PASS with a stubbed transport: 404 → breaker; after cooldown primary retried; empty first answer repaired; `lastModel` recorded).
- **Status:** FIXED & VERIFIED.
