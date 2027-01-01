# The recovery service on a clinic's machine

079 (WP-06). This is the operator's page for `clinic-recovery`: what it runs, what it tells you, and what to do about each answer. The design and the
proof are in [`deploy/windows/recovery/README.md`](../../deploy/windows/recovery/README.md).

## Ask it one question

```powershell
clinic-recovery status
```

```
clinic-recovery: ok — the newest backup is 41 minutes old
  backup disk: D:/clinic-backup (there)
  newest good backup: 2026-12-19T16:00:12.000Z, 41 minutes ago, 128 document(s)
  key media: last proven to open the backups at 2026-12-14T09:22:41.000Z
  restore rehearsal: passed at 2026-12-01T02:14:09.000Z, restored in 74s (C:\ProgramData\Kelancare\Recovery\rehearsals\20261201T020000Z.md)
  next run: 2026-12-19T18:00:00.000Z
  heartbeat: C:\ProgramData\Kelancare\Recovery\backup-heartbeat (written by this service after every attempt, so its age is this service's age)
```

Exit code 0 means healthy. Anything else is 1, and the first line is the reason. `--json` prints the same facts as an object, for a script.

## The verdicts, and what each one asks you to do

| Verdict | What it means | What to do |
|---|---|---|
| `ok` | the newest backup succeeded, and it is recent | nothing |
| `late` | the service is running, and the newest success is more than two hours old | read the log; a run is failing without having recorded a failure |
| `failing` | the last attempt failed, and it is newer than the last success | read the reason below |
| `blocked` | two failures in a row | the same, and this is a pattern rather than a hiccup |
| `stalled` | nothing has ticked for two intervals plus ten minutes | the service is not running: `Get-Service clinic-recovery`, then its log |
| `never-run` | the service has never completed a run on this machine | check it started, and that the `.env` has a backup disk |
| `unreadable` | the state file cannot be read | somebody has damaged `Recovery\state.json`, or a disk is failing; the machine cannot say whether it is backed up |
| `not-configured` | this installation has no backup disk | a demo installation, which makes no backups by design |

The reasons a run fails come from the shell, unchanged:

| Reason | What it means |
|---|---|
| `backup-target` | the backup disk is not there, or it is the disk the data lives on. This is the one that happens at 3am. |
| `files-unencrypted` | the target holds documents from an older version that wrote them in the clear; the alert lists up to ten paths |
| `files-symlink` | a document is a symbolic link; replace it with the file it points to |
| `rls-bypass-missing` | the database role the dump runs as cannot bypass row-level security; the backup would be green and empty |
| `timeout` | the run outlived its bound and was stopped |
| `no-ok-line` | the run exited 0 without the shell's own ok line, so it is not counted as a success |

## The backup disk is missing (the 3am case)

The service does not retry in a loop and it does not stay quiet. The run happens, the target check refuses before the database is touched, the state
records `backup-target` with the path, the heartbeat turns to `failed`, and `status` is `failing` immediately - `blocked` after the second hour.

Plug the disk back in and the next hourly run catches up on its own. Nothing needs replaying. If the disk has changed drive letter, correct
`BACKUP_TARGET_DIR` in `Configuration\.env` and run `clinic-recovery once`.

## The key media

The private key is on the clinic's media, never on this machine (`docs/operations/local-backup-keys.md`). The service records the key as `absent` when
the media is not in the machine, which is normal and is not a failure. While it is plugged in, every run proves it opens the newest backup and records
the date - that date is what the go-live checklist asks for.

To prove it deliberately:

```powershell
clinic-recovery check-key --key E:\clinic-key\clinic-age.key
```

`key-wrong` means the backup is intact and this is not the key whose public half is in `BACKUP_AGE_RECIPIENT`. That is a different problem from
`decrypt-failed`, which means the file is damaged.

## The rehearsal

Monthly, on the 02:00 slot, and only while the key media is in the machine. It restores the newest backup into a scratch database on this machine,
verifies it against the manifest, writes a record into `Recovery\rehearsals\`, and drops the scratch database. The decrypted documents are removed
whether it passed or failed.

To run one now, with the media plugged in:

```powershell
clinic-recovery rehearse
```

The record is a table, one row per objective, with the measurement and the verdict. Three of §19.4's objectives are **not** in it and are not claimed:
unreconciled financial totals, duplicate external submissions and the cloud RPO. They need a person comparing the clinic's books, or an upload path this
installation does not have. A row that said NOT MEASURED would make every record a failure for a reason nobody can fix, so they are named here instead.

## The deadlines

Every child the service spawns has one, and each is set in the installation's `.env`:

| What | Key | Default |
|---|---|---|
| the backup (`backup.sh`, `pg_dump`, `rclone`, `age`) | `RECOVERY_BACKUP_TIMEOUT_MINUTES` | 45 |
| the rehearsal (`restore.sh`, `restore-documents.sh`) | `RECOVERY_REHEARSAL_TIMEOUT_MINUTES` | 45 |
| the key check (`check-key.sh`) | `RECOVERY_KEY_CHECK_TIMEOUT_MINUTES` | 5 |

A child that outlives its deadline is killed and recorded as `timed-out`, with the shell's last line as the detail, so the answer names what happened
rather than going quiet.

The rule these numbers follow, and the reason they are settings rather than constants: **a deadline must be shorter than the budget of whatever waits
on it.** A run that outlives the thing watching it is a run whose own failure never gets to speak, and the watcher's timeout is what a person sees. The
rehearsal's deadline was four hours until that was noticed, inside a CI job with a seventy-five-minute budget; the proof in
`deploy/windows/recovery/prove-recovery.ps1` now passes ten minutes for both long ones, so a stuck child fails at its own step, in its own words,
before the job does.

## Where its records are

| What | Where |
|---|---|
| state | `C:\ProgramData\Kelancare\Recovery\state.json` |
| heartbeat (`/health/ready` reads it) | `C:\ProgramData\Kelancare\Recovery\backup-heartbeat` |
| its log, one JSON line per event | `C:\ProgramData\Kelancare\Logs\clinic-recovery.log` (rotated at 5 MB, five kept) |
| WinSW's own capture | `C:\ProgramData\Kelancare\Logs\clinic-recovery.out.log` |
| rehearsal records | `C:\ProgramData\Kelancare\Recovery\rehearsals\` |
| the clinic's screen, and the run rows | `backup_runs` in the database, read by *Clinic data* |

Two records of the same thing, on purpose: the row needs a database, the file needs a disk, and the day one of them is broken is the day the answer
matters most.

## When it will not start

`Get-Service clinic-recovery`, then `Logs\clinic-recovery.out.log`. The service is installed with a bounded restart policy: ten seconds, then thirty,
then it stops and stays stopped. A service that is stopped is a failure a person can see; a service that restarts forever is not.

A restart of the service does not lose the state: it is written after every attempt, and the next tick reads it and continues from the slot that was
missed.

## Restoring the clinic from one of its own backups

T092 (#600). The owner asked for a restore he can trust without someone standing over it, and it is on *Clinic data* beside the destination and the
backup-now button. Owner only. It needs the key media in the machine: the backups are encrypted to the key that lives off the machine, so without it
there is nothing to read and the screen says so before the button appears.

What it does, in order, and why that order:

1. **Nothing is replaced until the backup has been proved.** The archive is restored into a scratch database on this machine's own PostgreSQL and
   verified against its manifest - the same work the monthly rehearsal does - while the clinic keeps working on the database it has. A backup that
   does not verify changes nothing at all.
2. **The disk is asked first.** A restore needs room for a second copy of the database (measured from PostgreSQL's own size for the live one, times
   1.5, plus 256 MB) and for the documents to be staged (their size on the backup disk, plus 64 MB). Either shortfall is refused before anything is
   written, with the volume and both numbers.
3. **A backup of the data as it is now is taken first** (owner decision, 2026-12-26). Before anything is replaced, `backup.sh` runs once more, so
   everything recorded since the chosen backup also exists as an archive on the backup disk. It is not a gate: a backup that fails is recorded in the
   restore's record and the restore continues, because a clinic restores when its data is already in trouble. It lands in the same `hourly` folder the
   product lists, so after a restore the state the clinic came from is also a backup an operator can pick from that list.
4. **The swap is short and journaled.** Connections to the live database are closed, it is renamed `<database>__pre_restore_<stamp>`, the verified
   copy takes its name, connections are allowed again, and the documents are moved the same way: `Uploads` becomes `Uploads.pre-restore-<stamp>` and
   the restored documents take its place. Nothing is deleted.
5. **The result is checked before it is called done.** The clinic's data must answer as the application role and `installation_states` must say
   `recovered`, which is what proves the database now holding the live name is the one that was restored. The API's own answer is recorded beside it.
6. **The restored database is brought up to the version this installation runs** (#1187). A backup carries the database as it was, and the database
   carries its own migration history: a backup taken before an update comes back at the older schema, while the program that serves it is the newer
   one. The gap is closed here, before the clinic is served, through the same five commands the setup and the update run - the roles, the migrations,
   the roles again, the queue schema and the stock placement. The step that runs them (`schema-step.ps1`, beside `schema.ps1`) travels with the
   installation: `install-host.ps1` mirrors `deploy\windows` into `Host\app\deploy\windows` and fails the install if the two files did not land, because
   the restore has no payload to fall back on - the copy it runs from is the installation's. The record names the version the backup came from and the version this installation is
   at, on the way through as well as on a refusal, because that is the fact support will be asked for. A backup taken by a *newer* installation than
   the one restoring it is refused rather than migrated: its data is at migrations this program does not have, and no forward-only migration undoes
   that.
7. **It is activated** with the operator's email and the reason they gave, so the clinic works again and every session minted before the restore is
   refused.
8. **It is recorded** in `Recovery\restores\<id>.json`: who asked, when, from which backup, the backup's point in time, the version the backup came
   from and the version this installation is at, whether the fresh backup was taken, how many documents had arrived since then (kept, not deleted),
   and where the previous database and documents were left.

### What happens when it goes wrong

| What happened | What the clinic is left with |
|---|---|
| The backup does not verify | untouched. The scratch database is dropped and the record says `verify-restore`. |
| The disk is too small | untouched, and it was refused before anything was written (`insufficient-space`). |
| The process dies before the swap | untouched. The next start of the service cleans up and records `interrupted`. |
| The process dies during the swap | the next start finishes it: the archive was verified and only renames remained, so the restore is completed rather than abandoned. |
| The process dies before the archive was verified, after a rename | the next start puts the previous database back and records `rolled-back`. |
| The process dies between a statement and the line that records it | the next start asks the server what is actually there rather than trusting the journal: a rename that happened is kept and the restore is finished, one that left the live name empty is undone. |
| The next start cannot put the previous database back | the record says `rollback-incomplete` and the clinic is told plainly that it is **not** on its own data, with the name the previous database is kept under. |
| The restored copy does not answer as the application role | rolled back automatically: the restored copy is kept as `<database>__failed_restore_<stamp>` and the previous database takes the live name back. **The documents are not put back**: `Uploads` holds the backup's documents and the clinic's own stay in `Uploads.pre-restore-<stamp>`. The record and the card name that folder, because the clinic is then on its old database with the backup's documents - see *Putting the clinic's own documents back by hand* below. |
| The data verified but activation failed | no rollback - the record says the clinic is restored and read-only, and names `clinic-recovery activate` as the next step. |
| The backup was taken by a newer installation than this one | rolled back. The record says `backup-newer` and names the migrations the backup has and this program does not; the previous database takes the live name back. |
| The schema cannot be brought up (a migration fails, or this installation carries no schema step) | rolled back, with `migrate` or `schema-step-missing` in the record, the version the backup came from and the version this installation is at, and a next step naming both ways forward. The clinic keeps the data it had. |
| The process dies while the schema is being brought up | the next start puts the previous database back and records `rolled-back`: the previous database is aside and untouched, and a restored copy whose schema nobody finished bringing up is never activated. |
| The schema could not be compared at all (no program folder, or the restored database did not answer for its applied migrations) | the restore completes, the record says `schema-unchecked` with the reason, and the operator's own sentence on the completed restore says the schema was not compared. A clinic is not refused its own data for a reason that is not about the data, and "not compared" is never reported as "the same version". |

### Getting a record back out of the kept copy

The copy the swap keeps is the database **exactly as it was at the moment of the swap**, plus the `Uploads` directory as it was. It is not a backup and
it is not partial: it is the clinic's data, under another name.

This is the answer to the one case where a restore is not simply "go back": the database was healthy, and somebody deleted a record or an import spoiled
part of it. The data after the backup is real, and this copy is the only place it survives.

To read something out of it, connect to it as the database owner and ask it what you need. The copy is a database, so the query is the query:

```powershell
# what is in it, and how big it is
psql "$env:DATABASE_MIGRATION_URL" -c "\l clinic_system__pre_restore_*"

# the record that was deleted: connect with the same URL, switch to the copy, read it, then re-enter it in the live clinic
psql "$env:DATABASE_MIGRATION_URL" -c "\c clinic_system__pre_restore_20261226t101626z" -c "SELECT patient_number, first_name, last_name, phone FROM patients WHERE patient_number = 'P-0001'"
```

Read it as the owner, or as `clinic_bypass` with `SET app.organization_id = '<the clinic''s id>'` - the same row-level security holds inside the copy, so a
connection without the tenant set sees nothing and that is not evidence the row is missing. The documents that were live at the time are in
`Uploads.pre-restore-<stamp>` beside the live `Uploads`, and they are ordinary files.

Nothing in the product reads this copy yet: the last restore's record names it, and older ones are only on the disk.

### Putting the clinic's own documents back by hand

The rollback puts the **database** back and does not move the documents: renaming a directory on NTFS needs DELETE on that directory, the recovery
service's account is given that right on `Uploads` alone, and a directory created by renaming does not carry the grant with it. So when a rollback
leaves the clinic's own documents in `Uploads.pre-restore-<stamp>`, putting them back is a written procedure, done by a Windows administrator, not
something the service attempts and fails at while a clinic waits.

Do this when the record's outcome is `rolled-back` and its `next_step` names a `Uploads.pre-restore-<stamp>` folder - or when the card says the database
is back and the documents are not. The folder name is in the record (`names.aside_uploads_dir`) and on the card. Do **not** do it for a `completed` restore.

```powershell
# 1. Stop the application, so nothing is writing into Uploads while it moves.
#    (Services > Kelancare API > Stop, or: Stop-Service -Name KelancareApi)

# 2. Keep what is there now as evidence, under its own name. It is the backup's documents, not the clinic's.
Rename-Item "C:\ProgramData\Kelancare\Uploads" "Uploads.restored-20261225t210000z"

# 3. Put the clinic's own documents back in the live place.
Rename-Item "C:\ProgramData\Kelancare\Uploads.pre-restore-20261225t210000z" "Uploads"

# 4. Start the application and open one document from before the restore: it must open, and a document created after
#    the backup must be gone. Only then remove the folder from step 2.
```

The restore record stays `rolled-back` afterwards; it describes what the service did, not what a person did by hand. If step 3 fails because the folder
is in use, stop the application fully and check no file in it is open - the same reason the swap refuses to run while the folder is held.

### The copies it keeps

Each restore leaves the previous database and the previous `Uploads` directory in place, under names that carry the timestamp. The database copy is
left able to accept connections: the write freeze is set on the live database and travels with it when it is renamed, so the swap unfreezes the copy
immediately - a copy nobody can open is a file, not a way back. There is no automatic
cleanup and there will not be one: a clinic deleting its own last good copy on a timer is not a feature. The disk cost is on the card. To remove them
by hand, once the restored clinic has been used and trusted:

```powershell
# as the database owner, and only after the restore has been verified in use
psql "$env:DATABASE_MIGRATION_URL" -c 'DROP DATABASE "clinic_system__pre_restore_20261225t210000z"'
Remove-Item -Recurse "C:\ProgramData\Kelancare\Uploads.pre-restore-20261225t210000z"
```

### What it does not cover

A **hosted** installation has no local recovery service - the backup there is a container driven by crontab, and the swap this depends on is the
installed machine's. The card says exactly that instead of showing an empty list. On a hosted installation the documented procedure in
[`recovery.md`](recovery.md) is still the path, with an operator present.
