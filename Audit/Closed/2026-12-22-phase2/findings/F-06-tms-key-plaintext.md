# F-06 — TMS API key stored in plaintext (High)

- **Area:** Security / data at rest
- **Defect:** `conversations.tms_api_key` held the evaluator's TMS bearer key in clear text in Postgres (needed after restart to continue a conversation).
- **Evidence:** schema column + Postgres row inspection in the persistence test.
- **Root cause:** convenience storage without at-rest protection.
- **Fix:** `lib/crypto.ts` AES-256-GCM with a key derived (scrypt) from `APP_SECRET`; `PgStore` encrypts on write and decrypts on read transparently. API responses still never expose the key. Without `APP_SECRET` the value stays plaintext in dev (documented).
- **Regression:** persistence-check "TMS key encrypted at rest (AES-256-GCM), not plaintext" (PASS) plus the post-restart TMS write (which requires successful decryption) PASS.
- **Status:** FIXED & VERIFIED.
