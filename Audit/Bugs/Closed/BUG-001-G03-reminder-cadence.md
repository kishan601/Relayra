# BUG-001-G03 — Reminder Cadence (CLOSED)

Severity: Medium (M3). Root cause: `REMINDER_AFTER_MINUTES` defaulted to 120, so the one reminder fired at 2h and ops handoff at 4h, conflicting with the client brief's 30-minute reach and <2h resolution targets.

Fix: default set to 30 minutes in `src/config.ts` and `src/runtime.ts` and `.env.example`; extracted `runReminderTick` into `src/services/reminders.ts` for deterministic timing tests; `src/index.ts` calls it. One reminder, then handoff 30 min later (total ≤60 min), never a second reminder; opted-out/resolved/human-owned/replied cases skipped.

Verification: `npm run checks` 47/47 including timing assertions (no reminder before 30m, exactly one at 30m, handoff at 60m, idempotent afterwards).
