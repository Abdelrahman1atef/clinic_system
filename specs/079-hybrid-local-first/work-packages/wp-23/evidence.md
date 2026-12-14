# WP-23 · Evidence management

Use [the central register](../../progress-register.md) for every assignment, approval, scoped status and run. Never maintain a second progress ledger. Trace FR → canonical gap → master task → producer WP → child → suite → run → evidence → disposition. REV-G references supply provenance only.

For each run retain an immutable identifier, input and candidate revisions, environment and hardware, synthetic dataset, procedure, expected and actual outcomes, exclusions, overhead, defects, reviewer, digest and redacted artifact path. Keep failed runs and link repeats. Remove personal data, secrets, credentials and recovery material. Record changes of custody.

| Milestone | Evidence required |
|---|---|
| Specified | Linked proposal with local scope, owner role, dependencies, tests and decisions |
| Ready | Named lead, authorization, approved inputs, resolved blockers and safe environment where applicable |
| Implemented | Exact change revision and scope |
| Verified | Passing required evidence on that candidate with reviewer |
| Accepted | Independent disposition and applicable owner sign-off with scope and date |

Reopen affected verification and acceptance after a failed run, changed contract, build, platform or desktop technology. Link superseded results and identify downstream consumers. In particular, changing clients requires renewed applicable checks through T050 and the dependent pilot and release gates. A prior client cannot satisfy the new one.

Count an executable master task once per scope after all required child evidence qualifies. Do not credit coordination, aliases, a reused run, an unselected reservation or document preparation as implemented product work.
