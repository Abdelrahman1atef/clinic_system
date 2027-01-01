# Every artefact the install writes, who writes it, and who has to read it

This is the inventory behind a class of defect that has now cost two installs, found one at a time on a real machine:

- on the **host**, the gateway's root certificate sat on disk and the account the API runs as could not open it, so pairing answered
  "this installation has no root certificate";
- on the **joining machine**, `clinic-address.json` was written for Administrators and SYSTEM only, so the app that reads it died on launch
  with an uncaught `EPERM`.

Both are one shape: **the setup writes a file under an account, or with an ACL, that the component which later reads it does not have.** One
artefact at a time is how we got here, so this file lists them all, and every new artefact is expected to be added to it in the same change that
writes it.

Two rules come out of it, and both are enforced by checks rather than by this table:

1. **The ACL names every reader.** A file's ACL is a list of accounts, and a reader that is not in it is a defect even when the file is right there.
   Where a directory can carry the grant, the grant goes on the directory (inheritance cannot be forgotten); a per-object grant is used only where
   the directory's set is deliberately wider or narrower, and the comment says what is deliberately not granted.
2. **The install proves it as the account that reads it.** A file existing, or an `icacls` exit code of 0, is not proof: both were true on both
   machines above. The proof is the product doing the thing - the readiness check for a host, the app starting for a workstation - and where an
   artefact cannot be proved that way, this file says so and why.
3. **A check that runs as an administrator proves nothing about the person who will use the clinic.** Every lane here runs as an administrator, so
   every ACL on the machine is open to it, and a check written that way passes on CI and fails on a receptionist's account - which is exactly how
   the joining machine's window case passed while the app died on launch. Where the reader is a person, the check reads the file as one: by the
   entry the account holds, or by running the thing as a standard user.

## The accounts

| Account | What it is |
|---|---|
| `BUILTIN\Administrators`, `NT AUTHORITY\SYSTEM` | the elevated setup, the uninstaller, and anything an operator runs "as administrator" |
| the **installing account** (`$env:USERNAME`) | named explicitly on the data directories, because a process started from a non-elevated shell carries a token in which `Administrators` is deny-only |
| `NT SERVICE\clinic-api`, `NT SERVICE\clinic-worker` | the API and the background worker (virtual service accounts) |
| `NT SERVICE\clinic-gateway` | Caddy behind WinSW |
| `NT SERVICE\clinic-recovery` | the backup and restore service |
| `NT AUTHORITY\NETWORK SERVICE` (or `SYSTEM`) | `kelancare-postgres` |
| `BUILTIN\Users` | **whoever signs in to the machine** - and therefore the account the desktop app runs as |
| the **app's user** | the interactive user who launches KelanCare; not an administrator, and not any of the service accounts |

## Host mode

`<install>` is `C:\Program Files\KelanCare`, `<data>` is `C:\ProgramData\Kelancare`.

| # | Artefact | Written by (account) | ACL it lands with | Read later by (account) | Opens? |
|---|---|---|---|---|---|
| 1 | `<install>\Host\{app,node,bin,git,pgsql}`, `\gateway`, `\web` | setup, elevated | inherits Program Files; `clinic-api`/`clinic-worker` RX on `app`, `node`, `bin`; `clinic-gateway` RX on `web`, `gateway`, `bin`; `clinic-recovery` RX on `Host`; the database account RX on `pgsql` | the five services | yes |
| 2 | `<data>` itself | setup, elevated | `Administrators`, `SYSTEM` inheritable, plus the machine's built-in `Administrator` that `icacls` adds | administrators | yes (by design: no person's account is named) |
| 3 | `<data>\Database` (cluster, logs, `postgresql.conf`) | setup, elevated; then `kelancare-postgres` | `NETWORK SERVICE`/`SYSTEM` F + installing account F | `kelancare-postgres` | yes |
| 4 | `<data>\Uploads`, `Uploads\images` | setup, elevated; the API writes into it | `Administrators`/`SYSTEM`/installer F, `clinic-api`/`clinic-worker` M, `clinic-recovery` R (+ `DELETE` on `Uploads` itself) | api, worker, recovery | yes |
| 5 | `<data>\Logs` | setup; every service appends | `Administrators`/`SYSTEM`/installer F, api/worker M, recovery M, gateway M | api, worker, recovery, gateway | yes |
| 6 | `<data>\Configuration\.env` | `start.sh --init` under the setup, then rewritten by `native-stack` | `Administrators`/`SYSTEM` F, api/worker R, recovery R (explicit on the file, inheritance removed) | api, worker, recovery, the update driver (elevated) | yes |
| 7 | `<data>\Configuration\installation.json` | `write-installation-record.ps1`, elevated | inherits `Configuration` | the update gate (elevated), `qualify`/`measure` (elevated) | yes |
| 8 | `<data>\Configuration\recovery-code.txt` | `create-recovery-code.ps1`, elevated | `Administrators` only, inheritance removed | `reset-admin.cmd` from the elevated Start Menu shortcut | yes (by design) |
| 9 | `<data>\Secrets` | setup, elevated | `Administrators`/`SYSTEM`/installer F, api/worker/gateway R inheritable | api, worker, gateway | yes |
| 10 | `<data>\Secrets\platform-master-key.json` | `start.sh --init`, elevated | inherits `Secrets` | `clinic-api` (its master key) | yes |
| 11 | `<data>\Secrets\caddy\**` - the authority and its **private key** | `clinic-gateway` | `Administrators`/`SYSTEM`/installer F, `clinic-gateway` M | gateway | yes |
| 11a | `<data>\Secrets\caddy\pki\authorities\local\root.crt` | `clinic-gateway` (when it first serves) | as row 11 - **no entry for `clinic-api`** | `clinic-api`, when it mints a pairing code | **NO** - see defect A |
| 12 | `<data>\Keys\identity.key` | `installation-mint` under the setup; then `hardenKeyFile` (`/inheritance:r`) | `Administrators`/`SYSTEM`/installer, plus `clinic-recovery` R added by `Grant-KeyFileReader` | `verify-restore` under `clinic-recovery` | yes |
| 13 | `<data>\Recovery\` (root: `state.json`, `config.json`) | `install-recovery-service.ps1`, elevated; then `clinic-recovery` | `Administrators`/`SYSTEM`/installer F, `clinic-recovery` F | `clinic-recovery` | yes |
| 13a | `<data>\Recovery\published\installed.json` | `install-recovery-service.ps1`, elevated | inherits `published`, which grants `clinic-api`/`clinic-worker` R | `clinic-api` (`RECOVERY_INSTALLED_FILE`), to answer "is a backup service installed here" | yes - **was defect B, fixed** |
| 14 | `<data>\Recovery\published\` (`status.json`, backup index, `backup-heartbeat`) | `clinic-recovery` | inherits row 13, plus `clinic-api`/`clinic-worker` R on `published` | `clinic-api` (readiness, the Clinic Data screen) | yes |
| 15 | `<data>\Recovery\requests\` | `clinic-api` | inherits row 13, plus api/worker M on `requests` | `clinic-recovery` | yes |
| 16 | `<data>\Backups\`, and the backup target on the other disk | `clinic-recovery` | recovery F (+ installing account, administrators, SYSTEM) | `clinic-recovery`, restore | yes |
| 17 | `<data>\Updates\<version>\`, `<data>\apply-journal.json` | the operator or the update CLI, elevated | inherits row 2 | the update CLI and `apply-update.ps1`, elevated | yes |
| 18 | `<data>\trusted-root.json` | `trust-root.ps1`, elevated | inherits row 2, plus `BUILTIN\Users` R on the file itself | the desktop app, as the interactive user (`ca.js`) | yes - **was defect C, fixed** |
| 19 | `<data>\firewall-rule.json` | `firewall-rule.ps1`, elevated | inherits row 2 | `firewall-rule.ps1 -Remove`, at uninstall (elevated) | yes |
| 20 | `%ProgramData%\ClinicInstaller\{state.json, logs, installation-record.md}` | the older Docker install path, elevated | inherits `C:\ProgramData` (Users read) | `qualify`/`measure` (elevated) | yes |
| 21 | the hosts line `127.0.0.1 <clinic name>` | `native-stack` step 9, elevated | the hosts file's own ACL | the DNS resolver, in every process | yes |
| 22 | the clinic's root certificate in `LocalMachine\Root` | `trust-root.ps1`, elevated | the machine store | the TLS stack of every process, including the app | yes |
| 23 | the inbound firewall rule for 443 | `firewall-rule.ps1`, elevated | the Windows Firewall store | the Windows Firewall service | yes |
| 24 | services `kelancare-postgres`, `clinic-api`, `clinic-worker`, `clinic-gateway`, `clinic-recovery` | the setup, elevated (`sc.exe`, WinSW, `Win32_Service.Change`) | the service control manager's descriptor, plus the `query status`/`start`/`stop` grant to `clinic-recovery` | the SCM, the services themselves | yes |
| 25 | Start Menu shortcuts, including "Reset the administrator password" (elevated) | the setup, elevated | the Start Menu's own ACL | the user who clicks it | yes |
| 26 | the uninstall registration and `<install>` itself | electron-builder's NSIS section, elevated | per-user install registry keys | the uninstaller, elevated | yes |
| 27 | `%TEMP%\kelancare-clinic.txt`, `kelancare-owner-password.txt`, the pairing-code file | the setup, elevated, into the installing user's `%TEMP%` | the user's own profile | elevated child processes; deleted after use | yes (a leftover is the installing user's to read) |

## Join mode (a workstation)

| # | Artefact | Written by (account) | ACL it lands with | Read later by (account) | Opens? |
|---|---|---|---|---|---|
| 28 | `<install>` - the shell only | the setup, elevated | Program Files (`Users` RX) | the app, as the user | yes |
| 29 | `<data>\clinic-address.json` | `join-host.ps1`, elevated | `SYSTEM` F, `Administrators` F, inheritance removed | **the app, as the interactive user** (`address.js`) | **NO** - see defect D |
| 30 | `<data>\hosts-entry.json` | `join-host.ps1`, elevated | inherits `C:\ProgramData` (`Users` RX) | `unjoin-host.ps1`, at uninstall (elevated) | yes |
| 31 | the hosts line that resolves the clinic's name | `join-host.ps1`, elevated | the hosts file's own ACL | the resolver | yes |
| 32 | `<data>\trusted-root.json` | `trust-root.ps1`, elevated | inherits `C:\ProgramData` on a machine with no host install (`Users` RX) | the app, as the user | yes |
| 33 | the clinic's root certificate in `LocalMachine\Root` | `trust-root.ps1`, elevated | the machine store | the app's TLS stack | yes |
| 34 | `<data>` itself | `join-host.ps1` (`New-Item -Force`), elevated | inherits `C:\ProgramData` (`Users` RX) - **unlike a host**, where row 2 is closed | the app (row 29 is inside it) | yes |

## Written later: first run, update, repair, uninstall

| # | Artefact | Written by (account) | ACL it lands with | Read later by (account) | Opens? |
|---|---|---|---|---|---|
| 35 | `%APPDATA%\clinic-desktop\` (Chromium profile, the downloaded `clinic-local-ca.crt`) | the app, as the user | the user's profile | the app | yes |
| 36 | `<data>\trusted-root.json` written by the app's own "install the certificate" button | the app, as the user | **the write is refused** on a host (row 2) | the uninstaller, to remove what the product added | **NO** - the write fails, so the root the app adds is never recorded, and the uninstaller leaves it behind (see defect C) |
| 37 | service definitions, `installation.json`, the journal, the continuation scheduled task | the update driver, elevated | as rows 7, 17, 24 | the update driver, the SCM | yes |
| 38 | the ACL sets above, re-written | `native-stack -ServicesOnly` (the repair), elevated | as above | the services | yes, as long as any new grant is in the repair path too |
| 39 | everything above, removed | the uninstaller, elevated | - | - | yes |

## What the install proves, and what it does not

**Host.** `deploy/windows/setup/assert-clinic-ready.ps1` (PR #1243) signs in as the Owner and asks the clinic for a pairing code and for its
backup status. That exercises rows 11a and 13a as `clinic-api`, through the product, and it is the check this file expects every host install to
end with. It cannot see rows that no screen reads.

Two artefacts are proved by the install without a screen, because the product has no way to ask:

- row 13a: `install-recovery-service.ps1` reads the API accounts' read back off the marker after writing it, and the install lane reads the marker
  by the path its own `.env` names, asking the file for `clinic-api`'s entry rather than opening it as an administrator;
- row 18: `native-stack.ps1` step 9 reads the record back for `BUILTIN\Users`, so an install whose record no person can open fails there instead
  of at the app's first screen. What it still cannot prove is the app's own read - that is the app's, and it is row 18's remaining gap.

**Join.** `desktop/installer/test-join-window.mjs` launches the installed shell and asserts it reaches the recorded origin. That exercises row 29
as the app's user - but only when the user is not an administrator, which is why the check has to run as a standard user to be worth anything: on
a runner whose account is in `Administrators`, row 29 passes while a clinic's receptionist gets `EPERM`. The check therefore has to run the app as
a **standard local user**, created for the purpose.

**Not provable this way, and why:**

- row 27 (the temporary answer files): they are deleted, and a check would have to race the setup. What is checked instead is that they are gone
  when the install finishes.
- row 22/33 (the store): the install checks the store holds the thumbprint, which is the product's own answer; it cannot ask the TLS stack of a
  process that has not started yet.
- row 36: the app's own write to a directory only administrators may write is *designed* to fail; what is wrong is the consequence (the root is
  added without a record), and the fix is to record it where the app can, not to widen the directory.

## The four that are wrong

**A. `root.crt` - the API cannot read the clinic's own root.** Writer: `clinic-gateway`. Reader: `clinic-api`, which opens it to answer a pairing
code. The directory's set is deliberately closed because the authority's private key is in the same tree, so this is a per-object grant: read and
traverse on the four directories between the storage root and the certificate, read on `root.crt` alone, and nothing on the key beside it.
**In flight: PR #1243 (`deploy/windows/setup/grant-local-ca.ps1`).**

**B. `Recovery\installed.json` - the API cannot see that a backup service is installed.** Writer: `install-recovery-service.ps1`, elevated.
Reader: `clinic-api`, through `fs.existsSync` (`server/src/modules/backup/local-recovery.ts`), which answers *false* for a file it may not stat.
So a machine with a registered, running backup service reports `not-installed`, and `assert-clinic-ready.ps1` (row 13a's check) fails the install
with "THIS MACHINE HAS NO BACKUP SERVICE THE CLINIC CAN SEE" and tells the operator to restart the API - which changes nothing, because the cause
is an ACL. **Fixed:** the marker moved into `Recovery\published`, the one directory under `Recovery` the API is already granted read on, and
`RECOVERY_INSTALLED_FILE` follows it; the installer reads the API accounts' access back off the file, and the old file at the root of `Recovery`
is removed. An installation made before the change picks it up on the next setup run, which rewrites the `.env` anyway.

**C. `trusted-root.json` - the app cannot read the record the installer wrote.** Writer: `trust-root.ps1`, elevated. Reader: `ca.js`, as the
user. The read failure is caught and treated as "no record", so the clinic's screen says the installer left no record on a machine where it did,
and the app's own fallback install cannot record what it added (row 36), leaving a root in the store that the uninstaller will not remove.
**Fixed:** a read entry for `BUILTIN\Users` on that one file, written by the script that writes the record and read back by SID - it holds an
address, a thumbprint and a SHA-256, no secret. Write is deliberately not granted, because the record is what tells the uninstaller which
certificate is this product's to remove, and `native-stack.ps1` step 9 now refuses an install whose record a person cannot open. Row 36 is still
open, in its own issue: #1250, because recording an install the *app* performed needs the same elevation that adds the certificate.

**D. `clinic-address.json` - the app cannot read the address the join wrote.** Writer: `join-host.ps1`, elevated. Reader: `address.js`, as the
user, which throws and takes the app down on launch. **In flight: a task fixing the join machine's address file and the crash.** The existing case
in `test-join-workstation.ps1` asserts the opposite ("readable by SYSTEM and Administrators alone"), so it certifies the defect and has to be
changed with the fix.

## Where the fixes overlap with what is in flight

- PR #1243 owns A, and it also adds the host's end-of-install readiness check. Nothing here duplicates either; the table is the reason both exist,
  and B has to land with it or the readiness check refuses every host install it is added to.
- The join task owns D and the crash. The table's contribution there is the row, the reason the existing case passes on a runner and fails on a
  clinic's machine, and the standard-user check.
- C and B are not in flight and are this change's own.
