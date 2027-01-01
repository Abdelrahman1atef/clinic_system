# The update gate's Windows entry point

`verify-update.ps1` is what the setup will call, elevated, before anything is stopped, backed up or replaced:

```
verify-update.ps1 -Package "C:\ProgramData\Kelancare\Updates\0.2.0"
```

It prints one line and exits `0` (accepted), `3` (the package is trustworthy, this installation cannot take it) or `4` (the package cannot be
trusted). The line and the code are the CLI's: `server/src/cli/update/cli.ts` decides, and this script only supplies what Windows knows.

## What it supplies, and where each fact comes from

| Fact | Where |
|---|---|
| `manifest.json.sig` verifies over `manifest.json` | `SignedCms` from the .NET framework, `CheckSignature($true)` - integrity only; trust is the thumbprint comparison |
| The installer's signer | `Get-AuthenticodeSignature`; `Untrusted` is passed through as a signer, because whether that signer is acceptable is the trust file's question |
| The applied migrations | `Host\pgsql\bin\psql.exe` against the installation's own `.env`, `DATABASE_URL` stripped the way `libpqUrl` strips it |
| Free space | `Get-Volume` for the drive the package sits on |
| The version, the trust file, the decision | `Host\app\dist\cli\update\cli.js`, run by `Host\node\node.exe` |

Reading the applied history is here rather than in the CLI because it needs the installation's credentials, and `server/src/cli/update/` is not
allowed a second way of talking to PostgreSQL.

## What it cannot prove

Anything at all until it runs on Windows. There is no PowerShell in the development container, so the first real proof is the step in
`.github/workflows/windows-installer.yml`: four packages, one self-signed certificate trusted for the length of the run, and the no-trust-file case
that is the state of every clinic machine today.

# The apply's Windows half

`apply-update.ps1` is what `kelancare-update apply --driver <this file>` calls, **once per phase**, and it is the only thing that touches the
machine:

```
apply-update.ps1 <phase> -Package "C:\ProgramData\Kelancare\Updates\0.3.0"
```

The order and the journal are the CLI's (`server/src/cli/update/apply.ts`): it writes the phase into `C:\ProgramData\Kelancare\apply-journal.json`
*before* the step it names, and a phase that exits non-zero stops the apply there. This script runs the phase and answers with its exit code.

| Phase | What it runs |
|---|---|
| `backing_up` | `clinic-recovery once` - the recovery service's own backup, taken while the clinic is still answering |
| `stopping` | `kelancare-update fence`, which is `windowsWriters` from `server/src/recovery/writers.ts` - the answer the restore already relies on - and then `clinic-recovery` itself, which is not a writer: it is the service whose program lives in `Host\app`, and a restart of it against a program that is being replaced is `Cannot find module ...\clinic-recovery.js` in its error log |
| `replacing` | the package's installer, silently, with `/SKIPSCHEMA` and `/NOSTART`: the files and the service definitions are replaced, and the schema and the starts are left to the phases that follow |
| `migrating` | `deploy/windows/native/schema.ps1`, the one copy of the order the installer's step 7 also runs |
| `starting` | the database, the clinic's three writer services and the backup service, started and waited for, and the account each writer's process is actually running as - read from the process, because `replacing` just rewrote the definitions (#1070) |
| `ready` | the version the configuration now reports, and `/health/ready` through the clinic's own address |

Two facts decide whether a phase succeeded, and neither is an exit code alone: `replacing` re-checks the installer's sha256 against the manifest the
gate proved, and then requires the version record to name the package's version, because the setup reports its own failures in a box and finishes;
`ready` requires both the version and the address.

What it cannot prove: anything until it runs on Windows. There is no PowerShell in the development container, so the first real proof is a Windows
run of an apply over a real installation, and until then this file is read rather than executed. What *is* proved here is the TypeScript half: the
order, the journal, the refusal of an interrupted apply, and the regression that the default journal is one per installation rather than one per
package version.
