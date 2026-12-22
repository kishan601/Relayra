# F-02 — STOP not honoured (Critical)

- **Area:** Safety / customer consent
- **Defect:** `processMessageLocked` returned early for human-owned and closed conversations *before* any opt-out handling. A customer writing STOP after resolution received an automated reply and no TMS opt-out; during human takeover STOP was ignored entirely (no reply, no opt-out).
- **Evidence (pre-fix probes):**
  - `D-STOP-after-resolve: replies=1 state=RESOLVED optOutOp= timelineHasOptOut=False`
  - `D-STOP-during-takeover: replies=0 optOutOp= state=HUMAN_HANDOFF`
- **Root cause:** Consent handling was inside the reasoning switch instead of the entry path.
- **Fix:** `isStopMessage(text)` is checked immediately after storing the message, regardless of owner/state. `handleOptOut` suppresses locally no matter what, writes the TMS opt-out idempotently (failures recorded, never blocking suppression), clears ownership, and sends exactly one confirmation. Operator messages to opted-out customers are rejected with 409.
- **Regression:** checks "F-02 STOP honoured after resolve and during takeover" (PASS, asserts OPT_OUT op SUCCEEDED, state OPTED_OUT, silence afterwards, 409 for operator send).
- **Status:** FIXED & VERIFIED.
