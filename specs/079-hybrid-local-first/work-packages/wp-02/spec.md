# WP-02 | Local deployment configuration and job ownership

Draft downstream specification, 2026-12-16. Written against master `5e26f820`. The [frozen master](../../master-plan-r3.md) §§6.2, 6.3, 22, 23, 28, 29, 32, 39 and 40, the [central register](../../progress-register.md) and the [package prompt](../../agent-prompts/WP-02-local-deployment-and-jobs.md) govern this package. This file is the §39 template filled for WP-02. Nothing here authorizes a source change.

**Status: Proposed.** Authority: the owner's instruction on 2026-12-16 that the plan is the work and its offline part comes first, treated by the coordinating agent as authorization to specify WP-02. Specification only: no implementation, no deployment, no proof run.

The [availability matrix](availability-matrix.md) is the package's T125 deliverable and the core of this specification. Read it with this file; §3 below summarizes what it found, and the matrix carries the per-feature detail.

## 1. Objective and boundaries

**Business value.** A clinic that loses its internet must keep working: registration, visits, charts, prescriptions, printing, cash, accounting and stock all commit on the clinic's own machine, and every feature either works, degrades in a way the user can see, or is refused with a reason. Today the application runs on a hosted deployment, and nothing in the product states what happens to each feature when the network is gone. This package turns that from an implicit property of a Docker file into a specified, diagnosed and tested behaviour.

**Master trace.** Tasks T016, T017, T018, T019, T020, T118, T121, T125, T127. Gaps: G03 (proof and deployment-mode dependency, P0), G09 (deployment and data-product boundaries, P0), G15 (worker responsibility separation, P0), G18 (startup and crash recovery, P1), G33 (support and diagnostics, P1), G35 (cloud backward compatibility, P1), G66 (tenant export, retention and deletion coverage, P0), G69 (queue collisions and incomplete operational registration, P0), G88 (clinical concurrency and form recovery, P1). Suites: OPS-01, OPS-06, OPS-10, SEC-05, CARE-01. Requirements touched: FR-001, FR-002, FR-008, FR-009, FR-010, FR-012, FR-018, FR-019, FR-020, FR-029, FR-049, FR-089, FR-095, FR-097.

**Included.**

- The deployment-mode configuration: which profile an installation is running (local with WAN, LAN without WAN, permanently disconnected, hosted), and the settings that follow from it, independent of `NODE_ENV` (T016).
- The queue namespace and its ownership, so two installations sharing infrastructure cannot take each other's jobs (T016, T121).
- Separation of deployment-specific routes and capabilities: the central console, the public acquisition site, signup, payment and provider webhooks, domain verification (T017).
- Local and cloud worker and scheduler ownership per responsibility, with exactly one owner each (T018, T121).
- Readiness and recovery diagnostics for the eight conditions §6.2 names, reported as themselves rather than as "offline" (T019).
- Protection of clinical revisions, interrupted input and uncertain save outcomes (T127).
- Tenant lifecycle, export and retention classification for the models this package adds (T118).
- The per-feature availability matrix and its evidence (T125).

**Excluded.** No installer, service supervision, signed update, local certificate authority or native notification work (WP-06, WP-14). No backup implementation (WP-05). No offline licensing or signed commercial exchange (WP-08). No desktop shell decision (WP-27, OD-18). No change to the permissions matrix, no menu restructuring, no new screen for a role that cannot reach it. No new pricing, customer rights or regulatory claim.

**Release boundary.** WP-02 supplies the configuration, ownership and diagnostics the local profiles need, and evidence to WP-04, WP-05, WP-06, WP-07, WP-09, WP-12, WP-17, WP-21, WP-24 and WP-25. It ships nothing to a customer on its own.

## 2. Existing implementation

Verified in this repository at `5e26f820`, not assumed. Each row is something the package reuses rather than rewrites.

| Fact | Where |
|---|---|
| A single-server topology already exists: API, worker, PostgreSQL 15, Redis 7, storage, edge | `deploy/compose.yaml`, plus `compose.split.yaml`, `compose.e2e.yaml`, `compose.autoheal.yaml`, `compose.observability.yaml` |
| Two edge modes already exist and are selected by configuration | `deploy/modes/caddy.caddy`, `deploy/modes/proxy.caddy`, `EDGE_MODE` in `server/src/config/env.ts:343` |
| Process roles already exist: `all`, `api`, `worker`, with `runsApi`/`runsWorkers` and the comment that exactly one role set per deployment must own the workers | `server/src/shared/process-role.ts`, `server/src/server.ts:118-175` |
| Twelve queues are registered in one place | `REGISTERED_QUEUES`, `server/src/shared/queue.ts:19` |
| The queue namespace is derived from `NODE_ENV` | `queueName`, `server/src/shared/queue.ts:16` |
| `APP_ENV` already exists separately from `NODE_ENV`, and every production guard keys on it | `server/src/config/env.ts:80`, `:219`, `:466` |
| Readiness checks the three dependencies | `GET /health/ready`, `server/src/app.ts:160`, `server/src/shared/health.ts` |
| A worker answers a liveness port without an API | `startWorkerHealthServer`, `server/src/shared/worker-health.ts` |
| Entitlement resolves from the local database with no network call | `modules/entitlement/entitlement.service.ts:127`, `entitlement.repository.ts:4` |
| Nine outbound targets exist and every call goes through `timedCall`: `whatsapp`, `meta_graph`, `sms_gateway`, `smtp`, `s3`, `error_tracking`, `payment_gateway`, `einvoicing`, `dns` | `shared/log/outbound.ts:5`; callers in `shared/storage.ts`, `shared/mailer.ts`, `shared/channels/http-sms.ts`, `shared/channels/meta-whatsapp.ts`, `modules/channel/channel.graph.ts`, `modules/tenant-domain/tenant-domain.dns.ts`, `shared/payments/index.ts`, `shared/einvoicing/index.ts`, `shared/error-tracking.ts` |
| Document storage has a local driver as well as S3, so a clinic needs neither S3 nor MinIO | `STORAGE_DRIVER` and `LocalFileStorage`/`S3FileStorage`, `shared/storage.ts:337-338` |
| Local backup, restore and a rehearsal script exist | `deploy/backup/backup.sh`, `restore.sh`, `rehearse-local.sh` |
| Production refuses to start without a set of network-shaped settings | `assertProductionSecretsAreSafe()`, `server/src/config/env.ts:520-580` |

**Existing contracts to preserve.** `/api/v1` response envelopes, session cookies and MFA, server permissions and branch scope, tenant RLS through the application role, money precision, financial idempotency by operation identity, immutable audit attribution, and the hosted deployment's current behaviour (OPS-10).

**Business invariants.** A workstation that loses its LAN connection cannot independently record a financial or clinical transaction (§6.2). No second authoritative clinical database is ever queued (§6.3). A provider timeout is unknown until reconciled by operation identity. Nothing in this package may weaken a production guard for the hosted profile in order to relax it for a local one.

## 3. Required changes

The matrix establishes each of these with file and line. They are listed in the order they bite.

**3.1 Queue namespace and ownership (T016, T121).** `queueName` appends `NODE_ENV` to every queue name. Master §6.3 requires deployment configuration to be independent of `NODE_ENV`, and §23 already records the collision this causes. The change: the namespace carries the installation's identity from configuration, so a job enqueued by one installation is not visible to another, and the `NODE_ENV` suffix is removed. Transition risk is real and is planned in [plan.md](plan.md): jobs queued under the old name must drain or be drained before the name changes, and the change must be reversible without losing a job.

**3.2 The deployment profile and its settings (T016).** A profile setting states which of the four profiles the installation is, and the guards read it: a local installation must satisfy the same safety intent as production without a heartbeat endpoint, a public certificate, or the central console's address. The profile is configuration, never `NODE_ENV`. The hosted profile's guards stay exactly as they are.

**3.3 Deployment-specific routes and capabilities (T017).** The central console (`/api/v1/platform`), the public acquisition surface (`/api/public`, signup, leads, site events), payment and provider webhooks, and domain verification are all network-shaped. In a local profile they must be absent or refused with a reason rather than mounted and failing: a route that exists but cannot work is a support cost and a misleading capability. This task decides per route, from the matrix, and implements the separation.

The same separation applies to the nine outbound targets in §2, because a route is only half of a capability: `s3` must fall back to the local storage driver rather than fail, `smtp`, `sms_gateway`, `whatsapp`, `meta_graph`, `payment_gateway` and `error_tracking` must be settable to `none` or unset with a visible outcome rather than a silent success, `dns` has no meaning in a local profile, and `einvoicing` is excluded from it. T017 owns the per-target decision and T019 reports which target is failing when one does.

**3.4 Worker and scheduler ownership (T018, T121).** §23 assigns each queue a local and a cloud responsibility, and notes that the lifecycle worker carries more than its name (additional-cost expiry among it), so disabling it locally would remove required business behaviour. This task turns §23's table into configuration: which responsibilities this installation owns, and a startup assertion that exactly one process owns each. The existing `PROCESS_ROLE` is the mechanism; what is missing is the per-responsibility assignment and the check.

**3.5 Readiness and recovery diagnostics (T019).** The eight conditions in §6.2 get independent diagnostics: internet unavailable, clinic host unavailable, clinic database unavailable, Redis unavailable, background processing delayed, cloud backup unavailable, license refresh unavailable, external provider unavailable. The readiness endpoint reports which condition holds, with a timestamp and the last known state, instead of one boolean. Redaction is part of the requirement (G33), not a later polish.

**3.6 Interrupted clinical input and uncertain saves (T127).** §6.4 already states the required behaviour: drafts in protected session memory, warn before loss, clear on logout or expiry, expected-revision conflict with reload and reviewed reapplication, and an uncertain save kept visibly unconfirmed and retried only with the same key. This task finds where the existing episode-assignment and idempotency pattern already does this, applies it where it does not, and produces the CARE-01 evidence. The retention and conflict-policy questions belong to OD-41 and are not settled here.

**3.7 Tenant lifecycle and export classification (T118).** Every model this package adds or reclassifies gets its export and retention classification, so SEC-05 and the portable exit (G66) stay true. No new model is exempt because it looks operational.

**3.8 The matrix itself (T125).** Produced in [availability-matrix.md](availability-matrix.md). Its acceptance is the signed-off matrix plus the evidence named in its §5, not the document's existence.

**Source-change justification.** Every item above is a change to existing configuration, routing, queue naming or client form handling. None requires a rewrite: the process-role mechanism, the queue registry, the readiness endpoint, the compose topology and the edge modes already exist, and each change is the smallest one that makes a matrix cell hold.

## 4. Architecture and dependencies

**Upstream.** WP-01 T015 supplies the M1 evidence T016 consumes. WP-03 T061 supplies the supported Windows builds and editions the local profile declares, and T064 decides whether Redis can be distributed at all. Neither is required to *specify* this package; both are required before the tasks that consume them execute.

**Downstream.** WP-04 (T031 identity, T132 rebinding) needs the profile and the route separation. WP-05 (T036 manifests, T126 storage at rest) needs T019's diagnostics. WP-06 (T026-T030) needs T020's verified baseline and T017's capability separation. WP-07 needs the profile for entitlement resolution. WP-09 needs T019's health reporting. WP-12 needs T017's capability decisions. WP-17 needs T127's interrupted-input behaviour. WP-21 consumes all of it at T050. WP-24 and WP-25 need the capability matrix for what may be sold and shown.

**Contracts and migrations.** No API contract change is intended. No database migration is intended; if one becomes necessary for T118's classification it is additive and reviewed as its own change. Configuration keys are added, not renamed, except the queue namespace, which is the one deliberate rename and carries the transition plan in [plan.md](plan.md).

**Compatibility.** The hosted profile must be byte-for-byte unaffected in behaviour: same routes, same queue names as far as its own jobs are concerned, same guards, same readiness contract. OPS-10 is the check.

## 5. Task register

See [tasks.md](tasks.md). Eleven children across the nine master tasks, one accountable lead each, with estimates, checks and evidence slots.

## 6. Acceptance

See [acceptance.md](acceptance.md). OPS-01 is the matrix walk, OPS-06 the single-owner and readiness evidence, OPS-10 the hosted regression, SEC-05 the classification, CARE-01 the clinical concurrency and interrupted-form evidence. One case is proposed rather than assumed: a disconnected boot.

## 7. Rollout and rollback

**Activation.** The profile is set explicitly per installation; there is no default that silently selects a local profile, and a hosted installation that omits it keeps today's behaviour. Each change is independently reversible: the queue namespace is the only one that touches queued work, and it is rolled out with the drain and dual-read plan in [plan.md](plan.md).

**Data protection.** No clinical or financial data moves as part of this package. Diagnostics are redacted, and nothing in them carries patient data, secrets or a full connection string.

**Recovery.** A failed rollout returns the installation to the previous profile and the previous queue namespace; jobs enqueued during the change are the only exposure, which is why the drain is a precondition rather than a follow-up.

**Known limitations.** This package does not make an installation run without a certificate (WP-04), without an installer (WP-06), without a backup (WP-05), or without a commercial answer for permanent isolation (OD-32). A cell marked Blocked in the matrix stays blocked until its package lands.

## 8. Progress evidence

Per child: implementation revision, profile and environment, the automated test names and results, the matrix cells covered, the review decision at the exact head, and remaining defects. Evidence IDs follow `EV-Tnnn-nn-<case>-Rnnn`. A cell is not Verified until its case has run against a recorded SHA; this specification claims none.

## 9. Assumptions, blockers and decisions

**Assumptions.** The clinic host is a single authoritative machine on a clinic LAN (§6.1). The hosted deployment stays as it is. Redis remains the queue and session store in every local profile, pending T064's licensing answer.

**Blockers.** T016 consumes T015, and T015 consumes T014, whose baseline the owner measures himself; so WP-02's execution starts behind that evidence. The matrix, the specification and the plan do not.

**Decisions this package hands to the owner.** OD-32 (permanent isolation and regulated availability: eligible offers, offline intervals, clock exceptions, exchange procedure) and OD-41 (draft confidentiality, retention, clinical conflict). Recommendations are in the matrix §6. Nothing in this package applies either.

**Future items.** Live synchronization between independently writable branches is deferred (FR-077 to FR-083 keep governance links only). macOS and Linux host layers are not in this package.

## 10. Consistency check

- Master §6.3: every one of its eight capability rows appears in the matrix, and its three local profiles are the matrix columns.
- Master §23: the twelve registered queues are all represented in the ownership task; the lifecycle worker's mixed duties are carried as a constraint rather than a simplification.
- Master §29: no dependency is invented and none is skipped. T016 keeps T015; T125 keeps T016 for acceptance, which is why the matrix is produced as specification and its sign-off is a separate child.
- Master §39: this file is sections 1 to 8 of the template, with the task register, acceptance, rollout and evidence in their own files.
- Neighbouring packages: nothing here claims WP-04's certificate, WP-05's backup, WP-06's installer or WP-08's licensing.
