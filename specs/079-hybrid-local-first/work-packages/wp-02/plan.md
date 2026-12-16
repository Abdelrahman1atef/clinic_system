# WP-02 | Execution plan

Follow [tasks.md](tasks.md) in prerequisite order. The matrix in [availability-matrix.md](availability-matrix.md) is the target state; this file is how the changes get there without losing a queued job or changing the hosted deployment.

## Before any child

Re-read the matrix and confirm which profile each child is being built for. Confirm the baseline SHA from `origin/master` and record it in the child's evidence. Re-read `server/src/config/env.ts`, `server/src/shared/queue.ts`, `server/src/shared/process-role.ts` and `server/src/app.ts` at that SHA: all four are edited by more than one child, and all four carry comments that state the intent a change must preserve.

No child may relax a production guard for the hosted profile. If a guard blocks a local profile, the guard gains a profile-aware branch; it does not lose a check.

## T125-01 to T016-02: the configuration spine

**T125-01** produces the matrix. It is a document and it changes nothing. Its review question is not "is it complete" but "is every cell's mechanism named with a file and a line, and does every claim of Commit have a case that could fail it".

**T016-01** adds the profile setting and the guard set. The guard set is the interesting part: `assertProductionSecretsAreSafe()` currently requires a backup heartbeat address, the central console's secrets and address, a public-HTTPS client address and a non-sandbox e-invoice provider. For a local profile each of those either becomes optional with a recorded reason, or is satisfied locally. The change must leave the hosted profile's requirements identical, and the way to show that is a test that runs the guard function against a hosted configuration before and after the change and asserts the same refusals.

**T016-02** changes the queue namespace. This is the one change in the package that touches work already in flight, and it is sequenced as follows:

1. Add the installation identity to configuration with a default that reproduces today's name, so the change is inert on its own.
2. Set the identity explicitly per installation. Record it in the diagnostics payload so an operator can see which namespace a process is using.
3. Drain: stop the workers, wait for `queueCounts` (`server/src/shared/queue.ts:29`) to report no waiting or active jobs, and only then switch the namespace.
4. Remove the `NODE_ENV` suffix.
5. Keep the old-namespace read path for one release so a job stranded under the old name is still picked up and reported, then delete it.

A rollout that skips step 3 strands jobs with no worker watching them, which is the failure this plan exists to prevent. The drain is a precondition, not a follow-up.

## T017-01 to T121-01: routes, ownership, isolation

**T017-01** decides, from the matrix, which routes exist in which profile. The candidates are the central console (`/api/v1/platform`, `server/src/app.ts:172`), the public acquisition surface (`/api/public`, `:124`), payment and provider webhooks (`:134-136`), and domain verification. A route that is absent must be absent from the router table, not mounted and returning 500; where absence would confuse a user, it is refused with a readable reason instead.

**T018-01** turns §23's ownership table into configuration. The mechanism is `PROCESS_ROLE` and `runsWorkers` (`server/src/shared/process-role.ts`); what is added is a per-responsibility assignment and a startup assertion that exactly one owner exists for each. The lifecycle queue is the trap: it carries additional-cost expiry among other duties, so a local profile that disables "lifecycle" wholesale removes required business behaviour. The assignment is per responsibility, not per queue name.

**T121-01** proves isolation rather than asserting it: two installations, one Redis, a job enqueued by each, and evidence that neither worker takes the other's job. It also completes the scheduler inventory, so a scheduler that silently stopped is visible (G69's second half).

## T019-01, T127-01, T118-01: diagnostics, clinical input, classification

**T019-01** extends `GET /health/ready` (`server/src/app.ts:160`, `server/src/shared/health.ts`) to report the eight conditions of §6.2 independently, each with a timestamp and last known state. Redaction is part of the task: no connection string, secret, patient identifier or full path in the payload, and the sample payloads are part of the evidence (G33).

**T127-01** works from §6.4 and from what exists: the episode assignment, expected revision, transactional locks and idempotency pattern already in the clinical paths. The task is to find each clinical write that does not yet behave as §6.4 requires, apply the existing pattern rather than invent one, and produce CARE-01 evidence: two clinicians on a stale revision, a lost acknowledgment, an interrupted draft, and a retry after a restart with the same key. Draft retention and conflict policy stay open under OD-41; the default in the first release is session memory and refusal with reload.

**T118-01** classifies every model the package touches for export and retention, and adds the architecture check that fails when a new model is not classified. This is the same shape as the error-catalogue test the reviewer approved on #135: the check must fail on the property, not on a count.

## T020-01 to T125-02: hosted regression and sign-off

**T020-01** runs the hosted contract end to end against the changed build: same routes, same guards, same readiness, same queue behaviour for its own jobs, same financial and permission behaviour. OPS-10 is the check and it is not satisfied by "the tests pass".

**T125-02** signs the matrix off cell by cell against the evidence collected, and either accepts the disconnected-boot case or proposes the case that replaces it. Any cell without evidence stays Proposed, and the package reports which cells those are rather than closing them.

## Affected paths

| Area | Paths |
|---|---|
| Configuration and guards | `server/src/config/env.ts`, `deploy/env.production.example` |
| Queues and workers | `server/src/shared/queue.ts`, `server/src/shared/process-role.ts`, `server/src/server.ts`, the twelve `*.queue.ts` modules |
| Routes and capabilities | `server/src/app.ts`, `server/src/modules/platform-*`, `server/src/modules/public`, `signup`, `lead`, `webhook`, `billing-webhook`, `tenant-domain` |
| Diagnostics | `server/src/shared/health.ts`, `server/src/shared/worker-health.ts`, `server/src/modules/platform-health` |
| Clinical input | `client/src/**` form and encounter surfaces, `server/src/modules/care-episode`, `encounter`, `dental`, `treatment-plan` |
| Classification | `server/src/modules/tenant-export`, `lifecycle`, `data-request`, and the architecture test suite |

## Risks and how each is handled

| Risk | Handling |
|---|---|
| A queue namespace change strands jobs | Drain before the switch, keep the old-namespace read path for one release, report stranded jobs |
| A local profile quietly weakens a production guard | The guard function is tested against a hosted configuration before and after; a change that alters a hosted refusal fails the test |
| Two installations share a scheduler | The startup assertion refuses to start a second owner for the same responsibility, and T121-01 proves it with two installations |
| Diagnostics leak | Redaction is part of the acceptance evidence, not a review note |
| The lifecycle worker is disabled wholesale and takes additional-cost expiry with it | Ownership is assigned per responsibility, and the assignment table is the artifact |
| Hosted behaviour drifts | OPS-10 runs against the hosted profile before the package closes |

## Stop and rollback

Stop the affected child on any sign that a hosted behaviour changed or that a job was stranded. Return the profile to its previous value and, for the namespace, restore the previous name after confirming the queue is empty. Preserve the drain evidence and the stranded-job report; a rollback that hides a stranded job is worse than the stranded job.

No child may proceed on a guess about which profile a clinic will run. If a profile's requirement is not answered in the matrix, the cell stays Blocked and the child that depends on it stops rather than choosing.
