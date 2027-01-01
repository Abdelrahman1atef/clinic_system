# Review verdicts

Both sides of this repository publish from the same GitHub account, so nothing in the record says who spoke. A verdict line says it in words, at the top of the comment, before anything else.

This convention applies from the commit that adds this file to master, and not before. The rules on who merges, on the migration window and on the merge commit were added afterwards and apply from the commit that adds them. That is prospective and it is not an exemption: the merges that produced those rules are recorded below with the state of their checks, and none of them is written up as having passed a check it did not have.

## The line

The first line of a verdict comment is exactly:

```
[review: clinic | APPROVE | <full sha>]
[review: clinic | REQUEST CHANGES | <full sha>]
[review: clinic | NOT YET | <full sha>]
```

`review:` and then the side, by role - `clinic` for the side that does the product and plan work, `design` for the side that does the design and the pre-merge review - then one of the three verdict words, then the full 40-character sha the verdict is about, with pipes between the parts and no other punctuation. The rest of the comment is free text: what was read, what was run, what the run proves and what it does not.

The two sides are labelled by role and not by name. `clinic` does the product and plan work; `design` does the design and the pre-merge review.
A role says who is speaking without publishing anyone's name, and it stays right when the person behind it changes.

## The three words

- **APPROVE** - the head is ready to merge as it stands: every check on that sha is settled and none failed, and the reviewer read the change.
- **REQUEST CHANGES** - there is a finding the author has to fix. Each finding names the line, the failing step, or the statement the code contradicts; anything else is a note and is never held on.
- **NOT YET** - no verdict is being given yet: checks are still running, the head moved, or the reviewer verified something and is not approving yet. A comment that verifies and says it will approve later is a NOT YET and carries that word in its first line, so nobody has to read intent into it.

## Who merges

The side that wrote the change merges it: a change written by `clinic` is merged by `clinic`, and a change written by `design` is merged by `design`. The other side reviews the change and publishes the verdict, and does not merge it, rebase it, push to its branch, or delete that branch.

The reason is not courtesy. The side that wrote the change is the side that knows what the branch depends on: which base it was cut from, whether that base has moved under it, and which follow-up has to land first. A merge performed from outside that side can land a change whose base has moved, or whose follow-up is not ready, and the record of it will look exactly like the record of a merge that was decided.

On this repository both sides push from one GitHub account, so the API cannot say which side acted. That is why this is written down rather than read off the record.

## No merge without a matching verdict

A pull request is merged only when the newest verdict on it is an APPROVE whose sha is the head being merged. If the approval is not there, or its sha is not the head, there is no merge.

## A verdict does not carry to a moved head

A verdict that was given at a head that has since moved is not a verdict on the new head, in either direction. An APPROVE does not carry
forward, and neither does a REQUEST CHANGES: a moved head is reviewed again, and the new verdict names the new sha. Reading a verdict as
standing until it is withdrawn is how a change nobody reviewed gets merged on the strength of one that was.

## The migration window

Only one branch may add a migration at a time. A branch that carries a migration merges only after the other side - the side that did not write it - has granted the window in writing, naming the branch. A branch that adds no migration needs no window.

A verdict is not a window, and a window is not a verdict. Both are required, and neither one implies the other: an approval says the head is ready and says nothing about whether the database is clear for it, and a window says the database is clear and says nothing about whether the head was reviewed.

The side that granted the window releases it by saying so. Until it does, the window is held, and the next branch that adds a migration waits.

A migration's timestamp is its place in the order. A branch whose migration is timestamped earlier than the newest migration already on master is retimestamped before it is raised, not after it merges. A fresh database applies migrations in filename order, so an older timestamp that arrives later is applied out of sequence, and a database built from that history is not the database anyone tested.

This rule came from a case. #1236 carried the migration `20270101160000_lot_tracking_choice` and merged before a window was granted in writing for it. The rule above is what the next branch carrying a migration does instead.

## The merge comment

The merge comment reproduces the approval line verbatim and links the approval comment, so the record of the merge names the verdict it stood on.

## A merge is covered, not merely run

A verdict names a head. The merge commit is what lands, and what the record has to show is that the merge commit is covered.

A merge commit is covered when the required checks have completed successfully on that commit's own sha, or on a later master tree that contains it. The record names the sha that was actually tested. A run that is still pending, that was cancelled, or that reports zero jobs is not evidence: it ran nothing, or it ran part of the matrix and stopped.

Which checks count is not a judgement call per merge. The coverage set, by the job identifiers the workflows carry today:

- `ci.yml`, on a pull request: `lint-types`, `server-test` (every shard), `web-test`, `queue-driver`, `queue-compat`, `redis-compat`, `migrations`, `sites`, `desktop-check`, `build`, `e2e`.
- `ci-main.yml`, on a push to master: `server-test`, `migrations`, `build`, `e2e`, and `backup-restore`, which runs the three restore tests and so tests the tree.
- `windows-native.yml` `native`, `windows-setup.yml` `payload`, `windows-recovery.yml` `recovery`, `windows-apply.yml` `apply`, `ps-call-order.yml` `call-order`, and every job in `windows-installer.yml`.

A required check that failed, or that is still waiting, means the sha is not covered.

`publish` and `publish-sweep` are not coverage gates: they upload and publish artefacts, and neither of them tests the tree. A sha whose coverage jobs have all completed successfully is covered while `publish` is still waiting. That is not hypothetical: the run on `32c5d4bd` had nine of its ten jobs finished, and the tenth, `publish`, was waiting on a runner when this was written. A `publish` failure is a real incident that goes to whoever owns the release path, reported and not ignored, and it does not change the result of the checks on the tree.

`tip_guard` is not evidence about the code either. It is an alarm, and it runs in one place: `ci-main.yml`, on a push to master, where it reads the branch tip and, if the tip is no longer the run's own sha, cancels that run so a superseded run spends nothing further. On a dispatch or the nightly it stands down, and it does not guard pull request runs at all. Its alarm stops a merge because it means the run has nothing to give: the branch has moved past the sha the run was about. The protection that belongs in front of that is the verdict itself, which names the exact full sha of the head being merged, and `tip_guard` is what fires when the record and the branch have come apart, not a check that the code was read.

A skip counts only where it is fixed for that kind of run: `poc-linux` skips on a pull request because its condition says so, and that is known in advance. A required check that never ran does not make a sha covered, whatever colour the run shows. A run cancelled mid-flight, a job skipped because an earlier job in the same run failed or because the guard stopped the run, a step that never executed: none of those is a pass, and none of them is the same as a fixed expected skip. A skip caused by a failure or a cancellation earlier in the run is not a success. A test that did not execute has proved nothing about the tree, and the record says so instead of reading the run's colour as an answer.

Coverage is tied to the sha that was actually tested, and a tree can only cover merges that are in it. `32c5d4bd` does not cover `ad5b21a4` or `1c39b067`, because both came after it, whatever its own run says.

A cancelled run is not a pass and it is not a neutral event. The recovery step is the practical half of this. When a merge commit's run is cancelled or reports zero jobs, somebody produces one, by re-running the workflow on that sha or by pushing a follow-up commit whose run completes. Until one of those lands, nothing is built on top of the merge commit and nobody treats it as green.

Every merge reaches a covered state. This is the part that stops the rule becoming a licence to defer. On master the workflow's concurrency group does not queue a new run behind the one already pending: `ci-main.yml` sets `cancel-in-progress` false for pushes, so the run that arrives replaces the one that is waiting, and a merge commit whose run was replaced before it started has no evidence and will never get any from that run. When that keeps happening, the answer is to stop batching merges until the required checks finish on the latest sha, or to dispatch the checks on that sha deliberately and let them finish. "A later run will cover it" is not a covered state, and a merge left there is not finished.

The merges that produced this rule, as the API reported them on 2027-01-01T17:34Z, recorded so the record reads as unfinished rather than as excused:

- `e1203f9b0d9c443cfd9f60c5484e11c99724c001`: `CI main` completed, cancelled, zero jobs. Not covered.
- `ad5b21a4ede75131685548b2584a3794b9db1bd0`: `CI main` completed, cancelled, zero jobs. Not covered.
- `1c39b067e954be3ebef756eccfb5097fa0d73a9f`: `CI main` pending, zero jobs. Not covered yet.

A completed run on the same sha covers one of them. A completed run on a later tree that contains the merge covers it too, and is recorded as evidence from that later tree; it is never written up as the older sha having passed. That distinction is what the rule is for.

## What the label is not

The label is for clarity and is not authentication: both sides publish from the same account, so a verdict line states who is speaking and does not prove it. What has to be proved is proved by the comment's content - the sha that was checked, the run that was read, and the case that was run.

When the origin of a verdict is unclear - two comments that disagree about who spoke, or a line whose speaker cannot be established - the reader asks the other side directly before acting on it, and does not merge on the strength of the line alone.
