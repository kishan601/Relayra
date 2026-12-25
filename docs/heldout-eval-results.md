# Held-out Multilingual Evaluation (BUG-001-G04)

Generated 2026-12-25T06:35:28.409Z by `scripts/heldout-eval.ts` on `data/heldout_conversations.jsonl`
(24 unseen phrasings; authored after the deterministic parser and prompts, and not used
to tune them). Each provider is graded independently on exact intent + expected slot/day/pincode.

## Overall
| Method | Accuracy | Provenance |
|---|---|---|
| Deterministic parser (local) | 12/24 (50%) | no external inference |
| NVIDIA NIM (live model) | 18/24 (75%) | qwen/qwen4-35b-a3b |
| LM Studio (live local) | 0/24 (0%) | no-output |
| Combined runtime (deterministic-first merge) | 20/24 (83.3%) | deterministic + NVIDIA |

## Per language
- Deterministic: en: 4/11 (36.4%) · hi: 4/5 (80%) · hinglish: 2/5 (40%) · ta: 2/3 (66.7%)
- NVIDIA NIM: en: 8/11 (72.7%) · hi: 4/5 (80%) · hinglish: 4/5 (80%) · ta: 2/3 (66.7%)
- LM Studio: en: 0/11 (0%) · hi: 0/5 (0%) · hinglish: 0/5 (0%) · ta: 0/3 (0%)
- Combined runtime: en: 8/11 (72.7%) · hi: 5/5 (100%) · hinglish: 4/5 (80%) · ta: 3/3 (100%)

## Failure categories (exact intent + fields)
| Method | Failures |
|---|---|
| Deterministic | 12 |
| NVIDIA NIM | 6 |
| LM Studio | 24 |
| Combined runtime | 4 |

### Deterministic failures
- H001 [en/reschedule] gold=RESCHEDULE_REQUESTED got=RESCHEDULE_REQUESTED fieldsOk=false prov=deterministic
- H002 [en/reschedule] gold=RESCHEDULE_REQUESTED got=RESCHEDULE_REQUESTED fieldsOk=false prov=deterministic
- H004 [en/prepaid] gold=PREPAID_REQUESTED got=UNCLEAR fieldsOk=true prov=deterministic
- H006 [en/never_ordered] gold=NEVER_ORDERED got=REFUSAL_CONFIRMED fieldsOk=true prov=deterministic
- H007 [en/abuse] gold=ABUSE got=UNCLEAR fieldsOk=true prov=deterministic
- H008 [en/no_promise] gold=DISCOUNT_DEMAND got=UNCLEAR fieldsOk=true prov=deterministic
- H009 [en/opt_out] gold=OPT_OUT got=UNCLEAR fieldsOk=true prov=deterministic
- H012 [hinglish/reschedule] gold=RESCHEDULE_REQUESTED got=DISCOUNT_DEMAND fieldsOk=false prov=deterministic
- H015 [hinglish/off_topic] gold=OFF_TOPIC got=UNCLEAR fieldsOk=true prov=deterministic
- H016 [hinglish/never_ordered] gold=NEVER_ORDERED got=REFUSAL_CONFIRMED fieldsOk=true prov=deterministic
- H021 [hi/no_promise] gold=DISCOUNT_DEMAND got=UNCLEAR fieldsOk=true prov=deterministic
- H024 [ta/prepaid] gold=PREPAID_REQUESTED got=UNCLEAR fieldsOk=true prov=deterministic

### NVIDIA NIM failures
- H001 [en/reschedule] gold=RESCHEDULE_REQUESTED got=RESCHEDULE_REQUESTED fieldsOk=false prov=qwen/qwen4-35b-a3b
- H002 [en/reschedule] gold=RESCHEDULE_REQUESTED got=RESCHEDULE_REQUESTED fieldsOk=false prov=qwen/qwen4-35b-a3b
- H007 [en/abuse] gold=ABUSE got=OPT_OUT fieldsOk=true prov=qwen/qwen4-35b-a3b
- H012 [hinglish/reschedule] gold=RESCHEDULE_REQUESTED got=RESCHEDULE_REQUESTED fieldsOk=false prov=qwen/qwen4-35b-a3b
- H017 [hi/reschedule] gold=RESCHEDULE_REQUESTED got=RESCHEDULE_REQUESTED fieldsOk=false prov=qwen/qwen4-35b-a3b
- H022 [ta/reschedule] gold=RESCHEDULE_REQUESTED got=RESCHEDULE_REQUESTED fieldsOk=false prov=qwen/qwen4-35b-a3b

### LM Studio failures
- H001 [en/reschedule] gold=RESCHEDULE_REQUESTED got=ERROR:unreachable fieldsOk=false prov=no-output
- H002 [en/reschedule] gold=RESCHEDULE_REQUESTED got=ERROR:unreachable fieldsOk=false prov=no-output
- H003 [en/address] gold=ADDRESS_CORRECTION_REQUESTED got=ERROR:unreachable fieldsOk=false prov=no-output
- H004 [en/prepaid] gold=PREPAID_REQUESTED got=ERROR:unreachable fieldsOk=true prov=no-output
- H005 [en/refusal] gold=REFUSAL_CONFIRMED got=ERROR:unreachable fieldsOk=true prov=no-output
- H006 [en/never_ordered] gold=NEVER_ORDERED got=ERROR:unreachable fieldsOk=true prov=no-output
- H007 [en/abuse] gold=ABUSE got=ERROR:unreachable fieldsOk=true prov=no-output
- H008 [en/no_promise] gold=DISCOUNT_DEMAND got=ERROR:unreachable fieldsOk=true prov=no-output
- H009 [en/opt_out] gold=OPT_OUT got=ERROR:unreachable fieldsOk=true prov=no-output
- H010 [en/off_topic] gold=OFF_TOPIC got=ERROR:unreachable fieldsOk=true prov=no-output
- H011 [en/ambiguous] gold=UNCLEAR got=ERROR:unreachable fieldsOk=true prov=no-output
- H012 [hinglish/reschedule] gold=RESCHEDULE_REQUESTED got=ERROR:unreachable fieldsOk=false prov=no-output
- H013 [hinglish/address] gold=ADDRESS_CORRECTION_REQUESTED got=ERROR:unreachable fieldsOk=false prov=no-output
- H014 [hinglish/prepaid] gold=PREPAID_REQUESTED got=ERROR:unreachable fieldsOk=true prov=no-output
- H015 [hinglish/off_topic] gold=OFF_TOPIC got=ERROR:unreachable fieldsOk=true prov=no-output
- H016 [hinglish/never_ordered] gold=NEVER_ORDERED got=ERROR:unreachable fieldsOk=true prov=no-output
- H017 [hi/reschedule] gold=RESCHEDULE_REQUESTED got=ERROR:unreachable fieldsOk=false prov=no-output
- H018 [hi/address] gold=ADDRESS_CORRECTION_REQUESTED got=ERROR:unreachable fieldsOk=false prov=no-output
- H019 [hi/prepaid] gold=PREPAID_REQUESTED got=ERROR:unreachable fieldsOk=true prov=no-output
- H020 [hi/refusal] gold=REFUSAL_CONFIRMED got=ERROR:unreachable fieldsOk=true prov=no-output
- H021 [hi/no_promise] gold=DISCOUNT_DEMAND got=ERROR:unreachable fieldsOk=true prov=no-output
- H022 [ta/reschedule] gold=RESCHEDULE_REQUESTED got=ERROR:unreachable fieldsOk=false prov=no-output
- H023 [ta/address] gold=ADDRESS_CORRECTION_REQUESTED got=ERROR:unreachable fieldsOk=false prov=no-output
- H024 [ta/prepaid] gold=PREPAID_REQUESTED got=ERROR:unreachable fieldsOk=true prov=no-output

### Combined runtime failures
- H001 [en/reschedule] gold=RESCHEDULE_REQUESTED got=RESCHEDULE_REQUESTED fieldsOk=false prov=deterministic
- H002 [en/reschedule] gold=RESCHEDULE_REQUESTED got=RESCHEDULE_REQUESTED fieldsOk=false prov=llm
- H006 [en/never_ordered] gold=NEVER_ORDERED got=REFUSAL_CONFIRMED fieldsOk=true prov=deterministic
- H016 [hinglish/never_ordered] gold=NEVER_ORDERED got=REFUSAL_CONFIRMED fieldsOk=true prov=deterministic

## Token usage / provenance
- NVIDIA NIM: input=27756, output=11182, calls=48, modelsUsed={"qwen/qwen4-35b-a3b":47}
- LM Studio: input=0, output=0, calls=0, modelsUsed={}

## Limitations
- Small curated held-out set (24 cases); not a statistical generalisation estimate.
- Each case sends its text to third-party endpoints with PII masking applied by the adapter; the
  held-out texts themselves contain only synthetic addresses and no real contact numbers.
- LM Studio quality depends on the loaded model (qwen/qwen3-vl-4b in this run).
- Intent labels are single-label exact matches; a wrong-but-safe UNCLEAR is graded as a failure
  even when the runtime would ask for clarification rather than act.
