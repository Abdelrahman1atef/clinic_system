# WP-03 | T061 supported Windows builds, editions and architectures

Draft deliverable for T061, 2026-12-16. Written against master `5e26f820`. Parent specification: [spec.md](spec.md). Master §§7.1, 7.2, 28, 32 and the [package prompt](../../agent-prompts/WP-03-windows-runtime-qualification.md) govern it. Status: **Proposed**. No source change, no installer, no packaging.

Every Microsoft date and build number below was read from Microsoft's own pages on 2026-12-16; the URLs are in §7. Nothing here is quoted from memory.

## 1. What T061 has to answer

1. Which Windows releases are supported for a clinic installation, and until when.
2. Which editions the *application* needs, and which editions a *clinic deployment* needs. These are different questions and the gap between them is the deliverable.
3. Which architectures are supported, and which are not yet qualified.
4. What the host must have to build and to run, stated separately.

## 2. What the application itself requires

Verified in this repository, not assumed.

| Requirement | Value | Where |
|---|---|---|
| Node.js | `>=24 <25`, so a Windows x64 Node 24 runtime | `server/package.json:6-8`, `client/package.json:6-8`, `.nvmrc` |
| Prisma | 5.22, whose query engine is a per-platform binary, so each target architecture needs its own engine | `server/package.json` |
| Password hashing | `bcryptjs` 3.0.3, pure JavaScript, no native addon to build on the host | `server/package.json` |
| Queue and cache | `bullmq` 6.3.8 and `ioredis` 6, both Node packages. The **Redis server** is the external dependency and has no official Windows build (OD-16, T064) | `server/package.json` |
| Database | PostgreSQL 15 | `deploy/compose.yaml` |
| Edge | Caddy or a fronting proxy, selected by `EDGE_MODE` | `deploy/modes/caddy.caddy`, `deploy/modes/proxy.caddy`, `server/src/config/env.ts:343` |
| Nothing needing a native toolchain at install time | no `sharp`, `canvas`, `puppeteer` or `better-sqlite3` in the server's dependencies | `server/package.json` |
| Windows 11 minimum hardware | TPM 2.0, UEFI with Secure Boot capable firmware, 4 GB RAM, 64 GB storage, 2 or more cores on a compatible 64-bit processor, DirectX 12 with WDDM 2.0 | Microsoft, §7 |

The last row is Microsoft's floor for the operating system, not ours. It is lower than what this application needs to build, which is why §6 separates the two.

**A version gap worth recording now.** The shipped image pins `node:24-alpine@sha256:8a32c8cf...`, which resolves to **Node 24.22.2** (image built 2026-10-28, `NODE_VERSION=24.22.2`), while the only measured Windows host ran Node **24.12.0** (master §4.4). Both satisfy `>=24 <25`, so nothing is broken, but the proof evidences a different patch line than the image a clinic would run. **T062's exit condition is that the runtime version it qualifies is the version the shipped image resolves to** (Node 24.22.2 today), or that the difference from the measured 24.12.0 is recorded as immaterial with the reason. Qualifying 24.12.0 again satisfies nothing, because the image a clinic runs is 24.22.2. The manifest in [manifest.md](manifest.md) records the version behind each digest so the two can be compared.

**The check that exit condition needs, since no code reads a version out of an image today.** T062 implements it as three steps, in CI rather than in a document: read the version from the built image's manifest or config (the same `config.Env` the manifest documents), run `node --version` inside the built image, and fail on any difference between the two or between either and the qualified version. Until that check exists, the exit condition is prose that cannot fail, which is why the task is not Ready without it.

**And one way of implementing it is vacuous, so it gets its own named acceptance test.** A check that reads only `config.Env` compares the manifest to itself: it can never disagree with the image it was read from. The acceptance test is a built image whose `config.Env` says one version and whose `node --version` says another, and the check must fail. If a candidate implementation passes that test, it is not the check this package specifies.

## 3. Supported Windows releases

From Microsoft's release information and supported-versions pages, read 2026-12-16.

| Release | Build | Available | End of updates, Home / Pro / Pro Education / Pro for Workstations | End of updates, Enterprise / Education / IoT Enterprise | Decision |
|---|---|---|---|---|---|
| **26H2** | 26300 | 2026-09-29 | 2028-10-10 | 2029-10-09 | **Supported.** The current annual release and the recommended target for a new installation |
| **26H1** | 28000 | 2026-02-10 | 2028-03-14 | 2029-03-13 | **Supported where it exists, not a target.** Microsoft scopes 26H1 to new devices that came to market in early 2026 and does not offer it as an in-place update from 24H2 or 25H2 |
| **25H2** | 26200 | 2025-09-30 | 2027-10-12 | 2028-10-10 | **Supported.** An existing clinic installation on 25H2 is not required to move |
| **24H2** | 26100 | 2024-10-01 | End of updates | 2027-10-12 | **Supported, all editions, by the owner's decision in §4.** Microsoft ended updates for Home, Pro, Pro Education and Pro for Workstations; Enterprise, Education and IoT Enterprise continue to 2027-10-12 |
| **23H2** | 22631 | 2023-10-31 | End of updates | End of updates | **Supported, all editions, by the owner's decision in §4.** Microsoft updates have ended for every edition |
| **LTSC 2024** | 26100 | 2024-10-01 | Mainstream 2029-10-09 | Extended 2034-10-10, IoT Enterprise only | **Supported for a clinic that buys LTSC**, with the caveat below |
| **Windows 10 22H2** | 19045 | 2022-10-18 | End of updates 2025-10-14 | End of updates 2025-10-14 | **Supported by the product, all editions, by the owner's decision in §4.** Microsoft ended updates on 2025-10-14, so it receives no security updates; a clinic choosing it carries that |

Two caveats that change how the table may be used:

- **Windows 11 Enterprise LTSC 2024 has no extended support.** Its updates end 2029-10-09. Only Windows 11 IoT Enterprise LTSC 2024 runs to 2034-10-10. A clinic offered "LTSC" must be told which of the two it is getting.
- **IoT Enterprise is not supported on 26H1**, so an IoT Enterprise LTSC installation stays on its own branch and does not follow the annual releases.

**The rule this produces is the owner's, and it is not the one this document first recommended.** On 2026-12-16 he decided that the product runs on Windows 10 and Windows 11 in any edition, Home included, and that the Pro-or-above requirement is withdrawn. The update dates in the table are therefore a **risk the clinic carries, not a support condition the product imposes**. Two consequences follow and both belong in the support statement rather than in a footnote: a clinic on Windows 10, or on any release whose Microsoft updates have ended, receives no security updates at all, and nothing in this product changes that; and a clinic on Home has no administrator-controlled encryption recovery, no domain or Entra join and no policy surface, so its encryption at rest depends on a Microsoft account holding the recovery key. Those are stated as accepted risks, in the clinic's own words, not argued back as requirements.

**What this document cannot claim yet.** The application has been measured on exactly one machine: Windows 11 Home 26H2 build 26300.10251. "Runs on Windows 10" and "runs on any edition" are the product's commitment from his decision, and T062 has to evidence them rather than this document asserting them. That is the honest boundary between a decision and a measurement.

## 4. Editions: what the application needs and what a clinic needs

**The application needs no particular edition.** Nothing in the dependency list in §2 requires Pro, domain join, BitLocker or Group Policy. The application runs on Home as well as Pro, and the one machine measured so far is a Home edition.

**What a clinic gets beyond the application is real, and it is not a support condition.** The owner withdrew the Pro-or-above requirement on 2026-12-16. What follows is what each edition provides, stated so a clinic can weigh it, not as a condition on running the product:

| Edition | Application | Clinic deployment | Why |
|---|---|---|---|
| Home | Runs | **Supported** | Encryption at rest is Device Encryption, which needs a Microsoft account holding the recovery key; no domain or Entra join, no Group Policy, no Remote Desktop |
| Pro | Runs | **Supported** | Adds BitLocker with administrator-controlled recovery material, domain or Entra join, Group Policy and Remote Desktop |
| Pro Education, Pro for Workstations | Runs | Supported | Same management and encryption surface as Pro for this purpose |
| Enterprise, Education | Runs | Supported | Longer update window: to 2029-10-09 on 26H2 |
| IoT Enterprise LTSC 2024 | Runs | Supported where a fixed-function host is wanted | Updates to 2034-10-10, at the cost of staying on one branch |
| Windows Server | Not a customer platform | Not supported | The register treats Windows x64 client as the customer baseline; Server images exist only in cloud infrastructure and cannot evidence a client-edition claim |

The consequence for the proof, and it points the other way from where an earlier version of this document put it: **the only measured machine is Windows 11 Home**, which is now one of the editions the product supports. That makes the measurement the stronger position, not the weaker one. The edition a clinic is most likely to already own is the one the baseline was taken on, so the proof was taken on the configuration a buyer will actually have rather than on a licence they would have to upgrade to. What it does not cover is the management and encryption surface Pro and above add, and it says nothing yet about Windows 10 or about storage at rest, which is T062's and T126's work. Those are gaps in coverage, not contradictions of the decision.

**This is the owner's decision, and it is recorded as he made it.** On 2026-12-16 he decided that the product runs on Windows 10 and Windows 11 in any edition, Home included, and withdrew the Pro-or-above requirement. So no edition is excluded and no edition is a condition of support. What the edition still decides is what protects the machine, and a clinic on Home has no administrator-controlled encryption recovery, no domain or Entra join and no policy surface, so its encryption at rest depends on a Microsoft account holding the recovery key. That is a risk the clinic accepts with its eyes open, disclosed in the support statement and in WP-05's per-edition protection matrix, not a requirement argued back at the buyer. Nothing here is a recommendation to prefer Home; it is the statement of what each edition gives, now that the choice is the clinic's.

## 5. Architectures

| Architecture | Status | Basis |
|---|---|---|
| **x64 (AMD64)**, Intel and AMD | **Supported**, one machine measured | Windows 11 Home 26H2 build 26300.10251 on an AMD Ryzen 7 5800H, Node 24.12.0 x64, the Prisma native query engine loading and the schema engine executing (master §4.4) |
| **ARM64** (Windows 11 on Arm) | **Not yet qualified**, T063 | Windows 11 on Arm devices are on the 26H1 branch for new devices from early 2026. Three things must be shown before it is supported: a Windows ARM64 Node 24 runtime, a Prisma 5.22 query engine for that platform, and PostgreSQL and Redis reachable on that host. None of the three is verified today, and the Redis server has no official Windows build at all |
| **x86 (32-bit)** | **Not supported** | Node 24 does not ship a 32-bit Windows runtime, so the question does not arise |
| ARM64 by emulation on an x64 host | Not a supported configuration | Emulation is a development convenience; it is not evidence for a clinic machine |

T063 owns the ARM64 verdict. It must not be pre-empted by packaging: nothing in WP-06 may ship an ARM64 artifact before T063 records its evidence.

**Redis is not a Windows problem, it is a container problem, and the clinic already runs containers.** The deployment the clinic installs is a compose stack: the API, the web image, PostgreSQL, Redis and optionally MinIO (`deploy/compose.yaml`). Redis has no official native Windows build, and that fact does not matter here, because nothing asks Windows to run it natively: it runs as a Linux container under the Docker Desktop and WSL2 that the installation already requires for PostgreSQL. It is one more service in the same file, with the same `appendonly` setting and the same password variable as the hosted deployment, and the same health check the API waits on.

What a clinic does when the Redis container stops is a defined behaviour rather than a mystery, and it is worth stating because it is the only part of the stack whose failure looks like "the clinic is up but nothing happens". The API refuses to start without it (`server.ts:103` pings it before the port opens), the readiness endpoint reports it as its own dependency (`shared/health.ts:39`), scheduled work stops while it is down, and work that was queued is recovered when it comes back: accounting sweeps its durable source events on the next minute, messages that are still `queued` are re-enqueued at boot, and failed audit jobs are retried from the failed set. A clinic that cannot restart the container has a clinic whose background work has stopped and whose clinical work still commits, and the runbook for that is WP-06 T052's.

## 6. The build floor and the run floor are different numbers

A clinic machine that satisfies the runtime requirement may still be unable to *build* the application from source, and that is a supported-configuration answer rather than an operational footnote.

| Floor | What is known | Status |
|---|---|---|
| Runtime | Windows 11 minimum hardware (§2), 4 GB RAM, 64 GB storage, plus the database, Redis and storage the deployment adds | To be measured per profile by T062 |
| Build, server | **Reported, not measured here.** On the 2 GB Linux box used for the 2026-12-16 end-to-end run, `tsc` aborted with exit 134 and wrote no `dist`, so the API image could not be produced. On a second box with a 6 GB heap, `tsc` and `prisma generate` were both killed with exit 137 | Two reports from two different machines, neither of them a recorded measurement. T062 measures this properly |
| Build, client | `tsc -b` aborts on the default heap and finishes in about 35 seconds with `NODE_OPTIONS=--max-old-space-size=6144` | Reported, and reproducible on both boxes |

Neither build row is evidence yet, and the two disagree in a way that matters: exit 134 on one machine and exit 137 on another at a larger heap are different failures, and only one of them is a heap limit. The honest position is that **the build floor is unmeasured**, that the numbers above are reports from two development boxes rather than a qualification, and that T062 owns the measurement. What can be said without measuring is the shape: the server build is the heavier of the two, and a clinic host is never asked to run it.

The consequence for packaging: a clinic host is not expected to build the application. It receives a built artifact (WP-06 T027), and the build floor is a requirement on the build machine and on CI, not on the clinic. Stating that plainly prevents a support case where a clinic is asked to run `npm run build` on a 4 GB machine.

## 7. Sources

- Windows 11 release information, current versions and end-of-updates dates, latest build 26300.10253 on 2026-12-11: https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information
- Supported versions of Windows client, including Windows 10 end of updates on 2025-10-14 and the LTSC rows: https://learn.microsoft.com/en-us/windows/release-health/supported-versions-windows-client
- Windows 11 minimum system requirements (TPM 2.0, UEFI Secure Boot capable, 4 GB RAM, 64 GB storage): https://www.microsoft.com/en-us/windows/windows-11-specifications
- Edition management and encryption differences, cited in [spec.md](spec.md): Microsoft's Windows Home to Pro upgrade article and the business edition comparison
- The measured Windows host: master §4.4

## 8. What this does not decide

- Which edition a clinic runs is the clinic's own choice, within the supported set; the product imposes no edition requirement, and this document records what each edition gives rather than recommending one.
- Redis on Windows is OD-16, resolved by T064, and it decides whether a clinic host runs Redis natively, in a container, or not at all.
- ARM64 is T063's verdict.
- The build floor per target architecture is measured by T062 and T063, not assumed here.
- No installer, service supervision, update channel or notification work appears here; those are WP-06 and WP-14.
