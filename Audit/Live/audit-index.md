# Audit Index (Live)

Independent forensic audit of the Relayra implementation. Baseline: `main` @ `10dc44a`,
working tree clean, 4 commits (`db7c6b6`, `494b62d`, `cb3fa7d`, `10dc44a`).

| Document | Purpose |
|---|---|
| baseline-report.md | Preserved baseline (commits, inventory, env limits) |
| claims-verification.md | Every claim by the previous agent re-tested |
| architecture-audit.md | Module boundaries, coupling, code quality |
| security-audit.md | Auth, secrets, PII, injection, redaction |
| tms-integration-audit.md | External TMS client behaviour + live verification |
| ai-model-audit.md | NVIDIA path, fallback provenance, multilingual behaviour |
| persistence-audit.md | Postgres, migrations, restart safety |
| evaluation-audit.md | Validity of the 300-case harness |
| findings/ | One file per defect (F-01 …) |
| final-report.md | Final verification matrix (written after remediation) |

Status legend: VERIFIED / PARTIALLY VERIFIED / FAILED / BLOCKED / NOT TESTED.
