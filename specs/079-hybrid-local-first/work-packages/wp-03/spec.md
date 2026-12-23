# WP-03 | Windows runtime and architecture qualification

Draft downstream specification, 2026-12-16. Written against master `2087b7309fb1c51a7d96c73007aa782c38b746d2`. The [frozen master](../../master-plan-r3.md) §28, §29, §32 and §40 and the [package prompt](../../agent-prompts/) govern this package; this file is the §39 template filled for WP-03. Nothing here authorizes a source change.

## 1. Objective and boundaries

**Business value.** Windows x64 is the customer baseline and the first proof target (register, *Operating system decision*). Before anything is packaged or sold, the team has to be able to say which Windows releases, editions and architectures the existing application actually runs on, and what the Windows-only parts of it need. Today that answer is spread across discovery notes (§§4–7) and one measured machine — the owner's own Windows host (§4.4). WP-03 turns it into published evidence.

**Master trace.** Tasks T061, T062, T063, T064, T128. Gaps G04 (Windows servicing qualification, P0), G05 (complete native runtime compatibility, P0), G06 (Redis licensing and compatibility, P0), G81 (supply chain and redistribution, P0). Suites OPS-03 (component rights and vulnerability disposition) and OPS-09 (T047, commercial hardware qualification — not this package). Requirements touched: FR-001–FR-005 (runtime), FR-013, FR-017, FR-035, FR-079.

**Included.**

- T061: establish supported Windows builds and editions — the published build, edition and architecture evidence G04 asks for, derived from what the application actually requires, not from a preference.
- T062/T063: qualify the x64 and ARM64 (native and emulated) runtime distributions once the proof exists.
- T064: resolve Redis production and redistribution feasibility (feeds G06 and OD-16).
- T128: the dependency-provenance and redistribution-rights inventory that gates packaging (WP-06 T026).

**Excluded.** No installer, packaging, service supervision, update channel or native notification work — those are WP-06 and WP-14. No desktop shell decision (OD-18, WP-27). No commercial hardware qualification (T047). No macOS or Linux host layer (register, *Operating system decision*). No source change: this package produces evidence and specifications, and if a genuine blocker needs a source correction it is raised as an issue and approved separately, per master §29 *Execution rules*.

**Release boundary.** WP-03 supplies evidence to WP-06 (packaging) and WP-21 (T047/T050). It ships nothing to a customer.

## 2. Existing implementation

**Reusable facts, verified in this repository at the pinned baseline.**

| Fact | Where |
|---|---|
| Node is pinned to 24 by `.nvmrc`, and the API image builds on `node:24-alpine` with `libssl` for the Prisma engine | `.nvmrc`, `server/Dockerfile` |
| Prisma `@prisma/client` and `prisma` are 5.22 — the query engine is a per-platform binary, so each target architecture needs its own engine | `server/package.json` |
| Password hashing is `bcryptjs` 3.0.3 — pure JavaScript, no compiled addon | `server/package.json` |
| Queue and Redis client are `bullmq` 6.3.8 and `ioredis` 6 — Node packages; the Redis *server* is the external dependency, and it is the one with no official Windows build (OD-16, T064) | `server/package.json` |
| No `sharp`, `canvas`, `puppeteer` or `better-sqlite3` in the server's dependencies — nothing that needs a native toolchain at install time on the host | `server/package.json` |
| The service topology is API + worker + PostgreSQL 15 + Redis 7 + storage, as deployed in `deploy/compose.yaml` | `deploy/compose.yaml` |
| The browser client is a React build served by the API; the Windows-specific surface is native notification delivery (ADR-014, master §7.2, §12) | master §7.2, §12 |
| The only measured Windows environment is **Windows 11 Home 26H2, build 26300.10251, AMD Ryzen 7 5800H x64**, with Node 24.12.0 x64, the Prisma native query DLL loading, the schema engine executing, Docker available, and the PostgreSQL 15 and Redis 7 images pulling. ARM qualification, complete offline operation and performance are explicitly unverified there | master §4.4 |

**The Home-edition fact is the centre of T061, not a footnote.** The one machine the team has measured is a Home edition. Home is where the baseline was observed, so it cannot simply be excluded; but Home also lacks the management and encryption surfaces a clinic deployment is normally expected to have.

The management surface, from Microsoft's own pages. Pro editions of Windows add BitLocker Drive Encryption, Remote Desktop, and the ability to join a domain or Microsoft Entra ID, as Microsoft's upgrade article states ([Upgrade Windows Home to Windows Pro](https://support.microsoft.com/en-us/windows/deployment/install-upgrade/upgrade-windows-home-to-windows-pro)). Group Policy management and Entra/Active Directory join are listed as business-edition management features in Microsoft's edition comparison ([Compare Windows 11 business editions](https://www.microsoft.com/en-us/windows/business/compare-windows-11)). A clinic that expects to manage its front-desk PCs by policy, or to join them to a directory, is therefore asking for Pro or above. That is what the edition provides, not a requirement the product imposes: the owner withdrew the Pro-or-above requirement on 2026-12-16 and the product supports any edition, so the management surface is stated for a clinic to weigh rather than imposed as a condition of support.

Encryption at rest is the part that actually decides the edition, and it does not reduce to "less full-disk management". BitLocker Drive Encryption, where an administrator decides what is protected and who holds the recovery material, is available on Windows Pro, Enterprise and Education. What reaches Home is Device Encryption, a different mechanism: it turns on when the device is first set up or signed in with a Microsoft account or a work or school account, and the recovery key is attached to that account, while a device used with a local account does not get it automatically ([Device Encryption in Windows](https://support.microsoft.com/en-us/windows/device-encryption-in-windows-ad5dcf4b-dbe0-2331-228f-7925c2a3012d)). On Home, then, a clinic's encryption at rest depends on a Microsoft-account identity existing and holding the recovery key, and a clinic that runs its front desk on local accounts has neither encryption at rest by default nor a policy surface to require it. That is the risk a clinic owner can see, and it is what WP-05/T126 consumes.

T061 therefore has to state, per edition, what the application needs and what the machine's protection depends on, and separate the two. The application may well run on Home, and the product supports Home; what Pro adds is a management and encryption surface a clinic may want. The deliverable is that statement per edition, so a clinic can weigh it, not a favourite edition and not a condition of support.

**Existing contracts to preserve.** `/api/v1` envelopes, session cookies and MFA, server permissions and branch scope, tenant RLS, money precision, audit attribution. WP-03 changes none of them; it qualifies them on Windows.

**Business invariants.** Nothing in this package may require a source change to run on a supported Windows release. If a release cannot run the application unchanged, it is not a supported release, and saying so is the deliverable.

## 3. Required changes

**New functionality.** None in product code. The deliverables are documents and evidence rows:

- `work-packages/wp-03/spec.md` (this file) — the package specification.
- `work-packages/wp-03/builds.md` — the T061 deliverable: supported Windows releases, editions and architectures, each with the requirement that decides it and the source of that requirement.
- `work-packages/wp-03/manifest.md` — the T128 component inventory of the **clinic payload** (Node runtime, the PostgreSQL archive, the MSYS2 shell, Caddy, age, rclone, WinSW, the Electron shell, the shipped dependency tree, fonts), with digests, licences and redistribution status, generated from the repository's own pins by `manifest-gen.mjs`.
- `work-packages/wp-03/qualification-x64.md` — the T062 plan, with the rows already measured and the rows that need hardware named separately.
- `work-packages/wp-03/qualification-arm64.md` — the T063 plan. ARM64 is planned, not proved.
- `work-packages/wp-03/redis.md` — the T064 assessment. A clinic installs no Redis, so the rights question moved from disclosure to non-distribution.
- `work-packages/wp-03/manifest-gen.mjs` — the generator the manifest's tables come from, so the inventory is read out of the pins rather than retyped.
- Register rows: child records for T061–T064 and T128, and evidence slots `EV-T061-…` upward.

**What the 2026-12-23 pass changed, and why.** The 2026-12-16 version of `builds.md` and `manifest.md` described the clinic installation as the compose stack: a required Redis server running as a Linux container under Docker Desktop and WSL2, five container images, and a RSALv2/SSPLv1 disclosure to be given to every clinic. The delivery path is the native one (`deploy/windows/native/native-stack.ps1`), and master §7.5 records the decision in its 19 December amendment. Both documents were rewritten against what a clinic actually receives; no source changed.

**A build floor as well as a runtime floor.** Reported from the end-to-end Linux run on 2026-12-16, not from this package: on a 2 GB host the server does not build at all — `tsc` aborts with exit 134 and writes no `dist`, so the API image cannot be produced there whatever the runtime requirements say. `builds.md` must therefore state a memory floor for the **build** step per target, separately from the runtime floor, with the evidence that establishes it. A clinic machine that satisfies the runtime requirement but not the build floor cannot be provisioned from source, and that is a supported-configuration answer, not an operational footnote.

**Existing modifications.** None. This package must produce an empty source diff; a non-empty one means the package has drifted into WP-02/WP-06 territory.

**Source-change justification.** None requested. Any correction discovered during qualification follows master §29: raise it, propose the minimal diff with tests and rollback, and obtain written approval for that correction before editing source.

## 4. Architecture and dependencies

**Upstream.** T124 governance tracking (done — WP-23 documentation accepted 2026-12-15, register). T061 depends on T124 only, which is why it can start now.

**Downstream.** T062 and T063 need T061 **and T015** (the WP-01 proof). T064 needs T015. T128 needs T062–T064. T126 (WP-05, storage at rest by edition) needs T061 and T019. WP-06 T026 needs T128 and T134 and T020.

**Contracts.** The qualification consumes the deployment contract as it exists (`deploy/compose.yaml`, `.env` shape, the CLI entry points under `server/src/cli/`), not a new one.

**Data.** No migrations, no schema change, no data.

**Compatibility requirements.** Each supported row states: Windows release and build range, edition, architecture, the PostgreSQL and Redis builds it can host, the Node runtime form (installed runtime versus bundled), and the notification capability it provides (WP-14 consumes this). ARM64 is a separate row per T063 — native versus emulated — and is not implied by x64 support.

## 5. Task register

| Local ID | Master | Deliverable | Prerequisites | Exit test |
|---|---|---|---|---|
| WP-03-T061-01 | T061 | `builds.md` §Supported releases: each Windows release/edition/architecture with the deciding requirement and its source | T124 (done) | A reviewer can trace every supported row to a requirement in the master or a verified fact about the application, and every excluded row to the requirement it fails |
| WP-03-T061-02 | T061 | `builds.md` §Open questions: what cannot be decided from the repository — notification capability by edition (WP-14/OD-15), what each edition can and cannot protect at rest (WP-05/T126, OD-34), ESU servicing windows (OD-15), ARM64 emulation behaviour (T063), Redis on Windows (OD-16/T064) — and which task or owner decision settles each | WP-03-T061-01 | Every open item names the task (T062/T063/T064/T074/T126) or owner decision (OD-15/OD-16/OD-34) that closes it — no item is left as "investigate" |
| WP-03-T061-03 | T061 | `manifest.md` first pass: runtime and component inventory with digests and licences, marked as T128 input | WP-03-T061-01 | Every component the application loads at run time appears with a version, a digest and a licence; the list is generated from the lockfiles and the image, not retyped |
| WP-03-T062-01 | T062 | x64 distribution qualification plan (needs the proof host) | T061, T015 | Plan names the exact build, the install form and the measurement for each row |
| WP-03-T063-01 | T063 | ARM64 native and emulated plan | T061, T015 | Same, with the emulation path stated per row |
| WP-03-T064-01 | T064 | Redis production and redistribution assessment (OD-16 input) | T015 | Written rights position per candidate, plus the application contract tests that candidate must pass |
| WP-03-T128-01 | T128 | Component provenance, vulnerability and redistribution disposition | T062–T064 | OPS-03: every component has rights status and a vulnerability disposition with a deadline |

**Execution order.** T061-01 → T061-02 → T061-03 now. T062/T063/T064 wait on T015. T128 last.

**Parallel work.** T061-03 (manifest) can proceed beside T061-01 because it reads lockfiles and the image, not Windows. T064's application-contract half can be prepared now and executed at T015.

## 6. Acceptance

- **Functional.** Every supported row is reproducible from the repository plus a published Microsoft servicing fact; no row rests on an unstated preference.
- **Permission and security.** The manifest records the supply-chain facts OPS-03 needs: digests, licences, vulnerability disposition, and which components are redistributed versus installed by the customer.
- **Financial and clinical regressions.** None — this package touches no product behaviour.
- **Performance budgets.** None here; T014/T047 own measurement.
- **Failure cases.** A Windows release that cannot run the unchanged application, or cannot host PostgreSQL 15 and Redis 7, is excluded in writing with the failing requirement named. An unresolved redistribution right blocks packaging (G81) rather than being carried as a risk.

## 7. Rollout and rollback

**Activation.** T061-01 to T061-03 are documents and register rows; they land by pull request and change no runtime. T062–T064 activate after T015.

**Data protection.** No data. The manifest must not contain secrets — versions, digests and licence facts only.

**Recovery.** Reverting the pull request reverts the package's documentation state; no product artefact depends on it until WP-06 consumes T128.

**Known limitations.** T061 cannot fully answer notification capability by edition or ESU servicing windows from this repository; those are named as open questions with their closing task or decision rather than guessed at.

## 8. Progress evidence

| Child | Implemented revision | Environment | Test result | Artifact | Review | Remaining |
|---|---|---|---|---|---|---|
| WP-03-T061-01 | `b12641a3` (documents) | Repository only | Reviewed at the pull request head | `builds.md` §4-6 | Pull request review | Document written against the native delivery path; the client-edition claim rests on the owner's machine only |
| WP-03-T061-02 | `b12641a3` (documents) | Repository only | Reviewed at the pull request head | `builds.md` §8 | Pull request review | Every open item names its closing task or decision; Redis on Windows is closed |
| WP-03-T061-03 | `b12641a3` (documents) | Repository only | `manifest-gen.mjs` reproduces every table in `manifest.md` | `manifest.md`, `manifest-gen.mjs` | Pull request review | Three notice questions in `manifest.md` §6 are unverified and are filed as #496 |
| WP-03-T062-01 | `b12641a3` (documents) | Windows Server 2025 x64, run `51311453499`; the owner's Windows 11 Home 26H2 | Mechanism rows pass; the client-edition rows are listed as unmeasured | `qualification-x64.md` | Pull request review | The version check T062's exit condition needs is filed as #497 |
| WP-03-T063-01 | `b12641a3` (documents) | No ARM64 build or run. The host exists: GitHub hosts Windows 11 Arm64 runners (`windows-11-arm`), a client edition, arm64 | Not run | `qualification-arm64.md` | Pull request review | ARM64 is planned, not proved; the block is that EDB publishes no Windows ARM64 PostgreSQL archive, and #507 is the run that will demonstrate it |
| WP-03-T064-01 | `b12641a3` (documents) | Repository only; the `queue-driver` job and `redis-callers.test.ts` are the contract tests | Contracts pass on the no-Redis profile | `redis.md` | Pull request review | Decided: a clinic installs no Redis, so no Redis licence is disclosed to a clinic |

Evidence IDs are reserved as `EV-T061-01-…` upward in the [register](../../progress-register.md). Nothing in this package counts as implemented, verified or accepted until a reviewer accepts it at an exact head, and T062–T064 stay blocked on T015 regardless of how complete the T061 documents are.
