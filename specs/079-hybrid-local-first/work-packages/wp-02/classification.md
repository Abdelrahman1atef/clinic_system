# Export and retention classification (WP-02 T118)

**Status: implemented, awaiting its run record.** SEC-05's evidence slot is `EV-T118-01-SEC-05-001`; the run is the
architecture suite on the pull request that carries this file.

## What this closes, and what it does not

G66 asks for every tenant model classified, architecture checks, and a verified portable exit. **This is the first two.**
The portable exit itself is T050's integrated verification and T144's customer exit, and nothing here stands in for
either: a classification says what a row is and why it is kept, not that an export of it has been restored on a clean
target.

## The two registries, and why there are two

`server/src/shared/tenant-tables.ts` already carried the export and deletion split from 034: every model with an
`organization_id` is in `KEEP` or `DELETE`, and in an export or not. That answers *what leaves* and *what is removed
when a clinic is deleted*. It does not answer *what happens to a row before that*, and it cannot: a clinic that has not
been deleted still has rows a clock removes, and a row can be kept past a deletion because the platform's own history
points at it.

The retention classification added here is the second half, and it is built on the first rather than beside it - see the
checks below.

| Class | What it means | Which models |
|---|---|---|
| `clinic_record` | Part of the clinic's own records. It lives as long as the clinic does and leaves with it on deletion. | Every organisation model in `DELETE` that is not in the exception list below. |
| `platform_record` | Kept past the clinic's deletion, because the platform's own history, audit or tax records point at it. | Every model in `KEEP`. |
| `expiring` | A clock removes some of its rows before the clinic lifecycle reaches them. The rest still leave with the clinic. | The exception list, and nothing else. |

The table itself is `retentionTable()` - every organisation model with its class and the basis for it. It is produced
from the schema, so it cannot be short of a model; this document does not restate it, because a copy of a table is the
first thing to go stale.

## The exception list

| Model | Period | Which rows | Pruned by |
|---|---:|---|---|
| `Notification` | 90 days | read notifications only | `server/src/modules/notification/notification.repository.ts` (`deleteReadBefore`, FR-033) |

`applies_to: read` is the point of the entry. An unread notification is a task somebody has not seen, so it stays with
the clinic; only the read ones are operational state a clock may take.

## What the architecture check fails on

`server/tests/architecture/tenant-retention.test.ts`. Each check is written against the mutation it exists to catch:

1. **A model name the schema does not have.** An `EXPIRING` key that no longer resolves fails on `modelInfo`, and a
   basis short enough to be a placeholder fails beside it.
2. **A classification that contradicts the deletion registry**, in both directions. A model that leaves with the clinic
   cannot be classed `platform_record`, and a kept model cannot be classed `clinic_record` or `expiring`. This is the
   check that makes the second registry worth having: it fails when somebody moves a model between `KEEP` and `DELETE`
   without reviewing what that means for retention.
3. **A period that disagrees with the constant the code prunes by.** The registry names the exported constant
   (`RETENTION_DAYS`), the test reads that constant out of the module and compares the number. Change the constant to 30
   while the registry says 90 and it fails; digits in a comment cannot satisfy it.
4. **A claim about which rows expire that the pruner does not implement.** The test reads the exported pruner's own body
   and requires the predicate the registry names (`is_read: true`) inside it. The same column appears in the mark-read
   paths above the pruner, so a check that accepted "anywhere in the file" would stay green while the pruner itself
   stopped filtering on it - which is why it is scoped to the body.
5. **A model that is both clock-pruned and platform history.** Those cannot both be true, and the ambiguity would hide a
   real decision.

**What this file does not check, and does not claim to.** A model that is in neither `KEEP` nor `DELETE` is invisible
here, because `retentionTable()` is total over `organisationModels()` by construction - it would classify such a model
anyway. That guard is `tenant-tables.test.ts` ("classifies every organisation table exactly once as kept or deleted"),
and this file depends on it rather than restating it.

## What this deliberately does not decide

**No retention period is set for a clinical or financial record.** The class says such a row lives with the clinic and
leaves with it; how long a clinic must keep a medical or a money record is a statutory question, not an engineering one,
and the frozen master requires qualified review of "retention and deletion" before a real-patient commercial deployment
(master §"Regulatory boundaries"). Writing a number here would look like an answer to that review while settling
nothing.

**An erasure request does not remove a patient record.** `data-request.service.ts` records the medical-record retention
note instead, and that behaviour is unchanged: the classification names it so the next reader does not mistake
`clinic_record` for "deletable on request".

**OD-38 (customer exit: export scope, retention, deletion holds) and OD-41 (draft retention) are untouched.** Neither is
applied by this change, and no class above presumes their answers.
