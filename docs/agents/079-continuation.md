# 079 continuation: what the next agent needs

Written 2026-12-17, 00:20 EET, by the session that executed WP-02 T016-01. Every claim below was checked against the tree or the GitHub API at that moment, and where a claim can go stale the command that rechecks it sits beside it. If this file and `specs/079-hybrid-local-first/prototype-scope.md` disagree about scope, the scope file wins.

## 1. Scope

All work is on `clinic_system`. The storefront `dental-shop` is not ours: the owner is designing it himself and will send it to the main agent for review. Do not open work there, do not merge there, do not read its state into decisions here.

Feature 079 is the only work. Anything else that comes up is filed as an issue and deferred (section 4), never started.

## 2. State, and how to recheck it

- **master is `1b0f2613`** as of 2026-12-17 01:15 EET. It is **red**: the `build` and `backup-restore` jobs of run 49925547189 failed at `814664b3` because `deploy/backup/Dockerfile` copies `deploy/backup/manifest.mjs` and the allow-list in `deploy/backup/Dockerfile.dockerignore` did not carry it.
- Recheck with: `git fetch origin master && git rev-parse --short origin/master` and `git log --merges --oneline -20 origin/master`.
- Open PRs at that time: **#187** `fix/079-backup-dockerignore-manifest` at `30998a3b`, the one-line allow-list fix plus these instruction edits. It is the only open PR, and merging it is what makes master green again. Recheck with the pulls API, never with a memory of this file.
- Merged under 079, newest first: `1b0f2613` (#137, CI image pins, not part of this feature), `814664b3` (#186 T036-01 recovery-point manifest), `64da2e7b` (#184 T017-01 profile routes), `fa76e091` (#185 wp-05 spec prerequisite), `edb01f97` (#181 T029-01 in the path, 27 to 30 days), `c1c03cc5` (#180 T016-01 deployment profile), `d7158fee` (#141 WP-05 backup and recovery spec), `63f057f1` (#179 this file), `3c43901b` (#176 profile design and guard baseline), `62eceaba` (#175 prototype scope), `fb6b2520` (#140 WP-03 Windows builds), `a989dfe3` (#139 WP-02 availability matrix), `5e26f820` (#135 localized errors and the accounting onboarding step), `536a1c46` (#134), `ab33e553` (#131 WP-01 Linux harness), `7e14cee0` (#128), `3b9ca8fc` (#127), `66eff5c3` (#125), `0894ad4f` (#124), `03101926` (#123), `ae97f5ab` (#122), `22e06372` (#121).
- The reviewer is a sibling agent, not a person. Verdicts arrive as **PR issue comments** and must name the exact head sha. A verdict that names a different sha is a verdict about a different tree: rebase, re-comment, wait again.

## 3. The goal and the order

The goal is one clinic, one machine, no internet, proving a full day: the installation starts locally, a staff member signs in, a patient is registered and found again, an appointment is booked, a visit is recorded and completed, an invoice is issued with the right number and amount, a payment is taken and the balance is right, the accounting events post exactly once, a backup runs encrypted to clinic-controlled media with the documents encrypted too, and that backup restores onto a clean machine with the same patient, visit, invoice and payment there.

The order is fixed by `prototype-scope.md` §3. Eight tasks, 30 engineering days:

| Order | Task | Days |
|---|---|---:|
| 1 | WP-02 T016-01, the deployment profile and its guard set | 4 |
| 2 | WP-02 T017-01, the cloud-only routes refused locally | 2 |
| 3 | WP-06 T029-01, local trusted HTTPS on the clinic's own machine | 3 |
| 4 | WP-05 T036-01, the recovery-point manifest | 5 |
| 5 | WP-05 T071-01, local media target, encrypted dump, encrypted documents mirror, same-device guard | 6 |
| 6 | WP-05 T038-01, one age key pair held off the host | 2 |
| 7 | WP-05 T039-01, clean-host restore | 5 |
| 8 | WP-05 T040-01, one recorded rehearsal | 3 |

Three facts about the prototype that are easy to get wrong and cost a day each:

- **The accounting book must be activated at setup** or the invoice and payment post nothing (#129). The run script does it as a setup step and the evidence shows the postings.
- **The prototype runs `APP_ENV=production` with the local profile, never `APP_ENV=staging`.** Staging is the escape hatch that stops the guards checking, so a prototype on staging proves nothing about the profile a clinic will run.
- **It cannot start without trusted HTTPS.** The guards refuse a non-`https` client address and require `COOKIE_SECURE=true`, and a loopback address is refused too, so the clinic machine serves a real name with a certificate from a local authority (WP-06 T029-01, row 3). A hand-configured edge is not part of what the prototype proves.

The Linux harness in `specs/079-hybrid-local-first/work-packages/wp-01/linux-harness/` has **never been executed since it was committed**. Its README says so in its first line. Thirteen cases are implemented, POC-012, POC-013 and POC-016 are `not_implemented`, POC-017 to POC-023 come after. Never describe any case as run, passing or verified until the owner's evidence comes back.

## 4. What is deferred, and the rule about it

Thirty-five deferrals are filed as issues **#142 to #174, #182 and #183**, with the reason for each cut in one line. #182 and #183 exist because the path was closed task by task against the keep-list: a package named in the keep-list whose tasks are not all scheduled is the one thing that cannot stand. The mapping from work package to deferred task to issue is `prototype-scope.md` §4. Read that table before proposing work: if a task is in it, it is deferred and it is not yours to start.

The rule, in the owner's words: **nothing deferred blocks the prototype, and nothing is dropped.** The issue is the record, and every one of them has the same re-entry condition, that the prototype has proven an offline clinic day with backup and restore. Two of them are named as first back because a real clinic meets them before anything else on the list: **#146** (T127, a second receptionist editing the same record) and **#169** (T052's runbooks, something goes wrong and there is nobody to call).

Other open issues worth knowing before you touch code: **#129** (accounting records nothing until a book is activated), **#133** (POC-012 cannot pass on a fresh stack), **#138** (menu restructuring, parked by the owner, do not start), **#177** (the seller-identity gap, section 5), **#178** (three refusals that cannot fire, section 5).

Every real problem your work turns up becomes an issue with its evidence inside it. That is a standing owner instruction, not a preference.

## 5. Decisions that are settled. Do not reopen them.

- **Windows 10 and 11, any edition.** Home is supported for the application, and the gaps are disclosed rather than hidden. The old "Pro or above" requirement was withdrawn by the owner.
- **Redis stays.** Checked path by path: accounting and messages both sweep from Postgres after a restart (`accounting.queue.ts:21`, `message.queue.ts:101`), so a crash between commit and enqueue delays rather than loses. The one real window is `audit.service.ts:149-166`, and the fix is an outbox row in that module, not a queue replacement. The 25-day removal is dropped. **Do not write the Redis change record**: the owner was asked to confirm the position and had not answered when this file was written.
- **OD-34 is closed** (`master-plan-r3.md:3008`), decided 2026-12-18: Home is a supported edition and the product requires no volume-encryption state. The owner set the minimum protection himself, at a level that does not include encryption at rest on the disk, so **§19.6 is superseded for the disk rather than satisfied** and the frozen master needs an amendment - recorded as an open item, not as done (`work-packages/wp-05/storage-protection.md` §6). The condition is in the clinic's own sentence, §5. Incident authority, the other half of OD-34, is not addressed.
- **The accounting book must be activated at setup** (#129), or nothing posts.
- **The seller-identity gap is fixed** (#177: the seller block moved out of `ALLOW_SANDBOX_EINVOICING`, and the baseline fixture now counts the seven as reachable). It was a defect: `EINVOICE_PROVIDER` accepts exactly one value, `sandbox` (`env.ts:361`), `:556` makes `ALLOW_SANDBOX_EINVOICING=true` mandatory for any production start, and that flag skips the whole seller block (`:544-553`). So a hosted clinic prints tax documents with a placeholder seller name, VAT and CR and nothing objects. Do not "fix" it by relaxing anything; the recommended fix is to move the seller block outside the flag.
- **Three refusals cannot fire** (#178): `CORS_ORIGINS` (`:505`) never, `ADMIN_URL is required` (`:518`) only in a state a start-up cannot produce, and the seven seller messages only where the process refuses to start anyway. The baseline fixture records them as known-unreachable rather than omitting them.
- **Do not change the permissions matrix.** Do not build a screen for a role that cannot reach it.
- **The owner deploys.** Vercel, Render and the database migration are his, not yours.

## 6. Rules of engagement

These are the expensive lessons. Each one cost real time or a wrong report.

**Merging.** Read the PR's state and its head sha in the same breath as the merge, and refuse if either is not what you expect. Pin the merge to the approved sha. Verify the merge commit and its **first parent** afterwards, and check the diff against the approved head is zero files. Delete the branch in a **separate step**, and never delete a branch whose merge did not return success. Say "merged" only with the merge sha and its first parent. **A head whose checks have not finished has not passed.** Merge only when the run for the exact head sha has finished with every job successful. `mergeable_state: unstable` means unproven, not fine, and "no failing checks" is true and worthless while the run is queued or in progress. #186 merged that way with a `COPY` whose source the backup image's allow-list excluded; `docker-context.test.ts` was already red on the branch and only reported after the merge. **An approval is not a green.** Read the head's own check-runs before merging, not only the review verdict: a verdict on a red head is a review of code that does not pass. #184 was approved at `91bde083` and merged with `server-test (1)` failing on that very head, and the red stayed on master through three merges. **Read the head's check-runs before approving or merging, and if any is red, that is the review**: the code reading comes after. Three of the five reds on the night of 2026-12-17 were caught by checks that already existed and were already red on the branch before the merge - `docker-context.test.ts` on #186's head, `envelope.test.ts` and `clinic-einvoice.test.ts` on #184's head - and a red check on the head is the cheapest signal in the system.

**Before every push, re-check the base.** A branch based on an old master produces a diff that deletes files another merged PR added. That is not a merge to review, it is a stale branch:

```
git fetch origin master
git merge-base --is-ancestor origin/master HEAD   # must exit 0
git diff --name-status origin/master HEAD         # must list only your files
git diff --diff-filter=D --name-only origin/master HEAD   # must be empty
```

If the ancestor check fails, rebase onto the current master and re-run all three. A quiet `git fetch` can refuse a non-fast-forward update without saying so; after a push, compare the remote head through the API against your local sha.

**Verify by running and mutating.** A test must fail on the property it claims. Name the mutation that would catch the bug and check the test catches it. Guards all throw, so one run yields one refusal: a fixture test must iterate one broken setting per case, collect the pairs into a set, and compare in both directions. Run the guard that owns the property your diff touches, not only the test file you added. A new `COPY`, a new setting or a new route has an owner elsewhere in the suite, and that owner is the one that was written to catch it.

**Every line citation must point at the line that enforces the claim, and it is verified on the merged tree, not on the branch.** A document that ships inside a pull request must cite the numbers a reader will find *after* the merge: inserting fifteen lines above a mount moves it, and a citation checked on the branch is then wrong on master. Check it with `git show <merge sha>:<path>`. Three citations in this feature's documents were wrong on first write (`:112-114` for `:115`, `:539` for `:536`, and a "cannot boot" claim that was not true of the code as written), and a fourth was right on the branch and wrong on master.

**Check the tree you are actually in.** A guard that reads the filesystem judges the worktree, not `origin/master`, and a reproduction run in the wrong worktree passes while the bug is still there: a review of this very fix reported 12/12 green because the worktree sat on an older commit while the Dockerfile was read through `git show origin/master:`. `git rev-parse HEAD` before a reproduction, and again after a rebase.

**Report per package, at merge time.** Not per file, not "ready for review". A package report says what merged, the merge sha and first parent, what the reviewer approved, and what is still open.

**Measuring beats reading, and it is the standard now.** The guard matrix in `profile-design.md` was written by reading and said 25 refusals. Running the two guards over 58 cases, one broken setting at a time, found 36 refusal messages. Measured again, this time by **starting the module with a complete environment per case** instead of handing the guard a hand-built object, the split is: 26 fire from a configuration that can boot, 7 only where the process refuses to start, 2 that no start-up can reach because `optional()` fills a default, and 1 that never fires. The fixture is `server/tests/architecture/env-guard-baseline.json`, and each of its cases is an environment, not an object. When a document states a count or a reachability, measure it first, and measure it the way a start-up sees it.

**Nothing is verified until the owner's evidence comes back.** The harness has never run. The 2026-12-16 run was manual, against the source entry point, by the owner.

## 7. Where the documents live

- `specs/079-hybrid-local-first/master-plan-r3.md`: the master plan, 28 work packages, the decision register (OD-nn), the task list. Authority for scope.
- `specs/079-hybrid-local-first/progress-register.md`: per-task status and the prerequisite chain. **It gates tasks**: a task whose prerequisite has not landed is not ready, whatever the calendar says.
- `specs/079-hybrid-local-first/prototype-scope.md`: the prototype slice, the 7-task order, the 33 deferrals with their issues, the five things that cannot be cut, and what the prototype does not claim.
- `specs/079-hybrid-local-first/work-packages/wp-01/`: the Linux harness and its honest state.
- `specs/079-hybrid-local-first/work-packages/wp-02/`: `availability-matrix.md` (34 feature rows across three local profiles), `profile-design.md` (T016-01), `env-guard-baseline.json` under `server/tests/architecture/`.
- `specs/079-hybrid-local-first/work-packages/wp-03/`, `wp-05/`: Windows builds and the backup and recovery specification.
- `docs/engineering-rules.md`: the owner's 28 engineering rules. Read it before your first commit.

## 8. The open gate

**T015 is the owner's proof, run by him.** It consumes T014, the baseline he measures himself. Nothing in this feature may claim it passed.

**T016-01 is being implemented ahead of T015 as a stated deviation.** The reason is the owner's direction at 00:03 and 00:05 on 2026-12-17 to keep the plan moving and come out with a prototype. The cost, written down where it belongs: the local profile is built on a build the proof has not yet blessed, so if the proof fails something, part of this work moves. This deviation is recorded in the package, and it is **not precedent**: a prerequisite in the register is not skippable because it was inconvenient once.

## 9. Uncertainties, stated rather than smoothed

- The Redis position is recommended and not yet confirmed by the owner. Do not write the change record until he answers.
- T126's qualification question was settled by OD-34 (2026-12-18) by superseding §19.6 for the disk, which leaves a master amendment open; what remains unrun is the removed-media test, which needs a physical host.
- #91 and #104 belong to the CI agent. #108 is not ours to settle.
- "Runs on Windows 10 and 11 in any edition" is the product's commitment, not a measurement: one machine, Windows 11 Home, has been measured.
- The prototype is not distributable, not licensed, has no cloud backup, no native notifications, and is not performance-qualified. Its live data at rest is not encrypted by the installation, which is now a decided configuration (OD-34) rather than an open gap - the sentence stays in the support statement, with the clinic told it can enable encryption itself.

## 10. First hour

1. `git fetch origin master` and read `git log --merges --oneline -20 origin/master`. Compare with section 2 here and update this file if it has drifted.
2. Read `prototype-scope.md` and the open PRs. If a PR is open, it is waiting on the reviewer, not on you.
3. Read the work package for the task you are on, then the register row that gates it.
4. Check whether the thing you are about to build already exists. `rg` the server for the endpoint or the guard before writing a new one.
5. Report per package when it merges, with the sha and its first parent.
