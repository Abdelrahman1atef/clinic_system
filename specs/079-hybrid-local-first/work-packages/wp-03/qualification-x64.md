# WP-03 | T062 x64 distribution qualification plan

Deliverable for T062. Written 2026-12-23 against master `b12641a3`. Parent specification: [spec.md](spec.md). Status: **Plan, partly executed** - the mechanism rows are measured, the client-edition rows are not. Exit test (spec §5): the plan names the exact build, the install form and the measurement for each row. It does that; it does not claim the rows are met.

## 1. What T062 is

T062 qualifies the x64 runtime distribution on the machines a clinic actually has. It is not a document about Windows in general and it is not satisfied by a runner: a row is qualified when the product has run on that exact release, edition, architecture and install form, and the observation is recorded against a head and a run.

The rows come from master §7.1 and from the owner's decision that the product runs on Windows 10 and 11 in any edition ([builds.md](builds.md) §4-5).

## 2. What is already measured

**Run `51311453499`**, `.github/workflows/windows-native.yml`, head `c3521ad7`, 2026-12-23 10:38Z, Microsoft Windows Server 2025 Datacenter 10.0.26100 (image `windows-2025-vs2026` 20261213.340.1), x64. It installs the payload's own `node.exe` (v24.24.0), unpacks and pins the PostgreSQL 16.11 archive, runs `initdb` and `pg_ctl register`, applies `prisma migrate deploy`, creates the `pgboss` schema (13 tables), registers `clinic-api` and `clinic-worker`, serves `https://clinic.local` through Caddy, and fetches `/health/ready` with the certificate verified.

What that run **does** qualify: the mechanism on Windows, x64, with the payload as it is built, and the absence of any container runtime or Redis on the path. It is the check for "does the native installation work on Windows at all", and it is the only automated one there is.

What it **does not** qualify, and must never be recorded as qualifying: a client edition (Server 2025 is not a customer platform, [builds.md](builds.md) §5); Windows 10; any release other than 26H2's build family; a machine with a clinic's antivirus, policy or browser trust behaviour; install time on clinic hardware; or the one-file NSIS setup, which is a different artifact from the payload the job builds (`windows-installer.yml` proves the setup, not this job).

**The client-edition row that exists**: the owner's Windows 11 Home 26H2, build 26300.10251, AMD Ryzen 7 5800H x64 (master §4.4), on which he has since installed and used the product. That is one row, measured by the person the product is for, and it is recorded in the register as his field acceptance rather than as a run record.

**Row 1, the owner's own machine, 2026-12-23 - complete and accepted.** It is recorded as **operator-reported**: he ran the steps and reported what he saw, including a `winver` screenshot, and there is no transcript of the run behind this paragraph, so the row says whose word it rests on rather than implying a capture that does not exist. Step by step (§7's numbering): the one-file setup installed the clinic on his own machine - the `kelancare-setup` artifact of build run `51313891888` (`700,619,815` bytes as uploaded; the `KelanCare-Setup-0.1.0.exe` inside it is `704,086,470`), **unsigned**: signing is waived until WP-06, and both of his machines ran that same artifact, the VM's setup window reading `kelancare-setup`; `kelancare-postgres`, `clinic-api`, `clinic-worker` and `clinic-gateway` all `Running` (he pasted the `Get-Service` table); `/health/ready` answering three ways - the plain `curl` exit 35 with `CRYPT_E_NO_REVOCATION_CHECK` recorded as the expected evidence §7 explains, `--ssl-no-revoke` returning the JSON body, `Invoke-WebRequest` `200`, and the thumbprint `6E2E090C6BBB3A9C452D8382362DD58A8E9AC503` present in `Cert:\LocalMachine\Root` as `CN=Caddy Local Authority - 2026 ECC Root`; the payload's `Host\node\node.exe` at `v24.24.0` and `Host\pgsql\bin\psql.exe` at PostgreSQL `16.11`; sign-in as the Owner and the app working in the browser; the clinic's day - patient, appointment, visit, invoice, payment, the accounting entries - working end to end; and the machine itself, **Windows 11 Home, version 26H2, OS build 26300.10251**, from `winver` on that machine. `%ProgramData%\KelanCare\trusted-root.json` carries `installedAt 2026-12-23T12:28:13Z`, written by the installer.

That is every field §6 requires - the build and edition from the machine, the architecture, the install form, both versions, and the outcome of every step - so the row is accepted, with the attribution above as its provenance. `EV-T062-03-001` records it.

**Row 5's machine is identified, and its release is not a current one.** The owner's Windows 10 VM is **Windows 10 Pro, version 21H1, OS build 19043.928**, read from `winver` on the machine on 2026-12-23. 21H1 has been out of security support since December 2022, which is why §3's row 5 now reads 21H1 rather than the 22H2 it was written against. He is installing in it; the rest of that row's evidence follows.

**No x64 client edition can come from CI, and this is the answer to the question that gets asked every time.** Every GitHub-hosted **x64** Windows runner is a **Server** edition: `windows-2022` and `windows-2025`, with `windows-latest` and `windows-2025-vs2026` pointing at the latter, and `windows-2019` no longer offered (GitHub's hosted-runner table, read 2026-12-23). GitHub does host one Windows **client** edition, and it is **Windows 11 Arm64** - `windows-11-arm` and `windows-11-vs2026-arm` - so it is arm64 and cannot close an x64 row, though it is the machine [qualification-arm64.md](qualification-arm64.md) now has. A runner proves the mechanism and runs the suite; an x64 client-edition row needs an x64 client machine a person owns, and §3 is written to say so.

## 3. The rows to qualify

Each row needs: the exact build, the edition, the architecture, the install form (payload by hand, or the one-file setup), the runtime version the payload carried, the database version, the outcome, and the run or the person that observed it.

| # | Release and build | Edition | Install form | What the row proves | Where it can be measured |
|---|---|---|---|---|---|
| 1 | Windows 11 26H2, **26300.10251** | Home | one-file setup: the `kelancare-setup` artifact of build run `51313891888` (`700,619,815` bytes uploaded, containing `KelanCare-Setup-0.1.0.exe` at `704,086,470`), unsigned (signing waived until WP-06) | The customer baseline: the release, edition and install form a new clinic is most likely to have | **Done, 2026-12-23**: the owner's own machine, all nine steps of §7, operator-reported - §2 and `EV-T062-03-001` |
| 2 | Windows 11 26H2, 26300.x | Pro | one-file setup | The management surface a clinic with policy expects, on the same build | A Windows 11 Pro machine or VM. Closes when someone owns a Pro host - the owner's own machine is Home, so this is not his to supply by accident |
| 3 | Windows 11 25H2, 26200.x | Home and Pro | one-file setup | An existing installation is not forced to move | A 25H2 machine or VM. Closes with a VM built from Microsoft's 25H2 media; no hardware purchase needed |
| 4 | Windows 11 24H2, 26100.x | Home and Pro | one-file setup | A machine that no longer receives updates still runs the product | A 24H2 machine or VM, same route as row 3 |
| 5 | Windows 10 x64, **21H1, 19043.928** - out of security support since December 2022 | **Pro**, as the VM has it | one-file setup | The owner's decision that Windows 10 is supported - the row with the most decision behind it and the least evidence | **His own Windows 10 x64 VM**, identified 2026-12-23 as Windows 10 Pro 21H1 build 19043.928. Two things this row must keep in front of a reader: it is measured on **21H1**, so a pass proves the product runs on an old Windows 10 build and **does not certify current Windows 10**; and **a step that fails there is not automatically the product's fault** - a 2022 build's older Schannel, a missing cipher suite or a retired component looks exactly like our defect and is not, so the row separates a build limitation from a defect before anything is filed. Because it is a VM it covers the install, the services, `/health/ready` and a clinic's day, and it does not cover graphics or disk timing, where a virtual device reports the hypervisor rather than the clinic |
| 6 | Windows 11 IoT Enterprise LTSC 2024, 26100.x | IoT Enterprise | one-file setup | The fixed-function branch | A clinic that buys LTSC. Closes when a buyer exists, not before - there is no reason to qualify a branch nobody runs |
| 7 | Windows Server 2025, 26100.x | Datacenter | payload + `native-stack.ps1` | The mechanism, automatically, on every change | **Done**: run `51311453499`, and every future `windows-native` run |

Each row names the machine that closes it, because a row that says "not measured" with no owner reads as nobody's job. Row 1 and row 5 are his own machines - his Windows 11 desktop and his Windows 10 VM - so those two are his to give; rows 3 and 4 are a VM each and need no purchase; row 2 needs a Windows 11 Pro host somebody owns; row 6 waits for a buyer. The install form is the same as row 1's in every case. **None of them blocks anything else**: the package is documents-complete with measurement pending, and that is the state it records.

## 4. The version check, which is the exit condition and does not exist yet

T062's exit condition is that **the runtime version it qualifies is the version a build carries**, or that the difference is recorded as immaterial with the reason. Today nothing reads a version out of a payload or an image, so the condition is prose that cannot fail.

Three steps, in CI rather than in a document:

1. read the version the payload carries (`payload\node\node.exe --version` at build time, and the version recorded in the setup's payload listing);
2. read the version the installed services run (the installed `Host\node\node.exe --version` after `native-stack.ps1`);
3. fail on any difference between the two, or between either and the qualified version.

**One way of implementing it is vacuous, so it has its own acceptance test.** A check that compares the build's own record with the build's own record can never disagree. The acceptance test is a payload whose record says one version and whose executable says another, and the check must fail on it. A candidate implementation that passes that test is not the check this package specifies.

This is a code change, so it is not in this package: it is [#497](https://github.com/Abdelrahman1atef/clinic_system/issues/497), with these three steps and that acceptance test.

## 5. The build-floor measurement

**Measured, 2026-12-23: run `51317759731`**, `.github/workflows/windows-setup.yml`, job "the payload, installed on a machine that has nothing", on `windows-2025`, a public-repository runner of 4 CPUs and 16 GB. Head `47e3d39e`, whose payload code is master's: that branch differed from master in seven markdown files, the generator, and the two guard files, and in nothing a build reads. The times below are read from the job's own log - the log needs a token to open, so they are this lane's reading of it rather than an independent re-check:

| Step | Time |
|---|---:|
| checkout and `setup-node` | 13.7 s |
| server `npm ci` + `npm run build` | 50.2 s |
| client `npm ci` + `npm run build -w client` | 33.2 s |
| the payload build, including the PostgreSQL archive's 24-second expansion and the three prunes | 66.1 s |
| the host install (`install-host.ps1`, including `prisma migrate deploy`) | 65.3 s |
| the job, end to end | 4 min 32 s |

**This is the build machine's timing on a runner, not a clinic's, and it is not a floor.** A clinic never builds (WP-06 T027 ships it a built payload), so the number that matters for a clinic is the install's, and even that was measured on a runner rather than on clinic hardware. What the measurement settles is that the build is minutes, not hours, and that the payload pipeline has no step that needs more than a runner's memory - which is what the two development-box reports could not say.

**The memory floor is still unmeasured**, and this run does not change that: exit 134 at 2 GB and exit 137 at a larger heap are different failures, and only one is a heap limit. Its closure is a stepped run on a Windows VM at 2, 4 and 8 GB recording the exit code and the heap, and it needs a VM rather than another timing.

The runtime floor is measured the same way, one row per release in §3, by recording the installed tree's size and the working set of the four services on an idle clinic after a fresh install.

## 6. What qualifies a row, and what does not

A row is qualified when the evidence record carries: head sha, run id or the person and date, the exact OS build and edition from the machine (not from the release name), the architecture, the install form, the payload's runtime version, the database version, and the outcome with the failing step named if it failed. A row is not qualified by: a runner of a different edition, a successful build, a document, or an install that stopped before `/health/ready` answered.

## 7. How a row is measured, step by step

The same nine steps on every client machine. Each expected result is written as a **value**, not as a shape: a step that passes on "a `v24.x` version" passes on a drifted runtime, which is exactly the drift §4 exists to catch, and a row ticked that way is worse than a row left empty. Where the value comes from a file, the file is named.

1. **Install.** Run the one-file setup, choose the install folder, give the clinic's name, the Owner's e-mail and the password twice. *Expected:* the setup finishes successfully, and `C:\ProgramData\Kelancare\Configuration\installation.json` exists with `version` equal to the version the setup itself carries, an `installed_at` timestamp, and `clinic.owner_email` equal to the e-mail typed (`write-installation-record.ps1`, which `installer.nsh` calls at the end of a successful install). The address it prints is `https://clinic.local` (`install-host.ps1`: `the clinic is at https://clinic.local on this machine.`).
2. **The services are running.** `Get-Service kelancare-postgres, clinic-api, clinic-worker, clinic-gateway`. *Expected:* four rows, `Status` `Running` on every one, and `(Get-Service kelancare-postgres, clinic-api, clinic-worker, clinic-gateway).Count` is `4` - those are the four names `native-stack.ps1` registers. Three rows means one of them was never registered, which a filter that names services can hide.
3. **The HTTPS gate.** Three checks, because the first one can fail for a reason that has nothing to do with the certificate - see the note below.
   a. `curl.exe --ssl-no-revoke https://clinic.local/health/ready` *Expected:* exit code `0` and a body whose `data.status` is exactly `"ready"` - the envelope is `{"status":"success","data":{"status":"ready",...}}` (`server/src/app.ts:200`). A `503` whose `error.status` is `"not_ready"` and whose `error.failing` names a dependency is a failure of **this step**, not of the certificate (`app.ts:202`), and the dependency it names is the thing to fix.
   b. `(Invoke-WebRequest -UseBasicParsing https://clinic.local/health/ready).StatusCode` *Expected:* `200`, and only `200` - `Invoke-WebRequest` throws rather than returning anything else, so a thrown error here is the same failure as (a) with the status in it.
   c. The trust record, read back rather than assumed: `$t = (Get-Content "$env:ProgramData\Kelancare\trusted-root.json" -Raw | ConvertFrom-Json).thumbprint; Get-ChildItem Cert:\LocalMachine\Root | Where-Object Thumbprint -eq $t`. *Expected:* **exactly one** certificate, whose `Thumbprint` equals the file's value character for character - on the owner's machine `6E2E090C6BBB3A9C452D8382362DD58A8E9AC503`, `CN=Caddy Local Authority - 2026 ECC Root`. `0` certificates means the trust step did not take; more than one means the file and the store disagree about which root the clinic uses, and the row says which.
4. **The runtime the installation carries.** `& "$env:ProgramFiles\Kelancare\Host\node\node.exe" --version`. *Expected:* exactly `v24.24.0` - the version in `.nvmrc`, in the `manifest.md` §2 Node row, and in §4's pin. Not "a `v24.x`": `v24.12.0` would satisfy that shape and fail §4, and a drifted runtime is the defect #497 was filed for.
5. **The database version.** `& "$env:ProgramFiles\Kelancare\Host\pgsql\bin\psql.exe" --version`. *Expected:* exactly `psql (PostgreSQL) 16.11`, which is the string that binary prints; the archive it came from is the EDB one `manifest.md` §2 pins, and any other number is a different archive.
6. **Sign-in.** Open `https://clinic.local` in the browser and sign in with the Owner's e-mail and the password from step 1. *Expected:* the sign-in succeeds and the app opens on the Owner's account - the same e-mail that step 1 recorded in `installation.json`. A login page that refuses that pair, or an app that opens without that account behind it, fails this step and makes the installation in step 1 unusable whatever else passed.
7. **The clinic's day** - `prototype-scope.md` §2, steps 3-8, each judged against a value rather than an impression: a patient registered and then found again **by the phone number that was typed**; an appointment booked and present on that day's list **at the time chosen**; a visit recorded, completed, and present in **that patient's** history; an invoice issued whose number is the next in the clinic's sequence and whose total **equals the sum of its lines**; a payment taken and the invoice's balance exactly `0`; the accounting source events posting **exactly once**, so that invoice's entry count is `1` and not `2`.
8. **The record.** `winver`, or `(Get-ComputerInfo).WindowsProductName` and `(Get-ComputerInfo).OsBuildNumber`, for the exact build and edition - §6 requires them from the machine and not from the release name; `$env:PROCESSOR_ARCHITECTURE`, which reads `AMD64` on x64 and `ARM64` on anything else; then the install form, the two versions from steps 4 and 5, and the outcome of every step above with the first failure named.
9. **Backup and restore are not here.** They belong to WP-05 (T039, T040) and a row does not fill them; a qualification row that claimed a restore it never performed would be the worst kind of green.

**A plain `curl.exe https://clinic.local/health/ready` fails on a stock Windows machine, and that is expected evidence, not a failure.** It exits **35** with `schannel: next InitializeSecurityContext failed: CRYPT_E_NO_REVOCATION_CHECK (0x80092012)`: the chain built and the certificate is trusted, but curl's Schannel backend demanded a revocation check and the installation's own root has no CRL or OCSP responder to answer it. `--ssl-no-revoke` disables the revocation check **only** - chain validation stays on, so an untrusted root still fails with **60**, `SEC_E_UNTRUSTED_ROOT`, which is the failure this gate exists to catch. Both codes belong in the row's evidence: 35 with `CRYPT_E_NO_REVOCATION_CHECK` means trusted-but-unverifiable-revocation, 60 means not trusted. Reading 35 as "the certificate is broken" sends the next person into the installer for a fault that is not there - and it would make the gate impossible to pass on any machine that cannot reach a CRL, which for an offline clinic is every machine.

**And the product has the same fault in two places**, which is why this is not only a document: `deploy/windows/install-clinic.ps1:793` (step 7 of the Docker-era installation) and `deploy/windows/start-clinic.ps1:141` both run `curl.exe -fsS` against `/health/ready` without `--ssl-no-revoke`, so an installation that cannot reach a CRL would fail its own health check and report it as an untrusted certificate. Filed as [#545](https://github.com/Abdelrahman1atef/clinic_system/issues/545) - the installation path owns the fix; this document owns the gate and the expected evidence.

## 8. Order

1. The version check (§4) - it is the exit condition and everything else is weaker without it. [#497](https://github.com/Abdelrahman1atef/clinic_system/issues/497).
2. The build-floor record (§5) on `windows-latest`, which is a workflow log away and needs no new hardware.
3. Row 1 with the one-file setup, on the owner's machine, once the setup is signed (WP-06). His machine has already run the product from an earlier build; the row is the setup, not the payload.
4. Rows 2-6, one VM each, when someone owns them.
