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

**No x64 client edition can come from CI, and this is the answer to the question that gets asked every time.** Every GitHub-hosted **x64** Windows runner is a **Server** edition: `windows-2022` and `windows-2025`, with `windows-latest` and `windows-2025-vs2026` pointing at the latter, and `windows-2019` no longer offered (GitHub's hosted-runner table, read 2026-12-23). GitHub does host one Windows **client** edition, and it is **Windows 11 Arm64** - `windows-11-arm` and `windows-11-vs2026-arm` - so it is arm64 and cannot close an x64 row, though it is the machine [qualification-arm64.md](qualification-arm64.md) now has. A runner proves the mechanism and runs the suite; an x64 client-edition row needs an x64 client machine a person owns, and §3 is written to say so.

## 3. The rows to qualify

Each row needs: the exact build, the edition, the architecture, the install form (payload by hand, or the one-file setup), the runtime version the payload carried, the database version, the outcome, and the run or the person that observed it.

| # | Release and build | Edition | Install form | What the row proves | Where it can be measured |
|---|---|---|---|---|---|
| 1 | Windows 11 26H2, 26300.x | Home | one-file setup | The customer baseline: the release, edition and install form a new clinic is most likely to have | Owner's machine (already Home 26H2; the setup row needs the signed setup, WP-06) |
| 2 | Windows 11 26H2, 26300.x | Pro | one-file setup | The management surface a clinic with policy expects, on the same build | A Windows 11 Pro machine or VM. Closes when someone owns a Pro host - the owner's own machine is Home, so this is not his to supply by accident |
| 3 | Windows 11 25H2, 26200.x | Home and Pro | one-file setup | An existing installation is not forced to move | A 25H2 machine or VM. Closes with a VM built from Microsoft's 25H2 media; no hardware purchase needed |
| 4 | Windows 11 24H2, 26100.x | Home and Pro | one-file setup | A machine that no longer receives updates still runs the product | A 24H2 machine or VM, same route as row 3 |
| 5 | Windows 10 x64 - **release to be confirmed**; the row is written against 22H2, 19045.x, until his VM says otherwise | Home or Pro, as the VM has it | one-file setup | The owner's decision that Windows 10 is supported - the row with the most decision behind it and the least evidence | **His own Windows 10 x64 VM.** He has it; its release is not yet recorded, and this row is filled when it is rather than guessed. A VM is a client edition and counts as one - and because it is a VM, the row says what it covers: the install, the services, `/health/ready` and a clinic's day. It does not cover graphics or disk timing, where a virtual device reports the hypervisor rather than the clinic |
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

## 7. Order

1. The version check (§4) - it is the exit condition and everything else is weaker without it. [#497](https://github.com/Abdelrahman1atef/clinic_system/issues/497).
2. The build-floor record (§5) on `windows-latest`, which is a workflow log away and needs no new hardware.
3. Row 1 with the one-file setup, on the owner's machine, once the setup is signed (WP-06). His machine has already run the product from an earlier build; the row is the setup, not the payload.
4. Rows 2-6, one VM each, when someone owns them.
