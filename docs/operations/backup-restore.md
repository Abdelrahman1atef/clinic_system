# Backup and restore

The schedule, keys and drill procedure for `deploy/backup/{Dockerfile,backup.sh,restore.sh,crontab}` (Phase 6,
US4, decision D10). The server itself never holds the key that can decrypt a backup — **except documents on local
storage**, which are mirrored unencrypted today (see the note under *Schedule and retention*).

## Schedule and retention

The `backup` service in `deploy/compose.yaml` runs `backup.sh` on a cron schedule (`deploy/backup/crontab`):

- **Hourly**: `pg_dump -Fc` of the whole database + a manifest (row count per table, the list of applied
  migrations) — both encrypted with `age` and uploaded to `$BACKUP_REMOTE/hourly/<UTC timestamp>.dump.age` (+
  `.manifest.json.age`). Kept 48 hours. The dump and the counts run as **`DATABASE_BYPASS_URL`** (role
  `clinic_bypass`): the API's own role `clinic_app` cannot read row-level secured tables, and `pg_dump` refuses with
  "query would be affected by row-level security policy" (audit 2026-10-19, AUD-07 — every backup failed between
  feature 028 and that fix). `backup.sh` refuses to start without it.
- **Daily**, at 02:00 UTC: the same dump + manifest, also uploaded to `$BACKUP_REMOTE/daily/`. Kept 35 days.
- **Documents**, if `STORAGE_DRIVER=local`: every run also mirrors `UPLOAD_DIR` to `$BACKUP_REMOTE/files/` (copy
  only — nothing is ever deleted there). On the S3 driver, rely on the bucket's own versioning/replication instead
  (decision D9/D10) — `backup.sh` does not touch it.

  > **Open item AUD-10** (`docs/audits/2026-10-19-project-audit.md`, owner decision): this mirror is **not
  > encrypted** — patient documents sit in `$BACKUP_REMOTE/files/` as plain files, unlike the `age`-encrypted dumps.
  > Until the owner chooses per-file `age` encryption or a mandatory rclone `crypt` remote, either use the S3 driver
  > with server-side encryption (`S3_SERVER_SIDE_ENCRYPTION`) and its own versioning, or keep documents out of the
  > backup remote (remove the `backup` service's read-only `uploads:/uploads` mount in `deploy/compose.yaml` — the
  > run then skips the mirror — and back the documents up some other, encrypted way).
- Retention (the `rclone delete --min-age` calls) only runs **after** that run's own upload succeeded, and only
  removes backups past the window — a failed upload never triggers a deletion. `daily/` not existing yet (true
  every hour except just after the first 02:00 UTC run) is logged as a warning, not a failure.
- A successful run pings `$BACKUP_HEARTBEAT_URL` (wire this to your monitor's "dead man's switch" alert — a
  **missed** heartbeat is itself the alert; a failed run logs `{"event":"backup_failed","reason":"..."}` and exits
  non-zero without pinging it).

## Keys — who holds what

- `BACKUP_AGE_RECIPIENT` (the **public** key) lives in `deploy/.env` — the server can encrypt *to* it but never
  decrypt anything.
- The matching **private** key is generated once (`age-keygen`) and kept **offline**, by the owner (or whoever the
  clinic designates), never on the server, never in the repository, never in `deploy/.env`. Record who holds it
  and where in `docs/operations/go-live-checklist.md` section C — if that person is unreachable, nobody can
  restore a backup.
- `BACKUP_REMOTE` is an `rclone` remote path in a storage account **separate** from the one running the clinic
  system (so a compromised server cannot also delete its own backups); `rclone` needs its own remote
  configuration (`RCLONE_CONFIG` env var pointing at a config file, or one mounted into the `backup` container)
  matching whatever `BACKUP_REMOTE` names — set this up once per provider, following `rclone config`'s own
  instructions for that provider.

## Restore procedure

```sh
deploy/backup/restore.sh <dump-path-or-remote> --key <private-key-file> --target <database-url> [--manifest <path-or-remote>]
```

- `<dump-path-or-remote>` is either a local file or an `rclone` remote path (e.g.
  `myremote:clinic-backups/hourly/20261011T140000Z.dump.age`); the script fetches it either way.
- The manifest is assumed to sit alongside the dump (`<name>.manifest.json.age` next to `<name>.dump.age`) unless
  `--manifest` names a different one.
- `<database-url>` must point at an **empty** target database — `pg_restore --clean --if-exists --no-owner` drops
  and recreates everything the dump contains, so never point this at a database with data you want kept.
- The script decrypts both files with the private key, restores, then runs `verify-restore` against the restored
  database itself and prints the elapsed time. Exit code is `verify-restore`'s (non-zero on any mismatch).
- `<database-url>`'s role must bypass row-level security (a superuser or `clinic_bypass`), or the counts read 0.
  The script points both `DATABASE_URL` and `DATABASE_BYPASS_URL` at it for `verify-restore` (before the 2026-10-19
  audit only `DATABASE_URL` was set, so inside the backup container the counts came from the **live** database), and
  prints the URL with its password masked.

`verify-restore` (`node dist/cli/verify-restore.js <manifest.json>`, run automatically by `restore.sh`, or by hand
against a database you restored another way) compares:

- the row count of every base table against the manifest (exact counts, not Postgres's planner estimate);
- the set of applied Prisma migrations;
- every document/image storage key the restored data references, against whichever storage (`local` or `s3`) the
  **restoring** environment's `STORAGE_DRIVER` points at — so restoring the database alone, without also having
  copied the matching documents, correctly reports them missing.

It prints one line (`verify-restore: OK — …` or `verify-restore: FAILED` with the specifics) and exits non-zero on
any mismatch.

## Drill — before go-live and every quarter

Decision D10 requires one restore drill before go-live and every quarter after. Do it against a throwaway/staging
database, with the real private-key holder present (this also proves they can actually find and use the key when
it matters):

1. Pick a recent backup: list `$BACKUP_REMOTE/hourly/` or `/daily/`.
2. Create an empty target database.
3. Run `restore.sh` as above.
4. Confirm `verify-restore: OK` and note the elapsed time (target: well under the 4-hour recovery objective;
   expect low minutes for a database this size).
5. Spot-check a couple of tables by eye (e.g. `organizations`, a recent `audit_logs` row) against the live system
   for sanity, beyond what `verify-restore`'s counts already proved.
6. Drop the throwaway database.

### Drill log

Keep a row here (or in your own tracker, linked back) for every drill — this feeds `docs/operations/
go-live-checklist.md` section C and `docs/operations/pilot-exit.md`:

| Date | Who ran it | Backup used | Target | Result (`verify-restore`) | Elapsed | Notes |
|---|---|---|---|---|---|---|
| | | | | | | |

## If the remote is unreachable

`backup.sh` fails closed: the upload step fails, the script logs `backup_failed` and exits non-zero **before**
retention or the heartbeat run — so a missing heartbeat alone is the alert, and nothing already backed up is ever
deleted because of a failed run. Fix the remote's connectivity/credentials and the next scheduled run (at most an
hour later) catches up; there is nothing to manually replay.
