# Visit responsibility endpoint inventory

Status: incomplete implementation inventory, updated 2026-12-07. Strict-mode API behavior is implemented for selected assignment, encounter, return, discount and refund paths and is exercised in focused tests; the runtime default remains legacy/off. Rows marked `verify` require tracing controller/service/repository and are not authorization claims. This matrix is still not exhaustive and does not authorize enabling strict mode.

| Route family / entry | Mutations and side effects to cover | Episode resolution | Current authority source | Required responsibility rule | Evidence |
|---|---|---|---|---|---|
| `appointments` create/update/cancel/status/assign | Appointment lifecycle, provider and desk assignment, notifications | Appointment episode; create establishes one | Appointment permissions and branch scope | Desk/provider responsibility; assignment workflow; revision and lock | appointment route/service tests |
| `encounters` create/update/delete/complete/cancel/reopen/follow-up/category | Visit state, clinical text, billing hooks, follow-up | Encounter's appointment or direct walk-in episode | Encounter permission; some actions use alternate `record_findings` | Require responsible provider for clinical actions; no Owner bypass | `tests/encounters` |
| `diagnoses` and findings child-ID routes | Add/update/remove findings, chronic patient updates | Resolve finding → encounter → episode | Findings/encounter permissions | Authorize resolved episode before child mutation | assistant findings / diagnosis tests |
| `procedures` child-ID routes and bulk tooth planning | Create/update/remove procedure; chart/plan/invoice hooks | Procedure → encounter → episode | Encounter update | Team write; lock episode and validate state/revision | procedures / dental tests |
| dental chart and treatment plan routes | Chart mutations, plan links, planned procedures, completion/revert hooks | Patient/plan links may span encounters; verify each action | Dental / treatment plan permissions | Episode actions bind to originating episode; shared patient records retain separate rules | dental / plan tests |
| intake appointment and encounter routers | Create/update per-visit intake and audit records | Appointment or encounter | Intake permission | Current desk/provider according to field/action policy | intake tests |
| perio exam routes | Draft readings, complete/reopen, exports | Exam → patient; associate visit when applicable | Perio permissions | Resolve episode where visit-linked; patient-level chart rule otherwise | perio tests |
| documents and prescriptions | Draft/update/archive/issue/cancel/correct, signed artifacts | Visit or patient document relation | Document/prescription permissions | Draft edits and issuance require responsible clinician; preserve issuer and immutable snapshot | document/prescription tests |
| invoices, payments, insurer allocations, refunds, credits, discounts, settlements | Create/edit/issue/cancel, receive/refund/allocate, credit/reissue | Invoice → encounter/plan; payment may be cross-episode | Financial permissions and scopes | Team-submitted exact requests for outsider decisions; preserve cashier and frozen attribution | billing tests |
| patient-level shared records, messages, exports/imports | Consent, communication, import/apply, clinical exports | Patient or cohort; visit side effects must resolve episode | Module permissions | Keep shared administration distinct; episode mutations use episode policy | patient/communication/exchange tests |
| queues, schedulers, workers, hooks, CLI | Automatic messages, invoice creation, plan hooks, cleanup | Resolve originating entity and episode | System identity / bounded job | Explicit bounded system effects, idempotency and audit; never bypass episode state | queue/worker tests |
| reports, downloads, print/PDF | Read/export; some routes emit audit events | Resolve episode for episode-scoped artifact | Existing read/export scope | Read rules stay separate; exports cannot mutate episode | report/document tests |

## Additional-cost request workflow traced 2026-12-07

| Method/path | Service | Parent/effect | Strict-mode check | Evidence / remaining |
|---|---|---|---|---|
| `POST /api/v1/treatment-plans/:id/additional-costs` | `additional-cost.service.requestCost` | Treatment plan; optional encounter link; stores exact clinical reason and proposed amount | When encounter-linked, locks episode before request insertion, requires current responsible provider, snapshots revision. Plan-only requests retain plan-scope rules. | Strict integration verifies request revision capture/takeover invalidation; legacy approval and emergency suites pass 26 tests. Other-branch and concurrent barriers remain. |
| `POST /api/v1/additional-costs/:id/consent` | `additional-cost.service.recordConsent` | Patient/guardian consent recorded as a separate actor fact | When encounter-linked, locks episode, requires matching captured revision and currently assigned provider or receptionist. | Covered by strict linked-request integration for the still-current provider; stale-consent and desk-handover cases remain. |
| `POST /api/v1/additional-costs/:id/decision` | `additional-cost.service.decide` | Financial decision; approval writes planned item/agreement in same transaction | Independently rejects requester self-approval. For encounter-linked strict requests, locks episode before plan, rechecks captured revision, active requester and current responsible provider before effect. | Strict integration proves takeover marks the request `invalidated`, blocks approval and creates no planned item; approval-role/idempotence regressions in existing 26-test set. Barrier-controlled races remain. |
| `POST /api/v1/additional-costs/:id/withdraw` | `additional-cost.service.withdraw` | Closes pending patient-consent/finance request | Requester may withdraw; no financial effect executes. | Existing emergency-expiry suite covers withdrawal. Episode transition race coverage remains. |
| `GET /api/v1/treatment-plans/:id/additional-costs`, `GET /api/v1/additional-costs` | `additional-cost.service.listForPlan/queue` | Plan detail / consent and finance queues | Existing read grants and branch/provider scoping; no clinical notes added to queue. | Legacy queue tests remain in the existing additional-cost suite; explicit cross-branch strict queue case remains. |

Episode takeover and accepted transfer now set visit-linked pending additional-cost requests with a captured episode revision to `invalidated` in the same transaction as responsibility change. Appointment/encounter closure does not invalidate them because approved emergency work may be billed after the visit; revision and current-provider checks still control execution.

## Strict typed finance routes and legacy fail-closed paths

| Method/path | Current strict behavior | Why the route is not activated | Evidence |
|---|---|---|---|
| `POST /api/v1/encounters/:encounterId/no-charge` | Legacy mode retains the existing waiver; strict mode submits an immutable `waiver` request and makes no early no-charge mutation. | Responsible provider/receptionist with existing `invoices:update` and `care_episodes:financial_request`; exact note and revision captured. | Strict integration: exact replay, no early mutation, self-approval denied, independent execution, withdrawal, rejection; legacy no-charge suite 20/20. |
| `GET /api/v1/invoice-waiver-requests[/mine]`, `POST /:id/{approve,decline,withdraw}` | Waiver-specific branch/requester scope and independent decision; approve executes encounter no-charge effect atomically. | Approver requires `invoices:update` + `care_episodes:financial_decide`; requester may withdraw own pending request. | Strict integration plus audit completeness 5/5. Client Invoices queue tests cover decision and withdrawal actions. |
| `POST /api/v1/insurer-payments` with nonempty `allocations` | Remains fail-closed in strict mode; record the insurer receipt without allocations, then submit its allocation request. | Prevents finance grant from directly applying a team visit invoice allocation. | Strict integration asserts 409 and unchanged receipt count; on-account receipt plus separate request/execution pass. |
| `POST /api/v1/insurer-payments/:id/allocation-requests`, `GET /api/v1/insurer-payments/allocation-requests[/mine]`, `POST /allocation-requests/:requestId/{approve,reject,withdraw}` | Exact single-episode allocation batch; pending exposure is reserved; independent decision locks episode and invoice rows before atomic allocation/settlement. | Episode team requester plus financial request grant; independent finance approver with existing invoice grant. Cross-episode allocation is not supported. | Strict care-episode finance integration passes 1/1 with replay, self-approval denial and atomic execution; client request/queue flow remains open. |
| `POST /api/v1/insurer-payments/:id/reversal-requests`, `GET /api/v1/insurer-payments/reversal-requests[/mine]`, `POST /reversal-requests/:requestId/{approve,reject,withdraw}` | Exact full allocated receipt reversal for a single episode; atomically restores invoice balances and records payment/episode audits. | Independent finance decision and current request/revision checks; payments spanning episodes fail closed pending coordinated authorization. | Strict integration passes atomic reversal; client request/queue flow remains open. |
| `POST /api/v1/invoices/:id/settlements` with existing-credit application | Strict mode locks the source episode and requires the actor to be its current team; application may target only another invoice in that same episode. Cross-episode or unassigned targets return 409 before settlement/application writes until coordinated team approvals are implemented. | Existing invoice/payment grants plus source episode responsibility; source and target invoice locks. | Strict insurer integration verifies cross-episode application has no ledger side effects; coordinated all-team approval workflow remains open. |
| `POST /api/v1/insurer-payments/:id/reverse` for an allocated payment | Returns `409 billing.financial_approval_required` in strict mode. | Must use the typed reversal-request path above; unallocated receipt reversal retains the bounded legacy path. | Strict integration asserts 409 and unchanged payment, then verifies typed reversal execution. |

The matrix is deliberately conservative: an endpoint is not considered covered until its route, service, repository transaction, child-ID resolution, hooks and background effects have been traced and a test proves both allowed and denied cases. Expand this table to one row per concrete method/path before Batch A is complete.

## Concrete routes confirmed in route files

`service entry` below is the route handler; controller/service/repository tracing remains outstanding. Paths are relative to each router mount.

| Method / path | Handler | Parent / class | Existing grant | Policy classification to implement |
|---|---|---|---|---|
| `POST /appointments` | `createAppointment` | appointment episode creation | appointments:create | Team assignment; establish episode and responsible desk/provider |
| `POST /appointments/walk-in` | `walkInCheckIn` | direct episode creation | appointments:create + update | Team write; doctor walk-in must preserve unresolved desk responsibility |
| `POST /appointments/bulk-reschedule` | `bulkReschedule` | appointment batch | appointments:update | Bounded team operation; all-or-nothing eligibility and episode locks |
| `PUT /appointments/:id` | `updateAppointment` | appointment episode | appointments:update | Team responsibility; validate changed fields and state |
| `DELETE /appointments/:id` | `cancelAppointment` | appointment episode | appointments:delete | Team lifecycle action; audit and state check |
| `POST /appointments/:id/check-in` | `checkIn` | appointment episode | appointments:update | Desk-team action |
| `POST /appointments/:id/call` | `callPatient` | appointment episode | appointments:update | Desk-team operational action |
| `POST /appointments/:id/admit-unpaid` | `admitUnpaid` | appointment episode + finance | appointments:update | Team action; no financial bypass |
| `POST /appointments/:id/start` | `start` | appointment/visit episode | appointments:update | Team action; atomic episode/visit creation |
| `POST /appointments/:id/complete` | `complete` | appointment/visit episode | appointments:update | Responsible provider lifecycle action |
| `POST /appointments/:id/no-show` | `noShow` | appointment episode | appointments:update | Desk-team lifecycle action |
| `POST /appointments/:id/undo-no-show` | `undoNoShow` | appointment episode | appointments:update | Desk-team lifecycle action |
| `POST /appointments/:id/reschedule` | `rescheduleAppointment` | appointment episode | appointments:update | Team action; transfer assignment policy applies |
| `PUT /diagnoses/:id` | `updateDiagnosis` | diagnosis → encounter episode | encounters:update OR record_findings | Team clinical write after parent resolution |
| `DELETE /diagnoses/:id` | `removeDiagnosis` | diagnosis → encounter episode | encounters:update OR record_findings | Team clinical write after parent resolution |
| `PUT /procedures/:id` | `updateProcedure` | procedure → encounter episode | encounters:update | Team clinical write; preserve performer and billing attribution |
| `POST /procedures/:id/remove` | `removeProcedure` | procedure → encounter episode | encounters:update | Team clinical write; existing issued-line restrictions remain |
| `POST /dental-charts` | `createChart` | patient chart / possibly episode | dental_chart:write | Determine shared-chart versus episode-origin action |
| `PUT /dental-charts/:id` | `updateChart` | chart → patient | dental_chart:write | Resolve whether visit-scoped; shared record rule otherwise |
| `POST /dental-charts/:id/conditions/bulk` | `addConditionsBulk` | chart child bulk | dental_chart:write | Resolve parent; validate full batch before mutation |
| `POST /dental-charts/:id/teeth/status/bulk` | `setStatusBulk` | chart child bulk | dental_chart:write | Resolve parent; validate full batch before mutation |
| `PUT /dental-teeth/:id` | `updateTooth` | tooth → chart/patient | dental_chart:write | Resolve parent and classify shared vs episode write |
| `POST /dental-teeth/:id/conditions` | `addCondition` | tooth → chart/patient | dental_chart:write | Resolve parent and classify shared vs episode write |
| `PUT /dental-conditions/:id` | `updateCondition` | condition → chart/patient | dental_chart:write | Resolve parent and classify shared vs episode write |
| `POST /insurer-payments` | `createInsurerPayment` | insurer settlement / potentially many episodes | invoices:update | Bounded accounting action; exact attribution and atomic batch validation |
| `POST /insurer-payments/:id/reverse` | `reverseInsurerPayment` | insurer settlement | invoices:update | Exact reversal authority; preserve original actor/history |
| `POST /invoices` | `createInvoice` | invoice; encounter/plan parent where linked | invoices:create | Team request or bounded system effect; freeze attribution |
| `PUT /invoices/:id` | `updateInvoice` | invoice → episode/plan | invoices:create | Team responsibility or exact approved request; draft only |
| `POST /invoices/:id/items` | `addItem` | invoice → episode/plan | invoices:create | Team write; no arbitrary outsider episode edit |
| `POST /invoices/:id/refresh` | `refreshInvoice` | invoice → episode/plan | invoices:create | Bounded deterministic system recomputation |
| `POST /invoices/:id/issue` | `issueInvoice` | invoice → episode/plan | invoices:create | Team issuance; immutable issuer attribution |
| `POST /invoices/:id/cancel` | `cancelInvoice` | invoice → episode/plan | invoices:update | Exact bounded authority and financial state constraints |
| `POST /invoices/:id/credit-notes` | `createCreditNote` | invoice → episode/plan | invoices:update | Typed approval/request where actor is outside responsible team |
| `POST /invoices/:id/settlements` | `settleInvoice` | invoice → episode | invoices:update OR invoices:discount | Team receipt vs exact approved discount; keep cashier separate |
| `POST /invoices/:id/credit-and-reissue` | `creditAndReissue` | invoice → episode/plan | invoices:update + invoices:create | Team action or bounded approved request; preserve invoice history |
| `POST /payments/:id/refund` | `refundPayment` | payment → invoice → episode | payments:refund | Exact team-submitted refund request and one-time execution |
| `POST /report-events` | `createReportEvent` | report artifact → patient/visit | route validator (audit/event policy) | Read/export event only unless side effects discovered in service trace |
| `POST /prescription-sets` | `create` | organization catalogue | writers middleware | Shared administration, not episode assignment |
| `PUT /prescription-sets/:id` | `update` | organization catalogue | writers middleware | Shared administration, not episode assignment |
| `DELETE /prescription-sets/:id` | `remove` | organization catalogue | writers middleware | Shared administration, not episode assignment |
| `POST /encounters/:encounterId/prescriptions` | `createDraft` | encounter → episode | prescriptions:write | Require responsible provider; episode lock and policy recheck in draft transaction |
| `PUT /prescriptions/:id` | `updateDraft` | prescription → encounter → episode | prescriptions:write | Resolve persisted encounter; lock and recheck in draft transaction |
| `DELETE /prescriptions/:id` | `discardDraft` | prescription → encounter → episode | prescriptions:write | Lock and recheck before soft-discard |
| `POST /prescriptions/:id/issue` | `issue` | prescription → encounter → episode | prescriptions:write | Preserve licensing/window checks; lock and recheck in issuance transaction |
| `POST /prescriptions/:id/cancel` | `cancel` | prescription → encounter → episode | prescriptions:write | Lock and recheck before cancellation |
| `POST /prescriptions/:id/correct` | `correct` | prescription → encounter → episode | prescriptions:write | Lock and recheck while cancellation and replacement draft commit atomically |
| `POST /prescriptions/:id/send` | `send` | issued prescription → encounter → episode + message | prescriptions:print + messages:send | Preserve both grants; lock and recheck within the message-row creation transaction |
| `POST /prescriptions/:id/send/preview` | `sendPreview` | issued prescription → encounter → episode | prescriptions:print + messages:send | Read/preview only; no queued message or clinical mutation; retain existing print reach |
| `POST /documents/upload` | `upload` | optional encounter → episode; otherwise shared patient document | documents:upload | When linked to a visit, lock and recheck the responsible provider at document insert |
| `PUT /documents/:id` | `update` | persisted and requested encounter links → episode(s) | documents:read + documents:upload | Lock all affected episodes by stable ID and require current responsible provider on each linked episode |
| `DELETE /documents/:id` | `archive` | persisted encounter → episode; otherwise shared patient document | documents:read + documents:upload | Preserve uploader/approver rule; additionally recheck visit responsibility under the episode lock when linked |
| `POST /documents/:id/restore` | `restore` | persisted encounter → episode; otherwise shared patient document | documents:read + documents:upload | Preserve uploader/approver rule; additionally recheck visit responsibility under the episode lock when linked |
| `POST /patients/:patientId/perio-exams` | `start` | optional encounter → episode; otherwise patient periodontal chart | perio_chart:write | For a visit-linked exam, lock and require responsible provider in exam creation transaction |
| `PUT /perio-exams/:id` | `updateHeader` | persisted and requested encounter link(s) → episode(s) | perio_chart:write | Lock involved episodes before exam row; require responsible provider on each linked episode |
| `PUT /perio-exams/:id/teeth/:toothNumber` | `saveTooth` | exam → optional encounter episode | perio_chart:write | Preserve draft/site rules; check responsibility under episode-first lock |
| `POST /perio-exams/:id/complete` | `complete` | exam → optional encounter episode | perio_chart:write | Lock and authorize before summary/assessment transaction |
| `POST /perio-exams/:id/reopen` | `reopen` | exam → optional encounter episode | perio_chart:reopen | Lock and authorize before assessment and status transaction |
| `POST /perio-exams/:id/copy` | `copy` | target exam → optional encounter episode | perio_chart:write | Source is a completed historical exam; lock/authorize only the target's visit |
| `DELETE /perio-exams/:id/copy` | `undoCopy` | target exam → optional encounter episode | perio_chart:write | Lock and authorize before clearing copied layers |
| `DELETE /perio-exams/:id` | `remove` | exam → optional encounter episode | perio_chart:write | Lock and authorize before draft soft-delete |
| `PUT /perio-exams/:id/assessment` | `updateAssessment` | exam → optional encounter episode | perio_chart:write | Lock and authorize before assessment update |
| `POST /patients/:patientId/microbiology-samples` | `createSample` | shared patient record; no encounter foreign key | microbiology:write | Shared-history action; no care-episode provider substitution |
| `PUT /microbiology-samples/:id` | `updateSample` | persisted patient record; no encounter foreign key | microbiology:write | Shared-history action; no care-episode provider substitution |
| `DELETE /microbiology-samples/:id` | `deleteSample` | persisted patient record; no encounter foreign key | microbiology:write | Shared-history action; no care-episode provider substitution |

This concrete list covers only write declarations discovered in the inspected appointment, encounter, dental, invoice, insurer-payment, payment, clinical-exchange and prescription-set route files. It is not a complete matrix: continue discovery across every module and inspect router mounts before marking Batch A complete.

## Visit responsibility workflow routes added during implementation

These routes are mounted at `/api/v1/care-episodes`. They require strict mode and remain dormant under the default legacy mode. Service-level checks enforce episode revision, parent/branch, target eligibility and responsibility; the linked episode is locked during offer creation and response.

The generic audit path parser does not recognize these three-level nested URLs. The context read, offer creation/decision and emergency takeover therefore record `care_episode` audit entries directly in their transactions.

| Method / path | Handler → service | Route grant | Episode and side effect | Policy class / state |
|---|---|---|---|---|
| `GET /encounters/:encounterId/takeover-context` | `takeoverContext` → `care-episode.service.takeoverContext` | `care_episodes:read_context` | Minimal branch/assignment/status context only | Bounded emergency discovery; eligible same-branch provider |
| `POST /encounters/:encounterId/takeover` | `takeover` → `care-episode.service.emergencyTakeover` | `care_episodes:takeover` + rate limit | Revises provider, encounter and linked appointment; appends assignment history; invalidates requests/offers | Explicit emergency takeover; confirmed in-progress visit, baseline encounters:update, reason, expected revision and persisted idempotency key |
| `POST /{encounters/:encounterId,appointments/:appointmentId}/provider-transfers` | `providerTransferOffer` → `care-episode.assignment.createTransferOffer` | `care_episodes:transfer` and original encounter update grant | Creates immutable 24-hour versioned offer | Current responsible provider; eligible same-branch target; unchanged revision |
| `POST /{encounters/:encounterId,appointments/:appointmentId}/desk-handovers` | `deskHandoverOffer` → `care-episode.assignment.createTransferOffer` | `care_episodes:handover_desk` | Creates immutable 24-hour versioned offer | Current responsible receptionist; eligible same-branch target; unchanged revision |
| `POST /{encounters/:encounterId,appointments/:appointmentId}/resolve-assignment` | `resolveMissingAssignment` → `care-episode.assignment.createTransferOffer` | `care_episodes:resolve_assignment` | Evidence-backed incoming receptionist offer; no immediate assignment change | Missing/inactive desk responsibility only; manager cannot self-target or accept |
| `POST /transfers/:offerId/{accept,reject,withdraw}` | `acceptTransfer`, `rejectTransfer`, `withdrawTransfer` → `care-episode.assignment.respondToTransferOffer` | `care_episodes:accept_transfer` or initiator's offer grant | Accept may update episode and linked operational provider, append history, invalidate siblings/financial requests | Target accepts/rejects; initiator withdraws; acceptance rechecks current revision, expiry, target eligibility and initiator active status |

## Lifecycle invalidation hooks (implemented; lock coverage incomplete)

`care-episode.lifecycle` invalidates pending offers and financial requests in the same database transaction as the following parent state changes:

- Appointment transition to cancelled, completed or no-show.
- Appointment bulk cancellation and the old appointment in a reschedule transaction.
- Encounter completion and cancellation (including its coupled appointment transition).

Each hook resolves the episode through its appointment or encounter foreign key. Acceptance also checks current parent status, so an offer cannot be accepted for a completed/cancelled encounter or an ineligible appointment. This closes the stale-pending-work gap for these lifecycle paths; it does not provide the common episode-first lock for all visit writers, and lifecycle-versus-acceptance race coverage remains required before strict mode can be enabled.

## Mount and service trace: appointment and encounter core

These concrete paths were checked against `server/src/app.ts`, their route files, controllers and service entry points. Transaction and child-parent implementation details are not all verified yet; rows remain open until marked reviewed.

| Method / path | Controller → service | Current route grant | Episode and side effect | Policy class / state |
|---|---|---|---|---|
| `POST /api/v1/appointments` | `appointment.controller.createAppointment` → `appointment.service.createAppointment` | appointments:create | Creates appointment, patient/branch/provider assignment, reminders/hooks | Team assignment; establish episode; scheduled |
| `POST /api/v1/appointments/walk-in` | `appointment.controller.walkInCheckIn` → appointment service walk-in operation | appointments:update + create | Creates arrived appointment/check-in | Team assignment; episode with provider and explicitly unresolved desk where doctor creates it |
| `POST /api/v1/appointments/bulk-reschedule` | appointment controller → `appointment.service.bulkReschedule` | appointments:update | Multiple appointments, possible notifications | All-or-nothing bounded team operation; every episode lock |
| `PUT /api/v1/appointments/:id` | appointment controller → `appointment.service.updateAppointment` | appointments:update | Appointment fields/assignment | Responsible team, state-specific |
| `DELETE /api/v1/appointments/:id` | appointment controller → `appointment.service.cancelAppointment` | appointments:delete | Cancels appointment and dependent pending work | Responsible desk/team; scheduled/arrived states per existing service |
| `POST /api/v1/appointments/:id/check-in` | appointment controller → `appointment.service.checkIn` | appointments:update | Arrival/ticket, checked-in actor | Responsible receptionist; scheduled |
| `POST /api/v1/appointments/:id/call` | appointment controller → `appointment.service.callPatient` | appointments:update | Waiting-room call and call history | Responsible desk; arrived |
| `POST /api/v1/appointments/:id/admit-unpaid` | appointment controller → appointment billing hook | appointments:update | Records reason for unpaid admission | Team decision; preserve separate finance grants |
| `POST /api/v1/appointments/:id/start` | appointment controller action → encounter creation service | appointments:update | Starts appointment and creates/links encounter | Team actor; single transaction must attach same episode |
| `POST /api/v1/appointments/:id/complete` | appointment controller action → appointment service | appointments:update | Appointment close without/with visit and reason | Responsible actor; existing state machine |
| `POST /api/v1/appointments/:id/no-show` | appointment controller → appointment service | appointments:update | No-show state and actor | Responsible desk; eligible appointment state |
| `POST /api/v1/appointments/:id/undo-no-show` | appointment controller → appointment service | appointments:update | Restores prior appointment state | Responsible desk; no visit begun |
| `POST /api/v1/appointments/:id/reschedule` | appointment controller → appointment service | appointments:update | Replaces appointment and links reschedule history | Responsible desk; offer/assignment consistency required |
| `POST /api/v1/encounters` | `encounter.controller.createEncounter` → `encounter.service.createEncounter` | encounters:create | Creates direct visit or links appointment; hooks may create billing/clinical rows | Create/attach episode atomically; in_progress |
| `PUT /api/v1/encounters/:id` | encounter controller → `encounter.service.updateEncounter` | encounters:update | Clinical notes/visit fields | Responsible clinician; in_progress, versioned |
| `PUT /api/v1/encounters/:id/follow-up` | encounter controller → `encounter.service.updateFollowUp` | encounters:update | Follow-up decision/date/notes | Responsible clinician; completed visit allowed under existing rule |
| `PUT /api/v1/encounters/:id/classification` | encounter controller → `encounter.service.classifyVisit` | encounters:update | Visit category | Responsible clinician; state checks in service |
| `PUT /api/v1/encounters/:id/treatment-plan` | encounter controller → `encounter.service.setTreatmentPlan` | encounters:update | Link/unlink plan session | Responsible clinician; open visit and plan constraints |
| `PUT /api/v1/encounters/:id/case` | encounter controller → `encounter.service.setCase` | encounters:update | Close/reopen clinical case flag | Responsible clinician; existing case state rules |
| `POST /api/v1/encounters/:id/complete` | encounter controller → `encounter.service.completeEncounter` | encounters:update | Completes visit and billing hooks | Responsible clinician; in_progress |
| `POST /api/v1/encounters/:id/cancel` | encounter controller → `encounter.service.cancelEncounter` | encounters:update | Cancels visit and dependent drafts/hooks | Responsible clinician; cancellable state |
| `POST /api/v1/encounters/:id/reopen` | encounter controller → `encounter.service.reopenEncounter` | encounters:update | Reopens visit with reason/audit | Responsible clinician only under new rule; existing admin reopen behavior changes |
| `POST /api/v1/encounters/:id/diagnoses` | encounter controller → `encounter.service.addDiagnosis` | encounters:update OR record_findings | Visit finding and denormalized patient history | Responsible clinician or policy-approved recorder; open visit |
| `PUT /api/v1/diagnoses/:id` | encounter controller → `encounter.service.updateDiagnosis` | encounters:update OR record_findings | Child finding update | Resolve diagnosis → encounter → episode; responsibility/state check |
| `DELETE /api/v1/diagnoses/:id` | encounter controller → `encounter.service.removeDiagnosis` | encounters:update OR record_findings | Soft-delete finding and patient denormalization | Resolve diagnosis → encounter → episode; responsibility/state check |
| `POST /api/v1/encounters/:id/procedures` | encounter controller → `encounter.service.addProcedure` | encounters:update | Procedure, tooth chart, plan and invoice hooks | Responsible clinician; open visit, all hooks atomic |
| `PUT /api/v1/procedures/:id` | encounter controller → `encounter.service.updateProcedure` | encounters:update | Child procedure and linked financial/chart state | Resolve procedure → encounter → episode; validate invoice state |
| `POST /api/v1/procedures/:id/remove` | encounter controller → `encounter.service.removeProcedure` | encounters:update | Audited removal, plan/chart/draft invoice reconciliation | Resolve child parent; open visit and existing issued-line restrictions |

Mount details: appointment routes are mounted at `/api/v1/appointments`; appointment intake, visit-category and invoice routers mount before them. Encounter child routers (intake, invoice, no-charge, consultation, bill, billing, prescriptions, visit documents and detailed report) mount before `/api/v1/encounters`; diagnosis and procedure routers mount separately. Thus parent resolution must use repositories for child-ID routes rather than assuming the URL carries the episode ID.

## Mount and service trace: financial entry points

| Method / path | Controller → service | Existing grant | Episode / effect | Proposed authority class |
|---|---|---|---|---|
| `POST /api/v1/invoices` | `invoice.controller.createInvoice` → `invoice.service.createManual` | invoices:create | Manual draft; may be unlinked or tied to a visit | Team operation only when tied to episode; shared/manual invoice scope otherwise |
| `PUT /api/v1/invoices/:id` | `invoice.controller.updateInvoice` → `invoice.service.update` | invoices:create | Draft header update; invoice parent resolution | Team or exact approved request; draft only |
| `POST /api/v1/invoices/:id/items` | `invoice.controller.addItem` → `invoice.service.addItem` | invoices:create | Draft line mutation; may alter visit balance | Team / exact request; draft only |
| `POST /api/v1/invoices/:id/refresh` | `invoice.controller.refreshInvoice` → invoice service | invoices:create | Recomputes draft lines from source visit | Bounded deterministic system effect, episode-aware |
| `POST /api/v1/invoices/:id/issue` | `invoice.controller.issueInvoice` → invoice service | invoices:create | Issues immutable invoice | Assigned team issuer; preserve issuer identity |
| `POST /api/v1/invoices/:id/cancel` | `invoice.controller.cancelInvoice` → invoice service | invoices:update | Cancels draft/issued invoice under existing constraints | Team or exact approved request, state-specific |
| `POST /api/v1/invoices/:id/credit-notes` | `invoice.controller.createCreditNote` → invoice service | invoices:update | Creates financial reversal artifact | Exact team request / bounded approval execution |
| `POST /api/v1/invoices/:id/settlements` | `invoice.controller.settleInvoice` → settlement service | invoices:update OR invoices:discount | Patient receipt, discounts, other settlement types | Team receipt; exact approved request for externally decided discount; keep cashier actor |
| `POST /api/v1/invoices/:id/credit-and-reissue` | `invoice.controller.creditAndReissue` → invoice service | invoices:update + create | Credit plus replacement draft | Team or approved exact request; preserve lineage |
| `POST /api/v1/invoices/:id/payments` | `payment.controller.createPayment` → payment service | payments:create | Patient payment and ticket; invoice→episode | Assigned cashier/team; preserve `received_by`; idempotency |
| `POST /api/v1/payments/:id/refund` | `payment.controller.refundPayment` → payment service | payments:refund | Refund of payment→invoice→episode | Exact refund request and one-time bounded execution |
| `POST /api/v1/insurer-payments` | insurer payment controller → allocation service | invoices:update | Allocates insurer receipt across invoices | Exact submitted allocation batch, atomically validated |
| `POST /api/v1/insurer-payments/:id/reverse` | insurer payment controller → allocation service | invoices:update | Reverses allocation | Exact submitted reversal; preserve source receipt |
| `POST /api/v1/appointments/:appointmentId/invoice` | appointment invoice controller → invoice service | router-specific | Check-in draft invoice from appointment | Bounded system creation or assigned desk action; same episode lock |
| `POST /api/v1/encounters/:encounterId/invoice` | encounter invoice controller → invoice service | router-specific | Visit invoice draft | Bounded system creation or assigned team action; frozen provider attribution |
| `POST /api/v1/encounters/:encounterId/no-charge` | no-charge controller → invoice service | invoices:update | Sets visit no-charge state | Responsible team or exact approved waiver; billing module remains writer |

Mount facts: the invoice router is `/api/v1/invoices`, invoice payment creation is separately mounted at `/api/v1/invoices/:id/payments`, refund at `/api/v1/payments`, insurer allocation at `/api/v1/insurer-payments`, and visit-specific invoice/no-charge routes are mounted before `/api/v1/encounters`. Financial child routes must resolve invoice→encounter/plan/appointment in the service/repository and lock source financial records after the episode lock. Shared/manual invoices without an episode do not acquire episode authority by inference.

## Mount and handler trace: plans, intake, perio and dental chart

| Method / path | Handler | Current grant | Parent / side effect | Policy class |
|---|---|---|---|---|
| `POST /api/v1/treatment-plans` | `treatment-plan.controller.createPlan` | treatment_plans:write | Patient plan, may originate outside a specific visit | Shared plan administration; link to an episode only where session action arises |
| `PUT /api/v1/treatment-plans/:id` | `updatePlan` | treatment_plans:write | Plan totals/metadata, may affect plan invoices | Plan authority; resolve any episode-linked session and preserve financial snapshot |
| `PUT /api/v1/treatment-plans/:id/sessions` | `setSessionCount` | treatment_plans:write | Plan session count | Plan administration; no inference of episode team |
| `POST /api/v1/treatment-plans/:id/present` | `presentPlan` | treatment_plans:write | Plan lifecycle/history | Plan state machine; linked session requires episode coordination |
| `POST /api/v1/treatment-plans/:id/accept` | `acceptPlan` | treatment_plans:write | Acceptance, snapshot and lifecycle history | Existing acknowledgement and state rules |
| `POST /api/v1/treatment-plans/:id/cancel` | `cancelPlan` | treatment_plans:write | Cancels open items; may reconcile invoice | Exact bounded financial effect where linked |
| `POST /api/v1/treatment-plans/:id/amend` | `amendPlan` | treatment_plans:write | Amendment lineage and replacement plan | Preserve prior history and financial snapshots |
| `POST /api/v1/treatment-plans/:id/phases` | `addPhase` | treatment_plans:write | Plan child creation | Plan authority; child-ID parent resolution |
| `PUT /api/v1/treatment-phases/:id` | `updatePhase` | treatment_plans:write | Phase metadata | Resolve phase→plan; if episode-specific hook, resolve episode |
| `DELETE /api/v1/treatment-phases/:id` | `removePhase` | treatment_plans:write | Phase and child plan rows | Resolve phase→plan; validate all dependent state atomically |
| `POST /api/v1/treatment-phases/:id/procedures` | `addItem` | treatment_plans:write | Planned procedure | Resolve phase→plan; preserve planned vs performed clinician |
| `POST /api/v1/treatment-phases/:id/procedures/bulk` | `addItemsForTeeth` | treatment_plans:write | Bulk planned procedures | Validate entire batch before any write |
| `PUT /api/v1/planned-procedures/:id` | `updateItem` | treatment_plans:write | Planned procedure update | Resolve planned procedure→phase→plan; assigned team only if visit-bound |
| `DELETE /api/v1/planned-procedures/:id` | `removeItem` | treatment_plans:write | Planned procedure removal | Parent resolution and plan state checks |
| `POST /api/v1/planned-procedures/:id/complete` | `completeItem` | treatment_plans:write | Links performed procedure/visit | Require responsible current clinician for the episode and preserve performer |
| `PUT /api/v1/appointments/:appointmentId/intake` | `intake.controller.saveForAppointment` | appointments:read + encounters:record_intake | Appointment's single intake row and audit | Episode then appointment row lock; rechecks responsible team in strict mode |
| `PUT /api/v1/encounters/:encounterId/intake` | `saveForEncounter` | encounters:read + record_intake | Encounter intake, stamps encounter; resolves appointment intake row | Episode then encounter row lock; rechecks responsible provider in strict mode |
| `POST /api/v1/patients/:patientId/perio-exams` | `perio.controller.start` | perio_chart:write | Creates exam for patient; visit link is optional | Shared patient chart unless linked to an episode; linked chart write requires responsible clinician |
| `PUT /api/v1/perio-exams/:id` | `updateHeader` | perio_chart:write | Exam header, includes visit association | Resolve exam→encounter/episode when visit-linked; state/revision check |
| `PUT /api/v1/perio-exams/:id/teeth/:toothNumber` | `saveTooth` | perio_chart:write | Tooth readings and summary inputs | Resolve exam and episode; draft only; last-write behavior must honor revision |
| `POST /api/v1/perio-exams/:id/complete` | `complete` | perio_chart:write | Completes and fixes exam summary | Responsible clinician when visit-bound; completed chart rules |
| `POST /api/v1/perio-exams/:id/reopen` | `reopen` | perio_chart:reopen | Reopens completed chart | Existing Owner/Admin grant remains additional; must not bypass episode responsibility |
| `POST|DELETE /api/v1/perio-exams/:id/copy` | `copy` / `undoCopy` | perio_chart:write | Copies/undoes selected readings | Parent resolution; atomic values and source provenance |
| `DELETE /api/v1/perio-exams/:id` | `remove` | perio_chart:write | Removes draft exam | Parent resolution; only allowed existing state |
| `PUT /api/v1/perio-exams/:id/assessment` | `updateAssessment` | perio_chart:write | Clinical assessment and recall | Responsible clinician if episode-bound; completed state rules |
| `POST /api/v1/patients/:patientId/dental-chart` | dental `createChart` | dental_chart:write | Patient-level shared chart creation | Shared longitudinal chart; does not itself imply episode authority |
| `PUT /api/v1/dental-charts/:id`, bulk chart condition/status paths | dental handlers | dental_chart:write | Mutates shared chart or visit-origin changes | Trace source episode for visit-origin work; shared history retains separate rule |
| `PUT /api/v1/teeth/:id`, `POST /api/v1/teeth/:id/conditions`, `PUT /api/v1/tooth-conditions/:id` | dental handlers | dental_chart:write | Child chart/status/condition writes and hooks | Resolve chart/tooth/condition parents; episode check where source encounter is known |

Routers are mounted in `app.ts` at `/api/v1/treatment-plans`, `/api/v1/treatment-phases`, `/api/v1/planned-procedures`, `/api/v1/patients/:patientId/treatment-plans`, `/api/v1/appointments/:appointmentId/intake`, `/api/v1/encounters/:encounterId/intake`, `/api/v1/patients/:patientId/perio-exams`, `/api/v1/perio-exams`, `/api/v1/patients/:patientId/dental-chart`, `/api/v1/dental-charts`, `/api/v1/teeth`, and `/api/v1/tooth-conditions`. Plan and chart writes are not automatically episode writes; service traces must distinguish longitudinal/shared management from care delivered in a particular visit.

**2026-12-06 financial execution trace:** strict episode-linked post-payment discounts and procedure returns now carry a foreign-key link to an immutable `CareFinancialRequest`. The stored payload is checked against the legacy action row before approval; decision and execution-state changes commit with the local ledger effect. Expiry, decline, withdrawal and episode invalidation are synchronized. This row-level pattern is not yet applied to patient refunds, manual credits/waivers, additional costs, insurer allocation/reversal or cross-episode credit applications; those matrix rows remain incomplete.

## Mount and handler trace: documents and prescriptions

| Method / path | Handler | Current grant | Parent / side effect | Policy class |
|---|---|---|---|---|
| `POST /api/v1/documents/upload` | `document.controller.upload` | documents:upload | Patient/visit document upload; validates storage, MIME and size | Shared patient upload stays existing rule; visit-linked document requires episode check |
| `PUT /api/v1/documents/:id` | `document.controller.update` | documents:read + upload | Document metadata | Resolve document→patient/encounter; visit-linked changes team-scoped |
| `DELETE /api/v1/documents/:id` | `document.controller.archive` | documents:read + upload | Archive and audit | Resolve document parent; visit-linked team authority, preserve history |
| `POST /api/v1/documents/:id/restore` | `document.controller.restore` | documents:read + upload | Restore archived record | Same parent policy, state check |
| `POST /api/v1/encounters/:encounterId/visit-documents` | `visit-document.controller.issue` | visit_documents:write | Creates and issues immutable clinical artifact, snapshot/signature | Current responsible clinician; preserve issuer assets and issue snapshot |
| `POST /api/v1/visit-documents/:id/cancel` | `cancel` | visit_documents:write | Cancels issued artifact, retains original | Current responsible clinician with existing issue constraints; cancellation attribution is actor |
| `POST /api/v1/visit-documents/:id/correct` | `correct` | visit_documents:write | Linked replacement draft | Current responsible clinician; explicit review/reissue, never copy prior signature |
| `PUT /api/v1/visit-document-templates/:kind` | `updateTemplate` | visit_documents:wording | Organization/clinic template | Shared administration, not episode assignment |
| `PUT /api/v1/visit-document-templates/medical-rest-recommendation/selection` | `selectMedicalRestTemplate` | visit_documents:confirm | Clinic template selection | Shared administration; audited route |
| `POST /api/v1/visit-document-templates/:kind/confirm` | `confirmTemplate` | visit_documents:confirm | Confirms clinic wording/template | Shared administration |
| `POST /api/v1/encounters/:encounterId/prescriptions` | `prescription.controller.createDraft` | prescriptions:write | Draft visit prescription | Current responsible clinician; encounter parent is explicit |
| `PUT /api/v1/prescriptions/:id` | `updateDraft` | prescriptions:write | Edits draft | Resolve prescription→encounter; current responsible clinician |
| `DELETE /api/v1/prescriptions/:id` | `discardDraft` | prescriptions:write | Discards draft | Same parent and state policy |
| `POST /api/v1/prescriptions/:id/issue` | `issue` | prescriptions:write | Issues signed prescription snapshot | Current responsible clinician; own current provider asset and identity |
| `POST /api/v1/prescriptions/:id/cancel` | `cancel` | prescriptions:write | Cancels issued prescription | Current responsible clinician; immutable original retained |
| `POST /api/v1/prescriptions/:id/correct` | `correct` | prescriptions:write | Cancels and creates linked correction draft | Current responsible clinician; explicit new review and own issue assets |
| `POST /api/v1/prescriptions/:id/send` | `send` | prescriptions:print + messages:send | Queues a patient message | Send permission plus issued artifact access; no clinical content rewrite |

Mounts: documents at `/api/v1/documents` and patient listing at `/api/v1/patients/:patientId/documents`; visit-document issue at `/api/v1/encounters/:encounterId/visit-documents`, artifact ID actions at `/api/v1/visit-documents`; prescription draft creation at `/api/v1/encounters/:encounterId/prescriptions`, child actions at `/api/v1/prescriptions`, patient history at `/api/v1/patients/:patientId/prescriptions`. Template routes are clinic-wide and remain outside episode responsibility.

## Additional finance requests and clinical exchange side effects

| Method / path | Handler | Current grant | Episode / effect | Authority classification |
|---|---|---|---|---|
| `POST /api/v1/treatment-plans/:id/additional-costs` | `additional-cost.controller.requestCost` | additional_costs:request | Adds a plan-scoped additional-cost request | Plan team submits immutable request; route must resolve plan and any episode scope |
| `POST /api/v1/additional-costs/:id/consent` | `recordConsent` | additional_costs:record_consent | Records patient consent | Team request lifecycle; consent is not financial approval |
| `POST /api/v1/additional-costs/:id/decision` | `decide` | additional_costs:approve | Approves/declines amount and may alter invoice/plan state | Current direct approval route conflicts with proposed exact request policy; convert to typed decision execution |
| `POST /api/v1/additional-costs/:id/withdraw` | `withdraw` | additional_costs:request | Withdraws request | Requester/team only, pending state |
| `POST /api/v1/report-events` | `clinical-exchange.controller.createReportEvent` | No permission middleware shown in route | Records export/report event | Audit side effect; verify authenticated actor and purpose in service |
| `POST /api/v1/patients/:patientId/clinical-imports` | `previewImport` | clinical_data:import | Uploads and previews changes to patient clinical records | Shared Owner/Admin import workflow; applying visit-sourced changes must resolve each episode |
| `POST /api/v1/clinical-imports/:id/apply` | `applyImport` | clinical_data:import | Applies staged clinical rows, including dental data | Batch all-or-nothing; classify every row and block unauthorized episode writes |
| `POST /api/v1/clinical-imports/:id/discard` | `discardImport` | clinical_data:import | Discards staged import | Shared administration; no patient episode mutation |
| `POST /api/v1/clinical-exports/cohort` | `exportCohort` | clinical_data:export_cohort | Anonymized cohort export | Read/export, audited; no care write |
| `GET /api/v1/patients/:id/clinical-export` | `exportPatient` | clinical_data:export OR export_anonymised | Patient export | Read/export scope stays separate from episode writes |
| `GET /api/v1/perio-exams/:id/export` | `exportPerioQr` | clinical_data export grant | Anonymized perio export | Read/export; resolve exam parent for access scope |
| `GET /api/v1/follow-ups` | `follow-up.controller.list` | follow_ups:read | In-memory follow-up projection | Read only; provider attribution should use current clinical responsibility for transferred episode |

Other reviewed entry points: the appointment invoice route creates the check-in consultation invoice; encounter invoice creates a visit invoice; encounter bill queues a patient/insurer bill; encounter no-charge submits an approval request in strict mode and keeps the direct waiver behavior in legacy mode; invoice return and discount request routers have their own submit/approve/decline/withdraw lifecycle. Remaining methods, parent resolution, bulk paths, hooks/workers and UI entry points still require individual tracing; financial grants alone do not authorize episode writes.

## Planned care-episode API surface (new routes; not implemented)

| Method / path | Handler to add | Existing/new grant | Parent/effect | Gate |
|---|---|---|---|---|
| `GET /api/v1/care-episodes/:id/context` | `careEpisodeController.context` | care_episodes:read_context | Minimal same-branch assignment/state confirmation | Must not expose notes, signatures, invoices or arbitrary encounter read |
| `POST /api/v1/care-episodes/:id/transfer-offers` | `createTransferOffer` | care_episodes:transfer | Offers provider/desk transfer; expected responsibility revision | Current responsible actor; eligible same-branch target |
| `POST /api/v1/care-episodes/:id/transfer-offers/:offerId/accept` | `acceptTransferOffer` | care_episodes:accept_transfer | Accepts incoming assignment and atomically changes responsibility | Target identity from auth only; expected revision and lock |
| `POST /api/v1/care-episodes/:id/transfer-offers/:offerId/withdraw` | `withdrawTransferOffer` | care_episodes:transfer | Withdraws pending offer | Offer creator/current responsible actor; pending only |
| `POST /api/v1/care-episodes/:id/desk-handover-offers` | `createDeskHandoverOffer` | care_episodes:handover_desk | Offers incoming receptionist assignment | Current desk owner; incoming acceptance required |
| `POST /api/v1/care-episodes/:id/assignment-resolution` | `resolveMissingAssignment` | care_episodes:resolve_assignment | Fills a truly missing field with evidence and target acceptance | Cannot replace existing assignment or grant clinical/financial rights |
| `POST /api/v1/care-episodes/:id/takeover` | `takeover` | care_episodes:takeover + baseline clinical grant | Emergency transfer to authenticated provider | Same branch, active in-progress visit, reason, confirmation, revision, idempotency |
| `POST /api/v1/care-episodes/:id/financial-requests` | `submitFinancialRequest` | care_episodes:financial_request + original action grant | Immutable typed request | Current team, exact payload, expected versions, expiry and idempotency |
| `GET /api/v1/financial-requests` | `listFinancialRequests` | care_episodes:financial_decide | Independent approval queue | Finance scope only; no episode clinical context leakage |
| `POST /api/v1/financial-requests/:id/approve` | `approveFinancialRequest` | care_episodes:financial_decide + matching finance grant | Executes one bounded request or creates durable external intent | Actor outside team/requester; locks and revision recheck |
| `POST /api/v1/financial-requests/:id/reject` | `rejectFinancialRequest` | care_episodes:financial_decide + matching finance grant | Rejects request with reason | Actor outside team/requester; pending only |
| `POST /api/v1/financial-requests/:id/withdraw` | `withdrawFinancialRequest` | care_episodes:financial_request | Withdraws pending request | Original authorized requester only |

All listed routes are proposals from the implementation contracts. The router must be mounted before any conflicting generic `/:id` route. No feature flag should make an incomplete endpoint permissive: during additive schema/API rollout the policy remains dormant; activation flips to strict coverage only after every legacy row is classified and all gates pass.

## Existing test coverage IDs and required new cases

| Route family | Existing test IDs | Required responsibility cases |
|---|---|---|
| Appointment creation, status and reassignment | `server/tests/appointments/*.test.ts` | Assigned R1 action allowed; unassigned R2 and old desk denial; bulk all-or-nothing; stale revision |
| Encounter lifecycle, findings and procedures | `server/tests/encounters/*.test.ts` | D1 allowed; R2/D2 pre-transfer denied; Owner/Admin denied; every child-ID route resolves episode; no side effects on denial |
| Dental chart and perio | `server/tests/dental/**/*.test.ts`, `server/tests/perio/**/*.test.ts` | Shared longitudinal operation remains separately governed; encounter-origin mutation follows active clinician; branch/tenant isolation |
| Plans | `server/tests/treatment-plans/*.test.ts` | Plan-only operations retain plan scope; session procedure completion checks encounter responsibility; takeover preserves plan and performer history |
| Visit intake | `server/tests/intake/*.test.ts` | R1 appointment-side permitted; D1 visit-side permitted; crossing team/role denied |
| Uploaded and issued documents | `server/tests/documents/*.test.ts`, `server/tests/visit-documents/*.test.ts` | Visit-linked edits/issues require responsible clinician; immutable issued snapshot and signature preserved after takeover |
| Prescriptions | `server/tests/prescriptions/*.test.ts` | Draft/edit/issue/cancel/correct follows current clinician; old clinician denied; correct asset/issuer snapshot |
| Billing/payment/returns/discounts/additional costs | `server/tests/billing/**/*.test.ts`, `server/tests/invoice/**/*.test.ts`, `server/tests/payment/**/*.test.ts`, `server/tests/insurer-payment/**/*.test.ts`, `server/tests/additional-cost/**/*.test.ts` | Exact request payload, independent decision, duplicate idempotency, source revisions, no cross-episode effect, preserved collector/provider attribution |
| Import/export/audit | `server/tests/clinical-exchange/**/*.test.ts`, `server/tests/audit/**/*.test.ts` | Import apply denies any unauthorized row atomically; export scopes unchanged; action/audit registration complete |

The matrix now has route-level test ownership for the principal modules, but new responsibility test IDs do not exist yet. Existing route tests are regression anchors only. For every proposed new endpoint, add the named suite and explicit allowed/denied/concurrency cases in Batch C–F before implementation marks that row covered. Transaction boundaries, locks and exact response codes still require source tracing and test assertions.

## Patient hub, shared longitudinal data and provider assets

| Method / path | Handler | Existing grant | Effect | Classification |
|---|---|---|---|---|
| `PUT /api/v1/patients/:id/coverage` | `patientController.saveCoverage` | patients:update | Adds patient insurance coverage history | Shared patient administration; not owned by a visit |
| `POST /api/v1/patients/:id/photo` | `uploadPhoto` | patients:update | Patient photo update | Shared patient profile write |
| `PUT /api/v1/patients/:id` | `updatePatient` | patients:update | Shared demographics/contact fields | Shared administration; distinguish episode clinical content and prevent implicit rights |
| `DELETE /api/v1/patients/:id` | `deletePatient` | patients:delete | Soft-delete patient | Shared administration; must respect active episode retention/legal rules |
| `POST /api/v1/patients` | `createPatient` | patients:create | Creates patient before booking or episode | Shared registration; no assignment to existing episodes |
| `PUT /api/v1/users/me/document-assets/:kind` | provider asset controller | self-service | Saves provider's private stamp/signature image | Personal asset management; issuance still requires current episode authority |
| `DELETE /api/v1/users/me/document-assets/:kind` | provider asset controller | self-service | Removes provider asset | Personal asset management; issued artifact snapshots remain immutable |
| `POST /api/v1/users/me/avatar` | avatar controller | self-service | Changes account avatar | Not an episode action |

Patient timeline, tooth history, summary, and appointment lists are read paths with their existing separate grants. Their data remains shared across episodes; the proposal restricts episode writes rather than permanently assigning a patient to one provider or receptionist.

### Returns and discounts (separately mounted routes)

| Method / path | Handler | Existing grant | Source/effect | Proposed policy |
|---|---|---|---|---|
| `POST /api/v1/procedures/:procedureId/return-requests` | `invoice.controller.requestReturn` | invoices:request_return | Requests return of billed procedure; procedure→encounter→episode→invoice | In strict mode current responsible provider only; episode lock and revision snapshot; payload expiry and submitted disposition still pending |
| `GET /api/v1/return-requests` | `listReturns` | invoices:update; strict mode also care_episodes:financial_decide | Branch approver queue | Separate decision queue; read only |
| `GET /api/v1/return-requests/mine` | `listMyReturns` | invoices:request_return | Requester list | Requester access only |
| `POST /api/v1/return-requests/:id/approve` | `approveReturn` | invoices:update; strict mode also care_episodes:financial_decide | Approval may execute procedure return, credit and invoice effects | Independent approver; strict mode rechecks requester/revision and locks episode first; exact amount protected; settlement disposition still needs to be submitted by the team |
| `POST /api/v1/return-requests/:id/decline` | `declineReturn` | invoices:update; strict mode also care_episodes:financial_decide | Rejects request | Independent authorized decision; reason/audit |
| `POST /api/v1/return-requests/:id/withdraw` | `withdrawReturn` | invoices:request_return | Withdraws pending request | Original requester/team while pending |
| `GET /api/v1/invoice-discount-requests` | `listInvoiceDiscounts` | legacy: invoices:update + discount + billing_settings:write; strict: invoices:update + discount + care_episodes:financial_decide | Discount approver queue | Separate decision read |
| `GET /api/v1/invoice-discount-requests/mine` | `listMyInvoiceDiscounts` | invoices:discount | Requester list | Requester access only |
| `POST /api/v1/invoice-discount-requests/:id/approve` | `approveInvoiceDiscount` | legacy: invoices:update + discount + billing_settings:write; strict: invoices:update + discount + care_episodes:financial_decide | Applies discount to invoice | Independent decision on exact immutable request; episode lock before invoice lock; rechecks requester grant and snapshotted revision |
| `POST /api/v1/invoice-discount-requests/:id/decline` | `declineInvoiceDiscount` | same mode-specific approver grants | Rejects request | Independent authorized decision with reason/audit |
| `POST /api/v1/invoice-discount-requests/:id/withdraw` | `withdrawInvoiceDiscount` | invoices:discount | Withdraws pending request | Requester/team while pending |
| `PUT /api/v1/invoice-items/:id` | `updateItem` | invoices:create | Draft invoice item → invoice→episode | Parent resolve; team only, draft state |
| `DELETE /api/v1/invoice-items/:id` | `deleteItem` | invoices:create | Removes draft invoice item | Parent resolve; team only, draft state |

**2026-12-06 implementation note:** strict mode queues every post-payment discount on an episode invoice, requires the team requester to hold `care_episodes:financial_request`, and stores `expected_episode_revision`. Approval requires `care_episodes:financial_decide`, locks episode before invoice rows, and rechecks that the requester remains active, retains the original discount/request/disposition grants, and the episode remains open at the captured revision. Standalone invoices retain their existing path; pre-cutover episode requests without a revision must be resubmitted. Migration `20261206105000_invoice_discount_episode_revision` applied to the disposable database and the focused strict-mode suite passed 2/2. Expiry and notification/execution outbox remain open.

Hooks requiring bounded-system-effect coverage: `dental.hooks` runs on encounter open and procedure save/removal; `treatment-plan.hooks` reconciles linked plan items on procedure save/removal and encounter cancellation; `invoice.hooks` creates draft invoices on encounter completion, cancels/reconciles drafts on cancellation/removal; `prescription.hooks` discards drafts on encounter cancellation. Hooks are registered at module load and execute around parent service transactions. The matrix must verify actual transactional boundaries and ensure hook side effects cannot run after a denied parent write.

## Additional concrete write declarations (route-relative)

The following 46 declarations were mechanically collected from the appointment, encounter, dental, treatment-plan, document, visit-document, perio, intake, prescription, invoice, payment, insurer-payment, additional-cost, cash-count, follow-up, waitlist and clinical-exchange router files. They remain route-relative and require mount-prefix, parent-resolution, service, side-effect and transaction review before Batch A closes.

| Method / path | Route file | Route declaration | Review status |
|---|---|---|---|
| POST '/:id/consent' | `additional-cost/additional-cost.routes.ts` | `router.post('/:id/consent', requirePermission('additional_costs', 'record_consent'), validateConsent, validate422, c.recordConsent);` | Requires parent/service trace |
| POST '/:id/decision' | `additional-cost/additional-cost.routes.ts` | `router.post('/:id/decision', requirePermission('additional_costs', 'approve'), validateDecision, validate422, c.decide);` | Requires parent/service trace |
| POST '/:id/withdraw' | `additional-cost/additional-cost.routes.ts` | `router.post('/:id/withdraw', requirePermission('additional_costs', 'request'), validateWithdraw, validate422, c.withdraw);` | Requires parent/service trace |
| POST '/' | `appointment/appointment.routes.ts` | `router.post('/', requirePermission('appointments', 'create'), validateCreateAppointment, validateRequest, c.createAppointment);` | Requires parent/service trace |
| POST '/walk-in' | `appointment/appointment.routes.ts` | `router.post('/walk-in', requirePermissions(['appointments', 'update'], ['appointments', 'create']), validateWalkInCheckIn, validateRequest, c.walkInCheckIn);` | Requires parent/service trace |
| POST '/bulk-reschedule' | `appointment/appointment.routes.ts` | `router.post('/bulk-reschedule', requirePermission('appointments', 'update'), validateBulkReschedule, validateRequest, c.bulkReschedule);` | Requires parent/service trace |
| PUT '/:id' | `appointment/appointment.routes.ts` | `router.put('/:id', requirePermission('appointments', 'update'), validateUpdateAppointment, validateRequest, c.updateAppointment);` | Requires parent/service trace |
| DELETE '/:id' | `appointment/appointment.routes.ts` | `router.delete('/:id', requirePermission('appointments', 'delete'), validateCancel, validateRequest, c.cancelAppointment);` | Requires parent/service trace |
| POST '/:id/check-in' | `appointment/appointment.routes.ts` | `router.post('/:id/check-in', requirePermission('appointments', 'update'), validateCheckIn, validateRequest, c.checkIn);` | Requires parent/service trace |
| POST '/:id/call' | `appointment/appointment.routes.ts` | `router.post('/:id/call', requirePermission('appointments', 'update'), validateAppointmentId, validateRequest, c.callPatient);` | Requires parent/service trace |
| POST '/:id/admit-unpaid' | `appointment/appointment.routes.ts` | `router.post('/:id/admit-unpaid', requirePermission('appointments', 'update'), validateAdmitUnpaid, validateRequest, c.admitUnpaid);` | Requires parent/service trace |
| POST '/:id/start' | `appointment/appointment.routes.ts` | `router.post('/:id/start', requirePermission('appointments', 'update'), validateAppointmentId, validateRequest, c.start);` | Requires parent/service trace |
| POST '/:id/complete' | `appointment/appointment.routes.ts` | `router.post('/:id/complete', requirePermission('appointments', 'update'), validateAppointmentId, optionalString('reason', 300), validateRequest, c.complete);` | Requires parent/service trace |
| POST '/:id/no-show' | `appointment/appointment.routes.ts` | `router.post('/:id/no-show', requirePermission('appointments', 'update'), validateEarlyAction, validateRequest, c.noShow);` | Requires parent/service trace |
| POST '/:id/undo-no-show' | `appointment/appointment.routes.ts` | `router.post('/:id/undo-no-show', requirePermission('appointments', 'update'), validateAppointmentId, validateRequest, c.undoNoShow);` | Requires parent/service trace |
| POST '/:id/reschedule' | `appointment/appointment.routes.ts` | `router.post('/:id/reschedule', requirePermission('appointments', 'update'), validateReschedule, validateRequest, c.rescheduleAppointment);` | Requires parent/service trace |
| POST '/' | `cash-count/cash-count.routes.ts` | `router.post('/', requirePermission('cash_counts', 'record'), validateCount, validate422, c.count);` | Requires parent/service trace |
| POST '/:id/review' | `cash-count/cash-count.routes.ts` | `router.post('/:id/review', requirePermission('cash_counts', 'review'), validateReview, validate422, c.review);` | Requires parent/service trace |
| POST '/:id/void' | `cash-count/cash-count.routes.ts` | `router.post('/:id/void', requirePermission('cash_counts', 'void'), validateVoid, validate422, c.voidCount);` | Requires parent/service trace |
| POST '/' | `clinical-exchange/clinical-exchange.routes.ts` | `router.post('/', validateReportEvent, validateReportEventRequest, c.createReportEvent);` | Requires parent/service trace |
| POST '/' | `dental/dental.routes.ts` | `router.post('/', requirePermission('dental_chart', 'write'), [...validatePatientIdParam, ...validateCreateChart], validateRequest, c.createChart);` | Requires parent/service trace |
| PUT '/:id' | `dental/dental.routes.ts` | `router.put('/:id', requirePermission('dental_chart', 'write'), validateUpdateChart, validateRequest, c.updateChart);` | Requires parent/service trace |
| POST '/:id/conditions/bulk' | `dental/dental.routes.ts` | `router.post('/:id/conditions/bulk', requirePermission('dental_chart', 'write'), validateBulkConditions, validateRequest, c.addConditionsBulk);` | Requires parent/service trace |
| POST '/:id/teeth/status/bulk' | `dental/dental.routes.ts` | `router.post('/:id/teeth/status/bulk', requirePermission('dental_chart', 'write'), validateBulkToothStatus, validateRequest, c.setStatusBulk);` | Requires parent/service trace |
| PUT '/:id' | `dental/dental.routes.ts` | `router.put('/:id', requirePermission('dental_chart', 'write'), validateUpdateTooth, validateRequest, c.updateTooth);` | Requires parent/service trace |
| POST '/:id/conditions' | `dental/dental.routes.ts` | `router.post('/:id/conditions', requirePermission('dental_chart', 'write'), validateCreateCondition, validateRequest, c.addCondition);` | Requires parent/service trace |
| PUT '/:id' | `dental/dental.routes.ts` | `router.put('/:id', requirePermission('dental_chart', 'write'), validateUpdateCondition, validateRequest, c.updateCondition);` | Requires parent/service trace |
| PUT '/:id' | `encounter/encounter.routes.ts` | `router.put('/:id', requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings']), validateDiagnosisUpdate, validateRequest, c.updateDiagnosis);` | Requires parent/service trace |
| DELETE '/:id' | `encounter/encounter.routes.ts` | `router.delete('/:id', requireAnyPermission(['encounters', 'update'], ['encounters', 'record_findings']), validateDiagnosisId, validateRequest, c.removeDiagnosis);` | Requires parent/service trace |
| PUT '/:id' | `encounter/encounter.routes.ts` | `router.put('/:id', requirePermission('encounters', 'update'), [...validateProcedureUpdate, ...validateProcedureDental], validateRequest, c.updateProcedure);` | Requires parent/service trace |
| POST '/:id/remove' | `encounter/encounter.routes.ts` | `router.post('/:id/remove', requirePermission('encounters', 'update'), validateRemoveProcedure, validateRequest, c.removeProcedure);` | Requires parent/service trace |
| POST '/' | `insurer-payment/insurer-payment.routes.ts` | `router.post('/', requirePermission('invoices', 'update'), validateCreateInsurerPayment, validate422, createInsurerPayment);` | Requires parent/service trace |
| POST '/:id/reverse' | `insurer-payment/insurer-payment.routes.ts` | `router.post('/:id/reverse', requirePermission('invoices', 'update'), validateReverseInsurerPayment, validate422, reverseInsurerPayment);` | Requires parent/service trace |
| POST '/' | `invoice/invoice.routes.ts` | `router.post('/', requirePermission('invoices', 'create'), validateCreateInvoice, validate422, createInvoice);` | Requires parent/service trace |
| PUT '/:id' | `invoice/invoice.routes.ts` | `router.put('/:id', requirePermission('invoices', 'create'), validateUpdateInvoice, validate422, updateInvoice);` | Requires parent/service trace |
| POST '/:id/items' | `invoice/invoice.routes.ts` | `router.post('/:id/items', requirePermission('invoices', 'create'), validateAddItem, validate422, addItem);` | Requires parent/service trace |
| POST '/:id/refresh' | `invoice/invoice.routes.ts` | `router.post('/:id/refresh', requirePermission('invoices', 'create'), validateInvoiceId, validate422, refreshInvoice);` | Requires parent/service trace |
| POST '/:id/issue' | `invoice/invoice.routes.ts` | `router.post('/:id/issue', requirePermission('invoices', 'create'), validateInvoiceId, validate422, issueInvoice);` | Requires parent/service trace |
| POST '/:id/cancel' | `invoice/invoice.routes.ts` | `router.post('/:id/cancel', requirePermission('invoices', 'update'), validateCancelInvoice, validate422, cancelInvoice);` | Requires parent/service trace |
| POST '/:id/credit-notes' | `invoice/invoice.routes.ts` | `router.post('/:id/credit-notes', requirePermission('invoices', 'update'), validateCreateCreditNote, validate422, createCreditNote);` | Requires parent/service trace |
| POST '/:id/settlements' | `invoice/invoice.routes.ts` | `router.post('/:id/settlements', requireAnyPermission(['invoices', 'update'], ['invoices', 'discount']), validateSettlement, validate422, settleInvoice);` | Requires parent/service trace |
| POST '/:id/credit-and-reissue' | `invoice/invoice.routes.ts` | `router.post('/:id/credit-and-reissue', requirePermissions(['invoices', 'update'], ['invoices', 'create']), validateCreditAndReissue, validate422, creditAndReissue);` | Requires parent/service trace |
| POST '/:id/refund' | `payment/payment.routes.ts` | `router.post('/:id/refund', requirePermission('payments', 'refund'), validateRefundPayment, validate422, refundPayment);` | Requires parent/service trace |
| POST '/' | `waitlist/waitlist.routes.ts` | `router.post('/', requirePermission('appointments', 'create'), validateCreateWaitlist, validateRequest, addToWaitlist);` | Requires parent/service trace |
| PUT '/:id' | `waitlist/waitlist.routes.ts` | `router.put('/:id', requirePermission('appointments', 'update'), validateUpdateWaitlist, validateRequest, updateWaitlist);` | Requires parent/service trace |
| DELETE '/:id' | `waitlist/waitlist.routes.ts` | `router.delete('/:id', requirePermission('appointments', 'delete'), validateWaitlistId, validateRequest, removeFromWaitlist);` | Requires parent/service trace |

## Implemented care-episode assignment routes (service integration still under review)

| Method/path under `/api/v1/care-episodes` | Existing capability | Parent and effect | Transaction/state |
|---|---|---|---|
| `POST /encounters/:encounterId/provider-transfers` | `care_episodes:transfer` plus `encounters:update` | Encounter episode; immutable provider offer, no responsibility change yet | Episode row lock, expected revision, in-progress encounter |
| `POST /encounters/:encounterId/desk-handovers` | `care_episodes:handover_desk` plus `appointments:update` | Encounter episode; immutable desk offer | Episode row lock, expected revision, active episode |
| `POST /encounters/:encounterId/resolve-assignment` | `care_episodes:resolve_assignment` | Missing/inactive receptionist assignment; evidence required and incoming receptionist must accept | Episode row lock, expected revision |
| `POST /appointments/:appointmentId/{provider-transfers,desk-handovers,resolve-assignment}` | Same capability as matching encounter route | Appointment episode before visit start | Episode row lock, expected revision and live appointment state |
| `POST /transfers/:offerId/{accept,reject}` | `care_episodes:accept_transfer` | Target-only response | Locks episode before offer; expiry/revision checked; acceptance updates parent provider when applicable |
| `POST /transfers/:offerId/withdraw` | transfer, desk handover, or assignment resolution capability | Initiator-only withdrawal | Offer must still be pending |
| `GET /encounters/:encounterId/takeover-context` | `care_episodes:read_context` | Minimal emergency context; no clinical notes | Same-branch active provider only |
| `POST /encounters/:encounterId/takeover` | `care_episodes:takeover` | Emergency reassignment of one in-progress visit | Episode row lock, expected revision, confirmation, reason and persisted idempotency key; updates visit/appointment and invalidates pending offers/requests |

These routes are implemented but still require coverage tests, OpenAPI registration, notification delivery and transaction-wide integration with every episode write before strict-mode activation.

### Assignment discovery and dashboard inbox routes

| Method/path | Permission and actor check | Data returned/effect | State and verification |
|---|---|---|---|
| `GET /encounters/:parentId/assignment-context` | `care_episodes:read_context`; service limits to current assignees or explicit assignment resolver | Current responsibility, parent status, pending offers, capability flags and 50 newest immutable assignment-history entries; excludes encounter content | Strict-only; context/history covered in policy integration |
| `GET /appointments/:parentId/assignment-context` | Same, appointment parent | Same minimal context for the pre-visit appointment episode | Strict-only; encounter→appointment endpoint context covered in policy integration |
| `GET /assignment-targets?parent_type=&parent_id=&kind=` | Any transfer/handover/resolution capability, then service checks active episode responsibility, original update grant, active same-branch identity and provider/receptionist eligibility | At most 100 minimal active same-branch user identities; excludes self | Strict-only; covered for provider targets in policy integration; receptionist/missing-assignment cases remain open |
| `GET /transfers/mine` | Any accept/transfer/handover/resolution capability; service filters to targeted or initiated offers for this actor in the organization | Minimal parent number/status and staff names, immutable reason and expiry; no patient demographics or clinical text; includes `is_target` for client action gating | Strict-only; dashboard inbox component 2/2 and API target-inbox acceptance covered in policy integration |

## Strict manual-credit request routes (2026-12-07)

| Method/path | Service | Existing grants | Episode/effect | Lock and decision rules | Test |
|---|---|---|---|---|---|
| `POST /api/v1/invoices/:id/credit-notes` | `invoice.controller.createCreditNote` → `invoice.manual-credit-request.submit` when strict and invoice is visit-linked | Strict requester: `care_episodes:financial_request`; legacy/standalone: `invoices:update` | Visit invoice; stores exact manual-credit amounts/reason, does not alter invoice balance | Resolves and locks episode before invoice; requires current assigned provider/receptionist; payload hash, 24 h expiry and idempotency key | Strict integration 1/1 covers amount submission/replay and procedure-credit forwarding; dialog tests 2/2; legacy focused set 8/8 |
| `POST /api/v1/invoices/:id/credit-requests` | `invoice.manual-credit-request.submit` | `care_episodes:financial_request` | Explicit equivalent request route; no financial effect | Same transaction as above; procedure-linked full-line credits are excluded and use procedure return requests | API integration exercises the credit-notes submission alias; direct endpoint alias test remains open |
| `GET /api/v1/invoice-credit-requests` | `invoice.manual-credit-request.list` | `invoices:update` + `care_episodes:financial_decide` | Approver queue of manual-credit requests | Organization/branch scoped; expires stale pending requests | UI queue renders pending row; direct route authorization/pagination test remains open |
| `GET /api/v1/invoice-credit-requests/mine` | `invoice.manual-credit-request.list` | `care_episodes:financial_request` | Requester status list | Requester-only and branch scoped | UI requester mode/withdraw workflow covered; direct route scope test remains open |
| `POST /api/v1/invoice-credit-requests/:id/approve` | `invoice.manual-credit-request.approve` | `invoices:update` + `care_episodes:financial_decide` | Executes immutable manual credit note | Independent approver; rechecks requester active/currently assigned/request grant and episode revision; locks episode before invoice; creates credit note, executes request and audits atomically | Integration covers self-approval denial and independent atomic execution; concurrency/replay test remains open |
| `POST /api/v1/invoice-credit-requests/:id/{decline,withdraw}` | `invoice.manual-credit-request.close` | Decline: decision grants; withdraw: `care_episodes:financial_request` | Closes pending request only | Self-decision denied; compare-and-set pending status and audit | Withdrawal UI/API request covered by component test only; strict DB decline/withdraw tests remain open |
