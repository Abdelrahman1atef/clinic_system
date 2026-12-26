# clinic-recovery

079 (WP-06). The fourth Windows service of the native installation: the process that runs the hourly encrypted backup, checks the key media, runs
the restore rehearsal, and is the thing an operator can ask "is this installation healthy" and get a true answer from.

In the Docker installation that job is a `backup` container driven by `deploy/backup/crontab`. Natively it is this service, running **the same
`deploy/backup/*.sh` scripts** through Git Bash. The shell stayed shell: what is new is the schedule, the state, the heartbeat and the answer.

## What is here

| File | What it is |
|---|---|
| `server/src/recovery/*.ts` | the service: schedule, state, heartbeat, the run, the key check, the rehearsal, the status answer |
| `server/src/cli/clinic-recovery.ts` | the CLI the service runs, and the one an operator runs |
| `install-recovery-service.ps1` | the tree, its permissions, the `.env` corrections, WinSW, the service |
| `prove-recovery.ps1` | the proof `windows-recovery.yml` runs: a backup, a missing disk, the key, a rehearsal, and a restore from the product (T092) |
| `test-wait-service.ps1` | the installer's wait for the service, against a fake SCM: `StartPending` is a wait, `Stopped` fails at once, the bound is the bound |
| `test-cli-order.ps1` | the argv the proof builds, taken from `Invoke-Recovery` itself and handed to the real CLI: the command first, a flag before it refused |
| `.github/workflows/windows-recovery.yml` | the job, on `windows-latest`, that runs the proof |

## The commands

```
clinic-recovery run                 the service (WinSW runs this)
clinic-recovery once [--daily]      one backup now, whatever the schedule says
clinic-recovery status [--json]     is this installation healthy, and why
clinic-recovery check-key           prove the key media opens the newest backup, and record the date
clinic-recovery rehearse            restore the newest backup into a scratch database and verify it
```

`status` exits 0 only for a machine that is `ok` and whose key has not been proven wrong. Everything else is 1, with the reason on the first line.
The installer and the CI job both fail on that code, which is what makes it an answer rather than a report.

## The schedule

Hourly on the UTC hour, and the 02:00 UTC run takes `--daily`. That is `deploy/backup/crontab`'s rule, restated in `server/src/recovery/schedule.ts`
and nowhere else. A slot is a time of day, not "an hour after the last run finished", so a slow run does not push the later ones back. A machine that
was off across several slots runs **once** when it comes back, not once per missed hour.

## The state, and why it is a file

`C:\ProgramData\Kelancare\Recovery\state.json`, written temp-then-rename after every attempt: the last run, the last success, the last failure with the
shell's own reason code, the key check with the date it last answered OK, the rehearsal with its result, the target's presence, and the next due time.

It is a file and not a database row because **the database is the thing that may be broken**. A clinic whose PostgreSQL will not start still needs the
answer to "did last night's backup run", and the process that can give it is the one that is not allowed to depend on the database to answer.

## The heartbeat, and the one writer

`C:\ProgramData\Kelancare\Recovery\backup-heartbeat`, written by **this service** after every attempt, in the shape `server/src/shared/backup-heartbeat.ts`
already reads for `/health/ready`:

```json
{"outcome":"success","finished_at":"2026-12-19T17:04:00Z","reason":"","documents":3}
```

In the Docker installation `backup.sh` writes this file from its own EXIT trap, and there that is right: the container's whole job is the backup, so
"the file is fresh" and "the scheduler is alive" are one statement. Natively they are two, and a scheduler that died last week leaves its last good run
looking recent - `/health/ready` then reports backups that are fine on a machine where nothing is scheduled at all. So natively the service owns the
file, and its age is the service's age: a stale heartbeat means *the thing that runs backups is not running*, which is the failure a clinic will never
notice by itself. `backup.sh` still writes the same file inside its run; the service overwrites it a moment later with the same facts. One writer per
installation once the run is over.

It lives in `Recovery` and not in `Logs` for the same reason. A service that can rewrite the record of when it last backed up, in a directory it already
writes anyway, can hide its own failure; here the record sits beside the state it can be compared against, and `status` reads both.

## The five verdicts

| Verdict | What it means | What to do |
|---|---|---|
| `ok` | the newest backup succeeded and is recent | nothing |
| `late` | the service is ticking, and the newest success is older than two hours | read the log; a run is failing without recording a failure |
| `failing` | the last attempt failed, and it is newer than the last success | read the reason: `backup-target` is the disk, `files-unencrypted` is a target written by an older version, `rls-bypass-missing` is a database role |
| `blocked` | two failures in a row | the same, and it is not a hiccup: `status` names the disk when the disk is the thing that is missing |
| `stalled` | nothing has ticked for two intervals plus ten minutes | the service is not running: `Get-Service clinic-recovery`, and its log |

Plus `never-run` (no state at all), `unreadable` (the state cannot be read, which is not a healthy machine) and `not-configured` (a demo installation,
which makes no backups by design).

## The 3am case: the backup disk is missing

The run still happens. `target-guard.sh` refuses **before** the dump (exit 2), `backup.sh`'s EXIT trap writes the failed heartbeat, and the service
records `backup-target` with the target's path, flips to `failing` immediately, logs one alert line, and waits for the next hourly slot. There is no
retry storm: a disk that is not plugged in does not become plugged in because a service tried harder. After two failures the verdict is `blocked`, so
`status` says the disk is not there rather than that the backup is late.

## The key media, and the rehearsal

The private key is not on this machine by design (`docs/operations/local-backup-keys.md`). The service records the key as `absent` when it cannot read
it, which is a state and not a failure, and it keeps the date it last answered OK - the go-live checklist asks for that date, so putting the stick away
must not clear it.

The rehearsal needs the key, so it runs only while the media is plugged in, on the 02:00 slot, when a month has passed. It restores the newest dump into
a scratch database on the same PostgreSQL, verifies it against the manifest with `verify-restore`, writes the §19.4 rows it can measure through
`rehearsal-record.sh`, and drops the scratch database. The decrypted documents are removed whether it passed or failed.

What it cannot measure is named rather than faked: §19.4's unreconciled financial totals, duplicate external submissions and the cloud RPO need a person
comparing a clinic's books or an upload path this installation does not have. A row saying NOT MEASURED would make every record a failure for a reason
nobody can fix, so those three are in `docs/operations/clinic-recovery.md` and not in the table.

## What the Windows job proves, and what it cannot

`windows-recovery.yml` runs on `windows-latest` after `native-stack.ps1` has brought the stack up, and asserts:

- a real encrypted dump and its manifest on a target on **another volume** (`D:`), with the heartbeat and the state written and `status` at `ok`;
- the target directory removed: the next run refuses before the dump, the heartbeat turns to `failed` with `backup-target`, `status` fails, and a
  second failure reads `blocked`;
- `check-key` proving the private key opens the newest dump, and the date recorded in the state;
- `rehearse` restoring into a scratch database, `verify-restore` passing, the record written with `Result: PASSED`, and no scratch database or
  decrypted workspace left behind.

It cannot prove, and does not claim: WinSW's service lifecycle across a real reboot (the runner is destroyed), SmartScreen and Defender reputation,
antivirus interference, how long an install takes on a clinic's hardware, and what Windows does to a service whose account is changed underneath it.
Those are named in the pull request rather than implied to be covered.

## What it needs from the installer

All of this is the setup's step 10 since #749 (`deploy/windows/setup/install-host.ps1`), which is what turned this from a service that could be
installed by hand in CI into one a clinic gets:

- `Host\bin\age.exe` and `Host\bin\WinSW.exe` (the installer's `Host\bin` step), and `Host\bin\rclone.exe` - `backup.sh` writes even a local target
  through rclone (`copyto`, `lsf`, `delete`), so it is needed with no off-site remote at all. The CI job does not download any of the three: they are
  pinned in one place, the installer's step, and a missing one fails the proof at its first step naming that step;
- `Recovery` and `Backups` created with the recovery account's ACLs (this script re-applies them, but the installer creates the tree);
- `BACKUP_TARGET_DIR`, `BACKUP_AGE_RECIPIENT`, `RECOVERY_KEY_FILE` and `BACKUP_HEARTBEAT_FILE` in `Configuration\.env` - the destination and the
  recipient from the setup's backup page, the recipient created by `deploy/windows/setup/create-backup-key.ps1` on the clinic's media;
- the scripts it runs: `deploy\backup` at `Host\app\deploy\backup`, and a shell at `Host\git\usr\bin\bash.exe`, which this script names as
  `RECOVERY_BASH` in the service definition because the service looks for Git Bash in `C:\Program Files\Git` and on the PATH, and neither is where an
  installation keeps it;
- `server\dist` built from the commit being installed - at `Host\app\dist` once installed, which is why `config.ts` resolves the program directory
  from what is on the disk.

## One limitation worth knowing

On Windows a kill is `TerminateProcess`, so a run the service stops at its timeout runs no shell trap: `backup.sh`'s EXIT trap does not write its
`backup_runs` row, and the record of that run is the one the service writes. The next successful run's row is what closes the gap, and `status` shows
the timeout in between.
