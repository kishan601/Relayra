# BUG-001-G05 — INR Cost Reporting (CLOSED WITH OWNER BLOCKER)

Severity: Medium (G1). Root cause: pricing math existed but was untested with configured rates; no provider prices were supplied.

Fix: added regression covering token accounting (2000 in / 1000 out), configurable rates (₹0.5/1k in, ₹1.5/1k out), `estimatedLlmCostInr=2.5`, `costPerRescuedShipmentInr=2.5`, `avoidedRtoCostInr={150,200}`, `estimatedNetSavingsInr={147.5,197.5}`, and null behaviour when pricing is unset. No financial rate was invented.

Verification: `npm run checks` 47/47. Owner blocker: actual NVIDIA/LM Studio ₹ pricing must be supplied via `INR_PER_1K_INPUT_TOKENS` / `INR_PER_1K_OUTPUT_TOKENS` to publish a real ₹ number.
