# The native Windows installation

Docker is the development harness. This directory is the delivery path: PostgreSQL, the API and the gateway as Windows services on the
clinic's own machine, with no Docker, no WSL2 and no hypervisor.

## What exists today

`native-stack.ps1` - the first eight steps, run by `.github/workflows/windows-native.yml` on `windows-latest`:

| step | what it does |
|---|---|
| 1 | the tree: `C:\Program Files\Kelancare\Host`, `C:\ProgramData\Kelancare\{Database,Uploads,Configuration,Secrets,Logs}`, with a permission per directory - the database service reaches `Database`, the API accounts reach `Uploads` and `Logs`, `Configuration` is written by the installer and read by the API, `Secrets` is the installer's and the system's |
| 2 | the EDB PostgreSQL binaries unpacked under `Host\pgsql`, with a bound on the expansion and the step named if it does not finish |
| 3 | the secrets: `start.sh --init --init-only` writes `Configuration\.env` and `Secrets\platform-master-key.json`, then every `postgresql://` value in the file is rewritten for this machine (found, not listed) and the `.env` gets an ACL that is read back |
| 4 | `initdb` into `ProgramData\Database`, UTF-8, SCRAM, with the owner password the `.env` already carries |
| 5 | the port, the loopback listen address, and a log directory, so a failed start is readable |
| 6 | `pg_ctl register` as a Windows service, the ACL the service account needs, and a wait for `pg_isready` |
| 7 | `db-roles` then `prisma migrate deploy` |
| 8 | `node dist/server.js` with the `.env`, waiting for `/health/ready` |

Run it by hand on Windows, as an administrator, from the repository root:

```powershell
# once: the binaries
New-Item -ItemType Directory C:\pg -Force | Out-Null
Invoke-WebRequest -Uri https://get.enterprisedb.com/postgresql/postgresql-16.11-1-windows-x64-binaries.zip -OutFile C:\pg\pg.zip

cd server; npm ci; npm run build; cd ..

powershell -ExecutionPolicy Bypass -File deploy\windows\native\native-stack.ps1 -PostgresZip C:\pg\pg.zip
```

It is safe to run twice: an existing cluster is not re-initialised, an existing `deploy\.env` is never overwritten, and an existing service is
started rather than registered again.

## What is not here yet

- the three Node services (`clinic-api`, `clinic-worker`, `clinic-recovery`) as Windows services - WinSW, per-service virtual accounts, restart
  policy;
- Caddy as the gateway service, and the local certificate authority installed into the machine's Root store;
- backups on a schedule, the recovery coordinator, updates and rollback;
- the installer itself: one signed `.exe` that does all of the above without a person reading a command.

Each of those extends `native-stack.ps1`; none of them replaces it.

## What this cannot prove, and does not claim to

The CI job proves the stack comes up on a clean Windows machine. It cannot prove SmartScreen and Defender reputation, antivirus interference on a
clinic's machine, their browser's certificate policies, or how long an install takes on their hardware. Those are in the WP-06 survey.
