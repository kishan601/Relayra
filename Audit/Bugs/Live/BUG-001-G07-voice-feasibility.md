# BUG-001-G07 — Outbound Voice Feasibility Assessment (DEFERRED / OWNER APPROVAL REQUIRED)

Status: **ASSESSMENT COMPLETE — IMPLEMENTATION DEFERRED** · Date: 2026-12-22
No provider purchased, no credentials configured, no outbound calls made, no production voice code written.

> **Superseded By:** See `BUG-LIMITATIONS-register.md` section Limitation C for consolidated status classification.
>
> **Status:** DEFERRED (bonus feature, not competition requirement).

## 1. Verified provider facts (public pricing/language sources researched)
| Provider | India outbound pricing (verified) | Languages / TTS | Notes |
|---|---|---|---|
| Twilio | $0.0496/min (India mobile), $0.0699/min (local/major cities); Twilio India guidelines state outbound calls to India must originate from international (non-Indian) numbers | Twilio voice + `<Say>` supports Hindi (`hi-IN`), Tamil (`ta-IN`), English (`en-IN`) via Google/Polly voices; Hinglish has no dedicated voice | Carrier blocking risk for high-volume short-duration calls; explicit consent required under TRAI/DoT UCC rules |
| Plivo | ₹0.38/min to Indian mobiles, 30-second billing pulse (published 2026-11-15) | Hindi/Tamil/English TTS via built-in voices; no native Hinglish voice | INR billing; pulse rounding inflates short no-answer calls |
| Exotel | Plans ₹9,999 / ₹19,999 / ₹49,499 (5–11 months, includes credits + ExoPhone rental + GST extra); **no public per-minute rate** | India-native; ExoPhone caller ID, Hindi/Tamil/English IVR & TTS | Must request written per-minute mobile/landline rates, per-second vs pulse, billing start (ring vs answer), GST 18% |

Sources: twilio.com/en-us/voice/pricing/in, twilio.com/en-us/guidelines/in/voice,
exotel.com/blog/voice-call-api-in-india/, bananaflow.ai/blog/plivo-vs-twilio-vs-exotel/ and
bananaflow.ai/blog/exotel-pricing/ (all read in earlier phase research; prices are point-in-time and must be re-confirmed before any purchase).

## 2. Compliance and consent
- **TRAI DND / UCC:** transactional/service calls tied to an existing customer relationship are permitted;
  promotional calls to DND-registered numbers are blocked. DND list changes take effect within 7 days, so
  scrubbing must be fresh. Consent records must be retained.
- **DLT:** required for commercial SMS (and SMS/OTP fallbacks), not for voice alone.
- **Opt-out:** Relayra's STOP state must silence voice as well as chat. Today `opted_out` is stored in TMS
  and local conversations; a voice worker would have to check this before dialing.
- **Call recording / retention:** disclosure, consent and data-retention policy required; recordings contain
  customer PII and voice biometrics.

## 3. Integration architecture (conceptual only — not implemented)
Voice could be modelled as an additional interaction channel feeding the same `ConversationService.processMessage`
path (transcript in → agent reply out → TTS), reusing the existing orchestrator, validation, operation ledger,
idempotency and TMS write-back — without duplicating business logic. Required additions would be:
a provider adapter interface, a call-state machine (dial → answer → transcript → TTS → hangup/timeout),
a consent/DND check, a transcript/PII masking boundary, and human-escalation hooks. Effort estimate:
~5–10 engineer-days plus provider onboarding, DND/consent legal review and call-quality tuning.

## 4. Operational risks
- Low answer rates on NDR customers; billing from ring start (Exotel connect-to-number) or 30 s pulses
  (Plivo) can make cost per *successful* conversation much higher than headline per-minute rates.
- ASR/TTS quality for Hinglish and accented Hindi/Tamil is uneven; misheard addresses or dates are a
  safety risk (Relayra's confirm-before-write would need to read back confirmations unambiguously).
- Interruptions/barge-in, call latency and retry restrictions need careful handling to avoid unsolicited repeat calls.
- Cost per rescued shipment could exceed the ₹150–200 avoided RTO if answer/rescue rates are low.

## 5. Recommendation and decision
**DEFER.** Outbound voice is a bonus (+30 pool) but is not justified before the mandatory requirements and
reliability are fully closed. It requires a paid provider account, written per-minute rates, DND/consent
legal approval, caller-ID provisioning and real call-quality testing — none of which are available or
approved. Relayra retains the verified **one reminder (30 min) → ops handoff (60 min)** behaviour.

To revisit: owner approves provider + budget, supplies credentials and a compliance sign-off; then run a
small pilot measuring answer rate, rescue rate and ₹ cost per rescued shipment against the ₹150–200 RTO saving.
