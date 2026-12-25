# BUG-001-G01 — Requirements Preservation (CLOSED)

Severity: Medium (governance). Root cause: the root frozen v1.1 brief (`README.md.txt`, 60 lines) was gitignored and absent from the working tree.

Fix: restored the exact 60-line brief verbatim to `README.md.txt` and removed it from `.gitignore`; no requirement text was rewritten. Verified line count 60 and `git check-ignore` returns non-ignored.
