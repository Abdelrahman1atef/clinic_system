# Mandatory engineering rules — Clinic System

Effective 2026-12-15. Owner-approved engineering direction: original 13 mandatory rules, strengthened with the additional 15 rules. Applies to every human or AI contributor, all features, fixes, documentation, and work packages, including Feature 079. Read this file before changing anything.

This is the authoritative engineering workflow. The constitution, MVP specification and approved feature specifications remain authoritative for security, clinical, financial and product requirements. This policy supersedes historical automatic merge, direct-master-push and no-PR instructions; it does not waive any product invariant or approval gate. Follow the latest explicit owner authorization for scope, execution, push, merge and deployment. Do not interpret tool access or permission prompts as approval to perform unrelated actions. Record any unresolved conflict and obtain owner direction before the affected operation.

## General engineering rules

### 1. Updated master and feature branches
Inspect status, current branch, HEAD, upstream and existing changes first. Fetch origin and verify remote master. With a clean, exclusively owned working copy, update local master with fast-forward-only operations and create a feature branch (`feat/<feature>-<slice>` or the approved equivalent). Never commit directly to master. Existing branches must be reconciled with current master before new work; do not automatically rebase, reset, force-push or overwrite another contributor's changes. Rebase an owned stale branch only with safe coordination and authorization where history would be rewritten. Revalidate changed heads. Preserve the single-working-copy policy; additional worktrees require owner approval.

### 2. Test first
For a behavioral change, write the failing regression or acceptance test first, run it, and retain the actual red result. Then implement the smallest fix and retain green evidence. For existing behavior, characterization tests may establish the baseline; compatibility proofs must first attempt existing code unchanged. Documentation-only work uses appropriate structural, link and consistency checks, not invented product-test failures. Explain red and green evidence or the applicable justified exception in the PR.

### 3. Prove every gate is a gate
For each new or changed assertion, guard or validation, demonstrate a meaningful negative case and, where safe, temporarily remove or mutate the protective condition in an isolated test copy. The relevant test must fail; restore the protection and prove the original test passes. Verify that mutations are absent from the final diff. Never remove security controls in production or use real data. Record which mutation failed, the assertion and evidence; a passing mutated test is a defect, not acceptance. Document any unsafe or inapplicable mutation with alternative negative evidence and review.

### 4. Retry-safe tests and operations
Tests must be idempotent. Repeated execution must verify the exact intended outcome and exactly-once effects, not assume the operation has never run. Avoid assertions based only on increasing counts or presence of a button changed by previous attempts. Exercise duplicate requests, stable operation identifiers and uncertain outcomes as appropriate.

### 5. Each test owns its world
Create required fixtures in setup and clean only owned fixtures in teardown. Use unique identifiers or appropriate uniqueness constraints. Use dedicated, verified test databases, Redis instances or namespaces, storage directories, credentials and resource manifests. Never use production or another session's resources. Verify target identity before destructive setup and cleanup. Preserve existing harness guards and the one-test-process policy unless expressly changed. No reliance on previous runs.

### 6. Time and timezone
Persist instants in UTC using existing conventions; compute business dates and day boundaries in the configured clinic/location timezone, not the server's UTC day. Test the last and first hours of adjoining days, year rollover, and applicable DST and leap-year boundaries. Use controlled clocks and never change a shared system clock for tests.

### 7. PR evidence
Use a pull request for every integration. The body must state the problem in two lines, actual red/green evidence (test output, run ID or relevant frames), what changed and why, and every remaining failure or unrun check by name and reason. Include sanitized UI images in the PR body itself when UI changes require evidence; a local test-results path is insufficient. Include exact base/head, scope, risks, rollback and verification counts. Never invent evidence.

### 8. Review and merge
Never merge before required CI is green and applicable independent review by the non-authoring side of the exact head SHA is complete. A changed head invalidates the review verdict; a changed base requires scope, compatibility and CI revalidation and a fresh review verdict where affected. Use `gh pr merge --match-head-commit <reviewed-sha>` or an equivalent SHA-conditional PR merge. Do not bypass checks, auto-merge or directly push master. Delete the merged feature branch after successful integration only when no dependent work needs it. Merge authority is not deployment authority; identify automatic deployment effects before integration. The verdict's own syntax, the three verdicts, and how the verdict line and its link are cited in the merge comment are in `docs/process/review-verdicts.md`. Documentation-only changes are not exempt from this rule: they carry the same independent verdict on the exact head SHA, and only CI may be waived for them.

**Verifying the merge itself.** The merge is a gate too (rule 3), so the merge is checked rather than trusted. Read the pull request's state and head SHA in the same operation that merges, pass that SHA as the condition, then verify the result against the merge commit:

1. **The first parent is the master it merged into.** A merge whose first parent is the head, or a squashed or rebased history, means the approved diff was not integrated as approved.
2. **What the merge introduced is the approved diff.** The diff of the merge commit against its first parent must be the approved diff: same files, same lines, same patch. Compare the patch itself, not only a file count.
3. **Nothing else came with it.** The merge commit against the approved head must differ by nothing, or only by the diffs of other merges that were already approved and landed in between.

The simplest form of 2 and 3 is **tree equality**: the merge commit's tree identical to the approved head's tree. It is the default, because it is one comparison and it admits no interpretation.

It holds only while master has not moved between approval and merge. When master did move and the approved branch was integrated without a rebase, the trees legitimately differ, and the answer is not to waive the check. Use the stricter property instead: `git diff <merge> <first-parent>` byte-identical to `git diff <base-at-approval> <approved-head>`, and `git diff <approved-head> <merge>` containing only already-approved diffs. That is the same guarantee stated in the form that survives a moving master.

Rebasing first remains the cleaner path when nothing is waiting on the approval: it restores tree equality, at the price of a new head and therefore a new approval. Treat the substitution as the fallback for when the verdict is already in hand and a re-review would be spent on nothing - not as a convenience for skipping the rebase. State in the report which of the two was used, and delete the branch in a separate step after the merge returns success, then confirm the ref is gone.

### 9. Verification before claiming done
Run applicable lint, TypeScript, tests, production builds, migration/contract checks and regressions locally in the approved isolated environment. Report exact passed, failed and skipped counts, commands, revision and environment. Explain not-applicable or unrun checks. Do not claim completion from expectations, local component tests alone or a different revision. CI and acceptance gates remain mandatory.

### 10. No guessing
Verify every reported number, file, line, command, process, commit and result against actual evidence. Distinguish observed, reported, proposed and unverified information. If uncertain, state what evidence is missing. Never fabricate tests, approvals, reviewer identities or progress.

### 11. CI failure diagnosis
Report the actual failing test, assertion, file and line, not merely the job name. For infrastructure failure, report the failing step and evidence. If required tests are not executed in CI, disclose that explicitly. Do not disable or weaken checks to obtain green status.

### 12. Scope and shared contracts
Change only files required for the approved scope. Before changing a shared projection, API, schema or contract, identify all consumers and impact, propose the change and obtain approval. Preserve unrelated work. Stop for conflicts rather than silently expanding scope.

### 13. Secrets
Never print, commit or include credentials, tokens, keys or passwords in logs, screenshots, artifacts or messages. Use approved secret storage and redaction. Request credentials from the owner through an approved secure mechanism, never extract or expose them from unrelated code or files.

## Additional quality, safety and operational rules

### 14. Production protection
Never modify production databases, infrastructure, service configuration or customer data without explicit separate authorization. Verify environment and resource identity before any write; use synthetic, isolated environments by default. Do not bypass environment guards.

### 15. Database migrations
Preserve migration history; no destructive resets, schema push or silent changes to applied migrations. Coordinate migration order, verify fresh and upgrade paths, schema parity, data integrity, previous-release compatibility, backup and tested recovery. Obtain approval before destructive or irreversible changes.

### 16. Tenant isolation
Enforce organization, branch, role, specialty and entitlement scope on the server. Preserve forced RLS, audited bypass boundaries, platform/clinic authentication separation and least privilege. Add positive and negative authorization tests including cross-tenant attempts.

### 17. Financial integrity
Preserve exact monetary/quantity precision, transaction boundaries, audit attribution, ledger consistency and idempotency. Verify duplicate/retry/concurrent processing, reversals, balances and reconciliation. Never silently lose or duplicate confirmed financial effects; require applicable independent financial review.

### 18. Backward compatibility
Preserve existing API contracts, customer entitlements, historical records and cloud behavior. Version incompatible contracts with approved consumer migration and rollback. Never delete history on downgrade, expiry or feature disablement.

### 19. Performance
Measure representative baseline and changed behavior before accepting significant performance changes. Include actual doctor-facing input-to-visible-render and save-to-visible-confirmation latency where applicable, concurrency, resource contention and tail latency. Preserve Feature 079 OD-40 boundaries and approved targets; no unauthorized browser rounds or fabricated benchmarks.

### 20. Minimum changes
Reuse existing code, stack and business rules. Prefer configuration and packaging before changes to existing application code. Justify new dependencies and architectural changes with reproduced blockers, alternatives, minimal diff, tests and rollback. Preserve zero-source-change initial WP-01 proof and separate remediation authority.

### 21. Multi-agent coordination
One accountable owner per task and package; separate contributors and independent reviewers. Coordinate shared files, contracts, migration reservations and integration order. One writer in the main working copy; parallel read-only review is allowed. Additional worktrees or concurrent writers require explicit approval and isolation. Maintain handoffs and central evidence.

### 22. Dependency security
Review exact versions, vulnerabilities, licenses, redistribution rights, offline compatibility and support lifecycle before adding/upgrading dependencies. Preserve lockfiles and reproducible builds. Record material risks and mitigation; no unapproved licensing or runtime replacement.

### 23. UI/UX consistency
Use existing design system and shared components. Preserve Arabic/English parity, RTL, accessibility, responsive layouts, keyboard and permitted native compatibility. Validate relevant changes using synthetic data and authorized methods.

### 24. Failure and recovery
Test applicable interrupted operations, retries, concurrent edits, service restarts, network loss and restore. Preserve confirmed writes and prevent repeated external side effects. Fail safely and clearly distinguish unavailable, pending and confirmed states. Never silently roll back newly confirmed records.

### 25. Evidence and progress
Maintain a single authoritative execution/evidence register per approved program; link requirement, task, revision, environment, tests, findings and review. Separate specified, implemented, verified and accepted. Invalidate affected evidence after material changes; preserve superseded history. No implementation credit for planning.

### 26. Deployment and rollback
Release/deployment requires separate approval, verified prerequisites, backup, safe rollback/recovery, monitoring and post-deployment verification. Review migration and external side effects. Never automatically deploy merely because a feature passes tests or is merged; disclose automatic pipeline consequences and stop if authorization is missing.

### 27. Continuous integration
Make critical checks reproducible in CI where practical. Document local-only, platform-specific, skipped or unconfigured checks and their acceptance implications. A skipped or missing required check is not a pass. Changes to workflow or protection settings require their own approved scope; do not change them to bypass gates.

### 28. Privacy and diagnostics
Use synthetic or explicitly approved de-identified data in tests and evidence. Do not expose patient names, medical records, images, patient-level financial data or secrets in logs, PRs, telemetry or support artifacts. Restrict diagnostics and support by authorization, consent, scope and audit. Respect applicable retention, export and healthcare requirements.

### 29. A check must read the thing it judges

A check that enumerates, counts or links must read the rows it is judging, not a static list or a schema that stands in for them, and a test for a guard must run the guard.

The failure mode is always the same shape: the check's view of its subject is a stand-in, so it reports OK - or refuses - for reasons that have nothing to do with the case in front of it. It has cost four defects in one night:

- **#241** - `tableRowCounts()` walks `Prisma.dmmf`, so a stale generated client compared a subset of the tables with itself and reported a restore as complete.
- **#245** - guards asserted by grepping a source file, so a commented-out call still passed. The assertion has to run the tool and fail without the guard.
- **#244** - `outsideLinks()` reads the schema, so `clear-patient-records` refused every organisation on every database, including one holding none of the rows it was worried about.
- **#218** - the permanent-record count read through the application role, so row-level security returned an empty list and the guard passed on exactly the deployments it existed for.

Ask, before trusting a check: what does this read, and is that the same thing as the question? If the answer is a list, a schema or a cached client, read the rows instead.

### 30. A test that justifies a bypass must carry a positive control

When a comment, allow-list entry or review note justifies a privileged path by citing a test, that test has to be worth citing. It asserts the **shape** of what is permitted, not the absence of a few banned strings, and it carries a positive control: the statement or call that does the forbidden thing, written the way a reviewer would write it, asserted to be **rejected**. The control is mutation-verified - remove the guard and watch the test go red - before the bypass is cited anywhere.

The failure mode is a guard that reads as a guarantee and is a decoration. #268's first version of `session-store-sql.test.ts` banned `LIKE` and `organization_id`, and passed `WHERE key = 'x' OR TRUE` and `UNION ALL SELECT` - both of which read every clinic's sessions on a connection that ignores row-level security, while the allow-list comment pointed at that test as the reason the entry was safe.

Ask, before citing a test as the reason something is safe: what would I write to get past it, and does the test reject that?

A **fail-closed** test has the same shape one level up, and it is easy to get backwards. It must first prove the **configured** state works - the variable set, the connection made, the thing it protects actually happening - and only then remove the configuration and assert the refusal. A test that deletes a variable nothing ever assigned passes on a deployment that never had it, and it would keep passing if the fallback it forbids came back: #268's first version of the `storeDb()` case deleted a variable `tests/setup/env.ts` never set, so both halves of the property were untested at once and the case read as coverage. The order is the assertion: it works when configured, and it refuses when it is not.

### 31. Merging is the builder's work, never the reviewer's

The reviewer approves or rejects with a verdict naming the commit; it does not merge, and it cannot - merging is not in its tool surface. So "approved, awaiting merge" is never a state something sits in: it is a work item for the builder, and the builder merges on green with the gate the PR carries. The gate is explicit: the creator side merges only after the other side publishes an APPROVE naming the exact full SHA being merged, and required CI is green on that same SHA.

This is on the record because a queue of approved-but-unmerged pull requests looks like progress from every angle except the one that matters, and the cost of the mistake is paid in a master that is missing work everyone believes is in it.

### 32. A validator that inspects a prefix of the thing is not a validator

Classify the whole input or reject it. A guard that reads the first `WHERE` it finds, or stops at `RETURNING`, or starts after the CTE, is a guard over a prefix - and the prefix is exactly where a hostile input will not put the problem.

The same mistake wore three shirts in one week on one guard: it banned strings instead of shapes (#268), it classified the clause before `RETURNING` and before the CTE (#271), and it never looked before `WHERE`, so a correlated subquery in a select list read another table (#271 again). Each fix was smaller than the last, and the one that held was a simplification: `SELECT` may appear only at position 0, which subsumes the three exceptions.

Two things make it a rule rather than an anecdote:

- **every statement that beat a previous version joins the permanent control list**, so the guard is tested against its own history;
- **when a new shape is found, the answer is "the rule is wrong", not "here is another exception"**. A guard that grows an exception per review finding has no rule at all.

### 34. Removing a behaviour includes finding its description

When a change removes a behaviour - a fallback, a bypass, a default - the search for the sentences that describe it is part of the change, not a follow-up. Comments, docstrings, test headers and docs are what the next person reads instead of the code, and a comment describing the pre-change behaviour is worse than no comment: it reads as a guarantee.

The stores went from "runs on the bypass client" to "refuses to start without its own role" in one afternoon, and three comments plus a test header still said the old thing afterwards - including one that described the exact fallback the change had deleted, which is how that fallback survived a review round. `grep` for the behaviour's own words - the role it used, the fallback it took, the variable it read - before pushing.

### 35. A green jest run is not a compile

`ts-jest` transpiles one file at a time, so a type error that only exists across files - a missing export, a changed signature, an import that resolves to nothing - does not fail a single test. `tsc --noEmit` and the `lint-types` job are the compile; the suite is not.

So "tests green" on a change that touches imports, exports or a type's home is half a claim: say whether `lint-types` has run. Twice in one afternoon a suite went green over a `TS2459` that took the whole CI run down - `WindowResult` imported from a facade that had stopped re-exporting it - and each time the fix was one line and the cost was a full pipeline.

The whole project does not have to fit in memory - **a changed file does**. This compiles in about seven seconds and produces the exact `TS2459` when pointed at the pre-fix version of the middleware:

    cd server && npx tsc --noEmit --strict --esModuleInterop --skipLibCheck --target es2022 --module commonjs --moduleResolution node <changed file>

Run it on every file you touch before pushing. "Type check the files you changed" is a rule someone can follow; "this sandbox cannot type check" is an excuse.

### 36. A timing assertion polls for the condition; it does not sleep and look

A test that waits a fixed number of seconds and then asserts is asserting on luck, and when it fails it reports the wrong defect. Poll for the condition with a
deadline that is a multiple of the interval the thing actually runs on, and fail with what was observed.

The number that made this a rule: pg-boss's worker polls every **~2 seconds** (`resolveInterval` in `manager.js` - burst only when a fetch comes back full *and*
a burst option is set, otherwise the base poll), so a six-second sleep looks generous and is not. A job behind a failing one is claimed at about eight seconds.
On 2026-12-18 a six-second observation of exactly that was reported as "a terminal failure stops the worker for the whole installation" - a blocker, and a
candidate reason to change libraries - when nothing was wrong. The same six seconds, written as a test, would have passed on the day and failed on a slower
machine, or worse, passed for the wrong reason forever.

The shape, which the audit durability cases already had:

    const deadline = Date.now() + 10_000;
    while (capture.events('audit.write_failed').length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    expect(capture.events('audit.write_failed')).toEqual([...]);

And the order that goes with it: **reproduce, then report, then fix**. A defect claimed without a reproduction is a hypothesis, and reporting it as a blocker
spends someone else's decision on it.

### 37. A fake that hands back the value the module wanted proves nothing about the binary

A test that fakes a process must assert the **arguments** the module passes to it, and must hand back what that process actually prints, not the value the caller was written to expect. The two are not the same question, and only the second one is the test.

`restoreSql` ran `psql` without `-A -t` and every read in the restore took the last line of stdout. `psql` prints a table by default, so that last line is `(1 row)`: the post-swap check read the restored database's mode as `(1 row)` and would have rolled every good restore back, the space check measured nothing, and the resume paths answered "no such database" for databases that existed. 184 cases passed, because each one's fake returned `recovered` - the value the code wanted - and none asserted the argv that produced it. `deploy/backup/*.sh` had read values with `-A -t`, and a comment saying why, for months.

The same shape applies to a stubbed HTTP client, a mocked `fetch`, a faked clock and a stubbed shell: if the fake answers in the shape the caller assumed, the test proves the caller is self-consistent and nothing more.

Ask, before trusting a fake: what does the real thing print, in what form, and does any case in this file fail if the arguments that make it print that are removed?

## Approval and evidence boundaries

Authorization is scoped. Planning, implementation, source remediation, UI measurement, pilot, push, merge and deployment are separate where required by the owner or approved specification. Do not interpret approval of a plan as permission to execute it. Feature 079's frozen master, work-package dependencies and progress register remain authoritative for that program. Report genuine blockers, known limitations and unresolved decisions; continue authorized reversible work without repeated unnecessary confirmation.
