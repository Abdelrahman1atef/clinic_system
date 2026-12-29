# WP-04 | Installation identity and registration (T031)

Draft downstream specification, 2026-12-26. Written against `97a31e64`. The [frozen master](../../master-plan-r3.md) §§8, 26, 28–33 and 38–40, the [central register](../../progress-register.md) and the [package prompt](../../agent-prompts/WP-04-local-identity-and-enrollment.md) govern this package. This file is the §39 template filled for WP-04's T031 only; T132 (hardware recovery and transfer) is the package's other task and is not covered here.

## 1. Purpose and value

**Business value.** A clinic installs the product on a machine it owns, and the licence that decides what that clinic may use has to be checked without a network - that is G12, offline entitlement continuity. A licence cannot be checked against a machine nobody can name. T031 gives the installation an identity the product can recognise: one value minted at install, carried through backup and restore, and presented when the installation registers, so that "this clinic, this host, this version, this licence" is a statement the system can verify rather than a claim it accepts.

The failure this prevents is a licence that is not bound to anything: copied to a second machine and used twice, restored onto hardware that never had it, or silently replaced so that the old host and the new one both believe they are licensed.

**Master trace.** Task T031, "Implement installation identity and registration". Package WP-04. Direct prerequisite T020 (hosted/local profile selection, code-complete; its OPS-10 walk is open and recorded as a blocker in the register rather than a prerequisite met). Gate G12 (offline entitlement continuity, P0). Suite OPS-05 ("Clean installation, pairing, HTTPS, service recovery and fault matrix by supported edition", `master-plan-r3.md:2957`). Requirements: FR-022 is platform authorization and belongs to WP-09; T031's own requirement is the identity half of G12 - an installation that can be named, registered and recognised offline. Decisions reviewed: **OD-42 (machine authentication governance) is T031's own open decision** (`master-plan-r3.md:3066`: "Resolve constitution and MVP treatment before machine credentials or control routes"), and OD-33 (`:3057`, transfer, resale and hardware recovery) belongs to T132 but constrains what T031's identity must be able to prove later.

## 2. What exists on master, read at `97a31e64`

The audit, path by path. Every "confirmed" below was read from the file at that revision; every "missing" says how it was checked.

### 2.1 An installation already has an *id*, and it is a queue namespace, not an identity

- **Confirmed:** `INSTALLATION_ID` is an environment value (`server/src/config/env.ts:311`), and `installationId` (`:584-600`) is what reads it: it must match `/^[a-z0-9][a-z0-9-]{0,31}$/`, it is **required** when `DEPLOYMENT_PROFILE=local` (the error tells the operator to add it or run `deploy/local/start.sh`, which generates one), and where it is unset it resolves to `env.NODE_ENV`. The comment states its purpose: the queue namespace, so two installations sharing one Redis cannot take each other's jobs.
- **Confirmed:** its three readers are all queue or recovery plumbing - `server/src/cli/queue-namespace-drain.ts:28,71` (drain from one namespace to another), `server/src/recovery/config.ts:53,163` (read from the environment into the recovery configuration) and `server/src/cli/verify-restore.ts:39-40,105-107` (print "this recovery point was written by installation X").
- **Confirmed:** the value is a string an operator writes or a script generates. Nothing signs it, nothing attests it, and nothing on the platform side has ever seen it.

### 2.2 The installation has one row of state, and it is about recovery, not identity

- **Confirmed:** `InstallationState` (`server/prisma/schema.prisma:4877-4897`) is the only installation-scoped record: one row keyed `installation`, `mode` (`live` or `recovered`), `armed_at`, `session_epoch`, `operator`, `reason`, `activated_at`, `activated_by`, `activation_reason`. It has no tenant column and no RLS policy because it is a fact about the installation rather than about an organisation, and it travels in the dump so a restored copy carries the state it was taken in (T039-01, WP-05).
- **Missing, and checked how:** the row holds no identifier the platform could recognise, no key material and no registration state. `grep -n "installation" server/prisma/schema.prisma` returns this model and the WP-05 custody model only; there is no `Installation`, `InstallationKey` or `HostRegistration` model anywhere in the schema.

### 2.3 "Host" on master means an address, not a machine

- **Confirmed:** the only host directory is `server/src/modules/platform-lifecycle/platform-lifecycle.hosts.repository.ts` (T034), which resolves an incoming address - slug, former slug or custom domain - to an organisation (`findBySlug`, `findByActiveDomain`, `slugInUse`, `domainOwner`). It is a DNS-shaped question asked before anyone signs in, and it answers with an organisation, never with a machine.
- **Consequence:** T085's "host registration, devices, connectivity" (WP-09) has nothing to register against today. T031 is where the thing it registers is created.

### 2.4 There is no registration path at all

- **Missing, and checked how:** no platform route takes an installation, and no clinic route mints one. The platform registry (`server/src/modules/platform-audit/platform-audit.registry.ts`) lists every platform route; none of them names an installation. `grep -rn "installation" server/src` finds the five files in 2.1-2.2 and no other.

### 2.5 The installer and the desktop shell do not mint one

- **Missing, and checked how:** the native stack (`deploy/windows/native/native-stack.ps1`) and the Electron shell (`desktop/src/`) contain no installation identifier; the only generation path that exists is `deploy/local/start.sh` for the Linux development stack, which is not the delivery path a clinic uses.

## 3. What T031 adds

1. **One identity, minted once.** A generated identifier and a key pair, created at install on the machine that will host the clinic, stored where the application role can read it and no other role can, and written into the backup manifest beside the queue id the manifest already records (WP-05 T036-01). Restoring a copy restores the identity with it, which is what makes "the same installation, restored" a different statement from "a new installation".

2. **A registration the platform records.** The installation presents its identity, its organisation and its version to the platform once, and the platform records the registration: which installation, which clinic, when, from where, and what it presented. The record is the thing a later transfer (T132) has to supersede, and the thing T085 reads.

3. **A recognisable answer offline.** Verification of a licence must work with no network (G12), so the identity has to be checkable locally: the key that signs an entitlement is paired with a key the installation holds, and a licence minted for one installation does not verify on another. T031 provides the identity and the local verification primitive; the signed entitlement itself is T033 (WP-08) and is not built here.

4. **A decision recorded, not assumed.** OD-42 asks whether the product treats a machine as an authenticating principal at all. T031 records the answer it is built on and, if the owner has not answered, states exactly what is blocked until he does (§5).

## 4. What T031 deliberately does not do

- **No control routes.** OD-42 names "machine credentials or control routes" together. T031 mints credentials for an installation to identify itself; it adds no route by which the platform commands a clinic's machine, and none may be added under this task.
- **No transfer, resale or replacement.** OD-33 and T132 own the proofs, limits, fencing, fees and disputes. T031's identity must be able to carry a transfer later (a registration that can be superseded, a key that can be retired), and it implements none of it.
- **No entitlement verification.** T033 (WP-08) implements signed offline entitlement verification and depends on T031, T070 and T133. This document defines the identity T033 will verify against, not the verification.
- **No pairing.** The second machine joins through the host's certificate and a pairing code (WP-06's half of T029, #492); it does not get an installation identity of its own, because it is not an installation.
- **No console surface for it.** T085 builds the platform view; T031 writes the record it will read.

## 5. The decisions, and whose they are

| Question | State | What T031 does about it |
|---|---|---|
| **OD-42 - does a machine authenticate to the platform at all?** | **Decided 2026-12-26: option 2, a credential for identification only** (see below). `master-plan-r3.md:3066` required it resolved before machine credentials exist, and it now is, in the register's terms: decided by Instinct under the owner's standing rule, reversible, and not a grant of control routes `master-plan-r3.md:3066` says to resolve the constitution and MVP treatment *before* machine credentials or control routes exist. The register assigns it to WP-04 (`progress-register.md`, Open decision coordinators) | The specification is written so that either answer is buildable, and the implementation stops at the boundary the answer sets. See the options below |
| **OD-33 - transfer, resale and hardware recovery** | Open, coordinated by WP-04 for T132 | Nothing is built; §3.1 requires only that the identity be superseded and its key retired, which every option below allows |
| Is the identity one per machine or one per clinic? | **Decided here: one per installation**, where an installation is the host that holds the database, the backups and the licence. A second machine joining a clinic is not an installation (§4, pairing) | The identity is minted by the host install and travels with the database, not with the workstation |
| Does the identity survive a restore? | **Decided here: yes, and that is the point.** It is written into the backup manifest and restored with the dump, and `InstallationState.mode` (`recovered`) is what distinguishes a restored copy from a fresh install until it is activated | §3.1; the restore path already reads the manifest id (`verify-restore.ts:105-107`) and gains the identity beside it |
| Where does the private key live? | **Decided here: on the host, in a file the application role reads and no other role can**, never in the database and never in the dump | The database carries the public half and the registration; a dump restored elsewhere without the key is an installation that cannot prove itself, which is the desired property |

### OD-42, the options this specification puts to the owner

1. **No machine principal (identity is local only).** The installation holds an identifier and a key; the platform records a registration row when the clinic is activated, but nothing authenticates *as* the machine and no machine credential exists. Licences are signed for an installation and verified offline. **Cheapest, and it satisfies G12's offline half.** It leaves T085's device view reading a registration rather than a live attestation.
2. **Machine credentials, one per installation, for identification only.** The installation holds a credential the platform can verify on the paths that already exist for a clinic (it identifies the installation on activation, licence refresh and transfer), and no route is opened for the platform to command it. **Recommended**, because it makes the registration checkable rather than self-declared, and it stays on the near side of "control routes" that OD-42 fences off.
3. **Machine credentials plus control routes.** The platform can command the host (policy push, remote action). This is what OD-42 says must not exist before it is resolved, and it belongs to T086/T120 rather than to T031.

**Decided: option 2, a credential for identification only.** Recorded 26 December 2026, decided by Instinct under the owner's standing rule that a question with a defensible standard answer is decided rather than queued for him. The reason, in one line: it gives T033 something real to verify while opening no route in the direction OD-42 fences off, so it is reversible if he later wants more - the other two are not. Option 1 cannot be widened without minting a credential later, and option 3 cannot be narrowed without removing routes and whatever depends on them.

**Option 3 stays fenced by OD-42 and needs his word.** Nothing in this document, in T031's implementation or in the credential option 2 mints is permission for a control route: the credential identifies the installation on the paths that already exist, and the platform never commands the host under T031.

## 6. If a future requirement asks for a machine principal

The additive path, recorded so a later change is a decision and not a redesign: the registration row gains a credential reference and the clinic's existing authentication reads it beside the user's session; the identity's public key stays where it is; and a revocation is one column on the registration, because the identity itself never changes.

## 7. Scope against the package prompt

The package prompt ([`WP-04-local-identity-and-enrollment.md`](../../agent-prompts/WP-04-local-identity-and-enrollment.md)) covers two master tasks: T031 and T132, and names LAN HTTPS, workstation pairing and device enrollment beside them. This document specifies **T031 only**, the way [WP-09's spec](../wp-09/spec.md) specifies T090 and [WP-12's](../wp-12/spec.md) T077-T080 - the other work stays in the package and is not absorbed here:

- **T132** (hardware recovery, transfer approval, activation rebinding; G68, G78; suites DR-06, DR-08) is not specified. T031's identity is built so that T132 can supersede it (§4, §6).
- **Pairing and enrollment** belong to WP-06's half of T029 and to #492; T031 supplies the host identity that a joining machine trusts, not the joining itself.
- **LAN HTTPS** is T029-01, already on master.

The prompt traces FR-023, FR-024, FR-026, FR-030, FR-046 and FR-090 to this package. Of those, T031 carries the installation-identity half; the others are T132's or the neighbouring packages' and are named here rather than claimed. OD-42 is T031's own open decision (§5); OD-33 is T132's and constrains the identity's shape, not its implementation.

**Status: Specified. Partly implemented on master, not verified, not accepted.** Corrected 29 December 2026, because this line said "not implemented" while the code it describes was already on master. What is on master is `server/src/shared/installation-identity/` - `installation-identity.rules.ts`, `installation-identity.repository.ts`, `installation-identity.mint.ts`, `installation-identity.acl.ts` - with the four test files that hold it, landed as `69b902eb` (T031-03), `abecb1aa` (T031-05) and `7d03e4a6`. What is still open is the registration living on two sides (#938) and the catalogue sync and owner grants needing a case that runs against a database (#943). **This is an implementation status and nothing more: no verification and no acceptance is claimed for T031**, and the package's own state on the register - partly present, with T132 unspecified - is unchanged by this line.

## 8. Acceptance

See [`acceptance.md`](acceptance.md) for OPS-05's installation half and G12's identity half, and [`tasks.md`](tasks.md) for the local children and their criteria.
