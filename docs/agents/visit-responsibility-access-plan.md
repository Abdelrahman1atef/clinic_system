# Visit responsibility and action authorization — analysis and proposed plan

Date: 2026-12-04. Status: analysis complete; proposed policy, not implemented or an amendment to the authoritative specification. No hosted account grants were inspected and no runtime reproduction was performed.

Execution checklist: [implementation plan, batches A–H](visit-responsibility-implementation-plan.md).

## Rules at a glance

This document is one consolidated plan. Current-behavior evidence describes the old system; the policy sections define the intended changes. No historical override sections apply.

- One episode has one current receptionist and one current clinical provider. Assignment supplements permissions; it never creates professional or financial powers.
- Other staff, including Owners/Admins, cannot directly change that episode. Separately authorized viewing remains governed by existing read scopes.
- An eligible same-branch provider can become responsible through explicit emergency takeover. Ordinary transfer requires incoming acceptance. The previous provider retains no episode-write authority.
- Non-team financial staff approve or reject exact team-submitted requests. They cannot directly edit the episode or rewrite the request. Approval executes only the approved effect.
- Financial attribution, original booking, actual clinical authors and issued signatures are separate from current responsibility. Takeover changes none of that history.
- Every server write checks permission, organization/branch, responsibility, action-specific state and version under the required transaction/locking rules. The client reflects this decision.
- Schema/backfill, endpoint coverage, controlled approval flows and regression gates must pass before enforcement/takeover is enabled. No runtime fixes are claimed by this document.

## Intended outcome

For one care episode, receptionist R1 handles its front-desk work and assigned provider D1 handles its clinical work. Other employees, including Owner/Admin, cannot change the episode merely because they possess a broad permission. R1 does not gain clinical editing rights by being assigned. D1 does not gain cashier or administrative rights by being assigned.

Working assumption: responsibility belongs to the appointment/visit episode, not permanently to the patient. A later visit may have a different team. Existing authorized read access remains separate; this proposal restricts actions, not every view of the patient file. There is no automatic Owner/Admin write bypass. Owner follow-up on 2026-12-04 adds one explicit exception: emergency takeover by an eligible provider in the same branch, as defined below.

## Confirmed current behavior

| Evidence | Meaning |
|---|---|
| MVP §20, encounter rows; `server/src/config/permissions.ts:68–79` | Owner/Admin have full encounter update scope; doctors normally have own scope. Receptionists have appointment and intake work, not clinical visit creation/update by default. |
| `encounter.service.ts:getEncounter` and `getEncounterForAction` | Own scope checks provider identity; full scope does not. Writes additionally require branch membership. Neither checks an assigned receptionist. |
| `encounter.service.ts:createEncounter` | Caller must be a provider. Appointment-based creation checks appointment read scope and branch, then copies its provider. There is no unconditional requirement that caller equals the appointment provider. A broadly scoped provider can therefore start another provider's visit through this path. |
| `encounter.service.ts:updateEncounter` | Generic visit update accepts provider reassignment after provider/branch validation. Reassignment is not a dedicated handover operation. |
| `encounter.controller.ts:findingAccessOf` | Assistants with broad record-findings permission can reach in-progress branch visits. This is another deliberate exception incompatible with an exclusive two-person team. |
| `schema.prisma:Appointment` / `Encounter` | Creation attribution exists, but there is no explicit assigned-receptionist responsibility field. Encounter creator can be the doctor; appointment creator is not necessarily today's receptionist. |
| `role.middleware.ts:requirePermission` | Permission gates resolve effective grants on each request. They do not establish membership in a particular episode's care team. |
| `Encounter.tsx:canUpdate` | Main visit editing controls use a broad grant check. New action restrictions need to be reflected in server-provided capabilities and autosave behavior. |
| `encounters/workflow.test.ts` | Existing tests explicitly expect Owner reopening to succeed and generic provider reassignment to succeed. Current behavior is intentional under the existing policy. |

This is a policy mismatch with the owner's requested workflow, not evidence that authentication or tenant isolation has failed. A normal doctor with own scope is already denied another doctor's encounter; investigate effective grants if such a doctor can edit it. A create grant by itself is not an update grant.

## Proposed action matrix

Every allowed action still needs its original permission, organization/branch access, and valid state. Assignment never grants a missing permission.

| Action | Assigned receptionist R1 | Assigned doctor D1 | Other staff, including Owner/Admin |
|---|---|---|---|
| Episode scheduling, arrival, permitted desk intake | With appropriate grant and state | Only actions explicitly permitted to providers | Deny changes |
| Start clinical visit, notes, diagnoses, procedures | Deny | With appropriate grant and state | Deny |
| Complete, cancel clinical visit, reopen, follow-up clinical decisions | Deny | With appropriate grant and state | Deny |
| Prescribe or issue/correct/cancel clinical documents | Deny | With appropriate grant and professional eligibility | Deny |
| Collect payment, issue allowed desk billing actions | With separate financial grant and billing rules | Clinical financial requests only; no inherited cashier rights | Approve/reject submitted requests only; no direct episode edits |
| Read patient history or visit | Existing separately defined read policy | Existing separately defined read policy | Existing separately defined read policy |
| Emergency takeover of an in-progress visit | Deny | Current provider cannot take over their own visit | Only an eligible same-branch provider with the dedicated takeover grant; reason and confirmation required |

Financial approvals use team-submitted requests; non-team staff cannot directly change episode finances. Shared patient history uses validated care context rather than permanent patient ownership. The detailed contracts below govern both workflows.

## Emergency takeover — analysis and proposed behavior

Owner request, 2026-12-04: add an emergency button so another provider in the same branch can continue when the current doctor cannot continue the visit.

**Interpretation:** the incoming doctor D2 clicks **Emergency takeover** on D1's visit. This supports an unavailable D1; requiring D1 to approve would defeat that scenario. If D1 is available, the ordinary transfer flow can offer **Transfer to another provider**, with D2 accepting. Neither flow grants two doctors simultaneous clinical responsibility. This is an explicit, accountable reassignment exception to exclusivity, not a temporary grant to edit someone else's visit.

### Why the existing provider edit is insufficient

The existing `updateEncounter` validates that the replacement is a provider working in the branch, but it does not express an emergency reason, dedicated privilege, receiving-doctor confirmation, or a complete transfer history. Updating only `provider_id` also requires analysis of downstream attribution: some income and follow-up rules derive from the current provider, while issued documents retain issuer snapshots. A transfer must not silently rewrite past clinical credit, financial attribution, signatures, or entitlements.

### Eligibility and user flow

1. D2 must be authenticated, active, a provider in the same organization, and authorized to work in the visit's actual branch. The branch selected in the header is not evidence of eligibility. D2 needs a dedicated `encounters:emergency_takeover` grant plus the baseline encounter read/update capabilities and any clinical eligibility needed for the visit. Owner/Admin status alone never qualifies; an Owner who also practices as a doctor must satisfy the same rules. Configure the new grant explicitly for eligible clinical roles; broad existing update scope must not imply it.
2. The visit must already be `in_progress` and assigned to a different provider. Completed, cancelled, cross-branch and unassigned visits cannot use this action. It does not reopen a visit or start an appointment on behalf of another doctor.
3. An eligible D2 needs a narrowly scoped way to discover the visit even when normal reads are `own`. Provide an emergency entry from the same-branch active-visit list with only the identifying information needed to select the correct visit, then a limited takeover confirmation context. Do not widen general clinical-note reads or mutation rights before takeover. Audit access to this emergency context, and preserve tenant isolation and minimum disclosure. Existing authorized readers may also reach the action from the visit page.
4. The dialog identifies the patient, visit, branch, D1 and D2; requires a reason category and a meaningful explanation; and states that D2 takes responsibility and D1 loses edit access. Proposed categories: current provider unavailable, current provider unable to continue, or other urgent reason. Do not solicit private medical details about the staff member. D2 confirms the action explicitly. The system cannot establish whether the reported emergency is true; it makes the claim attributable and reviewable.
5. Confirmation transfers immediately to the authenticated D2 without D1 approval. The server never accepts an arbitrary target provider for this endpoint. Ordinary transfers to a selected D3 use the separate acceptance workflow. Repeated clicks are idempotent and cannot duplicate transfer history or notifications.
6. After commit, D2 can continue only actions permitted by their own grants. D1 immediately loses visit action authority, including through existing tabs, autosave and child endpoints. R1 remains the assigned receptionist. D1's subsequent read access follows the separate read policy; the handover does not promise continued clinical read access under `own` scope.

### Data, audit and concurrency

- Add append-only transfer history with organization, branch, appointment/encounter IDs, old/new provider, initiator, transfer mode, reason, timestamp and responsibility revision. Preserve original creator and clinical authorship. Show the handover on the visit timeline.
- Use a dedicated service operation and transaction, not generic visit update. Lock/recheck current provider, status, branch membership and actor eligibility before committing. Compare the expected responsibility revision; conflicting takeovers must yield one winner. A stale takeover must never transfer a visit that has since changed hands. A repeated identical request must return its recorded outcome without taking the visit back.
- All clinical writes and lifecycle actions must synchronize with that responsibility lock/revision. A D1 write committed before transfer remains attributed to D1; a write attempted after transfer is denied. An in-flight request cannot pass an early permission check and commit later under revoked responsibility. Do not silently copy uncommitted browser drafts to D2; preserve D1's unsaved text locally with a clear access-changed message.
- Keep the linked appointment's operational provider consistent with the active visit in the same transaction, preserving the originally booked provider separately where required. Do not reschedule times, change branch, alter future appointments, or transfer unrelated visits and treatment plans. Define completion/cancellation checks against this same responsibility source.
- Preserve earlier finding/procedure recorders, performed-provider attribution, existing issued prescriptions/documents and signature/stamp snapshots. New records use the appropriate actual actor/provider. Review draft prescriptions/documents explicitly before D2 issues them under D2's own credentials; never reuse D1's saved signature.
- Before implementation, inventory every place that derives history or money from `encounter.provider_id`. Snapshot or retain historical attribution as needed so takeover does not shift already earned income, issued invoice attribution, historical reports or D1's follow-up entitlements to D2. Keep original consultation payment intact: no automatic new fee, invoice, refund, or entitlement. Define future follow-up ownership separately from this one visit's reassignment.
- Notify D1, D2, R1 and authorized branch management after commit, with minimal patient detail. Use reliable post-commit delivery; notification failure cannot undo or duplicate a successful takeover. Management review is retrospective, not a prerequisite that blocks an emergency. Audit denied attempts without recording sensitive clinical payloads.

### Emergency acceptance scenarios

- Eligible same-branch D2 can take over D1's in-progress visit with a reason while D1 is unavailable; R1 remains assigned and D2 can continue treatment.
- D2 with normal `own` scope can discover the minimal emergency context, but cannot read D1's full notes or perform ordinary writes until takeover commits.
- Receptionists, assistants, non-provider Owners/Admins, inactive users, providers without the dedicated grant, other organizations and other branches cannot take over. Active membership in a different branch does not qualify.
- Empty reasons, self-takeover, client-supplied alternative targets, completed/cancelled visits and stale responsibility revisions are refused without changes or success notifications.
- Two doctors taking over concurrently produce exactly one winner; retries do not duplicate events or reclaim a subsequently transferred visit.
- Concurrent D1 autosave, procedure edits, document issue and visit completion cannot commit after responsibility has moved. D2's actions remain subject to ordinary state, licensing and financial rules.
- Clinical authorship, signed artifacts, earlier income attribution, consultation payment and follow-up entitlements remain intact. The timeline clearly separates D1's care from D2's continuation.
- Missing notifications are retried; a failed transaction sends no successful-transfer notification. Repeated emergency takeovers remain visible for management review.

## Implementation sequence

1. **Finish the policy contract and endpoint inventory.** Amend MVP §6/§8/§9/§20 and affected billing, chart, prescription/document sections before implementation. Add a phase item and queue entry. Inventory each write reachable from appointment, visit, patient hub, and child-record IDs, including indirect/background writes. Record action, scope, responsible participant, state rules, and expected denial. Map every endpoint to the explicit care-context and financial-request rules below; no endpoint may retain an undocumented bypass. The policy is planned, not implemented.
2. **Model responsibility explicitly.** Add an assigned receptionist to the episode's canonical appointment/team record and use the visit's provider as the clinical responsibility source. Define consistency for linked appointments and visits. Set receptionist from the authenticated desk workflow, never an arbitrary client actor ID. Cover scheduled appointments, walk-ins, doctor-created visits, old visits, and missing/inactive staff. Never infer responsibility from the last editor. Backfill only when provenance is reliable; unresolved episodes need a visible assignment-resolution path, not a broad-access fallback.
3. **Add one server authorization policy.** Require grant AND episode responsibility AND organization/branch AND state. Separate read lookup from action authorization. Deny by default, including full-scope Owner/Admin. Integrate at service entry points, not just routes or UI. Preserve the existing 403/404 information-disclosure conventions. Return per-record action capabilities and useful translated explanations for authorized readers.
4. **Close start and handover paths.** Require the appointment's assigned doctor to start its clinical visit. Remove provider/team changes from ordinary updates. Implement ordinary outgoing-provider transfer with incoming acceptance and the dedicated emergency takeover defined above. Record transfer history and revoke previous responsibility atomically. Administrative assignment resolution for legacy/unassigned visits remains a separate management-only operation; it must not grant clinical editing or bypass emergency eligibility. Include minimal emergency discovery, historical attribution preservation, reliable notifications, and translated confirmation UI in this step.
5. **Cover every related module.** Review appointments/statuses, intake via both parents, findings, procedures/removal, charts/perio, treatment plans, prescriptions, visit documents and provider assets, uploads, billing/no-charge/extra costs, payments/refunds/credits, messages, and patient-history mutations. Trace a child ID to its episode before authorizing. Existing chart, prescribing, financial, and immutable-document safeguards remain additional requirements. System jobs keep narrowly defined system authority and cannot become a user-facing bypass.
6. **Make assignment checks atomic with writes.** Recheck responsibility and state inside the committing transaction or through guarded writes using the same episode lock/version as handover. Concurrent reassignment must invalidate pending notes/autosave and child writes. Preserve existing stale-write protection; the new policy complements it.
7. **Update the client.** Use server capabilities on appointment lists, Today/waiting room, visit pages, hub actions and dialogs. Show responsible employees and explain read-only access. Stop autosave when authority is revoked and preserve unsaved text for recovery. Recheck server authority on every request; hidden buttons are not enforcement.
8. **Verify automatically and release in order.** Add API integration tests for every matrix row and child endpoint, then client tests for controls/autosave. Run relevant RBAC, branch/tenant isolation, clinical, intake, billing, document and prescription regressions plus typechecks/lint/build and migration checks. Use isolated PostgreSQL on port 5434, one test process at a time. No browser test rounds. Deploy additive schema/backfill and compatible API before the client; document unresolved assignments and rollback behavior. Do not roll back authorization silently to permissive access.

### Assignment and handover details

- On appointment creation, capture the authenticated authorized receptionist as desk responsibility. If a provider creates a direct walk-in visit without a receptionist, keep desk responsibility explicitly unresolved until an authorized assignment operation sets it; clinical work can proceed under the assigned provider, but desk writes remain blocked. Do not fabricate a receptionist assignment or require a desk user to be impersonated.
- Ordinary clinical transfer is limited to an in-progress visit and an eligible same-branch target. D1 initiates, D2 accepts against the unchanged responsibility revision, and only acceptance switches authority. D1 remains responsible while pending. Withdrawal, rejection, completion/cancellation or any intervening handover invalidates the offer. Emergency takeover needs no pending offer.
- Desk handover requires the current receptionist's initiation and the eligible incoming receptionist's acceptance. If the current receptionist is absent/inactive, a user with an explicit desk-assignment-management grant may initiate a replacement, with a reason and incoming acceptance. Management cannot accept for the target or gain clinical rights. The initiating manager cannot also be the target accepting their own replacement request. Clinical takeover remains separate.
- Management assignment resolution only fills genuinely missing responsibility after confirming branch membership, eligibility and evidence. The target accepts assignment. It cannot replace an existing clinical assignment, unlock cancelled records or enable clinical work without the clinician's original grants. Record each resolved field and evidence in the audit trail.
- A provider transfer and a receptionist handover increment the episode responsibility revision and invalidate all pending episode financial requests. Conservative invalidation is intentional: the current team reviews and resubmits. A frozen financial attribution never changes through these operations.
- Shared-patient operations outside a visit use explicitly named administrative workflows with their own scope; they cannot modify episode-specific records. Initial patient registration remains possible before an appointment exists. Scheduling creates the episode context; neither registration nor administration grants rights to an existing episode.

### Financial request lifecycle

Use explicit states: `pending`, `rejected`, `withdrawn`, `expired`, `invalidated`, and `executed`. For local database effects, approval and execution form one atomic transition from `pending` to `executed`; do not expose an approved-but-unapplied state as success. An external refund/payment operation instead uses a durable `approved_pending_execution` state followed by `executed` or `execution_failed`, with an idempotent external reference and reconciliation. A failure never fabricates a completed cash movement, and a retry must not duplicate it.

Expiry is stored when submitted and displayed in the queue; expired requests cannot execute. Changing payload or financial record versions requires a new request. Only the still-authorized initiator may withdraw a pending request. Independent eligible approvers may reject with a reason or approve under the checks below. The endpoint inventory must identify the concrete expiry policy and existing gateway capabilities for each supported request type before implementing that endpoint; no generic financial executor may guess them.

All discounts, refunds, manual credits, manual financial waivers, extra-cost approvals, insurer allocations/reversals and whole-line returns use the typed request flow. Existing automatic no-charge derivation for genuinely non-billable visits remains a bounded system rule on authorized completion, not a manual waiver bypass. Ordinary desk payments, permitted draft editing and invoice issuance remain team-authorized operations under their existing financial rules. Patient credit applications affecting multiple episodes require a validated request from each affected team and execute together only after all required approvals.

## Required acceptance scenarios

- R1 assigns the episode to D1. R1 can do authorized desk work; D1 can do authorized clinical work. Neither inherits the other's professional/financial powers.
- R2 and D2 cannot start or ordinarily mutate the episode; explicit broad grants, combined roles, and Owner/Admin status do not bypass responsibility. Eligible D2 may use only the explicit emergency takeover exception to become responsible first.
- Appointment changes cannot redirect an active clinical visit or change its provider through a side route. Clinical cancellation and appointment cancellation have explicit, consistent ownership rules.
- Denials hold for direct HTTP requests, guessed diagnosis/procedure/document/payment IDs, alternate parent URLs, bulk routes and imported child links. No data changes, side-effect jobs or misleading successful audit entries occur after a denial.
- Assistant branch-wide findings access cannot bypass the exclusive team rule. Assistants require a later explicit team policy if the clinic wants that workflow.
- Authorized read access does not imply write or export/send/print authority; each of those actions receives its own documented decision.
- After accepted handover, old staff lose action rights, new staff gain only their permitted actions, and existing clinical authorship and issued signatures remain unchanged.
- Concurrent handover and autosave/issue/payment cannot commit under stale responsibility. Users cannot self-assign through generic edits; emergency self-assignment requires the dedicated eligibility, reason and atomic checks above.
- Old/unassigned episodes, walk-ins, absent/deactivated staff, cancelled/completed visits and a later visit with a different doctor behave predictably without locking the entire patient permanently to R1/D1.

## Practical explanation

Today the question is mostly: “Does this employee's role allow editing visits, and is this within their scope?” The required question is: “Does this employee have the permission AND responsibility for this particular visit AND authority for this specific action?” Changing only role checkboxes cannot fully establish that rule.

## Final impact review and regression test map — 2026-12-04

This is a source review and test design, not a claim that the new behavior has passed tests. Existing suites listed below are regression anchors; they do not already prove the proposed policy. Implementation must add the new scenarios and intentionally revise tests that assert the old Owner/Admin bypass. Application code is unchanged.

### Current system versus proposed system

| Area | Current behavior | Planned behavior |
|---|---|---|
| Visit writes | Permission scope plus branch/state checks; full scope reaches other providers' visits | Same checks plus episode responsibility; no role-based clinical bypass |
| Reception responsibility | Creator attribution, no dedicated receptionist ownership | Explicit current receptionist responsibility; original creator retained |
| Starting an appointment-based visit | Provider caller and appointment access; provider identity copied from appointment | Only assigned provider can start; emergency action only applies after the visit is in progress |
| Provider changes | Generic visit update accepts replacement provider | Dedicated ordinary transfer or emergency takeover only |
| Emergency access | No explicit accountable takeover workflow | Dedicated grant, minimal discovery, reason, confirmation, atomic transfer and history |
| Assistant findings | Intentional branch-wide in-progress exception | No write to this exclusive episode unless a future policy explicitly assigns an assistant |
| Client edit controls | Broad grant checks in key visit controls | Record/action capabilities, including revocation of autosave |
| Historical income | Live visit/plan/appointment provider attribution | Separate historical attribution from current clinical responsibility |
| Patient file | Shared patient resources and separate module scopes | Remains shared; episode policy must not accidentally create permanent patient ownership |

### Confirmed high-risk dependencies

`server/src/shared/attribution.ts` currently attributes invoices through the visit provider, then plan provider, then appointment provider. `report/report.repository.ts` has the SQL counterpart, `COALESCE(e.provider_id, tp.provider_id, ap.provider_id)`. `invoice/invoice.service.ts` also derives attributed provider from these parent records; invoice-return checks reference the encounter provider. `follow-up/follow-up.sources.ts` groups visits by patient/provider. Therefore changing the operational provider can affect historical income, financial read scope, returns and follow-up selection even if no monetary amount changes.

Before implementation, define and document distinct meanings for originally booked provider, current responsible provider, actual procedure performer, document issuer, financial attribution provider, and follow-up entitlement provider. Do not use a new responsibility field as a substitute for all of them. Financial policy: freeze episode financial attribution and copy it to every invoice for that episode, including invoices created after takeover. Existing invoices retain their backfilled attribution. Splitting one visit's revenue between performers would be an additional accounting policy and must not be inferred from takeover. Both Prisma and SQL attribution, invoice visibility, PDFs and reports must use the same chosen policy. Backfill historical attribution before any provider transfers are enabled.

### Changes and tests by subsystem

| Subsystem / edit surface | Required change or boundary review | New verification | Existing regression anchors |
|---|---|---|---|
| Prisma schema and migrations | Add explicit desk responsibility, responsibility revision and transfer history; preserve original booking/financial identities where needed; tenant RLS and indexes | Fresh install and populated-db upgrade; correct backfill; unresolved assignment handling; constraints reject cross-tenant references; transfer history isolation; migration retry | `tests/migrations`, `tests/rls`, `tests/architecture/tenant-scope.test.ts` |
| Permissions and role administration | Add a dedicated takeover permission; central service action policy; expose translated permission labels; define role defaults explicitly | Full/own and multiple-role combinations; Owner/Admin cannot bypass; missing takeover grant denies; revocation/deactivation effective on next request; assignment never supplies missing grants | `tests/rbac/{matrix,middleware,role-permissions,scope-rank}.test.ts`; client `AdminRoles`, `usePermissions` |
| Appointments and arrival | Capture responsible receptionist; protect scheduling/status/team changes; sync operational provider on transfer without rewriting original booking | R1 allowed/R2 denied; cannot redirect active visit through appointment edit; start restricted to D1; scheduled/walk-in and paid/unpaid admission still work; later appointments unaffected | `tests/appointments`, `tests/workspace/arrival-category.test.ts`, `tests/billing/checkin-*`, client `Appointments`, `TodayCard.*` |
| Encounters, findings and procedures | Apply action policy to every lifecycle and child write; remove generic provider edit; preserve recorder/performer | Notes, diagnosis CRUD, suggestions, procedures/removal, completion/cancel/reopen/follow-up/category/case/plan link tested separately; D1 allowed and all unauthorized actors denied; no side effects on denial | `tests/encounters`, particularly `create`, `workflow`, `assistant-findings`, `procedures`, `cancel-billed-visit` |
| Emergency transfer service and repository | Dedicated transactional operation, minimal context, revision/lock, immutable history and reliable event delivery | Eligibility matrix; no target spoofing; no D1 approval dependency; concurrent D2/D3 produces one winner; retry safe after later transfer; races with write, complete and issue; rollback leaves provider/history/events unchanged | New takeover integration suite plus existing encounter lifecycle/race checks; barrier-controlled concurrency tests rather than timing sleeps |
| Intake | Enforce same episode responsibility through appointment and encounter URLs without widening clinical access | R1/D1 permitted fields; R2 and branch-wide assistant denied; changing parent URL cannot bypass; completed-state rules and optimistic versions preserved | `tests/intake/{appointment-intake,encounter-intake,audit,rules}.test.ts`; client intake suites |
| Dental/perio, dermatology and clinical history | Distinguish visit-linked writes from longitudinal patient changes; authorize linked mutations and imports through the correct context | D2 cannot bypass through tooth/exam/lesion/import ID; legitimate later visit can use history; completed exam/paid-procedure locks and chart undo rules remain valid | `tests/dental`, `tests/dental-depth`, `tests/perio`, `tests/perio-depth`, relevant dermatology/exchange suites discovered during endpoint inventory |
| Treatment plans and sessions | Transfer this session's responsibility without transferring the entire longitudinal plan | D2 continues permitted session work; cannot edit other visits/plans through links; plan provider, agreement, paid items, completion/revert hooks preserved | `tests/treatment-plans`, `tests/billing/{plan-isolation,plan-invoices,plan-agreement}.test.ts` |
| Prescriptions and visit documents | Authorize issue/correct/cancel from current responsibility while retaining historical issuer snapshots and existing professional/state rules | D1 blocked after transfer; D2 cannot reuse D1 signature; draft requires D2 review; issued artifacts and printed issuer unchanged; dedicated correction trail | `tests/prescriptions/{draft,issue,lifecycle,read,front-desk}.test.ts`, `tests/visit-documents`; client `Encounter.prescription`, `Encounter.visitDocuments`, report/PDF suites |
| Uploaded documents and assets | Close writes through patient/document IDs; keep authorized historical downloads separate | Link/unlink/upload/archive cannot bypass episode policy; historical file access follows read policy; D2 cannot retrieve D1's reusable private signature asset | `tests/documents`, visit-document/provider-asset suites; client `EncounterDocumentsCard` |
| Invoices, no-charge, extra costs and financial approvals | Enforce team initiation and typed independent approval; protect indirect clinical effects; freeze financial attribution | No new fee/payment/refund from takeover; R1 payments still work; D2 clinical assignment grants no accounting powers; return/credit cannot bypass clinical ownership; old invoice read policy preserved | `tests/billing/{invoice-from-visit,visit-consultation,paid-services-locked,no-charge,refunds-credits,doctor-invoices,invoice-read-scope}.test.ts` plus extra-cost/return coverage from inventory |
| Payments, cashier and insurer workflows | Keep cashier identity distinct from receptionist responsibility; explicitly resolve authorized non-team financial operations and multi-invoice allocations | No shifting cashier cash position; payment idempotency unchanged; each insurer/credit allocation requires its episode authorization and request; approvers cannot execute direct episode writes | `tests/billing/{payments,payments-own-scope,payment-idempotency,cash-count,insurer,insurer-reversal,balance-after}.test.ts` |
| Income, reports and exports | Update all attribution implementations consistently where needed; preserve historical access/totals; invalidate correct caches | Compare before/after invoice amounts, VAT, balances, income, doctor visibility, PDFs and CSVs; existing invoice attribution unchanged; new attribution follows documented rule; no report scope leak | `tests/billing/{provider-income,income-read}.test.ts`, `tests/reports/{attribution-parity,revenue-by-doctor,settlement-attribution,scopes,cache}.test.ts`; client `MyIncome` |
| Follow-up and entitlements | Separate this visit's responsibility from existing patient/provider entitlement and future booking rules | Transfer neither consumes nor duplicates a redemption; original entitlement remains; closing transferred visit and later D1/D2 visits select documented follow-up basis | `tests/follow-ups`, `tests/billing/{free-follow-ups,follow-up-policy}.test.ts`, `tests/rls/follow-up-isolation.test.ts`, `tests/cycle/follow-up-after-completion.test.ts` |
| Waiting room, Today, cache and notifications | Minimal takeover discovery, refresh affected lists, reliable notifications with appropriate recipients | No clinical notes in emergency list; assigned provider changes promptly; other branch/public display receives no new sensitive data; failures retry without duplicate transfer; unrelated visits unchanged | `tests/waiting-room`, `tests/isolation/cache-tenancy.test.ts`, communication suites; client `Today`, `WaitingDisplay`, `WaitingList.*` |
| Visit UI, hub, dialogs and autosave | Consume action capabilities everywhere; add bilingual accessible takeover/transfer dialogs and history | Read-only controls never write; takeover cancellation sends no request; reason validation; stale dialog conflict; permission loss stops autosave and retains local draft; navigation between visits does not reuse capabilities | Client `Encounter*`, `Encounters`, `AppointmentDialog.*`, hub appointment, intake, prescription and visit-document suites |
| Audit, API contracts and background jobs | Add transfer event/action metadata; update generated API contracts; trace jobs that act after request completion | Successful transfer history and audit agree; denial logs contain no clinical payload; jobs cannot act on stale user authority; legitimate system automations remain explicitly authorized | `tests/architecture`, audit and communication tests; generated OpenAPI checks |

### Regression fixture and execution gates

Use a shared realistic fixture: R1/R2, D1/D2/D3, an eligible provider in another branch, a non-provider Owner, an Owner who is also a provider, an assistant, an accountant, inactive/grant-revoked users, and a second organization. Include a paid consultation, unpaid service invoice, recorded procedure, draft prescription, issued signed document, active follow-up entitlement, linked treatment plan, and an unrelated later visit for the same patient.

For each endpoint, assert the allowed path, forbidden path, actual persisted database state, and relevant side effects. HTTP status checks alone are insufficient. After takeover compare the fixture's historical amounts, authorship, issued snapshots, original appointment identity and unrelated records; compare lists, doctor scopes and exports as well as direct detail reads. Explicitly define which current-provider fields are expected to change so preservation tests do not reject intended behavior.

1. Establish a baseline on the current checkout using the affected suites; record any pre-existing failures separately. Never revise an unrelated failing assertion merely to make this feature green.
2. Pass the central policy, role matrix, schema migration and tenant-isolation tests before integrating module changes.
3. Pass per-module tests from the table as that module changes, including transfer races under a disposable real database. Use port 5434, never the owner's port 5433; one test process at a time.
4. Run the combined server regression set spanning clinical, finance, attribution, follow-up and notifications, followed by the affected client suites and the full client unit/component suite. Record actual test summaries; missing/zero-test summaries are not passes.
5. Run server/client typecheck, lint, build/bundle checks, generated API and migration-safety checks. Include admin role/permission rendering checks only where the shared permission catalogue affects that application. Use automated API/component tests; no browser test rounds.
6. Release additive schema and safe attribution backfill, then API enforcement, then client. Run automated deployment API checks with isolated test identities/data: denial for unrelated staff, successful D1 workflow, D2 takeover and D1 revocation. Do not test by modifying real care episodes. Keep rollback compatible with the new data and never silently restore the old broad edit bypass.

**Readiness conclusion:** the responsibility and emergency behavior is sufficiently defined for detailed implementation planning. The risk-resolution decisions below now supply the proposed contracts for finance, attribution, longitudinal context and document correction. They must be encoded in the authoritative specification before implementation. This is a cross-module authorization change, not a small permission-checkbox fix. Tests can substantially reduce regression risk; this review does not promise zero impact or substitute for executing the gates on the implementation.

## Concrete risk resolutions before implementation

These are the consolidated policy decisions for implementation. They must be reflected in the authoritative specification before application changes. No application behavior has changed.

### 1. Prevent takeover from moving income or financial read access

**Decision:** emergency takeover changes current clinical responsibility only. Freeze the episode's financial attribution provider independently at admission/visit creation. Each invoice stores its own nullable attribution provider from the episode, plan or appointment financial identity when created, together with provenance. Preserve that attribution through draft edits, issue, payment, refund and credit. An invoice deliberately created without a provider remains unattributed; do not replace explicit null with a live-parent fallback.

For this feature, all later invoices for the same episode use its frozen financial attribution. A replacement doctor's new separate episode uses that new episode's attribution. Do not introduce performer-based revenue splitting or automatic financial reassignment. Actual procedure performers remain recorded independently. Transfers display who was booked, who continued care and whose income the invoice represents; printed historical identities must not be relabelled as if D2 performed D1's work.

Update `shared/attribution.ts`, its SQL twin in `report.repository.ts`, invoice summary scope, income lists, statement/receipt/PDF provider labels where financially meaningful, refunds/credits and report exports to use the same invoice attribution. Operational workload reports may use current/final responsibility, but must be labelled and kept distinct from financial income. D1 retains existing authorized financial visibility; D2's clinical assignment does not grant D1's financial records. Give D2 only the separately authorized visit-level payment/admission status needed to continue care, without adding that invoice to D2's income.

**Migration:** backfill episode/invoice attribution using the current documented provider precedence before enabling transfers; compare old and new per-provider invoice IDs, amounts and totals. Historical transfers before this feature cannot be reconstructed reliably from current rows alone. Preserve the pre-migration observed attribution, retain any reliable historical evidence, and document exceptions rather than inventing past ownership. Once backfilled and validated, use snapshots consistently; never leave one report on mutable parent-provider logic.

**Proof:** D1's paid consultation and existing service invoice, later D1-attributed invoice for the same episode, refunds/credits, totals, CSV/PDF and summary scope remain consistent before/after D2 takeover. D2's new separate visit is attributed to D2. Prisma and SQL provider filters return identical invoice sets. Zero-value, plan-only and unattributed invoices retain existing semantics.

### 2. Financial operations through controlled requests

Non-team finance staff have no direct episode-write exception. They act only on the typed requests defined here.

**Rule:** a financial permission alone never permits an outsider to change an episode. R1 initiates permitted front-desk operations; D1/D2 initiates permitted clinical financial requests. An authorized non-team financial employee may read their financial scope and approve/reject a specific submitted request. They cannot create arbitrary episode changes, edit its clinical data, or alter a request's approved contents. An approval decision is its own protected resource; the server executes the narrowly defined approved financial effect.

| Operation | Initiator | Non-team financial employee | Execution |
|---|---|---|---|
| Ordinary payment / permitted draft invoice work | Assigned receptionist with original financial grants | Read/reconcile under original scope; no direct episode edit | Existing permitted desk operation |
| Discount, refund, credit, financial waiver or extra-cost decision requiring approval | Assigned receptionist or current clinician according to action and original grants | Approve/reject the exact request with reason; cannot change requested amounts/items | Server applies the validated approved effect atomically |
| Whole procedure return | Current assigned clinician | Approve/reject financial settlement only | Server applies the exact clinician-requested return and settlement together, preserving paid-service rules |
| Insurer settlement allocation or reversal | Assigned receptionist submits invoice-specific allocation/reversal request | Reconcile imported receipt and approve/reject allocations covered by submitted requests | Server posts only authorized invoice allocations; unmatched money stays explicitly unapplied |
| Cash count / reconciliation | Actual cashier and authorized reviewer | Existing own cash/review operations | No automatic payment, refund, balance adjustment or clinical change on an episode |
| Clinical data, provider assignment, issuing/signing clinical documents | Current assigned clinician through defined workflows | No action through finance approvals | Original clinical authorization required |

#### Request and approval contract

- A request records episode, responsibility revision, initiator, action, exact financial payload, currency, affected invoice/line/payment IDs, expected record versions, reason, expiry, status and a stable request identifier. Related records must belong to the same authorized patient/episode or be explicitly validated per allocation. Generic executable payloads and arbitrary field updates are prohibited.
- The initiating team member must hold the original action/request grant. The approver needs the action-specific approval grant, financial scope and branch authorization. Approval grants do not supply initiation rights for someone else's episode. Clinical requests require current clinical responsibility; desk requests require current desk responsibility.
- For operations requiring approval, require distinct initiating and approving users. Multiple roles on one account do not permit self-approval. If no eligible second approver exists, keep the request pending; do not silently fall back to direct edits. Ordinary permitted payments remain usable without introducing approval for every collection.
- Requests needing a financial decision go directly to pending approval; ordinary invoice issue or editing does not gain an additional financial power through this workflow. Map every current finance write endpoint to permitted team execution, typed request/decision, or non-mutating reconciliation before enabling enforcement.
- Approvers may approve or reject, not rewrite amounts, currency, targets or procedure effects. A change requires rejection/withdrawal and a new versioned request from the assigned team. No free-form approver “adjust balance” endpoint.
- On approval, recheck requester activation and applicable grants, responsibility revision, branch/tenant, record versions, current refundable/allocatable limits, and financial/clinical states under the transaction's locks. Responsibility changes invalidate pending episode requests; the new responsible participant must review and resubmit. Capture the decision and its effect atomically. Expired, withdrawn, rejected, stale or already-executed requests cannot execute.
- Financial execution records the original requester, approver and executing system operation separately. For payments/refunds, retain the actual collector/disburser and payment-method evidence; approval never makes the approver the cashier or fabricates cash movement. Settlement uses an explicit event/idempotency key and an audit link to the request.
- Insurer bulk receipts may be entered as unapplied funds by authorized finance staff, without changing episode balances. Each allocation/reversal requires an eligible team-submitted request; validate every allocation and available funds. A bulk action may only execute its explicitly authorized subset and must report unapproved entries as pending, never silently allocate them. Use atomic execution per submitted allocation batch: every item must be approved and current, or the batch makes no allocation. Process an authorized subset only as a separately identified batch, with explicit pending results for excluded items.
- Old generic invoice/payment/return endpoints and background jobs must call the same policy. A request ID cannot authorize different amounts, other invoices or additional clinical transitions. System execution is limited to the request type and immutable approved payload.
- Notifications and queues identify requests awaiting team initiation or approver action. Management resolves staff absence through explicit desk handover or clinical takeover, not by impersonating the assigned employee or directly editing finance. Patient-level credit applications affecting multiple episodes require authorization for every affected episode; otherwise remain pending.

#### Financial approval acceptance tests

1. Accountant/Owner with broad finance grants cannot directly edit invoice lines, collect episode payments, issue credits/refunds, allocate insurer funds or alter clinical data for another employee's episode.
2. R1's ordinary authorized desk payment still succeeds. R2 cannot initiate that episode's request or bypass through a patient/payment/invoice child endpoint.
3. A valid request can be approved by an eligible independent approver; exactly its stated financial effect occurs once. Duplicate approvals/retries produce no duplicate refund, credit, allocation or clinical transition.
4. Self-approval, payload changes, substituted targets, stale amounts, withdrawn/expired requests and cross-tenant/branch decisions fail without financial or clinical changes.
5. Takeover or desk handover invalidates pending requests; old approval cannot execute until the new responsible team reviews/resubmits. Concurrent approval/handover obeys one lock/revision ordering.
6. An insurer receipt can remain unapplied and be reconciled; only requested/approved allocations affect balances. Multi-episode credit and bulk allocation cannot bypass a missing episode authorization.
7. Cash count/reconciliation remains functional without granting permission to fabricate payments, mutate patient balances, change financial attribution or edit care records. Cashier/disburser attribution remains correct.
8. No eligible second approver leaves an honest pending state, clear explanation and notification; no hidden permission bypass. Existing unsubmitted financial work is migrated to explicit requests or remains blocked with a recoverable queue entry.

**Result:** there is no general non-team financial-write exception. There is a narrowly defined approval role over team-submitted requests, with bounded system execution. This intentionally changes existing direct accounting workflows and requires corresponding API, UI, insurer-payment, credit/refund, migration and regression work before rollout.


### 3. Keep shared patient history usable without a context bypass

**Decision:** do not assign the entire patient permanently to R1/D1. Visit-linked writes resolve their real parent episode from the database. Patient-level clinical additions or changes made during care require a validated active episode for that patient and the current responsible provider's original module grant. A future legitimate provider can work through their own episode. Desk staff can update allowed demographic/contact fields through their assigned appointment context, never clinical fields merely because they are assigned reception.

Require and validate episode context for longitudinal clinical write/import routes that currently have only a patient ID. Updating an existing shared record retains revision/author history and the original module's lifecycle restrictions. Do not make old visit-specific records writable through a different episode for the same patient. Dedicated administration/import workflows outside an episode require a separately named, scoped authority; existing generic patient-write permission must not become an escape hatch. This preserves shared reads while making each write attributable to its actual care or administrative purpose.

**Proof:** correct-patient D2 future visit works; unrelated patient context, an inactive/completed context where active care is required, cross-tenant child ID, and substituted parent IDs fail. Old visit procedures remain protected. Concurrent allergy/chart updates retain stale-write protection and author history. Legitimate administrative import remains available only through its explicit authority.

### 4. Continue prescriptions/documents without impersonating D1

**Decision:** D2 may use the existing explicit correction/cancellation workflow only after takeover and only with the original grants, licensing, reason, time-window and state requirements. The inspected prescription and visit-document services authorize these operations through visit access; they do not establish a general original-issuer-only rule. Preserve those safeguards while replacing broad visit scope with current responsibility.

An issued artifact's content and signature snapshot remain immutable. Cancellation records D2 as the cancelling actor and preserves the original. Correction produces a linked replacement draft, reviewed and issued by D2 with D2's own credentials/assets. Existing draft prescriptions/documents require explicit D2 review before issue; do not copy D1's asset selection into a D2 issuance. A takeover never resets issuance windows or reopens a completed visit. Original and replacement remain distinguishable in history and reprints. Country-specific restrictions already present remain additional conditions.

**Proof:** original issued content/issuer/assets unchanged; cancellation actor is D2; replacement links to original and signs as D2; D1's reusable assets inaccessible; failed/out-of-window correction makes no partial change. D1 cannot issue a pending draft after responsibility changes.

### 5. Separate clinical follow-up from financial entitlement

**Decision:** D2 owns clinical follow-up decisions for the transferred visit and receives its resulting clinical follow-up work. Earlier follow-up entries from other visits remain unchanged. Financial entitlement stays attached to its original patient/provider/anchor and redemption records. Takeover does not create, transfer, consume, extend or duplicate it. No automatic rescheduling of already booked future appointments. If a later D2 appointment does not qualify under the original provider-specific entitlement, show the existing qualification/payment decision explicitly rather than silently applying D1's benefit or charging a new fee during takeover.

**Proof:** D2 sees the transferred visit's clinical follow-up; D1's unrelated prior follow-up remains. Existing redemption IDs/counts/windows and appointment bookings are byte-for-byte unchanged by transfer. Reminder and booking matching use the documented clinical provider, while entitlement eligibility continues to use its original financial provider.

### 6. Stop stale writes and preserve clinical authorship

**Decision:** one responsibility revision and shared episode locking discipline coordinates takeover, clinical writes, lifecycle changes and coupled financial/clinical actions. Read/check/write must happen under that discipline, including child-ID endpoints. Durable external work needs a consistent intent/outbox recorded in that transaction and explicit dispatch rules; do not claim that a database lock alone controls an external provider after commit. For example, dispatching an already authorized issued artifact preserves its issue authority, whereas creating a new artifact requires current authority.

Retain append-only note revisions or equivalent auditable before/after history with author and transfer revision; taking over does not relabel the shared notes as D2-authored. Preserve recorder/performer/issuer fields on child records. The client stops autosave on loss of authority, retains its local draft, and clearly warns that it has not been saved; it never submits D1's draft as D2.

**Proof:** deterministic interleaving tests for takeover versus note/procedure/issue/complete/return commits; exactly one winning takeover; repeated idempotency key cannot take a later visit back; transaction failure leaves no transfer event. Existing authorized committed records retain their original authors.

### 7. Limit emergency-button misuse and legacy lockout

**Decision:** the button is a deliberate exception, available only to explicitly granted active eligible providers in that visit's branch. Limit discovery to required patient/visit identification; do not return notes before commit. Require a reason and confirmation, rate-limit repeated attempts, record access/transfer history and notify authorized reviewers. Administrative role or a broad update grant never implicitly enables it. Authorization cannot prove that a doctor's stated emergency is true; accountability and retrospective review address that residual risk without requiring the unavailable doctor to approve.

Unassigned legacy records use a distinct audited assignment-resolution process with explicit assignment authority. It can resolve missing responsibility but cannot overwrite a valid assignment through the generic path or grant clinical rights to its administrator. Missing receptionist responsibility requires explicit desk assignment or a controlled desk handover; never silently pick the last editor. Deactivated current doctors can be replaced through the same emergency rules; target eligibility is rechecked at commit.

**Proof:** unauthorized discovery and takeover denied; no extra note leakage; reviewers notified only after commit; deactivation/revocation race denied; valid assigned visits cannot be seized through legacy resolution. Existing no-provider financial rows remain deliberately unattributed.

### Release gate for the resolved risks

First amend the specification with these consolidated contracts, including the team-request and independent financial-approval workflow. Then implement and verify in layers: schema/snapshot backfill and parity checks; central authorization and responsibility; clinical/financial endpoint integration; atomic takeover; UI/capability refresh. Keep takeover unavailable until all layers and historical attribution checks pass. Assignment enforcement must not be enabled on unresolved legacy episodes without the resolution path. Deployment and rollback need compatible API/schema versions; a UI-only rollback must never restore a server bypass.

These solutions resolve the design choices identified by the review. Their effectiveness remains to be demonstrated by the per-module and concurrency test gates above; no runtime risk is described as fixed until the implementation passes them.
