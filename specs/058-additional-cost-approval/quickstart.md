# Quickstart — 058 (the walk; gate numbers are added at the end)

1. Doctor: accepted plan → *Request additional cost* (extra crown, reason, 400) → *Pending patient consent*.
2. Receptionist: *Record consent* (patient, in person, optional signed document) → *Pending financial approval*. Doctor and receptionist cannot approve (403).
3. Accountant: *Pending approvals* → *Approve* → a per-session plan gains a planned procedure of 400; a fixed plan gets agreement version 2 = total + 400.
4. Emergency: record the procedure in a visit before approval → not on the visit invoice; after approval billed once; after rejection never.
5. Click approve twice → still one item or one version. After 30 days without a decision → *Expired*.

## Gate 2026-11-02

Server: typecheck, lint, migration safety clean; Jest one file per process - 249 files, about 4,600 tests pass (additional-costs/approval 17, emergency-expiry 8, migrations/additional-cost-approval 7). Client: tsc and lint clean, Vitest 4 shards pass (AdditionalCosts 13), build:check 238.3 KB of 267 KB. Not walked in a browser.
