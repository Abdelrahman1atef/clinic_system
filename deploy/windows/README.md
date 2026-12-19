# Installing the clinic on this Windows machine

One script. It checks the machine, adds the clinic's name to the hosts file, creates the installation's secrets, builds and starts the stack,
trusts the certificate, proves HTTPS answers, and creates the clinic and its Owner. It runs `deploy/local/start.sh` for the installation
itself - the same script the run sheet describes by hand - and owns the Windows parts around it.

## Run it

From a clone of this repository, in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-clinic.ps1
```

That is the demo installation: the clinic, HTTPS, the Owner, and **no backups** - no backup key, no backup disk. It fits on one machine with
nothing plugged in, and it says so in its output.

For a clinic installation, with backups:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-clinic.ps1 -Clinic
```

That one needs a USB stick (the backup key lives on it, never on this machine) and a disk that is not the system disk (the backup target).
The installer finds both, creates the two folders, and stops with what to plug in when one is missing. Its clinic name and Owner e-mail have
no defaults: it asks for them, because a clinic installation is the real one.

`-Country` (default `EG`), `-Currency` and `-Timezone` decide where the clinic operates; the last two default to whatever the country gives.

To look before you leap:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-clinic.ps1 -CheckOnly
```

`-CheckOnly` changes nothing. It writes one file - its own log, the one you would send back - and touches nothing else. On a machine with no
installation it runs the machine checks and stops. On a machine that already has one it reports that installation instead - the version of this checkout, the kind (demo or clinic), the clinic's names and Owner, the containers,
whether `/health/ready` answers, the start-up task, and where the record and the logs are - and exits 0 when the clinic answers, 1 when it
does not. That is the report to send when something looks wrong.

## What it needs

- Windows 10 build 19044 or newer, or Windows 11, 64-bit.
- Virtualization enabled in the firmware.
- WSL2 (`wsl --install` in an Administrator PowerShell, then a restart).
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) with the WSL2 backend. The installer starts it if it is installed and not
  running, and waits up to three minutes.
- [Git for Windows](https://git-scm.com/download/win) - `deploy/local/start.sh` is a shell script.
- 12 GB free on the system drive (6 GB is the floor), 8 GB of memory.
- Ports 80 and 443 free.

The installer asks for Administrator once, at the start, because it writes the hosts file and installs a certificate into the machine's Root
store. Everything after that runs in that elevated window.

## What it does, in order

| Step | What happens | A pass looks like |
| --- | --- | --- |
| 1 | The machine: Windows build, 64-bit, memory, free disk, virtualization, WSL2, Git Bash, ports 80/443, the repository files | every line reports, and nothing refuses |
| 2 | Docker Desktop | `docker info` answers with a server version |
| 3 | The clinic's name in `C:\Windows\System32\drivers\etc\hosts` | the line `127.0.0.1 clinic.local` is in the file - read back, not just announced |
| 4 | The installation's files (`deploy\.env`, its secrets) | the file exists and no `GENERATE_ME` placeholder is left |
| 5 | The stack comes up | the API and web containers run and the migrations apply |
| 6 | This machine trusts the clinic's certificate authority | `certutil -addstore -f Root` succeeds twice |
| 7 | HTTPS answers | `start.sh` reaches `6/6`, and `curl` without `-k` returns `/health/ready` |
| 8 | The clinic and its Owner - four questions | the names reach the container byte for byte, and `bootstrap complete: org=... branch=... owner=...` |
| 9 | The clinic comes back after a reboot | a scheduled task at sign-in, and it waits for `/health/ready` |
| 10 | The installation record, what is running, what is not done | the record is written and the URL and sign-in address are printed |

Each step prints the command it runs and what a pass looks like before it runs it.

## The four questions

Step 8 asks for the clinic's name in English, the clinic's name in Arabic (Enter if it has none), the Owner's e-mail, and the Owner's
password twice. Enter keeps the value in brackets, so a re-run proposes what is already there. `-Country` sets the country (default `EG`);
the time zone and the currency come from it.

**The names never travel on a command line.** They are written to a JSON file, copied into the container, and checked there before anything is
created: the container prints both names back as UTF-8 hex, and the installer compares that with what you typed. A command line crosses the
console code page, the Docker CLI and `docker compose exec` first, and one mis-decoded byte is a clinic whose Arabic name is unreadable in the
app - so the installer refuses rather than creating one. If the console shows boxes instead of Arabic letters, the characters are still right,
and that check is what proves it.

## After a reboot

Step 9 registers a scheduled task, `Clinic System - start`, which runs when this user signs in: it starts Docker Desktop if it is not
running, starts the stack, and waits up to ten minutes for `/health/ready`. Its log is `boot-<date>.log` in the log folder.

**Docker Desktop has no Windows service mode for Linux containers**, so the machine has to sign this user in. On a clinic machine nobody sits
at, turn on automatic sign-in for that account. Left at the login screen, the clinic does not start, and the task is honest about it rather
than claiming otherwise. `deploy\windows\start-clinic.ps1` is the same start-up by hand.

## The installation record

Step 10 writes `%ProgramData%\ClinicInstaller\installation-record.md`: the clinic's names and address, the version installed, whether it has
backups and where the key and the backup disk are, the start-up task, that updates are manual, how to undo the hosts line, and what to do on a
replacement machine. Running the installer again updates it.

## When something fails

The last thing on screen is the step number, what it expected and what it got:

```
==============================================================================
FAILED at step 6/9
  expected: certutil adds the root to the Root store
  got:      round 1 exited -2146893755
  next:     The output above is certutil's own reason...
  log:      C:\ProgramData\ClinicInstaller\logs\install-20261219-131500.log
==============================================================================
```

The exit code is the step number, the whole run is in the log file, and the log is the file to send back. Every command's output - including
Docker's build output - is in it.

## Running it again

Safe, and expected: the first run may stop at a step you fix, and the second run picks up from what is already there.

- `deploy\.env` is created once and never overwritten. Its secrets are the installation's; a new file over an existing database is a clinic
  that cannot reach its own data.
- If `deploy\.env` names a loopback address (`localhost`, `127.0.0.1`, `::1`), the installer corrects `CLIENT_URL` to `https://<name>` and
  keeps the file as it was at `deploy\.env.before-install-<timestamp>`, because `start.sh` refuses a loopback name by design and the installer
  must not hand it one. "Loopback" is `start.sh`'s own answer, not a second list kept here: the installer runs
  `deploy/local/start.sh --is-loopback <name>` and refuses the name when that exits 0. Two hand-written rules had already diverged - the
  installer accepted `127.1` and `127.0.0.1.`, and the run died at step 5 with a name the script refused.
- **The e2e suite's file is refused, not adopted.** That suite writes `deploy/.env` and leaves it behind. It is recognised by its content -
  `IMAGE_TAG=e2e` or `POSTGRES_DB=clinic_e2e` - and not by the comment it writes on line 1, because that comment was added to the writer later
  and an older file does not carry it. Adopting such a file would give the installation the throwaway stack's secrets, its database name and a
  heartbeat pointing at an invalid host, so the installer stops at step 3 with the two commands that remove it.
- A clinic that already has an Owner is not created twice.
- The hosts entry is only added when it is missing, and the file is copied to the log folder before it is touched.
- `certutil` runs twice on purpose: the second run is the idempotency check, because the Root store replaces a certificate by thumbprint.

## What it does not do

- **No code signing.** Windows will warn about an unknown publisher. That is a certificate decision, not a bug.
- **No auto-update.** Updating is running the installer again from a newer checkout: it rebuilds the images from that checkout, restarts
  the containers, applies the migrations, and keeps `deploy\.env`, the database and the documents.
- **One address: `clinic.local`.** A per-customer domain is a later piece of work. The clinic's name is yours from step 8; the address it is
  served on is not configurable yet.
- **A signed-out machine does not recover by itself** - see "After a reboot".
- **No desktop app.** This installs the server and the web app; the Electron shell in `desktop/` is not part of it yet.
- **No backups in a demo installation.** By design, and said at every run. `-Clinic` is the installation that has them.

## Undoing it

```powershell
# stop the clinic (keeps the database and the documents)
docker compose -f deploy\compose.yaml --profile local-services --env-file deploy\.env stop
```

- **The hosts entry:** delete the two lines this installer added - the one starting with `# clinic installation` and the `127.0.0.1 clinic.local`
  line under it - from `C:\Windows\System32\drivers\etc\hosts`, or restore the copy in the log folder (`hosts-backup-<timestamp>.txt`).
- **The certificate:** `certutil -delstore Root <thumbprint>`, from `certutil -store Root` (look for the entry naming `clinic-local-ca`).
- **The data:** the database and the documents live in Docker volumes. `docker compose ... down` removes the containers and keeps them.
  Nothing in this installer removes a volume, and neither should you unless you mean to lose the clinic.

`deploy/local/README.md` is the same installation by hand, step by step, with the expected output at each step - and
`docs/operations/local-backup-keys.md` is what the backup key is for. They are the reference when a failure message here is not enough.
