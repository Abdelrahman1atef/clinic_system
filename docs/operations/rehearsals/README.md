# Recovery rehearsal records

T040-01 (079 WP-05). One file per rehearsal, named `<YYYY-MM-DD>-local.md`, written by `deploy/backup/rehearse-local.sh` step 8 through
`deploy/backup/rehearsal-record.sh`.

A rehearsal that prints PASS is a claim. These files are the evidence: one row per objective from `master-plan-r3.md` §19.4, with the target,
the number this run produced, the verdict and where the number came from. Two rules the format enforces:

- **An objective nobody measured is `NOT MEASURED`, and that fails the record.** The prototype submits nothing external, so "duplicate
  external submissions" is measured as nothing at all in a local rehearsal - and the record says so instead of implying zero.
- **A failed rehearsal is kept.** The failures are the evidence, and a record that only exists when everything passed is not a record.

Running one:

```sh
deploy/backup/rehearse-local.sh                                   # writes docs/operations/rehearsals/<date>-local.md
REHEARSAL_RECORD_DIR=/tmp/records deploy/backup/rehearse-local.sh # somewhere else, for CI
```

It needs Docker: the rehearsal builds the real backup image, runs the real `backup.sh` and `restore.sh` against disposable Postgres and Redis
containers, and verifies the restored copy with `verify-restore`. `docs/operations/recovery.md` covers what a real restore does to the
installation; this is the rehearsal of it.
