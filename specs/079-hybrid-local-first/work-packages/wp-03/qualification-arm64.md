# WP-03 | T063 ARM64 native and emulated qualification plan

Deliverable for T063. Written 2026-12-23 against master `b12641a3`. Parent specification: [spec.md](spec.md). Status: **Plan only. ARM64 is planned, not proved, and nothing in this package claims otherwise.**

## 1. The verdict this document does not give

T063 owns the ARM64 verdict and this is its plan, not its evidence. There is no ARM64 build and no ARM64 run. **The machine, however, now exists**: GitHub hosts Windows 11 Arm64 runners (`windows-11-arm`, `windows-11-vs2026-arm`), so the host is no longer the hard part - the missing database archive is (§2). What follows is what would have to be true, what is already known to be true, and the one prerequisite that could end ARM64 rather than delay it.

## 2. The four prerequisites

| # | Prerequisite | Status on 2026-12-23 | What closes it |
|---|---|---|---|
| 1 | A Windows ARM64 Node 24 runtime | **Available.** Node publishes `node-v24.24.0-win-arm64.zip` alongside the x64 archive (nodejs.org `SHASUMS256.txt`, read 2026-12-23) | The payload would need to fetch it by digest instead of copying the build host's `node.exe`, which today is x64 |
| 2 | A Prisma 5.22 query engine for Windows ARM64 | **Unresolved.** `server/prisma/schema.prisma` declares no `binaryTargets`, so `prisma generate` produces the build host's target only. Whether 5.22 publishes a Windows ARM64 target is to be confirmed against the version the payload installs | If it does not, adding a target is a source change and therefore an issue, not a WP-03 edit |
| 3 | PostgreSQL for Windows ARM64 | **Blocking.** EDB publishes Windows x86-64 archives (and legacy x86-32); the download page read on 2026-12-23 lists no Windows ARM64 build. There is no vendor archive to pin, and the installer's whole database story is "unpack this pinned archive" | Either a vendor ARM64 build appears, or ARM64 needs a different database distribution - which is an architecture decision, not a packaging one. The gap can be **demonstrated** rather than asserted: see §5 |
| 4 | Caddy, age, rclone and WinSW for Windows ARM64 | **Unresolved, per binary.** Caddy, age and rclone publish Windows ARM64 builds of their releases; WinSW's ARM64 support is to be confirmed. Each would need its own pin, in the shape `native-stack.ps1` already uses | One pin per binary, verified twice as the x64 ones are |

Prerequisite 3 is the one that decides the outcome. A product that cannot install its database on an ARM64 machine cannot run there natively, whatever the other three say.

## 3. Native, then emulated, and never the two conflated

- **Native ARM64** is the only configuration that could be called supported. It needs all four prerequisites.
- **x64 emulation on an ARM64 host** is how Windows runs x64 applications on Arm. It would let the existing x64 payload run, and it is **not** evidence for a native ARM64 claim: the binaries are still x64, the Prisma engine is still x64, and the database is still the x64 archive. If the owner wants emulation to count as a supported configuration, that is a separate decision with its own row in `builds.md` §6, and the row would say what it is: x64 software, emulated.
- Emulation on an x64 host is a development convenience and appears in no support statement.

## 4. What a proof would look like

For each of native and emulated:

1. a Windows 11 on Arm machine with its exact build and edition recorded from the machine;
2. the payload built for that architecture, with each binary's ARM64 digest pinned the way the x64 ones are;
3. `native-stack.ps1` end to end: `initdb`, `pg_ctl register`, `prisma migrate deploy`, the `pgboss` schema, both Node services, Caddy, and `/health/ready` with the certificate verified;
4. a clinic's day on it: a patient registered, an appointment booked, an invoice issued, a payment taken, a backup and a restore - the prototype's own definition;
5. the payload's runtime version and the Prisma engine's platform, both read from the installed machine rather than from the build.

Anything short of that is a plan, and this document says so about itself.

## 5. The demonstration, which is now possible and is the closure for this row

Because GitHub hosts a Windows 11 Arm64 runner, the limitation can be shown rather than described: a job on `windows-11-arm` that runs the payload install and fails where the database archive is missing - the EDB page offers no Windows ARM64 build, so `native-stack.ps1` has nothing to unpack and no ARM64 PostgreSQL to register. That run turns **"ARM64 is planned, not proved"** into **"ARM64 is blocked, and here is the run that proves it"**, which is a stronger statement and the only ARM64 evidence this package can honestly produce without a vendor archive.

Filed as #507, the row's closure, rather than built tonight, because it needs a workflow job and the run is not the deliverable - the finding is.

**Is it worth the runner minutes?** Yes, once, and for a specific reason: it converts an argument into an observation, and it will be re-run automatically if somebody later adds an ARM64 database distribution. It is not worth a recurring job: a nightly run that fails for a known reason is a red build everybody learns to ignore, which is worse than no run at all.

## 6. What this means for packaging

Nothing in WP-06 may ship an ARM64 artifact before T063 records its evidence, and no support statement may mention ARM64 until then. `builds.md` §6 carries the same sentence, because a claim that appears in two documents has to be the same claim in both.
