# F-03 — Malformed JSON → 500 (High)

- **Area:** HTTP API
- **Defect:** `express.json()` parse errors reached the generic handler and returned 500 instead of 400.
- **Evidence:** probe `D1 malformed JSON body → 500`.
- **Root cause:** Error handler didn't recognise body-parser's `entity.parse.failed`.
- **Fix:** `fail()` maps parse failures (and `SyntaxError` with status 400) to `400 {"error":"Invalid JSON body"}`.
- **Regression:** checks "F-03 malformed JSON → 400" (PASS).
- **Status:** FIXED & VERIFIED.
