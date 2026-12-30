# Restoring a backup on this computer - what to do

**Read this first: this page has not been walked by a person yet.** Use it on a **disposable copy** - a machine, or a copy of this one, where losing
the data costs nothing - until it has been done once for real. Then it is a checked procedure rather than a draft.
([The full page](windows-restore-same-machine.md) has the reasons behind each step; this one is the doing.)

You need: the computer, the **USB key with the clinic's key file on it**, and about fifteen minutes. Have somewhere to write down two numbers.

Work in **one** PowerShell window, opened as administrator, and keep it open until the end.

---

## 1. Write down four things

```powershell
$Install  = 'C:\Program Files\KelanCare'
$Data     = 'C:\ProgramData\Kelancare'
$KeyMedia = 'E:\clinic-key\clinic-age.key'
$Stamp    = Get-Date -Format 'yyyyMMdd-HHmmss'
```

Change `$KeyMedia` to wherever your key file actually is, and `$Install` if the clinic was installed somewhere else. **You should see:** no red text.
**If not:** stop and read the error; nothing has been changed yet.

## 2. Stop the four services

```powershell
sc.exe stop clinic-worker; sc.exe stop clinic-api; sc.exe stop clinic-gateway; sc.exe stop clinic-recovery
```

**You should see:** `STOPPED` for each. **If not:** run `sc.exe query clinic-api` (and each of the others) until all four say `STOPPED`. Nothing
below is safe while the clinic is still writing.

## 3. Check the key opens the newest backup

```powershell
& "$Install\Host\node\node.exe" "$Install\Host\app\dist\cli\clinic-recovery.js" check-key --bundle-root "$Install\Host\app" --install-root $Install --data-root $Data
```

**You should see:** `key ok`. **If not:** the key on this media does not open the newest backup. Nothing has been changed. Try your other copy of the
key before going on - and do not continue with a key that does not open it.

## 4. Put the backup's documents in a side folder

Open the installation's own shell: `"$Install\Host\git\usr\bin\bash.exe"`. In it:

```sh
cd "/c/Program Files/KelanCare/Host/app"
sh deploy/backup/restore-documents.sh "/c/ProgramData/Kelancare/Backups/files/" "/e/clinic-key/clinic-age.key" "/c/ProgramData/Kelancare/Uploads.restored-$Stamp"
```

**You should see:** a line per document, and a count at the end. **If not:** it names the file it could not open; stop there. Nothing in the clinic's
own folders has been touched - this only writes the new side folder.

## 5. Make an empty database for the restored copy

Back in PowerShell:

```powershell
$env:PGPASSWORD = ((Get-Content "$Data\Configuration\.env" | Where-Object { $_ -like 'POSTGRES_PASSWORD=*' }) -replace '^POSTGRES_PASSWORD=', '').Trim()
& "$Data\Host\pgsql\bin\psql.exe" -h 127.0.0.1 -p 5432 -U postgres -d postgres -c "CREATE DATABASE clinic_system_restored"
Remove-Item Env:\PGPASSWORD
```

**You should see:** `CREATE DATABASE`. **If not:** `already exists` means an earlier attempt got this far - drop it and start again rather than
restoring into a half-written copy. Any other error: stop.

## 6. Restore the database into it

In the Git Bash window:

```sh
cd "/c/Program Files/KelanCare/Host/app"
sh deploy/backup/restore.sh "/c/ProgramData/Kelancare/Backups/hourly/<the newest .dump.age>" \
  --key "/e/clinic-key/clinic-age.key" \
  --target "postgresql://postgres:<owner password>@127.0.0.1:5432/clinic_system_restored" \
  --operator "Dr. <your name>" --reason "restore of <date>" \
  --files "/c/ProgramData/Kelancare/Uploads.restored-$Stamp" \
  --env-file "/c/ProgramData/Kelancare/Configuration/.env"
```

Take `<the newest .dump.age>` from `C:\ProgramData\Kelancare\Backups\hourly\` (or `daily\`), and `<owner password>` from
`Configuration\.env`, in the line that starts `DATABASE_MIGRATION_URL=` (the part between `postgres:` and `@`).

**You should see:** `verify-restore: OK` and no `PROBLEM` line. **If not:** it names what did not match. If it lists `missingFiles`, the documents and
the database disagree - stop and do not activate anything.

## 7. Point the clinic at the restored copy

```powershell
Copy-Item "$Data\Configuration\.env" "$Data\Configuration\.env.before-restore-$Stamp"
$lines = Get-Content "$Data\Configuration\.env" | ForEach-Object {
  if ($_ -match '^DATABASE_[A-Z_]+URL=(.*clinic_system)(\?.*)?$') { $_ -replace '/clinic_system(\?|$)', '/clinic_system_restored$1' } else { $_ }
}
Set-Content -LiteralPath "$Data\Configuration\.env" -Value $lines -Encoding utf8
Select-String -Path "$Data\Configuration\.env" -Pattern '^DATABASE_' | ForEach-Object { $_.Line }
```

**You should see:** five lines, each ending in `clinic_system_restored`. **If not:** a line that still says `clinic_system` did not match - read it,
and do not start the clinic until every one of the five is right. A line naming a different computer or a different database name is a connection
this page does not cover; ask before going on.

## 8. Check that it refuses changes - this is the important one

```powershell
sc.exe start clinic-api
$r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri 'https://clinic.local/api/v1/auth/login' -Body '{}' -ContentType 'application/json' -SkipHttpErrorCheck
$r.StatusCode
```

**You should see:** `503`, and `$r.Content` containing `recovery_mode`. That is the restored copy refusing to be changed - correct, and it stays
that way until step 9. **If not:** a 400, 401 or 500 means changes are getting through. Stop, and do not activate.

## 9. Activate it, with your name and the reason

```powershell
cd "$Install\Host\app"
$env:DATABASE_URL = ((Get-Content "$Data\Configuration\.env" | Where-Object { $_ -like 'DATABASE_MIGRATION_URL=*' }) -replace '^DATABASE_MIGRATION_URL=', '').Trim()
& "$Install\Host\node\node.exe" "dist\cli\recovery-activate.js" --operator "Dr. <your name>" --reason "restored from the backup of <date>"
Remove-Item Env:\DATABASE_URL
```

**You should see:** a line saying the installation is active. **If not:** it says why; nothing is lost, and step 10 has not happened.

**Exit code 3 is not a failed activation.** `recovery-activate` exits 3 when the activation **committed** and the command could not finish
reporting it - the installation is live, and only the report failed. Do not restore again: read `installation_states` to see who activated it and
when. Exit 1 is the refusal, and the clinic is still read-only.


## 10. Swap the documents in

```powershell
Rename-Item -LiteralPath "$Data\Uploads" -NewName "Uploads.before-restore-$Stamp"
Rename-Item -LiteralPath "$Data\Uploads.restored-$Stamp" -NewName "Uploads"
```

**You should see:** no error. **If not:** a program has a document open from `Uploads`; close it and run these two lines again. The old documents are
still on the disk as `Uploads.before-restore-<stamp>` - nothing is deleted.

## 11. Start the clinic and look at it

```powershell
sc.exe start clinic-worker; sc.exe start clinic-gateway; sc.exe start clinic-recovery
```

Then, in the clinic's page at `https://clinic.local`:

1. **Sign in as the Owner.** Everyone signs in again after a restore; that is normal.
2. **Open a patient who has a document, and open the document.** It opens.
3. **Open *Clinic data*, press *Back up now*.** The time of the last backup changes.
4. **Write a note on a patient and reload the page.** It is still there.

All four: the restore is done. Keep the old database (`clinic_system`) and the folder `Uploads.before-restore-<stamp>` for a week before anyone
deletes them - they are the way back if the restored copy turns out to be the wrong one.

**If something is wrong:** put `.env.before-restore-<stamp>` back over `.env`, swap the two `Uploads` folders back, start the four services again, and
the clinic is exactly where it was before step 7. Then tell us what you saw.

---

**What this does not bring back:** anyone's open session (everyone signs in again), and anything that was still queued at the time of the backup.
