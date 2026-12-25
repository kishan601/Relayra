# BUG-001-G02 — PII Protection in Third-Party Inference (CLOSED)

Severity: High (owner requirement, M6 / legal constraint). Root cause: `maskPii` masked emails and phone-like digit runs but passed raw customer address and landmark prose in the latest message and conversation history to the third-party LLM.

Fix: added `maskPiiForLlm` in `src/lib/text.ts` (exact local-parser spans + lexical address/landmark patterns for EN/HI/Hinglish/TA; pincodes retained). `src/llm/openai-compatible.ts` sends only masked history/latest message and strips the `address` object from context, passing `hasAddress`/`hasLandmark` flags. `src/llm/reasoning.ts` keeps structured address extraction local (`address: det.address`). No business or TMS logic changed.

Verification: `npm run checks` 47/47 including a test that intercepts the actual outgoing HTTP body and asserts line1, landmark, phone and email are absent while structured address extraction is preserved. Verified on EN/HI/Hinglish/TA examples.

Residual limitation: masking relies on local address extraction plus lexical patterns; an unusual phrasing missed by both could still leak address prose. Pincode (6-digit) is intentionally retained as non-identifying. Commit: see Batch 1 remediation commits.
