# Installing the clinic on a Windows machine

Two paths exist and they are not the same thing. **A clinic uses the setup `.exe`.** The Docker path below it is for development and for rehearsals on our own machines.

## The product path: `KelanCare-Setup-0.1.0.exe`

The setup is built by the **Windows installer** workflow (`.github/workflows/windows-installer.yml`) and uploaded as the `kelancare-setup` artifact. It carries the whole installation inside it, so the machine it lands on needs nothing installed first.

**What it needs beforehand.** Windows 10 or Windows 11, 64-bit. An administrator, once, at the start: it writes the hosts file, trusts its own root certificate into the machine's Root store, registers services and writes under `Program Files` and `ProgramData`. That is the whole list - **no Docker, no WSL2, no Node.js, no Git, no internet**. The payload carries a Node runtime, a portable Git, the built API and app, and the PostgreSQL binaries.

**What it carries** (`deploy/windows/setup/install-host.ps1:6-19`):

| Part | Why |
|---|---|
| `node\` | the runtime the services run, because a clinic's machine has no Node.js |
| `server\` | the built API and its production dependencies |
| `client\` | the built clinic app the gateway serves |
| `bin\` | age, age-keygen, rclone, WinSW and Caddy, at the releases `native-stack.ps1` pins, checked against the same digests a download would be |
| `git\` | a portable Git, because `deploy/local/start.sh` writes the installation's secrets and is a shell script |
| `deploy\` | the installation scripts themselves - the same files CI runs, not a copy of their behaviour |
| `postgresql-16.11-windows-x64-binaries.zip` | the EDB archive the database service is unpacked from |

**What it does when run.** It asks for the installation folder (default `C:\Program Files\KelanCare`) and the clinic's four answers - the name in English, the name in Arabic, the Owner's e-mail, the Owner's password twice - then calls `install-host.ps1`, which calls `native-stack.ps1` with the payload's paths. That is nine steps, the same nine the Windows job runs on every pull request:

1. the tree - the program tree under the install folder and the data tree under `C:\ProgramData\Kelancare`, the layout `windows-layout.ts` asserts
2. the binaries - the EDB archive, verified by digest, unpacked into `C:\ProgramData\Kelancare\Host\pgsql`
3. the configuration files
4. the cluster - `initdb` in `ProgramData\Database`, UTF-8, SCRAM, with the password the `.env` carries
5. configuration - the port, the loopback listen address, and a log directory that makes a failed start readable
6. the services
7. the certificate and the hosts line for the clinic's address
8. the clinic and its Owner, through `bootstrap.js` with the answers the wizard collected
9. the readiness proof

It registers five services: `kelancare-postgres`, `clinic-api`, `clinic-worker`, `clinic-gateway` and `clinic-recovery`.

**The fifth is the backups** (079, #749). The nine steps above install the clinic; the setup then runs a tenth that copies the portable shell to
`Host\git`, the `deploy\backup` scripts and the `deploy\windows` scripts to `Host\app\deploy`, creates the clinic's `age` key pair on the media the
setup page named, and installs `clinic-recovery` - the service that runs the hourly encrypted backup. The `deploy\windows` half is what the *restore*
and the *update* run from: both look for their PowerShell steps inside the installation before anywhere else, and the restore has no payload to fall back
on (#1187). Without it a clinic installed from the setup had no backups at all:
`/admin/clinic-data` said the service was not installed and nothing was being copied. The page asks two things, a backup folder (prefilled with
`C:\ProgramData\Kelancare\Backups`) and the folder on the clinic's key media; a folder on the clinic data's own disk is accepted only with the box
that says what such a copy survives ticked, and the key folder is refused on the system drive. A silent install takes the same answers from
`KELANCARE_BACKUP_TARGET`, `KELANCARE_BACKUP_KEY_DIR` and `KELANCARE_BACKUP_SAME_DEVICE`, and installs the service with no destination when it is
given none - which the screen then says. The same-machine restore steps are in
[docs/operations/windows-restore-same-machine.md](../../docs/operations/windows-restore-same-machine.md). The program and its runtime are copied into the installation and every service points there, so the payload directory is deleted once the install finishes.

**And a last step that makes the clinic a *host* rather than a machine with the right files** (079). Everything above writes into
`C:\ProgramData\Kelancare\Configuration\.env`, and `clinic-api` and `clinic-worker` are started as `node --env-file=<that file>` - which Node
reads once, at process start. The gateway's root (`LOCAL_CA_ROOT`) and the recovery service's three paths are written after that start, so the setup
restarts both services once the tenth step has finished and then proves, from the running clinic, that each one started after the settings were last
written. A clinic that is still running older settings stops the setup with exit 15 and its own box, naming the two lines that fix it. Without that
step a host installation serves, signs in, refuses to pair a second machine ("no root certificate") and reports that no backup service is installed,
on a machine where the certificate and the service both exist - and every file and service check above passes.

**Where things land.** The program in `C:\Program Files\KelanCare` (or the folder chosen), the data and configuration under `C:\ProgramData\Kelancare`, logs in `C:\ProgramData\Kelancare\Logs`. A failing step is named on screen with the step number and its log; the native stack's own log is `%TEMP%\native-stack-<stamp>.log`.

**It is unsigned.** Signing is waived for this build by the owner's call of 2026-12-20 (`.github/workflows/windows-installer.yml:10`), so Windows SmartScreen shows a warning once - "Windows protected your PC", *More info*, *Run anyway*. That is expected, not a defect, and it is the one thing a person will notice that the product did not do.

**What it does not do.** It creates the clinic and its Owner and nothing else: no patients, no appointments. A demo clinic with a filled day comes from `npx tsx src/cli/demo-clinic.ts` in `server/` after the install.

**How the build proves it.** The workflow runs the compiled setup **on a machine that has nothing**, then asserts what the setup's own final page would claim: the clinic answers on its address with the certificate verified, the app is served, the four services are running, and the Owner the setup created can sign in. It runs again into a folder the clinic chose, and once more over a machine that already has a copy and data, to prove the data is not touched.

## The Docker path: `install-clinic.ps1` (development and rehearsal)

This is **not** what a clinic installs. It exists so that we can bring the compose stack up on a development machine or a demo laptop from a clone of the repository, and it runs `deploy/local/start.sh` - the same script `deploy/local/README.md` describes by hand. Its own header says so: it "is not a replacement for `deploy/local/start.sh` - it runs it" and owns "the Windows parts (Administrator rights, the hosts file, certutil, Docker Desktop, Git Bash)" (`deploy/windows/install-clinic.ps1:5-11`).

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\install-clinic.ps1            # demo: no backups
powershell -ExecutionPolicy Bypass -File deploy\windows\install-clinic.ps1 -Clinic   # plus backups: USB key + a non-system disk
powershell -ExecutionPolicy Bypass -File deploy\windows\install-clinic.ps1 -CheckOnly # change nothing, report what is there
```

`-CheckOnly` changes nothing on the machine. **It writes one file - its own log** - and that log is what you send back when something looks wrong.

**Every run builds.** The script runs `deploy/local/start.sh`, and **it rebuilds the images from that checkout** every time, which is what makes running it again the update rather than a no-op. A build with nothing changed is a cache hit, so the cost of that is the check, not the rebuild.

**Stopping is not destructive.** `deploy\windows\start-clinic.ps1 stop` runs compose `stop`: it stops the containers and keeps them, with the database and the documents in their volumes. It never runs `down`; `down` removes the containers and keeps them only as long as nothing prunes them, so the installer does not use it.

**What this path needs, and why it is not the product path:** Windows 10 build 19044 or newer, or Windows 11, 64-bit; virtualization enabled in the firmware; **WSL2** (`wsl --install` in an Administrator PowerShell, then a restart); **Docker Desktop** with the WSL2 backend; **Git for Windows**; 12 GB free on the system drive (6 GB floor) and 8 GB of memory; ports 80 and 443 free. It asks for Administrator once and does ten steps: machine checks, Docker, the hosts line `127.0.0.1 clinic.local` (read back, not just written), the installation's secrets in `deploy\.env`, the stack up with migrations applied, the certificate trusted, HTTPS answering `/health/ready` without `-k`, the four questions, a start-up task at sign-in, and an installation record in `%ProgramData%\ClinicInstaller\installation-record.md`.

Two properties of this path matter when using it:

- **Docker Desktop has no Windows service mode for Linux containers**, so the machine has to sign that user in before the clinic starts. Step 9 registers a scheduled task, `Clinic System - start`, which starts Docker Desktop, starts the stack and waits up to ten minutes for `/health/ready`; on a machine nobody sits at, turn on automatic sign-in. `deploy\windows\start-clinic.ps1` is the same start-up by hand.
- **It is safe to run again**: the first run may stop at a step you fix, and the second picks up from what is already there. `deploy\.env` is created once and never overwritten.

The clinic's names never travel on a command line on this path either: they are written to a JSON file, copied into the container, and read back as UTF-8 hex before anything is created, because a command line crosses the console code page, the Docker CLI and `docker compose exec` first.

## Which one am I looking at?

| | Setup `.exe` | `install-clinic.ps1` |
|---|---|---|
| Who it is for | a clinic | us, developing and rehearsing |
| Needs | an administrator, Windows 10/11 x64 | WSL2, Docker Desktop, Git, 12 GB, a restart |
| Runs | `install-host.ps1`, then `native-stack.ps1`, nine steps | `deploy/local/start.sh`, the compose stack |
| Services | `kelancare-postgres`, `clinic-api`, `clinic-worker`, `clinic-gateway`, `clinic-recovery` | Docker containers, plus the `backup` container |
| Data | `C:\ProgramData\Kelancare` | Docker volumes |
| Artifact | `kelancare-setup` from the **Windows installer** workflow | none; it is a script in the repository |
