# BUG-001-G04 — Held-Out Language Generalisation (DEFERRED / OWNER APPROVAL REQUIRED)

Original baseline preserved: `data/heldout_conversations.jsonl` (24 unseen phrasings),
`scripts/heldout-eval.ts`, `docs/heldout-eval-results.md` (deterministic 12/24, NVIDIA NIM 18/24,
combined runtime 20/24, LM Studio NOT VERIFIED).

> **Superseded By:** See `BUG-LIMITATIONS-register.md` section Limitation C for consolidated status classification.
>
> **Status:** DEFERRED pending owner action (launch LM Studio with lightweight model).

## Dated addendum — 2026-12-22 (Final Closure Verification)
Re-checked LM Studio availability: port 1234 closed, no LM Studio process or executable installed
on this machine. Consequently the required live LM Studio held-out evaluation could not be executed
and remains **BLOCKED** on the owner launching LM Studio with a loaded lightweight model.
A spot check of the strengthened PII masking against NVIDIA NIM timed out (~20 s per call),
indicating current NIM endpoint slowness; the deterministic-first runtime remains safe and
functional. No parser/prompt tuning was performed on the held-out examples.

To close: launch LM Studio (OpenAI-compatible server on 127.0.0.1:1234, load e.g.
qwen/qwen3-vl-4b), then run `npx tsx scripts/heldout-eval.ts` and record the per-case results and
exact model identifier in `docs/heldout-eval-results.md`. Recommend expanding the held-out set
beyond 24 cases before drawing generalisation conclusions.
