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
