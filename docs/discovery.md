# Relayra — Discovery Note (India AI Open 2026, Round 2)

**Tagline:** Every failed delivery deserves another chance.
**Client:** Dellivery (approx. 2,000 D2C brands). ~18% of COD orders fail the first
attempt (NDR). Manual desk reaches only ~35% of customers, often after the shipment
is already marked for return. Each RTO costs the brand ₹150–₹200.

## Users
1. **Customers** receiving a failed-delivery message on a WhatsApp-style chat, in
   English / Hindi (Devanagari) / Hinglish (Roman) / Tamil.
2. **Operations personnel** (NDR desk, Gurugram) monitoring cases, taking over
   conversations, and seeing metrics.
3. **Administrators / brand managers** configuring tone, allowed actions, languages.

## Today's process
NDR raised in TMS → desk works from a spreadsheet, phones customers by hand →
outcome (new slot / corrected address / prepaid / refuse) is typed back into the
TMS, often late → unreachable or unresolved cases become RTOs. No standard
script, no language matching, no audit timeline, double-bookings have happened
when reschedules were retried without idempotency keys.

## Proposed automated process
NDR event (webhook + polling fallback) → deterministic orchestrator opens a
conversation in the customer's language → AI (NVIDIA NIM) interprets intent and
extracts structured fields → application validates (IST date window, no Sundays,
pincode serviceability, completeness) → customer confirms a summary → an
idempotent TMS write-back is executed and reconciled if the response is lost →
verified outcome is confirmed to the customer and recorded on the shipment
timeline → one reminder if no reply, then human handoff. STOP opts out at once.

## Success metrics (kept distinct)
Contact rate (contacted ÷ NDRs) · Response rate (replied ÷ contacted) ·
Resolution rate (validated outcome ÷ responded) · **Reattempt success rate**
(delivered on reattempt ÷ rescheduled) · **Shipment rescue rate** (not RTO ÷ NDRs) ·
**RTO rate** (RTO ÷ all shipments, pilot brands 31% → <24% in 4 weeks) ·
Median time-to-resolution (<2h target) · Human-intervention rate ·
Cost per rescued shipment (target ≤ ₹10 story for finance; measured, see eval
report). Week-1 instrumentation: funnel by reason/language/brand, TMS error and
reconciliation counts, LLM latency/tokens, confirmation-drop-off points.

## Scope
NDR ingestion (poll + webhook), multilingual chat agent for the 5 NDR reasons,
validated write-backs (reattempt, address, payment-mode, RTO, opt-out, pincode
check), single-reminder policy, ops console with filters/conversation view/
human takeover/concurrency guard/metrics, shipment timeline, safety controls
(PII masking, no refund/discount promises, STOP), evaluation harness over the
300 pilot conversations.

## Non-scope
Real WhatsApp Business API send (pilot uses a web chat with the same contract),
actual payment collection (TMS issues the link), courier routing, refunds,
new carrier contracts, voice calling in v1 (roadmap bonus), replacing the TMS.

## Risks & mitigations
| Risk | Mitigation |
|---|---|
| TMS flaky (500s, 30 req/min, lost responses) | Retries with backoff+jitter, per-key rate-limit pacing, stable Idempotency-Key per logical op, UNKNOWN ops reconciled by re-reading shipment before any customer confirmation |
| Model unavailable / malformed output | Defensive JSON parsing + Zod + 1 repair attempt; deterministic multilingual fallback parser; model never executes writes |
| Wrong/invalid pincode or date promised | 6-digit + live serviceability check; IST today..+3, no Sundays; incomplete data asks, never guesses |
| Consent & promises | Confirm-before-write summary; explicit refusal of discounts/refunds; STOP honoured immediately and recorded at TMS |
| PII leakage to model/logs | Phone/email masking pre-prompt, no secrets in logs, masked display in console |
| Duplicate ops / races | Operation ledger with unique idempotency keys, per-conversation lock, takeover ownership check |
| Tamil/Hindi quality variance | Native-script templates; language preserved from first customer turn; eval harness reports per-language accuracy |
