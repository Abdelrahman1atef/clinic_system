# Feature 079 — Product Transformation Master Plan

## Revision 3.0 — Approved direction; implementation under way

**Product:** KelanCare Clinic Management System  
**Authoritative technical baseline:** Feature 079 Revision 2  
**Repository:** [Abdelrahman1atef/clinic_system](https://github.com/Abdelrahman1atef/clinic_system)  
**Implementation baseline:** master `594fd73a`, 17 December 2026 (this document was written against `1071e0b0`, 14 December 2026)  
**Status:** Approved direction. Implementation is under way through the prototype path in
[`specs/079-hybrid-local-first/prototype-scope.md`](../specs/079-hybrid-local-first/prototype-scope.md)  
**Implementation authorization:** Authorized by the owner on 16 December 2026 ("start the plan"). WP-02 T016-01 and T017-01, WP-05
T036-01 and WP-06 T029-01 merged by 17 December 2026

---

## Document ownership

Two documents describe Feature 079, and they must not contradict each other. Each one owns a different question:

| Document | Owns | Does not own |
|---|---|---|
| `docs/feature079.md` (this file) | what the product is and may claim: deployment options, the feature and container model, Windows qualification, licensing, data and accounting boundaries | the build order, the dates, and what the current slice does not claim |
| [`specs/079-hybrid-local-first/prototype-scope.md`](../specs/079-hybrid-local-first/prototype-scope.md) | what is being built now, in what order, at what cost, and what the prototype does not claim | product scope, qualification targets, licensing |

Where they appear to disagree: this document wins on **what the product is**, and the prototype scope wins on **what is being built and
when**. Neither may add a decision the other has not seen.

---

# Part I — Executive strategy

## 1. Executive summary

Feature 079 will govern the transformation of the existing Clinic Management System into a scalable, modular, Windows-first healthcare management product with three deployment options.

The product will support independent clinics, multi-doctor practices, medical centers, multi-branch organizations and owners managing several independent businesses.

The transformation preserves the existing clinical application, financial implementation and cloud SaaS while introducing:

- Reliable local operation without internet.
- Windows installation and maintenance.
- Independently purchasable capabilities.
- Permanent software licenses and recurring subscriptions.
- Optional encrypted cloud backup.
- Centralized product administration.
- Adaptive clinic-owner management.
- Windows-native notifications.
- Universal inventory, procurement and equipment management.
- Future secure integration with Dental Shop.

Feature 079 is the **long-term product transformation roadmap**. After approval, its work will be divided into smaller, independently governed specifications.

### Consolidated planning metrics

| Metric | Revision 2 | Revision 3 |
|---|---:|---:|
| Existing backend modules retained | 95 | 95 |
| Existing entitlement modules | 24 | 24 |
| Existing Prisma models | 178 | 178 |
| Existing migration SQL files | 196 | 196 |
| Identified gaps | 40 | **72** |
| Registered task identifiers | 76 | **124** |
| Active executable tasks | 67 | **114** |
| Conditional or deferred executable tasks | 9 | **9** |
| Parent coordination tasks | 0 | **1** |
| Estimated active engineering effort | 48–84 weeks | **100–173 person-weeks** |

T032 becomes a parent task with detailed implementation responsibilities assigned to existing and expanded Super Admin tasks. It is counted once as a coordination identifier and excluded from executable task totals.

The estimates cover the expanded product scope. They are provisional engineering estimates and require recalibration after feasibility measurements and commercial decisions.

### Primary recommendation

Approve the overall transformation direction while authorizing implementation incrementally through independently verified milestones.

The first engineering milestone remains the existing production application running locally on Windows with internet connectivity unavailable.

Advanced inventory, commercial policy implementation and desktop-shell selection must not block that milestone.

---

## 2. Product principles

The following principles govern every subsequent implementation plan.

| ID | Principle |
|---|---|
| MP-01 | Preserve existing business functionality and customer rights. |
| MP-02 | Reuse the current application and its financial and clinical logic. |
| MP-03 | Require evidence before changing existing source code for compatibility or performance. |
| MP-04 | Maintain one authoritative writable clinical database per connected clinic deployment. |
| MP-05 | Keep essential local operations independent of cloud connectivity. |
| MP-06 | Prioritize doctor-perceived performance and reliable saves. |
| MP-07 | Preserve RBAC, RLS, tenant isolation and audit guarantees. |
| MP-08 | Maintain one stock ledger and one authoritative financial implementation. |
| MP-09 | Separate commercial rights, permissions, deployment modes and service subscriptions. |
| MP-10 | Preserve existing cloud contracts and avoid involuntary migrations. |
| MP-11 | Make every feature independently testable wherever technically possible. |
| MP-12 | Require verified acceptance evidence before declaring functionality complete. |
| MP-13 | Preserve historical records through license and feature changes. |
| MP-14 | Keep patient data outside ordinary platform administration and marketplace integration. |
| MP-15 | Maintain Arabic and English parity, RTL support and the shared design system. |

---

## 3. Scope classification

Every subsequent requirement must belong to one of four classifications.

| Code | Classification | Meaning |
|---|---|---|
| **F** | Mandatory local foundation | Required for reliable local operation and infrastructure |
| **C** | Mandatory commercial release | Required for commercial management, customer protection and product readiness |
| **E** | Independent extension | Approved product functionality that can be delivered independently of the initial local foundation |
| **B** | Future backlog | Preserved future opportunity requiring separate authorization or feasibility evidence |

Independent extensions remain part of the master plan. Their classification allows the local foundation to progress without waiting for unrelated business modules.

### Scope boundaries

| Product area | Classification |
|---|---|
| Local backend, database and workers | F |
| Windows x64 infrastructure | F |
| Windows ARM64 investigation and qualification | F |
| Local authentication and authorization | F |
| Mandatory local backups | F |
| Doctor-facing performance | F |
| Existing cloud compatibility | F |
| Signed software installation and updates | C |
| Modular commercial catalog | C |
| Permanent and recurring licensing | C |
| Centralized Super Admin | C |
| Encrypted cloud backup offering | C |
| Adaptive owner dashboard | C |
| Organization growth and specialty management | C |
| Windows-native notifications | C |
| Advanced inventory and warehouse management | E |
| Procurement and distributor management | E |
| Advanced equipment management | E |
| Future procurement API design | E |
| Live Dental Shop integration | B |
| Live cloud synchronization | B |
| Independent writable multi-site databases | B |
| Remote clinical access | B |
| macOS and Linux implementations | B |
| Native Android and iOS applications | B |
| Database or ORM replacement | B |

---

# Part II — Verified repository assessment

## 4. Discovery evidence

### 4.1 Clinic System

| Item | Verified finding |
|---|---|
| Branch | `master` |
| Commit | `1071e0b001b977208a3c4469fe39bfccdd0184e2` |
| Remote master | Same revision at verification |
| Modified tracked files | None |
| Staged changes | None |
| Untracked files | Two owner-provided architecture documents |
| Latest numbered feature | 078 |
| Available master-plan identifier | 079 |
| Existing feature specifications | 76 |
| Constitution version | 1.4.6 |
| MVP document version header | 1.80 |
| Backend modules | 95 |
| PostgreSQL models | 178 |
| Migration SQL files | 196 |
| Entitlement modules | 24 |
| Additional entitlement sub-features | 1 |
| BullMQ queue implementations | 12 |

The repository contains newer functionality and governance records than some historical summaries in `AGENTS.md`, `CLAUDE.md` and the MVP document header describe. Subsequent specifications must reconcile these differences against actual code, accepted feature specifications and current owner decisions.

### 4.2 Dental Shop

| Item | Verified finding |
|---|---|
| Repository | `Abdelrahman1atef/dental-shop` |
| Local directory | `D:\Programing\Projects\dental_shop` |
| Branch | `main` |
| Commit | `a1f2b20fdb8498b654b0c36c0aa73e71992da1de` |
| Relevant specifications | F06 and F07 |
| Backend | Laravel |
| Database | MySQL |
| Relevant implementation | Receiving, QC, counting, reservations, purchasing, quotations and landed-cost evidence |

### 4.3 Current technical stack

| Component | Existing technology | Decision |
|---|---|---|
| Clinic application | React 19, TypeScript, Vite | Preserve |
| Backend | Express 5.3.0 | Preserve |
| Runtime | Node.js 24 | Preserve supported baseline |
| ORM | Prisma 5.22.0 | Preserve initially |
| Database | PostgreSQL 15 | Preserve and qualify supported upgrades |
| Queue | BullMQ 6.3.8 | Preserve |
| Redis client | ioredis 6.0.0 | Preserve |
| Authentication | JWT, Redis sessions, MFA | Preserve and qualify offline |
| File storage | Local and S3 abstractions | Reuse |
| Administration | Existing React `admin/` | Extend |
| Public site | Astro and React | Preserve |
| UI | Shared bilingual components | Reuse |
| Document export | React PDF, Excel utilities | Qualify |
| Graphics | Three.js | Qualify |

### 4.4 Windows preliminary evidence

| Check | Result |
|---|---|
| Current operating system | Windows 11 Home 26H2 |
| Current build | 26300.10251 |
| Processor | AMD Ryzen 7 5800H |
| Architecture | x64 |
| Node.js | 24.12.0 x64 |
| Prisma native query DLL | Loads successfully |
| Prisma schema engine | Executes successfully |
| Prisma engine revision parity | Passed |
| Generated schema parity | Passed |
| Docker engine | Available |
| PostgreSQL 15 container images | Available |
| Redis 7 container image | Available |
| Native ARM qualification | Unverified |
| Complete offline application | Unverified |
| Application performance benchmarks | Unmeasured |

### 4.5 Evidence limitations

The discovery established repository structure, relevant implementation behavior, architectural dependencies and preliminary Windows engine compatibility.

It did not establish:

- Successful clean-machine Windows installation.
- Complete offline clinical or financial operation.
- Native Redis commercial redistribution rights.
- ARM64 application compatibility.
- Verified backup recovery.
- Commercial operating costs.
- Doctor-facing performance results.
- Complete regulatory compliance.
- Successful execution of the complete existing automated test suite.

These remain acceptance obligations.

---

## 5. Architecture decisions retained from Revision 2

| ADR | Decision | Status |
|---|---|---|
| ADR-001 | Preserve the existing monorepo | Accepted direction |
| ADR-002 | Preserve React, Express and shared application logic | Accepted direction |
| ADR-003 | Preserve PostgreSQL and Prisma initially | Accepted direction |
| ADR-004 | Preserve Redis semantics and BullMQ | Accepted direction |
| ADR-005 | Use one authoritative writable host per connected clinic deployment | Accepted direction |
| ADR-006 | Keep desktop and backend process lifecycles independent | Accepted direction |
| ADR-007 | Use browser-based local production deployment as the first proof | Accepted direction |
| ADR-008 | Qualify Windows 10 and 11 x64 and ARM64 separately | Accepted direction |
| ADR-009 | Make local backup mandatory | Accepted direction |
| ADR-010 | Make encrypted cloud backup optional | Accepted direction |
| ADR-011 | Preserve existing hosted SaaS | Accepted direction |
| ADR-012 | Extend current entitlement and billing infrastructure | Accepted direction |
| ADR-013 | Support permanent and recurring software rights | Commercial terms pending |
| ADR-014 | Keep Windows-native notification delivery lightweight | Required capability |
| ADR-015 | Use existing notification backend and polling initially | Accepted direction |
| ADR-016 | Extend existing accounting stock services | Accepted direction |
| ADR-017 | Separate inventory access from full accounting access | Design qualification required |
| ADR-018 | Extend the existing Super Admin application | Accepted direction |
| ADR-019 | Deliver offline administrative changes through authenticated policy exchange | Required capability |
| ADR-020 | Defer unrestricted synchronization | Deferred |
| ADR-021 | Preserve Dental Shop independence | Accepted direction |
| ADR-022 | Select desktop-shell technology through measurements | Conditional |
| ADR-023 | Require controlled authority transfer between deployment modes | Required capability |
| ADR-024 | Split implementation into independently governed specifications after master-plan approval | Required governance |

---

# Part III — Target architecture

## 6. Logical architecture

```mermaid
flowchart TB
    subgraph CLOUD["Kelancare cloud platform"]
        ADMIN["Existing Super Admin"]
        PRODUCT["Product catalog and licensing"]
        BILL["Platform billing"]
        POLICY["Signed administrative policies"]
        MONITOR["Installation monitoring"]
        BACKUP["Encrypted recovery storage"]
        RELEASE["Signed software releases"]
        SAAS["Existing hosted clinic application"]

        ADMIN --> PRODUCT
        ADMIN --> BILL
        ADMIN --> POLICY
        ADMIN --> MONITOR
        ADMIN --> BACKUP
        ADMIN --> RELEASE
    end

    subgraph LOCAL["Windows clinic site"]
        OWNER["Clinic owner"]
        DOCTOR["Doctor workstation"]
        STAFF["Reception and staff"]
        DISPLAY["Waiting-room display"]
        NATIVE["Windows notification bridge"]

        subgraph HOST["Authoritative Clinic Host"]
            HTTPS["Local HTTPS gateway"]
            UI["Existing production React application"]
            API["Existing Express API"]
            ACCESS["RBAC and entitlement resolution"]
            DB["PostgreSQL and Prisma"]
            REDIS["Redis-compatible service"]
            WORKERS["BullMQ workers"]
            STORAGE["Local attachments"]
            STOCK["Stock and financial services"]
            RECOVERY["Local backup and recovery"]
            CONTROL["Installation and policy worker"]
        end

        OWNER --> HTTPS
        DOCTOR --> HTTPS
        STAFF --> HTTPS
        DISPLAY --> HTTPS
        NATIVE --> HTTPS

        HTTPS --> UI
        HTTPS --> API
        API --> ACCESS
        API --> DB
        API --> REDIS
        API --> STORAGE
        API --> STOCK
        STOCK --> DB
        WORKERS --> DB
        WORKERS --> REDIS
        RECOVERY --> DB
        RECOVERY --> STORAGE
        CONTROL --> DB
    end

    CONTROL <-->|"Outbound authenticated HTTPS"| POLICY
    CONTROL --> MONITOR
    CONTROL --> RELEASE
    RECOVERY -. "Authorized encrypted transfer" .-> BACKUP

    SHOP["Future Dental Shop API"]
    API -. "Restricted procurement worker" .-> SHOP
```

Actual external procurement requests must execute asynchronously through a controlled worker.

### 6.1 Deployment options

| Capability | Local only | Local with cloud backup | Cloud hosted |
|---|---|---|---|
| Primary database | Clinic host | Clinic host | Cloud |
| Patient files | Local | Local | Hosted |
| Clinical operation without WAN | Yes, subject to healthy host | Yes, subject to healthy host | Existing hosted behavior |
| Automatic local backup | Mandatory | Mandatory | Hosted recovery mechanisms |
| Encrypted offsite backup | Customer-controlled export | Managed service | Hosted infrastructure |
| Commercial activation | Offline or asynchronous | Asynchronous | Existing online platform |
| Software updates | Signed offline or online release | Signed managed release | Central deployment |
| Native Windows notifications | Supported | Supported | Supported through qualified client |
| Live synchronization | Deferred | Deferred | Existing hosted operation |

### 6.1.1 The feature is the unit; web and desktop are containers

The owner's product model, recorded on 17 December 2026:

- **The feature is the unit.** A capability is sold, entitled and refused as a feature, not as a platform.
- **Web and desktop are containers for the same feature set.** One codebase, two deployment shapes: the containers differ in how the
  product reaches the clinic, not in what it can do. A desktop build carries only the features that clinic ordered (§6.1.2); the web
  carries all of them, and an administrator decides who holds what.
- **A clinic gets the set it ordered**, and mostly that will be desktop, because a desktop installation is how the product controls what
  the customer has.
- **On the web, an administrator controls which features each clinic manager holds.**

The seam is `DEPLOYMENT_PROFILE` (`server/src/config/env.ts:264`; the only values are `hosted` and `local`). The three rows of §6.1 map
onto it as: "Local only" and "Local with cloud backup" are both `local` and differ in the backup target - which is deferred with WP-11
(#158) - and "Cloud hosted" is `hosted`. There is no third profile value, and a following agent must not add one.

#### Enforcement is server-side, and it already exists

A feature that was not sold is refused by the API, never merely hidden in the interface: a hidden button is an open endpoint to anyone who
reads the network tab. The mechanism is in place, and this model extends it rather than adding a second one beside it:

- `server/src/config/modules.ts` is the single source of truth: every permission resource belongs to exactly one module, and a module is
  `essential` (always on), `records` (existing records stay readable and every other action is refused) or `tool` (refused entirely).
- `server/src/modules/entitlement/entitlement.service.ts` resolves an organisation's entitlements from its plan, live overrides, specialty
  and global flags (`compute`), caches them for 60 seconds (`resolve`), and answers `hasModule` / `hasFeature` for service-level checks
  and `withheldReason` for the sentence a clinic reads.
- `server/src/modules/permission/permission.service.ts:75-79` narrows the effective permission set before any route sees it: the
  permissions of a non-entitled `tool` module are removed, and those of a `records` module keep only read actions.
- A service that needs its own refusal calls `hasModule(organization_id, key)`. The existing example is `org.custom_domains`
  (`server/src/modules/tenant-domain/tenant-domain.service.ts:159`), which refuses a domain write before any DNS call.

#### Desktop licensing has to work offline

A clinic machine cannot phone home, so anything the product must verify without a server has to be **verified locally**. The owner decided
on 17 December that the feature set itself arrives in the build (§6.1.2), so a licence file is no longer what opens features. What still
needs one is everything that has to change **without a rebuild**: an expiry, a seat count, a support entitlement. For those, the file is
signed and the local server verifies it with a key it already holds.

Nothing in the tree does this today: entitlement is database rows (`Plan`, `FeatureFlag` and per-organisation overrides), and no code
verifies a signed licence. This is new work for the desktop container, not a configuration of what exists.

**Decided by the owner on 1 January 2027:** a lapsed paid period closes updates and cloud backup, and nothing else. Clinical work, the
clinic's data and the backup on its own machine never close, and a licence that cannot be renewed offline would be worse than none. A
security fix still goes out after a lapse - he was asked directly whether that exception stands, and it does. It is his decision, dated,
not a reading of the gates.

### 6.1.2 Decided: one build per customer

**Decided by the owner on 17 December 2026:** a build per customer, containing only the features that customer ordered. If a customer needs
higher capabilities later, they get a new version and either connect to the internet or bring their data across from their local database.

The problem this creates is not building a variant. It is **patching** one: at ten customers every fix lands ten times, and the customer
with the problem is running a version that is not the one being fixed. Four consequences follow, and they are the difference between this
working at five clinics and failing at fifty:

1. **The variant is generated, never hand-made.** A small per-customer manifest - the clinic's name, the features it ordered, the source
   revision - and CI builds every variant from the **same commit** with one command. One fix is one commit plus ten automatic builds.
2. **The feature set is fixed at build time**, not gated by a hidden button. That is consistent with the server-side enforcement described
   above: the manifest is the input to the build, and the entitlement resolution still refuses what is absent from it, so an endpoint that
   was not built is not reachable by editing a request.
3. **The upgrade path the owner described is the restore path.** A higher version is a new build plus the data moving from the local
   database - the same work as T071-01 and T039-01. That is the business reason the restore comes before the desktop shell: without a
   restore, a customer cannot move to a bigger build without losing their records.
4. **The version becomes the control, not the licence.** There must be a record of which build each clinic runs and what is in it - one
   small table - or the first bad day has no answer to "which fix does clinic X need". That record is part of this decision, not an
   operational afterthought.

**Open input, not a blocker:** how many clinics are expected in the first year. At a handful, generating variants by hand would work; at
fifty it does not. The manifest-and-CI shape above is required either way, because it is the same shape at five customers and at fifty, and
because the alternative - hand-made variants - is the one that fails silently.

**Nothing here is built before the prototype runs.** No manifest, no variant pipeline, no licence file, and no version table until a clinic
has run a day offline and its data has been restored.

### 6.2 Architecture boundaries

The installation must distinguish:

- Internet unavailable.
- Clinic host unavailable.
- Clinic database unavailable.
- Redis unavailable.
- Background processing delayed.
- Cloud backup unavailable.
- License refresh unavailable.
- External provider unavailable.

These conditions must have independent diagnostics and appropriate user-facing behavior.

A workstation that loses its LAN connection cannot independently record financial or clinical transactions. Unconfirmed forms must preserve recoverable user input wherever existing confidentiality requirements allow.

A multiple-branch organization can share one reachable authoritative application host. Independently writable offline branches require the deferred synchronization design.

---

## 7. Windows architecture

### 7.1 Windows qualification matrix

| Target | Host | Client | Required evidence |
|---|---|---|---|
| Windows 11 Intel x64 | Required | Required | Full workload qualification |
| Windows 11 AMD x64 | Required | Required | Full workload qualification |
| Windows 10 Intel x64 | Eligible supported builds | Eligible supported builds | ESU or applicable servicing verification |
| Windows 10 AMD x64 | Eligible supported builds | Eligible supported builds | ESU or applicable servicing verification |
| Windows 11 ARM64 | Native or tested emulation | Native or tested client | Physical ARM workload |
| Windows 10 ARM64 | Investigate native stack | Browser qualification | Explicit compatibility decision |
| Windows x86 | Outside host qualification | Browser where supported | Published limitation |
| Windows S mode | Installation restricted | Browser subject to policy | Documented limitation |

The current qualification baseline includes Windows 11 build families 26300, 28000, 26200 and eligible 26100 editions. Windows 10 qualification focuses on eligible 19045 ESU environments and applicable LTSC editions.

Support must be reconfirmed against Microsoft's [Windows lifecycle tables](https://learn.microsoft.com/en-us/windows/release-health/supported-versions-windows-client) and [Extended Security Updates requirements](https://learn.microsoft.com/en-us/windows/whats-new/extended-security-updates) before publication.

Windows 11 ARM supports x64 emulation. Windows 10 ARM has more restrictive emulation support. [Microsoft ARM compatibility documentation](https://learn.microsoft.com/en-us/windows/arm/apps-on-arm-x86-emulation).

### 7.2 Runtime selection

| Technology | Recommendation | Outstanding qualification |
|---|---|---|
| Windows services | Preferred commercial host infrastructure | Installation and recovery |
| Docker/WSL2 | Isolated laboratory infrastructure | No commercial bundling assumption |
| Browser client | Required baseline | Secure HTTPS and performance |
| Tauri 2 | Conditional shell | WebView2, printing and operational benefit |
| Electron | Conditional fallback | Security and resource consumption |
| Native Windows component | Required notification capability | Minimal authenticated integration |
| Memurai Enterprise | Native Redis candidate | Compatibility and written redistribution rights |
| Alternative Redis-compatible runtime | Secondary candidate | Full application contract testing |

### 7.3 Redis licensing and distribution

The Redis runtime must support:

- BullMQ scheduling.
- Blocking operations.
- Application Lua scripts.
- Transactional operations.
- Session expiry.
- Distributed locks.
- Persistent queue recovery.
- Required Redis commands.
- `noeviction`.
- Offline startup and extended offline operation.

Memurai's production and license requirements need written commercial confirmation. Its developer license cannot be used for commercial customer installations. [Memurai license configuration](https://docs.memurai.com/en/config-license).

Redis redistribution conditions depend on the exact version. [Redis licensing terms](https://redis.io/legal/licenses/).

A permanent KelanCare software license must remain usable according to the approved terms even when an unrelated infrastructure subscription or license refresh is unavailable.

### 7.4 PostgreSQL lifecycle

Preserve PostgreSQL 15 for initial proof compatibility.

PostgreSQL 15 has a scheduled final release in November 2027. Qualify a newer supported PostgreSQL major version before the commercial distribution lifecycle makes an upgrade urgent. [PostgreSQL version policy](https://www.postgresql.org/support/versioning/).

Preserve:

- Complete existing migration history.
- `pg_trgm`.
- Transaction-local tenant context.
- Forced row-level security.
- Application and audited bypass roles.
- Financial triggers and immutable records.
- Advisory and row-level locking.
- Exact monetary and quantity precision.

### 7.5 Installation and service lifecycle

Provide a signed Windows host installer and workstation installation option.

| Component | Responsibility |
|---|---|
| PostgreSQL service | Authoritative clinical database |
| Redis-compatible service | Queue and security infrastructure |
| Clinic API service | Express application |
| Clinic worker service | Background processing |
| HTTPS gateway | Trusted frontend and API access |
| Recovery and installation coordinator | Backup, updates, health and maintenance |
| Desktop component | User experience and Windows notifications |

Service responsibilities may share a process where measurements justify it, provided independent recovery and security requirements remain satisfied.

Persistent data:

```text
C:\Program Files\Kelancare\
    Host\
    Desktop\
    Versions\

C:\ProgramData\Kelancare\
    Database\
    Redis\
    Uploads\
    Configuration\
    Secrets\
    Backups\
    Logs\
    Recovery\
    Updates\
```

Required behavior:

- Automatic startup after reboot.
- Bounded restart attempts.
- Graceful shutdown.
- Port conflict detection.
- Independent client closure.
- Restricted firewall exposure.
- Certificate enrollment and renewal.
- Per-service filesystem permissions.
- Signed installation and updates.
- Backup before migration.
- Data-preserving uninstall.
- Repair and replacement-host recovery.

---

# Part IV — Complete requirements register

## 8. Requirement classification and traceability

The following register consolidates the original architecture, Revision 2 amendment and subsequent owner extensions.

Each requirement references its principal gap records. Detailed acceptance and evidence requirements follow in the gap register.

### 8.1 Foundation requirements

| ID | Requirement | Class | Gap references |
|---|---|---|---|
| FR-001 | Preserve existing application and repository history | F | G01–03 |
| FR-002 | Run the production application locally on Windows | F | G03–05 |
| FR-003 | Support Intel and AMD x64 independently | F | G04–05 |
| FR-004 | Qualify complete ARM64 runtime combinations | F | G04–06 |
| FR-005 | Preserve PostgreSQL, Prisma, Redis and BullMQ | F | G05–06, G40 |
| FR-006 | Support one authoritative host and multiple clients | F | G08, G19 |
| FR-007 | Continue essential operations during WAN loss | F | G08, G16 |
| FR-008 | Preserve existing cloud operation | F | G35 |
| FR-009 | Preserve all existing clinical workflows | F | G02, G27, G35 |
| FR-010 | Preserve financial and accounting correctness | F | G27, G70–71 |
| FR-011 | Preserve authenticated local operation and permissions | F | G20–21 |
| FR-012 | Maintain local worker recovery and ownership | F | G15, G18, G69 |
| FR-013 | Measure doctor-facing performance from the first proof | F | G07, G25 |
| FR-014 | Support secure LAN access | F | G19 |
| FR-015 | Provide mandatory verified local backups | F | G22–23 |
| FR-016 | Recover from host, power, database and storage failure | F | G22, G26 |
| FR-017 | Prevent contamination of existing environments | F | G01, G36, G65 |
| FR-018 | Preserve data lifecycle and export completeness | F | G66 |

### 8.2 Commercial requirements

| ID | Requirement | Class | Gap references |
|---|---|---|---|
| FR-019 | Support local, hybrid and hosted editions | C | G09 |
| FR-020 | Provide secure installation requiring no development tools | C | G17–19 |
| FR-021 | Distribute signed updates and support rollback | C | G28 |
| FR-022 | Sell modules independently | C | G10, G46 |
| FR-023 | Support permanent software ownership rights | C | G11–12 |
| FR-024 | Support recurring software subscriptions | C | G11–12 |
| FR-025 | Support independent optional paid services | C | G24, G46 |
| FR-026 | Support free, temporary, promotional and trial grants | C | G10–13, G46 |
| FR-027 | Support module dependencies and custom bundles | C | G10, G46 |
| FR-028 | Support approved organization, branch and device limits | C | G46 |
| FR-029 | Preserve existing customer rights | C | G11, G30, G35 |
| FR-030 | Support secure offline entitlement verification | C | G12, G49, G68 |
| FR-031 | Preserve historical access during downgrade | C | G13 |
| FR-032 | Provide optional encrypted cloud backup | C | G14, G22–25 |
| FR-033 | Support controlled deployment-mode migration | C | G29 |
| FR-034 | Reconcile payments, refunds and commercial fulfillment | C | G30 |
| FR-035 | Preserve privacy and jurisdiction-specific requirements | C | G31 |
| FR-036 | Publish verified supported hardware and cost evidence | C | G34 |

### 8.3 Administration and organization requirements

| ID | Requirement | Class | Gap references |
|---|---|---|---|
| FR-037 | Grow from solo practice to larger organizations | C | G41 |
| FR-038 | Manage independent organizations through authorized identities | C | G42 |
| FR-039 | Configure specialties at organization and branch level | C | G43 |
| FR-040 | Support optional departments | C | G44 |
| FR-041 | Adapt the clinic-owner dashboard | C | G45 |
| FR-042 | Consolidate reports within authorized organization scope | C | G45 |
| FR-043 | Provide unified Super Admin customer profiles | C | G47 |
| FR-044 | Maintain independent customer and operational states | C | G48 |
| FR-045 | Manage global and customer-specific capabilities | C | G46–49 |
| FR-046 | Deliver signed administrative changes asynchronously | C | G49, G68 |
| FR-047 | Monitor installations, devices and operational health | C | G50 |
| FR-048 | Manage signed software release availability | C | G50 |
| FR-049 | Manage authorized diagnostics and support tickets | C | G51 |
| FR-050 | Report product revenue and operating costs | C | G52 |
| FR-051 | Audit privileged administrative actions | C | G53 |
| FR-052 | Prevent ordinary platform access to medical records | C | G53 |
| FR-053 | Preserve existing web notifications and sounds | C | G54–55 |
| FR-054 | Provide Windows-native notification delivery | C | G54 |
| FR-055 | Support notification administration and preferences | C | G55 |
| FR-056 | Preserve notification privacy, missed events and session rules | C | G55, G67 |

### 8.4 Independent extensions

| ID | Requirement | Class | Gap references |
|---|---|---|---|
| FR-057 | Independently license inventory and procurement | E | G56 |
| FR-058 | Provide universal product categories and item management | E | G57 |
| FR-059 | Support barcodes and exact unit conversions | E | G57, G71 |
| FR-060 | Support warehouses and storage locations | E | G58 |
| FR-061 | Preserve stock quantity and financial reconciliation | E | G58, G70 |
| FR-062 | Support lot and expiry management | E | G59 |
| FR-063 | Support receiving inspection and quarantine | E | G59 |
| FR-064 | Support FEFO physical stock selection | E | G59 |
| FR-065 | Support stock counts and independently approved adjustments | E | G60 |
| FR-066 | Provide stock and expiry notifications | E | G60 |
| FR-067 | Record clinical material consumption | E | G61 |
| FR-068 | Support purchasing requests and supplier quotations | E | G62 |
| FR-069 | Support approved purchase orders and revisions | E | G62 |
| FR-070 | Support verified partial receiving and supplier reconciliation | E | G62, G71 |
| FR-071 | Support equipment and maintenance | E | G63 |
| FR-072 | Prepare an independent secure procurement integration contract | E | G64 |

### 8.5 Conditional and future requirements

| ID | Requirement | Class | Gap references |
|---|---|---|---|
| FR-073 | Evaluate Tauri and Electron based on measurable need | B | G37 |
| FR-074 | Introduce selective cloud projections where approved | B | G38 |
| FR-075 | Support separately authorized remote clinical access | B | G38 |
| FR-076 | Design independently writable multi-site synchronization | B | G38 |
| FR-077 | Implement macOS and Linux clients where approved | B | G39 |
| FR-078 | Implement native mobile applications | B | G39 |
| FR-079 | Evaluate alternative database or queue infrastructure | B | G40 |
| FR-080 | Implement live Dental Shop integration | B | G64 |
| FR-081 | Add unsupported clinical specialties through future specifications | B | G43 |
| FR-082 | Introduce cross-organization consolidated accounting only with approval | B | G42 |
| FR-083 | Evaluate WebSockets or SSE following measured polling limitations | B | G54–55 |

**Register total: 83 product requirements, plus the 15 governing master-plan principles.**

---

# Part V — Commercial and centralized administration

## 9. Modular product architecture

### 9.1 Commercial foundations

Reuse the existing:

- `Plan`
- `Subscription`
- `SubscriptionEvent`
- `PlatformInvoice`
- `PlatformInvoiceLine`
- `PlatformPayment`
- `GatewayEvent`
- `RevenueMovement`
- `FeatureFlag`
- `TenantFeatureOverride`
- `TenantLimitOverride`
- `OrganizationSpecialty`
- Entitlement resolver.
- Permission narrowing.
- Platform billing.
- Platform audit infrastructure.

The current `TenantFeatureOverride` requires an expiration date. Permanent software ownership needs an additional durable commercial right or a formally approved extension to the existing representation.

### 9.2 Revised licensing model

```mermaid
flowchart TD
    ACCOUNT["Customer account"]
    ACCOUNT --> ORG["Organization"]

    ORG --> BASE["Existing plan rights"]
    ORG --> PERM["Permanent module grants"]
    ORG --> SUB["Recurring software grants"]
    ORG --> TEMP["Free and promotional grants"]
    ORG --> SERVICE["Independent cloud services"]

    BASE --> RESOLVE["Existing entitlement resolver"]
    PERM --> RESOLVE
    SUB --> RESOLVE
    TEMP --> RESOLVE

    SPECIALTY["Specialty eligibility"] --> RESOLVE
    DEP["Module dependencies"] --> RESOLVE

    RESOLVE --> CAP["Effective capabilities"]
    CAP --> ACCESS["Authorized action"]
    RBAC["Staff RBAC"] --> ACCESS
    BRANCH["Organization and branch scope"] --> ACCESS
```

### 9.3 Capability licensing recommendation

| Capability | Default scope | Dependencies |
|---|---|---|
| Core clinic | Organization | Essential foundation |
| Dental chart | Organization | Dental specialty |
| Periodontal chart | Organization | Dental capability |
| Advanced periodontal research | Organization | Periodontal chart |
| Periodontal 3D | Organization | Periodontal chart |
| Dermatology | Organization | Implemented specialty |
| Treatment plans | Organization | Clinical services |
| Insurance | Organization | Billing |
| Full accounting | Organization | Financial foundation |
| Inventory | Organization | Shared stock and valuation services |
| Procurement | Organization | Supplier and receiving foundation |
| Equipment | Organization | Equipment foundation |
| Messaging | Organization | Consent and provider configuration |
| Advanced reports | Organization | Authorized source capabilities |
| Multi-branch | Organization | Branch allowance |
| Additional branches | Branch allowance | Organization |
| Backup | Installation or approved recovery scope | Storage quota |
| Hosting | Hosted organization | Hosting contract |
| Additional hosts | Installation allowance | Approved authority topology |
| Devices | Optional commercial allowance | Registered installation |

The licensing scopes remain engineering recommendations until owner approval.

### 9.4 Supported commercial grants

- Permanent.
- Recurring.
- Trial.
- Free.
- Promotional.
- Temporary.
- Approved manually issued rights.
- Custom bundles.

A grant must identify its capability, organization, scope, effective period, commercial origin, applicable software version rights, audit reference and revision.

### 9.5 Entitlement resolution rules

1. Establish identity, organization and active membership.
2. Preserve essential registry capabilities.
3. Resolve grandfathered plan rights.
4. Combine applicable independent purchase rights.
5. Validate approved dependencies and specialty eligibility.
6. Apply approved limits.
7. Apply narrowly defined operational restrictions.
8. Intersect available capabilities with staff permissions and branch scope.
9. Enforce clinical and financial business constraints.

No public plan migration or reinterpretation of existing subscriptions occurs automatically.

A temporary grant expiring must never remove independently held permanent rights.

### 9.6 Grant and subscription transitions

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Active
    Active --> Grace
    Grace --> Active
    Grace --> Expired
    Active --> Expired
    Active --> Revoked
    Expired --> Active
    Revoked --> Reissued
    Reissued --> Active
```

Permanent grants skip recurring expiration transitions unless a separately approved legal or commercial condition applies.

The exact effects of expiration, refund, revocation, grace and reactivation require explicit policy approval.

### 9.7 Customer protection

- Preserve pre-existing cloud subscriptions and agreements.
- Preserve historical records after disabling capabilities.
- Preserve mandatory clinical access and approved export.
- Continue required pending financial reconciliation.
- Prevent automatic local data deletion.
- Prevent destructive branch-limit enforcement.
- Provide reviewed customer migration previews.
- Maintain audit history for every administrative grant and revocation.

---

## 10. Mandatory Super Admin expansion

### 10.1 Existing administration foundation

The existing `admin/` application already contains:

- Tenant management.
- User and staff management.
- Plans and subscriptions.
- Feature flags.
- Specialties.
- Platform invoices and revenue.
- Announcements.
- Platform health.
- Audit history.
- Support sessions.
- Administrator accounts.

The current customer profile in `admin/src/pages/Tenant.tsx` provides reusable tabbed navigation and lazy loading.

The current platform permission matrix includes four fixed roles:

- Platform owner.
- Platform support.
- Platform finance.
- Platform viewer.

Extend those roles with explicitly reviewed permission keys. Custom editable operator roles remain a separate decision.

### 10.2 Target administration navigation

```text
Super Admin
├── Overview
├── Customers
│   ├── Organizations
│   ├── Branches
│   ├── Specialties
│   └── Unified customer profiles
├── Products
│   ├── Modules
│   ├── Dependencies
│   ├── Bundles
│   ├── Prices
│   └── Promotions
├── Commercial
│   ├── Licenses
│   ├── Orders
│   ├── Subscriptions
│   ├── Renewals
│   ├── Payments
│   ├── Refunds
│   └── Revenue
├── Installations
│   ├── Hosts
│   ├── Devices
│   ├── Health
│   ├── Connectivity
│   ├── Policies
│   └── Software releases
├── Data protection
│   ├── Backup subscriptions
│   ├── Storage utilization
│   ├── Recovery points
│   └── Restore requests
├── Communications
│   ├── Announcements
│   ├── Maintenance
│   └── Service notifications
├── Support
│   ├── Tickets
│   ├── Diagnostics
│   └── Authorized sessions
├── Operating costs
└── Administration and audit
```

### 10.3 Unified customer profile

| Tab | Reuse or extension |
|---|---|
| Overview | Extend existing tenant details |
| Organization | Extend existing branch and specialty information |
| Staff | Existing authorized administration |
| Products | New commercial rights view |
| Billing | Existing invoices, subscriptions and payments |
| Licenses | New permanent and recurring rights |
| Installations | New installation and workstation registration |
| Health | Extend operational monitoring |
| Policies | New requested and applied revision history |
| Backups | New recovery service management |
| Support | Extend existing support sessions with ticketing |
| Audit | Existing platform audit with new action types |

### 10.4 Independent state management

| Dimension | Example states |
|---|---|
| Account | Active, suspended, cancelled |
| Payment | Current, due, failed, refunded |
| Software license | Permanent, active, grace, expired, revoked |
| Installation | Registered, activated, replaced, retired |
| Health | Healthy, degraded, critical, unknown |
| Connectivity | Connected, delayed, disconnected, never connected |
| Backup | Protected, overdue, failed, quota exceeded |
| Policy | Requested, pending, acknowledged, applied, rejected, superseded |
| Release | Current, available, required review, unsupported |

Missing telemetry must display the last confirmed status and timestamp.

A disconnected installation cannot be automatically classified as an unhealthy database. An overdue invoice cannot directly determine medical record availability.

### 10.5 Desired-versus-applied policy delivery

```mermaid
sequenceDiagram
    participant A as Super Admin
    participant C as Cloud control plane
    participant H as Clinic Host
    participant D as Local database

    A->>C: Submit administrative change
    C->>C: Check permissions and commercial rights
    C->>C: Audit and issue signed revision
    C-->>A: Pending delivery

    H->>C: Request current desired policy
    C-->>H: Signed policy revision
    H->>H: Verify signature and installation identity
    H->>D: Apply permitted changes atomically
    H->>C: Acknowledge revision and result
    C-->>A: Display confirmed applied state
```

Each installation maintains:

- Desired policy revision.
- Last received revision.
- Last applied revision.
- Last successful contact.
- Last successful policy exchange.
- Last acknowledgment time.
- Application outcome.
- Redacted rejection reason.

Required guarantees:

- Monotonically increasing revisions.
- Installation and organization binding.
- Signed immutable policy contents.
- Idempotent application.
- Bounded retry and backoff.
- Protection against stale policy replay.
- Safe restoration and replacement-host behavior.
- Signed offline import for approved disconnected deployments.

The control plane must permit only approved, typed administrative actions.

No arbitrary command execution, direct database control or remote patient-data deletion is included.

### 10.6 Expanded T032 work breakdown

T032 becomes the umbrella for centralized administration. The following existing executable identifiers deliver its responsibilities.

| Task | Detailed implementation responsibility | Dependencies |
|---|---|---|
| T083 | Versioned products, dependencies, bundles, prices, commercial scopes, grants and customer exceptions | T065–T070 |
| T084 | Unified customer profile, organizations, branches, specialties, deployment modes and independent status indicators | T031, T078–T079 |
| T085 | Host registration, devices, connectivity, versions, PostgreSQL, Redis, workers, disk and backup monitoring | T019, T031 |
| T086 | Signed policy distribution, revisions, retries, acknowledgments and discrepancy reporting | T033, T120 |
| T087 | Signed software release catalog, eligibility, staged availability and installation outcomes | T030 |
| T088 | Support tickets, consent, diagnostic requests, session tracking and escalation | T046, T090 |
| T089 | Revenue by product, renewals, refunds, aggregate activity, infrastructure costs and service profitability | T068–T069 |
| T090 | Administrative permission expansion, step-up operations, scope restrictions and auditing | T003–T005 |
| T091 | Full Super Admin acceptance, existing plan compatibility, customer isolation and medical-data exclusion | T083–T090 |

T032 is accepted only when its mandatory child responsibilities and relevant billing, installation and backup dependencies have verified evidence.

### 10.7 Administration privacy boundaries

Ordinary platform administration may receive:

- Commercial identifiers.
- Approved business contact information.
- Installation version.
- Aggregate usage.
- Health status.
- Storage totals.
- Recovery metadata.
- Redacted diagnostic categories.
- Administrative action outcomes.

It must exclude medical records, patient names, prescriptions, medical images, patient-level billing information, encryption keys and raw backup contents.

Authorized support remains controlled by the existing consent and support-session architecture, extended only where needed.

---

# Part VI — Clinic management and notifications

## 11. Scalable organization management

### 11.1 Organization hierarchy

```mermaid
flowchart TD
    I["Owner identity"]
    I --> O1["Organization A"]
    I --> O2["Organization B"]

    O1 --> B1["Main branch"]
    O1 --> B2["Second branch"]

    B1 --> D1["Dental department"]
    B1 --> D2["Dermatology department"]
    B2 --> D3["Dental department"]

    D1 --> S1["Doctors and services"]
    D2 --> S2["Doctors and services"]
    D3 --> S3["Doctors and services"]

    B1 --> W1["Main warehouse"]
    B2 --> W2["Branch warehouse"]
```

Preserve existing organizational membership and permission models.

`Identity` remains the common sign-in identity when memberships share an authoritative backend. Independent local hosts use separately authenticated host profiles with explicit host and organization switching.

No automatic credential sharing or identity merging across independent installations.

### 11.2 Progressive setup

| Clinic configuration | Presentation |
|---|---|
| One doctor | Simplified dashboard and default practitioner |
| One branch | Hide unnecessary branch selectors |
| Multiple practitioners | Staff assignment and scheduling controls |
| Multiple specialties | Relevant clinical workspaces |
| Multiple departments | Department management and filters |
| Multiple warehouses | Stock location and transfer controls |
| Multiple branches | Branch management and reporting |
| Multiple organizations | Explicit membership and host selection |

Complexity is progressively exposed according to actual configuration, commercial rights and authorization.

### 11.3 Specialty and department management

Reuse the current `Specialty` registry, `OrganizationSpecialty`, branch-specific `Service` implementation and specialty seeders.

Introduce optional branch-specific assignments.

Rules:

- Existing organizations initially inherit existing specialty availability.
- Branch specialization cannot exceed organization eligibility.
- Starter configurations require a preview and idempotent application.
- Existing procedure prices and clinical records remain intact.
- Disabling a specialty cannot destroy medical history.
- Shared clinical services remain common across specialties.
- Unsupported specialties remain on the future roadmap.

Departments provide staff, service, reporting, warehouse and equipment grouping. They do not independently establish separate tenant identities or accounting books.

### 11.4 Adaptive clinic-owner dashboard

Extend the existing permission-based dashboard selection.

| Small clinic | Growing clinic | Medical center |
|---|---|---|
| Today's appointments | Doctor activity | Branch comparisons |
| Waiting patients | Employee management | Department performance |
| Patient search | Purchased capabilities | Specialty reporting |
| Clinical work | Inventory | Consolidated authorized reporting |
| Collections | Supplier obligations | Warehouse exceptions |
| Backup status | Devices | Equipment maintenance |
| Essential settings | Approvals | Operational administration |

Dashboard widgets must:

- Load independently.
- Respect RBAC and entitlement filtering.
- Avoid unnecessary queries.
- Cache information using existing tenant-aware patterns.
- Preserve scope during branch switching.
- Avoid combining independent organizations.

The existing reporting service already supports branch filtering and access checks. Consolidation should extend this implementation.

---

## 12. Windows-native notification architecture

### 12.1 Existing capabilities

The current implementation already provides:

- Stored staff notifications.
- Alert bell.
- Read and unread state.
- Cached unread counts.
- Appointment and payment notifications.
- Staff activity and chimes.
- Waiting-room sounds.
- Staff chat alerts.
- Platform announcements.
- Bilingual notification rendering.
- Notification deduplication using existing event identifiers.

Current API:

```http
GET /api/v1/notifications
PUT /api/v1/notifications/:id/read
PUT /api/v1/notifications/read-all
```

The existing activity polling interval is ten seconds. Some polling in `AlertsBell.tsx` stops when its document is hidden.

### 12.2 Native integration

Add a lightweight Windows component supporting:

- Windows notification center.
- Optional system tray.
- Minimized-window operation.
- Single-instance activation.
- Secure navigation.
- Existing authenticated notification APIs.
- Controlled native sounds.
- Notification removal after read acknowledgment.

The implementation must preserve the existing cookie, in-memory access token and MFA behavior.

A separate notification database, Firebase dependency or independent login mechanism is unnecessary.

Windows native delivery can be implemented through qualified Windows App SDK integration. See [Microsoft app notifications](https://learn.microsoft.com/en-us/windows/apps/windows-app-sdk/notifications/app-notifications/app-notifications-quickstart) and [notification lifecycle management](https://learn.microsoft.com/en-us/windows/apps/develop/notifications/app-notifications/manage-app-notifications).

### 12.3 Notification administration

| Controller | Responsibilities |
|---|---|
| Super Admin | Platform announcements, maintenance, update availability, license and service notifications |
| Clinic Owner | Internal announcements, staff permissions, routing and clinic reminder policies |
| Individual user | Permitted notification categories, sounds and desktop preferences |
| Backend | Recipient eligibility, tenant isolation, event deduplication and authorization |

### 12.4 Lifecycle and privacy

| State | Required behavior |
|---|---|
| Application focused | Existing web behavior |
| Minimized | Native notifications where enabled |
| Tray active | Authenticated polling continues within session policy |
| Completely terminated | Pending notifications remain server-side |
| Internet unavailable | Internal notifications continue over LAN |
| Host unavailable | Bounded retry and missed-event recovery |
| Signed out | Stop delivery and clear native notification context |
| Organization switched | Clear previous membership context |
| Session expired | Stop privileged delivery and require authentication |

Native polling must never simulate real user activity.

The current server distinguishes active input using `X-User-Active`. Polling must preserve that control so unattended desktops still expire.

Native notifications must use generic content without patient names, diagnoses, sensitive financial amounts or staff message bodies.

Opening a notification requires authenticated route resolution and a fresh permission check.

### 12.5 Delivery performance

Proposed acceptance criteria:

- p95 delivery within the configured polling interval plus two seconds under healthy LAN conditions.
- Zero duplicate native presentations on the same device for the same event.
- No loss of pending unread notifications after reconnection.
- Zero native cross-user or cross-organization disclosure.
- Zero session lifetime extension caused by background polling.

Evaluate cursor-based retrieval for missed-event recovery before considering a new transport.

---

# Part VII — Inventory, procurement and equipment

## 13. Existing financial and stock foundation

Feature 078 already provides:

| Existing entity | Reuse |
|---|---|
| `AccountingBook` | Organization financial configuration |
| `AccountingSupplier` | Supplier master |
| `AccountingStockItem` | Product identity and unit |
| `AccountingStockBalance` | Branch quantity and value |
| `AccountingStockReceipt` | Authorized stock receipt |
| `AccountingStockReceiptLine` | Quantity, cost, batch and expiry |
| `AccountingStockLayer` | Financial costing layers |
| `AccountingStockMovement` | Stock movement transaction |
| `AccountingStockMovementLine` | Movement detail |
| `AccountingSupplierBill` | Supplier obligation |
| `AccountingSupplierBillLine` | Receipt matching |
| `AccountingSupplierPayment` | Settlement |
| `AccountingFixedAsset` | Capital equipment |
| `AccountingSourceEvent` | Durable financial capture |
| `AccountingJournal` | Financial posting |

Existing implementation includes:

- FIFO.
- Moving-average valuation.
- Consumption.
- Transfers.
- Supplier returns.
- Loss.
- Write-down.
- Financial source events.
- Transaction locking.
- Idempotency.
- Audit recording.

### 13.1 Verified commercial coupling

The existing stock services in `server/src/modules/accounting/costs.service.ts` require an activated accounting book.

The existing stock endpoints in `accounting.routes.ts` depend on accounting permission resources.

Activating an accounting book also affects capture of transactions in other accounting services.

Consequently, selling inventory independently requires an operational capability boundary that preserves accounting integrity and avoids enabling unrelated bookkeeping behavior.

### 13.2 Recommended design

```mermaid
flowchart TD
    INV["Inventory capability"]
    PUR["Procurement capability"]
    EQU["Equipment capability"]
    ACC["Full accounting capability"]

    INV --> CORE["Shared accounting and stock foundation"]
    PUR --> CORE
    EQU --> CORE
    ACC --> CORE

    CORE --> STOCK["Existing stock movements and valuation"]
    CORE --> EVENTS["Existing financial source events"]
    EVENTS --> JOURNAL["Existing accounting journals"]
```

Preserve a single organization book and common financial transaction logic.

Introduce explicit operational setup for stock-only customers, with separate full-accounting activation and cutover controls.

Requirements:

1. Independent inventory permissions.
2. Shared supplier and stock entities.
3. Existing monetary and stock precision.
4. Explicit valuation setup.
5. No duplicate financial recognition.
6. No unintended activation of unrelated accounting workflows.
7. Controlled full-accounting activation later.
8. Reconciled opening stock and historical event treatment.
9. Continued support for current accounting-enabled customers.

The exact financial treatment of historical stock at full-accounting activation requires accounting review and owner approval.

---

## 14. Universal inventory

### 14.1 Product catalog

Support configurable categories including:

- Medical supplies.
- Dental materials.
- Laboratory supplies.
- Medicines where approved.
- Sterilization supplies.
- Personal protective equipment.
- Cleaning materials.
- Office equipment and supplies.
- Spare parts.
- Other clinic-defined categories.

Each item supports applicable fields for:

- Arabic and English names.
- SKU.
- Multiple barcodes.
- Supplier references.
- Base unit.
- Purchase unit.
- Consumption unit.
- Exact conversion ratios.
- Batch requirements.
- Expiry requirements.
- Minimum shelf life.
- Reorder threshold.
- Active or discontinued status.

The present implementation uses `quantity_milli` and exact monetary minor units. Preserve them initially. Reject unsupported precision until a separately reviewed migration establishes safe representation.

### 14.2 Warehouses and storage locations

A branch can have multiple warehouses and nested operational locations.

```mermaid
flowchart TD
    B["Branch"]
    B --> W1["Main warehouse"]
    B --> W2["Department warehouse"]
    W1 --> L1["Shelf"]
    W1 --> L2["Controlled storage"]
    W2 --> L3["Treatment room"]
    L1 --> LOT["Item and lot allocation"]
```

New location and lot records provide detail beneath existing branch balances.

The following invariants are mandatory:

- Location quantities reconcile to the existing stock quantity.
- Financial value remains authoritative in the existing valuation implementation.
- Every allocation references a valid stock transaction or approved opening assignment.
- Transfers preserve quantity and valuation.
- Cross-branch transfers require access to relevant branches.
- Archived locations cannot receive new transactions.
- Existing branches receive default location assignments only through a controlled migration.

### 14.3 Inventory quality control

```mermaid
stateDiagram-v2
    [*] --> Received
    Received --> PendingInspection
    PendingInspection --> Available
    PendingInspection --> Quarantined
    PendingInspection --> Rejected
    Quarantined --> Available
    Quarantined --> Rejected
    Available --> Reserved
    Reserved --> Available
    Reserved --> Consumed
    Available --> Consumed
    Available --> Expired
    Available --> Recalled
    Rejected --> Returned
    Recalled --> Returned
    Expired --> Disposed
```

Support:

- Actual physical receipt.
- Partial delivery.
- Batch and expiry entry.
- Inspection evidence.
- Partial acceptance.
- Quarantine.
- Rejection.
- Controlled release.
- Whole-consignment protective hold.
- Recall.
- Return and disposal.

Represent quantity partitions explicitly. A single receipt can contain accepted and quarantined quantities simultaneously.

Rejected goods awaiting supplier documentation require a separate physical disposition record linked to the original receiving evidence. The existing financially posted supplier-return workflow must remain protected by its supplier-bill requirements.

### 14.4 Physical selection and financial costing

| Operation | Required rule |
|---|---|
| Eligible dated stock selection | FEFO |
| Financial valuation | Existing FIFO or moving average |
| Expired stock | Ineligible for ordinary consumption |
| Quarantined stock | Ineligible |
| Minimum shelf life | Item-specific approved rule |
| Stock transfer | Preserve lot traceability and financial value |
| Write-down | Preserve existing value-only behavior |

The physical lot selected for consumption may differ from the valuation layer consumed for accounting purposes. Maintain separate references for physical traceability and financial cost allocation within the same transaction.

### 14.5 Counts and adjustments

Provide:

- Scheduled counts.
- On-demand counts.
- Location-specific counts.
- Blind-count option.
- Recorded expected quantity.
- Variance calculation.
- Recount.
- Independent approval.
- Dispute handling.
- Movement-aware reconciliation.
- Immutable adjustment evidence.

A discrepancy must never directly overwrite the authoritative balance.

Count adjustments must use approved stock movements and financial processing.

### 14.6 Clinical material consumption

Define optional material templates associated with existing services.

```text
Service
  └── Material template
        ├── Item
        ├── Expected quantity
        ├── Consumption unit
        └── Preferred location
```

When a procedure is performed:

1. Present applicable material suggestions.
2. Record actual usage through an authorized interaction.
3. Validate eligible stock.
4. Commit the existing stock movement and allocation details.
5. Record the financial source event.
6. Link the consumption to the procedure revision.
7. Use explicit correction or reversal for changes.

Encounter reopening, network retries and repeated confirmation must never duplicate stock consumption.

A missing supply or unavailable supplier produces an attributable operational exception. Treatment documentation must remain available, subject to separately approved clinical safety rules.

No stock may be fabricated to resolve shortages.

---

## 15. Dental Shop F06 and F07 review

### 15.1 Source evidence

Dental Shop F06 and F07 were reviewed against both documentation and source implementation.

| Reference | Observed evidence | Clinic System application |
|---|---|---|
| F06 `ReceivingCommandService.php` | Receiving and inspection commands | Adapt receiving and inspection rules |
| F06 `CountCommandService.php` | Count, recount, adjustment, dispute and closing commands | Adapt controlled counting |
| F06 `StockReservationService.php` | Eligibility checks and expiry-based ordering | Adapt physical FEFO selection |
| F06 Stage 2 owner decisions | Bounded synthetic acceptance | Reference within documented limits |
| F06 Stage 3 evidence | Implementation evidence with acceptance limitations | Independently verify applicable rules |
| F07 purchase-order revision service | Revision and proof checks | Bind approval to exact PO content |
| F07 purchasing workflow service | Approval, rejection and commitment separation | Adapt purchasing controls |
| F07 quote comparison | Documented comparison requirements | Avoid automatic supplier selection |
| F07 landed-cost service | Evidence capture with restricted derived operations | Preserve evidence and separately approve formulas |

### 15.2 Applicable business rules

| Dental Shop rule | Proposed KelanCare adaptation |
|---|---|
| Actual received quantities | Establish physical receipt evidence |
| QC-passed quantities become available | Enforce eligible stock states |
| Suspect lots quarantined | Protect local clinical stock |
| Systematic issue blocks consignment | Authorized whole-consignment controls |
| FEFO selection | Physical stock eligibility |
| Recount before adjustment | Preserve counted evidence |
| Independent correction approval | Prevent unauthorized balance changes |
| Expiry warning | Existing notification infrastructure |
| Low-stock alert | Warehouse and item policy |
| Purchase approval before commitment | Approved clinic purchasing workflow |
| Quote comparison | Comparable terms with explicit exceptions |
| Versioned purchase approval | Reapprove material changes |
| Landed-cost evidence | Retain cost documentation |

### 15.3 Explicit exclusions

The Dental Shop source retains restrictions and incomplete acceptance for some functionality.

- F06-008 remains a gated operation.
- Some quality-control and reinspection scenarios require additional policy.
- Stage 3 documentation is an evidence record with stated limitations.
- F07 landed-cost capture does not establish approved allocation or posting formulas.

Do not import its Laravel architecture, database implementation, fixed approval assumptions, unsupported operations or commercial policies into KelanCare.

---

## 16. Procurement

### 16.1 Procurement workflow

```mermaid
flowchart LR
    R["Purchase request"]
    Q["Supplier quotations"]
    C["Comparison"]
    P["Purchase order"]
    A["Approval"]
    S["Supplier commitment"]
    G["Goods receipt"]
    I["Inspection"]
    V["Available inventory"]
    B["Supplier invoice"]
    M["Matching and reconciliation"]
    PAY["Supplier settlement"]

    R --> Q --> C --> P --> A --> S --> G --> I --> V
    G --> M
    B --> M --> PAY
```

### 16.2 Required capabilities

- Supplier information and commercial contact records.
- Purchase requests.
- Multiple quotations.
- Quote comparison.
- Currency and unit comparability.
- Purchase-order drafting.
- Approval and rejection.
- Revision management.
- External commitment.
- Partial receiving.
- Over-delivery and under-delivery exceptions.
- Inspection.
- Supplier invoice matching.
- Credit notes and returns.
- Payment history through existing settlement processes.
- Purchasing analytics.

No external supplier commitment may be recorded as approved when its authorized revision has changed.

Procurement customers without the advanced inventory module receive the minimum receiving and traceability capabilities necessary to complete committed orders safely.

---

## 17. Equipment and operational assets

Extend the existing fixed-asset implementation with optional operational management.

Support:

- Equipment identifier.
- Serial number.
- Barcode.
- Manufacturer and model.
- Branch and department.
- Assigned storage or clinical location.
- Custodian.
- Warranty.
- Maintenance schedule.
- Inspection history.
- Calibration information where applicable.
- Operational status.
- Repair history.
- Retirement.
- Disposal references.

Operational equipment records may exist without financial capitalization.

Capitalized asset valuation, depreciation and financial disposal continue through Feature 078.

---

## 18. Future KelanCare and Dental Shop integration

Prepare a provider-neutral procurement contract within the independent extension scope. Live integration remains future work.

### Permitted future functions

- Product discovery.
- Product and barcode matching.
- Purchase requests.
- Order submission.
- Shipment tracking.
- Delivery confirmation.
- Returns.
- Purchase reconciliation.

### Strict data boundary

| Allowed procurement data | Prohibited data |
|---|---|
| Business purchasing identifier | Patient identity |
| Authorized delivery information | Medical records |
| SKU and barcode | Medical images |
| Quantity and unit | Prescriptions |
| Commercial amounts | Encounter information |
| Purchase reference | Patient billing history |
| Shipment status | Staff login credentials |
| Batch information | Clinical notes |

### Restricted future workflow

```mermaid
sequenceDiagram
    participant U as Authorized purchaser
    participant K as KelanCare procurement
    participant W as Outbound worker
    participant S as Dental Shop
    participant H as Clinic warehouse

    U->>K: Approve purchase
    K->>K: Commit approved purchase request
    K-->>U: Request recorded
    W->>S: Submit authorized purchase asynchronously
    S-->>W: External order reference
    S-->>W: Shipment information
    H->>K: Verify physical delivery
    K->>K: Record receipt and inspection
    K->>K: Update existing inventory
```

An external order or shipment callback cannot independently create available clinic stock.

External failures must never block routine clinical requests.

---

# Part VIII — Data protection, security and performance

## 19. Local backup and encrypted cloud recovery

### 19.1 Existing foundation

The current backup implementation provides:

- Consistent PostgreSQL snapshot capture.
- Database and manifest encryption.
- Migration history verification.
- Row-count verification.
- Hourly and daily retention.
- Storage-key verification.

The current local attachment mirror is unencrypted. Closing that gap is mandatory before distributing the hybrid backup service.

Feature 068 development snapshot tooling must retain its production refusal.

### 19.2 Backup requirements

| Requirement | Local backup | Optional cloud backup |
|---|---|---|
| Scheduled execution | Required | Required when enrolled |
| Authenticated encryption | Required | Required |
| Consistent attachment manifest | Required | Required |
| Key recovery material | Required | Required |
| External drive or approved NAS | Supported | Optional additional protection |
| Resumable transfer | Where applicable | Required |
| Protected independent retention | Recommended and clearly reported | Required |
| Storage quota | Local capacity monitoring | Commercial service quota |
| Restore verification | Required | Required |
| Last-success timestamp | Required | Required |

Same-disk backups must carry an explicit warning explaining that primary disk failure can destroy both the application and its recovery copy.

### 19.3 Consistent recovery point

A backup must establish a recoverable relationship between:

- PostgreSQL snapshot.
- Referenced patient documents.
- Clinical images.
- Relevant configuration.
- Required application encryption keys.
- Database migration history.
- Application version.
- Pending external operation evidence.

Use immutable backup object references and protect files from deletion or replacement until capture completes.

The existing image replacement implementation removes superseded files. The backup protocol must account for this behavior explicitly.

### 19.4 Recovery objectives

| Objective | Qualification target |
|---|---|
| Local healthy RPO | ≤ 1 hour |
| Cloud healthy RPO | ≤ 1 hour where measured upload capacity permits |
| Reference recovery time | ≤ 4 hours |
| Missing referenced files | Zero |
| Unreconciled financial totals | Zero |
| Duplicate external submissions | Zero |
| Confirmed incorrect recovery success | Zero |

The cloud recovery point may become older during WAN outages. Display that age independently.

### 19.5 Replacement-host restoration

1. Obtain authorized recovery credentials.
2. Prepare a clean destination.
3. Verify supported runtime and package versions.
4. Verify authenticated backup manifests.
5. Restore PostgreSQL and database roles.
6. Restore required files and encryption material.
7. Verify RLS, permissions and tenant boundaries.
8. Reconcile clinical, financial and inventory history.
9. Invalidate previous sessions.
10. Reconcile pending external operations.
11. Fence or physically retire the previous authoritative host.
12. Reauthorize the replacement installation.
13. Verify a new recovery point.

Where the previous host cannot be contacted, avoid claiming immediate remote fencing. Activation requires an approved recovery procedure that prevents two writable authorities from being used.

---

## 20. Security and healthcare safeguards

### Mandatory controls

| Domain | Required protection |
|---|---|
| Authentication | Existing JWT, Redis session, refresh rotation, MFA and lockout |
| Authorization | Existing server-side RBAC and entitlement narrowing |
| Tenancy | Forced RLS and organization-scoped repositories |
| Branches | Existing membership and branch access restrictions |
| Database credentials | Separate application, audited bypass and migration roles |
| Local files | Restricted service identity and filesystem ACLs |
| Device secrets | OS-protected credentials and recovery-safe key management |
| LAN | Trusted HTTPS and restricted interfaces |
| Desktop | Narrow native capabilities and validated activation |
| Backup | Authenticated encryption and protected recovery credentials |
| Updates | Signed executable, installer and release manifest verification |
| Audit | Append-only storage and durable recovery |
| Telemetry | Redacted, approved non-medical operational metadata |
| Support | Explicit authorization, time limitation and audit |
| Commercial control | Signed installation-bound policies and monotonic revisions |

### Security limitations requiring disclosure

A customer controlling the Windows administrator account can potentially interfere with locally installed software or data.

The product should protect against unauthorized ordinary access, casual tampering and accidental damage. It cannot guarantee absolute DRM enforcement against the machine administrator.

### Regulatory boundaries

Before real-patient commercial deployment, obtain qualified review covering:

- Healthcare data confidentiality.
- Backup storage jurisdiction.
- International data transfers.
- Retention and deletion.
- Emergency clinical access.
- Software subscription expiration.
- Electronic invoice generation and reporting.
- Signing-key storage and replacement.
- Authorized support.

Retain the current Saudi electronic-invoice implementation and preserve existing owner-gated insurer split behavior.

External reporting must remain durable and asynchronous where permitted. A required regulatory clearance cannot be represented as successful before the provider confirms it.

---

## 21. Doctor-first performance acceptance

### 21.1 Proposed performance budgets

These targets remain provisional until measured during qualification.

| Workflow | p95 target | p99 target |
|---|---:|---:|
| Typing response | 50 ms | 100 ms |
| Tooth-selection visual response | 100 ms | 200 ms |
| Patient search API | 300 ms | 600 ms |
| Patient opening | 1 second | 2 seconds |
| Encounter save confirmation | 750 ms | 1.5 seconds |
| Routine financial write | 750 ms | 1.5 seconds |
| Common clinical reads | 500 ms | 1 second |
| Standard image opening | 1 second | 2 seconds |
| Dashboard | 1 second | 2 seconds |
| Standard financial report | 3 seconds | 6 seconds |
| Standard invoice PDF | 3 seconds | 6 seconds |

Additional targets:

| Metric | Proposed target |
|---|---|
| 3D chart rendering | At least 30 FPS, target 60 |
| Warm desktop launch | ≤ 3 seconds |
| Cold desktop launch with ready host | ≤ 6 seconds |
| Host readiness | ≤ 90 seconds |
| Reference-load API failure rate | ≤ 0.5% |
| Accounting recovery lag | ≤ 2 minutes during normal processing |
| Backup interactive latency overhead | ≤ 20% while retaining absolute budgets |
| Duplicate financial postings | Zero |
| Lost confirmed writes | Zero |

### 21.2 Benchmark datasets

| Dataset | Patients | Simultaneous users |
|---|---:|---:|
| Solo | 5,000 | 1–3 |
| Existing Pilot Plus equivalent | 20,000 | 5–10 |
| Medium | 50,000 | 10–25 |
| Capacity | 100,000 | 25–50 |

Include representative attachment sizes, accounting history, appointments, dental data, stock movements and report workloads.

### 21.3 Required measurements

- Input-to-render latency.
- Save-to-confirmation latency.
- API latency.
- Database execution and lock waiting.
- React render duration where instrumentation permits.
- Main-thread long tasks.
- Dropped frames.
- CPU utilization.
- Total and per-service working-set memory.
- Disk utilization.
- WAL and storage growth.
- Installer size.
- Queue processing delay.
- Notification polling overhead.
- Backup CPU and bandwidth.
- License-refresh overhead.
- Restart and recovery time.

### 21.4 Benchmark scenarios

Run identical application revisions and comparable synthetic workloads across:

1. Isolated cloud-equivalent reference environment.
2. Windows x64 local browser.
3. Native Windows host services.
4. Optional desktop shell.
5. Windows ARM64 supported combinations.

Measure both idle and concurrent activity.

Include concurrent patient registration, chart interaction, clinical documentation, payments, inventory receiving, reporting, notifications, worker recovery and backup transfer.

### 21.5 Hardware candidates

| Configuration | Initial test hardware |
|---|---|
| Solo computer | Four cores, 8 GB RAM, SSD |
| Preferred solo configuration | Four or more cores, 16 GB RAM, SSD |
| Multi-workstation host | Four to eight cores, 16–32 GB RAM, SSD/NVMe |
| Workstation | 8 GB RAM and qualified graphics |
| Medical center | Dedicated Windows host with UPS and independent recovery storage |

These are benchmark candidates. Supported minimum specifications must follow measured evidence.

---

# Part IX — Feature impact and data architecture

## 22. Existing feature impact matrix

The grouped matrix retains all 95 existing backend module directories.

### Impact classifications

- **W** — Expected local compatibility without business logic changes.
- **C** — Configuration changes.
- **M** — Limited modifications.
- **A** — Architectural adaptation.
- **N** — New capability.
- **I** — Internet-dependent operation.
- **P** — Approval-dependent behavior.

| Existing module group | Impact | Mandatory preservation and extension |
|---|---|---|
| organization, branch, room, working-hours, holiday, provider, onboarding, specialty | C/M/A | Progressive growth, branch specialties and department configuration |
| auth, identity, mfa, user, role, permission | A | Offline staff authentication, membership isolation and revocation |
| entitlement, feature-flag, plan, plan-usage, limit, usage | A/N | Permanent rights, commercial grants and offline evaluation |
| patient, patient-import | W/C | Search, import, history, confidentiality and performance |
| appointment, waitlist, waiting-display, intake, follow-up | W/M | LAN workflows, notifications and concurrent scheduling |
| care-episode, encounter, clinical-catalog, text-suggestion | W/M | Episode permissions, encounter revisions and optional material usage |
| dental, perio, microbiology, research, derm, clinical-exchange | W/C | Charts, research, specialty eligibility and protected exports |
| treatment-plan, additional-cost, service, service-category | W/M | Existing agreements, approvals, expiry and service configuration |
| prescription, prescription-set, drug-catalog, visit-document, document | C/M | Local files, Arabic printing, prescriptions and clinical documents |
| billing, billing-settings, invoice, payment, cash-count | W/M/P | Exact amounts, custody, VAT and financial idempotency |
| insurance-company, insurer-payment | W/M/P | Allocations, approvals and adjudication |
| accounting | A | Preserve financial implementation and introduce stock-only operational eligibility |
| clinic-einvoice | A/I/P | Local signed evidence, ordered reporting and regulatory deadlines |
| report | W/M | Authorized dashboards, branch consolidation and performance |
| audit, client-error | A | Durable local evidence and redacted operational diagnostics |
| notification, staff-chat, announcement | M/N | Windows delivery, local administration and missed-event recovery |
| communication, channel, message, message-template, campaign, consent, segment, webhook | A/I/P | Approved online delivery, consent and reconciliation |
| data-request, tenant-export, tenant-deletion, lifecycle | A/P | Complete export coverage, retention and safe responsibility splitting |
| tenant-address, tenant-domain, tenant-host | A/I | Local hostname and cloud address behavior |
| subscription, billing-webhook, trial, platform-billing | A/I | Commercial rights, subscriptions and cloud-only billing |
| support-access, support-session, platform-support | A/I/P | Authorized temporary support, ticketing and diagnostics |
| platform-admin, platform-audit, platform-auth, platform-health, platform-lifecycle, platform-settings, platform-tenant | A/N | Centralized product and installation administration |
| lead, public, signup, site-event | I/C | Preserve hosted acquisition and customer onboarding |
| dev | C | Preserve production environment restrictions |

---

## 23. Background worker ownership

| Existing queue | Local responsibility | Cloud responsibility |
|---|---|---|
| Accounting | Local source-event recovery and posting | Existing hosted clinics |
| Audit | Local durable audit delivery | Existing hosted and platform audit |
| Billing | Local overdue and financial work | Hosted clinic equivalent |
| Messages | Approved local orchestration | Assigned external provider path |
| Communication | Local evaluation and cleanup | Existing hosted automation |
| Campaigns | Local preparation and approved delivery | Existing hosted campaigns |
| E-invoices | Local authoritative submission where configured | Hosted clinic submissions |
| Patient imports | Local import and cleanup | Hosted imports |
| Usage | Local calculations | Approved commercial aggregation |
| Trials | Separate applicable local duties | Subscription and trial ownership |
| Tenant lifecycle | Local permitted duties, including applicable expiry work | Platform lifecycle and approved cloud behavior |
| Subscription billing | None | Cloud commercial authority |

The lifecycle worker currently imports multiple responsibilities, including additional-cost expiration. Disabling the entire worker locally would remove required business behavior.

The existing queue naming convention depends on `NODE_ENV`. Production-mode laboratory runs therefore require independent Redis infrastructure to prevent cross-environment queue collisions.

All additional queues or scheduled duties must appear in the existing queue registry or a formally reviewed extension.

---

## 24. Proposed data model

The following are logical entities and relationships for downstream design. A physical table is added only when the existing schema cannot safely represent the requirement.

| Domain | Existing foundation | Candidate additions |
|---|---|---|
| Organization | Organization, Branch, UserBranch, Identity | BranchSpecialty, Department, DepartmentMembership |
| Commercial catalog | Plan, FeatureFlag | CommercialProductVersion, ProductDependency, BundleComponent |
| Commercial ownership | Subscription, TenantFeatureOverride | LicenseGrant, ServiceEntitlement |
| Commercial fulfillment | PlatformInvoice, GatewayEvent | Purchase and grant linkage where required |
| Installation | Organization | Installation, InstallationDevice, InstallationCredential |
| Offline policy | Entitlements and plans | EntitlementSnapshot, InstallationPolicy, PolicyAcknowledgement |
| Health | Platform health, logging | InstallationHealthSample |
| Software releases | Existing application version | SoftwareRelease, ReleaseAssignment |
| Support | SupportSession | SupportTicket, DiagnosticRequest |
| Backup | Existing storage and backup manifests | BackupSnapshot, BackupObject, RestoreOperation |
| Notifications | Notification and existing user preferences | Additional permitted preference and delivery metadata |
| Inventory catalog | AccountingStockItem | StockCategory, StockUnitConversion, StockBarcode |
| Physical inventory | AccountingStockBalance and layers | Warehouse, StorageLocation, StockLot, StockAllocation |
| Quality control | AccountingStockReceiptLine | StockInspection, StockHold |
| Stock counting | Existing movements | StockCount, StockCountLine, StockAdjustmentRequest |
| Procurement | AccountingSupplier and supplier bills | PurchaseRequest, SupplierQuote, PurchaseOrder, PurchaseOrderRevision, PurchaseOrderLine |
| Clinical materials | Procedures and existing stock movements | ServiceMaterialTemplate, ProcedureStockUsage |
| Equipment | AccountingFixedAsset | EquipmentProfile, EquipmentMaintenance |
| External delivery | Existing integration records | Durable operation tracking where existing records are insufficient |

### Database design restrictions

- Additive Prisma migrations.
- Preserve original migration history.
- Mandatory organization-scoped ownership.
- Forced RLS where applicable.
- Explicit platform-only table classification.
- No direct use of cloud migration credentials by clinic services.
- Existing UUID and timestamp conventions.
- Appropriate branch and parent-tenant constraints.
- Existing financial precision.
- Existing append-only audit requirements.
- New tables classified in tenant export and retention registries.
- Previous-release compatibility or explicit recovery procedures.

### Logical entity relationships

```mermaid
erDiagram
    ORGANIZATION ||--o{ BRANCH : contains
    ORGANIZATION ||--o{ ORGANIZATION_SPECIALTY : enables
    BRANCH ||--o{ BRANCH_SPECIALTY : offers
    BRANCH ||--o{ DEPARTMENT : contains
    ORGANIZATION ||--o{ LICENSE_GRANT : owns
    ORGANIZATION ||--o{ INSTALLATION : registers
    INSTALLATION ||--o{ INSTALLATION_DEVICE : authorizes
    INSTALLATION ||--o{ INSTALLATION_POLICY : receives
    INSTALLATION ||--o{ BACKUP_SNAPSHOT : produces
    ORGANIZATION ||--o| ACCOUNTING_BOOK : maintains
    ACCOUNTING_BOOK ||--o{ STOCK_ITEM : contains
    BRANCH ||--o{ WAREHOUSE : contains
    WAREHOUSE ||--o{ STORAGE_LOCATION : contains
    STOCK_ITEM ||--o{ STOCK_LOT : tracks
    STOCK_LOT ||--o{ STOCK_ALLOCATION : allocates
    STORAGE_LOCATION ||--o{ STOCK_ALLOCATION : stores
    SUPPLIER ||--o{ PURCHASE_ORDER : supplies
    PURCHASE_ORDER ||--o{ STOCK_RECEIPT : fulfills
    STOCK_RECEIPT ||--o{ STOCK_INSPECTION : inspected
```

---

## 25. Proposed API contracts

Preserve existing application contracts. The following additions are proposed contract groups for subsequent specifications.

| Contract | Responsibility | Authorization |
|---|---|---|
| `/api/v1/branches/*` | Specialty assignment and branch configuration | Existing branch administration |
| `/api/v1/departments/*` | Department management | New scoped clinic permissions |
| `/api/v1/installation/*` | Host status and device management | Authorized clinic administration |
| `/api/v1/installation/backups/*` | Local and cloud recovery controls | Restricted recovery permission |
| `/api/v1/installation/updates/*` | Update availability and coordination | Authorized installation operations |
| `/api/v1/notifications/*` | Existing notifications and compatible retrieval extensions | Existing authenticated user |
| `/api/v1/inventory/*` | Items, physical allocations, inspection and counts | Inventory-specific permissions |
| `/api/v1/procurement/*` | Purchasing and verified receiving | Purchasing permissions |
| `/api/v1/equipment/*` | Equipment and operational maintenance | Equipment permissions |
| `/api/v1/platform/tenants/*` | Unified customer administration | Existing platform realm |
| `/api/v1/platform/products/*` | Commercial catalog | Restricted product administration |
| `/api/v1/platform/installations/*` | Installation, policy and health management | Restricted platform permissions |
| `/api/v1/platform/releases/*` | Signed release management | Restricted release permission |
| `/api/v1/platform/support/*` | Support tickets and diagnostics | Approved platform support |
| `/api/v1/control/v1/*` | Installation-authenticated control protocol | Separate approved machine identity |

All routes must follow existing translation, validation, response envelope, permission, audit and isolation conventions.

The machine-authenticated protocol requires explicit constitutional treatment before implementation. It cannot silently bypass the existing clinic and operator authentication requirements.

---

# Part X — Complete gap register

## 26. Register conventions

The existing G01–G40 identifiers retain their approved meaning. G41–G64 preserve the three owner extensions. G65–G72 address additional issues identified during final review.

Priority definitions:

- **P0** — Resolve or establish a decision gate before dependent work.
- **P1** — Required before acceptance of the applicable release or extension.
- **P2** — Conditional or future implementation.

### Affected-file reference index

The following codes identify the principal affected files and directories for each gap.

| Code | Repository location |
|---|---|
| GOV | `AGENTS.md`, constitution, MVP specification, `phases.md`, Feature 079 artifacts |
| ENV | `server/src/config/env.ts`, `shared/deployment.ts`, deployment configuration |
| RUN | `server/src/server.ts`, `app.ts`, `shared/process-role.ts`, `shared/worker-health.ts` |
| DB | `server/prisma/`, `config/db.ts`, `cli/db-roles.ts`, `cli/rls-check.ts` |
| RED | `config/redis.ts`, `shared/redis-options.ts`, `shared/queue.ts`, cache and lock helpers |
| AUTH | Auth, identity, MFA, user and permission modules and authentication middleware |
| ENT | `config/modules.ts`, entitlement, plan, feature-flag, limit and usage modules |
| FIN | Billing, invoice, payment, insurer-payment and care-episode modules |
| ACC | `server/src/modules/accounting/`, accounting tests and Feature 078 specifications |
| ORG | Organization, branch, specialty, service and onboarding modules |
| CL | `client/src/pages/`, dashboard components, layout and existing clinic UI |
| NET | `client/src/api/connection.ts`, `client.ts`, connection banners |
| MSG | Communication, campaign, message, channel, consent and webhook modules |
| EINV | Clinic e-invoice module and `shared/einvoicing/` |
| NOT | Notification, announcement and staff-chat modules, `AlertsBell.tsx`, notification API |
| ADM | `admin/src/pages/`, API, context and permissions |
| PLT | Platform tenant, health, billing, subscription, support and administration modules |
| SEC | Platform permissions, support restrictions, platform audit, secret protection |
| LIFE | Tenant lifecycle, export, deletion and `shared/tenant-tables.ts` |
| BK | `deploy/backup/`, `shared/storage.ts`, `shared/images.ts`, `cli/verify-restore.ts` |
| PERF | Performance data, timing and load-test scripts, SLO documentation |
| TEST | `server/tests/`, client/admin tests, architecture and migration checks |
| WIN | Proposed Windows host, notification bridge, installer and packaging components |
| CTRL | Proposed installation registration, policy and machine-control components |
| INV | Proposed inventory allocation, inspection, count and entitlement extensions |
| PUR | Proposed procurement and supplier workflow extensions |
| EQU | Proposed equipment management extensions |
| SHOP | Dental Shop F06/F07 references and future procurement contract |

### Closure evidence conventions

All gap records remain open until the listed evidence is produced. Existing code may demonstrate partial readiness.

#### G01–G16 — Original foundation decisions

| Gap | Priority | Descriptive name | Files | Dependencies/tasks | Acceptance and closure evidence |
|---|---|---|---|---|---|
| G01 | P0 | Repository baseline and governance | GOV | T001–005, T124 | Pinned revision, preserved diff, approved register and consistency report |
| G02 | P0 | Minimum source changes | ENV, RUN, TEST | T007, T015 | Reproducible zero-change baseline or justified patch register |
| G03 | P0 | Proof and deployment-mode dependency | ENV, RUN | T006, T009, T016–017 | Production-build proof without prerequisite architectural rewrite |
| G04 | P0 | Windows servicing qualification | WIN | T061, T074 | Published build, edition and architecture evidence |
| G05 | P0 | Complete native runtime compatibility | DB, RED, WIN | T008, T027, T062–063 | Binary manifest, migrations, database connectivity and restore |
| G06 | P0 | Redis licensing and compatibility | RED, WIN | T026, T064 | Written production rights and actual application contract tests |
| G07 | P0 | Doctor performance baseline | PERF, CL | T014, T047 | Recorded UI and API p50/p95/p99 |
| G08 | P0 | Single authority and WAN separation | RUN, NET | T010, T013, T015 | Concurrent-client and WAN-isolation evidence |
| G09 | P0 | Deployment and data-product boundaries | ENV, BK | T002, T071–072 | Three-mode capability matrix and no unauthorized patient upload |
| G10 | P0 | Sellable module dependencies | ENT | T065–066 | Approved dependency graph and invalid-order tests |
| G11 | P0 | Permanent and recurring rights | ENT, PLT | T067–070 | Existing customer contract comparison and grant tests |
| G12 | P0 | Offline entitlement continuity | AUTH, ENT, CTRL | T031, T033–035 | Offline sign-in, expiry and essential-access evidence |
| G13 | P0 | Module downgrade and RBAC | ENT, AUTH, FIN | T035, T070 | Disable/reactivate and historical-access tests |
| G14 | P0 | Backup and synchronization boundaries | BK, CTRL | T036–040 | Recovery-only data flow with no live writable replica |
| G15 | P0 | Worker responsibility separation | RUN, RED, LIFE | T018 | Complete job registry and single-execution evidence |
| G16 | P0 | External integrations and regulatory connectivity | MSG, EINV | T011–013, T041–043, T045 | Network capture and uncertain-operation reconciliation |

#### G17–G40 — Original release and future requirements

| Gap | Priority | Descriptive name | Files | Dependencies/tasks | Acceptance and closure evidence |
|---|---|---|---|---|---|
| G17 | P1 | Clean Windows installation | WIN | T026–030 | Signed installation without development tools |
| G18 | P1 | Startup and crash recovery | RUN, WIN | T019, T028, T075 | Reboot, sleep, termination and recovery records |
| G19 | P1 | Secure LAN and discovery | ENV, WIN | T029, T046 | Trusted HTTPS, pairing and firewall tests |
| G20 | P1 | Offline staff authentication | AUTH | T010, T046 | MFA, revocation and session regression |
| G21 | P1 | Privileged local access and secrets | SEC, WIN | T038, T046 | ACL, protected secrets and administrator threat review |
| G22 | P1 | Complete database, attachment and key recovery | BK, DB | T036–040 | Clean-machine restore with matching manifests |
| G23 | P1 | Independent recovery and ransomware resilience | BK | T071, T073 | Independent copy, corruption and protected-retention evidence |
| G24 | P1 | Backup-commercial lifecycle | BK, PLT | T068, T072 | Quota, cancellation, recovery and approved retention tests |
| G25 | P1 | Background resource contention | PERF, BK, RUN | T014, T047, T073 | Absolute and relative interactive latency budgets |
| G26 | P1 | Host, power, disk and LAN failures | RUN, WIN, DB | T013, T048, T075 | Controlled fault-injection evidence |
| G27 | P1 | Financial, audit and external integrity | FIN, ACC, EINV | T012, T040, T045 | Accounting rehearsal, balanced records and zero duplicates |
| G28 | P1 | Signed updates and schema rollback | WIN, DB | T030, T048 | Interrupted upgrade and recovery evidence |
| G29 | P1 | Deployment-mode authority transfer | DB, LIFE, CTRL | T053 | Reconciled migration with one writable authority |
| G30 | P1 | Payment and grant fulfillment | PLT, ENT | T068–070 | Duplicate webhook, refund and fulfillment tests |
| G31 | P1 | Healthcare privacy and regulatory approval | GOV, SEC, EINV | T004, T043, T054–055 | Applicable jurisdiction and release decisions |
| G32 | P1 | Clinical UI and peripheral compatibility | CL, WIN | T023–024, T049 | RTL, printing, PDF, Excel, scanner and graphics evidence |
| G33 | P1 | Support and diagnostics | ADM, PLT, WIN | T019, T032, T052 | Redacted diagnostics and escalation runbooks |
| G34 | P1 | Hardware and operating cost qualification | PERF, WIN | T047, T051 | Measured hardware requirements and vendor quotations |
| G35 | P1 | Cloud backward compatibility | TEST, PLT, ENT | T020, T050, T070 | Existing contract, permission and financial regression |
| G36 | P1 | Testing governance | GOV, TEST | T005, T049, T124 | Approved automated evidence and documented limitations |
| G37 | P2 | Desktop framework selection | WIN, PERF | T021–022, T025, T076 | Measurable benefit and compatibility decision |
| G38 | P2 | Remote access and multi-site synchronization | CTRL, DB | T044, T056–060 | Independent future specification and reconciliation design |
| G39 | P2 | Additional operating systems | GOV | T002, T004 | Explicit backlog and scope boundary |
| G40 | P2 | Infrastructure replacement | DB, RED | T015, T064 | Measured blocker and independently approved alternative |

#### G41–G55 — Growth, administration and notifications

| Gap | Priority | Descriptive name | Files | Dependencies/tasks | Acceptance and closure evidence |
|---|---|---|---|---|---|
| G41 | P0 | Growth without reinstallation | ORG, CL | T077–078 | Solo-to-multi-clinic rehearsal preserving records |
| G42 | P0 | Independent organization access | AUTH, ORG, CL | T078 | Membership switching and cross-organization denial |
| G43 | P1 | Branch specialty assignments | ORG, ENT | T079 | Assignment, seeding and historical access tests |
| G44 | P1 | Department management | ORG, DB, CL | T080 | Scoped staff, service and department workflows |
| G45 | P1 | Adaptive owner dashboards | CL, FIN, ACC | T081–082 | Progressive disclosure and authorized reporting evidence |
| G46 | P0 | Commercial licensing scopes | ENT, PLT | T065–070, T083 | Versioned capabilities, limits and approved product scopes |
| G47 | P0 | Unified customer profile | ADM, PLT | T032, T084 | Complete profile with permission-specific visibility |
| G48 | P0 | Independent customer states | ADM, PLT, CTRL | T084–085 | State combinations tested without incorrect clinical blocking |
| G49 | P0 | Administrative policy acknowledgment | CTRL, ADM | T086 | Disconnected delivery, retry and applied-state evidence |
| G50 | P1 | Installation and release operations | ADM, PLT, WIN | T085, T087 | Device, version, release and health qualification |
| G51 | P1 | Support tickets and diagnostic consent | ADM, SEC, PLT | T088 | Authorized session and consent evidence |
| G52 | P1 | Product revenue and service costs | ADM, PLT | T089 | Reconciled aggregate commercial reports |
| G53 | P0 | Platform authorization and medical privacy | SEC, ADM, PLT | T090–091 | Platform matrix, clinical exclusion and audit tests |
| G54 | P1 | Native Windows notification delivery | NOT, WIN | T092–094 | Foreground, minimized, tray and terminated-state evidence |
| G55 | P1 | Notification administration and recovery | NOT, AUTH, CL | T095–097 | Routing, preference, deduplication and unread recovery tests |

#### G56–G64 — Inventory, procurement and equipment

| Gap | Priority | Descriptive name | Files | Dependencies/tasks | Acceptance and closure evidence |
|---|---|---|---|---|---|
| G56 | P0 | Independent inventory entitlement | ACC, ENT, INV | T098 | Stock-only operation without full accounting access |
| G57 | P1 | Universal item and unit configuration | DB, INV | T099 | Bilingual categories, barcodes and exact conversion tests |
| G58 | P1 | Warehouse allocation reconciliation | ACC, INV | T100–101 | Location totals equal existing balances |
| G59 | P1 | Quality control and physical eligibility | ACC, INV | T102–103 | Quarantine, FEFO, expiry and valuation evidence |
| G60 | P1 | Counts and stock alerts | INV, NOT | T104–105 | Recount, approval, dispute and alert tests |
| G61 | P1 | Clinical consumption | FIN, ACC, INV | T106 | Procedure revisions produce correct stock movements once |
| G62 | P1 | Purchasing and receiving | ACC, PUR | T107–112 | Complete purchasing cycle with no duplicate liability |
| G63 | P1 | Equipment maintenance | EQU, ACC | T113–115 | Operational history and fixed-asset reconciliation |
| G64 | P2 | Secure future Dental Shop integration | PUR, SHOP | T116 | Synthetic contract tests and patient-data exclusion |

#### G65–G72 — Additional final-review discoveries

| Gap | Priority | Descriptive name | Files | Dependencies/tasks | Acceptance and closure evidence |
|---|---|---|---|---|---|
| G65 | P0 | Shared development infrastructure contamination | TEST, RED, DB | T117 | Dedicated isolated cluster and Redis evidence with existing services unchanged |
| G66 | P0 | Tenant export, retention and deletion coverage | LIFE, DB | T118 | Every new tenant model classified and architecture tests passing |
| G67 | P1 | Background polling extending idle sessions | AUTH, NOT, WIN | T119 | Existing idle timeout upheld with tray polling enabled |
| G68 | P0 | Restored or stale installation policy replay | CTRL, SEC | T120 | Old snapshot, stale revision and replacement-host rejection tests |
| G69 | P0 | Queue collisions and incomplete operational registration | RED, RUN | T121 | Independent queue namespace and complete scheduler monitoring |
| G70 | P0 | Legacy stock opening and full-accounting activation | ACC, INV | T122 | Quantity and valuation parity with zero duplicate recognition |
| G71 | P1 | Quantity precision and rejected pre-bill goods | ACC, INV, PUR | T123 | Unsupported precision refused and rejected goods reconciled without fabricated bills |
| G72 | P0 | Master-plan decomposition and evidence completeness | GOV, TEST | T124 | Downstream coverage map and acceptance evidence register |

### Gap register summary

| Priority | Count |
|---|---:|
| P0 | 28 |
| P1 | 39 |
| P2 | 5 |
| **Total** | **72** |

These priorities apply to dependent implementation stages. A P0 inventory decision does not block the isolated Windows proof.

---

# Part XI — Implementation task register

## 27. Task accounting

| Category | Count |
|---|---:|
| Registered identifiers T001–T124 | 124 |
| Parent coordination task T032 | 1 |
| Executable task identifiers | 123 |
| Active transformation tasks | 114 |
| Conditional desktop tasks | 3 |
| Future synchronization and remote-access tasks | 6 |

The task mapping has been checked for complete numerical coverage. Every registered identifier appears in the master gap mapping.

## 28. Consolidated task register

### Workstream A — Governance and specification

| ID | Task |
|---|---|
| T001 | Pin repository revisions and preserve existing work |
| T002 | Consolidate approved requirements and existing references |
| T003 | Maintain architecture, dependency and worker inventory |
| T004 | Record architecture, commercial and regulatory decisions |
| T005 | Perform constitution and cross-artifact consistency review |
| T124 | Establish downstream specification mapping and evidence tracking |

**Dependency:** Final master-plan approval.

**Exit:** Approved traceability and safe proof specification.

### Workstream B — Windows local proof

| ID | Task |
|---|---|
| T117 | Establish strict isolation from existing databases and Redis |
| T006 | Prepare disposable infrastructure and synthetic fixtures |
| T007 | Verify production build provenance and runtime dependencies |
| T008 | Provision PostgreSQL roles, migrations, Redis and storage |
| T009 | Start existing production API, workers and React assets |
| T010 | Verify local authentication and independent clients |
| T011 | Verify patient, appointment, encounter and dental workflows |
| T012 | Verify invoices, payments, accounting, audit and documents |
| T013 | Verify WAN loss, client closure and service restart |
| T014 | Record backend and doctor-facing performance baselines |
| T015 | Publish feasibility evidence, blockers and exact source diff |

**Dependencies:** Workstream A.

**Exit:** Verified local application feasibility with zero existing source changes as the initial target.

### Workstream C — Runtime and compatibility

| ID | Task |
|---|---|
| T016 | Introduce proven deployment configuration adaptations |
| T017 | Separate deployment-specific routes and capabilities |
| T018 | Assign local and cloud worker ownership |
| T019 | Implement local readiness and recovery diagnostics |
| T020 | Verify unchanged cloud behavior |
| T061 | Establish supported Windows builds and editions |
| T062 | Qualify Intel and AMD x64 runtime distribution |
| T063 | Qualify ARM64 native and emulated combinations |
| T064 | Resolve Redis production and redistribution feasibility |
| T118 | Extend tenant lifecycle and export classification |
| T121 | Verify queue isolation, registration and recovery ownership |

**Dependencies:** Workstream B. Compatibility research may proceed independently after approval.

### Workstream D — Licensing and commercial foundations

| ID | Task |
|---|---|
| T031 | Implement installation identity and registration |
| T032 | Coordinate centralized Super Admin delivery through T083–T091 |
| T033 | Implement signed offline entitlement verification |
| T034 | Implement approved continuity, revocation and recovery behavior |
| T035 | Verify license transitions and clinical-access preservation |
| T065 | Map commercial products to existing entitlement capabilities |
| T066 | Establish the approved module dependency graph |
| T067 | Implement permanent grant and version eligibility |
| T068 | Extend recurring software and independent service subscriptions |
| T069 | Implement idempotent commercial fulfillment |
| T070 | Verify grandfathering, refunds, cancellation and reactivation |
| T120 | Implement policy revision and installation replacement protection |

**Dependencies:** Workstream C and applicable owner decisions.

### Workstream E — Data protection and recovery

| ID | Task |
|---|---|
| T036 | Establish consistent database and attachment recovery manifests |
| T037 | Implement encrypted resumable cloud transfer |
| T038 | Implement protected encryption and recovery-key management |
| T039 | Implement authorized clean-host restoration |
| T040 | Execute clinical and financial recovery rehearsals |
| T071 | Implement mandatory local backup and independent export |
| T072 | Implement cloud backup enrollment, quota and service policy |
| T073 | Verify ransomware resilience and resource throttling |

**Dependencies:** Workstream C. Managed cloud service enrollment additionally depends on Workstream D.

### Workstream F — Windows distribution

| ID | Task |
|---|---|
| T023 | Qualify authentication, printing and file handling |
| T024 | Qualify Arabic, RTL, PDFs, Excel, WebGL and peripherals |
| T026 | Package approved Windows runtime components |
| T027 | Package Node.js, Prisma and compiled application resources |
| T028 | Implement Windows service supervision |
| T029 | Implement signed installation, trusted HTTPS and pairing |
| T030 | Implement updates, repair, uninstall and rollback |
| T074 | Qualify Windows Home, Pro, Enterprise and applicable Education |
| T075 | Test sleep, restart, power, antivirus and disk conditions |
| T076 | Compare installed browser and native desktop approaches |

**Dependencies:** Workstreams B and C. Release qualification additionally depends on E and J.

### Workstream G — Integration and release qualification

| ID | Task |
|---|---|
| T041 | Implement durable external operation tracking |
| T042 | Qualify messaging, consent and webhook reconciliation |
| T043 | Qualify e-invoice continuity and reporting |
| T045 | Verify duplicate prevention and uncertain-outcome recovery |
| T046 | Execute authentication, authorization and tenant isolation checks |
| T047 | Complete measured performance qualification |
| T048 | Execute controlled failure and recovery testing |
| T049 | Complete bilingual and native compatibility verification |
| T050 | Complete existing cloud regression testing |
| T051 | Publish supported hardware and measured capacity |
| T052 | Produce installation, maintenance and support runbooks |
| T053 | Rehearse controlled authority transfer |
| T054 | Conduct separately authorized pilot qualification |
| T055 | Produce release acceptance and readiness evidence |

Each independently delivered extension must repeat the applicable qualification tasks.

### Workstream H — Scalable clinic management

| ID | Task |
|---|---|
| T077 | Audit and specify progressive clinic growth |
| T078 | Extend branch, organization and membership management |
| T079 | Implement optional branch specialty assignment |
| T080 | Implement optional department management |
| T081 | Implement adaptive owner management dashboard |
| T082 | Qualify consolidated reporting and organization isolation |

### Workstream I — Centralized Super Admin

| ID | Task |
|---|---|
| T083 | Manage commercial capabilities, grants and dependency configurations |
| T084 | Extend unified customer profiles and independent states |
| T085 | Implement installation and operational health monitoring |
| T086 | Implement signed administrative policy delivery |
| T087 | Implement software release management |
| T088 | Implement authorized support tickets and diagnostics |
| T089 | Extend product revenue and service cost reporting |
| T090 | Extend platform permissions and audit controls |
| T091 | Complete centralized administration acceptance |

### Workstream J — Windows notifications

| ID | Task |
|---|---|
| T092 | Audit notification events, preferences and delivery behavior |
| T093 | Qualify Windows-native notification APIs |
| T094 | Implement minimized and optional tray operation |
| T095 | Extend notification administration and user preferences |
| T096 | Implement secure activation, deduplication and missed-event recovery |
| T097 | Verify offline delivery, privacy and performance |
| T119 | Preserve idle-session expiration during background polling |

### Workstream K — Inventory and quality control

| ID | Task |
|---|---|
| T098 | Separate inventory capability from full accounting access |
| T099 | Extend universal item catalog, units and barcodes |
| T100 | Implement warehouses and storage locations |
| T101 | Implement physical allocations and reconciliation |
| T102 | Implement receiving inspection and quarantine |
| T103 | Implement FEFO and expiration eligibility |
| T104 | Implement counts, recounts, disputes and adjustments |
| T105 | Implement stock notifications |
| T106 | Implement clinical consumption and corrections |
| T122 | Qualify legacy stock migration and accounting cutover |

### Workstream L — Procurement

| ID | Task |
|---|---|
| T107 | Extend supplier management and purchasing permissions |
| T108 | Implement purchasing requests and quote comparison |
| T109 | Implement versioned purchase orders and approvals |
| T110 | Implement partial receiving and inspection references |
| T111 | Implement supplier invoice reconciliation and landed-cost evidence |
| T112 | Verify cancellations, returns and financial consistency |
| T123 | Qualify exact quantity conversion and rejected pre-bill goods |

### Workstream M — Equipment and integration preparation

| ID | Task |
|---|---|
| T113 | Extend equipment profiles and fixed-asset linkage |
| T114 | Implement maintenance, assignment and availability |
| T115 | Verify financial and operational equipment separation |
| T116 | Specify and contract-test the future Dental Shop interface with synthetic fixtures |

### Conditional and deferred work

| ID | Task | Classification |
|---|---|---|
| T021 | Minimal Tauri shell implementation | Conditional |
| T022 | Tauri-specific secure integration | Conditional |
| T025 | Electron fallback qualification | Conditional |
| T044 | Selective transactional event synchronization | Future |
| T056 | Remote-access use-case specification | Future |
| T057 | Approved secure remote gateway | Future |
| T058 | Cross-site reporting projections | Future |
| T059 | Multi-site ownership and conflict policies | Future |
| T060 | Multi-site reconciliation and qualification | Future |

Other future platforms and replacement technologies remain requirement-register entries until separately approved for detailed task decomposition.

---

# Part XII — Dependencies and scheduling

## 29. Master dependency graph

```mermaid
flowchart TD
    REVIEW["Owner approves Master Plan"]
    A["A Governance and downstream specifications"]
    B["B Local Windows production proof"]
    C["C Runtime and Windows compatibility"]

    REVIEW --> A --> B --> C

    C --> D["D Modular licensing"]
    C --> E["E Recovery foundation"]
    C --> F["F Windows distribution"]
    C --> H["H Clinic growth"]
    B --> J["J Windows notifications"]

    D --> I["I Central Super Admin"]
    H --> I
    E --> I
    J --> F
    E --> F

    D --> K["K Inventory and quality control"]
    H --> K
    K --> L["L Procurement"]
    K --> M["M Equipment and integration preparation"]

    D --> G["G Commercial release qualification"]
    E --> G
    F --> G
    H --> G
    I --> G
    J --> G

    K --> EXT["Independent extension qualification"]
    L --> EXT
    M --> EXT

    G --> PILOT["Authorized commercial pilot"]
    EXT --> ADDON["Qualified optional module releases"]
```

### Execution rules

- Workstream B must begin with the existing production application.
- Commercial price decisions do not block Workstream B.
- Inventory and procurement do not block Workstream B.
- Optional desktop-shell selection does not block Workstream B.
- Native Redis commercial approval is required before commercial packaging.
- Mandatory local backup can progress independently of cloud backup pricing.
- Clinical and financial changes require applicable independent acceptance.
- No real customer migration occurs before recovery qualification.
- A local commercial release may proceed without unfinished independent extensions if those optional products are unavailable for sale and existing customer functionality remains preserved.

---

## 30. Engineering estimates

| Workstream | Executable tasks | Person-weeks |
|---|---:|---:|
| A — Governance and specifications | 6 | 2–3 |
| B — Local Windows proof | 11 | 4–8 |
| C — Runtime and compatibility | 11 | 7–13 |
| D — Licensing and commerce | 11 | 11–19 |
| E — Data protection | 8 | 8–14 |
| F — Windows distribution | 10 | 10–17 |
| G — Qualification and pilot readiness | 14 | 9–16 |
| H — Clinic growth | 6 | 6–10 |
| I — Super Admin | 9 | 10–17 |
| J — Windows notifications | 7 | 6–10 |
| K — Inventory and QC | 10 | 15–25 |
| L — Procurement | 7 | 8–14 |
| M — Equipment and future contract preparation | 4 | 4–7 |
| **Active master plan** | **114** | **100–173** |

### Delivery grouping

| Delivery group | Tasks | Estimated effort |
|---|---:|---:|
| Governance and Windows local foundation | 28 | 13–24 person-weeks |
| Commercial product and operational readiness | 65 | 60–103 person-weeks |
| Independent inventory, procurement and equipment extensions | 21 | 27–46 person-weeks |
| **Total active scope** | **114** | **100–173 person-weeks** |

Conditional desktop implementation adds an estimated 3–6 person-weeks if required.

The original future synchronization and remote-access tasks retain a preliminary 12–24 person-week estimate.

Additional operating systems, native mobile applications and live marketplace implementation have no reliable estimates yet and are excluded from these totals.

### Estimation assumptions

- Existing application and financial implementation remain reusable.
- No major framework or database replacement.
- Existing business rules remain authoritative.
- Compatible native infrastructure can be licensed and distributed.
- Testing uses disposable infrastructure.
- Commercial decisions are available when corresponding work begins.
- Vendor negotiation, hardware procurement and regulatory review lead times are separate.

Re-estimation is mandatory after T015, T064, T066 and T098.

---

# Part XIII — Acceptance and verification strategy

## 31. First implementation milestone

**Milestone M1 — Isolated Windows local production proof**

This milestone is defined for execution after master-plan approval and downstream governance.

### Required setup

- Fresh disposable PostgreSQL cluster.
- Independent Redis infrastructure.
- Dedicated temporary application configuration and uploads.
- Synthetic clinic data.
- Verified production builds.
- Existing migration history and role provisioning.
- Controlled local HTTPS.
- Restricted outbound network access.
- Independent authenticated clients.
- No existing development database changes.

The current shared machine already has active PostgreSQL and Redis test services. Preserve them.

Do not overwrite existing `.env` files, redirect existing service endpoints or reset current databases.

### Proof acceptance register

| ID | Scenario | Required evidence |
|---|---|---|
| POC-001 | API and worker startup | Ready services and startup logs |
| POC-002 | Owner authentication and MFA | Valid local session |
| POC-003 | Independent staff sessions | Separate authenticated contexts |
| POC-004 | Patient registration and search | Persisted synthetic record |
| POC-005 | Appointment creation | Valid scheduled appointment |
| POC-006 | Check-in and waiting room | Correct state transition |
| POC-007 | Encounter creation | Authorized visit |
| POC-008 | Dental chart changes | Persisted clinical chart |
| POC-009 | Treatment and completion | Correct clinical transitions |
| POC-010 | Invoice creation and issue | Correct numbering and amounts |
| POC-011 | Payment and receipt | Correct balance and custody evidence |
| POC-012 | Accounting recovery | Existing source event posted once |
| POC-013 | Document upload and retrieval | File hash parity |
| POC-014 | Audit persistence | Attributable audit record |
| POC-015 | Concurrent staff activity | Shared consistent committed state |
| POC-016 | Unauthorized access | Expected refusal |
| POC-017 | WAN isolation | Essential workflows operational |
| POC-018 | Client termination | Host tasks continue |
| POC-019 | API and worker restart | Operational recovery |
| POC-020 | Financial reconciliation | Zero duplicate posting |
| POC-021 | PostgreSQL restart | Confirmed writes preserved |
| POC-022 | Redis restart | Defined session and queue recovery |
| POC-023 | Local backup feasibility | Consistent recoverable sample |
| POC-024 | Performance baseline | Measured API and applicable UI results |

### Source modification policy

The initial proof targets zero existing source modifications.

For each demonstrated blocker, capture:

| Field | Required evidence |
|---|---|
| Change ID | Unique identifier |
| Requirement | Parent requirement and gap |
| Reproduction | Exact failing condition |
| Failure | Sanitized evidence |
| Configuration alternatives | Attempted result |
| Packaging alternatives | Attempted result |
| Smallest patch | Proposed technical correction |
| Affected files | Exact paths |
| Tests | Regression and compatibility |
| Rollback | Reversible procedure |
| Final result | Verified acceptance evidence |

No broad refactoring is authorized merely because an infrastructure improvement appears desirable.

---

## 32. Product acceptance suites

### Organization and administration

| Suite | Acceptance requirement |
|---|---|
| SCALE-01 | Solo practitioner grows into a multi-user clinic without data loss |
| SCALE-02 | New branches and specialties preserve historical behavior |
| SCALE-03 | Independent organizations remain isolated |
| SCALE-04 | Consolidated reports respect branch access |
| ADMIN-01 | Customer profile contains independently managed statuses |
| ADMIN-02 | Offline administrative changes remain pending |
| ADMIN-03 | Duplicate and stale policies cannot overwrite newer state |
| ADMIN-04 | Ordinary platform administration cannot expose medical data |
| ADMIN-05 | All privileged operations create attributable audit evidence |
| ADMIN-06 | Support access is consented, restricted and terminable |

### Commercial

| Suite | Acceptance requirement |
|---|---|
| COMM-01 | Permanent and recurring grants coexist |
| COMM-02 | Promotional expiry preserves purchased rights |
| COMM-03 | Invalid module dependencies are refused |
| COMM-04 | Inventory operates without full accounting access |
| COMM-05 | Existing customers retain their agreements |
| COMM-06 | Repeated webhook delivery cannot duplicate fulfillment |
| COMM-07 | Downgrades preserve historical and required operations |
| COMM-08 | License refresh failure does not prevent essential access |
| COMM-09 | Backup cancellation does not delete local data |

### Notifications

| Suite | Acceptance requirement |
|---|---|
| NOTIFY-01 | Minimized Windows delivery |
| NOTIFY-02 | Optional tray operation |
| NOTIFY-03 | Fully terminated application preserves pending messages |
| NOTIFY-04 | Read and unread state reconciliation |
| NOTIFY-05 | User and organization switching clears previous context |
| NOTIFY-06 | No sensitive native notification content |
| NOTIFY-07 | Local delivery continues during WAN loss |
| NOTIFY-08 | Polling does not extend idle sessions |

### Inventory and purchasing

| Suite | Acceptance requirement |
|---|---|
| INV-01 | Location allocations reconcile to branch balances |
| INV-02 | Partial receipt and inspection |
| INV-03 | Quarantined stock cannot be consumed |
| INV-04 | FEFO and financial FIFO remain independently correct |
| INV-05 | Moving-average valuation remains consistent |
| INV-06 | Concurrent usage cannot double-issue stock |
| INV-07 | Recount and approved adjustments preserve evidence |
| INV-08 | Encounter reopening does not duplicate consumption |
| INV-09 | Full accounting activation reconciles existing inventory |
| INV-10 | Unsupported quantity conversions cannot lose precision |
| PROC-01 | Approval binds to the exact purchase revision |
| PROC-02 | Partial delivery and supplier invoice variance handling |
| PROC-03 | Duplicate receipt prevention |
| PROC-04 | Rejected goods without supplier bills remain traceable |
| ASSET-01 | Maintenance history preserves asset accounting |
| SHOP-01 | External procurement contracts contain no patient information |
| SHOP-02 | External unavailability cannot block clinical work |

### Recovery and security

| Suite | Acceptance requirement |
|---|---|
| DR-01 | Complete replacement-host recovery |
| DR-02 | Corrupt backup rejected |
| DR-03 | Missing attachment detected |
| DR-04 | Cloud outage preserves local backups |
| DR-05 | Lost-key recovery follows approved custody process |
| DR-06 | Previous installation is fenced during replacement |
| DR-07 | Restored pending operations are reconciled |
| SEC-01 | Forced tenant RLS verified through application role |
| SEC-02 | Platform and clinic authentication realms remain isolated |
| SEC-03 | Branch, department and support permissions enforced |
| SEC-04 | Signed update and rollback protections verified |
| SEC-05 | New tenant models have export and retention coverage |

### Testing governance

Use the existing automated testing approach:

- Jest and Supertest.
- Vitest and React Testing Library.
- Database contract and migration tests.
- Existing financial reference fixtures.
- Feature 078 two-month accounting rehearsal.
- Windows VM automation.
- Native application automation where permitted.
- Export artifact verification.
- Controlled physical hardware qualification.

Preserve the current prohibition on browser testing rounds.

Existing API timings cannot substitute for actual visual-response measurements. Doctor-facing UI timing must use permitted instrumented or native qualification evidence.

---

# Part XIV — Decision and risk register

## 33. Owner decision register

The following decisions remain open. Their existence must not delay unrelated proof-of-concept work after approval.

| ID | Decision | Recommendation | Required before |
|---|---|---|---|
| OD-01 | Commercial core definition | Preserve essential clinical foundation | T066 |
| OD-02 | Final sellable module boundaries | Organization-level grants with explicit dependencies | T066 |
| OD-03 | Permanent version eligibility | Purchased version with separately defined upgrade rights | T067 |
| OD-04 | Permanent-license security maintenance | Explicit patch and support policy | T067 |
| OD-05 | Subscription grace duration | Configurable and tested before commercial activation | T034 |
| OD-06 | Post-expiry clinical writes | Preserve essential care under approved policy | T035 |
| OD-07 | Branch, device and installation pricing units | Configurable allowances | T068 |
| OD-08 | Prices, taxes and discounts | Owner-approved commercial schedules | Live billing |
| OD-09 | Proration and refunds | Explicit fulfillment and reconciliation rules | T069 |
| OD-10 | Customer grandfathering migration | Opt-in reviewed migration only | T070 |
| OD-11 | Backup quota and retention | Independent service policy | T072 |
| OD-12 | Backup cancellation retrieval window | Protected customer recovery rights | T072 |
| OD-13 | Recovery-key custody | Customer-controlled independent recovery mechanism | T038 |
| OD-14 | Initial regulatory jurisdiction | Saudi Arabia planning baseline | T054 |
| OD-15 | Windows servicing policy | Supported Windows releases and qualified ESU environments | T074 |
| OD-16 | Redis commercial vendor | Written redistribution and offline operation rights | T064 |
| OD-17 | ARM host fallback | ARM workstation accessing qualified x64 host if necessary | Support publication |
| OD-18 | Desktop technology | Choose through benchmark and compatibility evidence | T076 |
| OD-19 | Diagnostic support access | Explicit, temporary and auditable | T088 |
| OD-20 | Inventory standalone financial treatment | Shared book with explicit stock-only operational setup | T098 |
| OD-21 | Legacy inventory cutover | Reconciled opening and event treatment | T122 |
| OD-22 | Stock correction approvals | Independent approval by default | T104 |
| OD-23 | Solo-practitioner approval exception | Separate approved restricted workflow | T104 |
| OD-24 | Purchase-order approval rules | Versioned approval before external commitment | T109 |
| OD-25 | QC release authority | Explicit trained and authorized role | T102 |
| OD-26 | Landed-cost allocation | Approved accounting formula before automatic posting | T111 |
| OD-27 | Clinical consumption automation | Suggested usage with confirmed actual quantities | T106 |
| OD-28 | Pilot hardware and service levels | Measured acceptance thresholds | T051–055 |
| OD-29 | Future Dental Shop integration | Independent limited procurement contract | Live integration |
| OD-30 | Cross-organization reporting | Separate specification and privacy review | Any consolidation |
| OD-31 | Recovery activation authority | Local procedure on the recovered machine, recorded on the installation with the operator's name and reason (owner decision, 2026-12-17: chosen for the prototype over holding activation until WP-09; protects against accident, not against an insider, and the old host is retired by hand) | T039-01 |

No binding commercial policy is established by this register.

---

## 34. Principal risk register

| Risk | Severity | Mitigation | Gate |
|---|---|---|---|
| Data loss from host failure | Critical | Independent verified recovery and replacement rehearsal | DR-01 |
| Duplicate financial transactions | Critical | Existing transaction locks, idempotency and reconciliation | POC-020 |
| Unauthorized cross-clinic disclosure | Critical | RLS, scoped permissions and identity isolation | SEC-01 |
| Commercial changes blocking care | Critical | Independent entitlement and continuity policy | COMM-08 |
| Unsafe inventory-accounting separation | Critical | Shared stock foundation and activation reconciliation | INV-09 |
| Unknown external submission outcome | Critical | Durable operation state and explicit reconciliation | T045 |
| Restore reactivating obsolete policies | High | Installation identity and revision protection | T120 |
| Unencrypted attachment backups | Critical | Encrypted object capture and verified manifests | T036–040 |
| Redis commercial licensing | High | Vendor agreement and alternative qualification | T064 |
| ARM runtime incompatibility | High | End-to-end physical qualification | T063 |
| Windows dependency conflicts | High | Private runtime packaging and clean-machine tests | T026–030 |
| Background processing delaying doctors | High | Early benchmarks and resource throttling | T014, T047 |
| Native notification privacy leakage | High | Generic content and session cleanup | NOTIFY-06 |
| Unrestricted Super Admin access | Critical | Platform permissions and authorized support boundaries | ADMIN-04 |
| Regulatory e-invoice failure | Critical | Existing reporting safeguards and jurisdiction review | T043 |
| Tenant lifecycle omissions | High | Explicit model classification and architecture tests | T118 |
| Overly complex initial implementation | High | Independently approved downstream specifications | T124 |
| Shared test environment damage | Critical | Dedicated infrastructure and guard preservation | T117 |
| Uncontrolled operating costs | High | Vendor quotations and measured usage | T051 |
| Commercial customer rights regression | Critical | Grandfathering and contract comparison | T070 |

---

## 35. Expected operating cost model

No final prices should be published until infrastructure and workload measurements are available.

| Cost category | Local | Hybrid | Cloud |
|---|---|---|---|
| Clinic hardware | Customer | Customer | Client devices |
| Windows licensing | Applicable | Applicable | Applicable client devices |
| PostgreSQL distribution | Packaging and maintenance | Packaging and maintenance | Hosted infrastructure |
| Redis runtime | Distribution agreement | Distribution agreement | Existing hosting terms |
| Cloud compute | Limited control plane | Control plane | Full application |
| Backup storage | Customer-controlled | Recurring service | Existing managed storage |
| Backup bandwidth | Local only by default | Measured offsite transfer | Hosted infrastructure |
| Code signing | Shared product cost | Shared product cost | Applicable desktop distribution |
| Software distribution | Applicable | Applicable | Central deployment |
| Support | Installation and recovery | Installation and recovery | Existing hosted support |
| Messaging providers | Usage-dependent | Usage-dependent | Usage-dependent |

Calculate contribution margin using:

```text
Product revenue
+ Maintenance and support revenue
+ Backup and hosting revenue
− Runtime licensing
− Allocated infrastructure
− Backup storage and bandwidth
− Payment processing
− Customer support
− Release engineering
− Compliance and operational costs
```

Do not assume local deployment automatically lowers total customer servicing costs. Installation, recovery and Windows support may offset cloud compute savings.

---

# Part XV — Engineering governance and downstream decomposition

## 36. Governance review

The master plan must respect the nine constitutional principles.

| Principle | Master-plan assessment | Remaining requirement |
|---|---|---|
| I — MVP specification authority | Existing functionality preserved | Record approved commercial, inventory and machine-identity amendments |
| II — Roadmap discipline | Master-plan tasks and dependencies defined | Update `phases.md` after approval |
| III — Bilingual requirements | Mandatory across all new UI | Translation parity tests |
| IV — Design system | Existing shared components retained | Component compliance checks |
| V — API envelope | Existing envelopes retained | Contract and response tests |
| VI — Layered backend | Existing architectural boundaries retained | Repository-only database access and migration review |
| VII — Security | Existing authentication, authorization and audit preserved | Machine authentication governance and security tests |
| VIII — Multi-tenancy | Organization and branch isolation retained | New-table classification and RLS tests |
| IX — Acceptance tests | Acceptance strategy and register defined | Executed test evidence |

### 36.1 Governance contradictions resolved

| Issue | Resolution |
|---|---|
| Earlier instruction to begin implementation immediately | Latest owner instruction pauses implementation for master-plan review |
| Original single-feature implementation expectation | Feature 079 becomes the governing master plan |
| Existing direct-implementation owner conventions | Use requested Spec Kit planning conventions for subsequent governed specifications |
| Existing inventory coupled to accounting | Preserve shared financial implementation with independent capability access |
| Commercial subscription expiration versus patient access | Separate commercial continuity from tenant deletion and suspension |
| Existing browser polling versus native delivery | Preserve backend polling and add qualified native support |
| Required backup versus optional cloud service | Mandatory local recovery with separately purchased offsite backup |
| Central administration versus medical confidentiality | Restrict ordinary administration to approved operational metadata |
| Existing customer plans versus modular sales | Grandfather existing rights |

### 36.2 Consistency review results

A read-only in-memory task and gap coverage check was performed during this review.

| Check | Result |
|---|---|
| Original G01–G40 identifiers preserved | Passed |
| G41–G64 maintained | Passed |
| New G65–G72 uniquely assigned | Passed |
| T001–T124 identifiers referenced | Passed |
| Executable task duplication | None identified |
| Missing task-to-gap associations | Three identified and corrected |
| Active executable task count | 114 |
| Conditional and deferred executable tasks | 9 |
| Coordination tasks | 1 |
| Estimated effort arithmetic | Verified |
| Full on-disk Spec Kit analysis | Pending |

The formal `speckit-analyze` skill requires actual `spec.md`, `plan.md` and `tasks.md` artifacts for the selected feature.

The repository currently contains no Feature 079 directory, and its active feature context still points to Feature 078.

Consequently, formal Spec Kit artifact validation cannot honestly be marked as passed. It remains mandatory after the master plan is approved and materialized.

---

## 37. Authoritative documentation structure

After approval, retain one master-plan location.

```text
specs/079-hybrid-local-first/
├── executive-summary.md
├── spec.md
├── plan.md
├── tasks.md
├── research.md
├── data-model.md
├── quickstart.md
├── repository-audit.md
├── architecture-decision-record.md
├── requirement-register.md
├── gap-register.md
├── decision-register.md
├── dependency-inventory.md
├── feature-impact-matrix.md
├── security-and-compliance.md
├── performance-benchmark-plan.md
├── installation-and-update-plan.md
├── backup-and-recovery.md
├── testing-and-acceptance-plan.md
├── risks-and-open-decisions.md
├── roadmap.md
├── traceability-matrix.md
├── contracts/
│   ├── deployment.md
│   ├── licensing.md
│   ├── commercial-catalog.md
│   ├── platform-administration.md
│   ├── installation-policy.md
│   ├── organization-management.md
│   ├── notifications.md
│   ├── inventory.md
│   ├── procurement.md
│   ├── equipment.md
│   └── dental-shop-future.md
└── evidence/
    ├── windows/
    ├── local-poc/
    ├── security/
    ├── financial/
    ├── notifications/
    ├── inventory/
    ├── performance/
    └── recovery/
```

The master specification owns the requirements. Individual documents contain detailed supporting evidence and reference the authoritative identifiers.

Existing feature specifications remain authoritative for their original functionality.

The original architecture proposal and Windows-first amendment remain preserved as owner source documents.

---

## 38. Downstream specification strategy

After owner approval, each independently manageable delivery receives a separately numbered specification using the next available repository identifier at creation time.

The following are provisional work packages. They do not reserve new feature numbers or authorize implementation.

| Package | Objective | Primary master tasks |
|---|---|---|
| WP-01 | Isolated Windows production proof | T006–015, T117 |
| WP-02 | Local deployment configuration and job ownership | T016–020, T121 |
| WP-03 | Windows runtime and architecture qualification | T061–064 |
| WP-04 | Local identity, HTTPS and device enrollment | T029, T031, T046 |
| WP-05 | Mandatory local backup and recovery | T036, T038–040, T071 |
| WP-06 | Signed Windows installation and updates | T026–030, T074–075 |
| WP-07 | Commercial catalog and permanent rights | T065–070 |
| WP-08 | Offline licensing and policy exchange | T033–035, T086, T120 |
| WP-09 | Customer profiles and Super Admin controls | T083–085, T090–091 |
| WP-10 | Commercial reporting, support and releases | T087–089 |
| WP-11 | Optional encrypted cloud backups | T037, T072–073 |
| WP-12 | Organization growth and specialty management | T077–080 |
| WP-13 | Adaptive owner dashboards | T081–082 |
| WP-14 | Windows-native notifications | T092–097, T119 |
| WP-15 | Inventory commercial separation | T098, T122 |
| WP-16 | Catalog, warehouses and lot management | T099–103 |
| WP-17 | Stock counting, alerts and clinical consumption | T104–106 |
| WP-18 | Purchasing, supplier orders and receiving | T107–112, T123 |
| WP-19 | Equipment management | T113–115 |
| WP-20 | Future procurement contract preparation | T116 |
| WP-21 | Integration, security and performance hardening | T041–043, T045–050 |
| WP-22 | Migration rehearsal and commercial pilot | T051–055 |

Shared tasks must have one primary implementation owner. Other packages consume their acceptance evidence instead of duplicating work.

In particular, T029 belongs to installation with enrollment requirements supplied by WP-04. T046 belongs to security hardening with earlier authentication qualification supplied by WP-04.

Master governance tasks, conditional desktop work and lifecycle checks remain cross-cutting responsibilities.

---

## 39. Mandatory downstream specification template

Each smaller specification must contain:

1. **Objective and boundaries**
   - Business value.
   - Master requirement and gap references.
   - Included and excluded operations.

2. **Existing implementation**
   - Reusable files.
   - Existing contracts.
   - Existing business invariants.

3. **Required changes**
   - New functionality.
   - Existing modifications.
   - Source-change justification.

4. **Architecture and dependencies**
   - Upstream work packages.
   - API and data contracts.
   - Database migration requirements.
   - Compatibility requirements.

5. **Task register**
   - Unique local task IDs.
   - Parent master task IDs.
   - Execution order.
   - Parallel work opportunities.

6. **Acceptance**
   - Functional scenarios.
   - Permission and security tests.
   - Financial and clinical regressions.
   - Performance budgets.
   - Failure cases.

7. **Rollout and rollback**
   - Activation conditions.
   - Data protection.
   - Recovery procedure.
   - Known limitations.

8. **Progress evidence**
   - Implementation revision.
   - Environment.
   - Automated test results.
   - Benchmark artifacts.
   - Review decision.
   - Remaining defects.

### Traceability structure

```mermaid
flowchart TD
    M["Master-plan requirement"]
    G["Gap identifier"]
    T["Master task"]
    W["Downstream specification"]
    L["Implementation task"]
    TEST["Acceptance test"]
    E["Verification evidence"]
    A["Accepted capability"]

    M --> G --> T --> W --> L --> TEST --> E --> A
```

Example:

| Traceability field | Example |
|---|---|
| Master requirement | FR-057 |
| Gap | G56 |
| Master task | T098 |
| Work package | WP-15 |
| Existing source | Accounting stock service |
| Acceptance | COMM-04 |
| Additional regression | INV-09 |
| Evidence | Stock-only activation and accounting reconciliation report |
| Current state | Planned |

---

## 40. Completion and progress tracking

### Approved status model

| Status | Meaning |
|---|---|
| Proposed | Requirement recorded for review |
| Approved | Owner accepts intended scope |
| Specified | Downstream requirements and contracts prepared |
| Ready | Dependencies and governance satisfied |
| In progress | Implementation underway |
| Implemented | Code exists |
| Verification pending | Required acceptance evidence outstanding |
| Verified | Required automated and qualification evidence passes |
| Accepted | Applicable release or owner acceptance recorded |
| Blocked | Explicit dependency or decision prevents progress |
| Deferred | Preserved future work |
| Superseded | Replaced by an approved linked requirement |

### Definition of done

A capability can be marked complete only when:

- Its approved requirements are implemented.
- Applicable automated tests pass.
- Existing customer behavior is preserved.
- Security and permission tests pass.
- Financial and clinical invariants hold.
- Applicable performance targets are measured.
- Required recovery and rollback procedures are verified.
- Documentation reflects the implementation.
- Known material issues are resolved or explicitly accepted.
- Evidence is attached to its traceability record.

Code implementation alone does not establish completion.

---

# Part XVI — Final owner review

## 41. Recommended approval boundaries

### Approve as the product direction

- Windows-first local, hybrid and hosted deployment.
- One authoritative clinic host.
- Maximum existing-code reuse.
- Mandatory doctor-facing performance qualification.
- Modular licenses and commercial rights.
- Centralized Super Admin expansion.
- Adaptive clinic-owner management.
- Windows-native notifications.
- Mandatory local protection and optional encrypted offsite backup.
- Universal inventory and procurement using existing financial infrastructure.
- Equipment management.
- Secure future Dental Shop integration.
- Evidence-based implementation and release gates.

### Retain as conditional decisions

- Final desktop framework.
- Exact native Redis distribution.
- ARM64 host support outcome.
- Required Windows servicing editions.
- Permanent-license maintenance terms.
- Commercial pricing and discount rules.
- Clinical continuity during commercial expiration.
- Inventory accounting cutover policy.
- Purchasing approval thresholds.
- Regulatory and recovery-key policies.

### Preserve for future implementation

- Independent writable multi-site operation.
- Live cloud synchronization.
- Remote clinical access.
- Cross-organization financial consolidation.
- Full Dental Shop commercial integration.
- macOS and Linux implementations.
- Native mobile applications.
- Additional unsupported clinical specialties.
- Infrastructure replacement justified by future evidence.

---

## 42. Final review report

| Deliverable | Status |
|---|---|
| Revision 2 architecture preserved | Included |
| Three subsequent owner extensions integrated | Included |
| Existing Clinic System assessment | Reviewed |
| Dental Shop F06/F07 implementation review | Reviewed |
| Requirements register | 83 requirements |
| Governing principles | 15 |
| Gap register | 72 gaps |
| Decision register | 30 owner decisions |
| Master task register | 124 identifiers |
| Active executable tasks | 114 |
| Conditional and deferred executable tasks | 9 |
| Proposed downstream work packages | 22 |
| Initial proof acceptance scenarios | 24 |
| Existing source modifications | 0 |
| Existing database modifications | 0 |
| Production environments modified | 0 |
| Planning documents written to disk | 0 |
| Formal Spec Kit artifact analysis | Pending |
| Implementation started | No |
| Production performance claims | None |
| Deployment, merge or push | None |

### Final architectural recommendation

**GO for owner review and approval of the consolidated Product Transformation Master Plan.**

**NO-GO for production deployment or commercial activation until the applicable acceptance gates pass.**

The recommended first approved delivery remains the isolated Windows local production proof. Its purpose is to establish how much of the existing application operates unchanged, identify genuine technical blockers and measure actual doctor-facing responsiveness.

The expanded commercial, administration, inventory and procurement requirements remain protected within the master plan regardless of their eventual implementation order.

Implementation is intentionally paused at this owner-review boundary.
