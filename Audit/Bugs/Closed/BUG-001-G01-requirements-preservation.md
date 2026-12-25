# BUG-001-G01 — Requirements Preservation (CLOSED)

Severity: Medium (governance). Root cause: the root frozen v1.1 brief (`README.md.txt`, 60 lines) was gitignored and absent from the working tree.

Fix: restored the exact 60-line brief verbatim to `README.md.txt` and removed it from `.gitignore`; no requirement text was rewritten. Verified line count 60 and `git check-ignore` returns non-ignored.

## Dated addendum — 2026-12-22 (Final Closure Verification)
`README.md.txt` is tracked (`git ls-files`), exactly 60 lines, and byte-identical to the Git object
(`git show HEAD:README.md.txt` compared via Node Buffer/UTF-8). No historical audit or requirement
reference was altered. **Status: CLOSED.**
