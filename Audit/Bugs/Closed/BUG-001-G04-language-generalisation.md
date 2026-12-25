# BUG-001-G04 — Language Generalisation (CLOSED WITH LIMITATIONS)

Severity: Low (M3). Root cause: prior 300/300 evaluation used pilot-derived phrasings; no held-out set existed.

Fix: authored 24 unseen phrasings (`data/heldout_conversations.jsonl`) after the parser/prompts, and `scripts/heldout-eval.ts` grading deterministic / NVIDIA NIM / LM Studio / combined-runtime independently. Results (`docs/heldout-eval-results.md`): deterministic 12/24 (50%), NVIDIA NIM 18/24 (75%), LM Studio 0/24 (NOT VERIFIED — server unreachable at run time), combined runtime 20/24 (83.3%). Failures categorised by case.

Limitation: small curated set; not a statistical generalisation estimate. No parser/prompt tuning was performed on the held-out examples.
