# WP-02 | Acceptance

Every check below is a property that can fail. A check that passes when a file is deleted, or when a count stays above a floor, is not a check and is replaced rather than kept.

## OPS-01 | The matrix walk

The §6.3 matrix is walked cell by cell against a running installation of the profile under test. For each cell: the claimed state is observed, and where the cell claims Commit the write is confirmed by a readback after the commit.

| Cell group | What must be shown | Evidence |
|---|---|---|
| Clinical commit cells | Registration, appointment, encounter, chart, prescription, document, invoice, payment, cash count and accounting all commit with no route off the host | `EV-T125-nn-OPS-01-Rnnn` |
| Degrade cells | The reduction is visible to the user: pending, last known state with a timestamp, or a queued indicator | Same |
| Refuse cells | The refusal is readable, names the reason, and nothing was queued that could never be delivered | Same |
| Absent cells | The capability is not offered at all, and no route answers for it | Same |
| Hosted cells | The hosted profile still does what the matrix says | OPS-10 |

A cell that cannot be shown stays Proposed. The matrix is not accepted with a cell marked Commit that has no readback.

### OPS-01 carries the disconnected boot

§32 has no separate case for a disconnected boot, and it does not need one: OPS-01 walks the §6.3 matrix against a running installation of the profile under test, and L3 is a profile. What the case was missing is the condition rather than the identifier, so it is stated here.

| What must be shown | How |
|---|---|
| No route off the host, for the whole walk | The installation starts with no route off the host and stays that way until the walk ends: no WAN, no DNS that answers, no proxy that succeeds. Enforced outside the application, on the host's own interface or firewall, never by a setting the application reads, because a profile that believes it is offline is not evidence that it is |
| A clinical day, not a request | The walk covers a day's work in the order a clinic does it: registration, appointment, encounter, chart, prescription, document, invoice, payment, cash count, and the accounting posting that follows |
| Verified from outside | The absence of a route is confirmed from the host after the boot and again at the end of the day, not from the application's own readiness answer. A readiness payload that reports itself offline is the thing being tested, not the test |
| Every Commit cell read back | A cell that claims Commit is shown by the write and a read of it after the commit. A cell that cannot be shown stays Proposed, and a day that ends with a cell untested is a partial walk, recorded as one |
| The boot is the first cell | A profile that cannot start without a network cannot be walked at all, so the boot is recorded before anything else, with its refusal or its success |

Evidence is `EV-T125-nn-OPS-01-Rnnn` with the sha it ran on. Per the run approval record the evidence covers that sha and no later one.

## OPS-06 | One owner per responsibility, and readiness that survives a restart

| Check | What must be shown |
|---|---|
| Single scheduler | Exactly one process owns each registered responsibility; a second owner is refused at startup with a readable reason |
| Drain before a namespace switch | The drain read throws on an unreachable queue instead of returning zeros, counts every BullMQ state including `prioritized`, `waiting-children` and paused, and blocks the switch on any error |
| Failed jobs after a switch | A job that failed under the old namespace is still reachable and retryable, or was drained before the switch. It is never left silently unreachable |
| Queue isolation | Two installations on one Redis: a job enqueued by each is executed only by its own worker, and the other worker never takes it |
| Restart recovery | After a restart, the readiness payload reports the eight §6.2 conditions with timestamps and last known state, and background processing resumes without a duplicate posting |
| Redaction | The readiness payload contains no secret, connection string, patient identifier or full filesystem path |

Evidence: `EV-T018-nn-OPS-06-Rnnn`, `EV-T121-nn-OPS-06-Rnnn`, `EV-T019-nn-OPS-06-Rnnn`.

## OPS-10 | Hosted unchanged

The hosted profile is exercised end to end against the changed build: routes present, guards refusing exactly what they refused before, readiness contract unchanged, its own queue behaviour unchanged, financial and permission behaviour unchanged.

The guard comparison is against a **fixture committed at `5e26f820`**, not against the same tree before the change: a guard deleted for both profiles appears in neither set, so an in-tree before-and-after comparison passes while the hosted profile got weaker. The fixture holds every hosted refusal as a `(setting, reason)` pair, includes the developer-switch refusals from `assertNoDeveloperSwitches` (`server/src/config/env.ts:473`), and the check fails when a pair is missing, when a pair changed, and when a hosted configuration stops being production-like (`server/src/config/env.ts:491`), which would skip every guard at once.

Evidence: `EV-T020-nn-OPS-10-Rnnn`.

## SEC-05 | Classification

Every model added or reclassified by this package has an export and retention classification, and the architecture check fails when a model is unclassified. The check is demonstrated by adding an unclassified model in a scratch branch and watching it fail.

Evidence: `EV-T118-nn-SEC-05-Rnnn`.

## CARE-01 | Clinical concurrency and interrupted input

| Scenario | What must be shown |
|---|---|
| Two clinicians, stale revision | One commit, one explicit conflict with reload and reviewed reapplication. No silent overwrite, no automatic clinical merge |
| Lost acknowledgment | The save is visibly unconfirmed, its outcome is queried, and the retry uses the same operation key with no duplicate effect |
| Interrupted draft | The draft is in protected session memory only; the user is warned before loss; it is cleared on logout, expiry or context change; nothing appears in browser storage, telemetry or logs |
| Restart mid-form | The client recovers to a defined state, and no half-written record exists on the server |

Evidence: `EV-T127-nn-CARE-01-Rnnn`.

## The case that does not exist yet

§32 has no case for a **disconnected boot**: start the installation with no route off the host, complete a clinical day, and show that every cell claiming Commit commits. OPS-01 can carry it if its scope allows; if it cannot, T125-02 proposes the case with its own identifier rather than stretching OPS-01 to cover something it does not.

POC-017 (WAN isolation), POC-019 (restart recovery) and POC-022 (Redis restart) are reused where they apply and are not renumbered.

## Exit criteria

The package closes when: every matrix cell is either evidenced or recorded as Blocked with the package that unblocks it; OPS-06, OPS-10, SEC-05 and CARE-01 have evidence against a recorded SHA; the ownership table and the classification table are in the register; and the review decision is recorded at the exact head. Until then the status is Proposed or Specified, never Implemented.
