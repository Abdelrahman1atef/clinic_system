# Restoring a clinic's backup on the same Windows machine

> **Do not use this runbook on real clinic data yet.** It has not been proved by following it on an installed Windows
> system. The sequence below is a draft. In particular, do not point the clinic at a restored database or overwrite
> live documents using these instructions. Walk the procedure against a disposable copy before any real cutover.
> The fixes and the required Windows walkthrough are tracked in [issue #772](https://github.com/Abdelrahman1atef/clinic_system/issues/772).

This is the procedure for an installation made by `KelanCare-Setup-0.1.0.exe` - the native stack under
`C:\Program Files\KelanCare` and its data under `C:\ProgramData\Kelancare` - when the clinic still has the machine and
needs its data back: a wrong deletion, a bad migration, a database that will not start. The replacement-hardware
procedure is the same restore followed by the same activation, run on the new machine
(`docs/operations/recovery.md`).

**What this has and has not been run against.** The restore path itself is proved on Windows by
`.github/workflows/windows-recovery.yml`, which takes a real encrypted backup, removes the target, checks the key and
restores into a scratch database with `verify-restore` passing. The steps below are that path written out for a person
at a clinic, with the native installation's own paths. They have not been walked end to end on a clinic's machine,
and the two places a walk would most likely correct them are named at the end.

## What a restore needs before it can start

Normal backups use the configured public recipient and keep running with the private-key media unplugged. Restore
and rehearsal need the private key on that media.

Network (UNC) backup destinations have not been tested end to end. Opening a share as the installer or an
administrator does not prove it will work. The Windows account the recovery service actually runs as (normally
`NT SERVICE\clinic-recovery`, which uses the computer identity on the network) must be able to read and write to the
share, with access at both the share and file-system level. Use a local or external drive unless those permissions
are in place and Back up now has produced an encrypted dump on the share.

| | Where it is |
|---|---|
| the clinic's `age` private key | the key media, not this machine (`RECOVERY_KEY_FILE` in `Configuration\.env` names the file it expects) |
| the backup to restore | `<BACKUP_TARGET_DIR>\hourly\<timestamp>.dump.age` and its `.manifest.json.age`, or `daily\` |
| the documents | `<BACKUP_TARGET_DIR>\files\` |
| the database owner's password | `Configuration\.env`, the password inside `DATABASE_MIGRATION_URL` |
| a name and a reason | required: the restored copy records who made it and why, and cannot be made writable without them |

The shell every command below runs in is the installation's own portable Git, because the restore scripts are shell
scripts and the machine has no Git of its own:

```
C:\Program Files\KelanCare\Host\git\usr\bin\bash.exe
```

(The path is `Host\git\usr\bin\bash.exe` under the folder the clinic chose. It is spelled out as
`C:\Program Files\KelanCare\...` below; adjust it if the installation went somewhere else.)

## 1. Stop the writers, and stop the backup service

```powershell
sc.exe stop clinic-worker
sc.exe stop clinic-api
sc.exe stop clinic-gateway
sc.exe stop clinic-recovery
```

`clinic-recovery` is stopped too: a restore must not race the hourly run that would write a new backup while the
database is being replaced. PostgreSQL stays up - it is where the restore lands.

## 2. Prove the key before anything is restored

```powershell
& "C:\Program Files\KelanCare\Host\node\node.exe" "C:\Program Files\KelanCare\Host\app\dist\cli\clinic-recovery.js" check-key --bundle-root "C:\Program Files\KelanCare\Host\app"
```

It decrypts the newest dump's first block with the key on the media and records the date in the service's state. `key
ok` is the answer you need; a key that does not open the newest dump is a key that will not open the copy you are about
to restore, and finding that out now costs a minute instead of an afternoon.

## 3. Make an empty database for the restored copy

`restore.sh` refuses to restore over the database this installation is running on, and it needs an empty target. On
the same machine that means a second database:

```powershell
$psql = "C:\ProgramData\Kelancare\Host\pgsql\bin\psql.exe"
& $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -c "CREATE DATABASE clinic_system_restored"
```

The restored copy is written there and nothing in the running clinic changes until step 6. If the restore goes wrong,
the clinic's current database is still the one it was.

## 4. Restore the database

In the installation's Git Bash, with the installation's own settings exported, so `restore.sh` sees the live
connection strings it refuses to overwrite and the two role passwords it needs:

```sh
cd "/c/Program Files/KelanCare/Host/app"
set -a; . /c/ProgramData/Kelancare/Configuration/.env; set +a
sh deploy/backup/restore.sh \
  "/c/ProgramData/Kelancare/Backups/hourly/<timestamp>.dump.age" \
  --key "/e/clinic-key/clinic-age.key" \
  --target "postgresql://postgres:<owner password>@127.0.0.1:5432/clinic_system_restored" \
  --operator "Dr. <name>" \
  --reason "restored after <what happened>" \
  --files "/c/ProgramData/Kelancare/Uploads"
```

What it does, in order, and what to read in its output: `db-roles` creates `clinic_app` and `clinic_bypass` on the
restored database; the dump loads with `--no-owner --no-privileges`; `recovery-arm.js` sets the restored copy to
`recovered`, which is **read-only**; `rls-check` runs as `clinic_app`; `verify-restore` counts the restored rows and
documents against the manifest. The run ends with `verify-restore: OK` and no `PROBLEM` line, or it says which of those
failed and leaves the copy unusable rather than half-restored.

`APP_DIR` defaults to `/app` inside the backup image; here it must be the installation's program directory, which is
why the command is run from `Host\app` - `restore.sh` runs `db-roles`, `rls-check`, `recovery-arm` and `verify-restore`
out of `<APP_DIR>/dist/cli`.

## 5. Restore the documents

```sh
sh deploy/backup/restore-documents.sh \
  "/c/ProgramData/Kelancare/Backups/files/" \
  "/e/clinic-key/clinic-age.key" \
  "/c/ProgramData/Kelancare/Uploads"
```

It decrypts every document back into `Uploads` and deletes nothing from the source. A clinic that has never uploaded
a document restores zero files, which is a correct restore and not a failure.

## 6. Point the installation at the restored database

The running clinic reads its connection strings from `Configuration\.env` at service start. Copy the file first
(`Copy-Item .env .env.before-restore`), then change the three that name the database - `DATABASE_URL`,
`DATABASE_BYPASS_URL`, `DATABASE_MIGRATION_URL` - so each names `clinic_system_restored` instead of `clinic_system`.
Nothing else in the file changes, and the passwords stay as they are.

## 7. Activate it, or it stays read-only

A restored copy refuses every write, and every session minted before the restore, until an operator activates it on the
machine, with their name and a reason. That is the guard against a recovered copy quietly becoming a second writable
clinic (`docs/operations/recovery.md`). Activation runs on the **owner** connection - `clinic_app` deliberately cannot
lift its own freeze:

```powershell
cd "C:\Program Files\KelanCare\Host\app"
$env:DATABASE_URL = "<the DATABASE_MIGRATION_URL from .env>"
& "C:\Program Files\KelanCare\Host\node\node.exe" "dist\cli\recovery-activate.js" --operator "Dr. <name>" --reason "restored from the backup of <date>; the previous copy is kept at clinic_system"
```

If the arming in step 4 failed, `restore.sh` already refused and said the data is restored but not armed. Start
nothing until that is fixed.

## 8. Start the clinic and check it

```powershell
sc.exe start clinic-api
sc.exe start clinic-worker
sc.exe start clinic-gateway
sc.exe start clinic-recovery
```

Then open `https://clinic.local`, sign in as the Owner (everyone has to sign in again: sessions are not part of a
backup), and open a patient with documents. *Clinic data* shows the destination and the last successful backup - the
first run after a restore is the one that proves the service is backing up the restored copy.

## What a same-machine restore does not do

- **It does not retire the copy it replaced.** `clinic_system` is still on the disk with the data it had. Drop it when
  the restored copy is confirmed (`DROP DATABASE clinic_system`), and keep it until then: it is the only way back if the
  restored copy turns out to be the wrong one.
- **It does not fence anything.** The product has no way to prove the old data is gone, and `docs/operations/recovery.md`
  says so rather than implying otherwise.
- **It does not bring back queued work.** Redis is not part of a backup: pending invitations and queued jobs are lost,
  and everyone signs in again.
- **It does not prove the backup was recent.** The age of the newest dump is on *Clinic data* and in the backup's own
  manifest; a restore of yesterday's copy is a restore of yesterday's copy.

## Where this page is most likely to need correcting

Named rather than hidden, because the next person to walk it should fix the page rather than work around it:

1. the exact form `restore.sh` receives `DATABASE_*` on Windows (the `.env` is CRLF and Git Bash sources it as-is);
2. whether the owner password inside `DATABASE_MIGRATION_URL` is enough for `psql -U postgres` in step 3, or the
   installation's own `postgres` password has to be read from `pgpass` first.
