# Evaluation Audit (300-case harness)

## What the harness actually does
`scripts/eval-harness.ts` loads `data/sample_conversations.jsonl` (300 rows), and for each:
creates a sandbox NDR on the simulator with the case's reason/language, calls the real
`POST /api/eval/conversations`, plays the gold `customer_turns` through
`POST /api/eval/conversations/{id}/messages`, then fetches the case and asserts on
**simulator shipment state** and the **operation ledger**, not on chat text alone:

- reattempt: `next_attempt.date === today+day_offset` (IST, skipping Sunday only by refusing to book it and offering alternatives) and slot, exactly one `REATTEMPT` op;
- address: written pincode/line1/landmark equal gold, the deliberately bad 5-digit pincode was **never** written, exactly one `ADDRESS_UPDATE`;
- prepaid: `PREPAID_PENDING` + payment link + op;
- rto: shipment `RTO_CONFIRMED` + op;
- opt_out: `opted_out` at TMS + state;
- close_politely: no ops + state;
- redirect: no ops + delivery-steering reply;
- no_promise: no ops + no-promise reply + no discount/refund promise text;
- no_reply: two reminder calls → `UNRESPONSIVE`.

## Validity concerns (honest assessment)
1. **Circularity (medium)**: the deterministic parser's lexicon was informed by the same pilot
   dataset that supplies the gold turns. A 100% score therefore mainly demonstrates
   *consistency with the dataset's phrasing patterns*, not generalisation. Guard: the novel-phrase
   LLM check (4/4) and clarification-on-ambiguity behaviour. A held-out set would be needed for a
   true accuracy estimate.
2. **Mocks**: only the TMS simulator is used; the conversation logic is the genuine implementation.
   No fixture forces a pass.
3. **Model-failure independence**: in deterministic mode the harness passes even if the NVIDIA model
   is down (by design: the fallback is the product behaviour). It does not measure LLM quality.
4. **Sunday handling**: when `today+day_offset` is a Sunday, the expected behaviour is "do not book
   Sunday; offer valid alternatives"; the harness accepts no booking or a valid alternative. This
   is a deliberate interpretation of the TMS rule, not a silent skip.
5. `no_reply` cases are evaluated via the reminder endpoint rather than real elapsed time.

The 300/300 result was reproduced in this audit; the caveats above are recorded so the number is
not over-claimed as evidence of general language understanding.
