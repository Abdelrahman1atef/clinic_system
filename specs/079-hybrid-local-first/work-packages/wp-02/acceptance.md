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

## OPS-06 | One owner per responsibility, and readiness that survives a restart

| Check | What must be shown |
|---|---|
| Single scheduler | Exactly one process owns each registered responsibility; a second owner is refused at startup with a readable reason |
| Queue isolation | Two installations on one Redis: a job enqueued by each is executed only by its own worker, and the other worker never takes it |
| Restart recovery | After a restart, the readiness payload reports the eight §6.2 conditions with timestamps and last known state, and background processing resumes without a duplicate posting |
| Redaction | The readiness payload contains no secret, connection string, patient identifier or full filesystem path |

Evidence: `EV-T018-nn-OPS-06-Rnnn`, `EV-T121-nn-OPS-06-Rnnn`, `EV-T019-nn-OPS-06-Rnnn`.

## OPS-10 | Hosted unchanged

The hosted profile is exercised end to end against the changed build: routes present, guards refusing exactly what they refused before, readiness contract unchanged, its own queue behaviour unchanged, financial and permission behaviour unchanged. The guard function itself is run against a hosted configuration before and after the change, and the refusals are compared as sets. A new refusal or a missing one fails the check.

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
