# The native Windows installation

Docker is the development harness. This directory is the delivery path: PostgreSQL, the API and the gateway as Windows services on the
clinic's own machine, with no Docker, no WSL2 and no hypervisor.

## What exists today

`native-stack.ps1` - nine steps, run by `.github/workflows/windows-native.yml` on `windows-latest`. A clinic's machine ends the run with the
database, the API, the worker and the gateway running as Windows services, the app served on `https://clinic.local`, and that address trusted by
the machine's own store:

| step | what it does |
|---|---|
| 1 | the tree: `C:\Program Files\Kelancare\Host`, `C:\ProgramData\Kelancare\{Database,Uploads,Configuration,Secrets,Logs,Recovery,Backups}`, with a permission per directory - the database service reaches `Database`, the API accounts reach `Uploads` and `Logs`, the recovery accounts reach `Recovery` and `Backups`, `Configuration` is written by the installer and read by the API, `Secrets` is the installer's and the system's. The account running the installer is named on each of those as well, because `BUILTIN\Administrators` is deny-only in a non-elevated process token and an ACL that names only Administrators grants nothing to the person installing |
| 2 | the binaries: the EDB archive checked against its SHA-256 and unpacked under `Host\pgsql` - `pgAdmin 4`, `StackBuilder` and `doc` removed from it - with a bound on the expansion and the step named if it does not finish; then `Host\bin\age.exe`, `Host\bin\age-keygen.exe`, `Host\bin\rclone.exe` and `Host\bin\WinSW.exe`, each pinned to a release tag and verified by digest, before and after installation |
| 3 | the secrets: `start.sh --init --init-only` writes `Configuration\.env` and `Secrets\platform-master-key.json`, then every `postgresql://` value in the file is rewritten for this machine (found, not listed) and the `.env` gets an ACL that is read back |
| 4 | `initdb` into `ProgramData\Database`, UTF-8, SCRAM, with the owner password the `.env` already carries |
| 5 | the port, the loopback listen address, and a log directory, so a failed start is readable |
| 6 | `pg_ctl register` as a Windows service, the ACL the service account needs, and a wait for `pg_isready` |
| 7 | the program into the installation: `server\` (the built API, `prisma\` and the production `node_modules`) is copied to `Host\app` and `node.exe` to `Host\node`, stopping the two Node services first on a reinstall so a file in use is not the failure, then `db-roles` and `prisma migrate deploy` run from `Host\app` |
| 8 | `clinic-api` and `clinic-worker` as WinSW services, each running `node dist/server.js` with the `.env` and its own `PROCESS_ROLE` - the HTTP tier and the schedulers in two processes - then the accounts' permissions granted (which `icacls` cannot do before the service exists), and `/health/ready` and the worker's `/health` waited for |
| 9 | the gateway: Caddy 2.11.9 from its release archive, checked by SHA-256, as the `clinic-gateway` service - the clinic's name in the hosts file and read back, the built app served from `Host\web`, HTTPS on 443 from Caddy's own authority, and the elevated trust step, which is the installer's own `desktop/installer/trust-root.ps1` generated with this address. Then `/health/ready` and the app are fetched with the certificate verified, and the Root store is read back against the record the trust step wrote |

Run it by hand on Windows, as an administrator, from the repository root:

```powershell
# once: the binaries
New-Item -ItemType Directory C:\pg -Force | Out-Null
Invoke-WebRequest -Uri https://get.enterprisedb.com/postgresql/postgresql-16.11-1-windows-x64-binaries.zip -OutFile C:\pg\pg.zip

cd server; npm ci; npm run build; cd ..

powershell -ExecutionPolicy Bypass -File deploy\windows\native\native-stack.ps1 -PostgresZip C:\pg\pg.zip
```

It is safe to run twice: an existing cluster is not re-initialised, an existing `deploy\.env` is never overwritten, an existing service is
started rather than registered again, and a binary already in `Host\bin` is left alone.

## The entry point, for the recovery service

`native-stack.ps1` is the whole of the installation's host layer and it is meant to be called, not copied. The recovery service's own job calls it
and then adds its service on top; nothing in it belongs to one caller.

| parameter | default | what it is |
|---|---|---|
| `-PostgresZip` | required | the EDB `postgresql-16.11-1-windows-x64-binaries.zip` |
| `-RepoRoot` | the repository root above this file | where `server/`, `deploy/` and the built `dist/` are |
| `-InstallRoot` | `C:\Program Files\Kelancare` | `Host` and `Desktop` live here |
| `-DataRoot` | `C:\ProgramData\Kelancare` | the clinic's data, the `.env`, `Secrets`, `Recovery`, `Backups` |
| `-PostgresPort` | `5433` | the port the clinic profile uses |
| `-ApiPort` | `3000` | the port `/health/ready` answers on |
| `-ServiceAccount` | `NT AUTHORITY\NetworkService` | the account the PostgreSQL service runs as |
| `-ApiAccounts` | the account running the script | who may write `Uploads` and `Logs` while the install runs; the services' own accounts are granted in step 8, after they exist |
| `-ClinicAddress` | `https://clinic.local` | the address the installation serves: written into the hosts file, served by the gateway, and the value the shell is compiled with |
| `-ClientDist` | `client\dist` in the tree | the built app the gateway serves; the installer passes the copy its payload carries |
| `-TrustScript` | `desktop\installer\trust-root.ps1.in` | the trust step, generated with `-ClinicAddress`; a failure never fails the install |
| `-CaddyVersion`, `-CaddyZipSha256` | `2.11.9`, its archive's digest | the gateway release, pinned by content like the PostgreSQL archive |
| `-BinariesDir` | empty | the payload's copies of age, age-keygen, rclone, WinSW and caddy. Each is still checked against the same pinned digest, so a payload with a substituted binary fails here exactly as a tampered download would - and a companion such as `age-keygen.exe` against its own digest, because the key it generates is what every backup is encrypted to |
| `-NodeExe` | the PATH | the runtime the services and the migration CLIs run; a clinic's machine has no Node.js, so the payload carries one. It is copied to `Host\node\node.exe` and the services run that copy |
| `-BashPath` | Git for Windows, then the PATH | the shell `deploy/local/start.sh` runs in to write the installation's secrets; the payload carries a portable Git |
| `-BinariesOnly` | off | stage the binaries and stop after step 2 - what `deploy/windows/setup/build-payload.ps1` uses, so the payload's binaries are the ones this script pins |
| `-RecoveryAccounts` | the account running the script | who may write `Recovery` and `Backups` |
| `-ExpandTimeoutSeconds` | `900` | the bound on the PostgreSQL expansion |
| `-PostgresZipSha256` | the digest of `postgresql-16.11-1-windows-x64-binaries.zip` | the archive this installer was tested against, by content; a different EDB build is refused unless you pass its digest |
| `-AgeVersion` | `v1.3.2` | the age release to install; its digest is in the script, so a version without a pinned digest is a change to the script |
| `-WinSwVersion` | `v2.15.0` | the WinSW release to install |
| `-RcloneVersion` | `v1.76.1` | the rclone release to install; `backup.sh` writes through it even when the target is a local disk |

What a caller can rely on:

- **the exit code is the step that failed**, and `0` is all nine done. The console's last lines name the step, what was expected and what was
  found, so a caller does not have to parse the log to know whether to stop;
- **it is idempotent**, so a caller may run it before its own work without checking first, and again after a failed attempt;
- **it leaves the installation running**: the database, the API, the worker and the gateway are services with automatic start and a bounded restart
  policy, so a caller may finish its own work (the recovery service, the shell) against a clinic that is already answering.

Two things a caller must supply rather than assume: an administrator's PowerShell, and a `server/dist` built from the commit being installed
(`npm run build`). `Host\bin` holds the executables the recovery service runs - `age.exe`, `age-keygen.exe`, `rclone.exe` and `WinSW.exe` - so a service definition
does not download its own copy, and so that one installation has one version of each.

Everything a service is pointed at is under `-InstallRoot`: the binaries in `Host\bin`, the app in `Host\web`, the gateway's `Caddyfile` in
`Host\gateway`, and the API with its runtime in `Host\app` and `Host\node`. Nothing runs from the directory the files were unpacked in, which is
what lets the installer delete its payload - or a person delete their download - without taking the clinic with it.

## What is not here yet

- `clinic-recovery`, the fourth service: `deploy/windows/recovery/install-recovery-service.ps1` installs it, and it is called after this script
  rather than inside it;
- backups on a schedule, updates, repair and rollback;
- the installer itself: one `.exe` that does all of the above without a person reading a command. The pieces are here and each is proved on a
  runner; what is missing is the payload that carries them and the NSIS step that runs this script during the install.

Each of those extends `native-stack.ps1`; none of them replaces it.

## What this cannot prove, and does not claim to

The CI job proves the stack comes up on a clean Windows machine, and that the machine then trusts the address it serves - a request to
`https://clinic.local/health/ready` with certificate verification on, which no untrusted root passes. It cannot prove SmartScreen and Defender
reputation, antivirus interference on a clinic's machine, their browser's certificate policies, how a machine with an mDNS responder resolves
`clinic.local` (the hosts file answers first on Windows), or how long an install takes on their hardware. Those are in the WP-06 survey.
