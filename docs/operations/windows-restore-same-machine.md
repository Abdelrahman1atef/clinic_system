# Restoring a clinic's backup on the same Windows machine

> **Do not use this runbook on real clinic data yet.** Nobody has walked it on an installed Windows system, so it is still a draft - and a draft
> that overwrites live documents or repoints a running clinic is not a document to learn on. Walk it against a disposable copy first.
> The warning comes off when a person has done that, not when we think the page is right. [Issue #772](https://github.com/Abdelrahman1atef/clinic_system/issues/772)
> tracks the walkthrough; [the checklist](windows-restore-checklist.md) is the one-page version of this page, written for the person doing it.

This is the procedure for an installation made by `KelanCare-Setup-0.1.0.exe` when the clinic still has the machine and needs its data back: a wrong
deletion, a bad migration, a database that will not start. Replacement hardware runs the same restore and the same activation on the new machine
(`docs/operations/recovery.md`).

The restore path itself is proved on Windows by `.github/workflows/windows-recovery.yml` - a real encrypted backup, the target removed, the key
checked, a restore into a scratch database, `verify-restore` passing. This page is that path written out for a person at a clinic, with the
installation's own paths. What has not happened is a person following it on a machine.

## Before you start

Four values, set once in the PowerShell window you will use for the whole procedure. Every command below uses them, so this is the only place you
type a path.

```powershell
$Install  = 'C:\Program Files\KelanCare'                  # the folder the setup installed into
$Data     = 'C:\ProgramData\Kelancare'                    # the clinic's data, always here
$KeyMedia = 'E:\clinic-key\clinic-age.key'                # the private key on the removable media
$Stamp    = Get-Date -Format 'yyyyMMdd-HHmmss'            # the name this restore's staging folder gets
```

You also need:

- the private key on its media. Normal backups use the configured public recipient and keep working with the media unplugged; **restore and
  rehearsal do not** - they decrypt, and only the private key can.
- the database owner's password: it is in `$Data\Configuration\.env`, in `DATABASE_MIGRATION_URL` (and as `POSTGRES_PASSWORD` for the `postgres`
  superuser, which is what step 4 connects as).
- a name and a reason. The restored copy records who made it and why, and cannot be made writable without them.

Two things this page assumes, both true of a setup made by the installer:

- the shell is the installation's own portable Git, `$Install\Host\git\usr\bin\bash.exe`, because the restore scripts are shell scripts and the
  machine has no Git of its own. Every `sh ...` command below runs in that shell, started as administrator.
- the database tools are in `$Data\Host\pgsql\bin`. They live with the data, not with the program, because PostgreSQL reads its own path in the
  system code page and the installation folder may have a name it cannot read.

**A network (UNC) backup destination has not been tested end to end.** Opening a share as an administrator does not prove the recovery service can
use it: that service runs as `NT SERVICE\clinic-recovery` and reaches the share as the computer, and it needs access at both the share and the
file-system level. Use a local or external drive unless those permissions are in place and *Back up now* has already produced a dump on the share.

## 1. Stop the writers, and stop the backup service

```powershell
sc.exe stop clinic-worker
sc.exe stop clinic-api
sc.exe stop clinic-gateway
sc.exe stop clinic-recovery
```

`clinic-recovery` stops too: a restore must not race the hourly run that would write a new backup while the database is being replaced. PostgreSQL
stays up - it is where the restore lands. `sc.exe stop` returns before the service has stopped; wait until `sc.exe query <name>` says `STOPPED` for
all four before going on.

## 2. Prove the key before anything is restored

```powershell
& "$Install\Host\node\node.exe" "$Install\Host\app\dist\cli\clinic-recovery.js" check-key `
  --bundle-root "$Install\Host\app" --install-root $Install --data-root $Data
```

`--install-root` and `--data-root` are not optional on an installation outside `C:\Program Files`: without them the CLI looks for the backup tools
under `C:\Program Files\Kelancare\Host\bin` and answers `age: command not found` instead of checking the key.

It decrypts the newest dump's first block with the key on the media and records the date in the service's state. The answer you need is `key ok`. A
key that does not open the newest dump will not open the copy you are about to restore, and finding that out now costs a minute instead of an
afternoon.

## 3. Restore the documents into a staging folder

**Not into `Uploads`.** The verification in step 5 looks for the restored data's documents in the folder it is given. Point it at the live
`Uploads` and it checks the documents that are already there - a pass that says nothing about the backup, and one that is silent precisely when the
clinic's documents are the thing that was lost.

```sh
cd "/c/Program Files/KelanCare/Host/app"
sh deploy/backup/restore-documents.sh \
  "/c/ProgramData/Kelancare/Backups/files/" \
  "/e/clinic-key/clinic-age.key" \
  "/c/ProgramData/Kelancare/Uploads.restored-$Stamp"
```

It decrypts every document into that folder and deletes nothing from the source. A clinic that has never uploaded a document restores zero files,
which is a correct restore and not a failure. Note the folder it created: it is `$Data\Uploads.restored-<stamp>`, and step 5 verifies against it.

## 4. Make an empty database for the restored copy

`restore.sh` refuses to restore over the database this installation runs on, and it needs an empty target. On the same machine that means a second
database. It connects as the `postgres` superuser, whose password is in the installation's own `.env`:

```powershell
$env:PGPASSWORD = ((Get-Content "$Data\Configuration\.env" | Where-Object { $_ -like 'POSTGRES_PASSWORD=*' }) -replace '^POSTGRES_PASSWORD=', '').Trim()
& "$Data\Host\pgsql\bin\psql.exe" -h 127.0.0.1 -p 5432 -U postgres -d postgres -c "CREATE DATABASE clinic_system_restored"
Remove-Item Env:\PGPASSWORD
```

That reads the file as text and takes one value out of it; it does not run the file. `CREATE DATABASE` is the answer you need; `already exists`
means a previous attempt got this far, and you should drop it and start again rather than restore into a half-written database.

## 5. Restore the database

In the installation's Git Bash. `--env-file` hands the installation's settings to the script **as data**: it reads them a line at a time, nothing in
the file is executed, and the CRLF endings the installer writes are handled. Do not source the file into the shell.

```sh
cd "/c/Program Files/KelanCare/Host/app"
sh deploy/backup/restore.sh \
  "/c/ProgramData/Kelancare/Backups/hourly/<timestamp>.dump.age" \
  --key "/e/clinic-key/clinic-age.key" \
  --target "postgresql://postgres:<owner password>@127.0.0.1:5432/clinic_system_restored" \
  --operator "Dr. <name>" \
  --reason "restored after <what happened>" \
  --files "/c/ProgramData/Kelancare/Uploads.restored-$Stamp" \
  --env-file "/c/ProgramData/Kelancare/Configuration/.env"
```

What it does, in order, and what to read in its output: `db-roles` creates `clinic_app` and `clinic_bypass` on the restored database; the dump loads
with `--no-owner --no-privileges`; `recovery-arm.js` sets the restored copy to `recovered`, which is **read-only**; `rls-check` runs as `clinic_app`;
`verify-restore` counts the restored rows and the documents in the folder `--files` named. The run ends with `verify-restore: OK` and no `PROBLEM`
line, or it says which of those failed and leaves the copy unusable rather than half-restored.

`APP_DIR` defaults to `/app` inside the backup image; here it must be the installation's program directory, which is why the command runs from
`Host\app` - the script runs `db-roles`, `rls-check`, `recovery-arm` and `verify-restore` out of `<APP_DIR>/dist/cli`.

A `missingFiles` list means the documents and the database do not agree: the folder named by `--files` does not hold what the restored rows point at.
Fix that before going on - do not activate a copy whose documents are missing.

## 6. Point every database connection at the restored copy

The clinic reads its connection strings from `$Data\Configuration\.env` at service start. Copy the file first, then change **every** `DATABASE_*`
URL that names the old database - there are five, and the two that are easy to miss are the queue and the session store:

| key | what it carries |
|---|---|
| `DATABASE_URL` | the API's own connection, as `clinic_app` |
| `DATABASE_BYPASS_URL` | the privileged connection, as `clinic_bypass` |
| `DATABASE_MIGRATION_URL` | the owner connection, as `postgres` |
| `DATABASE_SESSION_STORE_URL` | sessions, rate limits, claim and lock tables |
| `DATABASE_QUEUE_URL` | the job queue |

```powershell
Copy-Item "$Data\Configuration\.env" "$Data\Configuration\.env.before-restore-$Stamp"
$lines = Get-Content "$Data\Configuration\.env" | ForEach-Object {
  if ($_ -match '^DATABASE_[A-Z_]+URL=(.*clinic_system)(\?.*)?$') { $_ -replace '/clinic_system(\?|$)', '/clinic_system_restored$1' } else { $_ }
}
Set-Content -LiteralPath "$Data\Configuration\.env" -Value $lines -Encoding utf8
Select-String -Path "$Data\Configuration\.env" -Pattern '^DATABASE_' | ForEach-Object { $_.Line }
```

Read the last output. Every `DATABASE_*` line must now end in `clinic_system_restored`. A URL that names a *different* host, port or database is
left alone by that command on purpose - if one exists, it is a connection this page does not know about, and it has to be dealt with before the
clinic starts: a queue still pointed at the old database is a clinic writing its jobs into the copy it thinks it retired.

Nothing else in the file changes, and the passwords stay as they are.

## 7. Prove it is read-only before you activate it

The freeze is enforced by the API, not by the database: while the copy is `recovered`, every write is refused with HTTP 503 and
`"code":"recovery_mode"`. Start the API alone - it is now pointed at the restored database by the `.env` you just changed - and try one write:

```powershell
sc.exe start clinic-api
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri 'https://clinic.local/api/v1/auth/login' -Body '{}' -ContentType 'application/json' -SkipHttpErrorCheck
$r.StatusCode   # 503
$r.Content      # {"code":"recovery_mode", ...} - the copy is armed and refuses writes
```

503 with `recovery_mode` is the pass. A 400, a 401 or a 500 means the write reached the application: stop, and do not activate until you know why.
Reads are served throughout - a page that answers is not the question here, a write is.

## 8. Activate it, or it stays read-only

Activation runs on the **owner** connection - `clinic_app` deliberately cannot lift its own freeze:

```powershell
cd "$Install\Host\app"
$env:DATABASE_URL = ((Get-Content "$Data\Configuration\.env" | Where-Object { $_ -like 'DATABASE_MIGRATION_URL=*' }) -replace '^DATABASE_MIGRATION_URL=', '').Trim()
& "$Install\Host\node\node.exe" "dist\cli\recovery-activate.js" --operator "Dr. <name>" --reason "restored from the backup of <date>; the previous copy is kept at clinic_system"
Remove-Item Env:\DATABASE_URL
```

If the arming in step 5 failed, `restore.sh` already refused and said the data is restored but not armed. Start nothing until that is fixed.

**Restore onto the machine you intend, because the data cannot tell you it is the right one.** Activation does not verify that a transfer's
recorded destination is the computer it is running on: `to_installation` is an identifier with no binding to this machine's key, and after a
restore both the transfer row and the identity row come from the archive, so there is nothing local to check it against. A restore onto the wrong
computer activates there, as the clinic, and nothing in this path refuses it.

**Exit code 3 is not a failed activation.** `recovery-activate` exits 3 when the activation **committed** and the command could not finish
reporting it - the installation is live, and only the report failed. Do not restore again: read `installation_states` to see who activated it and
when. Exit 1 is the refusal, and the clinic is still read-only.


## 9. Cut the documents over

The restored documents are in `$Data\Uploads.restored-<stamp>`; the clinic reads `$Data\Uploads`. Swap the two names, so the old documents are still
on the disk under their own name:

```powershell
Rename-Item -LiteralPath "$Data\Uploads" -NewName "Uploads.before-restore-$Stamp"
Rename-Item -LiteralPath "$Data\Uploads.restored-$Stamp" -NewName "Uploads"
Get-ChildItem -LiteralPath "$Data\Uploads" | Measure-Object | Select-Object -ExpandProperty Count
```

Two renames, not a copy: nothing is deleted, and the old documents stay exactly where they were under `Uploads.before-restore-<stamp>` until you are
sure. The count is what you compare with what step 5 reported.

## 10. Start the clinic and check it

```powershell
sc.exe start clinic-worker
sc.exe start clinic-gateway
sc.exe start clinic-recovery
```

(`clinic-api` was started in step 7; if you stopped it, start it first.)

Then open `https://clinic.local`, sign in as the Owner - everyone has to sign in again, sessions are not part of a backup - and:

1. open a patient with documents, and open one of the documents. It opens: the staging folder became `Uploads` and the restored rows point at it.
2. *Clinic data* shows the backup destination and the last successful backup. The first run after a restore is the one that proves the service is
   backing up the restored copy, so press *Back up now* and watch the time change.
3. Make one change you can see - a note on a patient - and reload. It saves: the copy is activated.

## If it goes wrong

In this order, and the first one first:

1. **The restored copy is wrong.** Stop `clinic-api`. Put `$Data\Configuration\.env.before-restore-<stamp>` back over `.env`, so the clinic points at
   `clinic_system` again. Put the documents back: `Rename-Item "$Data\Uploads" "Uploads.restored-$Stamp"` then
   `Rename-Item "$Data\Uploads.before-restore-$Stamp" "Uploads"`. Start the services. The clinic is where it was before step 6.
2. **The documents are wrong but the database is right.** Only step 9 is undone: swap the two folders back and restart `clinic-api` and
   `clinic-worker`.
3. **The key does not open the newest dump** (step 2). Nothing has been changed yet. Try the other key media, and check the dump's date - restoring
   an older backup is a decision, not a workaround.

## What a same-machine restore does not do

- **It does not retire the copy it replaced.** `clinic_system` is still on the disk with the data it had, and so are the documents under
  `Uploads.before-restore-<stamp>`. Drop the database and delete the folder when the restored copy is confirmed, and keep both until then: they are
  the only way back if the restored copy turns out to be the wrong one.
- **It does not fence anything.** The product has no way to prove the old data is gone, and `docs/operations/recovery.md` says so rather than
  implying otherwise.
- **It does not bring back queued work.** Redis is not part of a backup: pending invitations and queued jobs are lost, and everyone signs in again.
- **It does not prove the backup was recent.** The age of the newest dump is on *Clinic data* and in the backup's own manifest; a restore of
  yesterday's copy is a restore of yesterday's copy.

## Where this page is most likely to need correcting

Named rather than hidden, because the next person to walk it should fix the page rather than work around it. The two doubts the first draft carried
are answered in the steps above (the `postgres` password is in the `.env` as `POSTGRES_PASSWORD`; the settings reach `restore.sh` through
`--env-file` and are never sourced). What is left is what only a machine can answer:

1. whether `verify-restore` opens the staged documents through the same storage driver the clinic uses, or needs `STORAGE_DRIVER`/`UPLOAD_DIR`
   named on the restore's command line as well as `--files`;
2. whether the running `clinic-api` picks up the activation without a restart - the freeze is read per request, so it should, and step 10's third
   check (a note that saves) is what proves it rather than assuming it;
3. the exact moment PostgreSQL releases the old `Uploads` folder on a machine where a document was open in another program - the rename in step 9
   fails rather than waits, and the answer is to close the program rather than to copy over it.
