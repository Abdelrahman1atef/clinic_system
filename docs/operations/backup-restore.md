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
  feature 028 and that fix). `backup.sh` refuses to start without it. *043 (audit 2026-10-25 BKP-04)*: the dump and
  the counts read **one snapshot** — a `psql` session exports a repeatable-read snapshot, `pg_dump --snapshot` dumps
  it and the counts run in the same transaction, so a clinic writing during the backup no longer fails
  `verify-restore`. Both scripts drop Prisma's `?schema=public` (and its other connection parameters) and fill `${DB_*}`
  references before calling `pg_dump` / `psql` / `pg_restore` — libpq refuses `schema` (`invalid URI query parameter`),
  and `deploy/env.production.example` writes it into every database URL.
- **Daily**, at 02:00 UTC: the same dump + manifest, also uploaded to `$BACKUP_REMOTE/daily/`. Kept 35 days. *D3 P7*: the 02:00
  crontab entry runs `backup.sh --daily` (the other 23 hours run it without the flag - there is no test of the clock hour
  inside the script), and when no daily copy of the UTC day exists yet, the next run that works takes it.
- **Backup as a job (D3 P7).** The image runs as the non-root `node` user and is the same image whether a long-lived `crond`
  service (compose) or a scheduled job: `docker run --rm --env-file deploy/.env <registry>/clinic-backup:<tag> /backup.sh`
  (add `--daily` at 02:00). On Kubernetes or a platform scheduler, run two jobs from the image - `0 * * * *` `/backup.sh` and
  `0 2 * * *` `/backup.sh --daily` - and give them `DATABASE_BYPASS_URL`, `BACKUP_AGE_RECIPIENT`, `BACKUP_REMOTE` (+ the rclone
  remote's own settings) and `BACKUP_HEARTBEAT_URL`. Log lines go to stdout/stderr. A restore that writes documents into a
  volume needs that volume writable by uid 1000 (or `--user root`).
- **Redis is not backed up** (audit C7-31): invitation links, queued jobs (messages, audit entries not yet written), sessions and rate-limit counters live only there. After a restore everyone signs in again, pending invitations and reset links must be sent again, and jobs that were queued are lost - the database is the source of truth.
- **Documents**, if `STORAGE_DRIVER=local`: every run mirrors `UPLOAD_DIR` to `$BACKUP_REMOTE/files/` (copy only —
  nothing is ever deleted there), and **each file is `age`-encrypted before it is uploaded**, to the same recipient as the
  dump: `files/<path>.age`. The plaintext is never staged as a tree and never reaches the target, not even briefly.
  On the S3 driver, rely on the bucket's own versioning/replication instead (decision D9/D10) — `backup.sh` does not
  touch it.

  The run **scans the target** after the upload and fails with `{"event":"backup_failed","reason":"files-unencrypted"}`
  if anything under `files/` is not a `.age` file. That scan is the point: an unencrypted document beside an encrypted
  dump is worse than either alone, because it looks protected. (AUD-10 is closed by this; the open item's other
  options — an rclone `crypt` remote or S3-side encryption — are no longer needed for the local driver.)

  **Upgrading an installation that already backed documents up.** Before this change the mirror was a plain `rclone copy`, so a
  target written by an older run holds `files/<path>` in the clear beside the new `files/<path>.age`. The scan refuses that target
  — correctly — and the mirror only ever adds files, so every run fails with `reason: files-unencrypted` until the old copies are
  gone. The alert names up to ten paths and counts the rest, and since #211 it also says how many of them are that leftover
  (`"legacy_mirror":N`, where each plaintext file has its encrypted twin). When every one of them is a leftover the alert carries the
  remedy line itself; when the count is lower, part of the target is something this build did not write and needs a person. One line
  clears the leftovers, from the `deploy/` folder:

  ```sh
  docker compose run --rm --no-deps backup sh -c 'rclone delete --exclude "*.age" "$BACKUP_REMOTE/files/"'
  ```

  If a document's own name ends in `.age`, the old code mirrored it as `files/<name>.age`, which the scan cannot tell from
  ciphertext — only a decryption can. If you have such a document, or would rather not reason about it, empty the tree once
  (`rclone delete "$BACKUP_REMOTE/files/"`) and let the next run refill it encrypted: the documents are still on the clinic's
  disk. `backup.sh` never deletes a document, so either deletion is yours to make.

  Two refusals in the same block, both deliberate: a **symlink** under `UPLOAD_DIR` fails the run (`files-symlink`, with the paths)
  instead of being followed into the backup under a document's name or skipped in silence; and a scratch file whose first bytes are
  not an `age` header fails before upload (`encrypt-document-not-age`) rather than reaching the target with an `.age` name.

  **If the run stops with `files-symlink`:** the old `rclone copy` skipped symlinks and exited 0, so that document has been quietly
  missing from every backup already, and now it stops every run, database included, until it is gone. Replace the symlink with the
  file it points to — copy the file in, delete the link — or remove it. Do that before the next backup window; working around the
  check leaves the document out of the backup again.

- Retention (the `rclone delete --min-age` calls) only runs **after** that run's own upload succeeded, and only
  removes backups past the window — a failed upload never triggers a deletion. `daily/` not existing yet (true
  every hour except just after the first 02:00 UTC run) is logged as a warning, not a failure.
- A successful run pings `$BACKUP_HEARTBEAT_URL` (wire this to your monitor's "dead man's switch" alert — a
  **missed** heartbeat is itself the alert; a failed run logs `{"event":"backup_failed","reason":"..."}` and exits
  non-zero without pinging it).

## The recovery point (RPO), and the difference between "unready" and "a stale backup"

T036-02 (079 WP-05). The product is built to a **one-hour recovery point**: the backup runs hourly, so a restore loses at most the last hour. That
number is `RPO_TARGET_SECONDS = 3600` in `backup.service.ts` and it is reported, not described - `GET /api/v1/backups/status` returns
`rpo_seconds` (how much data a restore right now would lose), `rpo_target_seconds` and `rpo_within_target`, and *Clinic data* says it in a sentence.

Two cases have no number on purpose:

- **nothing has succeeded yet** - there is nothing to measure, and `null` says so rather than `0`;
- **the newest success is dated in the future** - that is a wrong clock, and zero seconds of loss is the one answer that would look best and be
  false. `clock_skew: true` says so and the screen asks you to check the machine's clock.

### Readiness is not freshness

`GET /health/ready` reports `backup` beside its dependencies and **never as one of them**. The two words mean different things and different
people act on them:

| Word | Means | Who acts |
| --- | --- | --- |
| **unready** | the application cannot serve (database, Redis, storage) | the hosting monitor, immediately |
| **a stale backup** | the application serves, and the last backup is older than twice the hourly interval | a person, soon |

A backup that is behind is never a reason to take the clinic's app away from a dentist mid-patient. `backup.state` is `not-configured` on a hosted
installation (which pings a URL instead of writing a file), `never-run` when the file's directory is there and no backup has written the file yet (every
local installation until its first run), `unreadable` when the configured file cannot be read **or is dated more than a minute ahead of now**, and
`fresh` or `stale` from the file `backup.sh` writes.

`unreadable` always carries a `reason`, so read that first:

| `reason` | What to look at |
| --- | --- |
| `directory-missing` | `BACKUP_HEARTBEAT_FILE` points at a directory that does not exist |
| `open-failed:<code>` | the file is there and the API could not open it: `EACCES` and `EPERM` are permissions |
| `not-json`, `no-finished-at` | the file is damaged, or something else wrote it |
| `clock-skew` | the file is fine and the machine's clock is not; `clock_skew: true` says the same |

A wrong clock has no state of its own: the reason and the flag carry it. `never-run` does have one (#547), because it is not a fault and `unreadable` is.

## What each run records — and where the clinic sees it

Every run, success or failed, writes one row to `backup_runs` (T071-02): when it started and finished, `success` or `failed`, the reason a
failure carried (the same code the alert line used), the target kind, and the document count. The row is written from an EXIT trap, so a run
that stopped before it could name a reason still records `unexpected-exit` instead of leaving a gap that looks exactly like a run that never
started.

- **The clinic reads it** on *Clinic data* (`/admin/clinic-data`, owners): the last success with its age, the last failure with its reason in
  plain words, and a verdict: `ok`, `late` (older than twice the hourly interval), `failing` (a failure newer than the last success) or
  `unknown` (no run has ever been recorded, which is not the same as a failed one). The API behind it is `GET /api/v1/backups/status`.
- **When the database is the broken thing** the row cannot be written at all, so the same outcome also goes to `BACKUP_HEARTBEAT_FILE`, the
  local profile's dead-man switch, which `compose.yaml` now passes into the backup container. Nothing reads that file yet; T036-02 makes
  readiness read it and closes the loop.
- The application role may **read** `backup_runs` and may not write it (`db-roles.ts`): a screen that shows "the backup succeeded" is not
  something the application can author. `clinic_bypass` (the application's audited bypass client) keeps INSERT, so the guarantee is about
  `clinic_app` only, and the audit trail is what would show anything that went around it.

## Keys — who holds what

- `BACKUP_AGE_RECIPIENT` (the **public** key) lives in `deploy/.env` — the server can encrypt *to* it but never
  decrypt anything.
- The matching **private** key is generated once (`age-keygen`) and kept **offline**, by the owner (or whoever the
  clinic designates), never on the server, never in the repository, never in `deploy/.env`. Record who holds it
  and where in `docs/operations/go-live-checklist.md` section C — if that person is unreachable, nobody can
  restore a backup.
- **On a local installation** (the clinic's own machine) the pair is created by `deploy/local/start.sh --init`, which refuses to
  run without `AGE_KEY_OUT` naming media that is not the machine's own disk, and leaves no copy on the host. The custody and
  recovery procedure is `docs/operations/local-backup-keys.md`.
- **Before any restore, prove the key**: `sh /check-key.sh <private key> <target>` decrypts the newest dump's first block, its
  manifest and one document, and fails with `key-wrong` / `target-empty` / `files-unencrypted` rather than a generic error. A key
  that does not match is not a damaged backup, and `restore.sh` now says so too instead of exiting on `age`'s message.
- `BACKUP_REMOTE` is an `rclone` remote path in a storage account **separate** from the one running the clinic
  system. A separate account alone does **not** stop a compromised server from deleting its backups: the server
  holds the remote's credentials and retention runs `rclone delete` with them (audit 2026-10-25 OPS-02). Use a bucket
  with Object Lock or versioning and credentials that cannot remove locked versions (owner sign-off S-3,
  `docs/audits/2026-10-25-production-readiness/10-owner-signoffs.md`). `rclone` needs its own remote
  configuration matching whatever `BACKUP_REMOTE` names. The `backup` service has **no mount for an `rclone.conf`**
  (`deploy/compose.yaml` gives it only the read-only `uploads` volume), so a host path in `RCLONE_CONFIG` is invisible
  to it. Put the remote's settings in `deploy/.env.backup` as rclone environment variables
  (`RCLONE_CONFIG_<REMOTE>_TYPE=…`, `RCLONE_CONFIG_<REMOTE>_<OPTION>=…`, with `<REMOTE>` the upper-case name before the
  colon in `BACKUP_REMOTE`; option names are the ones `rclone config` shows for the provider) — the service reads that file
  when it exists, and nothing else sees it (git ignores it). A mounted config file works only with your own compose
  override that adds the volume. Check the connection before relying on it, from the `deploy/` folder:
  `docker compose run --rm backup sh -c 'rclone lsd "$BACKUP_REMOTE"'` (an authentication or "didn't find section" error
  means the variables are wrong; the first full proof is the drill below).

## Restore procedure

Run it inside the backup image (it carries `pg_restore`, `age`, `rclone` and the compiled server — `verify-restore` exists only
there, so a restore from a plain host checkout would load the data and then fail at verification). Mount the private-key
folder (`/keys`) read-only for this one run only, on the restore machine — never into the scheduled `backup` service. E.g.
`docker compose -f deploy/compose.yaml run --rm -v /path/to/keys:/keys:ro -e DATABASE_MIGRATION_URL -e DB_APP_PASSWORD -e DB_BYPASS_PASSWORD backup /restore.sh …`:

*D3 P10 (audit SEC-08):* the running `backup` service holds only what a scheduled backup needs (`DATABASE_BYPASS_URL`,
`DB_BYPASS_PASSWORD`, `BACKUP_AGE_RECIPIENT`, `BACKUP_REMOTE`, `BACKUP_HEARTBEAT_URL`, `BACKUP_HEARTBEAT_FILE`, `STORAGE_DRIVER`, plus the optional
`deploy/.env.backup` for `RCLONE_CONFIG_*`) - not the API's secrets. A restore run passes the extra values it needs with `-e`
(the owner URL of the target, the two role passwords, and `STORAGE_DRIVER` / `S3_*` when documents are verified on object
storage); `restore.sh` runs `verify-restore` with the development defaults of `config/env`, so no production refusal and no JWT
secret is involved. The restore starts with `db-roles` (the group role `clinic_rls_bypass` must exist before `pg_restore`: the
dump's policies are `TO clinic_rls_bypass`) and runs it again after the data is in.

```sh
/restore.sh <dump-path-or-remote> --key <private-key-file> --target <owner-database-url> \
  --operator "<who is restoring>" --reason "<why>" \
  [--manifest <path-or-remote>] [--files <documents-dir>] [--force]
```

- `<dump-path-or-remote>` is either a local file or an `rclone` remote path (e.g.
  `myremote:clinic-backups/hourly/20261011T140000Z.dump.age`); the script fetches it either way.
- The manifest is assumed to sit alongside the dump (`<name>.manifest.json.age` next to `<name>.dump.age`) unless
  `--manifest` names a different one.
- `<owner-database-url>` is the **database owner** — the role migrations run as (`DATABASE_MIGRATION_URL` on a new
  server). The script refuses `clinic_app` and `clinic_bypass`: `--no-owner` gives every restored table to the
  restoring role, and the application roles must never own tables (043, audit C1-06).
- The target must be **empty**. A database that already has tables is refused unless `--force` (which drops and
  recreates everything the dump contains); the database this server runs on (`DATABASE_MIGRATION_URL`,
  `DATABASE_BYPASS_URL` or `DATABASE_URL` in the container's environment) is refused **even with `--force`** (043,
  audit C7-10 — the old script restored over any database it was given).
- `DB_APP_PASSWORD` and `DB_BYPASS_PASSWORD` must both be set or the script refuses (`restore.sh` checks them before
  anything else): the restored server gets `clinic_app` / `clinic_bypass` with those passwords. The running `backup`
  service holds only `DB_BYPASS_PASSWORD`, so pass both (and the owner URL) with `-e`, as in the command above.
- What it does, in order: decrypt both files with the private key → `pg_restore --clean --if-exists --no-owner
  --no-privileges` (the dump's grants name roles a new server does not have — the old script stopped there with 111
  "role does not exist" errors before verifying anything) → `db-roles` (creates the two roles and their grants, as the
  deploy `migrate` job does) → `rls-check` **as `clinic_app`** (every tenant table still has a forced policy and the role
  cannot bypass it) → `verify-restore` **as `clinic_bypass`** → the elapsed time. Exit code non-zero if any check fails.
  URLs are printed with their password masked.
- `--files` is the folder `verify-restore` looks for documents in (default `/uploads`, the `backup` container's
  read-only mount of the live documents — the old script looked in `/app/uploads` and missed every file). On a **new
  server**, copy the documents back first and point `--files` at them:

  ```sh
  # T071-01: the documents are encrypted in the target; this decrypts them back to their original paths.
  sh /restore-documents.sh "$BACKUP_REMOTE/files/" /keys/<private key> /restored-uploads/   # then --files /restored-uploads
  ```

  and give the API that folder as its `uploads` volume. With `STORAGE_DRIVER=s3` documents are checked in the bucket
  (restore the bucket from its own versioning first).

`verify-restore` (`node dist/cli/verify-restore.js <manifest.json>`, run automatically by `restore.sh`, or by hand
against a database you restored another way) compares:

- the row count of every base table against the manifest (exact counts, not Postgres's planner estimate);
- the set of applied Prisma migrations;
- every document/image storage key the restored data references, against whichever storage (`local` or `s3`) the
  **restoring** environment's `STORAGE_DRIVER` points at — so restoring the database alone, without also having
  copied the matching documents, correctly reports them missing.

It prints one line (`verify-restore: OK — …` or `verify-restore: FAILED` with the specifics) and exits non-zero on
any mismatch.

### Which installation this backup came from (079 WP-02 T016-02)

The manifest records the `INSTALLATION_ID` the backup was written under, and `verify-restore` prints it before the
verdict:

```
verify-restore: this recovery point was written by installation clinic-4f2a9c1e
```

That line is the only record of it. A restore brings the database and not the `.env`, so the installation on the
replacement machine can carry a different id - the one the operator re-entered, or a freshly generated one - and the
difference matters for one thing: **every queue name carries the id**, so queued work from the old installation is in
a namespace nothing on the new machine will read.

When the two ids differ, after the restore and with the API and the workers **stopped**:

```
docker compose run --rm --entrypoint node backup dist/cli/queue-namespace-drain.js --from <id in the manifest>          # dry run
docker compose run --rm --entrypoint node backup dist/cli/queue-namespace-drain.js --from <id in the manifest> --apply  # move it
```

It refuses to run while a job is in flight in the old namespace, and it refuses a queue it cannot read rather than
reporting zero. Failed jobs are counted and left where they are unless `--failed` is given, because moving one means
re-queueing it as fresh work and losing the reason it failed - that is the operator's decision, and the dry run names
how many there are.

Nothing moves on its own: a namespace difference is a step a person takes, not a background repair.

## Local rehearsal — after any change to the backup path

`bash deploy/backup/rehearse-local.sh` (043) runs the whole path on disposable containers from the repository root with
Docker running: builds the backup image, builds a source database with the fictional demo clinic and a patient
photo, writes rows into it **while** `backup.sh` runs, restores into a **brand-new** PostgreSQL cluster that has
never seen the application roles, and checks every refusal above. It ends with `REHEARSAL PASSED` (exit 0) or the
failing step. It touches no development or production database and removes everything it created (`KEEP=1` keeps
it). `REHEARSAL_BACKUP_SH=<file>` / `REHEARSAL_RESTORE_SH=<file>` run an older script to see it fail. It proves the
mechanism, not the real remote, the key holder or production timings — that is the drill below.

## On a Windows installation

The native installation under `C:\Program Files\KelanCare` runs the same `deploy/backup/*.sh` through the portable Git it
carries, with the service scheduling them instead of crond. The same-machine procedure - stop the writers, prove the
key, restore into an empty database, point the installation at it, activate it - is written out step by step, with the
installation's own paths and its read-only-until-activation rule, in
[windows-restore-same-machine.md](windows-restore-same-machine.md), and the same procedure as a one-page list for the
person doing it is [windows-restore-checklist.md](windows-restore-checklist.md). Both carry the do-not-use-on-real-data
warning until someone has walked them.

## Drill K1 — before go-live and every quarter

Decision D10 requires one restore drill before go-live and every quarter after. Do it on a **separate VM with no
route to production**, with the real private-key holder present (this also proves they can actually find and use the
key when it matters):

1. Start an empty PostgreSQL 15 on the VM (e.g. `docker compose --profile local-services up -d postgres` with a fresh
   `deploy/.env` whose `DATABASE_MIGRATION_URL` names it), and the `backup` image built from the release tag.
2. Pick the newest backup: list `$BACKUP_REMOTE/hourly/`. Note its timestamp.
3. Copy the documents back, decrypted: `sh /restore-documents.sh "$BACKUP_REMOTE/files/" /keys/<private key> /restored-uploads/`.
4. Run `/restore.sh <that dump> --key /keys/<private key> --target "$DATABASE_MIGRATION_URL" --files /restored-uploads --operator "<your name>" --reason "<why this restore was made>"` — it leaves the installation **read-only** and refuses without those two, so a restore cannot quietly become a writable clinic on replacement hardware.
5. Confirm `Application role: clinic_app (superuser: false, bypassrls: false)` with no `PROBLEM` line, and
   `verify-restore: OK`; note the elapsed time (RTO target ≤ 4 h).
6. **Arm and activate it** (T039-01): `restore.sh` requires `--operator` and `--reason` and leaves the installation **read-only**, with
   every session minted before the restore refused. Activating it is a local procedure on the recovered machine —
   `docs/operations/recovery.md`, which also says what that procedure does not protect against.
7. Start the API against the restored database (with `/restored-uploads` as its uploads volume), sign in as a
   synthetic test user and open a patient with documents.
7. Record in the log below: the elapsed time from step 2 to step 6 (RTO) and the age of the newest row at the
   moment of the drill (RPO target ≤ 1 h) — also in the console's restore-drill list (*Health*).
8. Destroy the VM's database and the decrypted files.

### Drill log

Keep a row here (or in your own tracker, linked back) for every drill — this feeds `docs/operations/
go-live-checklist.md` section C and `docs/operations/pilot-exit.md`:

| Date | Who ran it | Backup used | Target | Result (`verify-restore`) | Elapsed | Notes |
|---|---|---|---|---|---|---|
| 2026-10-26 | Claude — **local rehearsal, not drill K1** | synthetic demo clinic, written to during the backup | brand-new local cluster | OK (`rls-check` OK as clinic_app) | 8 s restore | `specs/043-pilot-blockers/evidence/rehearsal-green.log`; K1 still required |
| | | | | | | |

## If the remote is unreachable

`backup.sh` fails closed: the upload step fails, the script logs `backup_failed` and exits non-zero **before**
retention or the heartbeat run — so a missing heartbeat alone is the alert, and nothing already backed up is ever
deleted because of a failed run. Fix the remote's connectivity/credentials and the next scheduled run (at most an
hour later) catches up; there is nothing to manually replay.

## A restore drill holds real patient data (audit OPS-08)

A restored production dump is production data. Run the drill on a machine that is not shared and is firewalled, with
production-strength secrets in its `.env` — `APP_ENV=staging` loosens the start-up refusals, so it is no excuse for weak
ones. The `local-s3` MinIO of the compose file has **no default password** (set `MINIO_ROOT_PASSWORD`, 8 or more
characters) and answers on `127.0.0.1` only. Delete the restored database and files when the drill is done.
