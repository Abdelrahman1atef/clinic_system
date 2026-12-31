# Feature 079 · Central progress register

[Frozen Revision 3.1](master-plan-r3.md) §§8, 26, 28, 29 and 40 govern this record. WP-23 maintains it. Owner authorized WP-23 completion and WP-01 specification on 2026-12-15 and settled the WP-01 readiness items on 2026-12-16: execution lead, evidence retention at 12 months and a physical Windows x64 host. The owner withdrew the four-reviewer condition the same day; review is the pull-request review under rule 8 of the engineering rules. Implementation is under way: the owner authorized it on 2026-12-16 ("start the plan"), and [docs/feature079.md](../../docs/feature079.md) records that authorization. The tables below are trace views of the master. Change ownership or dependencies only in the master through approved change control. T032 receives no execution credit.

| Scope | Executable | Implemented | Verified | Accepted |
|---|---:|---:|---:|---:|
| Mandatory | 112 | 0 | 0 | 0 |
| Extensions | 22 | 0 | 0 | 0 |
| Active total | 134 | 0 | 0 | 0 |
| Conditional and future reservations | 9 | — | — | — |

Those zeros are the task roll-up under §40, and they are correct as **accepted** evidence: a task counts only when every child qualifies with a run record, and the run records that exist are the six GOV-01 documentation rows, the WP-03 document and build rows, the one shell proof row at the end of this document and the five WP-05 rows written on 2026-12-25 - none of them accepted. They are not a statement about the code. Work-package state is recorded separately below, because the two questions - what is on master, and what has been accepted - have different answers today.

## Work-package state, 25 December 2026

Checked against master `745ae06` on 25 December 2026. The package states were re-read against the tree that day, task by task, and twelve packages the earlier reading called "not started - no code" are **partly present**: their modules are on master and what their tasks add is not (issue #765 names each with its file evidence). Refreshed from the 23 December reading against `ad930af7`: WP-15 closed its last two children and T122 landed in full, so it moves from partial to done. **Re-read on 26 December 2026 against `97a31e64`**, and again the same day against `79ef1e30`: WP-12's row was rewritten with its children's commits and stayed partly present on T078-03 alone, the SCALE-01 growth rehearsal - and then T078-03 landed (#800, `79ef1e30`), which is the last child, so **WP-12 moves to done by its own criterion and the tally moves with it**. A package's state follows its criterion rather than its newest merge, which is why the row moved on the merge that met the criterion and not on the ones before it.

**The owner changed the acceptance rule on 25 December 2026.** His words: "كلامك هو اللي بيقفل البند مش ورقة" - what closes an item is the word, not a piece of paper. His own statement that a step worked is an accepted completion; the `EV-` records stay as evidence wherever they exist, and a missing record no longer holds a package open. Nothing is reopened on the strength of a missing file, and no run is asked for twice. Items that move because of this are named in their row with the date and what he said.

These are packages, not tasks, and "done" means the package's own completion criterion is met with its work on master. Acceptance is a separate column, and since 25 December 2026 it is **not gated on an `EV-` record**: the owner's own statement that a step worked is an accepted completion, and one row - WP-01 - now carries that word. The run records stay what they were: the evidence, wherever they exist (the GOV-01 documentation rows, the WP-03 document and build rows, the WP-27 shell proof row and the five WP-05 rows written below), and still the reason §40 does not let code stand in for proof where a record is owed. What changed is what holds an item open, not what a record is for.

**Re-read 29 December 2026 against `7c61184e`.** No row in the state table moves: the five packages are still done by their own criterion, the four are still partial and the six still have no code. What the rows below now name is the harness work merged since the 28 December reading. **WP-06**: the T023/T024 qualification harness (`b601112c`, #1082); the migration bound inside the test harness (`9f6f7131`, #1089), so a `prisma migrate deploy` that stops making progress ends with a named cause instead of holding a job open with no red and no green; and the case that now reads a row whose state comes from a variable (`313aeb61`, #1090), so the five rows written `-State $state` - T023-A1, T023-A2, T023-A3, T024-R1 and T024-R2 - are checked rather than skipped. **WP-21**: the T042/T043 qualification harness (`8e0285a4`, #1084) and this register's row for it (`95822773`, #1087). The G19 note below was stale in the direction that matters, saying nothing in flight covered secure LAN and discovery while this document's own WP-06 row recorded the join landing as `36ba4d52` (#1028); it is corrected below.

**Re-read 28 December 2026 against `a532a4c8`.** Six rows below were stale, and one of them cost a round of work: WP-06's row did not say that its first slice - the update gate - has been on master since **22 December 2026** (`521d7f68`, #409), so a package that was already built was built again. The corrections, each with the commit that already did it: **WP-04** was listed as "not started - no code" and has `server/src/shared/installation-identity/` and four test files on master (`69b902eb` T031-03, `abecb1aa` T031-05, `7d03e4a6`); **WP-13**'s isolation proof is not "in review" but merged (`e846e9aa`, #904); **WP-16**'s "none of those models exists on master" is false - `model Warehouse` arrived with `5b5bee22` and `model AccountingStockAllocation` with `19e8835c`; **WP-07**'s permanent grants landed as `model FeatureGrant` in `4e244d4e` (#963); **WP-18**'s purchasing workspace landed in `0291874a` (#859). WP-10, WP-11, WP-17, WP-19, WP-20, WP-22, WP-25, WP-26 and WP-28 have no package directory to check a task table against and are left as they were.

| State | Packages | Count |
|---|---|---:|
| Done by their own criterion, on master | WP-01, WP-12, WP-15, WP-23, WP-27 | 5 |
| Partial - code on master, criterion not met | WP-02, WP-03, WP-05, WP-06 | 4 |
| Partly present - modules on master, the package's tasks open | WP-04, WP-07, WP-09, WP-10, WP-13, WP-14, WP-16, WP-18, WP-21, WP-22, WP-24, WP-25, WP-28 | 13 |
| Not started - no code | WP-08, WP-11, WP-17, WP-19, WP-20, WP-26 | 6 |
| Accepted | WP-01 (the owner's word, 25 December 2026) | 1 |

| Package | What is on master | What its criterion still needs |
|---|---|---|
| WP-23 | T001–T005 and T124 as documentation, GOV-01 A–F accepted 2026-12-15 | Nothing outstanding for its own criterion; this register is the artifact it owns, which is why the state above is maintained here |
| WP-27 | T021 and T022: `desktop/src/` (main, preload, navigation, `ca.js`, `address.js`), the NSIS installer, the elevated trust step, the hand-off, the rotation and the undo, the UAC premise | One `EV-` record, the shell proof row below, and it is **Not accepted**: **Implemented and Verified, not Accepted** |
| WP-01 | Specified only: spec, analysis, acceptance, approval, quickstart and the Linux harness. **Acceptance is satisfied by the owner's own runs**: on 2026-12-24 he reported the point closed on his Windows 11 PC and his Windows 10 VM ("احنا قفلنا النقطة دى من جهازى و VM"), so the run records are his and no machine run is owed. **Closed on his word, 25 December 2026**: his statement that the point closed on his PC and his VM is the acceptance, no `EV-` record is owed for it, and **nothing is pending from him on this package** | The M1 run is **the owner's**, not ours: POC-001–024 are covered by evidence he produced on his own PC and VM, and the harness is not scheduled for a run by this lane; the 23 December field run he did himself is recorded below ([WP-01 owner field acceptance](#wp-01-owner-field-acceptance-23-december-2026)) |
| WP-02 | T016-01 (`DEPLOYMENT_PROFILE` and its guard set, `server/src/config/env.ts`), T016-02 (queue namespace from the installation, `server/src/shared/queue-connection.ts`), T017-01 (cloud-only routes refused and the nine outbound decisions, `server/src/shared/profile-routes.ts`), T118-01 (retention classification, #145), T019-01 (the eight §6.2 conditions diagnosed, `server/src/shared/connectivity.ts`, #144), T018-01 (the ownership registry, the lease and `process-role` gating, `server/src/shared/job-ownership.ts`, #143), T121-01 (the scheduler inventory, the queue-isolation case and the `LOG_EVENTS` catalogue check, #530), T125-01 (`availability-matrix.md`), T020-01 (the hosted profile's own properties pinned in `server/tests/deployment/hosted-profile.test.ts`: the capability record key by key, no cloud-only or financial prefix refused, the Redis queue driver resolved from an unset `QUEUE_DRIVER`, and the eight §6.2 conditions) | T127-01 is partly on master (#146), **T020-01's end-to-end walk is still open** - OPS-10 asks for a hosted installation exercised against this build, which is a walk and not a test, so it needs the owner's hosted environment and is what the `EV-T020-nn-OPS-10` record will name - and **T125-02 is now signed on its decisions and still unsigned on evidence**: OD-32 and OD-41 were answered by the owner on 2026-12-24 and are recorded in the matrix §6, and OPS-01 has still never been walked, so every cell stays Proposed. [`availability-matrix.md` §9](work-packages/wp-02/availability-matrix.md) records the per-cell disposition against `9c8dda2`, the five cells the code now contradicts, and the condition OPS-01 must add to carry the disconnected boot |
| WP-03 | T061, T062, T063, T064 and T128 as documents: `builds.md` (supported releases, editions and architectures), `manifest.md` (the clinic payload's component inventory, generated by `manifest-gen.mjs`), `qualification-x64.md`, `qualification-arm64.md` and `redis.md`. All five rewritten on 23 December against the native delivery path, because the 16 December versions described the compose stack | The documents are complete as documents; what their criteria still need is measurement, and each names it. T061: every row is traceable, and the client-edition claim rests on the owner's machine alone. T062: the version check its exit condition requires does not exist (#497, routed to the installer lane because it is a payload and workflow change), the build is now timed on the machine that builds a payload (run `51317759731`, 4 min 32 s end to end) while the memory floor and the runtime floor remain unmeasured, and rows 2-6 of `qualification-x64.md` have no hardware - each row names the machine that closes it: his own Windows 10 x64 VM for row 5 (release not yet recorded), a VM for rows 3 and 4, a Windows 11 Pro host somebody owns for row 2, a buyer for row 6. T063: ARM64 is planned and not proved - the blocking prerequisite is that EDB publishes no Windows ARM64 PostgreSQL archive, and the host is no longer the gap because GitHub hosts Windows 11 Arm64 runners; the row's closure is a one-off run on `windows-11-arm` that fails on the missing archive and so demonstrates the block (#507). T064: decided and written - a clinic installs no Redis, so no Redis licence is disclosed to a clinic. Three notice questions in `manifest.md` §6 are unverified and filed as #496 |
| WP-05 | T036-01, T038-01, T039-01, T040-01 and T071-01: `deploy/backup/` manifest, age-encrypted dump, documents mirror, `target-guard.sh`, restore and the rehearsal. **T036-02 and T038-02 are on master too**, and were listed here as gaps: the backup's age, last success and recovery point as numbers (`server/src/modules/backup/backup.service.ts:102-104`, `server/src/shared/backup-heartbeat.ts`, reported beside readiness and never as one of its dependencies at `server/src/app.ts:197-204`), and the custody record read-only over HTTP (`server/src/modules/backup-key/backup-key.routes.ts:13`) and written only by `cli/custody-record.ts` on the owner connection | The five `EV-` rows below are written - T036-02, T038-02, T039-01, T040-01 and T126-01 - and **none is accepted**: each says what it proves and what it does not. What the package still needs is two measurements, and neither is code: the **removed-media test** for SEC-06 (`storage-protection.md` §7) and the **clean-host restore drill** for DR-01, both needing hardware, with their closing conditions in #738. **Both are suspended on the owner's word of 25 December 2026** ("فكك منها الوقتى سيبها معلقه" - leave it suspended, pending hardware): the package stays open with both items untouched, and neither holds anything else up. The drill is described in #786 as a record - what it needs and why a restore nobody has drilled cannot be sold - and nothing waits on it.  OD-34 leaves live-storage encryption decided rather than qualified; its incident-authority half was answered on 2026-12-24 - the clinic's Owner alone, recorded in the audit log. **What the restore path cannot yet claim, recorded 29 December 2026.** The fence #1034 asked for landed in #1041 (`b2b73a92`): the writers are stopped for the swap, and the stop is read as a state rather than believed from an exit code. Two causes stay open and neither is a wording problem: #1046, where the API's pool keeps the sessions it opened against the old database and every one of them answers `Database clinic_system does not exist` until it reconnects - the same 503 seen from the other end; and #905 with #903, where a restore cannot swap the documents directory because renaming `Uploads` needs DELETE the recovery service does not have, and `mkdir -p` cannot create a directory on an absolute Windows path in the shell the clinic runs. Until those close, a restore is proved for the database and not for the document store, so nobody may say that a restored clinic keeps its documents or its uploads. |
| WP-06 | **Slice 1 - the update gate - is on master since 22 December 2026 as `521d7f68` (#409)**: `server/src/cli/update/{cli,machine,manifest,refusal,signature,trust}.ts` and the eight files under `deploy/windows/update/` (`verify-update.ps1`, `prove-update-gate.ps1`, the manifest-signature and gate-room cases), and the join landed as `36ba4d52` (#1028). T029-01 (local trusted HTTPS), and beyond the slice: the NSIS installer, the elevated trust step, uninstall, and the native stack with services and ACLs (`deploy/windows/native/native-stack.ps1`). **The T023/T024 qualification harness is on master (`b601112c`, #1082)**: `deploy/windows/qualify/qualify-clinic.ps1` walks every row the two tasks name and writes the record itself, `test-qualify-clinic.ps1` holds the rules over the rows the script actually writes, and `server/tests/deploy/qualify-clinic.test.ts` holds the file's shape | Signing is **not** a prerequisite any more: the owner deleted the condition on 2026-12-27 (no certificate, and the installer shows the Windows SmartScreen warning at install time, which he accepted), and T133 is removed from T029's prerequisites in the frozen master with its fingerprint re-recorded. The trust a joining device needs comes from the pairing exchange carrying the host certificate's fingerprint, so it pins what it is given instead of verifying a chain it cannot reach. Signing is not a prerequisite for **pairing**, and it still is for **updates**: `trust.ts` refuses an update without a certificate, and that gate is untouched by the owner's decision. Still missing: **applying** an update (slice 2 - the pre-migration backup, the phase markers, the restart and readiness), repair and rollback (slice 3), and the T023/T024 qualification, which **landed as the harness and not as the evidence**: on a machine where the clinic answers and with no Owner session the harness can measure two rows (T024-R1, T024-R2) and it records the other eleven blocked with what each needs, so the merge does not move the eleven - they stay blocked until somebody has a printer, a scanner, a second computer, a patient fixture or an Owner session. What the merge does prove is that the harness's rules hold and that they can fail: `-ProveItBites` puts four defects back one at a time - a row that says passed while its evidence says what it needs, a summary that counts every row as a pass, and a row that takes its state from `$state` above an assignment that resolves to `passed`, and a row written `passed` first with a conditional `failed` after it - and the Windows lane runs all four, with the guard that a run failing for the wrong reason is not counted as a proof. The test harness itself now bounds its own migration too (`9f6f7131`, #1089): a `prisma migrate deploy` that stops making progress ends with a named cause - the deadline, the engine's own ten-second advisory-lock bound, a lock timeout, a statement timeout, or the migration's own failure - instead of holding a CI job open with no red and no green. That guard's exit-1 path executed for the first time on 29 December 2026 (`737de4e2`), and the case that keeps it is a static check on the workflow: it proves the success exit is present and last, not that every failure path stops before it. The gate refuses what it cannot verify; nothing yet acts on an accepted package. **One installer file, two modes** (§7.5's signed host installer and workstation installation option; the owner's 25 December decisions recorded on #492): *clinic host* - the reception machine, which creates the clinic, the database and the first user and owns the backups - and *join an existing clinic* - every other machine, which takes a pairing code, trusts the host's certificate and joins over the clinic's own network. Joining must never offer to create a clinic, and the create path is refused in join mode rather than only hidden; the path to the second machine is #492 **OD-15 was answered on 29 December 2026: any Windows.** The matrix has 7 rows and 2 are measured, the runtime floor is Windows 10 or Server 2016, and every unmeasured release becomes a support claim with no record - see [the 29 December decisions](#owner-decisions-recorded-29-december-2026-the-seven-od-questions) |
| WP-07 | **Partly present** (was listed as not started): `server/src/modules/entitlement/` 10 files / 1 033 lines, `subscription` 9 / 2 040, `limit` 5 / 627, `plan` 6 / 303, `usage` 6 / 220, `trial` 6 / 220 - the commercial machinery T065-T070 extend | What T065-T070 add on top of it: the approved dependency graph (T066), **permanent grants (T067) - landed as `model FeatureGrant` in `4e244d4e` (#963)**, and **extended subscriptions (T068) - landed as `SubscriptionKind` with the kind guards, migration `20261227145000_subscription_kinds`, tests `subscriptions/subscription-kinds.test.ts` and `entitlements/software-grant-lapse.test.ts`**; still to add are idempotent fulfilment (T069 - the fulfilment attempt record landed with its resume path and a concurrency-safe open; what stays open is atomicity between the attempt and the grant, #1210), and the grandfathering/refund cases (T070), plus T129's precedence contract and T130's price history |
| WP-08 | **Not started - no code.** No package documents of its own on master, which is why the **proof of possession** T033 owns had nowhere to live: [acceptance.md](work-packages/wp-08/acceptance.md) is a stub holding that guarantee and nothing else, and the package's own documents replace it when they are written | T033 (signed offline entitlement verification), T034, T035 and T086 - the entitlement is not built, and until it is the registration WP-04's T031-03 records takes no proof (WP-04's acceptance says so in as many words) |
| WP-09 | **Partly present** (was listed as not started): nine `server/src/modules/platform-*` modules, ~5 000 lines - `platform-auth` 1 661, `platform-tenant` 1 039, `platform-billing` 907, `platform-audit` 507, `platform-lifecycle` 336, `platform-admin` 223, `platform-support` 182, `platform-health` 115, `platform-settings` 59 - and 18 platform/admin pages in `client/src/pages/`. T090's specification merged as `b2b8794` (#732) | T083-T085, T090 and T091 as the package defines them: commercial capability configuration, the unified customer profile, installation health monitoring, the extended permission and audit controls, and the acceptance of the whole console |
| WP-10 | **Partly present** (was listed as not started): `server/src/modules/platform-support/` 5 files / 182 lines - support actions and factor resets behind `requireStepUp` (`platform-support.routes.ts`) | T087's release catalogue, T088's authorized support tickets and diagnostics as specified, T089's revenue and service-cost reporting; no release-management module and no ticket model is on master |
| WP-12 | **Done by its own criterion.** T077-01's specification `b2b8794` (#731); T078-01's second-branch starter `73764ee7` (#773) - `branchCreationEligibility` is what the screen reads before the form and what the write refuses with, and `server/tests/branches/second-branch.test.ts` proves the copied price list and the branch-scoped onboarding card; T078-02's membership and cross-organisation cases `745ae06` (#753); T079-01's `BranchSpecialty` `97a31e64` (#779) - the table, the subset rule, inherit-on-absent, the cascade when the organisation drops a specialty, and the per-branch offer the service list reads; T080-01's `Department`, `DepartmentMember` and `DepartmentService` `006823fb` (#788); **T078-03's SCALE-01 growth rehearsal `79ef1e30` (#800)** - `server/tests/branches/growth-rehearsal.test.ts` provisions a clinic the way self-service sign-up does, records the baseline records through the product's own endpoints, grows it to two branches and three members the same way, and re-reads every record field by field | Nothing outstanding for its own criterion. **Implemented and Verified, not Accepted**: no `EV-` record exists for any child. Two things the rehearsal records rather than hides: the baseline holds **seven keys for the six records** [acceptance.md](work-packages/wp-12/acceptance.md) §1 names, because the appointment is recorded twice - past and ahead - which is what makes the growth leg meaningful, and the chart's record is `teeth`; and the growth step that moves the ahead appointment to the new branch cannot be done by the product at all, which is issue #799 with a red-when-fixed assertion holding it. The two cases that need a member's own session - the receptionist refused a clinical write, each member seeing only their branches after sign-in - are named in the suite as absent, because a new person is a membership awaiting a mailed invitation (`user.service.ts:171,186`) and the rehearsal does not drive that path |
| WP-13 | **Partly present, re-read 26 December 2026 against `d01b9463`**: `server/src/modules/report/` - `report.dashboard.ts`, `report.revenue.ts`, `report.appointments.ts`, `report.patients.ts`, `report.outstanding.ts`, `report.historical-refunds.ts`, `report.csv.ts`, and the composition T081 adds: `report.composition.ts`, `report.drill.ts`. **T081-01 to T081-03 are on master** (#883, #891, #896): one answer composed of the reports with each figure carrying its source, its window and its level; the three depths; and the period beyond one day. The figure `kind` T081-03 needed for the screen is declared on the composition and carried through the drill (#897). | T082-01 (the consolidation across a group's clinics) is **deferred by the owner's OD-30 answer**, "no cross-clinic reporting for now": it is not built and the row above does not wait on it. T082-02, the isolation proof, **is on master** (`e846e9aa`, #904) as the two case files `server/tests/reports/isolation.test.ts` and `server/tests/architecture/organization-pin.test.ts`: the answer never crosses clinics, and the enforcement - one pinned client, `app.organization_id` from the request context - is held by a case that reds on a second client. |
| WP-14 | **Partly present, re-read 26 December 2026 against `d01b9463`**: `server/src/modules/notification/` - `notification.listeners.ts`, `notification.activity.ts`, `notification.bills.ts`, `notification.controller.ts`, `notification.constants.ts`, `notification.repository.ts`, `notification.service.ts`, `notification.delivery.ts`, plus `shared/notification-cursor.ts` and `shared/notification-native.ts`. **T092's children are on master**: T092-01 the keyset cursor, `unread` demoted to a filter and `skip` kept for one release (#825); T092-02 the native redaction, failing closed and covered by a registry walk (#826); T092-03 the preference table with its `NON_SWITCHABLE_TYPES` set from the owner's 26 December answer (`schema.prisma` `NotificationPreference`, `tests/notifications/preferences.test.ts`); T092-04 the native contract, asserted in `tests/notifications/native-redaction.test.ts`. **T096 is merged** as #876 (`notification.delivery.ts`, the `NotificationDelivery` rows and the stale-window rule). | What the package still has open is T093/T094 (the Windows-native APIs and the tray), T095 (the administration and preference surfaces) and T097 (the offline delivery and performance proof). |
| WP-15 | T098-01 (#438): `core.inventory`, `core.procurement` and `core.equipment` as capabilities of their own - the registry entries, their permission pairs, the per-organisation grant migration and the role labels. **T098-02 (#624, merged `d163a270` on 24 December)**: the operational stock path for a clinic that bought inventory and not bookkeeping - `stockBook` returns the clinic's one book row whether or not it is activated and creates it un-activated when there is none, the four stock and supplier writes accept the capability's own `prepare` pair as well as accounting's, both real paths (`openLocalBook` and `prepareBookSetup`) complete an uninitialised book instead of activating it as it stands or refusing it, and the two permission-matrix rows that record the writes, beside the five read rows #628 added. **T122-02 (#632, partly)**: the book's one opening now carries the stock the clinic kept before it had a book - inventory debited and opening-balance equity credited per branch, one item per stock balance reconciling the two, read back out of the event on a replay so the payload stays identical. It is the same `book`/`opening` event OD-21 describes, not a second one. **The rest of the package, 25 December**: T098-04 (#707, `2e443c2e`) the twelve directed transitions with preview, lock, revision and comparison; T098-05 (#713, `aa21c7b5`) the boundary proof over two clinics and the four access states; T122-01 (#715, `dab5d171`) the mapping table written as evidence before the run; T122-02 and T122-03 (#716, `17a7bb5a`) the opening and the closed-period reconciliation; T122-04 (#720, `a52f4d8a`) the cutover runner, once per organisation, resumable and refusing rather than half-applying; T122-05 (#726, `8c0ac0a7`) the rollback drill, with the rehearsal proving the cutover re-runs identically after a restore and refusing when the mapping evidence is missing | Nothing outstanding for its own criterion. **Implemented and Verified, not Accepted**: no `EV-` run record exists for any child, and §40 does not let code stand in for evidence. The two cases [acceptance.md](work-packages/wp-15/acceptance.md) held Blocked - INV-09-b and INV-12-b - were waiting on the owner's answer on the financial treatment of historical stock, which the owner gave on 2026-12-24 (OD-20, OD-21); the package's documents now record that answer instead of waiting on it, and what the two cases still need is their `EV-` record like every other - The cutover's transaction ceiling is recorded in the runner's header and was measured on a 4 000-balance book at 258 ms against a 5 s ceiling (issue #725, closed with the measurement) |
| WP-16 | **Partly present - corrected from the tree on 31 December 2026, and four children of this row were stale**: **T099, T100 and T101 are complete on master and T102-01 has landed.** T099-01 `#730`, T099-02 `#742`, T099-03 `#748` and its normalisation `#764` - `server/src/modules/catalog/` 5 files, `CatalogItem`/`CatalogItemBarcode`/`CatalogItemUnit` in `server/prisma/schema.prisma`, `server/tests/catalog/` 4 files; T100-01 `#821` - `server/src/modules/warehouse/`, `Warehouse`/`StorageLocation`, `20261226030000_warehouses_and_locations`, `server/tests/warehouses/warehouses.test.ts`; T100-02 `#845` - `AccountingStockAllocation`, `20261226040000_stock_allocations`, `reconcileStockAllocations` (`server/src/modules/accounting/costs.service.ts:139`) and the route `GET /accounting/stock-allocations/reconciliation`; T101-01 `#853` - every receipt and movement line resolves and moves a shelf (`locationsOf`/`allocate`); T101-02 `#869` - a shelf-versus-balance difference blocks the close instead of adjusting; T102-01 `#1047` and `#1049` - `AccountingStockHold`, `20261228180000_stock_holds`, `server/src/modules/accounting/stock-availability.ts`, a receipt line that can arrive held, and `server/tests/accounting/{stock-holds,stock-hold-availability,stock-receipt-holds}.test.ts` | **What is left is T102-02, T103-01, T103-02 and T137-01**: the quarantine refusal and the available figure (T102-02, #1050), lots and expiry with an eligibility rule (T103-01, #1051), FEFO beside the existing FIFO layering (T103-02, #1052) and the recall drill (T137-01, #1053). The chain is T102 then T103 then T137, so T102-02 is the only one whose prerequisite is met. **This row was corrected from the tree at `0f564fe8`** - the schema, the migrations, the module tree and the merged pull requests - rather than from this register's own earlier entries, which said T100 to T103 and T137 all remained and were wrong on four children; where this row and the tree disagree, the tree is what a plan should be built from. **OD-39 was answered on 29 December 2026: the regulated list comes in with storage profiles and the recall flag**, which un-defers #1050, #1051, #1052 and #1053 and accepts the chain T100 then T103 then T137; what stays excluded is still unnamed |
| WP-18 | **Partly present**: `server/src/modules/branch/branch.service.ts`, `server/src/modules/platform-tenant/platform-tenant.service.ts` and `server/src/modules/signup/signup.service.ts`, and the purchasing workspace - requests, quotes, orders and the read path they needed - merged as `0291874a` (#859) | Its criterion waits on **OD-24 and OD-26**, which are the owner's, not code **OD-24 was answered on 29 December 2026: one approver tied to a version of the order**, so the criterion now waits on OD-26 alone - and the preparer may approve when they hold the only approval permission, referencing #1000 |
| WP-21 | **Partly present** (was listed as not started): `server/src/modules/clinic-einvoice/` 14 files / 1 737 lines, `webhook` 6 / 532, with `message` and `consent` alongside. **The qualification harness for T042 and T043 is on master (`8e0285a4`, #1084)**: `server/tests/qualification/{rows,record,record.test,t042-t043.test}.ts` - every row the two tasks name, a record the run writes itself rather than one a person fills in afterwards, and the reconciliation scenarios driven against a real PostgreSQL | T041-T050 are qualification and tracking tasks over those features: durable external operation tracking, the messaging/consent reconciliation, the e-invoice continuity, the duplicate-prevention proof, and the measured performance run. **What the merge proves and what it does not:** T042-W1, W2 and W3 held on a real PostgreSQL - a webhook delivered twice reconciles once, a callback after abandonment does not resurrect it, a timeout leaves the operation uncertain and the poll resolves it with no second send - each asserting the counts and not only the state. The other eight rows are recorded **blocked with what each needs** (a patient fixture, Meta's WhatsApp Cloud API and a registered number, ZATCA's sandbox with the owner's credentials, a reporting view), and the merge does not move them: they stay blocked until somebody has those. The record refuses five credential shapes - a URL carrying a username and a password, an assignment to something named like a credential, a bearer token, a JSON web token and a private key block - naming the field and the shape and never the value, and it writes nothing when it refuses; it does not detect an unnamed value in prose, which its own comment says. T041, T044-T050 remain open |
| WP-22 | **Partly present** (was listed as not started): 13 operations documents under `docs/operations/` - `backup-restore.md`, `clinic-recovery.md`, `deployment.md`, `einvoicing.md`, `go-live-checklist.md`, `incident-response.md` and the rest | T051's measured hardware and capacity, T053's authority-transfer rehearsal, T054's authorized pilot and T055's release evidence; the runbooks T052 asks for exist, the measurements do not |
| WP-24 | **Partly present** (was listed as not started): `server/src/modules/signup/`, `server/src/modules/lead/` (8 files), `server/src/modules/onboarding/`, `trial` and `subscription` - the acquisition and onboarding path T138 describes | T139's safe deployment and starter configuration, T140's customer portal with module discovery, quote and dependency preview, and T141's self-service checkout into common fulfilment |
| WP-25 | **Partly present** (was listed as not started): `server/src/modules/tenant-deletion/` 6 files / 441 lines, `tenant-export`, and `platform-lifecycle` | T142-T144: the provisioning/activation hand-off, the upgrade, renewal, refund and support self-service, and the closure, retrieval and portability qualification |
| WP-28 | **Cannot tell** (was listed as not started): `server/src/modules/clinical-exchange/` 10 files / 1 517 lines exists and is a clinical exchange | Whether that module is T044's "selective transactional event synchronization" needs the module read end to end; T056-T060 (remote access, the secure gateway, cross-site projections, ownership policies, reconciliation) are absent |

## Authorization and applicability

- The master baseline and final corrections are approved. WP-23 documentation is authorized. WP-01 execution requires a separate owner decision, which nothing recorded below supplies. No package may execute a proof or modify product code under this authorization.
- OD-40 approves only the §32 method. Record T014 baseline and T047 full qualification separately. Keep failed measurements, overhead and exclusions.
- Record a blocked attempt under its proof step with change ID, authorization and repeat run IDs. T015 aggregates POC-001–024 evidence, including any failed and corrected attempts. Do not assign a second T016.
- For each release record client, build and OD-18 disposition. T050 consumes T022 plus FUT-01 when required. Mandatory scope is 114 executable tasks. Supersede affected evidence after a technology change and repeat checks through the release gate. (Amended 19 December 2026: the shell is Electron, so T022 is the Electron integration, T025 is absorbed into T021 and T022, and the 114-or-113 alternative is 114 - the arithmetic the Tauri row had. See the §7.2 amendment in `master-plan-r3.md`.)

## Documentation handoff

| Package | Current disposition | Record |
|---|---|---|
| WP-23 | Governance documentation prepared by Codex, independently accepted 2026-12-15 | [Specification](work-packages/wp-23/spec.md) · [Child records](work-packages/wp-23/tasks.md) · [GOV-01 checks](work-packages/wp-23/acceptance.md) |
| WP-01 | [Specified](work-packages/wp-01/spec.md) with [consistency review](work-packages/wp-01/analysis.md); execution lead recorded, four-reviewer condition withdrawn, evidence retention set at 12 months, host confirmed, execution not authorized | [Owner decision](work-packages/wp-01/approval.md) · [Readiness decisions](#wp-01-readiness-decisions) |
| Remaining packages | No execution assigned | [Ownership baseline](agent-prompts/README.md) |

That last row is about **specification** handoff and it still holds: only WP-01, WP-02, WP-03, WP-05 and WP-23 have documents under `work-packages/`. It is not a statement that no package has been built - WP-02, WP-05, WP-06 and WP-27 have code on master, and the state table above records what each one is missing.

GOV-01 A–F use the [saved-document review](review-r3.1.md) and [frozen fingerprint](work-packages/wp-23/plan.md). Documentation is tracked separately from product progress.

## WP-01 readiness decisions

The owner named the execution lead and the split of work in the owner chat on 2026-12-16. He agreed a reviewer shape earlier the same day when he asked for one brief per discipline, then withdrew the four-reviewer condition, so review is what it already is: the reviewing agent approves each pull request at its exact head. He answered the retention and host items the same day. The rows below record where each item stands. None of this is M1 authority or a run authorization.

| Decision | Recorded decision | Date | Status |
|---|---|---|---|
| Execution lead | Codex is the named execution lead, in a fresh session with no prior context. The owner splits the work between Codex and the assistant: the assistant prepares the inputs and coordinates, Codex executes. Anything found during the work is raised as an issue. | 2026-12-16 | Satisfied, in the owner's own words |
| Reviewer role | Withdrawn as a named-reviewer prerequisite. Four reviewers, one per discipline, were agreed at 11:17 when he asked for a brief per discipline; the owner then dropped the condition. Review is covered by the reviewing agent that reviews every pull request at its exact head and approves on the SHA, which is what rule 8 of the [engineering rules](../../docs/engineering-rules.md) already requires. No separate reviewer panel is owed. | 2026-12-16 | Withdrawn by the owner; covered by the pull-request review |
| Evidence retention | Decided: 12 months, custodian the owner, artifacts digest-stamped and linked from this register, failed runs kept as well as successful ones. The period is the owner's storage judgement, not a compliance period set by a regulator, so do not apply it as if one had. No evidence-retention period was recorded for proof artifacts before this decision, so it is a decision to apply rather than a convention to infer; the repository's other retention settings govern product data lifecycle and logs, not WP-01 evidence. | 2026-12-16 | Decided by the owner |
| Host | The owner has the physical Windows x64 machine, not a VM. It exists; it is not yet provisioned as the proof target. Windows x64 is the customer baseline by his decision; the application is not tied to it, though the notification component is Windows-native. | 2026-12-16 | Confirmed; not yet provisioned for the run |

The specification was authorized on 2026-12-15 and the T124 governance evidence is accepted; neither authorizes a run. The lead decision closes the named-lead prerequisite, and the reviewer role is covered by the reviewing agent that approves each pull request at its exact head. Still open before a run, per the [operator checklist](work-packages/wp-01/quickstart.md): written M1 authority, the host provisioned as the proof target, the approved isolation design and candidate verification at execution day.

## Run approval

Owner decision, owner chat 2026-12-16, answering the proposal that he no longer approves a SHA in advance: the run records the full SHA it actually ran against in its report, and the owner approves the result rather than the version beforehand.

- **What it replaces.** The requirement that the owner approve the exact candidate SHA before provisioning, which the [approval packet](work-packages/wp-01/approval.md), the [isolation plan](work-packages/wp-01/plan.md#execution-day-recheck) and the [execution-lead brief](../../docs/agents/wp-01-execution-lead.md) carried until this decision. That pre-run approval is gone, including its moved-head rule; nothing else in those documents is relaxed.
- **What still holds.** The run must record the full SHA it ran against. The evidence is valid only for that SHA. A later commit means the evidence does not cover it. Written M1 authority, the isolation requirements, the refusals and the stop conditions are unchanged.
- **The trade, stated plainly.** The evidence is now bound to a recorded SHA rather than an approved one, so a reader has to trust the record instead of a prior approval. That is the cost of the decision and it is not recoverable by reading the dossier more carefully.

## WP-01 owner field acceptance, 23 December 2026

The owner installed the product on his own Windows machine, used it, and reported that it runs and that performance is good. His words in the owner chat: "Wp01 شغال عندى و شغال حلو جدا ... و الاداء كويس و حلو اوى" - WP-01 runs on my machine and runs very well, and the performance is good, very good.

- **What this records.** The first acceptance of the WP-01 outcome by the person the package exists to earn it for, and the first time the installed product has been exercised by its user on a real machine rather than by CI. It answers the risk this register could not answer before: that the thing installs, and that the person it is for can use it.
- **What it does not record: no `EV-` row.** POC-001–024 still have no run records, and §40 counts a task only when every child qualifies with one. The roll-up stays at zero accepted and this section does not move it.
- **It is not the M1 run.** [Run approval](#run-approval) replaced pre-run SHA approval with a recorded SHA and the owner's acceptance of the result. A field run the owner performs himself records no SHA, no candidate verification, no isolation design and no environment record, so it cannot stand as M1 even though it exercises the same product.
- **No measurements.** §21.1 asks for at least 1,000 valid samples per latency-sensitive workflow across three independent runs, with raw intervals, device, build hashes, workload, concurrency and calibration error preserved. "The performance is good" is an observation from use; it is not that measurement, and both latency ceilings stay unverified.
- **The harness is still unexecuted**, and the isolation cases in [POC-001](work-packages/wp-01/acceptance.md) have never been run.
- **What this side can and cannot produce.** The Linux half of the matrix runs in CI (`.github/workflows/ci.yml`, job `poc-linux`, dispatched by hand) against a real API, PostgreSQL and Redis, and covers 13 of the 23 cases with a result file per case. It cannot be the Windows half: the PowerShell runner needs a Windows host with Docker Desktop, and no Windows machine is available to this side. The owner asked for the run to be done on his behalf; it cannot be from here, and that is recorded rather than left implied.
- **POC-016 does not hold the functional run.** `wp01.ps1` writes `not_implemented` for a case with no script and continues; the run exits 1 only on a failed or inconclusive case and 2 on a partial. So the twenty-three functional cases can run with POC-016 absent, and its row will say there is no implementation. POC-016 is its own entry point and its own run (`runner/wp016.ps1`, 6 of 29 rows scored, 36 of 174 cells, exits 2 while any cell is unscored), and it goes **after** the functional run rather than before it.

So the product is accepted by the owner and the package is unproven by its own criterion. The gap is the evidence, not the product, and closing it needs a provisioned host and written M1 authority rather than engineering days.

## Operating system decision

Owner decisions, owner chat 2026-12-16: Windows is the baseline for customers and the first proof target; Linux is for internal use, to experiment on freely; and a customer may run a Mac rather than Windows, which makes macOS a customer platform.

- **Windows x64 is the customer baseline and the first proof target.** That is why the proof target is Windows x64 - first, not only - and why the master classifies "Windows x64 infrastructure" as scope F. It is a customer decision, not a constraint on the application: nothing requires the application to run only on Windows. One component is Windows-native by requirement - notification delivery, ADR-014, master §12.2 and the "Native Windows component" row in §7.2 - so what Linux would not carry is that notification work rather than the application itself. The only environment measured so far is the owner's own Windows machine (master §4.4).
- **Linux is internal and development use only.** It is not a customer support commitment, and it adds no packaging, installer, service or notification work. The application already runs on Linux today - the images build on `node:24-alpine` (`server/Dockerfile`), the service topology is in `deploy/compose.yaml`, CI runs on `ubuntu-latest` and the development host is Render (`render.yaml`) - which is how that internal use happens, so nothing new is needed for it.
- **macOS is a customer platform.** Customers may run a Mac rather than Windows, which is normal, so macOS is a customer platform and not a candidate. Windows x64 remains the first proof target because that is where the baseline and the only measured environment are: first, not only. macOS needs the same layer Windows gets - the signed installer, service supervision, updates and rollback, and native notification delivery. The application, schema, migrations, RLS, the browser client, PostgreSQL and Redis already carry over. The operations scripts are the closest part of the stack to macOS: `deploy/backup/restore.sh` is `#!/bin/sh`, and `deploy/scripts/` is bash that macOS ships as 3.2, with nothing in them that needs bash 4 - no associative arrays, `mapfile`, `readarray`, `coproc` or `${var^^}` - so they need no rewrite for macOS. That host layer for macOS is not estimated or scheduled in this record.
- **What this changes in the plan.** macOS is a customer platform with no active requirement, and separating it from Linux is the change-control step that follows. Three deferred entries cover it, all in the frozen master: FR-077, "Implement a macOS client where approved" (:713) with FR-077a, "Implement a Linux client for internal and development use" (:714); the class-B scope rows at :145-146; and the same two items under "Preserve for future implementation" (:3453-3454). The premise FR-077 waits on - approval - is now satisfied for macOS, but it cannot be promoted as written, because it pairs macOS with Linux and Linux is explicitly not a customer platform. Separating the two means editing `master-plan-r3.md`, which is frozen with a pinned fingerprint, so that is change control rather than a docs PR. **Done in #209, under change control:** the three entries are split - FR-077 is the macOS client, FR-077a is the Linux client for internal and development use, and the class-B scope row and the preserve bullet read the same way. No class, gap reference or conditional entry moves, no task or package is created, and nothing is promoted beyond what the owner's answer establishes: macOS keeps class B because no task or package exists for its host layer, not because another approval is pending - the approval FR-077 names is the one the owner gave on 2026-12-16 - and Linux stays internal. The WP-23 fingerprint is re-recorded in the same change (`766cc9dd`).

The frozen master carries the #209 split and its fingerprint is re-recorded in the [WP-23 plan](work-packages/wp-23/plan.md).

## Edition protection decision

Owner decision, 2026-12-18: **OD-34 is closed.** Windows Home is a supported edition and the product does not require a volume-encryption state - a clinic may run on any Windows, encrypted or not. Enabling device encryption or BitLocker is a step the clinic may take on its own, not a requirement of the installation and not something the application reads or checks.

- **What it settles, and what it does not.** `master-plan-r3.md:1819` allows two outcomes where full-volume encryption is unavailable: qualify an approved equivalent, or exclude the configuration. The owner chose neither - he set the minimum protection himself, at a level that does not include encryption at rest on the disk. §19.6's requirement is therefore superseded for the disk by this decision rather than satisfied, and the frozen master is out of step with it. **Open item: a master amendment adding that third outcome and recording OD-34 as the decision that chose it.** Until it lands, no document may describe a supported edition as qualified against §19.6.
- **What it does not touch.** The backup encryption stays exactly as built: the local backup that ships with the product is core and not a tier - every dump, manifest and document is age-encrypted to the clinic's key before it reaches the target, and the private key is not on the host. "Without encryption" was about the disk, not the backup, and no document may read as though that local encrypted backup were optional.
- **What the clinic is told.** The condition is written in the clinic's own sentence in [WP-05 storage-protection.md](work-packages/wp-05/storage-protection.md) §5, including that a disk taken out of an unencrypted machine is readable.
- **What remains open in OD-34.** Incident authority is not addressed by this record or by WP-05.
- **Evidence.** The matrix and the removed-media test specification are in the same document; the test measures what an unencrypted machine exposes rather than gating a qualification, and it is recorded as unrun.

## OD-20 decision, 23 December 2026

Owner decision: **OD-20 is closed. An accountant reads inventory and does not move it.** His instruction was "المحاسب يقدر يشوف بس خلى محدود منطقيا" - the accountant can see, but keep it logically limited - and he asked for the outside comparison before settling the boundary. The answer below is the shape Xero, Fiskl, Veeqo and Partsemble converge on, which is why the boundary is stated as two lists rather than a scope.

- **Gets:** view stock, quantities and balances; view cost and sale price; view purchase orders and suppliers; run and export reports.
- **Does not get:** edit a quantity, make a stock adjustment, change a price, add or edit a supplier, approve a purchase.
- **Why the line is drawn there.** What is being prevented is an accountant adjusting a balance so that a report agrees. Every action in the second list changes a number that a report then reads, and none of them is needed to read one.

**Where the code stands against it at `4378fe88`.** The matrix gives the accountant no cell at all on `inventory`, `procurement` or `equipment` - #438 made the three resources Owner and Admin only - and it holds nothing on `accounting` either. So the second list already holds and nothing has to be revoked; the first list is not granted yet, which makes this decision a grant to add rather than a permission to take away. The grant belongs on `read` and never on `prepare`, and the `prepare` and `approve` rows stay exactly as #438 wrote them. Whether cost and sale price ride on plain `read` or on the `financial` scope the matrix already uses for money visibility (`reports:read` is `financial` for the accountant) is a choice for the change that makes the grant, not a second owner decision.

**One decision, two dates, two angles.** OD-20 keeps a single identifier. This record is the **permission shape** - who may see stock and who may move it. The 24 December answer is the **consequence for the books** - stock posts into the clinic's one book, one set of numbers, never a second ledger. They are the same decision seen from two sides, not two stock policies: the stock-book work cites the 24 December half of this same OD-20, so nothing needs reconciling and no reader has to decide which one is current.

**What was still open then.** At the 23 December record, OD-21 - the legacy stock migration and the accounting cutover - was untouched, and the frozen master still listed OD-20 as open at `:3044`. Both were answered on 24 December: OD-21 by the same one-book, one-reconciled-opening answer, and OD-20 by the consequence for the books this record's next section describes. The master still lists them as open because a master amendment is change control; that is the only sense in which they remain open, and the paragraph above is what settles them.

## G19 coverage note, 23 December 2026

G19 "Secure LAN and discovery" is P1, suite ENV/WIN, reached by T029 (WP-06) and T046 (WP-21). It is the boundary a second machine on the clinic's network crosses: trusted HTTPS that another device accepts, pairing, discovery and the firewall. **What covers it now, and what does not.** The join landed on 28 December 2026 as `36ba4d52` (#1028): a machine that is not the host takes an address and a pairing code, refuses a host whose certificate fingerprint is not the one the code carried, writes the address where the shell reads it under an ACL of SYSTEM and Administrators, and opens the clinic it joined rather than the one its installer was built for. What that leaves uncovered is **discovery** - nothing on master finds the host on the network, so the address is still typed - the firewall's remote-address scope (his decision, #1078) and T132's recovery and transfer. The sentence that stood here said nothing in flight covered the boundary; the WP-06 row below has recorded the join since the merge, and the two disagreed until this correction. Since 2026-12-27 no certificate gates it: the joining device pins the host certificate's fingerprint, which the pairing code carries (owner decision, 27 December - the signing condition is deleted).

The owner named multi-device as the destination he is aiming at - several devices on the clinic network, one host, each person signed in as themselves. That destination is spread across four places, not one package: WP-06's pairing half of T029 (T029-01 delivered the host's trusted HTTPS, and the join landed as `36ba4d52`, #1028), WP-04 (T031 installation identity and registration, T132 hardware recovery and transfer), WP-09 (T085 host, device and connectivity view) and this gap.

**What is not the gap.** The product is not single-user. Users, the six system roles, MFA and RBAC are built and in use, sessions live in PostgreSQL and carry many users, and the server already listens on every interface. What is missing is enrollment, not a user model.

**What has to be extended rather than undone.** Three things are baked in: the clinic address is compiled into the desktop build and changing it is a rebuild; the clinic profile refuses loopback and local origins and expects the clinic's one real https address; and the CA the host created is trusted only on the host. Each is an extension to make, not a correction to reverse.

## Coordination records

Append a scoped row when a lead is assigned or an authorized change is proposed. Link records to the child and run tables below. Preserve superseded entries.

| Record ID and scope | WP and child | Accountable lead and reviewer | Authority, date and status | Base, branch, writer, paths | Dependencies and test isolation | Handoff or supersession |
|---|---|---|---|---|---|---|
| DOC-079 governance and proof planning | WP-23 and WP-01 documentation | Codex leads both and coordinates integration. /root/independent_review accepted WP-23 documentation only | Owner chat 2026-12-15, documents only | 9481fbb28a815068bb12d0cc2bac8c2218d59255 feat/079-governance-windows-spec, Codex sole writer under Feature 079 | T124 before T117, no infrastructure | [Reconciliation](work-packages/wp-23/reconciliation.md) |
| COV-079 refusal coverage for visit documents, e-invoicing, cash counts and income | WP-01 T010, POC-016 | Codex as execution lead ([RDY-079](#wp-01-readiness-decisions)); review by the pull-request reviewer at the exact head | Owner chat 2026-12-16, documentation only, review pending | 3ca50671089aeac44768cdd44b8205f4d98a2695, feat/079-refusal-coverage, one writer on `work-packages/wp-01/` and this register | T010 after T117; cells need the isolated proof fixtures, no infrastructure before it | Reviewed like #77. Adds no canonical case or child |
| RDY-079 WP-01 readiness decisions | WP-01, T117 and T006–T015 | Codex is the named execution lead. The assistant prepares the inputs and coordinates; Codex executes. Review is the pull-request review at the exact head; the four named reviewers were withdrawn by the owner | Owner chat 2026-12-16: execution lead and split, the four-reviewer condition withdrawn, evidence retention decided at 12 months and the host confirmed; execution not authorized | a024d9eca80113f74029e84e227c22450396e0ae, docs/079-wp-01-readiness, one writer on `work-packages/wp-01/` and this register | T117 before T006–T015; no reviewer naming required | Recorded in [WP-01 readiness decisions](#wp-01-readiness-decisions): lead, reviewer role withdrawn and covered by the pull-request review, 12-month retention, host confirmed and not yet provisioned |

| Contract or migration ID | Producer and version | Consumers | Predecessor and reservation | Compatibility and recovery | Review and test evidence |
|---|---|---|---|---|---|

## Owner decisions recorded 24 December 2026 (product and commercial)

Answered by the owner in one sitting, in reply to a list of nine questions. Seven are settled and recorded here with the basis each rests on; two are visibly
open at the end and nothing is built on them until they are answered. These are not OD-numbered plan decisions except where noted - they are the commercial and
product questions the plan was built around without answering.

| Decision | What was decided | Basis, and what it settles | Where it lands |
|---|---|---|---|
| Expected clinic count, first year | **Ten.** Plan at that ceiling rather than treating scale as unknown | The answer to a question open since 17 December. It settles that the vendor-side admin tool and the paid hosted backup are needed work, not options to run by hand for a handful of clinics | WP-02's hosted profile, WP-24, and the backup option in WP-05 |
| Desktop shell and the browser | **Both.** The desktop app sits beside the browser rather than replacing it | Closes the open half of the 17 December desktop decision. One local server already serves both, so the browser costs nothing and gives the reception desk a second screen | `desktop/`, `clinic.local`, and the hosted profile's own web delivery |
| Backup key: a spare held by the vendor | **One spare copy, held by us, off by default, enabled with the clinic's written consent - and no ceremony around it.** His instruction was explicitly against complexity here | Resolves the disagreement between his words of 18 December ("موافقه ان نحفظه عندنا احتياطى") and the record's reading ("no key; a lost key means unreadable"). The consent requirement is what keeps it compatible with "the data is the clinic's and we have no access to it" | WP-05 key custody, and the clinic's own restore path |
| Packaging | **One installer for every clinic, plus a signed per-clinic licence file** | His "build per client" of 17 December is superseded. One artefact to test and sign, and the feature set a clinic bought travels in the file | WP-03 T128 and the licensing model below |
| Governing law | **Egyptian law** | The half of #626 that was asked and answered. **The liability limit is not decided** - he answered the law only, so #626 stays open for that half rather than being closed with it | `LICENSE`, #626 |
| Commercial model | **Perpetual use of the version bought, plus paid updates after a year** | Matches the owner's own rule that clinical operation never expires while commercial change keeps a horizon (OD-32), and it is what a small clinic expects to buy | #625, #626, and the licence file |
| Re-activation after a disaster restore (OD-34's open half) | **The clinic's Owner alone, recorded in the audit log.** No vendor confirmation, no support code | Needs no internet, which is the point of a local installation, and it keeps the vendor out of the clinic's own recovery | WP-05's runbook, and the write-lock the restore leaves behind |

### What the spare-key decision does and does not mean

Recorded with the decision above, because the two are easy to read as one and they are not.

- **Encrypted cloud backup and spare-key custody are two separate choices.** Cloud backup is optional and paid, and the clinic owns its data. With cloud backup alone we hold only encrypted copies, the clinic keeps the means to decrypt, and we cannot recover the contents if the clinic loses all of its recovery material.
- **Spare-key custody is a separate opt-in, off by default.** Only with written consent, given at the moment the clinic enables it, may we hold a spare key and use it to help restore their backups with their authorisation. It changes who can decrypt, not who owns the data. Enrolling in backup alone, silence, or existing use is not consent to key custody.
- **The no-access promise therefore covers the baseline and names the exception.** The wording below is **proposed future customer wording, not a published term**: nothing implements the custody tier yet and no customer terms have been published. "The data is the clinic's and we have no access to it" stays true for every clinic that does not opt in.

> Proposed future customer wording: "Your clinic's data is yours. The encrypted backup that comes with the product runs on your own machine, you hold the key to it, and we cannot read it. An extra encrypted copy kept in the cloud is optional and paid, and we cannot read that either without your written consent. If you ask us to keep a spare key we can help you restore your data - that is the only case in which we can."

**Not resolved here, and deliberately not promised:** what exactly the consent covers, and what happens to the spare key if the clinic withdraws it or stops being a customer. Neither a deletion deadline nor a recovery guarantee is written down, because neither is defined.

**Still open, and not to be built on:**

- **#430 - a sole clinic Owner who loses the authenticator.** The premise is gone on every profile, not just the desktop one. The owner decided on 24 December that the second factor comes out of the hosted version too (#694), and `capabilitiesOf` now answers `mfa: false` for both profiles - so no clinic Owner, hosted or local, has an authenticator to lose, and a lost authenticator is not a way to lose a clinic. What remains open is not the loss but the **recovery of the password**, which was never part of #430. The issue stays open until he says whether that is what he meant.
- **#604 - corrections to the shipped clinical lists.** He asked whether the question was about the clinic's own content; it is not. It is the product's own lists - drugs, diagnoses, procedure codes - that ship with a release: a correction to one of them never reaches a clinic that already installed the older release, while the clinic's own edits are untouched either way. Awaiting his answer on whether a signed content update the clinic applies and may refuse is the right shape.

## Owner decisions recorded 29 December 2026 (the seven OD questions)

Answered by the owner in reply to the plan's §33 rows. Five are answered and two stay deferred; the coordinator table below is updated to match, and the WP rows carry a pointer here.

| Decision | What was decided | Basis, and what it settles | Where it lands |
|---|---|---|---|
| OD-42 machine authentication | **Machine credentials, in the first release.** Not deferred | He rejected the recommendation of no machine credentials at MVP, and the answer is coherent with the destination he named: several machines on the clinic network, one host, and a second machine enrolling with nobody signed in at it. WP-04's spec had already decided option 2 on 26 December - a credential for identification only - and scoped it **one per installation**; that scope is what this answer moves. It is additive, because no machine principal was ever built, and option 3's control routes stay fenced | WP-04 T031 and the "one per installation" sentence in its spec; WP-09's T085 device view; the enrolment path in #492 |
| OD-33 transfer, resale and hardware recovery | **The lightest proof that still works. No approvals, no many conditions** | He said it twice in one line. It deletes the approval half and the fee and dispute rules §33 asked T132 for, and it keeps the mechanism that cannot be deleted: the superseded installation's key retired, so two installations cannot both prove themselves. The precedent for the proof is OD-34's re-activation - the clinic's Owner alone, recorded in the audit log | T132, which is not specified and is not this lane's; T132's name and the §33 row are change control |
| OD-24 purchase-order approvals | **In now: one approver, tied to a version of the order** | The recommendation, accepted. It settles that a purchase order is not a commitment to a supplier until somebody agrees to it, and that a later edit cannot ride on an earlier agreement | WP-18 T109; and #1000, which is the same refusal in shared-cost allocation |
| OD-39 medical inventory safety | **The regulated list comes in with storage profiles and the recall flag.** Not deferred | It un-defers the regulated half as well as the storage half, which the recommendation had split | WP-16 T137, behind T100-T103 |
| OD-15 Windows servicing policy | **Any Windows** - not Windows 11 and Server 2022 qualified with Windows 10 best-effort | What it settles is the support statement a clinic is sold; what it does not settle is evidence, and the section below says which rows cannot carry it | WP-06 T074 and WP-03's `qualification-x64.md` |
| OD-31 entitlement conflicts, OD-37 store authority | **Still deferred** behind the shipped module grants | He has been told that is what is being carried, so changing it is his to do | WP-07 T129 and T130; WP-24 T140 |

### What these answers contradict

Four conflicts, each against something already written or already built:

1. **OD-42 against WP-04's spec.** The spec decided this on 26 December as option 2 and then scoped it: "one per installation, where an installation is the host that holds the database, the backups and the licence. A second machine joining a clinic is not an installation." The key is minted by the host install, the private half lives in a file on the host, and the registration row is single (#938 pins that). A second machine enrolling with nobody signed in at it needs a credential of its own, so that sentence is superseded and one row is not enough. It costs a per-machine table and a key file per machine, with the ACL treatment in `installation-identity.acl.ts` reused, and the key-on-the-machine property means a workstation's key is not in the host's dump, so a restore does not carry it.
2. **OD-33 against T132's shape.** The task is named "Govern hardware recovery, transfer approval and activation rebinding" and §33 asks it for "proofs, limits, fencing, fee and dispute rules separately". Removing approvals and complications removes the approval half and the fee and dispute rules, which is a master-plan change and not a docs edit. Fencing stays: the superseded installation's key has to be retired, or two installations both prove themselves, which WP-04 §3.1 already requires. The one case still needing his word is the dead host: if the old machine is gone, the retirement cannot be issued from it.
3. **OD-24 against #1000.** #1000 is open: shared-cost allocation refuses approval by the person who prepared it, so a one-person clinic can never approve its own. A purchase order that requires one approver repeats that trap unless the preparer may approve when they are the only person holding the permission, and T109 would ship the same defect otherwise.
4. **OD-39 against the deferred chain.** The regulated list needs lots with expiry (#1051), FEFO (#1052) and recall tracing (#1053), and those sit behind quarantine (#1050) and T100-T102, every one of them filed deferred. Bringing the list in un-defers four issues and accepts the chain T100, then T103, then T137. The other half of OD-39 is still unanswered: he named the list coming in, not what stays out, and dispensing was the exclusion the plan assumed. Without a boundary T137 has nothing to qualify against.

### Decisions taken by the lane, 29 December 2026

Three consequences of his answers were settled here rather than queued, because each follows from something already decided:

- **T109: the preparer may approve when they hold the only approval permission.** OD-24's one approver would otherwise repeat #1000, where shared-cost allocation refuses the preparer's approval and a one-person clinic can never approve its own. The implementation references #1000 so the two cannot drift apart, and the case is a clinic with one person holding the permission.
- **OD-42 is built per machine.** A per-machine table and a key file per machine, reusing the ACL treatment in `installation-identity.acl.ts`. WP-04's sentence "a second machine joining a clinic is not an installation" is **superseded** by this answer, and it is recorded as superseded here rather than edited away in the spec. The key living on the machine and not in the host's dump is a property and not a side effect: a restore does not resurrect a dead machine's credential.
- **OD-33 keeps fencing and drops the rest.** The superseded installation's key is retired - that is what stops two installations both proving themselves, and it is not a complication - and the proof of a legitimate move is OD-34's precedent: the clinic's Owner, recorded in the audit log. Approvals, fees and dispute rules go. The dead-host case is with the owner.

### T132: the constraints the plan's own text puts on it

The transfer design is the other lane's. These are the constraints it has to be built against, read from the frozen master on 29 December 2026 and recorded here so the owner's answer to OD-33 lands against them rather than in the open.

- **§19.6** (`master-plan-r3.md:1871-1874`, the T131/T132 bullet) binds a signed challenge to "installation, organization, licensed version, policy epoch and transfer record" and requires "**a trusted revision floor independent of restored snapshots**". The consequence is easy to miss and invisible until somebody restores a backup: a restored snapshot must not be able to roll the floor back, so the floor cannot live only in a database that a restore replaces.
- **§19.5** (`:1866`): "**Where the previous host cannot be contacted, avoid claiming immediate remote fencing.**" A design that fences by a read that must reach the old host cannot claim fencing when the old host is unreachable, and that is the plan forbidding the claim in advance rather than a later opinion.
- **What §19.6 does not say.** It names no actor for raising the epoch and no escalation shape beyond the word "escalate": who may raise it, who reads it, and what a failed read means - because "could not read" is neither "device blocked" nor "device allowed" - are OD-33's and nobody else's.
- **The split, agreed 29 December 2026.** Ours: fingerprint refusal and workstation re-pairing, because the pairing path is ours (#1028). Theirs: fresh certificate issuance, the transfer record and the approved epoch.
- **What re-pairing proves, and what it does not**, in the words the other lane will use with the operator: re-pairing protects only the devices that accepted the new fingerprint, and does not prove an unreachable old host cannot write locally. If the old host and its own old workstations come back together, no local evidence distinguishes that from a clinic that never moved - that is isolation and human follow-up, not a product claim.
- **Verified in the code, 29 December 2026, not assumed.** The pairing code carries the root's fingerprint (`server/src/modules/device/device.service.ts:31-40`, from `device.fingerprint.ts`, read fresh rather than cached, ten-minute TTL, single use); the join refuses a mismatch (`desktop/installer/join-lib.ps1:42`, `Test-FingerprintMatch`); the record is `{ address, fingerprint, joined_at }`; and `desktop/installer/generated/trust-root.ps1:18` removes the previous root before installing a new one, so **re-pairing over an existing pin replaces it rather than keeping it**. **Not built:** nothing reads the recorded fingerprint at start-up - `desktop/src/address.js` reads only the address - so the mismatch state has no runtime check today, and that check is the work this split puts on us.
- **Clinic-facing copy for the two states**, decided 29 December 2026 and recorded here verbatim so a later refactor cannot reword it without this line being read. Mismatch: "الجهاز ده مش مربوط بجهاز العيادة. ظهرت شهادة مختلفة عن اللي الجهاز ده متعوّد عليها، وده بيحصل لما العيادة تتنقل لجهاز جديد. اطلب من اللي مسؤول عن العيادة يربط الجهاز ده تاني. لحد ما يتم الربط، مفيش قراءة ولا حفظ هنا." Host unreachable: "الجهاز ده مش قادر يوصل بجهاز العيادة. مش هتقدر تحفظ حاجة هنا لحد ما الاتصال يرجع. اطلب من اللي مسؤول عن العيادة يتأكد إن جهاز العيادة شغال ومتصل." Three rules behind them: name the changed certificate rather than asserting a transfer; present a transfer as a possibility, never a conclusion; and infer nothing from downtime or from a familiar fingerprint. **One noun, "جهاز العيادة", in both** - the first draft of the second message said "جهاز العيادة الرئيسي", and "الرئيسي" is already the product's word for the Main **branch** throughout `client/src`, so it would have read as "the main branch's machine". The keys belong in `server/src/config/locales/ar/translation.json` beside `pairing_code_invalid` and land with the start-up check that uses them, because a string no code reads is a string that drifts.
- **The start-up check does not exist yet, and until it does the mismatch message has nowhere to live.** Nothing reads the recorded fingerprint when the shell starts: `desktop/src/address.js` reads only the address, and `fingerprint` appears in that file in comments only. A workstation that meets a new certificate therefore fails at the TLS layer with whatever Chromium prints, and a clinic hitting it today sees a browser error rather than a sentence. Filed as its own issue; it is the next unit after #1096, and it has to tell three states apart - served root differs from the recorded one (the transfer message), nothing served or unreachable (the unreachable message), and no record at all (never joined, which should not reuse either).

**The Windows floor is recorded as a floor we did not choose.** Node `>=24 <25` requires Windows 10 or Server 2016 on x64, so the support statement has a floor set by the runtime and not by this lane. Writing it down does not set a limit; it names the one the payload already has.

**With the owner now, and not to be built on:** what stays out of the regulated scope (OD-39's exclusion half), the dead-machine case in OD-33, and what a clinic is told about Windows (the "proved configurations" reshape). Everything else in WP-04, WP-06, WP-16 and WP-18 can move.

### What "any Windows" does to the qualification rows

The support set cannot be every Windows release, because the payload's runtime sets the floor above. Above that floor, what becomes unprovable is a per-release claim. `qualification-x64.md` has 7 rows and 2 are measured: row 1, the owner's own Home 26H2 build 26300.10251, and row 7, Server 2025 Datacenter on every native run. Rows 2 to 6 have no machine. "Any Windows" does not shrink those five; it turns them into a sample of a set now claimed in full, and every unmeasured release becomes a support claim with no record behind it. T074's own text asks for Home, Pro, Enterprise and applicable Education: the matrix has Home, Pro, IoT Enterprise LTSC and Server Datacenter, so plain Enterprise and Education are new rows and not existing ones.

What the harness can say honestly is one build at a time: `qualify-clinic.ps1` writes the edition and `Win32_OperatingSystem.BuildNumber` of the machine it ran on, so a record proves the machine it ran on and no family. The re-shape that survives is the matrix becoming "proved configurations" and the support statement becoming "any Windows the bundled runtime supports, proved on these" - a WP-03 documents change, but it changes what a clinic is told, so it is the owner's word and not this lane's.

## Open decision coordinators

The owner decides. WP-23 records decisions and preserves contributors from the prompts. These open decisions have one coordinator each. OD-40 is approved for method only, and **OD-20, OD-21, OD-32 and OD-41 were answered by the owner on 2026-12-24**; the plan master's §33 still lists them as open because the master changes only through change control, so this register is where their state lives until WP-23 amends it.

| Coordinator | Open decisions |
|---|---|
| WP-02 | OD-32, OD-41 - **both answered 2026-12-24**, recorded in [the matrix §6](work-packages/wp-02/availability-matrix.md): clinical operation never expires, commercial change keeps a horizon, ZATCA stays off in a local installation, and the draft and conflict rules stand as written |
| WP-03 | OD-16, OD-17, OD-35 |
| WP-04 | OD-33, OD-42 - **both answered 2026-12-29** (see above) |
| WP-05 | OD-13 decided and implemented (T038-02); OD-34 decided 2026-12-18 (edition protection), and **its incident authority was answered on 2026-12-24**: the clinic's Owner alone, recorded in the audit log ([owner decisions](#owner-decisions-recorded-24-december-2026-product-and-commercial)) |
| WP-06 | **OD-15 answered 2026-12-29** (see above); **OD-18 answered 2026-12-28** |
| WP-07 | OD-01, OD-02, OD-03, OD-04, OD-07, OD-08, OD-09, OD-10, OD-31, OD-37 |
| WP-08 | OD-05, OD-06 |
| WP-10 | OD-19 |
| WP-11 | OD-11, OD-12 |
| WP-13 | OD-30 |
| WP-15 | OD-20, OD-21 - **both answered 2026-12-24**: one book and one set of numbers (stock posts into the clinic's accounting), and one reconciled opening per branch at cutover rather than a replay of every historical movement; **OD-20 is one decision seen from two angles** - the 23 December record below is its permission shape (accountant reads inventory and never moves it, the grant on `read` and never `prepare`, cost and sale price on the `financial` scope) and 24 December is its consequence for the books ([OD-20 decision](#od-20-decision-23-december-2026)) |
| WP-16 | **OD-25 answered 2026-12-28** and **OD-39 answered 2026-12-29** (see above) |
| WP-17 | OD-22, OD-23, OD-27 |
| WP-18 | **OD-24 answered 2026-12-29** (see above); **OD-26 answered 2026-12-28** |
| WP-20 | OD-29 |
| WP-22 | OD-14, OD-28 |
| WP-25 | OD-38 |
| WP-26 | OD-36 |

### Decisions taken by the lane, 28 December 2026

Four open decisions were settled without the owner because none of them is a commercial choice: each is a consequence of something already built or already decided, and leaving them open would have held a package's criterion behind a question with one defensible answer. They are recorded here rather than only in the code, because the next re-read has to be able to tell "nobody has asked him" from "we decided".

| Decision | What was decided | Why |
|---|---|---|
| **OD-26** - landed-cost allocation | **By value**, with the formula recorded on each receipt | The only formula a clinic can explain to its accountant without a policy document, and recording it per receipt means a later change does not rewrite what an earlier month posted |
| **OD-25** - QC release authority | **A permission** (`inventory:release`), not a role name | A clinic maps a permission to whoever it has trained; a role name bakes one clinic's staffing into the product |
| **OD-18** - desktop technology | **Decided by implementation**: the Electron shell shipped (#1028) and the installer packages it | The tree has answered the question; a decision row the tree has answered is noise in every future read |
| **OD-34** - live encryption and signing trust | **Open for WP-05 only** (T126's backup key policy); the update path no longer depends on it | T133 was removed from WP-06's prerequisites by the owner's 2026-12-27 decision, so the gate does not wait on this any more |

## How to follow a record

1. Join requirement → canonical gap below, then gap → master task → primary package → local anchor → suite → evidence slot. These are design and coverage links. A shared gap can require multiple contributions. Each task owes only its scoped contribution, never sole closure of every associated requirement. §26 supplies closure criteria and affected paths. §29 selects the release gate.
2. Expand each proposed local anchor into one or more owned child IDs such as `WP-15-T098-01`. Keep the anchor as a grouping key. Assign exact requirement/gap pairs and test cases per child. Add independent failure cases and one immutable evidence ID per child, test and run such as `EV-T098-01-COMM-04-001`. Do not count anchors as completed work. T032 links child evidence without a new implementation task.
3. Append child and run records below, including failed and superseded runs. Update the scoped roll-up only after checking §40, links, cycles, release applicability and duplicate ownership. Each WP proposes updates to this register and references it in its own plan.
4. For FR-073–083, current links may only reserve research, boundaries or synthetic design evidence. Keep future implementation and acceptance open until separately authorized, assigned and tested. Use REV-G73–REV-G91 exclusively for independent review items and resolve through master §26. G identifiers belong exclusively to the canonical register. No review reference earns credit.

## Requirements and canonical gaps

| Requirement | Scope | Gaps |
|---|---|---|
| FR-001 | F | G01, G02, G03 |
| FR-002 | F | G03, G04, G05, G32 |
| FR-003 | F | G04, G05 |
| FR-004 | F | G04, G05, G06 |
| FR-005 | F | G05, G06, G40 |
| FR-006 | F | G08, G19 |
| FR-007 | F | G08, G16 |
| FR-008 | F | G35 |
| FR-009 | F | G02, G27, G35 |
| FR-010 | F | G27, G35 |
| FR-011 | F | G20, G21 |
| FR-012 | F | G15, G18, G69 |
| FR-013 | F | G07, G25, G36 |
| FR-014 | F | G19 |
| FR-015 | F | G22, G23 |
| FR-016 | F | G22, G26, G21 |
| FR-017 | F | G01, G36, G65, G72 |
| FR-018 | F | G66 |
| FR-019 | C | G09, G77 |
| FR-020 | C | G17, G18, G19, G32 |
| FR-021 | C | G28 |
| FR-022 | C | G10, G46, G74 |
| FR-023 | C | G11, G12 |
| FR-024 | C | G11, G12 |
| FR-025 | C | G24, G46 |
| FR-026 | C | G10, G11, G12, G13, G46 |
| FR-027 | C | G10, G46 |
| FR-028 | C | G46 |
| FR-029 | C | G11, G30, G35 |
| FR-030 | C | G12, G49, G68, G77, G78 |
| FR-031 | C | G13, G75 |
| FR-032 | C | G14, G22, G23, G24, G25 |
| FR-033 | C | G29 |
| FR-034 | C | G30, G74 |
| FR-035 | C | G31, G16 |
| FR-036 | C | G34, G72 |
| FR-037 | C | G41 |
| FR-038 | C | G42 |
| FR-039 | C | G43 |
| FR-040 | C | G44 |
| FR-041 | C | G45 |
| FR-042 | C | G45 |
| FR-043 | C | G47 |
| FR-044 | C | G48 |
| FR-045 | C | G46, G47, G48, G49 |
| FR-046 | C | G49, G68 |
| FR-047 | C | G50 |
| FR-048 | C | G50 |
| FR-049 | C | G51, G33 |
| FR-050 | C | G52 |
| FR-051 | C | G53 |
| FR-052 | C | G53 |
| FR-053 | C | G54, G55 |
| FR-054 | C | G54 |
| FR-055 | C | G55 |
| FR-056 | C | G55, G67 |
| FR-057 | E | G56, G70 |
| FR-058 | E | G57 |
| FR-059 | E | G57, G71 |
| FR-060 | E | G58 |
| FR-061 | E | G58, G70, G71 |
| FR-062 | E | G59 |
| FR-063 | E | G59 |
| FR-064 | E | G59 |
| FR-065 | E | G60 |
| FR-066 | E | G60 |
| FR-067 | E | G61 |
| FR-068 | E | G62 |
| FR-069 | E | G62 |
| FR-070 | E | G62, G71 |
| FR-071 | E | G63 |
| FR-072 | E | G64 |
| FR-073 | B | G37 |
| FR-074 | B | G38 |
| FR-075 | B | G38 |
| FR-076 | B | G38 |
| FR-077 | B | G39 |
| FR-077a | B | G39 |
| FR-078 | B | G39 |
| FR-079 | B | G40 |
| FR-080 | B | G64 |
| FR-081 | B | G43 |
| FR-082 | B | G42 |
| FR-083 | B | G54, G55 |
| FR-084 | C | G73, G41, G43 |
| FR-085 | C | G74, G30 |
| FR-086 | C | G74, G30, G49 |
| FR-087 | C | G75, G13 |
| FR-088 | C | G76 |
| FR-089 | C | G77, G09 |
| FR-090 | C | G78, G68 |
| FR-091 | F | G79 |
| FR-092 | C | G80, G22 |
| FR-093 | C | G81, G82, G28 |
| FR-094 | C | G84, G85 |
| FR-095 | C | G66, G24 |
| FR-096 | E | G59 |
| FR-097 | F | G88, G08 |

## Task contributions and reserved evidence

| Master | Primary | Gaps | Local anchor | Required suite contributions | Evidence prefix |
|---|---|---|---|---|---|
| T001 | WP-23 | G01 | WP-23-T001 | GOV-01 | EV-T001 |
| T002 | WP-23 | G01, G09, G39 | WP-23-T002 | GOV-01 | EV-T002 |
| T003 | WP-23 | G01 | WP-23-T003 | GOV-01 | EV-T003 |
| T004 | WP-23 | G01, G31, G39 | WP-23-T004 | GOV-01 | EV-T004 |
| T005 | WP-23 | G01, G36 | WP-23-T005 | GOV-01 | EV-T005 |
| T006 | WP-01 | G03 | WP-01-T006 | POC-001 | EV-T006 |
| T007 | WP-01 | G02 | WP-01-T007 | POC-001 | EV-T007 |
| T008 | WP-01 | G05 | WP-01-T008 | POC-001 | EV-T008 |
| T009 | WP-01 | G03 | WP-01-T009 | POC-001 | EV-T009 |
| T010 | WP-01 | G08, G20 | WP-01-T010 | POC-002, POC-003, POC-015, POC-016 | EV-T010 |
| T011 | WP-01 | G16 | WP-01-T011 | POC-004, POC-005, POC-006, POC-007, POC-008, POC-009 | EV-T011 |
| T012 | WP-01 | G16, G27 | WP-01-T012 | POC-010, POC-011, POC-012, POC-013, POC-014 | EV-T012 |
| T013 | WP-01 | G08, G16, G26 | WP-01-T013 | POC-017, POC-018, POC-019, POC-020, POC-021, POC-022, POC-023 | EV-T013 |
| T014 | WP-01 | G07, G25, G36 | WP-01-T014 | POC-024 | EV-T014 |
| T015 | WP-01 | G02, G08, G40 | WP-01-T015 | POC-024 | EV-T015 |
| T016 | WP-02 | G03 | WP-02-T016 | OPS-01 | EV-T016 |
| T017 | WP-02 | G03 | WP-02-T017 | OPS-01 | EV-T017 |
| T018 | WP-02 | G15 | WP-02-T018 | OPS-06 | EV-T018 |
| T019 | WP-02 | G18, G33 | WP-02-T019 | OPS-06 | EV-T019 |
| T020 | WP-02 | G35 | WP-02-T020 | OPS-10 | EV-T020 |
| T021 | WP-27 | G37 | WP-27-T021 | FUT-01 | EV-T021 |
| T022 | WP-27 | G37 | WP-27-T022 | FUT-01 | EV-T022 |
| T023 | WP-06 | G32 | WP-06-T023 | OPS-07 | EV-T023 |
| T024 | WP-06 | G32 | WP-06-T024 | OPS-07 | EV-T024 |
| T025 | WP-27 | G37 | WP-27-T025 | FUT-01 | EV-T025 |
| T026 | WP-06 | G06, G17 | WP-06-T026 | OPS-05 | EV-T026 |
| T027 | WP-06 | G05, G17 | WP-06-T027 | OPS-05 | EV-T027 |
| T028 | WP-06 | G17, G18 | WP-06-T028 | OPS-05 | EV-T028 |
| T029 | WP-06 | G17, G19 | WP-06-T029 | OPS-05 | EV-T029 |
| T030 | WP-06 | G17, G28 | WP-06-T030 | SEC-04 | EV-T030 |
| T031 | WP-04 | G12 | WP-04-T031 | OPS-05 | EV-T031 |
| T032 | WP-09 | G33, G47 | Roll-up T091 | ADMIN-01 | EV-T091 |
| T033 | WP-08 | G12 | WP-08-T033 | COMM-08 | EV-T033 |
| T034 | WP-08 | G12, G77 | WP-08-T034 | OPS-02, COMM-08 | EV-T034 |
| T035 | WP-08 | G12, G13, G75 | WP-08-T035 | COMM-07, COMM-10 | EV-T035 |
| T036 | WP-05 | G14, G22 | WP-05-T036 | DR-01, DR-02, DR-03 | EV-T036 |
| T037 | WP-11 | G14, G22 | WP-11-T037 | DR-04 | EV-T037 |
| T038 | WP-05 | G14, G21, G22, G80 | WP-05-T038 | DR-05, SEC-07 | EV-T038 |
| T039 | WP-05 | G14, G22, G78 | WP-05-T039 | DR-01, DR-06 | EV-T039 |
| T040 | WP-05 | G14, G22, G27 | WP-05-T040 | DR-07 | EV-T040 |
| T041 | WP-21 | G16 | WP-21-T041 | OPS-08 | EV-T041 |
| T042 | WP-21 | G16 | WP-21-T042 | OPS-08 | EV-T042 |
| T043 | WP-21 | G16, G31 | WP-21-T043 | OPS-08 | EV-T043 |
| T044 | WP-28 | G38 | WP-28-T044 | FUT-02 | EV-T044 |
| T045 | WP-21 | G16, G27, G88 | WP-21-T045 | OPS-08, CARE-01 | EV-T045 |
| T046 | WP-21 | G19, G20, G21, G33, G51 | WP-21-T046 | ADMIN-06, SEC-01, SEC-02, SEC-03 | EV-T046 |
| T047 | WP-21 | G07, G25, G34, G36 | WP-21-T047 | OPS-09 | EV-T047 |
| T048 | WP-21 | G26, G28, G79 | WP-21-T048 | OPS-11, SEC-04, SEC-06 | EV-T048 |
| T049 | WP-21 | G32, G36 | WP-21-T049 | OPS-07 | EV-T049 |
| T050 | WP-21 | G09, G35, G66 | WP-21-T050 | OPS-01, OPS-10, SEC-05 | EV-T050 |
| T051 | WP-22 | G34, G85 | WP-22-T051 | OPS-09 | EV-T051 |
| T052 | WP-22 | G33 | WP-22-T052 | OPS-12 | EV-T052 |
| T053 | WP-22 | G29 | WP-22-T053 | OPS-11 | EV-T053 |
| T054 | WP-22 | G31 | WP-22-T054 | OPS-12 | EV-T054 |
| T055 | WP-22 | G31 | WP-22-T055 | OPS-12 | EV-T055 |
| T056 | WP-28 | G38 | WP-28-T056 | FUT-03 | EV-T056 |
| T057 | WP-28 | G38 | WP-28-T057 | FUT-03 | EV-T057 |
| T058 | WP-28 | G38 | WP-28-T058 | FUT-02 | EV-T058 |
| T059 | WP-28 | G38 | WP-28-T059 | FUT-02 | EV-T059 |
| T060 | WP-28 | G38 | WP-28-T060 | FUT-02 | EV-T060 |
| T061 | WP-03 | G04 | WP-03-T061 | OPS-03 | EV-T061 |
| T062 | WP-03 | G05 | WP-03-T062 | OPS-03 | EV-T062 |
| T063 | WP-03 | G05 | WP-03-T063 | OPS-03 | EV-T063 |
| T064 | WP-03 | G06, G40, G81 | WP-03-T064 | OPS-03 | EV-T064 |
| T065 | WP-07 | G10, G46 | WP-07-T065 | COMM-03 | EV-T065 |
| T066 | WP-07 | G10, G46 | WP-07-T066 | COMM-03 | EV-T066 |
| T067 | WP-07 | G11, G46 | WP-07-T067 | COMM-01, COMM-02 | EV-T067 |
| T068 | WP-07 | G11, G24, G30, G46 | WP-07-T068 | COMM-01, COMM-02 | EV-T068 |
| T069 | WP-07 | G11, G30, G46, G76 | WP-07-T069 | COMM-06, COMM-11 | EV-T069 |
| T070 | WP-07 | G11, G13, G30, G35, G46, G75 | WP-07-T070 | COMM-05, COMM-10 | EV-T070 |
| T071 | WP-05 | G09, G23 | WP-05-T071 | DR-02, DR-03 | EV-T071 |
| T072 | WP-11 | G09, G24 | WP-11-T072 | COMM-09 | EV-T072 |
| T073 | WP-11 | G23, G25 | WP-11-T073 | DR-04 | EV-T073 |
| T074 | WP-06 | G04 | WP-06-T074 | OPS-05 | EV-T074 |
| T075 | WP-06 | G18, G26 | WP-06-T075 | OPS-05 | EV-T075 |
| T076 | WP-06 | G37 | WP-06-T076 | OPS-07 | EV-T076 |
| T077 | WP-12 | G41 | WP-12-T077 | SCALE-01 | EV-T077 |
| T078 | WP-12 | G41, G42 | WP-12-T078 | SCALE-01, SCALE-03 | EV-T078 |
| T079 | WP-12 | G43 | WP-12-T079 | SCALE-02 | EV-T079 |
| T080 | WP-12 | G44 | WP-12-T080 | SCALE-02 | EV-T080 |
| T081 | WP-13 | G45 | WP-13-T081 | SCALE-04 | EV-T081 |
| T082 | WP-13 | G45 | WP-13-T082 | SCALE-03, SCALE-04 | EV-T082 |
| T083 | WP-09 | G46 | WP-09-T083 | COMM-03 | EV-T083 |
| T084 | WP-09 | G47, G48 | WP-09-T084 | ADMIN-01 | EV-T084 |
| T085 | WP-09 | G48, G50 | WP-09-T085 | ADMIN-01 | EV-T085 |
| T086 | WP-08 | G49 | WP-08-T086 | ADMIN-02, ADMIN-03 | EV-T086 |
| T087 | WP-10 | G50, G82 | WP-10-T087 | OPS-04 | EV-T087 |
| T088 | WP-10 | G33, G51 | WP-10-T088 | ADMIN-06 | EV-T088 |
| T089 | WP-10 | G52 | WP-10-T089 | COMM-11 | EV-T089 |
| T090 | WP-09 | G53 | WP-09-T090 | ADMIN-04, ADMIN-05 | EV-T090 |
| T091 | WP-09 | G47, G53 | WP-09-T091 | ADMIN-01, ADMIN-04, ADMIN-05 | EV-T091 |
| T092 | WP-14 | G54 | WP-14-T092 | NOTIFY-01, NOTIFY-02, NOTIFY-03 | EV-T092 |
| T093 | WP-14 | G54 | WP-14-T093 | NOTIFY-01, NOTIFY-02, NOTIFY-03 | EV-T093 |
| T094 | WP-14 | G54 | WP-14-T094 | NOTIFY-01, NOTIFY-02, NOTIFY-03 | EV-T094 |
| T095 | WP-14 | G55 | WP-14-T095 | NOTIFY-04, NOTIFY-05, NOTIFY-06 | EV-T095 |
| T096 | WP-14 | G55 | WP-14-T096 | NOTIFY-04, NOTIFY-05, NOTIFY-06, NOTIFY-09 | EV-T096 |
| T097 | WP-14 | G55 | WP-14-T097 | NOTIFY-07, NOTIFY-09 | EV-T097 |
| T098 | WP-15 | G56 | WP-15-T098 | COMM-04, INV-12 | EV-T098 |
| T099 | WP-16 | G57, G71 | WP-16-T099 | INV-10 | EV-T099 |
| T100 | WP-16 | G58 | WP-16-T100 | INV-01 | EV-T100 |
| T101 | WP-16 | G58 | WP-16-T101 | INV-01 | EV-T101 |
| T102 | WP-16 | G59 | WP-16-T102 | INV-02, INV-03 | EV-T102 |
| T103 | WP-16 | G59 | WP-16-T103 | INV-04, INV-05 | EV-T103 |
| T104 | WP-17 | G60 | WP-17-T104 | INV-07 | EV-T104 |
| T105 | WP-17 | G60 | WP-17-T105 | INV-11 | EV-T105 |
| T106 | WP-17 | G61 | WP-17-T106 | INV-06, INV-08 | EV-T106 |
| T107 | WP-18 | G62 | WP-18-T107 | PROC-01 | EV-T107 |
| T108 | WP-18 | G62 | WP-18-T108 | PROC-01 | EV-T108 |
| T109 | WP-18 | G62 | WP-18-T109 | PROC-01 | EV-T109 |
| T110 | WP-18 | G62 | WP-18-T110 | PROC-02, PROC-03 | EV-T110 |
| T111 | WP-18 | G62 | WP-18-T111 | PROC-02 | EV-T111 |
| T112 | WP-18 | G62 | WP-18-T112 | PROC-03 | EV-T112 |
| T113 | WP-19 | G63 | WP-19-T113 | ASSET-01 | EV-T113 |
| T114 | WP-19 | G63 | WP-19-T114 | ASSET-01 | EV-T114 |
| T115 | WP-19 | G63 | WP-19-T115 | ASSET-01 | EV-T115 |
| T116 | WP-20 | G64 | WP-20-T116 | SHOP-01, SHOP-02 | EV-T116 |
| T117 | WP-01 | G65 | WP-01-T117 | POC-001 | EV-T117 |
| T118 | WP-02 | G66 | WP-02-T118 | SEC-05 | EV-T118 |
| T119 | WP-14 | G55, G67 | WP-14-T119 | NOTIFY-08 | EV-T119 |
| T120 | WP-08 | G68 | WP-08-T120 | ADMIN-02, ADMIN-03 | EV-T120 |
| T121 | WP-02 | G69 | WP-02-T121 | OPS-06 | EV-T121 |
| T122 | WP-15 | G70 | WP-15-T122 | INV-09, INV-12 | EV-T122 |
| T123 | WP-18 | G71 | WP-18-T123 | INV-10, PROC-04 | EV-T123 |
| T124 | WP-23 | G01, G36, G72 | WP-23-T124 | GOV-01 | EV-T124 |
| T125 | WP-02 | G09 | WP-02-T125 | OPS-01 | EV-T125 |
| T126 | WP-05 | G79 | WP-05-T126 | SEC-06 | EV-T126 |
| T127 | WP-02 | G88 | WP-02-T127 | CARE-01 | EV-T127 |
| T128 | WP-03 | G81 | WP-03-T128 | OPS-03 | EV-T128 |
| T129 | WP-07 | G75 | WP-07-T129 | COMM-10 | EV-T129 |
| T130 | WP-07 | G76 | WP-07-T130 | COMM-11 | EV-T130 |
| T131 | WP-08 | G77 | WP-08-T131 | OPS-02 | EV-T131 |
| T132 | WP-04 | G68, G78 | WP-04-T132 | DR-06, DR-08 | EV-T132 |
| T133 | WP-06 | G80 | WP-06-T133 | SEC-07 | EV-T133 |
| T134 | WP-06 | G28, G82 | WP-06-T134 | OPS-04 | EV-T134 |
| T135 | WP-26 | G84 | WP-26-T135 | CLOUD-01 | EV-T135 |
| T136 | WP-26 | G85 | WP-26-T136 | CLOUD-02 | EV-T136 |
| T137 | WP-16 | G59 | WP-16-T137 | INV-11 | EV-T137 |
| T138 | WP-24 | G73 | WP-24-T138 | LIFE-01 | EV-T138 |
| T139 | WP-24 | G73 | WP-24-T139 | LIFE-01 | EV-T139 |
| T140 | WP-24 | G74 | WP-24-T140 | LIFE-02 | EV-T140 |
| T141 | WP-24 | G74 | WP-24-T141 | LIFE-02, LIFE-03 | EV-T141 |
| T142 | WP-25 | G74 | WP-25-T142 | LIFE-04 | EV-T142 |
| T143 | WP-25 | G74 | WP-25-T143 | LIFE-05 | EV-T143 |
| T144 | WP-25 | G66, G74 | WP-25-T144 | LIFE-06 | EV-T144 |

## Child record format

| Child ID | Parent and owner WP | Accountable lead | FR and gap pairs | Prerequisites and decisions | Change paths, effort, risk and rollback | Tests and run IDs | Status and blockers |
|---|---|---|---|---|---|---|---|
| WP-01-T117-01 | T117 WP-01 | Codex planning | G65 FR-017 | T124 and separate M1 authority | wp-01, 1 day, see plan for rollback | POC-001 EV-T117-01 reserved | Specified only |
| WP-01-T006-01 | T006 WP-01 | Codex planning | G03 FR-001/FR-002 | T117 and separate M1 authority | wp-01, 2 days, see plan for rollback | POC-001 EV-T006-01 reserved | Specified only |
| WP-01-T007-01 | T007 WP-01 | Codex planning | G02 FR-001/FR-009 | T117 and separate M1 authority | wp-01, 2 days, see plan for rollback | POC-001 EV-T007-01 reserved | Specified only |
| WP-01-T008-01 | T008 WP-01 | Codex planning | G05 FR-002/FR-003/FR-004/FR-005 | T006, T007 and separate M1 authority | wp-01, 2 days, see plan for rollback | POC-001 EV-T008-01 reserved | Specified only |
| WP-01-T009-01 | T009 WP-01 | Codex planning | G03 FR-001/FR-002 | T008 and separate M1 authority | wp-01, 1 day, see plan for rollback | POC-001 EV-T009-01 reserved | Specified only |
| WP-01-T010-01 | T010 WP-01 | Codex planning | G08 FR-006/FR-007/FR-097, G20 FR-011 | T009 and separate M1 authority | wp-01, 2 days, see plan for rollback | POC-002, POC-003, POC-015, POC-016 EV-T010-01 reserved | Specified only |
| WP-01-T011-01 | T011 WP-01 | Codex planning | G16 FR-007/FR-035 | T010 and separate M1 authority | wp-01, 3 days, see plan for rollback | POC-004, POC-005, POC-006, POC-007, POC-008, POC-009 EV-T011-01 reserved | Specified only |
| WP-01-T012-01 | T012 WP-01 | Codex planning | G16 FR-007/FR-035, G27 FR-009/FR-010 | T011 and separate M1 authority | wp-01, 4 days, see plan for rollback | POC-010, POC-011, POC-012, POC-013, POC-014 EV-T012-01 reserved | Specified only |
| WP-01-T013-01 | T013 WP-01 | Codex planning | G08 FR-006/FR-007/FR-097, G16 FR-007/FR-035, G26 FR-016 | T012 and separate M1 authority | wp-01, 4 days, see plan for rollback | POC-017, POC-018, POC-019, POC-020, POC-021, POC-022, POC-023 EV-T013-01 reserved | Specified only |
| WP-01-T014-01 | T014 WP-01 | Codex planning | G07 FR-013, G25 FR-013/FR-032, G36 FR-013/FR-017 | T013 and separate M1 authority | wp-01, 6 days, see plan for rollback | POC-024 EV-T014-01 reserved | Specified only |
| WP-01-T015-01 | T015 WP-01 | Codex planning | G02 FR-001/FR-009, G08 FR-006/FR-007/FR-097, G40 FR-005/FR-079 | T014 and separate M1 authority | wp-01, 1 day, see plan for rollback | POC-024 EV-T015-01 reserved | Specified only |
| WP-23-T001-01 | T001 WP-23 | Codex | G01 FR-001/FR-017 | — / OD-40 method only | WP-23 docs and register, shared workstream A estimate, preserve history on correction | GOV-01 A EV-T001-01-GOV-01-001 | Documentation checked |
| WP-23-T002-01 | T002 WP-23 | Codex | G01 FR-001/FR-017, G09 FR-019/FR-089, G39 FR-077/FR-078 | T001 / OD-40 method only | WP-23 docs and register, shared workstream A estimate, preserve history on correction | GOV-01 B EV-T002-01-GOV-01-001 | Documentation checked |
| WP-23-T003-01 | T003 WP-23 | Codex | G01 FR-001/FR-017 | T001 / OD-40 method only | WP-23 docs and register, shared workstream A estimate, preserve history on correction | GOV-01 C EV-T003-01-GOV-01-001 | Documentation checked |
| WP-23-T004-01 | T004 WP-23 | Codex | G01 FR-001/FR-017, G31 FR-035, G39 FR-077/FR-078 | T002, T003 / OD-40 method only | WP-23 docs and register, shared workstream A estimate, preserve history on correction | GOV-01 D EV-T004-01-GOV-01-001 | Documentation checked |
| WP-23-T005-01 | T005 WP-23 | Codex | G01 FR-001/FR-017, G36 FR-013/FR-017 | T004 / OD-40 method only | WP-23 docs and register, shared workstream A estimate, preserve history on correction | GOV-01 E EV-T005-01-GOV-01-001 | Documentation checked |
| WP-23-T124-01 | T124 WP-23 | Codex | G01 FR-001/FR-017, G36 FR-013/FR-017, G72 FR-017/FR-036 | T005 / OD-40 method only | WP-23 docs and register, shared workstream A estimate, preserve history on correction | GOV-01 F EV-T124-01-GOV-01-001 | Documentation checked |
| WP-03-T061-01 | T061 WP-03 | Instinct qualification lane | G04 FR-001-FR-005 | T124 | wp-03 documents, 0 source files, revert is the pull request | Document review at the pull request head; no run ID (documents only) EV-T061-01-001 | Document written 2026-12-23 |
| WP-03-T061-02 | T061 WP-03 | Instinct qualification lane | G04, G05, G06, G81 | WP-03-T061-01 | wp-03 documents, 0 source files | Document review at the pull request head EV-T061-02-001 | Document written 2026-12-23 |
| WP-03-T061-03 | T061 WP-03 | Instinct qualification lane | G81 FR-035/FR-079 | WP-03-T061-01 | wp-03 documents plus `manifest-gen.mjs`, 0 source files | `manifest-gen.mjs` output equals the tables in `manifest.md` EV-T061-03-001 | Document written 2026-12-23; three notice questions unverified |
| WP-03-T062-01 | T062 WP-03 | Instinct qualification lane | G05 FR-001-FR-005 | T061, T015 | wp-03 documents, 0 source files | Run 51311453499 for the mechanism row EV-T062-01-001; run 51317759731 for the build timing EV-T062-02-001 | Plan written 2026-12-23; the build is timed, the memory floor and client-edition rows are not measured |
| WP-03-T063-01 | T063 WP-03 | Instinct qualification lane | G05 FR-002-FR-004 | T061, T015 | wp-03 documents, 0 source files | No run: no ARM64 build. The host exists (`windows-11-arm`), the archive does not EV-T063-01-001 | Plan written 2026-12-23; planned, not proved, and #507 is the run that will demonstrate the block |
| WP-03-T064-01 | T064 WP-03 | Instinct qualification lane | G06, G40, G81 | T015 | wp-03 documents, 0 source files | The `queue-driver` job and `redis-callers.test.ts` are the contract tests EV-T064-01-001 | Assessment written 2026-12-23; decided |
| WP-03-T128-01 | T128 WP-03 | Instinct qualification lane | G81 FR-035/FR-079 | T062-T064 | wp-03 documents, 0 source files | `manifest-gen.mjs` output EV-T128-01-001 | First pass written 2026-12-23; SBOM, notices and vulnerability disposition still owed |

## Evidence and decision record format

| Evidence ID and child | Suite and gate | Implemented revision and date | Candidate, environment, method and dataset | Expected and observed outcome | Redacted artifact, digest, timestamp | Verified by and date | Accepted by, scope, decision and date | Defects and supersession |
|---|---|---|---|---|---|---|---|---|
| EV-T001-01-GOV-01-001 WP-23-T001-01 | GOV-01 A | Documentation only 2026-12-15 | 9481fbb2 Windows static review | [Case A](work-packages/wp-23/reconciliation.md) | Reconciliation SHA-256 6db84df525dfff2d461f5c8b9ca1fba2358c4368a5fcddfa00b0ee4bb97b7d2e, 2026-12-15 | Codex 2026-12-15 | /root/independent_review accepted GOV-01 documentation 2026-12-15 | Retain initial red for F |
| EV-T002-01-GOV-01-001 WP-23-T002-01 | GOV-01 B | Documentation only 2026-12-15 | 9481fbb2 Windows static review | [Case B](work-packages/wp-23/reconciliation.md) | Reconciliation SHA-256 6db84df525dfff2d461f5c8b9ca1fba2358c4368a5fcddfa00b0ee4bb97b7d2e, 2026-12-15 | Codex 2026-12-15 | /root/independent_review accepted GOV-01 documentation 2026-12-15 | Retain initial red for F |
| EV-T003-01-GOV-01-001 WP-23-T003-01 | GOV-01 C | Documentation only 2026-12-15 | 9481fbb2 Windows static review | [Case C](work-packages/wp-23/reconciliation.md) | Reconciliation SHA-256 6db84df525dfff2d461f5c8b9ca1fba2358c4368a5fcddfa00b0ee4bb97b7d2e, 2026-12-15 | Codex 2026-12-15 | /root/independent_review accepted GOV-01 documentation 2026-12-15 | Retain initial red for F |
| EV-T004-01-GOV-01-001 WP-23-T004-01 | GOV-01 D | Documentation only 2026-12-15 | 9481fbb2 Windows static review | [Case D](work-packages/wp-23/reconciliation.md) | Reconciliation SHA-256 6db84df525dfff2d461f5c8b9ca1fba2358c4368a5fcddfa00b0ee4bb97b7d2e, 2026-12-15 | Codex 2026-12-15 | /root/independent_review accepted GOV-01 documentation 2026-12-15 | Retain initial red for F |
| EV-T005-01-GOV-01-001 WP-23-T005-01 | GOV-01 E | Documentation only 2026-12-15 | 9481fbb2 Windows static review | [Case E](work-packages/wp-23/reconciliation.md) | Reconciliation SHA-256 6db84df525dfff2d461f5c8b9ca1fba2358c4368a5fcddfa00b0ee4bb97b7d2e, 2026-12-15 | Codex 2026-12-15 | /root/independent_review accepted GOV-01 documentation 2026-12-15 | Retain initial red for F |
| EV-T124-01-GOV-01-001 WP-23-T124-01 | GOV-01 F | Documentation only 2026-12-15 | 9481fbb2 Windows static review | [Case F](work-packages/wp-23/reconciliation.md) | Reconciliation SHA-256 6db84df525dfff2d461f5c8b9ca1fba2358c4368a5fcddfa00b0ee4bb97b7d2e, 2026-12-15 | Codex 2026-12-15 | /root/independent_review accepted GOV-01 documentation 2026-12-15 | Retain initial red for F |
| EV-T021-01-FUT-01-001 WP-27-T021-01 | FUT-01 | 0a11561b 2026-12-20; bfef89ec 2026-12-20 | GitHub-hosted Windows runner, `desktop/windows/window-proof.ps1` end to end: certificate, name, build, the pre-install untrusted state, the install, the store, the window and the hand-off, the rotation, the undo, the server-down case and the consent-prompt premise | **nine steps, success** on 0a11561b; **eleven steps, success** on bfef89ec after the hand-off and consent-prompt steps landed - those are the proof's own numbered steps, not the job's workflow steps | Run 50615936113 job 156182653179 (native), run 50637368302 job 156249578708; the proof posts its own log to PRs #316 and #325. Merged as `7598c2ec` (#316) and `7f128a9b` (#325) | CI 2026-12-20 | **Not accepted** - no owner acceptance recorded for WP-27, and this row does not supply one | First run record for the shell. The step count changed between the two runs because T022's later commits added the hand-off and the consent-prompt steps; both runs are kept |
| EV-T061-01-001 WP-03-T061-01 | T061 document review | `b12641a3` documents, 2026-12-23 | Repository only: `builds.md` §2-6 read against `deploy/windows/native/native-stack.ps1`, `build-payload.ps1`, `deploy/env.local.example` and master §7.5 | Supported rows trace to a requirement or a Microsoft fact; excluded rows name what they fail; Windows Server is excluded as a customer platform | `builds.md`, SHA-256 recorded in the pull request | Reviewer at the exact head | Not accepted - documents only | Replaces the 2026-12-16 text that described the compose stack |
| EV-T061-02-001 WP-03-T061-02 | T061 document review | `b12641a3` documents, 2026-12-23 | Repository only: `builds.md` §8 | Every open item names a closing task or owner decision; Redis on Windows is closed by T064 | `builds.md`, SHA-256 recorded in the pull request | Reviewer at the exact head | Not accepted - documents only | - |
| EV-T061-03-001 WP-03-T061-03 | T061-03 / T128 inventory | `b12641a3` documents, 2026-12-23 | `node specs/079-hybrid-local-first/work-packages/wp-03/manifest-gen.mjs` over the pins and both lockfiles | The printed tables equal the tables in `manifest.md` §2 and §5 | `manifest.md`, `manifest-gen.mjs`; digests are the repository's own pins | Reviewer at the exact head | Not accepted - documents only | Three notice questions unverified: the PostgreSQL licence text surviving the EDB prune, the MSYS2 GPL-2.0 notice set after `usr\share\doc` is deleted, and Electron's Chromium notice file (#496) |
| EV-T062-01-001 WP-03-T062-01 | T062 plan, mechanism row | `c3521ad7` run, 2026-12-23 | Windows Server 2025 Datacenter 10.0.26100 x64, runner image `windows-2025-vs2026` 20261213.340.1: `native-stack.ps1` end to end | PostgreSQL on 127.0.0.1:5433, 13 pgboss tables, `clinic-api` and `clinic-worker` answering, payload `node.exe` v24.24.0, `/health/ready` with the certificate verified | Run `51311453499`, job log retained 90 days | CI 2026-12-23 | Not accepted | Qualifies the mechanism on a Server edition only. The client-edition row is the owner's Windows 11 Home 26H2 and is not a run record |
| EV-T062-02-001 WP-03-T062-01 | T062 build-floor record | `47e3d39e` run, 2026-12-23 | GitHub `windows-2025` runner, `windows-setup.yml` job "the payload, installed on a machine that has nothing": the build of the payload a clinic receives, timed from the job's own log | Server `npm ci` + `npm run build` 50.2 s; client `npm ci` + `npm run build -w client` 33.2 s; the payload build 66.1 s including the PostgreSQL archive's expansion; the host install 65.3 s; the job 4 min 32 s end to end | Run `51317759731`, job log retained 90 days | CI 2026-12-23 | Not accepted | It is the build machine's timing on a runner, not a clinic's, and not a minimum: the memory floor is still unmeasured and its closure is a stepped VM run at 2, 4 and 8 GB |
| EV-T062-03-001 WP-03-T062-01 | T062 row 1, client edition | Owner's Windows 11 Home 26H2 x64 build 26300.10251, 2026-12-23, run by the owner and reported by him | His own machine, the one-file setup (unsigned build), then the nine steps of `qualification-x64.md` §7: `Get-Service` on the four services, `/health/ready` three ways, `trusted-root.json` read back against `Cert:\LocalMachine\Root`, `Host\node\node.exe --version`, `Host\pgsql\bin\psql.exe --version`, sign-in as the Owner, the clinic's day, and `winver` | All four services `Running`; plain `curl` exits 35 `CRYPT_E_NO_REVOCATION_CHECK` (expected, §7), `--ssl-no-revoke` returns `data.status: "ready"`, `Invoke-WebRequest` `200`, thumbprint `6E2E090C6BBB3A9C452D8382362DD58A8E9AC503` in the Root store as `CN=Caddy Local Authority - 2026 ECC Root`; Node `v24.24.0`; PostgreSQL `16.11`; sign-in as the Owner and the app working in the browser; patient, appointment, visit, invoice, payment and the accounting entries working end to end; Windows 11 Home 26H2 build 26300.10251 from `winver` | `qualification-x64.md` §2 and §3 row 1, 2026-12-23; **operator-reported** - his word and his `winver` screenshot, no captured transcript | Owner, on his own machine | **Accepted** | Every §6 field is present. Accepted on operator-reported evidence, and the row says so rather than implying a capture |
| EV-T062-05-001 WP-03-T062-01 | T062 row 5, Windows 10 | Owner's Windows 10 Pro 21H1 VM, 2026-12-23, identified by the owner | `winver` on the VM, read by the owner and sent as a screenshot; the installation is in progress | Windows 10 Pro, version 21H1, OS build 19043.928 | `qualification-x64.md` §2 and §3 row 5, 2026-12-23; **operator-reported** | Owner, in his own VM | Not accepted - identity recorded, measurement in progress | The release is 21H1, **out of security support since December 2022**: a pass there proves the product runs on an old Windows 10 build and does not certify current Windows 10, and a step that fails there is a build limitation to separate from a defect before anything is filed |
| EV-T063-01-001 WP-03-T063-01 | T063 plan | `b12641a3` documents, 2026-12-23 | No ARM64 build and no ARM64 run. The host exists: GitHub hosts Windows 11 Arm64 runners (`windows-11-arm`), a client edition, arm64 - the block is that EDB publishes no Windows ARM64 PostgreSQL archive | Not run. The plan names the four prerequisites and marks three unresolved; #507 is the run that will settle the third | `qualification-arm64.md` | Reviewer at the exact head | Not accepted | Planned, not proved. EDB publishes no Windows ARM64 PostgreSQL archive (read 2026-12-23), which is the block; the host is not, because `windows-11-arm` exists |
| EV-T064-01-001 WP-03-T064-01 | T064 assessment | `b12641a3` documents, 2026-12-23 | The clinic profile's switches, the `queue-driver` job and the two Redis guards on master | A clinic installs no Redis; no RSALv2/SSPLv1 disclosure is owed to a clinic; the hosted platform's Redis is the operator's own | `redis.md` | Reviewer at the exact head | Not accepted - documents only | Replaces the disclosure drafted in the 2026-12-16 manifest |
| EV-T036-02-DR-04-001 WP-05-T036-02 | DR-04, and the recovery point as a number | `6df704a0`, 2026-12-25 | Repository only, no database: `server/tests/backup/rpo.test.ts` (5 cases, the repository mocked) and `server/tests/backup/freshness.test.ts` (12 cases, real files in a temporary directory), run on `6df704a0` | 17 of the four WP-05 unit files' 43 cases, all passing. The cases that matter are the ones that are not an age: no success to measure from returns `rpo_seconds: null` rather than a number, a success dated in the future is a clock skew rather than a perfect backup, and a missing heartbeat file is `not configured` rather than `stale` | The four WP-05 unit files run directly on `6df704a0`: 4 suites, 43 tests, 43 passed, 0 failed (`server/tests/backup/rpo.test.ts` 5, `freshness.test.ts` 12, `server/tests/backup-key/custody.test.ts` 15, `server/tests/recovery/rehearsal.test.ts` 11), 2026-12-25. The same suite runs whole in CI's `server-test` job on every master push - run `51783392341` on `6df704a0`, job log retained 90 days | CI 2026-12-25 | **Not accepted** - no owner acceptance recorded | The API surface (`GET /api/v1/backups/status`, `server/src/modules/backup/backup.routes.ts:16`) is proven by its service's tests, not by a request against a running installation. The live RPO measurement is EV-T040-01-DR-07-001's row, not this one |
| EV-T038-02-DR-05-001 WP-05-T038-02 | DR-05, the custody rules only | `6df704a0`, 2026-12-25 | Repository only: `server/tests/backup-key/custody.test.ts` (15 cases against `backup-key.rules.ts`, no database and no Prisma) | 15 passed. A change of custody needs two different named people - the same person twice is one person - and a change that does not name what it replaced cannot be reviewed later; the view keeps what the installation proved apart from what the clinic attests, because a screen that shows an attested fact as a checked one is the defect the split prevents | The direct run above (`custody.test.ts` 15 of 43), 2026-12-25; run `51783392341` job log for the same suite on the same tree | CI 2026-12-25 | **Not accepted** - no owner acceptance recorded | **This row does not claim DR-05.** Its second half - with all recovery material destroyed the tool fails truthfully instead of producing a partial restore - has no run record, and that is the lost-key drill. The record is read-only over HTTP (`server/src/modules/backup-key/backup-key.routes.ts:13`) and written only by `cli/custody-record.ts` on the owner connection; the drill is the missing artifact, not the code |
| EV-T039-01-DR-06-001 WP-05-T039-01 | DR-06, fencing after a restore | `6df704a0`, 2026-12-25 | The master rehearsal on a GitHub-hosted runner: `deploy/backup/rehearse-local.sh` restores an age-encrypted dump into a brand-new PostgreSQL cluster whose application roles have never existed | The restored copy is armed read-only and stays so until an activation: `installation_states says recovered: writes are refused until activation`, then `recovery-activate turned it live and recorded who did it`; `restore.sh --force` against the live database refused, a non-empty target without `--force` refused, `restore.sh: restored, roles re-created, rls-check and verify-restore OK in 4s`, every restored table owned by the restoring owner role, 345 of 345 foreign keys guarded | Run `51783392341` job `160087834416`, log retained 90 days. The record rows the same job printed are EV-T040-01-DR-07-001's and are not repeated here | CI 2026-12-25 | **Not accepted** - no owner acceptance recorded | **DR-01 is not claimed and has no run record**: the rehearsal restores onto the machine that took the backup, and DR-01 asks for a machine that has never run the application. That is the clean-host drill - a separate VM, hardware - and it is one of the two closing conditions in #738. Fencing the previous host is also not available without the control plane, as `deploy/backup/restore.sh:24-30` states |
| EV-T040-01-DR-07-001 WP-05-T040-01 | DR-07 and the §19.4 objectives | `6df704a0`, 2026-12-25 | The master rehearsal end to end: a source of 10 patients, a 200-item book seeded through the real services, one cutover, the encrypted dump `hourly/20261225T121619Z.dump.age` with its manifest, rows written while the backup ran, and a restore into a cluster that had never seen the roles | The record it printed, seven rows, every verdict PASS: Local healthy RPO 0 minutes against 1 hour; reference recovery time 5 s against 4 hours; missing referenced files 0, every file compared byte for byte; unreconciled financial totals 0, `verify-restore` OK against the manifest; duplicate external submissions `no live submission path`, recorded as an absence rather than a count; the cutover re-runs identically after a restore; confirmed incorrect recovery success 0. `REHEARSAL PASSED` | Run `51783392341` job `160087834416` on master `6df704a0`, 2026-12-25, log retained 90 days | CI 2026-12-25 | **Not accepted** - no owner acceptance recorded | Two limits, stated rather than smoothed: the duplicate-submission row records the **absence of a live submission path** (`einvoice_units` is `none`, the sandbox is the tax authority's test endpoint), not a count of duplicates observed, so DR-07's reconciliation mechanism is not what this row proves; and `buildObjectives` (`server/src/recovery/rehearsal.ts:70-76`) deliberately omits the objectives that need a person comparing a clinic's books rather than emitting `NOT MEASURED` rows. The rehearsal is also on the machine that took the backup - the clean host is EV-T039-01's open half |
| EV-T126-01-SEC-06-001 WP-05-T126-01 | SEC-06, the edition matrix only | `storage-protection.md` written 2026-12-18 against `04730850`; read against `6df704a0` on 2026-12-25 | Repository only, no machine: §2's nine surfaces each traced to a path and line in the tree, §4's matrix per edition, §5's clinic sentence, §6's amendment | Every surface in §2 carries a file and line rather than a deployment diagram; Home's gap is recorded as a gap, not as a pass; OD-34 is recorded as superseding §19.6 for the disk rather than satisfying it, and the master amendment it needs is named as an open item instead of done | `work-packages/wp-05/storage-protection.md`, SHA-256 `8f977c046077e01f206721e37ab06d0bfb200077539d7c75ae9f6dec650dfbfd`, 2026-12-25 | Reviewer at the exact head | **Not accepted** - documents only | **SEC-06 is not satisfied.** §7's removed-media test is specified and unrun, and the assumption the whole matrix rests on - that Docker Desktop's data root sits on the volume the operating system encrypts - is unproven without it; if it does not, every "depends" row in §4 becomes "not protected" on that configuration. It is one of the two closing conditions in #738 |

These slots reserve identifiers. Governance documents and owner decisions do not establish product verification or acceptance.
