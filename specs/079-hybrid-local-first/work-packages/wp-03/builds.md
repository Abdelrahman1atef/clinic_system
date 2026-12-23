# WP-03 | T061 supported Windows builds, editions and architectures

Deliverable for T061. Rewritten 2026-12-23 against master `b12641a3`. Parent specification: [spec.md](spec.md). Master §§7.1, 7.2, 7.5, 32 govern it. Status: **Proposed**. No source change, no installer, no packaging.

**Why this file was rewritten.** The 2026-12-16 version described the clinic installation as the compose stack: it listed the Redis server as a required dependency, said Redis runs as a Linux container under the Docker Desktop and WSL2 the installation requires, and put the API's refusal to start without Redis (`server.ts:103`) in the middle of the support statement. None of that is true of what a clinic receives. The delivery path is `deploy/windows/native/native-stack.ps1`: PostgreSQL from the EDB archive, the payload's own Node runtime, a portable MSYS2 shell, Caddy, age, rclone and WinSW as Windows services, with no Docker, no WSL2, no hypervisor and no Redis (master §7.5, amended 19 December 2026). A support statement written against the wrong architecture is the defect this rewrite removes.

Every Microsoft date and build number below was read from Microsoft's own pages, and re-read on 2026-12-23; the URLs are in §9. Nothing here is quoted from memory.

## 1. What T061 has to answer

1. Which Windows releases are supported for a clinic installation, and until when.
2. Which editions the *application* needs, and which editions a *clinic deployment* needs. These are different questions and the gap between them is the deliverable.
3. Which architectures are supported, and which are not yet qualified.
4. What the host must have to build and to run, stated separately.

## 2. What the application itself requires

Verified in this repository, not assumed. "The installation" is what `native-stack.ps1` builds on the clinic's machine.

| Requirement | Value | Where |
|---|---|---|
| Node.js | major 24 (`.nvmrc`), bundled in the payload as `node.exe` - a clinic's machine has no Node.js and installs none | `.nvmrc`, `deploy/windows/setup/build-payload.ps1`, `deploy/windows/native/README.md` |
| Prisma | 5.22, whose query engine is a per-platform binary. The payload runs `npm ci --omit=dev`, whose `postinstall` is `prisma generate`, on a Windows build host, so the engine it carries is the Windows one | `server/package.json:32`, `deploy/windows/setup/build-payload.ps1` |
| Password hashing | `bcryptjs` 3.0.3, pure JavaScript, no native addon to build on the host | `server/package.json` |
| Database | PostgreSQL 16.11, from the EDB `postgresql-16.11-1-windows-x64-binaries.zip`, digest-pinned, registered as a Windows service by `pg_ctl register` | `deploy/windows/setup/archive-digest.ps1`, `native-stack.ps1` step 6 |
| Queue, sessions, rate-limit window, challenges | rows in that same PostgreSQL (`pg-boss` in the `pgboss` schema; `app_session_store` for sessions, limits and challenges). **No Redis on any path** | `deploy/env.local.example`, `server/src/shared/challenge.ts`, master §7.5 |
| Services | `clinic-api`, `clinic-worker` and `clinic-gateway` as Windows services through WinSW, `clinic-recovery` added by its own installer | `native-stack.ps1` steps 8-9, `deploy/windows/recovery/` |
| Gateway | Caddy 2.11.9, digest-pinned, serving `https://clinic.local` from Caddy's own authority, with the root trusted by the machine's store | `native-stack.ps1` step 9 |
| Backup tooling | `age`, `age-keygen`, `rclone` and WinSW in `Host\bin`, each digest-pinned; the backup scripts run through the payload's Git Bash | `native-stack.ps1` step 2, `deploy/backup/` |
| Shell | Electron 45.8.2, per-machine install, reading the root certificate's thumbprint back | `desktop/package.json`, `desktop/installer/` |
| Nothing needing a native toolchain at install time | no `sharp`, `canvas`, `puppeteer` or `better-sqlite3` in the server's production tree | `server/package.json` |
| No container runtime, no hypervisor, no Linux subsystem | the installation is Windows services and binaries | `deploy/windows/native/README.md` |
| Windows 11 minimum hardware | TPM 2.0, UEFI with Secure Boot capable firmware, 4 GB RAM, 64 GB storage, 2 or more cores on a compatible 64-bit processor, DirectX 12 with WDDM 2.0 | Microsoft, §9 |

The last row is Microsoft's floor for the operating system, not ours. It is lower than what this application needs to build, which is why §7 separates the two.

## 3. The evidence, split by what it actually covers

This is the section that must not blur, because the difference between "the stack runs on Windows" and "the product runs on the Windows a clinic owns" is the whole of T062.

**What a CI runner has proved, on Windows Server 2025 Datacenter x64.** Run `51311453499` of `.github/workflows/windows-native.yml`, head `c3521ad7`, 2026-12-23 10:38Z, on Microsoft Windows Server 2025 Datacenter 10.0.26100 (runner image `windows-2025-vs2026`, version 20261213.340.1). The job ran `native-stack.ps1` end to end and observed, in its own log:

- the PostgreSQL 16.11 archive downloaded and verified against its pin, unpacked, `initdb` run, and `pg_isready` answering on `127.0.0.1:5433`;
- `prisma migrate deploy` completing against that database, and the `pgboss` schema present with 13 tables owned by `postgres`;
- `clinic-api` and `clinic-worker` registered as services and answering;
- the payload's `node.exe` copied into the installation as **v24.24.0**, and that copy being what the services run;
- Caddy serving `https://clinic.local`, and `/health/ready` answering **with the certificate verified**, which no untrusted root passes.

**What a client edition has proved, and by whom.** One machine: the owner's own Windows 11 Home 26H2, build 26300.10251, AMD Ryzen 7 5800H x64, recorded in master §4.4 with Node 24.12.0 x64, the Prisma native query engine loading and the schema engine executing. Since then the same machine has run the product as its user: he installed it, signed in, and used it (master, 23 December; the register records his field acceptance of the WP-01 outcome). That is the client-edition evidence, and it is the only client-edition evidence there is.

**What neither covers.** A CI runner is a Server edition: Server 2025 proves the mechanisms work on Windows, and it cannot stand in for a client edition, because the customer platform is Windows 10 and 11 client, and Server is explicitly not a customer platform (§5). The owner's machine proves the product runs on one client edition and one hardware family. Nothing here has measured Windows 10, an ARM64 device, a machine below 8 GB, a managed clinic PC with antivirus and policy, or the time an install takes on clinic hardware.

## 4. Supported Windows releases

From Microsoft's release information and supported-versions pages, re-read 2026-12-23 (unchanged from the 2026-12-16 reading).

| Release | Build | Available | End of updates, Home / Pro / Pro Education / Pro for Workstations | End of updates, Enterprise / Education / IoT Enterprise | Decision |
|---|---|---|---|---|---|
| **26H2** | 26300 | 2026-09-29 | 2028-10-10 | 2029-10-09 | **Supported.** The current annual release and the recommended target for a new installation |
| **26H1** | 28000 | 2026-02-10 | 2028-03-14 | 2029-03-13 | **Supported where it exists, not a target.** Microsoft scopes 26H1 to new devices that came to market in early 2026 and does not offer it as an in-place update from 24H2 or 25H2 |
| **25H2** | 26200 | 2025-09-30 | 2027-10-12 | 2028-10-10 | **Supported.** An existing clinic installation on 25H2 is not required to move |
| **24H2** | 26100 | 2024-10-01 | End of updates | 2027-10-12 | **Supported, all editions, by the owner's decision in §5.** Microsoft ended updates for Home, Pro, Pro Education and Pro for Workstations; Enterprise, Education and IoT Enterprise continue to 2027-10-12 |
| **23H2** | 22631 | 2023-10-31 | End of updates | End of updates | **Supported, all editions, by the owner's decision in §5.** Microsoft updates have ended for every edition |
| **LTSC 2024** | 26100 | 2024-10-01 | Mainstream 2029-10-09 | Extended 2034-10-10, IoT Enterprise only | **Supported for a clinic that buys LTSC**, with the caveat below |
| **Windows 10 22H2** | 19045 | 2022-10-18 | End of updates 2025-10-14 | End of updates 2025-10-14 | **Supported by the product, all editions, by the owner's decision in §5.** Microsoft ended updates on 2025-10-14, so it receives no security updates; a clinic choosing it carries that |

Two caveats that change how the table may be used:

- **Windows 11 Enterprise LTSC 2024 has no extended support.** Its updates end 2029-10-09. Only Windows 11 IoT Enterprise LTSC 2024 runs to 2034-10-10. A clinic offered "LTSC" must be told which of the two it is getting.
- **IoT Enterprise is not supported on 26H1**, so an IoT Enterprise LTSC installation stays on its own branch and does not follow the annual releases.

**The rule this produces is the owner's.** On 2026-12-16 he decided that the product runs on Windows 10 and Windows 11 in any edition, Home included, and that the Pro-or-above requirement is withdrawn. The update dates in the table are therefore a **risk the clinic carries, not a support condition the product imposes**. Two consequences follow and both belong in the support statement rather than in a footnote: a clinic on Windows 10, or on any release whose Microsoft updates have ended, receives no security updates at all, and nothing in this product changes that; and a clinic on Home has no administrator-controlled encryption recovery, no domain or Entra join and no policy surface, so its encryption at rest depends on a Microsoft account holding the recovery key. Those are stated as accepted risks, in the clinic's own words, not argued back as requirements.

**Windows 10 build floor.** The Docker-era installer checked for build 19044. The native installation's own floor is not asserted here: it registers PostgreSQL and WinSW services, both documented for Windows 10 1809 and later, and the PostgreSQL 16 binaries EDB publishes target x64 Windows. T062 measures the actual floor on the oldest release the product claims rather than inheriting the old number.

## 5. Editions: what the application needs and what a clinic needs

**The application needs no particular edition.** Nothing in the requirement list in §2 uses Pro, domain join, BitLocker or Group Policy. The one measured client machine is a Home edition, and the product supports Home.

What each edition gives a clinic, stated so a clinic can weigh it rather than as a condition of support:

| Edition | Application | Clinic deployment | Why |
|---|---|---|---|
| Home | Runs | **Supported** | Encryption at rest is Device Encryption, which needs a Microsoft account holding the recovery key; no domain or Entra join, no Group Policy, no Remote Desktop |
| Pro | Runs | **Supported** | Adds BitLocker with administrator-controlled recovery material, domain or Entra join, Group Policy and Remote Desktop |
| Pro Education, Pro for Workstations | Runs | Supported | Same management and encryption surface as Pro for this purpose |
| Enterprise, Education | Runs | Supported | Longer update window: to 2029-10-09 on 26H2 |
| IoT Enterprise LTSC 2024 | Runs | Supported where a fixed-function host is wanted | Updates to 2034-10-10, at the cost of staying on one branch |
| Windows Server | Not a customer platform | Not supported | Server images exist only in CI and cloud infrastructure. A Server image evidences a mechanism, never a client-edition claim (§3) |

**This is the owner's decision, and it is recorded as he made it.** On 2026-12-16 he decided that the product runs on Windows 10 and Windows 11 in any edition, Home included, and withdrew the Pro-or-above requirement. So no edition is excluded and no edition is a condition of support. What the edition still decides is what protects the machine, and a clinic on Home has no administrator-controlled encryption recovery, no domain or Entra join and no policy surface, so its encryption at rest depends on a Microsoft account holding the recovery key. That is a risk the clinic accepts with its eyes open, disclosed in the support statement and in WP-05's per-edition protection matrix, not a requirement argued back at the buyer.

## 6. Architectures

| Architecture | Status | Basis |
|---|---|---|
| **x64 (AMD64)**, Intel and AMD | **Supported**, with the split in §3: the mechanism proved on Windows Server 2025 x64 in CI, the product proved on one client machine, Windows 11 Home 26H2 x64 | Run `51311453499`; master §4.4 |
| **ARM64** (Windows 11 on Arm) | **Not qualified. Planned, not proved** - [qualification-arm64.md](qualification-arm64.md) | Three prerequisites are unresolved: a Windows ARM64 Node 24 runtime (published by Node, so available), a Prisma 5.22 query engine for Windows ARM64 (`server/prisma/schema.prisma` names no `binaryTargets`, so it generates for the build host only), and PostgreSQL for Windows ARM64 (EDB publishes Windows x86-64 and legacy x86-32 only, so there is no vendor archive to pin). The third is the one that could end ARM64 rather than delay it |
| **x86 (32-bit)** | **Not supported** | Node 24 does not ship a 32-bit Windows runtime, so the question does not arise |
| ARM64 by emulation on an x64 host | Not a supported configuration | Emulation is a development convenience; it is not evidence for a clinic machine |

T063 owns the ARM64 verdict and must not be pre-empted by packaging: nothing in WP-06 may ship an ARM64 artifact before T063 records its evidence.

**Redis is not in this table because it is not in the installation.** The 2026-12-16 version of this file had a paragraph explaining how a clinic runs Redis in a Linux container under Docker Desktop and WSL2, and what happens when that container stops. That paragraph described a stack the product no longer installs: the queue, the sessions, the rate-limit window and the challenge store are rows in the clinic's PostgreSQL, and the profile runs with `CACHE_STORE=none`. The hosted platform still runs Redis; a clinic does not. The licensing and rights consequence of that is [redis.md](redis.md).

## 7. The build floor and the run floor are different numbers

A machine that satisfies the runtime requirement may still be unable to *build* the application from source, and that is a supported-configuration answer rather than an operational footnote.

| Floor | What is known | Status |
|---|---|---|
| Runtime, disk | The setup is 696 MB; the PostgreSQL archive is 324,093,756 bytes and unpacks to about 840 MB, of which `pgAdmin 4` (about 680 MB), `StackBuilder` and `doc` are removed on the clinic's machine; the installation adds the API, the web app, the Node runtime and the database's own data directory | The payload numbers are measured in the build; the installed total is **unmeasured** and T062 measures it |
| Runtime, memory | Unknown below 8 GB. The native stack runs PostgreSQL plus two Node services plus the gateway on one machine | **Unmeasured.** T062 measures the floor, and the Windows 11 minimum of 4 GB is Microsoft's number, not a measured one |
| Build, server | **Measured on the machine that builds a payload**, run `51317759731` (`.github/workflows/windows-setup.yml`, `windows-2025`, 2026-12-23): `npm ci` and `npm run build` take **50.2 s**. Before that, two development-box reports: on a 2 GB Linux box `tsc` aborted with exit 134 and wrote no `dist`; on a second box with a 6 GB heap, `tsc` and `prisma generate` were killed with exit 137 | The timing is a measurement on one runner, not a minimum. What memory the build needs is still unmeasured - the two reports bracket it between 2 GB and 6 GB, which is not an answer |
| Build, client | **Measured on the same run**: `npm ci` and `npm run build -w client` take **33.2 s**. The earlier report stands as history: `tsc -b` aborts on the default heap and finishes in about 35 seconds with `NODE_OPTIONS=--max-old-space-size=6144` | Same limit: a timing on one runner, not a floor |

**What the measurement settles, and what it does not.** It settles the cost: a full payload - the server build, the client build, the payload assembly including the PostgreSQL archive's 24-second expansion, and a host install - takes **4 minutes 32 seconds** on a `windows-2025` runner (run `51317759731`: 50.2 s server build, 33.2 s client build, 66.1 s payload, 65.3 s install, the rest checks and checkout). It does **not** settle the floor: a timing at one machine's memory says nothing about the minimum, and the two development-box reports disagree in a way that matters - exit 134 on one machine and exit 137 on another at a larger heap are different failures, and only one of them is a heap limit. So **the memory floor is still unmeasured**, and T062 owns it; the closure is a stepped run on a Windows VM at 2, 4 and 8 GB recording the exit code and the heap, not another timing at 16 GB.

The consequence for packaging: a clinic host is never asked to build the application. It receives a built artifact (WP-06 T027), and the build floor is a requirement on the build machine and on CI, not on the clinic. Stating that plainly prevents a support case where a clinic is asked to run `npm run build` on a 4 GB machine.

## 8. Open questions, and what closes each

| Question | Why it cannot be answered from this repository | Closes with |
|---|---|---|
| The runtime version a clinic actually receives | The payload copies the build host's `node.exe` and records no digest, so the version is whatever `.nvmrc`'s `24` resolved to on the build day (v24.24.0 in run `51311453499`) | [qualification-x64.md](qualification-x64.md) §4, the version check T062 adds; and T062's exit condition that the qualified version is the version a build carries |
| Notification capability by edition | Windows notification delivery depends on the shell's runtime and the machine's policy; the repository has the capability, not the per-edition behaviour | WP-14, OD-15 |
| What each edition protects at rest | BitLocker versus Device Encryption is a Microsoft fact; which a clinic uses is theirs | WP-05 T126, OD-34 |
| ESU servicing windows for Windows 10 | Microsoft's ESU programme is a commercial decision with dates that change | OD-15; T134's servicing matrix |
| ARM64 | §6: no vendor PostgreSQL archive for Windows ARM64, no Prisma Windows ARM64 engine target today | T063, [qualification-arm64.md](qualification-arm64.md) |
| The real build and runtime floors | §7: unmeasured | T062 |
| Redis on Windows | **Closed.** A clinic installs no Redis, so there is no Redis to run on Windows | [redis.md](redis.md), OD-16 |

## 9. Sources

- Windows 11 release information, current versions, end-of-updates dates and the latest build 26300.10253 on 2026-12-11: https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information (re-read 2026-12-23)
- Supported versions of Windows client, including Windows 10 22H2 end of updates on 2025-10-14 and the LTSC rows: https://learn.microsoft.com/en-us/windows/release-health/supported-versions-windows-client (re-read 2026-12-23)
- Windows 11 minimum system requirements (TPM 2.0, UEFI Secure Boot capable, 4 GB RAM, 64 GB storage): https://www.microsoft.com/en-us/windows/windows-11-specifications
- Edition management and encryption differences, cited in [spec.md](spec.md): Microsoft's Windows Home to Pro upgrade article and the business edition comparison
- EDB's PostgreSQL binaries page, for what the database archive is and which architectures it exists for: https://www.enterprisedb.com/download-postgresql-binaries (read 2026-12-23)
- The Node runtime's Windows ARM64 archive: https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt (read 2026-12-23; `node-v24.24.0-win-arm64.zip` is published)
- The measured client machine: master §4.4
- The Windows Server 2025 run: `.github/workflows/windows-native.yml` run `51311453499`, head `c3521ad7`, 2026-12-23

## 10. What this does not decide

- Which edition a clinic runs is the clinic's own choice within the supported set; the product imposes no edition requirement, and this document records what each edition gives rather than recommending one.
- The build and runtime floors are measured by T062 and T063, not assumed here.
- ARM64 is T063's verdict, and it is planned rather than proved.
- No installer, service supervision, update channel or notification work appears here; those are WP-06 and WP-14.
