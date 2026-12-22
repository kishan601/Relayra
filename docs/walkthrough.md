# Relayra Competition Walkthrough

Reproducible demo script. Run the app (`npm start`), open `/` for the ops console and
`/?chat=<conversationId>` for the customer channel.

## A. Customer workflow (12 steps)
1. **NDR arrives**: in the Customer Chat tab create a demo NDR (e.g. *Customer not reachable*, Hinglish),
   or poll the TMS (`POST /api/admin/poll`).
2. **Conversation starts**: Relayra opens the chat in the customer's language with the reason-specific question.
3. **Customer responds** in their language, e.g. `Main ghar pe nahi tha, parso subah theek hai`.
4. **Problem identified**: the agent shows the detected intent in the ops view.
5. **Information collected**: date and slot are extracted; if a slot is missing it asks only for that.
6. **Customer confirms** the summary (`Haan sahi hai`).
7. **TMS write**: one idempotent reattempt is scheduled (visible in the ledger).
8. **Reconciliation**: if the TMS response is lost, Relayra re-reads the shipment and does not retry blindly.
9. **Truthful confirmation**: the customer hears the outcome only after TMS confirmation.
10. **Ops inspects** the shipment timeline (NDR received → contacted → replied → intent → operation → confirmed).
11. **Takeover/release** demonstrated from the console (second operator gets 409).
12. **STOP** demonstrated: immediate opt-out, TMS opt-out recorded, no further messages.

## B. Role-play: explaining a wrong reschedule to the Dellivery ops head
- **How it was identified**: every action is a ledger row with its idempotency key, payload and
  the customer message that produced it; the shipment timeline shows the confirmation turn.
  A wrong slot is traceable to the exact interpretation and summary.
- **Customer impact contained**: the conversation is taken over by ops (automation pauses),
  and the customer is told the truth ("we are verifying") rather than a false success.
- **TMS state reconciled**: we never trust our local copy; we re-read `/v1/shipments/{awb}`
  and compare against the expected post-state before any retry.
- **No duplicate scheduling**: writes carry a stable `Idempotency-Key` (TMS dedupes), and the
  operation is claimed atomically in Postgres, so two workers cannot both execute it.
- **Corrective action**: a corrective reattempt is a *new* logical operation after customer
  confirmation; the old one is closed with its outcome, never replayed.

## C. Scoping trade-offs
- Real WhatsApp Business API replaced by a web chat with the same message contract (no paid
  provider needed to demonstrate); the backend evaluator API is the primary interface.
- Deterministic orchestrator instead of an agent framework: auditable, testable, no hidden state.
- The model interprets; it never authorises TMS writes.

## D. Feature prioritisation
Mandatory M1–M6 first (all verified), then good-to-haves (eval harness, cost, brand config),
then bonuses (pincode serviceability, native scripts implemented; voice deferred with documented cost).

## E. Week-one rollout measurements
Funnel by reason × language × brand: NDRs, contacted, replied, resolved, rescued, RTO;
reattempt success (delivered ÷ rescheduled); median time-to-resolution; human-intervention rate;
TMS error/reconciliation counts; LLM latency, tokens and fallback rate; cost per rescued shipment.
Guardrails: double-booking count (must be zero), opt-out correctness, no-promise violations.

## F. Keep these metrics distinct
- **Contact rate** = contacted ÷ NDRs.
- **Response rate** = replied ÷ contacted.
- **Resolution rate** = validated outcome ÷ replied.
- **Reattempt success** = delivered on the new attempt ÷ rescheduled.
- **Rescue rate** = shipments with a successful reattempt/address/prepaid ÷ NDRs.
- **RTO rate** = RTO shipments ÷ all shipments (a failed reattempt is not an RTO until it is confirmed).

## G. Cost per rescued shipment
`cost = tokens_in × ₹/1k_in + tokens_out × ₹/1k_out` (provider pricing is configuration, never
invented); `₹/rescued = cost ÷ rescued shipments`. Avoided RTO cost is ₹150–200 per RTO, so the
business case is `rescued × ₹150..200 − AI cost`. When pricing is not configured the console
shows "—" rather than ₹0.

## H. Operational risks & escalation
Rate limits and flaky TMS responses (paced, retried, reconciled); model unavailability (fallback
chain, never blocks STOP); pincode/address errors (validated before write, human after 3 tries);
abusive customers (polite close); unresponsive customers (one reminder → ops); legal (STOP is
honoured in every state, PII masked, no refund/discount promises).
