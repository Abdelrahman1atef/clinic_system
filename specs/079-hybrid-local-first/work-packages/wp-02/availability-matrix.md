# WP-02 | Connectivity and feature availability matrix

Draft for review, 2026-12-16. Written against master `536a1c46`. This is the T125 deliverable and the evidence OPS-01 asks for: master §6.3 applied per feature to the three local profiles, with the mechanism that produces each cell and the evidence the cell needs.

Authority: the owner's instruction on 2026-12-16 that the plan is the work and the offline part of it comes first, treated by the coordinating agent as authorization to **specify** WP-02. Nothing here authorizes a source change, a deployment, or a proof run. Package prompt `agent-prompts/WP-02-local-deployment-and-jobs.md` and master §§6.2, 6.3, 22, 23, 29, 32, 39, 40 govern this file.

Two cells per open question are marked **OD-32** or **OD-41**. Those are the owner's decisions; this file carries a recommendation for each and does not settle one.

## 1. The profiles

| Profile | What it is | What the clinic host holds |
|---|---|---|
| **L1 - Local, WAN up** | Clinic host on the clinic LAN, internet reachable. The deployment a clinic gets on day one. | Primary database, files, Redis, workers, the API and the web build |
| **L2 - LAN, WAN down** | Same host, clinic LAN working, internet gone for minutes to days. | Unchanged; only outbound calls fail |
| **L3 - Permanently disconnected** | No internet by contract, or none available. Commercial exchange happens by signed file, not by network. | Unchanged; every runtime dependency must work without phone-home |
| **H - Hosted** | Today's Render/Vercel deployment. The reference column: no cell here may change. | Cloud database, cloud files |

Master §6.2 names eight conditions that must be diagnosed independently rather than collapsed into "offline": internet unavailable, clinic host unavailable, clinic database unavailable, Redis unavailable, background processing delayed, cloud backup unavailable, license refresh unavailable, external provider unavailable. The matrix is per feature; those eight are the diagnostic axes underneath it, and T019 owns them.

## 2. Cell vocabulary

| State | Meaning |
|---|---|
| **Commit** | Works with no change. The write is authoritative on the clinic host. |
| **Commit, config** | Works once a deployment setting is chosen for the profile; no source change. |
| **Degrade** | Works, with a defined and visible reduction (queued, pending, last-known state). |
| **Refuse** | Refused locally with a reason the user can read; nothing is queued that could never be delivered. |
| **Pending** | Accepted locally, visibly unconfirmed, reconciled later by operation identity. |
| **Absent** | Not offered in this profile. Hidden before purchase, not merely unavailable afterwards. |
| **Blocked** | Depends on a package that has not landed yet; the cell names it. |

## 3. The matrix

Evidence column: `POC-nn` is the §31 proof case, the others are §32 suites. A cell that needs a case not yet in §32 is marked **new case**, and T125 proposes it rather than assuming it exists.

| Feature (§22 group, modules) | L1 WAN up | L2 WAN down | L3 disconnected | H hosted | Evidence |
|---|---|---|---|---|---|
| **Organization, branch, room, working-hours, holiday, provider, specialty** | Commit | Commit | Commit | Unchanged | SCALE-01, OPS-01 |
| **Onboarding** (`onboarding`) | Commit | Commit | Commit | Unchanged | LIFE-01 |
| **Sign-in, session, MFA** (`auth`, `identity`, `mfa`, `user`) | Commit; online identity optional | Commit; local credentials only | Commit; pre-enrolled local credentials | Unchanged | POC-002, POC-003, SEC-02 |
| **Roles, permissions, revocation** (`role`, `permission`) | Commit | Commit; revocation takes effect locally | Commit; controlled recovery for a lost administrator | Unchanged | SEC-01, SEC-03, POC-016 |
| **Entitlement evaluation** (`entitlement`, `feature-flag`, `plan`, `plan-usage`, `limit`, `usage`) | Commit; resolves from the local database | Commit; last trusted rights, refresh pending | Commit for licensed capability; **new purchase refused** | Unchanged | COMM-01, COMM-08, ADMIN-02 |
| **Patient registration, search, history** (`patient`) | Commit | Commit | Commit | Unchanged | POC-004 |
| **Patient import** (`patient-import`) | Commit | Commit; runs locally | Commit | Unchanged | OPS-06 |
| **Appointment, waitlist, intake, follow-up** (`appointment`, `waitlist`, `intake`, `follow-up`) | Commit | Commit | Commit | Unchanged | POC-005 |
| **Waiting-room display** (`waiting-display`) | Commit over LAN | Commit over LAN | Commit over LAN | Unchanged | OPS-06 |
| **Encounter, episode, clinical catalog, suggestions** (`care-episode`, `encounter`, `clinical-catalog`, `text-suggestion`) | Commit | Commit; **interrupted form protected** | Commit; interrupted form protected | Unchanged | POC-007, CARE-01, **OD-41** |
| **Dental chart, perio, microbiology, derm, research** (`dental`, `perio`, `microbiology`, `derm`, `research`) | Commit | Commit | Commit | Unchanged | POC-008 |
| **Clinical exchange, exports** (`clinical-exchange`) | Commit | Commit; export is a local file | Commit | Unchanged | OPS-07 |
| **Treatment plan, additional cost, services** (`treatment-plan`, `additional-cost`, `service`, `service-category`) | Commit | Commit; expiry runs on the local worker | Commit | Unchanged | OPS-06 |
| **Prescription, drug catalog, documents, print** (`prescription`, `prescription-set`, `drug-catalog`, `visit-document`, `document`) | Commit; printer on LAN | Commit; printer on LAN | Commit; printer on LAN | Unchanged | POC-013, OPS-07 |
| **Invoice, payment, cash count, billing settings** (`billing`, `billing-settings`, `invoice`, `payment`, `cash-count`) | Commit; gateway `none` or external | Commit; no card path | Commit; no card path | Unchanged | POC-010, POC-011, POC-020 |
| **Insurance and insurer payment** (`insurance-company`, `insurer-payment`) | Commit | Commit | Commit | Unchanged | OPS-10 |
| **Accounting** (`accounting`) | Commit | Commit; source events post from the local queue | Commit | Unchanged | POC-012, POC-020 |
| **E-invoicing** (`clinic-einvoice`) | Commit; ZATCA over HTTPS | **Pending** - evidence preserved, approved deferrals only | **Absent** - refused with a reason, offer withheld | Unchanged | OPS-08, **OD-32** |
| **Reports and dashboards** (`report`) | Commit | Commit | Commit | Unchanged | SCALE-04 |
| **Audit** (`audit`) | Commit | Commit; durable locally | Commit | Unchanged | POC-014, ADMIN-05 |
| **Client error diagnostics** (`client-error`) | Degrade; upload with consent | **Pending** - held locally | **Refuse** - no upload path; redacted export instead | Unchanged | ADMIN-04, SEC-05 |
| **Staff chat, announcements, notifications** (`staff-chat`, `announcement`, `notification`) | Commit; native delivery | Commit; LAN events, cloud backlog later | Commit; local events only | Unchanged | NOTIFY-07, OPS-01 |
| **Messaging, channels, templates, campaigns, consent, segments, webhooks** (`communication`, `channel`, `message`, `message-template`, `campaign`, `consent`, `segment`, `webhook`) | Commit; provider confirms | **Pending** - queue only where permitted, expire or reconcile | **Refuse** - `*_PROVIDER=none`, online-only operations disabled | Unchanged | OPS-08 |
| **Tenant export, data request, lifecycle** (`tenant-export`, `data-request`, `lifecycle`) | Commit | Commit; export to local media | Commit | Unchanged | SEC-05, LIFE-06 |
| **Tenant address, domain, host** (`tenant-address`, `tenant-domain`, `tenant-host`) | Commit | Commit; local hostname only | Commit; local hostname only, domain verification pending | Unchanged | OPS-05 |
| **Subscription, trial, platform billing, billing webhooks** (`subscription`, `trial`, `platform-billing`, `billing-webhook`) | Degrade; last trusted rights | **Pending** - no commercial change accepted | **Refuse** - no new subscription or trial | Unchanged | COMM-08, LIFE-04 |
| **Support access and sessions** (`support-access`, `support-session`, `platform-support`) | Commit with consent and expiry | **Pending** - last known state with a timestamp | **Refuse** - reviewed redacted export and signed response only | Unchanged | ADMIN-06 |
| **Central administration console** (`platform-admin`, `platform-audit`, `platform-auth`, `platform-lifecycle`, `platform-settings`, `platform-tenant`) | Degrade; console reachable when the network is | **Pending** - administrative changes stay pending | **Absent** - not offered; no local console | Unchanged | ADMIN-01, ADMIN-03 |
| **Acquisition site, leads, signup, site events** (`public`, `lead`, `signup`, `site-event`) | Degrade; hosted pages only | Absent | Absent | Unchanged | LIFE-01 |
| **Development affordances** (`dev`) | Refused unless development | Refused | Refused | Refused | - |
| **Readiness and diagnostics** (`platform-health`, `shared/health.ts`, `shared/worker-health.ts`) | Commit | Commit; reports which of the eight conditions holds | Commit | Unchanged | OPS-06 |
| **Backup and recovery** (`deploy/backup`) | Commit; local snapshot plus optional offsite | Commit; local continues, offsite backlog bounded | Commit; local plus customer-controlled media | Unchanged | POC-023, DR-01, DR-04 |
| **Background workers and schedulers** (`shared/queue.ts`, worker entry) | Commit | Commit | Commit | Unchanged | OPS-06, POC-019, POC-022 |

Three cells carry a decision that is the owner's, not this package's: entitlement under L3, e-invoicing under L3, and interrupted clinical input under L2 and L3. They are §6 below.

## 4. What offline costs us today, in code

Each item below is a cell in the matrix that cannot hold yet. They are listed in the order they bite, with the file and line so the package plan can schedule them rather than describe them.

### 4.1 The queue namespace is derived from `NODE_ENV` - the first named change

`server/src/shared/queue.ts:16`

```ts
export const queueName = (base: string) => `${base}-${env.NODE_ENV}`;
```

Master §23 names this as a known constraint: "The existing queue naming convention depends on `NODE_ENV`. Production-mode laboratory runs therefore require independent Redis infrastructure to prevent cross-environment queue collisions." §6.3 requires the opposite: deployment configuration must be independent of `NODE_ENV`.

Why it is a defect rather than a style note. A clinic install and a hosted tenant that share a Redis instance and both run `NODE_ENV=production` produce the same queue names, so one installation's worker can take the other installation's job. The only way to avoid that today is a separate Redis per installation - which is fine for a clinic host that has its own Redis and useless for anything else, and it hides the real problem: the queue namespace says nothing about *which installation* the job belongs to. T016/T017 replace the `NODE_ENV` suffix with a deployment-installation identity from configuration, and T121 verifies that a job enqueued by one installation is not visible to another.

The rest of the deployment-mode surface is already correct and should not be rewritten: `APP_ENV` exists separately from `NODE_ENV` (`server/src/config/env.ts:80`, `:219`, `:466`) and every production guard keys on it. `queueName` is the one place still reading the wrong variable for a deployment decision.

### 4.2 A disconnected clinic cannot boot honestly

`assertProductionSecretsAreSafe()` in `server/src/config/env.ts:483-580` refuses to start unless a set of settings are present and shaped like a network service. **Every one of them can be made to pass** - they are shape checks, not reachability checks - and that is the actual problem: a disconnected clinic can boot today only by being configured to describe a monitor, a console and a certificate authority it does not have. A guard that is satisfied by a lie is not a guard.

| Setting | Line | Why it blocks L3 |
|---|---|---|
| `BACKUP_HEARTBEAT_URL` | `:536` | Only checks that the value is an `http(s)` address, so `http://127.0.0.1:1/` passes a production boot with no monitor in existence. A disconnected clinic either lies with a dead address or does not start. |
| `PLATFORM_JWT_SECRET`, `ADMIN_URL`, `PLATFORM_ALLOWED_IPS`, `PLATFORM_MASTER_KEY_FILE` | `:515`, `:518`, `:521`, `:529` | The central console's configuration is mandatory in production even where the console is unreachable. A local-only installation would be issued secrets and an address for a service it can never reach. |
| `CLIENT_URL` / `ADMIN_URL` must be HTTPS on a non-loopback host, and `TLS_ASK_TOKEN` when `EDGE_MODE=caddy` | `:508-512`, `:567-570` | `placeholderOriginProblem` (`:437-449`) refuses `localhost`, `127.x`, `::1` and anything containing `example`, and requires `https`. A LAN name or a LAN address passes, so the requirement is not a public hostname: it is a certificate for whatever name the clinic uses, which offline means a local authority (WP-04 T029/T126 owns it). |
| `EINVOICE_PROVIDER` | `:361`, `:556` | The only provider value this build accepts is `sandbox`, and production refuses it unless `ALLOW_SANDBOX_EINVOICING` is set. So a production clinic must set the pilot flag, or e-invoicing must be excluded from its profile. |
| `EINVOICE_PROVIDER=sandbox` refused | `:555` | The only provider value this build accepts is refused in production unless the pilot flag is set. |
| `WHATSAPP_PROVIDER` / `SMS_PROVIDER` / `EMAIL_PROVIDER` = `log` refused | `:573` | `none` is allowed, so the offline setting exists; the guard is correct and the matrix cell for messaging depends on it. |

That is the honest shape of the package's first execution task: the offline profile is not a new feature, it is a set of production guards that assume a network. T016 introduces the deployment-mode configuration that lets a local installation satisfy the same safety intent without the network, and T019 turns each of the eight §6.2 conditions into a diagnostic rather than a startup refusal.

### 4.3 Local backup already exists but assumes a remote

`deploy/backup/backup.sh:32` requires `BACKUP_REMOTE`, and `:102-109` uploads through `rclone`. `restore.sh` and `rehearse-local.sh` are beside it. For L3 the target has to be local media or a local service, the heartbeat has to be optional or local, and retention must keep working when no upload ever succeeds - today retention runs only after a successful upload, which on a disconnected host means never.

### 4.4 The outbound surface, and what is already offline-safe

Verified in the tree at `5e26f820`, not assumed.

**There are nine outbound targets across ten files, not two.** `shared/log/outbound.ts:5` types them and every call goes through `timedCall`, which is why a search for `fetch(` and `axios` found almost nothing: the wrappers are what call out.

| Target | File | Can a local profile set a local or absent option? |
|---|---|---|
| `s3` | `shared/storage.ts` (put, list, delete, readiness probe) | **Yes.** `STORAGE_DRIVER` selects `LocalFileStorage` on `UPLOAD_DIR` or `S3FileStorage` (`storage.ts:337-338`), so a clinic keeps documents on local disk with no S3 and no MinIO |
| `smtp` | `shared/mailer.ts` | Yes, `EMAIL_PROVIDER=none` |
| `sms_gateway` | `shared/channels/http-sms.ts` | Yes, `SMS_PROVIDER=none` |
| `whatsapp` | `shared/channels/meta-whatsapp.ts` | Yes, `WHATSAPP_PROVIDER=none` |
| `meta_graph` | `modules/channel/channel.graph.ts` | Only where the Meta channel is configured; absent otherwise |
| `dns` | `modules/tenant-domain/tenant-domain.dns.ts` | Not in a local profile: domain verification has no meaning there |
| `payment_gateway` | `shared/payments/index.ts` | Yes, `PAYMENT_GATEWAY=none` |
| `einvoicing` | `shared/einvoicing/index.ts`, `zatca-gateway.ts:54` | Only by excluding e-invoicing from the profile. The sandbox gateway never touches the network |
| `error_tracking` | `shared/error-tracking.ts` | Yes, unset |

This is what T017 and T019 are sized against, and it is nine targets rather than two routes. The one a clinic cannot avoid in daily work is `s3`, and it already has a local driver. An earlier version of this document said only two modules make outbound calls; that came from a search for `fetch(` and `axios`, which misses every call behind `timedCall`. Corrected here, in `spec.md` §2 and in `spec.md` §3.3.

**What is genuinely already offline-safe:**

- **Entitlement resolves from the local database.** `modules/entitlement/entitlement.service.ts:127` reads through `entitlement.repository.ts:4`; there is no network call in the module. Last-trusted-rights behaviour is a policy question (OD-32), not a missing implementation.
- **Readiness exists.** `GET /health/ready` (`server/src/app.ts:160`) runs the three dependency checks in `server/src/shared/health.ts`, and a worker answers `GET /health` through `server/src/shared/worker-health.ts`. T019 extends these to name the eight conditions; it does not invent them.
- **The single-server topology exists.** `deploy/compose.yaml` with its `split`, `e2e`, `autoheal` and `observability` variants, and `deploy/modes/{caddy,proxy}.caddy` for the edge. L1 is a configuration of what is already there.

## 5. Evidence each column needs

| Column | Evidence | Owner |
|---|---|---|
| L1 WAN up | OPS-01 matrix walk plus POC-001 to POC-016 | WP-01, WP-02 |
| L2 WAN down | POC-017 (WAN isolation), POC-018 (client termination), POC-022 (Redis restart) | WP-01, WP-02 |
| L3 disconnected | OPS-02 (offline challenge, stale media, delayed acknowledgment), OPS-04 (signed offline update), **new case** for the boot-without-network profile | WP-02, WP-08, WP-06 |
| Interrupted input | CARE-01, POC-019 | WP-02 T127 |
| Hosted unchanged | OPS-10 | WP-02 T020, WP-21 |
| Export and retention coverage | SEC-05 | WP-02 T118 |

The one case §32 does not have is a **disconnected boot**: start the installation with no route off the host, complete a clinical day, and show every cell that claims Commit actually commits. OPS-01 is a matrix walk and can carry it, but if it cannot, T125 proposes the case rather than stretching OPS-01.

## 6. Decisions this matrix hands to the owner

Recommendations below are mine and are marked as recommendations. None of them is applied.

### OD-32 - permanent isolation and regulated availability

Four questions, and what I would recommend for each:

1. **Which offers may be sold for a disconnected installation?** Recommend: only capability the installation can already run with no phone-home, listed explicitly on the offer, with the features it cannot have named before purchase rather than discovered afterwards (§6.3: "disclose unavailable features before purchase").
2. **How long may a disconnected installation operate?** Recommend: clinical operation never expires. A last-trusted-rights horizon applies to *commercial* change only (new modules, new seats, new subscriptions), not to the clinical record, so a clinic that cannot reach us never loses access to its own patients' records. The horizon length is yours to set.
3. **Clock exceptions.** Recommend: detect a clock that moves backwards and record it; never refuse a clinical write because the clock is uncertain; mark commercial and e-invoice evidence as clock-uncertain and require an audited correction before it is exchanged.
4. **The exchange procedure.** Recommend: a signed, dated, replay-protected file carried by the clinic (USB or any file transfer the clinic already uses), imported manually with an audit record, one direction at a time, and never an automatic background exchange.

### OD-41 - draft recovery and concurrent care

Three questions, and what I would recommend for each:

1. **Draft confidentiality.** Recommend: clinical drafts stay in protected session memory by default and never in browser storage, telemetry or logs, which is what §6.4 already requires. No exception for convenience.
2. **Retention.** Recommend: no persistent draft recovery in the first local release. The draft is cleared on logout, expiry or context change, and the user is warned before loss. Persistent recovery would need approved encrypted, scoped, expiring storage with purge tests, and that is a separate decision with its own evidence.
3. **Clinical conflict between two clinicians.** Recommend: the expected-revision check decides; the second writer is refused with an explicit conflict, a reload, and a reviewed reapplication. No silent overwrite and no automatic clinical merge, which §6.4 also requires.

## 7. What this file does not do

- It does not change any code, deployment setting or the register.
- It does not decide OD-32 or OD-41, and it does not fix an offline interval, a retention period or a conflict rule.
- It does not promote any conditional requirement. FR-077 to FR-083 keep governance links only.
- It does not claim any cell is verified. Every cell is a specification until the evidence named in §5 exists for a recorded SHA.

## 8. Next reviewable pieces

1. `spec.md` - the package specification around this matrix, §39 sections 1 to 8.
2. `plan.md` - task order for T016, T017, T018, T019, T020, T118, T121, T125, T127 against the changes in §4.
3. `tasks.md` - child IDs `WP-02-T016-01` upward with owners, tests and evidence slots.
4. `acceptance.md` - OPS-01, OPS-06, OPS-10, SEC-05 and CARE-01 as they apply to this package.
